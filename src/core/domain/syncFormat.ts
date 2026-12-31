import { changeFormat, formatOf, isRecord, NewerVersionError, readSavedData, UnreadableDataError } from './savedData';
import { beginningWith, inOrder, isHere, isSameChange, recordFrom, shown, versionsOf, type SharedCopy, type SyncedRecord, type SyncedRecords, type SyncState, type Version } from './sync';
import { fieldOf, fieldsWith, nameIn, partOf, plainText, takeApart, type Parts } from './syncParts';
import type { FormatChange, RecordKind, RecordKinds, SavedRecord } from './types';

/** Goes up if the core changes how copies are written. An older version then asks to be updated, instead of misreading one. */
export const SYNC_FORMAT = 1;

/** What a device puts in its file for the others. */
export interface CopyFile {
  syncFormat: number;
  /** The joining rules it was made by, for each kind. */
  rules: Record<string, string>;
  formats: Record<string, number>;
  copy: SharedCopy;
}

const rulesOf = ({ joining = {}, together = [] }: RecordKind): string => plainText([joining, together.map((set) => [...set].sort()).sort()]);

export function writeCopy({ seen, devices, records, replaced }: SyncState, formats: Record<string, number>, kinds: RecordKinds): CopyFile {
  return { syncFormat: SYNC_FORMAT, rules: Object.fromEntries(Object.entries(kinds).map(([name, kind]) => [name, rulesOf(kind)])), formats, copy: { seen, devices, records, replaced } };
}

/** Another device's copy, brought to the newest format. Throws `NewerVersionError` if this version can't join it safely. */
export async function readCopy(value: unknown, kinds: RecordKinds): Promise<SharedCopy> {
  const damaged = () => new UnreadableDataError('The copy from another device is damaged and can’t be read.');
  if (!isRecord(value) || typeof value['syncFormat'] !== 'number') throw damaged();
  if (value['syncFormat'] > SYNC_FORMAT) throw new NewerVersionError('Another device has a newer version of the app. Update this one to keep syncing.');
  const { copy, rules } = value;
  if (!isRecord(copy) || !isRecord(rules)) throw damaged();
  const { formats } = readSavedData({ formats: value['formats'], records: copy['records'] }, kinds);
  if (!isCopy(copy)) throw damaged();
  // By other rules the same two changes could end differently on each device, or an amount could be dropped without asking.
  const differs = Object.keys(formats).some((name) => kinds[name] && formats[name] === formatOf(kinds[name]) && rules[name] !== rulesOf(kinds[name]));
  if (differs) throw new NewerVersionError('Your devices have different versions of the app. Update them all to keep syncing.');
  return changeCopyFormat(copy, formats, kinds);
}

/**
 * Brings a copy to the newest format, in the same way on every device, so the copies still match. A part that was there
 * before, by this name or an older one, keeps its versions. A new one counts as what the app starts with.
 */
export async function changeCopyFormat<T extends SharedCopy>(copy: T, formats: Record<string, number>, kinds: RecordKinds): Promise<T> {
  const records: SyncedRecords = {};
  let { replaced } = copy;
  for (const [name, saved] of Object.entries(copy.records)) {
    const [kind, format] = [kinds[name], formats[name]];
    if (!kind || format === undefined) continue;
    if (format === formatOf(kind)) {
      records[name] = saved;
      continue;
    }
    const bring = async (record: SavedRecord): Promise<SavedRecord> =>
      (await changeFormat({ formats: { [name]: format }, records: { [name]: { one: record } } }, { [name]: kind })).records[name]?.['one'] ?? {};
    const names = namesSince(kind, format);
    replaced = replaced.map((note) => (note.kind === name && note.field !== null ? { ...note, field: names.after(note.field)[0] ?? note.field } : note));
    const changed: [string, SyncedRecord][] = [];
    for (const [id, record] of Object.entries(saved)) {
      try {
        changed.push([id, await changeRecord(record, kind, names, bring)]);
      } catch (error) {
        // One that was deleted long ago can hold what no step expects. That it was deleted is all that matters.
        if (isHere(record)) throw error;
        changed.push([id, { here: record.here, parts: {} }]);
      }
    }
    records[name] = Object.fromEntries(changed);
  }
  return { ...copy, records, replaced };
}

/** Where each field of the newest format was in an older one. */
interface Names {
  /** Null for a field that is new, even if an older one had its name. */
  before(field: string): string | null;
  /** More than one if a step split it. */
  after(field: string): string[];
}

function namesSince(kind: RecordKind, format: number): Names {
  let names = new Map<string, string | null>();
  for (const { renamed = {} } of kind.changes.slice(format - 1)) {
    const next = new Map(names);
    for (const old of Object.values(renamed)) next.set(old, null);
    for (const [field, old] of Object.entries(renamed)) next.set(field, names.has(old) ? names.get(old) ?? null : old);
    names = next;
  }
  return {
    before: (field) => (names.has(field) ? names.get(field) ?? null : field),
    after: (old) => [...[...names].filter(([, from]) => from === old).map(([field]) => field), ...(names.has(old) ? [] : [old])],
  };
}

async function changeRecord(record: SyncedRecord, kind: RecordKind, names: Names, bring: (record: SavedRecord) => Promise<SavedRecord>): Promise<SyncedRecord> {
  const before = recordFrom(record);
  const values = takeApart(await bring(before), kind);
  const oldVersions = (field: string, name: string | null): Version[] | undefined => {
    const old = names.before(field);
    return old === null ? undefined : versionsOf(record, partOf(old, name));
  };

  /** The record as it would be with one change in use, and everything that belongs with it, so an amount is never read with another's currency. */
  const made = new Map<string, Promise<Parts>>();
  function withChange(field: string, change: Version): Promise<Parts> {
    const set = fieldsWith(kind, field).flatMap((one) => names.before(one) ?? []);
    const together = Object.keys(record.parts).filter((part) => nameIn(part) === null && (set.includes(part) || record.parts[part]?.some((version) => isSameChange(version, change))));
    const key = plainText([set, change]);
    const known = made.get(key) ?? bring({ ...before, ...Object.fromEntries(together.map((old) => {
      const versions = versionsOf(record, old) ?? [];
      return [old, (versions.find((version) => version === change) ?? versions.find((version) => isSameChange(version, change)) ?? versions[0])?.[3]];
    })) }).then((other) => takeApart(other, kind));
    made.set(key, known);
    return known;
  }
  const read = async (part: string, versions: readonly Version[]): Promise<Version[]> => {
    const changed: Version[] = [];
    for (const [place, version] of versions.entries()) {
      const value = (place === 0 ? values : await withChange(fieldOf(part), version)).get(part);
      changed.push(value === undefined ? [version[0], version[1], version[2]] : [version[0], version[1], version[2], value]);
    }
    return changed;
  };

  const isList = (field: string): boolean => kind.joining?.[field] === 'each';
  // What was taken away, or left out by a step, stays that way. Without a word on it, another device's copy would bring back an older value.
  const known = Object.keys(record.parts).flatMap((part) => names.after(fieldOf(part))
    .filter((field) => (nameIn(part) === null ? Object.hasOwn(kind.joining ?? {}, field) : isList(field))).map((field) => partOf(field, nameIn(part))));
  const parts: Record<string, Version[]> = {};
  for (const part of new Set([...values.keys(), ...known])) {
    const [field, name] = [fieldOf(part), nameIn(part)];
    const own = oldVersions(field, name);
    const inList = Object.entries(record.parts).filter(([old]) => nameIn(old) !== null && fieldOf(old) === names.before(field));
    if (own) {
      // A list that is joined as one from now on is as new as the latest change to any name in it.
      parts[part] = await read(part, name === null && !isList(field) && inList.length > 0 ? inOrder([...own, ...inList.flatMap(([, versions]) => versions)]).slice(0, 1) : own);
    } else if (name !== null) {
      // In place of a name that the step took out, or from a list that used to be joined as one.
      const [source] = inList.length > 0 ? inOrder(inList.filter(([old, versions]) => shown(versions) === true && !values.has(partOf(field, nameIn(old)))).flatMap(([, versions]) => versions)) : oldVersions(field, null) ?? [];
      parts[part] = source ? await read(part, [source]) : [beginningWith(values.get(part))];
    } else {
      // New, so nobody has changed it yet, unless it joins a set that somebody has.
      const sibling = fieldsWith(kind, field).map((other) => oldVersions(other, null)).find((versions) => versions !== undefined);
      parts[part] = sibling ? await read(part, sibling) : [beginningWith(values.get(part))];
    }
  }
  return { here: record.here, parts };
}

/** For an app's tests: a step that drops one field and adds another has to say whether that was a new name. `renamed: {}` says no. */
export async function renamingProblem({ what, change, renamed }: FormatChange, sample: SavedRecord): Promise<string | null> {
  const after = await change(structuredClone(sample));
  const isGone = Object.keys(sample).some((field) => !Object.hasOwn(after, field));
  const isNew = Object.keys(after).some((field) => !Object.hasOwn(sample, field));
  return isGone && isNew && !renamed ? `“${what}” drops a field and adds one, so it must say in \`renamed\` which is which.` : null;
}

/**
 * Null if it can't be used. Then the device has to join again under a new name, as one that already has data does, and ask
 * the user. Which of its records are older than the others' can't be told any more.
 */
export function readSyncState(value: unknown): SyncState | null {
  if (!isCopy(value) || !isRecord(value) || typeof value['me'] !== 'string') return null;
  return value as unknown as SyncState;
}

function isCopy(value: unknown): value is SharedCopy {
  if (!isRecord(value) || !isRecord(value['seen']) || !isRecord(value['devices']) || !isRecord(value['records']) || !Array.isArray(value['replaced'])) return false;
  return Object.values(value['seen']).every((count) => typeof count === 'number') && Object.values(value['records']).every((saved) => isRecord(saved) && Object.values(saved).every(
    (record) => isRecord(record) && isVersions(record['here']) && isRecord(record['parts']) && Object.values(record['parts']).every(isVersions),
  ));
}
const isVersions = (value: unknown): boolean => Array.isArray(value) && value.length > 0 && value.every(
  (version: unknown) => Array.isArray(version) && typeof version[0] === 'string' && typeof version[1] === 'number' && typeof version[2] === 'number',
);
