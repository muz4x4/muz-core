import { isRecord } from './savedData';
import type { JoiningRules, RecordKind, SavedRecord } from './types';

/**
 * The parts of a record that are joined one by one. Most fields are one part each. A list with the rule `each` is one
 * part for the list and one for every name in it.
 */

/** Between a list's field and a name in it. No field has one in its name. */
const BETWEEN = '\t';

export type Parts = Map<string, unknown>;

export const isNames = (value: unknown): value is string[] => Array.isArray(value) && value.every((name) => typeof name === 'string');

export const partOf = (field: string, name: string | null): string => (name === null ? field : `${field}${BETWEEN}${name}`);
export const fieldOf = (part: string): string => part.split(BETWEEN, 1)[0] ?? part;
/** Null for a whole field. */
export const nameIn = (part: string): string | null => (part.includes(BETWEEN) ? part.slice(part.indexOf(BETWEEN) + 1) : null);

export function takeApart(record: SavedRecord, kind: JoiningRules | undefined): Parts {
  const parts: Parts = new Map();
  for (const [field, value] of Object.entries(record)) {
    if (value === undefined) continue;
    const isList = kind?.joining?.[field] === 'each' && isNames(value);
    parts.set(field, isList ? [] : value);
    if (isList) for (const name of value) parts.set(partOf(field, name), true);
  }
  return parts;
}

/** `parts` may hold ones that were taken away, with no value. The names in a list come out in a fixed order. */
export function putTogether(parts: Iterable<readonly [string, unknown]>): SavedRecord {
  const record: SavedRecord = {};
  const lists = new Map<string, Map<string, boolean>>();
  for (const [part, value] of parts) {
    const name = nameIn(part);
    if (name === null) {
      if (value !== undefined) record[part] = value;
    } else lists.set(fieldOf(part), (lists.get(fieldOf(part)) ?? new Map<string, boolean>()).set(name, value === true));
  }
  for (const [field, names] of lists) {
    const whole = record[field] ?? [];
    // One device took the whole list away while another put a name in it. That name stays.
    if (!isNames(whole) || (!Object.hasOwn(record, field) && ![...names.values()].includes(true))) continue;
    const kept = new Set(whole.filter((name) => names.get(name) !== false));
    for (const [name, isIn] of names) if (isIn) kept.add(name);
    record[field] = [...kept].sort(compare);
  }
  return record;
}

/** Every field that changes with this one, itself included. */
export const fieldsWith = (kind: JoiningRules | undefined, field: string): readonly string[] => kind?.together?.find((set) => set.includes(field)) ?? [field];

/** What is wrong with a kind's joining rules, or null. `fields` are the ones its records have. */
export function joiningProblem({ many, joining = {}, together = [] }: RecordKind, fields: readonly string[]): string | null {
  const missing = fields.find((field) => !Object.hasOwn(joining, field));
  if (missing !== undefined) return `${many} has no joining rule for “${missing}”.`;
  const inSets = together.flat();
  const twice = inSets.find((field, place) => inSets.indexOf(field) !== place);
  if (twice !== undefined) return `${many} has “${twice}” in two sets of fields.`;
  const mixed = together.find((set) => new Set(set.map((field) => joining[field])).size > 1 || set.some((field) => !['ask', 'later'].includes(joining[field] ?? '')));
  return mixed ? `${many} needs one rule, “ask” or “later”, for all of: ${mixed.join(', ')}.` : null;
}

export const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The same text for the same contents, whatever order the fields were added in. */
export function plainText(value: unknown): string {
  return JSON.stringify(value, (_name, item: unknown) => (isRecord(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => compare(a, b))) : item)) ?? '';
}
