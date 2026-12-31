import { inOrder, isHere, isSameChange, versionsOf, type ReplacedValue, type SharedCopy, type SyncedRecord, type SyncedRecords, type SyncState, type Version } from './sync';
import { compare, fieldOf, nameIn, plainText } from './syncParts';
import type { RecordKinds, Timestamp } from './types';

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
      const merged = record ? mergeRecord(mine, theirs, record, other, (part) => kinds[kind]?.joining?.[part] === 'ask') : { record: other, lost: [] as Lost };
      if (merged.record === record) continue;
      next[id] = merged.record;
      isChanged = true;
      replaced.push(...merged.lost.map((lost) => ({ kind, id, ...lost, at: now })));
    }
    records[kind] = next;
  }

  const seen = { ...mine.seen };
  for (const by of Object.keys(theirs.seen)) seen[by] = Math.max(seenOf(mine, by), seenOf(theirs, by));
  const devices = { ...theirs.devices, ...mine.devices };
  const notes = joinNotes([...replaced, ...mine.replaced, ...theirs.replaced]);
  if (!isChanged && plainText([seen, devices, notes]) === plainText([mine.seen, mine.devices, mine.replaced])) return mine;
  return { ...mine, seen, devices, records, replaced: notes };
}

/** Each lost change once, and the newest first. */
function joinNotes(notes: readonly ReplacedValue[]): ReplacedValue[] {
  const byChange = new Map<string, ReplacedValue>();
  const order = (one: ReplacedValue, other: ReplacedValue) => other.at - one.at || compare(plainText(one), plainText(other));
  for (const note of notes) {
    const key = plainText([note.kind, note.id, note.field, note.change]);
    const known = byChange.get(key);
    if (!known || order(known, note) > 0) byChange.set(key, note);
  }
  return [...byChange.values()].sort(order).slice(0, KEPT_REPLACED);
}

type Lost = Pick<ReplacedValue, 'field' | 'lost' | 'change'>[];
const nameOf = ([by, count]: Version): string => `${by} ${count}`;

function mergeRecord(mine: SharedCopy, theirs: SharedCopy, a: SyncedRecord, b: SyncedRecord, isAsked: (part: string) => boolean): { record: SyncedRecord; lost: Lost } {
  if (plainText(a) === plainText(b)) return { record: a, lost: [] };
  const lost: Lost = [];
  const parts = { ...a.parts };
  // One deleted long ago can have lost its contents to a format change, which says nothing about its lists.
  const areWhole = [a, b].every((side) => Object.keys(side.parts).length > 0);
  for (const [part, versions] of Object.entries(b.parts)) {
    const old = versionsOf(a, part);
    if (!old) {
      // A name that this device's list no longer had when its format changed, though it had seen it put in.
      if (nameIn(part) === null || !areWhole || !versions.every((version) => hasSeen(mine, version))) parts[part] = versions;
    }
    else if (isAsked(part)) parts[part] = keepUnseen(mine, theirs, old, versions);
    else {
      parts[part] = inOrder([...old, ...versions]).slice(0, 1);
      lost.push(...lostFrom(mine, theirs, part, old[0], versions[0], parts[part][0]));
    }
  }
  for (const [part, versions] of Object.entries(a.parts)) {
    if (nameIn(part) !== null && areWhole && !versionsOf(b, part) && versions.every((version) => hasSeen(theirs, version))) Reflect.deleteProperty(parts, part);
  }
  const record = { here: keepUnseen(mine, theirs, a.here, b.here), parts };
  const deletion = record.here.find(([, , , value]) => value === false);
  const cameBack = deletion && isHere(record) && !(isHere(a) && isHere(b));
  return plainText(record) === plainText(a) ? { record: a, lost: [] } : { record, lost: cameBack ? [...lost, { field: null, lost: null, change: nameOf(deletion) }] : lost };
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
  // Never nothing, though it takes a device whose saved data went back in time to get here.
  return inOrder(kept.length > 0 ? kept : inOrder([...a, ...b]).slice(0, 1));
}

/** Worth a note only if neither device had seen the other's change, and they differ. */
function lostFrom(mine: SharedCopy, theirs: SharedCopy, part: string, ours: Version | undefined, other: Version | undefined, winner: Version | undefined): Lost {
  if (!ours || !other || hasSeen(theirs, ours) || hasSeen(mine, other) || plainText(ours[3]) === plainText(other[3])) return [];
  const loser = winner && isSameChange(winner, ours) ? other : ours;
  return [{ field: fieldOf(part), lost: nameIn(part) ?? loser[3], change: nameOf(loser) }];
}
