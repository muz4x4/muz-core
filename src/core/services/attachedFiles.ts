import { newFileKey, openPieceLock, isWorthZipping } from '../backup';
import { piecesIn, PIECE, StuckSaveError, type Bytes, type FileStore, type KeptFile } from '../storage';
import type { FileRef } from '../domain';

/** A cautious guess at what an iPhone can hand to its share sheet, not a measured limit. */
export const MOST_IN_A_FILE = 100 * 1024 * 1024;

/** What an app does with attached files. A record keeps the `FileRef`. */
export interface AttachedFiles {
  /** Puts it on this device. Throws an error with words for the user. */
  add(file: File): Promise<FileRef>;
  /** Null if it isn't on this device. */
  read(ref: FileRef): Promise<Blob | null>;
}

export class AttachError extends Error {
  override name = 'AttachError';
}

export const createAttachedFiles = (store: FileStore): AttachedFiles => ({
  async add(file) {
    await makeRoom(file.size);
    try {
      return await store.add(file, file.name);
    } catch (error) {
      throw new AttachError(error instanceof StuckSaveError ? error.message : error instanceof Error && error.name === 'QuotaExceededError' ? NO_ROOM : 'That file couldn’t be attached. Try again.');
    }
  },
  read: ({ file, type }) => store.read(file, type).catch(() => null),
});

const NO_ROOM = 'There isn’t enough free space on this device for that.';
/** The browser only estimates, so this just catches what clearly won't fit. */
export async function makeRoom(size: number): Promise<void> {
  const { quota, usage } = (await navigator.storage?.estimate?.().catch(() => null)) ?? {};
  if (quota !== undefined && usage !== undefined && quota - usage < size) throw new AttachError(NO_ROOM);
}

/** Every file for a backup file, in the order of their places. */
export async function packFiles(store: FileStore, refs: readonly FileRef[], isLocked: boolean): Promise<{ files: Record<string, KeptFile>; parts: Blob[]; missing: number }> {
  let missing = 0;
  const files: Record<string, KeptFile> = {};
  const parts: Blob[] = [];
  let from = 0;
  for (const { file } of refs) {
    const size = await store.sizeOf(file);
    if (size === null) {
      missing += 1;
      continue;
    }
    const count = piecesIn(size);
    const isZipped = isLocked && (await isWorthZipping(await store.piece(file, 0)));
    const key = newFileKey();
    const lock = isLocked ? await openPieceLock(key, isZipped) : null;
    const sizes: number[] = [];
    for (let number = 0; number < count; number += 1) {
      const plain = await store.piece(file, number);
      const bytes = lock ? await lock.seal(plain, number, count) : plain;
      sizes.push(bytes.length);
      // In a Blob the browser may keep it out of the app's own memory.
      parts.push(new Blob([bytes]));
    }
    files[file] = { sum: file, from, ...(lock ? { lock: { key, piece: PIECE, sizes, isZipped } } : {}) };
    from += sizes.reduce((total, one) => total + one, 0);
  }
  return { files, parts, missing };
}

/** Part of a file, as it is in the backup. */
export type ReadPart = (kept: KeptFile, from: number, to: number) => Promise<Bytes>;

/**
 * Brings files to this device from a backup, one piece at a time. What has already arrived isn't fetched again. Gives
 * back those that turned out not to be what they should. Any other failure is thrown.
 */
export async function bringFiles(store: FileStore, refs: readonly FileRef[], files: Record<string, KeptFile>, readPart: ReadPart, onStep: (ref: FileRef, done: number) => void): Promise<FileRef[]> {
  const broken: FileRef[] = [];
  let done = 0;
  for (const ref of refs) {
    const kept = files[ref.file];
    const count = piecesIn(ref.size);
    if (!kept || (kept.lock && (kept.lock.sizes.length !== count || kept.lock.piece !== PIECE))) {
      broken.push(ref);
      continue;
    }
    const { lock } = kept;
    const opener = lock ? await openPieceLock(lock.key, lock.isZipped).catch(() => null) : null;
    let isGood = !lock || opener !== null;
    for (let number = await store.arrived(ref.file, ref.size); isGood && number < count; number += 1) {
      onStep(ref, done + Math.min(number * PIECE, ref.size));
      const from = lock ? lock.sizes.slice(0, number).reduce((total, size) => total + size, 0) : number * PIECE;
      const bytes = await readPart(kept, from, lock ? from + (lock.sizes[number] ?? 0) : Math.min(from + PIECE, ref.size));
      const plain = opener ? await opener.open(bytes, number, count).catch(() => null) : bytes;
      if (plain) await store.putPiece(ref.file, number, plain).catch((error: unknown) => noRoom(store, ref, error));
      else isGood = false;
    }
    done += ref.size;
    if (!isGood || !(await store.finish(ref.file, ref.size))) broken.push(ref);
  }
  return broken;
}

/** Lets go of what did fit, or nothing else could be saved either. */
async function noRoom(store: FileStore, { file }: FileRef, error: unknown): Promise<never> {
  if (!(error instanceof Error && error.name === 'QuotaExceededError')) throw error;
  await store.drop(file).catch(() => undefined);
  throw new AttachError(NO_ROOM);
}

/** The first line of a backup file, and what comes after it. */
export async function splitBackup(file: Blob): Promise<{ text: string; rest: Blob }> {
  const LOOK = 1024 * 1024;
  let end = -1;
  for (let at = 0; at < file.size && end < 0; at += LOOK) {
    const found = new Uint8Array(await file.slice(at, at + LOOK).arrayBuffer()).indexOf(10);
    if (found >= 0) end = at + found;
  }
  return end < 0 ? { text: await file.text(), rest: new Blob([]) } : { text: await file.slice(0, end).text(), rest: file.slice(end + 1) };
}
