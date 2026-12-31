import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { createSaveLimit, limited } from './saveLimit';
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
  /** How many bytes went into each piece but the last, before it was compressed and locked. */
  piece: number;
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
  /** How much of it Google has said it has, in case the browser doesn't show that when asked again. */
  far?: number;
  /** The one that is there already, in the other form. It is good until this one is there too. */
  before?: SentFile;
  /** Whose Drive it is in. */
  account: string;
  sentAt: Timestamp;
}

/** The files that a backup in Drive uses, by their IDs there, and when that was noted. */
export interface NotedUses {
  files: string[];
  at: Timestamp;
}

/** Part of a file that should be here isn't. */
export class MissingPieceError extends Error {
  override name = 'MissingPieceError';
}

interface FilesDatabase extends DBSchema {
  files: { key: string; value: StoredFile };
  pieces: { key: [string, number]; value: ArrayBuffer };
  sent: { key: string; value: SentFile };
  /** The files each backup in Drive uses, by the backup's ID there. */
  uses: { key: string; value: NotedUses };
}

/** The contents of attached files, by their SHA-256. Bytes and not a `Blob`, which Safari's engine can't always store. */
export interface FileStore {
  /** Reads it a piece at a time. The same file twice is kept once. */
  add(blob: Blob, name: string): Promise<FileRef>;
  /** Null if it isn't on this device, or not all of it. */
  sizeOf(file: string): Promise<number | null>;
  /** The size of every file that is here whole. */
  sizes(): Promise<Map<string, number>>;
  /** Keeps those that are here for another week, because something is about to use them. Gives back the ones that aren't here whole. */
  claim(files: Iterable<string>): Promise<Set<string>>;
  /** Part `number`, counting from 0. */
  piece(file: string, number: number): Promise<Bytes>;
  read(file: string, type: string): Promise<Blob | null>;
  /** How many pieces of one that is being fetched are here. */
  arrived(file: string, size: number): Promise<number>;
  putPiece(file: string, number: number, bytes: Bytes): Promise<void>;
  /** Counts it as here only if its contents are what its name says. Otherwise what arrived is dropped. */
  finish(file: string, size: number): Promise<boolean>;
  /** At once, for one that didn't fit. */
  drop(file: string): Promise<void>;
  /** Drops what nothing has used for a week. */
  clearUnused(used: ReadonlySet<string>, now: Timestamp): Promise<void>;
  sent: {
    get(file: string): Promise<SentFile | undefined>;
    all(): Promise<Map<string, SentFile>>;
    set(file: string, sent: SentFile): Promise<void>;
    remove(file: string): Promise<void>;
  };
  uses: {
    all(): Promise<Map<string, NotedUses>>;
    set(backup: string, files: string[]): Promise<void>;
    remove(backup: string): Promise<void>;
  };
}

export const piecesIn = (size: number): number => Math.max(1, Math.ceil(size / PIECE));

/** Opened only once something needs it, so a fault here can't stop an app from starting, and an app without files never has one. */
export function openFileStore(repoName: string, now: () => Timestamp = Date.now): FileStore {
  let opening: Promise<IDBPDatabase<FilesDatabase>> | null = null;
  const forget = () => { opening = null; };
  const open = () => openDB<FilesDatabase>(`${repoName}-files`, 1, {
    upgrade(files) {
      files.createObjectStore('files');
      files.createObjectStore('pieces');
      files.createObjectStore('sent');
      files.createObjectStore('uses');
    },
    blocking: (_current, _blocked, event) => {
      forget();
      (event.target as IDBDatabase).close();
    },
    terminated: forget,
  });
  const limit = createSaveLimit();
  const reach = () => (opening ??= limit(open).then((database) => limited(database, limit)).catch((error: unknown) => {
    forget();
    throw error;
  }));

  const whole = async (file: string) => {
    const found = await (await reach()).get('files', file);
    return found?.isWhole ? found : null;
  };
  /** In one go, because asking for thousands one at a time is slow. */
  async function sizes(): Promise<Map<string, number>> {
    const database = await reach();
    const [keys, values] = await Promise.all([database.getAllKeys('files'), database.getAll('files')]);
    return new Map(keys.flatMap((key, i) => (values[i]?.isWhole ? [[key, values[i].size] as const] : [])));
  }
  async function piece(file: string, number: number): Promise<Bytes> {
    const found = await (await reach()).get('pieces', [file, number]);
    if (!found) throw new MissingPieceError('Part of an attached file is missing from this device.');
    return new Uint8Array(found);
  }
  const piecesOf = (file: string) => IDBKeyRange.bound([file, 0], [file, Infinity]);
  async function drop(file: string): Promise<void> {
    const database = await reach();
    await limit(async () => {
      const transaction = database.transaction(['files', 'pieces'], 'readwrite');
      await transaction.objectStore('files').delete(file);
      await transaction.objectStore('pieces').delete(piecesOf(file));
      await transaction.done;
    });
  }
  /** False if it isn't here whole. In one step, so that it can't be dropped between the look and the note. */
  async function renew(file: string): Promise<boolean> {
    const database = await reach();
    return limit(async () => {
      const transaction = database.transaction(['files', 'pieces'], 'readwrite');
      const [found, count] = await Promise.all([transaction.objectStore('files').get(file), transaction.objectStore('pieces').count(piecesOf(file))]);
      const isHere = found?.isWhole === true && count >= piecesIn(found.size);
      if (isHere) await transaction.objectStore('files').put({ size: found.size, isWhole: true, addedAt: found.addedAt }, file);
      await transaction.done;
      return isHere;
    });
  }
  const note = async (file: string, size: number, isWhole: boolean) => (await reach()).put('files', { size, isWhole, addedAt: now() }, file);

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
      if (await renew(file)) return ref;
      try {
        await note(file, blob.size, false);
        for (let number = 0; number < piecesIn(blob.size); number += 1) await (await reach()).put('pieces', (await read(number)).buffer, [file, number]);
        if (!(await finish(file, blob.size))) throw new Error('The file didn’t save properly.');
      } catch (error) {
        // What did fit would leave no room for anything else.
        await drop(file).catch(() => undefined);
        throw error;
      }
      return ref;
    },
    sizeOf: async (file) => (await whole(file))?.size ?? null,
    sizes,
    async claim(files) {
      const missing = new Set<string>();
      for (const file of files) if (!(await renew(file))) missing.add(file);
      return missing;
    },
    piece,
    drop,
    async read(file, type) {
      const found = await whole(file);
      if (!found) return null;
      const parts: Blob[] = [];
      for (let number = 0; number < piecesIn(found.size); number += 1) parts.push(new Blob([await piece(file, number)]));
      return new Blob(parts, { type });
    },
    async arrived(file, size) {
      const database = await reach();
      if (!(await database.get('files', file))) await note(file, size, false);
      return database.count('pieces', piecesOf(file));
    },
    putPiece: async (file, number, bytes) => void (await (await reach()).put('pieces', bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer, [file, number])),
    finish,
    async clearUnused(used, at) {
      const database = await reach();
      for (const file of await database.getAllKeys('files')) {
        // One step each, so one that is attached again at this moment is either kept or stored anew.
        await limit(async () => {
          const transaction = database.transaction(['files', 'pieces'], 'readwrite');
          const files = transaction.objectStore('files');
          const found = await files.get(file);
          if (found && used.has(file) && found.unusedSince !== undefined) await files.put({ size: found.size, isWhole: found.isWhole, addedAt: found.addedAt }, file);
          else if (found && !used.has(file) && found.unusedSince === undefined) await files.put({ ...found, unusedSince: at }, file);
          else if (found?.unusedSince !== undefined && !used.has(file) && at - found.unusedSince >= KEPT_UNUSED_FOR) {
            await Promise.all([files.delete(file), transaction.objectStore('pieces').delete(piecesOf(file))]);
          }
          await transaction.done;
        });
      }
    },
    sent: {
      get: async (file) => (await reach()).get('sent', file),
      async all() {
        const database = await reach();
        const [keys, values] = await Promise.all([database.getAllKeys('sent'), database.getAll('sent')]);
        return new Map(keys.map((key, i) => [key, values[i] as SentFile]));
      },
      set: async (file, sent) => void (await (await reach()).put('sent', sent, file)),
      remove: async (file) => (await reach()).delete('sent', file),
    },
    uses: {
      async all() {
        const database = await reach();
        const [keys, values] = await Promise.all([database.getAllKeys('uses'), database.getAll('uses')]);
        return new Map(keys.map((key, i) => [key, values[i] as NotedUses]));
      },
      set: async (backup, files) => void (await (await reach()).put('uses', { files, at: now() }, backup)),
      remove: async (backup) => (await reach()).delete('uses', backup),
    },
  };
}
