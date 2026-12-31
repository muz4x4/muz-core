import { isWorthZipping, markOf, newFileKey, openPieceLock, type PieceLock } from '../backup';
import { addGently, createChecksum, type FileRef, type Timestamp } from '../domain';
import { PIECE, piecesIn, type Bytes, type FileStore, type KeptFile, type SentFile } from '../storage';
import { DriveError, MOST_AT_ONCE, type DriveFile, type GoogleDrive, type Upload } from './googleDrive';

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
  /** What is there already, what can still be sent, and what is neither there nor on this device. */
  sort(refs: Iterable<FileRef>): Promise<{ there: Record<string, KeptFile & { id: string }>; pending: FileRef[]; lost: FileRef[] }>;
  /** Remembers one that this device sent, after it had forgotten. */
  adopt(file: string, kept: KeptFile & { id: string }): Promise<void>;
  /** Sends one, or the rest of one. `onPart` says how much of it is there. */
  send(ref: FileRef, folderId: string, stop: AbortSignal, onPart: (part: number) => void): Promise<void>;
  /** Bins what no backup from this device uses. `newest` counts even if the list doesn't have it yet. `readUses` opens a backup to see, and gives null if it can't. */
  clearOut(files: readonly DriveFile[], used: ReadonlySet<string>, newest: string | null, readUses: (backup: DriveFile) => Promise<string[] | null>): Promise<string[]>;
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
  async function prepare(file: string, size: number, old: SentFile | undefined): Promise<SentFile> {
    const before = old?.account !== account() ? undefined : old.isThere ? old : old.before;
    const start = { id: await newId(), isThere: false, session: null, account: account(), sentAt: 0, ...(before ? { before } : {}) };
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
    return { ...start, sum: sum.end(), size: sizes.reduce((total, one) => total + one, 0), lock: { key, piece: PIECE, sizes, isZipped }, marks };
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
    let far: Upload = session ? await google.howFar(session, size, sent.far) : 'over';
    for (let tries = 0; far !== 'done'; ) {
      if (far === 'over') {
        // It may have finished without the answer getting back.
        if (!isNew && (await google.findWhole(id, sum))) return;
        if ((tries += 1) > 2) throw new DriveError('busy');
        session = await google.begin(details, size, folderId);
        await store.sent.set(ref.file, { ...sent, session, far: 0 });
        far = { at: 0 };
        isNew = false;
      }
      if (stop.aborted) throw new DriveError('unreachable');
      onPart(far.at / size);
      const bytes = await read(far.at, Math.min(far.at + PIECE, size));
      far = await google.sendPart(session as string, bytes, far.at, size, stop);
      // Google has been given all of it and still wants more, so a part went missing without a word.
      if (typeof far === 'object' && far.at >= size) far = 'over';
      if (typeof far === 'object') await store.sent.set(ref.file, { ...sent, session, far: far.at });
    }
    if (!(await google.findWhole(id, sum))) throw new DriveError('damaged');
  }

  async function send(ref: FileRef, folderId: string, stop: AbortSignal, onPart: (part: number) => void, isRetry = false): Promise<void> {
    const before = await store.sent.get(ref.file);
    const isNew = !isCurrent(before);
    const sent = isNew ? await prepare(ref.file, ref.size, before) : before;
    if (isNew) await store.sent.set(ref.file, sent);
    try {
      await sendAll(ref, sent, isNew, folderId, stop, onPart);
    } catch (error) {
      // Neither can be put right with the same key or the same ID.
      const isSpoilt = error instanceof LockedOtherwise || (error instanceof DriveError && ['damaged', 'refused'].includes(error.reason));
      if (isSpoilt) await (sent.before ? store.sent.set(ref.file, sent.before) : store.sent.remove(ref.file));
      if (error instanceof LockedOtherwise && !isRetry) return send(ref, folderId, stop, onPart, true);
      throw error;
    }
    const { before: _before, far: _far, ...whole } = sent;
    await store.sent.set(ref.file, { ...whole, isThere: true, session: null, sentAt: now() });
  }

  return {
    async check(files) {
      const there = new Map(files.map((file) => [file.id, file]));
      const isGone = async (sent: SentFile) => {
        const found = there.get(sent.id) ?? (Math.abs(now() - sent.sentAt) < TOO_NEW ? await google.look(sent.id) : null);
        return !found || (found.sum !== null && found.sum !== sent.sum);
      };
      for (const [file, sent] of await store.sent.all()) {
        if (sent.account !== account()) continue;
        if (sent.isThere) {
          if (await isGone(sent)) await store.sent.remove(file);
        } else if (sent.before && (await isGone(sent.before))) {
          const { before: _before, ...rest } = sent;
          await store.sent.set(file, rest);
        }
      }
    },
    async sort(refs) {
      const wanted = [...refs];
      const there: Record<string, KeptFile & { id: string }> = {};
      const [pending, lost]: [FileRef[], FileRef[]] = [[], []];
      if (wanted.length === 0) return { there, pending, lost };
      const [all, sizes] = await Promise.all([store.sent.all(), store.sizes()]);
      for (const ref of wanted) {
        const sent = all.get(ref.file);
        // One in the old form is good until it has been sent again.
        const good = sent?.isThere ? sent : sent?.before;
        const isThere = good !== undefined && good.account === account();
        if (isThere) there[ref.file] = { id: good.id, sum: good.sum, ...(good.lock ? { lock: good.lock } : {}) };
        if (!sizes.has(ref.file)) {
          if (!isThere) lost.push(ref);
        } else if (!(isCurrent(sent) && sent.isThere)) pending.push(ref);
      }
      return { there, pending, lost };
    },
    adopt: (file, { id, sum, lock }) => store.sent.set(file, { id, sum, ...(lock ? { lock } : {}), size: 0, isThere: true, session: null, account: account(), sentAt: now() }),
    send,
    async clearOut(files, used, newest, readUses) {
      const own = files.filter((file) => file.deviceId === deviceId());
      const backups = own.filter(({ role }) => role === 'backup' || role === 'rollback');
      const noted = await store.uses.all();
      const uses = new Map([...noted].map(([id, { files }]) => [id, files]));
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
      const listed = new Set(backups.map(({ id }) => id));
      for (const [id, { at }] of noted) {
        // Google's list can lag behind, so one that isn't in it may only be new.
        if (listed.has(id) || id === newest || Math.abs(now() - at) < TOO_NEW) continue;
        await store.uses.remove(id);
        uses.delete(id);
      }
      // The newest is known to be there. If what it uses isn't known, nothing may go.
      const newestFile = newest !== null && !uses.has(newest) ? await google.look(newest) : null;
      const needed = neededBy([...uses.values(), ...(newestFile && newestFile.uses > 0 ? [null] : [])]);
      if (!needed) return [];
      for (const [file, sent] of await store.sent.all()) {
        if (used.has(file) || !sent.isThere) needed.add(sent.id);
        if (sent.before && used.has(file)) needed.add(sent.before.id);
      }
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
