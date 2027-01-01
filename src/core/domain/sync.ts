import { compare, fieldOf, fieldsWith, nameIn, plainText, putTogether, takeApart } from './syncParts';
import type { RecordKind, RecordKinds, Records, SavedRecord, Timestamp } from './types';

/**
 * What each device keeps so that its data can be joined with the others', and how its own changes get in there.
 * `syncMerge.ts` does the joining. docs/syncing.md says why it works this way.
 */

/**
 * One value that a device gave a part of a record. `count` numbers that device's changes, so `by` and `count` name one
 * change exactly. With no `value` the part was taken away.
 */
export type Version = [by: string, count: number, at: Timestamp, value?: unknown];

/** One record's versions. A part has more than one only while devices changed it without seeing each other's change. */
export interface SyncedRecord {
  /** Whether the record exists. A deletion is a change like any other, so it stays here for good. */
  here: Version[];
  /** By part, as in `syncParts.ts`. */
  parts: Record<string, Version[]>;
}
export type SyncedRecords = Record<string, Record<string, SyncedRecord>>;

/** What one device tells the others. */
export interface SharedCopy {
  /** How many of each device's changes this copy has taken in. */
  seen: Record<string, number>;
  /** Such as `iPad`, for each device. */
  devices: Record<string, string>;
  records: SyncedRecords;
  /** Shared, because the device that joins two changes is often not the one whose change lost. */
  replaced: ReplacedValue[];
}
/** Something another device's later change took the place of, to tell the user about. */
export interface ReplacedValue {
  kind: string;
  id: string;
  /** Null when a deleted record came back, because it had been changed on another device. */
  field: string | null;
  lost: unknown;
  at: Timestamp;
  /** The change that lost, so that two devices noting the same one is one note. */
  change: string;
}
/** Kept on this device, beside its records and saved in the same step. */
export interface SyncState extends SharedCopy {
  /** The name this device's changes go by. */
  me: string;
}

/** What two devices changed to different values, for the user to settle. Fields that belong together are one question. */
export interface Question {
  kind: string;
  id: string;
  fields: readonly string[];
  /** The one in use now comes first. */
  choices: { values: SavedRecord; device: string; at: Timestamp }[];
}

/** The name of what was there before any device changed it. Every device counts as having seen that. */
const NOBODY = '';
export const isFromStart = ([by]: Version): boolean => by === NOBODY;
const makeVersion = (by: string, count: number, at: Timestamp, value: unknown): Version => (value === undefined ? [by, count, at] : [by, count, at, value]);
/** For what every device begins with. Any real change beats it. */
export const beginningWith = (value: unknown): Version => makeVersion(NOBODY, 0, 0, value);

export const isSameChange = (a: Version, b: Version): boolean => a[0] === b[0] && a[1] === b[1];
export const versionsOf = (record: SyncedRecord | undefined, part: string): Version[] | undefined => (record && Object.hasOwn(record.parts, part) ? record.parts[part] : undefined);

/** The same order on every device, latest first. */
export function inOrder(versions: readonly Version[]): Version[] {
  return [...versions].sort((a, b) => b[2] - a[2] || b[1] - a[1] || compare(b[0], a[0]) || compare(plainText(b[3]), plainText(a[3])));
}

/** As `inOrder`, but a name that somebody put in a list comes before word that somebody else, who hadn't seen that, took it out. */
export function inPartOrder(part: string, versions: readonly Version[]): Version[] {
  const ordered = inOrder(versions);
  return nameIn(part) === null ? ordered : [...ordered.filter(([, , , value]) => value === true), ...ordered.filter(([, , , value]) => value !== true)];
}

/** The value in use: the latest. Every device has the same versions, so every device picks the same one. */
export const shown = (versions: readonly Version[]): unknown => versions[0]?.[3];
/** An edit beats a deletion that hadn't seen it. */
export const isHere = ({ here }: SyncedRecord): boolean => here.some(([, , , value]) => value === true);

/** Later than whatever it replaces, even if this device's clock is behind. */
const timeAfter = (versions: readonly Version[], now: Timestamp): Timestamp => versions.reduce((latest, [, , at]) => Math.max(latest, at + 1), now);

/** Short, because it goes beside every change this device makes. */
export const newDeviceName = (): string => crypto.randomUUID().replaceAll('-', '').slice(0, 12);

const nothingYet = (me: string, device: string): SyncState => ({ me, seen: { [me]: 0 }, devices: { [me]: device }, records: {}, replaced: [] });

/**
 * Begins syncing with what is on this device. `at` is when it was last changed. `others` is what the other devices have
 * already. Something that every copy of the app starts with isn't this device's change, unless the others haven't got it.
 * For a kind that none of them has had yet, they will all get it with an update, so one that is gone here was deleted.
 */
export function beginSync(records: Records, kinds: RecordKinds, me: string, device: string, at: Timestamp, others?: SyncedRecords): SyncState {
  const start = Object.fromEntries(Object.entries(records).map(([name, saved]) => [name, Object.fromEntries(Object.entries(kinds[name]?.first?.() ?? {})
    .filter(([id]) => (others && !Object.hasOwn(others, name)) || (Object.hasOwn(saved, id) && (!others || Object.hasOwn(others[name] ?? {}, id))))
    .map(([id, record]) => [id, begin(record, kinds[name])]))]));
  const state = noteChanges({ ...nothingYet(me, device), records: start }, {}, records, kinds, at);
  // Never 0, or a device that it hasn't met would seem to have seen all of it.
  return { ...state, seen: { ...state.seen, [me]: Math.max(state.seen[me] ?? 0, 1) } };
}

/**
 * Moves a device here from an app's own syncing. `shared` is the last copy that the old syncing agreed on, the same one
 * for every device that moves. What this device has beyond that is noted as its own change, so nothing comes in twice,
 * nothing deleted comes back, and what it never got to send is joined like any other change.
 */
export function moveToSync(shared: Records, records: Records, kinds: RecordKinds, me: string, device: string, at: Timestamp): SyncState {
  const begun = Object.fromEntries(Object.entries(shared).map(([kind, saved]) => [kind, Object.fromEntries(Object.entries(saved).map(([id, record]) => [id, begin(record, kinds[kind])]))]));
  return noteChanges({ ...nothingYet(me, device), records: begun }, {}, records, kinds, at);
}

const begin = (record: SavedRecord, kind: RecordKind | undefined): SyncedRecord => ({
  here: [beginningWith(true)], parts: Object.fromEntries([...takeApart(record, kind)].map(([part, value]) => [part, [beginningWith(value)]])),
});

/**
 * Notes whatever this device has just changed, by comparing the records with the versions. So nothing that changes
 * records, such as a restore, needs to say what it did. `before` only saves looking at records that are the same.
 */
export function noteChanges(state: SyncState, before: Records, after: Records, kinds: RecordKinds, now: Timestamp): SyncState {
  const count = (state.seen[state.me] ?? 0) + 1;
  const make: Make = (old, value) => [makeVersion(state.me, count, timeAfter(old, now), value)];
  let isChanged = false;
  let isCounted = false;
  const records: SyncedRecords = { ...state.records };
  for (const kind of new Set([...Object.keys(state.records), ...Object.keys(after)])) {
    const [known, was, current] = [state.records[kind] ?? {}, before[kind], after[kind] ?? {}];
    if (was !== undefined && was === current) continue;
    // An update brought this kind, and brings every other device the same.
    const first = Object.hasOwn(state.records, kind) ? {} : kinds[kind]?.first?.() ?? {};
    const next = { ...known };
    for (const id of new Set([...Object.keys(known), ...Object.keys(current)])) {
      const record = Object.hasOwn(current, id) ? current[id] : undefined;
      const old = Object.hasOwn(known, id) ? known[id] : undefined;
      if (old && record && was && Object.hasOwn(was, id) && was[id] === record) continue;
      if (!old && record && Object.hasOwn(first, id) && plainText(first[id]) === plainText(record)) {
        next[id] = begin(record, kinds[kind]);
        isChanged = true;
        continue;
      }
      const noted = noteRecord(old, record, kinds[kind], make);
      if (noted === old || !noted) continue;
      next[id] = noted;
      isChanged = isCounted = true;
    }
    records[kind] = next;
  }
  if (!isChanged) return state;
  return { ...state, records, ...(isCounted ? { seen: { ...state.seen, [state.me]: count } } : {}) };
}

/** A new version in place of the old ones, which it has seen. */
type Make = (old: readonly Version[], value: unknown) => Version[];

function noteRecord(old: SyncedRecord | undefined, record: SavedRecord | undefined, kind: RecordKind | undefined, make: Make): SyncedRecord | undefined {
  if (!record) return old && isHere(old) ? { ...old, here: make(old.here, false) } : old;
  const values = takeApart(record, kind);
  const all = new Set([...Object.keys(old?.parts ?? {}), ...values.keys()]);
  const changed = [...all].filter((part) => {
    const versions = versionsOf(old, part);
    return !versions || plainText(shown(versions)) !== plainText(values.get(part));
  });
  if (old && isHere(old) && changed.length === 0) return old;
  // A change says that the record is wanted, so a deletion that hadn't seen it doesn't take it.
  return { here: make(old?.here ?? [], true), parts: { ...old?.parts, ...replaceParts(old, changed, values, kind, make) } };
}

/** Parts that belong together all get a version of the same change, so no device can end up with half of each. */
function replaceParts(old: SyncedRecord | undefined, changed: readonly string[], values: ReadonlyMap<string, unknown>, kind: RecordKind | undefined, make: Make): Record<string, Version[]> {
  const parts: Record<string, Version[]> = {};
  for (const part of changed) {
    if (Object.hasOwn(parts, part)) continue;
    // One that the record hasn't got counts too: having no currency is part of what a price means.
    const set = part === fieldOf(part) ? fieldsWith(kind, part) : [part];
    const before = set.flatMap((field) => versionsOf(old, field) ?? []);
    for (const field of set) parts[field] = make(before, values.get(field));
  }
  return parts;
}

/** The records as the versions have them. One that hasn't changed is the same object as in `before`, so its row isn't drawn again. */
export function recordsIn({ records }: Pick<SharedCopy, 'records'>, before: Records): Records {
  let isChanged = false;
  const next = Object.fromEntries(Object.keys({ ...before, ...records }).map((kind) => {
    const [was, versions] = [before[kind] ?? {}, records[kind] ?? {}];
    const made: [string, SavedRecord][] = [];
    for (const id of new Set([...Object.keys(was), ...Object.keys(versions)])) {
      const synced = Object.hasOwn(versions, id) ? versions[id] : undefined;
      if (!synced || !isHere(synced)) continue;
      const record = recordFrom(synced);
      const old = Object.hasOwn(was, id) ? was[id] : undefined;
      made.push([id, old && plainText(old) === plainText(record) ? old : record]);
    }
    if (Object.hasOwn(before, kind) && made.length === Object.keys(was).length && made.every(([id, record]) => was[id] === record)) return [kind, was];
    isChanged = true;
    return [kind, Object.fromEntries(made)];
  }));
  return isChanged ? next : before;
}

export const recordFrom = ({ parts }: SyncedRecord): SavedRecord => putTogether(Object.entries(parts).map(([part, versions]) => [part, shown(versions)] as const));

export function questionsIn(state: SharedCopy, kinds: RecordKinds): Question[] {
  return Object.keys(state.records).sort(compare).flatMap((kind) => Object.entries(state.records[kind] ?? {}).sort(([a], [b]) => compare(a, b)).flatMap(([id, record]) => {
    if (!isHere(record)) return [];
    const open = Object.keys(record.parts).filter((part) => kinds[kind]?.joining?.[part] === 'ask' && (record.parts[part]?.length ?? 0) > 1).sort(compare);
    const sets = new Map(open.map((field) => [fieldsWith(kinds[kind], field).join('\n'), fieldsWith(kinds[kind], field)]));
    return [...sets.values()].flatMap((fields) => {
      const choices = choicesFor(record, fields, state.devices);
      return choices.length > 1 ? [{ kind, id, fields, choices }] : [];
    });
  }));
}

function choicesFor(record: SyncedRecord, fields: readonly string[], devices: Record<string, string>): Question['choices'] {
  const all = inOrder(fields.flatMap((field) => versionsOf(record, field) ?? []));
  const changes = all.filter((version, place) => all.findIndex((other) => isSameChange(version, other)) === place);
  // More than one only when two devices read one change differently, each after changing its format by itself.
  const readingsOf = (change: Version) => Math.max(...fields.map((field) => (versionsOf(record, field) ?? []).filter((version) => isSameChange(version, change)).length));
  const choices = changes.flatMap((change) => Array.from({ length: readingsOf(change) }, (_, reading) => ({ change, reading }))).map(({ change, reading }) => ({
    values: Object.fromEntries(fields.flatMap((field) => {
      const versions = versionsOf(record, field) ?? [];
      const readings = versions.filter((version) => isSameChange(version, change));
      // Never from another change, or the choice would be one that nobody made.
      const value = (readings[Math.min(reading, readings.length - 1)] ?? versions.find(isFromStart))?.[3];
      return value === undefined ? [] : [[field, value]];
    })),
    device: devices[change[0]] ?? '', at: change[2],
  }));
  return choices.filter(({ values }, place) => choices.findIndex((other) => plainText(other.values) === plainText(values)) === place);
}

/**
 * Closes a question with the values the user chose. It is a new change, so every device learns that it is settled. Gives
 * back `state` itself if that is no longer the question, or the answer would throw away an amount the user never saw.
 */
export function settle(state: SyncState, question: Question, values: SavedRecord, kinds: RecordKinds, now: Timestamp): SyncState {
  const { kind, id, fields } = question;
  const record = state.records[kind]?.[id];
  if (!record) return state;
  const open = questionsIn({ ...state, records: { [kind]: { [id]: record } } }, kinds);
  if (!open.some((one) => plainText(one) === plainText(question))) return state;
  const count = (state.seen[state.me] ?? 0) + 1;
  const at = timeAfter([...record.here, ...fields.flatMap((field) => versionsOf(record, field) ?? [])], now);
  const next: SyncedRecord = {
    here: [makeVersion(state.me, count, at, true)],
    parts: { ...record.parts, ...Object.fromEntries(fields.map((field) => [field, [makeVersion(state.me, count, at, values[field])]])) },
  };
  return { ...state, seen: { ...state.seen, [state.me]: count }, records: { ...state.records, [kind]: { ...state.records[kind], [id]: next } } };
}

/** After a restore, what is in use is the answer to every question. */
export function settleAll(state: SyncState, kinds: RecordKinds, now: Timestamp): SyncState {
  return questionsIn(state, kinds).reduce((next, question) => settle(next, question, question.choices[0]?.values ?? {}, kinds, now), state);
}

/**
 * Whether another device knows of changes by this one that it never sent, going by `sent`, the last number it did send.
 * Its data went back in time, so `renameDevice` comes before joining anything.
 */
export const isBehindItself = ({ me }: SyncState, theirs: SharedCopy, sent: number): boolean => (Object.hasOwn(theirs.seen, me) ? theirs.seen[me] ?? 0 : 0) > sent;

/**
 * Gives this device a new name, with whatever it changed after its last copy under that. For when its own file in Drive
 * isn't the one it sent: its data went back in time, or was moved to a second device, so the old name now means two things.
 */
export function renameDevice(state: SyncState, me: string, sent: number): SyncState {
  const old = state.me;
  const count = state.seen[old] ?? 0;
  const rename = (versions: Version[]): Version[] => versions.map(([by, change, ...rest]) => (by === old && change > sent ? [me, change, ...rest] : [by, change, ...rest]));
  const records = Object.fromEntries(Object.entries(state.records).map(([kind, saved]) => [kind, Object.fromEntries(Object.entries(saved).map(([id, { here, parts }]) => [id, {
    here: inOrder(rename(here)), parts: Object.fromEntries(Object.entries(parts).map(([part, versions]) => [part, inPartOrder(part, rename(versions))])),
  }]))]));
  return { ...state, me, seen: { ...state.seen, [old]: Math.min(count, sent), [me]: count }, devices: { ...state.devices, [me]: state.devices[old] ?? '' }, records };
}
