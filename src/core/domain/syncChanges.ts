import type { SharedCopy, SyncedRecord, SyncedRecords, SyncState } from './sync';
import { inPartOrder, isHere, type Version } from './sync';
import { joinNotes, mergeCopy } from './syncMerge';
import { plainText } from './syncParts';
import type { RecordKinds, Timestamp } from './types';

/**
 * Sending only what changed. Each device has two files for the others: its whole copy, written now and then, and a small
 * one with everything that changed since. The small one always goes back to the whole copy, so missing one of its
 * versions misses nothing. What it can't be is read on top of anything else, so each file says what it goes with.
 */

/** Which files of another device this one has joined. Saved in the same step as the joined records. */
export interface ReadMark {
  whole: string;
  /** Which of the small files since then. 0 is none yet. */
  number: number;
}
/** What a small file goes with. */
export interface ChangesMark extends ReadMark {
  /** Whoever had read this far already has all of the whole copy too, so it needn't be fetched. */
  same: ReadMark | null;
}
/** What this device last sent. Saved before sending, so a cut-off is noticed. */
export interface SentMark extends ChangesMark {
  /** `seen` as it was in the whole copy. */
  seen: Record<string, number>;
  /** How much the whole copy takes, and the small ones sent since then all together. */
  size: number;
  sentSince: number;
  /** Something changed that a small file wouldn't show. */
  isShort: boolean;
}

const isNews = (record: SyncedRecord, seen: Record<string, number>): boolean =>
  [record.here, ...Object.values(record.parts)].some((versions) => versions.some(([by, count]) => count > (Object.hasOwn(seen, by) ? seen[by] ?? 0 : 0)));

/**
 * Goes with every change to the state, whoever made it. A small file finds what to send by the names of the changes, and
 * a record can change with no new name in it, such as one that a new copy of the app starts with. Then all has to be sent.
 */
export function followChanges(sent: SentMark, before: SyncState, after: SyncState): SentMark {
  if (sent.isShort || before === after) return sent;
  const isShort = before.me !== after.me || Object.entries(after.records).some(([kind, saved]) => {
    const was = before.records[kind] ?? {};
    return saved !== was && Object.entries(saved).some(([id, record]) => (Object.hasOwn(was, id) ? was[id] : undefined) !== record && !isNews(record, sent.seen));
  });
  return isShort ? { ...sent, isShort } : sent;
}

/** Everything since the whole copy, to be joined like any other copy. */
export function changesSince(state: SyncState, { seen }: Pick<SentMark, 'seen'>): SyncState {
  const records: SyncedRecords = Object.fromEntries(Object.entries(state.records).map(([kind, saved]) => [kind, Object.fromEntries(Object.entries(saved).filter(([, record]) => isNews(record, seen)))]));
  return { ...state, records, replaced: state.replaced.filter(({ kind, id }) => Object.hasOwn(records[kind] ?? {}, id)) };
}

/** Whether the next file has to be the whole copy. By then the small ones have cost as much as one, so it is never sent often. */
export const needsWhole = (sent: SentMark | null): boolean => !sent || sent.isShort || sent.sentSince >= sent.size;

/**
 * For a new whole copy. `isSame` only if the last small file was made from this same state, and shows all of it. Otherwise
 * a device that had read that one would lack something, and never be told.
 */
export function markWhole(state: SyncState, whole: string, size: number, last: SentMark | null, isSame: boolean): SentMark {
  const same = last && isSame && !last.isShort ? { whole: last.whole, number: last.number } : null;
  return { whole, number: 0, same, seen: state.seen, size, sentSince: 0, isShort: false };
}

export const markChanges = (sent: SentMark, size: number): SentMark => ({ ...sent, number: sent.number + 1, sentSince: sent.sentSince + size });

/** The sender's whole copy as it was when it made the small file, for a device that has to fetch both. */
export function wholeWith(whole: SharedCopy, changes: SharedCopy): SharedCopy {
  const kinds = Object.keys({ ...whole.records, ...changes.records });
  const records = Object.fromEntries(kinds.map((kind) => [kind, { ...whole.records[kind], ...changes.records[kind] }]));
  return { seen: changes.seen, devices: changes.devices, records, replaced: joinNotes([...changes.replaced, ...whole.replaced]) };
}

const prints = new WeakMap<SyncedRecord, number>();
/** Of some text, in 52 bits. Not for secrets, only to notice a difference. */
function printOf(text: string): number {
  let [one, two] = [0xdeadbeef, 0x41c6ce57];
  for (let place = 0; place < text.length; place += 1) {
    const code = text.charCodeAt(place);
    one = Math.imul(one ^ code, 2654435761);
    two = Math.imul(two ^ code, 1597334677);
  }
  one = Math.imul(one ^ (one >>> 16), 2246822507) ^ Math.imul(two ^ (two >>> 13), 3266489909);
  two = Math.imul(two ^ (two >>> 16), 2246822507) ^ Math.imul(one ^ (one >>> 13), 3266489909);
  return (two >>> 0) * 2 ** 20 + ((one >>> 0) >>> 12);
}

/** A short number for all the records. Each record's own is kept, so only those that changed are worked out again. */
export function fingerprint({ records }: Pick<SharedCopy, 'records'>): number {
  let total = 0;
  for (const [kind, saved] of Object.entries(records)) for (const [id, record] of Object.entries(saved)) {
    const own = prints.get(record) ?? printOf(plainText(record));
    prints.set(record, own);
    // Added up, so the order of the records makes no difference.
    total = (total + printOf(`${kind} ${id} ${own}`)) % 2 ** 52;
  }
  return total;
}

/**
 * Whether two devices that have taken in the same changes hold different records. That should never be, so it means that
 * something was missed, and the whole copy is fetched. If one knows of a change that the other doesn't, nothing can be said.
 */
export const isDifferent = (mine: SyncState, seen: Record<string, number>, theirPrint: number): boolean =>
  hasSeenTheSame(mine, seen) && fingerprint(mine) !== theirPrint;

/** Whether both have taken in the same changes. Then there is nothing to join, and joining could only spread a fault. */
export const hasSeenTheSame = (mine: SyncState, seen: Record<string, number>): boolean => {
  const counts = (all: Record<string, number>) => plainText(Object.fromEntries(Object.entries(all).filter(([, count]) => count > 0)));
  return counts(mine.seen) === counts(seen);
};

/**
 * Puts two devices right that should hold the same and don't (`isDifferent`). Each says that it has seen everything the
 * other has, and for one of them that is wrong. So wherever they differ, nothing is taken as replaced: a field that is
 * asked about keeps both values, any other the later one, and an item that either still has stays. What comes out counts
 * as this device's own new changes, or the other device would take it for old.
 */
export function repairWith(mine: SyncState, theirs: SharedCopy, kinds: RecordKinds, now: Timestamp): SyncState {
  const joined = mergeCopy({ ...mine, seen: {} }, { ...theirs, seen: {} }, kinds, now);
  let count = Math.max(mine.seen[mine.me] ?? 0, theirs.seen[mine.me] ?? 0);
  const records = Object.fromEntries(Object.entries(joined.records).map(([kind, saved]) => [kind, Object.fromEntries(Object.entries(saved).map(([id, record]): [string, SyncedRecord] => {
    const theirOwn = theirs.records[kind]?.[id];
    if (theirOwn && plainText(record) === plainText(theirOwn) && record === mine.records[kind]?.[id]) return [id, record];
    // One change to several fields stays one, so a set stays whole.
    const names = new Map<string, number>();
    const asOurs = ([by, number, at, ...value]: Version): Version => {
      const name = `${by} ${number}`;
      if (!names.has(name)) names.set(name, count += 1);
      // Just later than the one it stands for, so it is the one in use on both.
      return [mine.me, names.get(name) ?? count, at + 1, ...value];
    };
    // A device's own later change does replace its earlier one, whatever was missed.
    const latest = (versions: Version[]) => versions.filter(([by, number]) => !versions.some(([other, later]) => other === by && later > number));
    const parts = Object.fromEntries(Object.entries(record.parts).map(([part, versions]) => [part, inPartOrder(part, latest(versions).map(asOurs))]));
    return [id, { here: [asOurs(['here', 0, Math.max(...record.here.map(([, , at]) => at)), isHere(record)])], parts }];
  }))]));
  const seen = { ...mine.seen };
  for (const [by, number] of Object.entries(theirs.seen)) seen[by] = Math.max(seen[by] ?? 0, number);
  return { ...joined, records, seen: { ...seen, [mine.me]: count } };
}

/** Whether a small file can be joined by a device that has read this far. If not, it fetches the whole copy first. */
export function canJoinChanges(read: ReadMark | null, { whole, same }: ChangesMark): boolean {
  if (!read) return false;
  return read.whole === whole || (same !== null && read.whole === same.whole && read.number >= same.number);
}

/** How far a device has read after joining a small file. An old one that arrives late takes nothing back. */
export const markRead = (read: ReadMark | null, { whole, number }: ReadMark): ReadMark => ({ whole, number: read?.whole === whole ? Math.max(read.number, number) : number });
