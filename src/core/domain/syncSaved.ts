import { isRecord } from './savedData';
import type { SharedCopy, SyncState, Version } from './sync';
import { followChanges, type ReadMark, type SentMark } from './syncChanges';
import { readSyncState } from './syncFormat';
import { plainText } from './syncParts';
import type { Timestamp } from './types';

/** One of this device's own two files in Google Drive. */
export interface OwnFile {
  id: string;
  /** The SHA-256 of what was last sent. Saved before sending. */
  sum: string;
  /** Drive has said that it holds just that. */
  isThere: boolean;
  /** The name of the whole copy it is, or goes with. */
  goesWith: string;
}

/** Everything syncing keeps on this device. Saved with the records in one step, so the two can't disagree. */
export interface SyncSaved {
  state: SyncState;
  /** Off, this device goes on noting its own changes, so that it can carry on later. */
  isOn: boolean;
  /** The Google account it syncs through. */
  account: string;
  /** The version of the app that read the others' files. An older one may have left out what it didn't know. */
  version: string;
  sent: SentMark | null;
  whole: OwnFile | null;
  changes: OwnFile | null;
  /** Which passphrase they are locked with. */
  lock: string;
  /** What the last few files sent add up to, whether or not they arrived. Anything else under this device's name is another's. */
  tried: string[];
  /** Those that arrived, with the number of this device's last change in each. Newest last. */
  arrived: { sum: string; count: number; isWhole: boolean }[];
  /** `seen` in the last file sent. */
  told: Record<string, number>;
  /** How far each other device's files have been read. `key` says which small file that was. */
  read: Record<string, ReadMark & { key: string }>;
  repairedAt: Timestamp | null;
  /** Putting right didn't last, so it waits for the user. */
  isStopped: boolean;
  /** The names this device had before. Their files go to the bin once everything in them is here and in its own. */
  former: string[];
}
/** What is saved for a device that doesn't sync, or whose details couldn't be read and have to be made again. */
export type SyncPlace = SyncSaved | 'lost' | null;

const KEPT_TRIES = 12;
const KEPT_ARRIVED = 10;
const KEPT_WHOLES = 20;
/** Enough of a checksum to know a file by. It goes along with every change sent. */
const SHORT = 12;

export const beginSaved = (state: SyncState, account: string, version: string, read: SyncSaved['read']): SyncSaved =>
  ({ state, isOn: true, account, version, sent: null, whole: null, changes: null, lock: '', tried: [], arrived: [], told: {}, read, repairedAt: null, isStopped: false, former: [] });

/** For every change to the state, whatever made it. */
export const withState = (saved: SyncSaved, state: SyncState): SyncSaved =>
  (state === saved.state ? saved : { ...saved, state, sent: saved.sent && followChanges(saved.sent, saved.state, state) });

export const noteTry = (tried: readonly string[], sum: string): string[] => [...tried, sum].slice(-KEPT_TRIES);

/** Whole copies are rare, so they reach further back. */
export function noteArrival(arrived: SyncSaved['arrived'], one: SyncSaved['arrived'][number]): SyncSaved['arrived'] {
  const all = [...arrived, one];
  const wholes = all.filter(({ isWhole }) => isWhole).slice(-KEPT_WHOLES);
  const last = all.slice(-KEPT_ARRIVED);
  return all.filter((entry) => wholes.includes(entry) || last.includes(entry));
}

/** After an update, every other device is read again, and this one's own files are written again in the new format. */
export function openSyncPlace(value: unknown, version: string): SyncPlace {
  if (value === undefined || value === null) return null;
  const isUsable = isRecord(value) && readSyncState(value['state']) !== null && typeof value['account'] === 'string' && isRecord(value['read']) && Array.isArray(value['tried']) && Array.isArray(value['arrived']);
  if (!isUsable) return 'lost';
  const saved = value as unknown as SyncSaved;
  return saved.version === version ? saved : { ...saved, version, read: {}, sent: saved.sent && { ...saved.sent, isShort: true } };
}

/** What goes in this device's next file, for `sharedWith`. */
export const sentBefore = ({ arrived }: Pick<SyncSaved, 'arrived'>): string[] => arrived.map(({ sum }) => sum.slice(0, SHORT));

/**
 * The last of this device's changes that a file under its own name shares with it, when that file isn't one it sent.
 * Either its data went back in time, and the file is its own from later, or a second device was given its data.
 * `before` is what the writer of that file had sent before. The last file that both know is where they parted.
 */
export function sharedWith({ state, arrived }: Pick<SyncSaved, 'state' | 'arrived'>, theirs: SharedCopy, before: readonly string[]): number {
  const known = arrived.findLast(({ sum }) => before.includes(sum.slice(0, SHORT)));
  if (known) return known.count;
  // Whatever isn't there to the letter may never have been sent. Too low counts a change twice, and too high loses one.
  const { me } = state;
  let last = Math.min(state.seen[me] ?? 0, Object.hasOwn(theirs.seen, me) ? theirs.seen[me] ?? 0 : 0);
  const look = (mine: readonly Version[], others: readonly Version[] = []) => {
    for (const version of mine) if (version[0] === me && version[1] <= last && !others.some((other) => plainText(other) === plainText(version))) last = version[1] - 1;
  };
  for (const [kind, saved] of Object.entries(state.records)) for (const [id, record] of Object.entries(saved)) {
    const other = theirs.records[kind]?.[id];
    look(record.here, other?.here);
    for (const [part, versions] of Object.entries(record.parts)) look(versions, other?.parts[part]);
  }
  return last;
}
