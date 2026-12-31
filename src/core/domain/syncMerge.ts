import { beginningWith, inOrder, inPartOrder, isFromStart, isHere, isSameChange, versionsOf, type ReplacedValue, type SharedCopy, type SyncedRecord, type SyncedRecords, type SyncState, type Version } from './sync';
import { compare, fieldOf, fieldsWith, nameIn, plainText } from './syncParts';
import type { RecordKind, RecordKinds, Timestamp } from './types';

/**
 * How copies of the data from several devices are joined. Every device that has read the same copies, in any order and
 * any number of times, ends with the same data, and none of it needs the devices' clocks to agree.
 */

const KEPT_REPLACED = 200;

const seenOf = ({ seen }: Pick<SharedCopy, 'seen'>, by: string): number => (Object.hasOwn(seen, by) ? seen[by] ?? 0 : 0);
const hasSeen = (copy: Pick<SharedCopy, 'seen'>, [by, count]: Version): boolean => count <= seenOf(copy, by);

/** Takes in another device's copy. Gives back `mine` itself if that adds nothing. */
export function mergeCopy(mine: SyncState, theirs: SharedCopy, kinds: RecordKinds, now: Timestamp): SyncState {
  const replaced: ReplacedValue[] = [];
  const records: SyncedRecords = { ...mine.records };
  let isChanged = false;
  for (const [kind, saved] of Object.entries(theirs.records)) {
    const known = mine.records[kind] ?? {};
    const next = { ...known };
    for (const [id, other] of Object.entries(saved)) {
      const record = Object.hasOwn(known, id) ? known[id] : undefined;
      const merged = record ? mergeRecord(mine, theirs, record, other, kinds[kind]) : { record: other, lost: [] as Lost };
      replaced.push(...merged.lost.map((lost) => ({ kind, id, ...lost, at: now })));
      if (merged.record === record) continue;
      next[id] = merged.record;
      isChanged = true;
    }
    records[kind] = next;
  }

  const seen = { ...mine.seen };
  for (const by of Object.keys(theirs.seen)) seen[by] = Math.max(seenOf(mine, by), seenOf(theirs, by));
  const devices = { ...theirs.devices, ...mine.devices };
  // One that this device already has keeps its time, so joining a file again changes nothing.
  const known = new Set(mine.replaced.map(nameOfNote));
  const notes = joinNotes([...replaced.filter((note) => !known.has(nameOfNote(note))), ...mine.replaced, ...theirs.replaced]);
  if (!isChanged && plainText([seen, devices, notes]) === plainText([mine.seen, mine.devices, mine.replaced])) return mine;
  return { ...mine, seen, devices, records, replaced: notes };
}

const nameOfNote = ({ kind, id, field, change, lost }: ReplacedValue): string => plainText([kind, id, field, change, lost]);

/** Each lost change once, and the newest first. */
export function joinNotes(notes: readonly ReplacedValue[]): ReplacedValue[] {
  const byChange = new Map<string, ReplacedValue>();
  const order = (one: ReplacedValue, other: ReplacedValue) => other.at - one.at || compare(plainText(one), plainText(other));
  for (const note of notes) {
    const key = nameOfNote(note);
    const known = byChange.get(key);
    if (!known || order(known, note) > 0) byChange.set(key, note);
  }
  return [...byChange.values()].sort(order).slice(0, KEPT_REPLACED);
}

type Lost = Pick<ReplacedValue, 'field' | 'lost' | 'change'>[];
const nameOf = ([by, count]: Version): string => `${by} ${count}`;

function mergeRecord(mine: SharedCopy, theirs: SharedCopy, a: SyncedRecord, b: SyncedRecord, kind: RecordKind | undefined): { record: SyncedRecord; lost: Lost } {
  if (plainText(a) === plainText(b)) return { record: a, lost: [] };
  const lost: Lost = [];
  const parts: Record<string, Version[]> = {};
  for (const part of Object.keys({ ...a.parts, ...b.parts })) {
    if (Object.hasOwn(parts, part)) continue;
    const [ours, other] = [versionsOf(a, part), versionsOf(b, part)];
    if (nameIn(part) !== null) {
      const kept = keepUnseen(mine, theirs, ours ?? [], other ?? []);
      // One side's list can lack a name that it had seen put in, if the list was joined as one before its format changed.
      if (ours && other) parts[part] = inPartOrder(part, atLeastOne(kept, [...ours, ...other]));
      else if (!knowsNames(ours ? b : a, part)) parts[part] = ours ?? other ?? [];
      else if (kept.length > 0) parts[part] = inPartOrder(part, kept);
    } else if (kind?.joining?.[part] === 'ask') {
      const kept = keepUnseen(mine, theirs, ours ?? [], other ?? []);
      parts[part] = ours && other ? inOrder(atLeastOne(kept, [...ours, ...other])) : ours ?? other ?? [];
      // Each says it replaced the other's, so one of them is wrong, and an amount goes. The user is told which.
      if (ours && other && kept.length === 0) lost.push(...[...ours, ...other].filter((version) => !isFromStart(version) && plainText(version[3]) !== plainText(parts[part]?.[0]?.[3])).map((version) => ({ field: part, lost: version[3], change: nameOf(version) })));
    } else {
      const set = fieldsWith(kind, part).filter((field) => versionsOf(a, field) || versionsOf(b, field));
      const winner = laterSet(set, a, b);
      for (const field of set) parts[field] = [versionsOf(winner, field)?.[0] ?? beginningWith(undefined)];
      lost.push(...lostFrom(mine, theirs, set, a, b, winner));
    }
  }
  const record = { here: inOrder(atLeastOne(keepUnseen(mine, theirs, a.here, b.here), [...a.here, ...b.here])), parts };
  const deletion = record.here.find(([, , , value]) => value === false);
  const cameBack = deletion && isHere(record) && !(isHere(a) && isHere(b));
  if (plainText(record) === plainText(a)) return { record: a, lost };
  return { record, lost: cameBack ? [...lost, { field: null, lost: null, change: nameOf(deletion) }] : lost };
}

/**
 * The side whose set of fields is in use, always whole. Its fields can come from different changes, if they weren't a set
 * before the format changed. So the latest change of each side is compared first, then the next, on every device alike.
 */
function laterSet(set: readonly string[], a: SyncedRecord, b: SyncedRecord): SyncedRecord {
  const latest = (side: SyncedRecord) => inOrder(set.map((field) => versionsOf(side, field)?.[0] ?? beginningWith(undefined)));
  const [ours, other] = [latest(a), latest(b)];
  for (const [place, version] of ours.entries()) {
    const against = other[place];
    if (against && !isSameChange(version, against)) return inOrder([version, against])[0] === version ? a : b;
  }
  const values = (side: SyncedRecord) => plainText(set.map((field) => versionsOf(side, field)?.[0] ?? null));
  return compare(values(a), values(b)) >= 0 ? a : b;
}

/** Whether a record that hasn't got a name in a list says anything by that. */
function knowsNames(record: SyncedRecord, part: string): boolean {
  const list = versionsOf(record, fieldOf(part))?.[0];
  return list !== undefined && !isFromStart(list);
}

/**
 * Every version that nobody has seen and then replaced. One that only one side has was replaced if the other side has
 * seen it, and is news if it hasn't.
 */
function keepUnseen(mine: SharedCopy, theirs: SharedCopy, a: readonly Version[], b: readonly Version[]): Version[] {
  const isIn = (list: readonly Version[], version: Version) => list.some((one) => isSameChange(one, version));
  const kept = a.filter((version) => isIn(b, version) || !hasSeen(theirs, version));
  // One change can read differently on two devices, after each changed its format by itself. Then both readings stay.
  kept.push(...b.filter((version) => (isIn(a, version) ? !a.some((one) => plainText(one) === plainText(version)) : !hasSeen(mine, version))));
  return kept;
}
/** Never nothing, though it takes a device whose saved data went back in time to get here. */
const atLeastOne = (kept: Version[], all: readonly Version[]): Version[] => (kept.length > 0 ? kept : inOrder(all).slice(0, 1));

/** Worth a note only if neither device had seen the other's change, or they read one change differently. */
function lostFrom(mine: SharedCopy, theirs: SharedCopy, set: readonly string[], a: SyncedRecord, b: SyncedRecord, winner: SyncedRecord): Lost {
  const loser = winner === a ? b : a;
  const isNews = (side: SyncedRecord, to: SharedCopy) => set.some((field) => versionsOf(side, field)?.some((version) => !hasSeen(to, version)));
  const isClash = isNews(a, theirs) && isNews(b, mine);
  return set.flatMap((field) => {
    const [used, other] = [versionsOf(winner, field)?.[0], versionsOf(loser, field)?.[0]];
    if (!other || isFromStart(other) || plainText(used?.[3]) === plainText(other[3])) return [];
    const isLost = used && isSameChange(used, other) ? true : isClash && !hasSeen(winner === a ? mine : theirs, other);
    return isLost ? [{ field, lost: other[3], change: nameOf(other) }] : [];
  });
}
