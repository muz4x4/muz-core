import type { SharedCopy, SyncedRecord, SyncedRecords, SyncState } from './sync';
import { inPartOrder, isFromStart, isHere, isSameChange, versionsOf, type Version } from './sync';
import { joinNotes, mergeCopy } from './syncMerge';
import { fieldsWith, nameIn, plainText } from './syncParts';
import type { RecordKind, RecordKinds, Timestamp } from './types';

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
  /** The number of this device's last change in the file being sent. */
  sending: number;
  /** The last one that Drive has said it has. `isBehindItself` and `renameDevice` go by this: too low only doubles a change, too high loses one. */
  confirmed: number;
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
  return { whole, number: 0, same, sending: state.seen[state.me] ?? 0, confirmed: last?.confirmed ?? 0, seen: state.seen, size, sentSince: 0, isShort: false };
}

/** Every time something else is sent than before, also after a try that got no answer: it may have arrived. */
export const markChanges = (sent: SentMark, state: SyncState, size: number): SentMark => ({ ...sent, sending: state.seen[state.me] ?? 0, number: sent.number + 1, sentSince: sent.sentSince + size });

/** Only once Drive has answered, and its checksum is that of what was sent. */
export const markConfirmed = (sent: SentMark): SentMark => ({ ...sent, confirmed: sent.sending });

/** Written in both files, beside the copy itself. */
export interface FileNote {
  mark: ChangesMark;
  /** Of all the sender's records, also in the small file, and the data formats they were in then. */
  print: number;
  formats: Record<string, number>;
}
export const noteFor = (state: SyncState, { whole, number, same }: SentMark, formats: Record<string, number>): FileNote =>
  ({ mark: { whole, number, same }, print: fingerprint(state), formats });

/**
 * The sender's whole copy as it was when it made the small file, for a device that has to fetch both. Null if the two
 * don't go together, because the sender wrote one of them in between. Then both are fetched again.
 */
export function wholeWith(whole: SharedCopy, { mark: of }: Pick<FileNote, 'mark'>, changes: SharedCopy, { mark }: Pick<FileNote, 'mark'>): SharedCopy | null {
  if (of.whole !== mark.whole) return null;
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
 * something was missed. If one knows of a change that the other doesn't, or their data formats differ, nothing can be said.
 */
export const isDifferent = (mine: SyncState, formats: Record<string, number>, seen: Record<string, number>, theirs: Pick<FileNote, 'print' | 'formats'>): boolean =>
  hasSeenTheSame(mine, seen) && plainText(formats) === plainText(theirs.formats) && fingerprint(mine) !== theirs.print;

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
  const before = Math.max(mine.seen[mine.me] ?? 0, theirs.seen[mine.me] ?? 0);
  let count = before;

  function repairRecord(record: SyncedRecord, ours: SyncedRecord | undefined, other: SyncedRecord | undefined, kind: RecordKind | undefined): SyncedRecord {
    // One change to several fields stays one, so a set stays whole.
    const names = new Map<string, number>();
    const asOurs = (version: Version): Version => {
      if (isFromStart(version)) return version;
      const [by, number, at, ...value] = version;
      const name = `${by} ${number}`;
      if (!names.has(name)) names.set(name, count += 1);
      // Just later than the one it stands for, so it is the one in use on both.
      return [mine.me, names.get(name) ?? count, at + 1, ...value];
    };
    const isSame = (part: string) => plainText(versionsOf(ours, part)) === plainText(versionsOf(other, part));
    const parts = Object.fromEntries(Object.entries(record.parts).map(([part, versions]) => {
      // What both have isn't wrong, and a third device may have changed it since.
      if ((nameIn(part) === null ? fieldsWith(kind, part) : [part]).every(isSame)) return [part, versions];
      // A device's later change replaces its earlier one, unless both are choices in an open question.
      const isIn = (side: SyncedRecord | undefined, version: Version) => versionsOf(side, part)?.some((one) => isSameChange(one, version)) === true;
      const latest = versions.filter((version) => !versions.some((later) => later[0] === version[0] && later[1] > version[1]
        && ![ours, other].some((side) => isIn(side, version) && isIn(side, later))));
      return [part, inPartOrder(part, latest.map(asOurs))];
    }));
    const isHereSame = ours && other && plainText(ours.here) === plainText(other.here);
    const [latest] = record.here;
    return { here: isHereSame || !latest ? record.here : [asOurs([latest[0], latest[1], latest[2], isHere(record)])], parts };
  }

  const records = Object.fromEntries(Object.entries(joined.records).map(([name, saved]) => [name, Object.fromEntries(Object.entries(saved).map(([id, record]) => {
    const [ours, other] = [mine.records[name]?.[id], theirs.records[name]?.[id]];
    return [id, ours && other && plainText(ours) === plainText(other) ? ours : repairRecord(record, ours, other, kinds[name])];
  }))]));
  const seen = { ...mine.seen };
  for (const [by, number] of Object.entries(theirs.seen)) seen[by] = Math.max(seen[by] ?? 0, number);
  // Always one more, so the other device sees that there is something to take in.
  return { ...joined, records, seen: { ...seen, [mine.me]: Math.max(count, (seen[mine.me] ?? 0) + (count > before ? 0 : 1)) } };
}

/** Whether a small file can be joined by a device that has read this far. If not, it fetches the whole copy first. */
export function canJoinChanges(read: ReadMark | null, { whole, same }: ChangesMark): boolean {
  if (!read) return false;
  return read.whole === whole || (same !== null && read.whole === same.whole && read.number >= same.number);
}

/** How far a device has read after joining a small file. An old one that arrives late takes nothing back. */
export const markRead = (read: ReadMark | null, { whole, number }: ReadMark): ReadMark => ({ whole, number: read?.whole === whole ? Math.max(read.number, number) : number });
