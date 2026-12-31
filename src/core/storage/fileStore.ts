import { openDB, type DBSchema } from 'idb';
import { addGently, createChecksum, type FileRef, type Timestamp } from '../domain';

export type Bytes = Uint8Array<ArrayBuffer>;
/** No more than this of a file is in memory at once. Backups are cut in the same places, so it never changes. */
export const PIECE = 4 * 1024 * 1024;
/** Long enough for an undo in a window that stays open. */
const KEPT_UNUSED_FOR = 7 * 86_400_000;

interface StoredFile {
  size: number;
  /** False until every piece is there. */
  isWhole: boolean;
  addedAt: Timestamp;
  /** When the app first found that nothing uses it. */
  unusedSince?: Timestamp;
}

/** Where a file is in Google Drive, and what opens it. A backup holds one for each of its files. */
export interface KeptFile {
  /** Its ID in Drive. */
  id?: string;
  /** In a backup file instead: where it starts, after the first line. */
  from?: number;
  /** The SHA-256 of what is in Drive, locked or not. */
  sum: string;
  /** Missing if it isn't locked: then it is as the user attached it. */
  lock?: FileLock;
}
export interface FileLock {
  key: string;
  /** Of each piece once locked, because compressed ones differ. */
  sizes: number[];
  isZipped: boolean;
}

/** A file this device has sent to Drive, or is sending. */
export interface SentFile extends Required<Pick<KeptFile, 'id' | 'sum'>> {
  lock?: FileLock;
  /** The end of each locked piece, which shows that it would be the same if it were locked again. */
  marks?: string[];
  size: number;
  isThere: boolean;
  /** Google's address for the rest of it. It lasts a week. */
  session: string | null;
  /** Whose Drive it is in. */
  account: string;
  sentAt: Timestamp;
}

interface FilesDatabase extends DBSchema {
  files: { key: string; value: StoredFile };
  pieces: { key: [string, number]; value: ArrayBuffer };
  sent: { key: string; value: SentFile };
  /** The files each backup in Drive uses, by the backup's ID there. */
  uses: { key: string; value: string[] };
}

/** The contents of attached files, by their SHA-256. Bytes and not a `Blob`, which Safari's engine can't always store. */
export interface FileStore {
  /** Reads it a piece at a time. The same file twice is kept once. */
  add(blob: Blob, name: string): Promise<FileRef>;
  /** Null if it isn't on this device, or not all of it. */
  sizeOf(file: string): Promise<number | null>;
  /** The size of every file that is here whole. */
  sizes(): Promise<Map<string, number>>;
  /** Which of these aren't here whole. */
  missing(files: Iterable<string>): Promise<Set<string>>;
  /** Part `number`, counting from 0. */
  piece(file: string, number: number): Promise<Bytes>;
  read(file: string, type: string): Promise<Blob | null>;
  /** How many pieces of one that is being fetched are here. */
  arrived(file: string, size: number): Promise<number>;
  putPiece(file: string, number: number, bytes: Bytes): Promise<void>;
  /** Counts it as here only if its contents are what its name says. Otherwise what arrived is dropped. */
  finish(file: string, size: number): Promise<boolean>;
  /** Drops what nothing has used for a week. */
  clearUnused(used: ReadonlySet<string>, now: Timestamp): Promise<void>;
  sent: {
    get(file: string): Promise<SentFile | undefined>;
    all(): Promise<Map<string, SentFile>>;
    set(file: string, sent: SentFile): Promise<void>;
    remove(file: string): Promise<void>;
  };
  uses: {
    all(): Promise<Map<string, string[]>>;
    set(backup: string, files: string[]): Promise<void>;
    remove(backup: string): Promise<void>;
  };
}

export const piecesIn = (size: number): number => Math.max(1, Math.ceil(size / PIECE));

export async function openFileStore(repoName: string, now: () => Timestamp = Date.now): Promise<FileStore> {
  const database = await openDB<FilesDatabase>(`${repoName}-files`, 1, {
    upgrade(files) {
      files.createObjectStore('files');
      files.createObjectStore('pieces');
      files.createObjectStore('sent');
      files.createObjectStore('uses');
    },
    blocking: (_current, _blocked, event) => (event.target as IDBDatabase).close(),
  });

  const whole = async (file: string) => {
    const found = await database.get('files', file);
    return found?.isWhole ? found : null;
  };
  /** In one go, because asking for thousands one at a time is slow. */
  async function sizes(): Promise<Map<string, number>> {
    const [keys, values] = await Promise.all([database.getAllKeys('files'), database.getAll('files')]);
    return new Map(keys.flatMap((key, i) => (values[i]?.isWhole ? [[key, values[i].size] as const] : [])));
  }
  async function piece(file: string, number: number): Promise<Bytes> {
    const found = await database.get('pieces', [file, number]);
    if (!found) throw new Error('Part of an attached file is missing from this device.');
    return new Uint8Array(found);
  }
  async function drop(file: string): Promise<void> {
    const transaction = database.transaction(['files', 'pieces'], 'readwrite');
    await transaction.objectStore('files').delete(file);
    await transaction.objectStore('pieces').delete(IDBKeyRange.bound([file, 0], [file, Infinity]));
    await transaction.done;
  }
  const note = (file: string, size: number, isWhole: boolean) => database.put('files', { size, isWhole, addedAt: now() }, file);

  async function finish(file: string, size: number): Promise<boolean> {
    const sum = createChecksum();
    let total = 0;
    try {
      for (let number = 0; number < piecesIn(size); number += 1) {
        const bytes = await piece(file, number);
        await addGently(sum, bytes);
        total += bytes.length;
      }
    } catch {
      return false;
    }
    if (total !== size || sum.end() !== file) {
      await drop(file);
      return false;
    }
    await note(file, size, true);
    return true;
  }

  return {
    async add(blob, name) {
      const sum = createChecksum();
      const read = async (number: number) => new Uint8Array(await blob.slice(number * PIECE, (number + 1) * PIECE).arrayBuffer());
      for (let number = 0; number < piecesIn(blob.size); number += 1) await addGently(sum, await read(number));
      const file = sum.end();
      const ref: FileRef = { file, name, type: blob.type || 'application/octet-stream', size: blob.size };
      if (await whole(file)) {
        // Something uses it again.
        await note(file, blob.size, true);
        return ref;
      }
      await note(file, blob.size, false);
      for (let number = 0; number < piecesIn(blob.size); number += 1) await database.put('pieces', (await read(number)).buffer, [file, number]);
      if (!(await finish(file, blob.size))) throw new Error('The file didn’t save properly.');
      return ref;
    },
    sizeOf: async (file) => (await whole(file))?.size ?? null,
    sizes,
    async missing(files) {
      const here = await sizes();
      return new Set([...files].filter((file) => !here.has(file)));
    },
    piece,
    async read(file, type) {
      const found = await whole(file);
      if (!found) return null;
      const parts: Blob[] = [];
      for (let number = 0; number < piecesIn(found.size); number += 1) parts.push(new Blob([await piece(file, number)]));
      return new Blob(parts, { type });
    },
    async arrived(file, size) {
      if (!(await database.get('files', file))) await note(file, size, false);
      return database.count('pieces', IDBKeyRange.bound([file, 0], [file, Infinity]));
    },
    putPiece: async (file, number, bytes) => void (await database.put('pieces', bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer, [file, number])),
    finish,
    async clearUnused(used, at) {
      for (const file of await database.getAllKeys('files')) {
        const found = await database.get('files', file);
        if (!found) continue;
        if (used.has(file)) {
          if (found.unusedSince !== undefined) await note(file, found.size, found.isWhole);
        } else if (found.unusedSince === undefined) await database.put('files', { ...found, unusedSince: at }, file);
        else if (at - found.unusedSince >= KEPT_UNUSED_FOR) await drop(file);
      }
    },
    sent: {
      get: (file) => database.get('sent', file),
      async all() {
        const [keys, values] = await Promise.all([database.getAllKeys('sent'), database.getAll('sent')]);
        return new Map(keys.map((key, i) => [key, values[i] as SentFile]));
      },
      set: async (file, sent) => void (await database.put('sent', sent, file)),
      remove: (file) => database.delete('sent', file),
    },
    uses: {
      async all() {
        const [keys, values] = await Promise.all([database.getAllKeys('uses'), database.getAll('uses')]);
        return new Map(keys.map((key, i) => [key, values[i] as string[]]));
      },
      set: async (backup, files) => void (await database.put('uses', files, backup)),
      remove: (backup) => database.delete('uses', backup),
    },
  };
}
