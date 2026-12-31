import { isWorthZipping, markOf, newFileKey, openPieceLock, type PieceLock } from '../backup';
import { addGently, createChecksum, type FileRef, type Timestamp } from '../domain';
import { PIECE, piecesIn, type Bytes, type FileStore, type KeptFile, type SentFile } from '../storage';
import { DriveError, MOST_AT_ONCE, type DriveFile, type GoogleDrive } from './googleDrive';

/** One made this lately may not be in Google's list yet. */
const TOO_NEW = 10 * 60_000;
/** Each takes two requests, so a big clear-out is spread over several backups. */
const MOST_TO_CLEAR = 100;
const IDS_AT_ONCE = 20;

interface Parts {
  repoName: string;
  google: GoogleDrive;
  store: FileStore;
  isLocked: boolean;
  deviceId(): string;
  device: string;
  account(): string;
  now(): Timestamp;
}

/** Attached files in Google Drive. Each is sent once, and backups only say where it is. */
export interface FileSender {
  /** Forgets what is no longer in Drive as it was sent, so that it is sent again. `files` is all that is there. */
  check(files: readonly DriveFile[]): Promise<void>;
  /** What is there already, and what can still be sent. One that isn't on this device or in Drive is in neither. */
  sort(refs: Iterable<FileRef>): Promise<{ there: Record<string, KeptFile & { id: string }>; pending: FileRef[] }>;
  /** Sends one, or the rest of one. `onPart` says how much of it is there. */
  send(ref: FileRef, folderId: string, stop: AbortSignal, onPart: (part: number) => void): Promise<void>;
  /** Bins what no backup from this device uses. `readUses` opens a backup to see, and gives null if it can't. */
  clearOut(files: readonly DriveFile[], used: ReadonlySet<string>, readUses: (backup: DriveFile) => Promise<string[] | null>): Promise<string[]>;
}

export function createFileSender({ repoName, google, store, isLocked, deviceId, device, account, now }: Parts): FileSender {
  const isCurrent = (sent: SentFile | undefined): sent is SentFile => sent !== undefined && sent.account === account() && (sent.lock !== undefined) === isLocked;

  let ids: string[] = [];
  /** Asked for in lots, because each request takes time. */
  async function newId(): Promise<string> {
    const id = ids.pop();
    if (id) return id;
    const [first, ...more] = await google.newIds(IDS_AT_ONCE);
    ids = more;
    return first as string;
  }

  /** Works out what will be sent, before any of it is. */
  async function prepare(file: string, size: number): Promise<SentFile> {
    const start = { id: await newId(), isThere: false, session: null, account: account(), sentAt: 0 };
    if (!isLocked) return { ...start, sum: file, size };
    const key = newFileKey();
    const isZipped = await isWorthZipping(await store.piece(file, 0));
    const lock = await openPieceLock(key, isZipped);
    const sum = createChecksum();
    const [sizes, marks]: [number[], string[]] = [[], []];
    for (let number = 0; number < piecesIn(size); number += 1) {
      const sealed = await lock.seal(await store.piece(file, number), number, piecesIn(size));
      await addGently(sum, sealed);
      sizes.push(sealed.length);
      marks.push(markOf(sealed));
    }
    return { ...start, sum: sum.end(), size: sizes.reduce((total, one) => total + one, 0), lock: { key, sizes, isZipped }, marks };
  }

  /** Reads any part of what is sent, locking it again as it goes. */
  async function openReader(file: string, { lock, marks = [], size }: SentFile): Promise<(from: number, to: number) => Promise<Bytes>> {
    const opened: PieceLock | null = lock ? await openPieceLock(lock.key, lock.isZipped) : null;
    const sizes = lock?.sizes ?? Array.from({ length: piecesIn(size) }, (_, number) => Math.min(PIECE, size - number * PIECE));
    let last: { number: number; bytes: Bytes } | null = null;
    async function piece(number: number): Promise<Bytes> {
      if (last?.number === number) return last.bytes;
      const plain = await store.piece(file, number);
      const bytes = opened ? await opened.seal(plain, number, sizes.length) : plain;
      // A newer browser may compress another way, and one key must never lock two different things.
      if (opened && markOf(bytes) !== marks[number]) throw new LockedOtherwise();
      last = { number, bytes };
      return bytes;
    }
    return async (from, to) => {
      const part = new Uint8Array(to - from);
      let start = 0;
      for (const [number, length] of sizes.entries()) {
        const [first, end] = [Math.max(from, start), Math.min(to, start + length)];
        if (first < end) part.set((await piece(number)).subarray(first - start, end - start), first - from);
        start += length;
      }
      return part;
    };
  }

  async function sendAll(ref: FileRef, sent: SentFile, isNew: boolean, folderId: string, stop: AbortSignal, onPart: (part: number) => void): Promise<void> {
    const read = await openReader(ref.file, sent);
    const { id, size, sum } = sent;
    const details = {
      id, name: isLocked ? `${repoName}-FILE-${crypto.randomUUID().slice(0, 8)}` : ref.name, role: 'file' as const, deviceId: deviceId(), device, was: sum, ...(isLocked ? {} : { type: ref.type }),
    };
    if (size <= MOST_AT_ONCE) {
      if (isNew || !(await google.findWhole(id, sum))) await google.create(details, await read(0, size), folderId, stop);
      return;
    }
    let { session } = sent;
    let far = session ? await google.howFar(session, size) : 'over';
    for (let tries = 0; far !== 'done'; ) {
      if (far === 'over') {
        // It may have finished without the answer getting back.
        if (!isNew && (await google.findWhole(id, sum))) return;
        if ((tries += 1) > 2) throw new DriveError('busy');
        session = await google.begin(details, size, folderId);
        await store.sent.set(ref.file, { ...sent, session });
        far = { at: 0 };
        isNew = false;
      }
      if (stop.aborted) throw new DriveError('unreachable');
      onPart(far.at / size);
      const bytes = await read(far.at, Math.min(far.at + PIECE, size));
      far = await google.sendPart(session as string, bytes, far.at, size, stop);
    }
    if (!(await google.findWhole(id, sum))) throw new DriveError('damaged');
  }

  async function send(ref: FileRef, folderId: string, stop: AbortSignal, onPart: (part: number) => void, isRetry = false): Promise<void> {
    const before = await store.sent.get(ref.file);
    const isNew = !isCurrent(before);
    const sent = isNew ? await prepare(ref.file, ref.size) : before;
    if (isNew) await store.sent.set(ref.file, sent);
    try {
      await sendAll(ref, sent, isNew, folderId, stop, onPart);
    } catch (error) {
      // Neither can be put right with the same key or the same ID.
      const isSpoilt = error instanceof LockedOtherwise || (error instanceof DriveError && ['damaged', 'refused'].includes(error.reason));
      if (isSpoilt) await store.sent.remove(ref.file);
      if (error instanceof LockedOtherwise && !isRetry) return send(ref, folderId, stop, onPart, true);
      throw error;
    }
    await store.sent.set(ref.file, { ...sent, isThere: true, session: null, sentAt: now() });
  }

  return {
    async check(files) {
      const there = new Map(files.map((file) => [file.id, file]));
      for (const [file, sent] of await store.sent.all()) {
        if (!sent.isThere || sent.account !== account()) continue;
        const found = there.get(sent.id) ?? (Math.abs(now() - sent.sentAt) < TOO_NEW ? await google.look(sent.id) : null);
        if (!found || (found.sum !== null && found.sum !== sent.sum)) await store.sent.remove(file);
      }
    },
    async sort(refs) {
      const [all, sizes] = await Promise.all([store.sent.all(), store.sizes()]);
      const there: Record<string, KeptFile & { id: string }> = {};
      const pending: FileRef[] = [];
      for (const ref of refs) {
        const sent = all.get(ref.file);
        const isHere = sizes.has(ref.file);
        // One in the old form is good until it has been sent again.
        if (sent?.isThere && sent.account === account()) there[ref.file] = { id: sent.id, sum: sent.sum, ...(sent.lock ? { lock: sent.lock } : {}) };
        if (isHere && !(isCurrent(sent) && sent.isThere)) pending.push(ref);
      }
      return { there, pending };
    },
    send,
    async clearOut(files, used, readUses) {
      const own = files.filter((file) => file.deviceId === deviceId());
      const backups = own.filter(({ role }) => role === 'backup' || role === 'rollback');
      const uses = await store.uses.all();
      for (const backup of backups) {
        if (uses.has(backup.id)) continue;
        if (backup.uses === 0) {
          uses.set(backup.id, []);
          continue;
        }
        const found = await readUses(backup);
        // Without knowing what this one needs, clearing out anything could spoil it.
        if (!found) return [];
        await store.uses.set(backup.id, found);
        uses.set(backup.id, found);
      }
      for (const id of uses.keys()) if (!backups.some((backup) => backup.id === id)) await store.uses.remove(id);
      const needed = neededBy(backups.map(({ id }) => uses.get(id) ?? null));
      if (!needed) return [];
      for (const [file, sent] of await store.sent.all()) if (used.has(file) || !sent.isThere) needed.add(sent.id);
      // One that somebody has changed is their work now, so it stays.
      const old = own.filter(({ role, id, sum, was }) => role === 'file' && !needed.has(id) && was !== null && sum === was).slice(0, MOST_TO_CLEAR);
      for (const { id } of old) await google.bin(id).catch(() => undefined);
      return old.map(({ id }) => id);
    },
  };
}

/** Every file that something still uses, by its ID in Drive. Null if even one user can't say, and then nothing may go. */
export function neededBy(users: readonly (readonly string[] | null)[]): Set<string> | null {
  const needed = new Set<string>();
  for (const files of users) {
    if (!files) return null;
    for (const id of files) needed.add(id);
  }
  return needed;
}

class LockedOtherwise extends Error {}
