import type { RecordKind, RecordKinds, Records, SavedData, SavedRecord } from './types';

/** Data that can't be used. The message is for the user. */
export class UnreadableDataError extends Error {
  override name = 'UnreadableDataError';
}
/** Not damaged, so nothing may replace it. */
export class NewerVersionError extends UnreadableDataError {
  override name = 'NewerVersionError';
}
/** A step that didn't work. The message says why, in plain words. */
export class FormatChangeError extends Error {
  override name = 'FormatChangeError';
}

/** Each kind's own number is saved too, because the total can't say which kind changed. */
export const formatOf = (kind: RecordKind): number => kind.changes.length + 1;

/** The app's format number: every step there has been, plus one. */
export const appFormat = (formats: Record<string, number>): number => Object.values(formats).reduce((total, format) => total + format - 1, 1);

export const newestFormats = (kinds: RecordKinds): Record<string, number> =>
  Object.fromEntries(Object.entries(kinds).map(([name, kind]) => [name, formatOf(kind)]));

export function emptyData(kinds: RecordKinds): SavedData {
  return { formats: newestFormats(kinds), records: Object.fromEntries(Object.entries(kinds).map(([name, kind]) => [name, kind.first?.() ?? {}])) };
}

export const needsChange = ({ formats }: SavedData, kinds: RecordKinds): boolean =>
  Object.entries(kinds).some(([name, kind]) => (formats[name] ?? formatOf(kind)) < formatOf(kind));

/** Checks the outside of saved data, whatever its format. */
export function readSavedData(value: unknown, kinds: RecordKinds): SavedData {
  if (!isRecord(value) || !isRecord(value['formats']) || !isRecord(value['records'])) throw new UnreadableDataError('The saved data is damaged and can’t be read.');
  const { formats, records } = value;
  for (const [name, format] of Object.entries(formats)) {
    if (typeof format !== 'number' || !Number.isInteger(format) || format < 1) throw new UnreadableDataError('The saved data doesn’t say what format it is in.');
    const kind = Object.hasOwn(kinds, name) ? kinds[name] : undefined;
    if (!kind || format > formatOf(kind)) throw new NewerVersionError('A newer version of the app saved this data. Update the app to open it.');
  }
  for (const [name, saved] of Object.entries(records)) {
    if (!Object.hasOwn(formats, name) || !isRecord(saved) || !Object.values(saved).every(isRecord)) throw new UnreadableDataError('Part of the saved data is damaged and can’t be read.');
  }
  if (Object.keys(formats).some((name) => !Object.hasOwn(records, name))) throw new UnreadableDataError('Part of the saved data is missing.');
  return { formats, records } as SavedData;
}

/** Brings data to the newest format, one step at a time, and leaves the data it was given alone. */
export async function changeFormat(data: SavedData, kinds: RecordKinds): Promise<SavedData> {
  const changed = emptyData(kinds);
  for (const [name, kind] of Object.entries(kinds)) {
    // A kind that this data has never had starts as it does in a new app.
    const [format, saved] = [data.formats[name], data.records[name]];
    if (format === undefined || saved === undefined) continue;
    let records = saved;
    for (const step of kind.changes.slice(format - 1)) {
      const entries: [string, SavedRecord][] = [];
      for (const [id, record] of Object.entries(records)) entries.push([id, await tryStep(kind, step.what, () => step.change(structuredClone(record)))]);
      records = Object.fromEntries(entries);
    }
    changed.records[name] = records;
  }
  checkRecords(changed, kinds);
  checkNoneMissing(data, changed, kinds);
  return changed;
}

async function tryStep(kind: RecordKind, what: string, run: () => SavedRecord | Promise<SavedRecord>): Promise<SavedRecord> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof FormatChangeError) throw error;
    throw new FormatChangeError(`The step “${what}” didn’t work for one ${kind.one.toLowerCase()}.`);
  }
}

/** Every record must be one the app can use. */
export function checkRecords({ records }: SavedData, kinds: RecordKinds): void {
  for (const [name, kind] of Object.entries(kinds)) {
    for (const record of Object.values(records[name] ?? {})) {
      const problem = isRecord(record) ? kind.problem(record) : 'can’t be read';
      if (problem) throw new UnreadableDataError(`One ${kind.one.toLowerCase()} ${problem}.`);
    }
  }
}

/** Whatever can still be made out in damaged data, for the user to look at. */
export function readableRecords(document: unknown, kinds: RecordKinds): Records {
  const records = isRecord(document) && isRecord(document['records']) ? document['records'] : {};
  return Object.fromEntries(Object.keys(kinds).map((name) => {
    const saved = Object.hasOwn(records, name) ? records[name] : undefined;
    return [name, isRecord(saved) ? Object.fromEntries(Object.entries(saved).filter((entry): entry is [string, SavedRecord] => isRecord(entry[1]))) : {}];
  }));
}

function checkNoneMissing(before: SavedData, after: SavedData, kinds: RecordKinds): void {
  for (const [name, saved] of Object.entries(before.records)) {
    const kept = after.records[name] ?? {};
    const missing = Object.keys(saved).filter((id) => !Object.hasOwn(kept, id)).length;
    if (missing > 0) throw new UnreadableDataError(`${missing} of the ${kinds[name]?.many.toLowerCase() ?? 'records'} went missing.`);
  }
}

/** How many records the user would recognise as theirs. */
export const countRecords = ({ records }: SavedData, kinds: RecordKinds): number =>
  Object.entries(records).reduce((total, [name, saved]) => total + (kinds[name]?.isHidden ? 0 : Object.keys(saved).length), 0);

/** How many of each kind the user would recognise. */
export const countsIn = ({ records }: SavedData, kinds: RecordKinds): Record<string, number> =>
  Object.fromEntries(Object.entries(kinds).filter(([, kind]) => !kind.isHidden).map(([name]) => [name, Object.keys(records[name] ?? {}).length]));

/** `7 items`, or `7 items and 2 lists`. */
export const sayCounts = (counts: Record<string, number>, kinds: RecordKinds): string =>
  Object.entries(kinds).filter(([name]) => Object.hasOwn(counts, name)).map(([name, kind]) => `${counts[name]} ${(counts[name] === 1 ? kind.one : kind.many).toLowerCase()}`).join(' and ');

/** What a restore would do to each record that isn't the same in both, by its name. */
export interface Differences {
  comesBack: string[];
  goes: string[];
  changes: string[];
}

export function differencesIn(here: SavedData, backup: SavedData, kinds: RecordKinds): Differences {
  const found: Differences = { comesBack: [], goes: [], changes: [] };
  for (const [name, kind] of Object.entries(kinds)) {
    if (kind.isHidden) continue;
    const [now, then] = [here.records[name] ?? {}, backup.records[name] ?? {}];
    const nameOf = (record: SavedRecord) => kind.nameOf?.(record) ?? `One ${kind.one.toLowerCase()}`;
    for (const [id, record] of Object.entries(then)) {
      const current = Object.hasOwn(now, id) ? now[id] : undefined;
      if (!current) found.comesBack.push(nameOf(record));
      else if (!isSameRecord(current, record)) found.changes.push(nameOf(current));
    }
    for (const [id, record] of Object.entries(now)) if (!Object.hasOwn(then, id)) found.goes.push(nameOf(record));
  }
  return found;
}

/** Whatever order the fields were added in. */
const isSameRecord = (one: SavedRecord, other: SavedRecord): boolean => {
  const fields = Object.keys({ ...one, ...other });
  return fields.every((field) => JSON.stringify(one[field]) === JSON.stringify(other[field]));
};

export const describeCounts = (data: SavedData, kinds: RecordKinds): string => sayCounts(countsIn(data, kinds), kinds);

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
