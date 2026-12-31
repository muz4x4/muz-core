import { changeFormat, formatOf, isRecord, NewerVersionError, readSavedData, UnreadableDataError } from './savedData';
import { beginningWith, inPartOrder, isHere, isSameChange, recordFrom, shown, versionsOf, type SharedCopy, type SyncedRecord, type SyncedRecords, type SyncState, type Version } from './sync';
import { fieldOf, fieldsWith, nameIn, partOf, plainText, takeApart, type Parts } from './syncParts';
import type { JoiningRule, RecordKind, RecordKinds, SavedRecord } from './types';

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
  // A kind with nothing in it yet is there too, or the others would take the file for a damaged one.
  const nothing = Object.fromEntries(Object.keys(formats).map((name) => [name, {}]));
  return { syncFormat: SYNC_FORMAT, rules: Object.fromEntries(Object.entries(kinds).map(([name, kind]) => [name, rulesOf(kind)])), formats, copy: { seen, devices, records: { ...nothing, ...records }, replaced } };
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
    const bringAs = async (as: RecordKind, record: SavedRecord): Promise<SavedRecord> =>
      (await changeFormat({ formats: { [name]: format }, records: { [name]: { one: record } } }, { [name]: as })).records[name]?.['one'] ?? {};
    const bring: Bring = { real: (record) => bringAs(kind, record), madeUp: (record) => bringAs({ ...kind, problem: () => null }, record) };
    const names = namesSince(kind, format);
    replaced = replaced.map((note) => (note.kind === name && note.field !== null ? { ...note, field: names.nameNow(note.field) } : note));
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
  /** Null for a field that is new, even if an older one had its name. One added to a set comes from a field of that set. */
  before(field: string): string | null;
  /** More than one if a step split it, or added a field to its set. The field itself comes first. */
  after(field: string): string[];
  /** For a note about it. The old name if it is gone. */
  nameNow(field: string): string;
}

/** The old field that one comes from, and whether that is only because it was added to that field's set. */
type Origin = { from: string; isAdded: boolean } | null;

function namesSince(kind: RecordKind, format: number): Names {
  let names = new Map<string, Origin>();
  const steps = kind.changes.slice(format - 1);
  for (const [place, { renamed = {}, dropped = [], joinedBy }] of steps.entries()) {
    const was = names;
    const originOf = (field: string): Origin => (was.has(field) ? was.get(field) ?? null : { from: field, isAdded: false });
    names = new Map(was);
    for (const old of [...Object.values(renamed), ...dropped]) names.set(old, null);
    for (const [field, old] of Object.entries(renamed)) names.set(field, originOf(old));

    const next = steps[place + 1]?.joinedBy ?? kind;
    if (!joinedBy || joinedBy === 'nothing' || next === 'nothing') continue;
    const isNew = (field: string) => !Object.hasOwn(renamed, field) && (!Object.hasOwn(joinedBy.joining ?? {}, field) || dropped.includes(field));
    for (const field of Object.keys(next.joining ?? {}).filter(isNew)) {
      // A change to a set is a change to all of it, so what was added has every change made to the set before that.
      const partner = fieldsWith(next, field).filter((other) => !isNew(other)).map((other) => originOf(renamed[other] ?? other)).find((origin) => origin !== null);
      names.set(field, partner ? { from: partner.from, isAdded: true } : null);
    }
  }
  return {
    before: (field) => (names.has(field) ? names.get(field)?.from ?? null : field),
    after: (old) => {
      const found = [...names].filter(([, origin]) => origin?.from === old).sort(([, a], [, b]) => Number(a?.isAdded) - Number(b?.isAdded)).map(([field]) => field);
      return names.has(old) ? found : [old, ...found];
    },
    nameNow: (old) => (names.has(old) ? [...names].find(([, origin]) => origin?.from === old && !origin.isAdded)?.[0] ?? old : old),
  };
}

interface Bring {
  /** Must come out as one the app can use. */
  real(record: SavedRecord): Promise<SavedRecord>;
  /** One put together to see what a step makes of a value, which nobody has to be able to use. */
  madeUp(record: SavedRecord): Promise<SavedRecord>;
}

async function changeRecord(record: SyncedRecord, kind: RecordKind, names: Names, bring: Bring): Promise<SyncedRecord> {
  const before = recordFrom(record);
  const values = takeApart(await bring.real(before), kind);
  const ruleOf = (field: string): JoiningRule | undefined => kind.joining?.[field];
  const oldVersions = (field: string): Version[] | undefined => {
    const old = names.before(field);
    return old === null ? undefined : versionsOf(record, old);
  };

  /** The record as it would be with one change in use, and everything that belongs with it, so an amount is never read with another's currency. */
  const made = new Map<string, Promise<Parts>>();
  function withChange(field: string, change: Version): Promise<Parts> {
    const set = fieldsWith(kind, field).flatMap((one) => names.before(one) ?? []);
    const together = Object.keys(record.parts).filter((part) => nameIn(part) === null && (set.includes(part) || record.parts[part]?.some((version) => isSameChange(version, change))));
    const key = plainText([set, change]);
    const known = made.get(key) ?? bring.madeUp({ ...before, ...Object.fromEntries(together.map((old) => {
      const versions = versionsOf(record, old) ?? [];
      return [old, (versions.find((version) => version === change) ?? versions.find((version) => isSameChange(version, change)) ?? versions[0])?.[3]];
    })) }).then((other) => takeApart(other, kind));
    made.set(key, known);
    return known;
  }
  const withValue = ([by, count, at]: Version, value: unknown): Version => (value === undefined ? [by, count, at] : [by, count, at, value]);
  const read = async (field: string, versions: readonly Version[]): Promise<Version[]> => {
    const changed: Version[] = [];
    for (const [place, version] of versions.entries()) changed.push(withValue(version, (place === 0 ? values : await withChange(field, version)).get(field)));
    return changed;
  };

  const parts: Record<string, Version[]> = {};
  // What was taken away, or left out by a step, stays that way. Without a word on it, another device's copy would bring back an older value.
  const known = Object.keys(record.parts).filter((part) => nameIn(part) === null).flatMap((old) => names.after(old)).filter((field) => ruleOf(field) !== undefined);
  // A set is written whole, also the fields that this record hasn't got, so none is ever filled in from another change.
  const fields = [...[...values.keys()].map(fieldOf), ...known].flatMap((field) => [field, ...fieldsWith(kind, field)]);
  for (const field of new Set(fields)) {
    const own = oldVersions(field);
    const inList = Object.entries(record.parts).filter(([old]) => nameIn(old) !== null && fieldOf(old) === names.before(field));
    if (ruleOf(field) === 'each') Object.assign(parts, await changeNames(field, inList));
    // One that is new, but joins a set that somebody has changed, belongs to that change.
    const versions = own ?? fieldsWith(kind, field).map(oldVersions).find((others) => others !== undefined);
    parts[field] = versions ? await read(field, versions) : [beginningWith(values.get(field))];
  }
  return { here: record.here, parts };

  /** Each name on its own, because a step can change names, and make one of two. */
  async function changeNames(field: string, inList: readonly [string, Version[]][]): Promise<Record<string, Version[]>> {
    const sources = new Map<string, Version[][]>();
    const gone: [string, Version[]][] = [];
    for (const [old, versions] of inList) {
      const alone = takeApart(await bring.madeUp({ ...before, [fieldOf(old)]: [nameIn(old)] }), kind);
      const becomes = [...alone.keys()].filter((part) => nameIn(part) !== null && fieldOf(part) === field);
      for (const part of becomes) sources.set(part, [...(sources.get(part) ?? []), versions]);
      if (becomes.length === 0) gone.push([partOf(field, nameIn(old)), versions]);
    }
    // One that the step takes out stays known as gone, unless another now has its name.
    for (const [part, versions] of gone) if (!sources.has(part)) sources.set(part, [versions]);
    const now = [...values.keys()].filter((part) => nameIn(part) !== null && fieldOf(part) === field);
    return Object.fromEntries([...new Set([...now, ...sources.keys()])].map((part) => {
      const from = sources.get(part) ?? [];
      const isIn = values.has(part);
      if (from.length === 1 && from[0] && (shown(from[0]) === true) === isIn) return [part, from[0]];
      const all = from.flat().filter(([, , , value]) => !isIn || value === true);
      const versions = all.length > 0 ? all : [beginningWith(undefined)];
      const read = versions.map((version) => withValue(version, isIn ? true : undefined));
      const kept = inPartOrder(part, read.filter((version, place) => read.findIndex((other) => isSameChange(version, other)) === place));
      // Gone under every old name. The latest says so, and an older one could be taken for a name still in on another device.
      return [part, isIn ? kept : kept.slice(0, 1)];
    }));
  }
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
