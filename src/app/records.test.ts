import { describe, expect, it } from 'vitest';
import { changeFormat, formatOf, joiningProblem, newestFormats, stepProblem, type RecordKinds } from '../core/domain';
import { config } from './config';
import { demo } from './demo';
import { deleteItems, formatAmount, inOrder, itemsIn, readAmount, readForm, saveItem } from './items';
import { records } from './records';

/** The rules every app's `records.ts` has to keep. */
function checkKinds(kinds: RecordKinds, isSynced: boolean): string[] {
  return Object.entries(kinds).flatMap(([name, kind]) => {
    const problems = kind.samples.length === kind.changes.length ? [] : [`${name} needs one sample for each older format`];
    // Every one, because the first may lack a field that is optional.
    const fields = [...new Set(Object.values(demo()[name] ?? {}).flatMap((record) => Object.keys(record)))];
    const joining = isSynced ? joiningProblem(kind, fields) : null;
    return joining === null ? problems : [...problems, joining];
  });
}

describe('records.ts', () => {
  it('has a sample for every format change, and a joining rule for every field', () => {
    expect(checkKinds(records, config.sync)).toEqual([]);
    expect(checkKinds(records, true)).toEqual([]);
    expect(checkKinds({ items: { ...records['items'], one: 'Item', many: 'Items', problem: () => null, changes: [{ what: 'x', change: (record) => record }], samples: [], joining: {} } }, true)).toHaveLength(2);
  });

  it('changes a format only in ways that syncing can follow', async () => {
    const problems = await Promise.all(Object.values(records).flatMap((kind) => kind.changes.map((_, place) => stepProblem(kind, place))));
    expect(problems.filter((problem) => problem !== null)).toEqual([]);
  });

  // Empty until a format first changes.
  const samples = Object.entries(records).flatMap(([name, kind]) => kind.samples.map((sample, place) => ({ name, kind, sample, format: place + 1 })));
  it.each(samples)('brings $name from format $format up to date', async ({ name, kind, sample, format }) => {
    const changed = await changeFormat({ formats: { [name]: format }, records: { [name]: { one: sample } } }, { [name]: kind });
    expect(changed.formats).toEqual({ [name]: formatOf(kind) });
    expect(kind.problem(changed.records[name]?.['one'] ?? {})).toBeNull();
  });
});

describe('items', () => {
  const start = demo();
  it('fills the demo with items the app can read', async () => {
    expect((await changeFormat({ formats: newestFormats(records), records: start }, records)).records).toEqual(start);
  });

  it('puts what is left to do first, and the latest done after it', () => {
    expect(inOrder(itemsIn(start)).map(([id]) => id)).toEqual(['bike', 'stove', 'books', 'hose', 'rug', 'lamp', 'paint']);
  });

  it('adds, changes and deletes without touching the rest', () => {
    const added = saveItem(start, 'new', {}, 5);
    const changed = saveItem(added, 'new', { title: 'Hat', amount: 12.5 }, 6);
    expect(itemsIn(changed)['new']).toMatchObject({ title: 'Hat', amount: 12.5, savedAt: 6 });
    expect(deleteItems(changed, new Set(['new']))).toEqual(start);
    expect(deleteItems(start, new Set(['none']))).toBe(start);
  });

  it('reads only what was typed, and nothing if a box can’t be saved', () => {
    expect(readForm({ title: 'Hat' })).toEqual({ title: 'Hat' });
    expect(readForm({ amount: '1,200', isDone: true })).toEqual({ amount: 1200, isDone: true });
    expect(readForm({ title: 'Hat', amount: '12x' })).toBeNull();
    expect(readForm({ title: 'Hat', date: '' })).toBeNull();
  });

  it.each([['42.5', 42.5], ['1,234.56', 1234.56], ['', 0], ['-3', -3], ['7.', 7], ['.5', 0.5], ['abc', null], ['1,23', null], ['1.234', null], ['-', null], ['.', null], ['9'.repeat(400), null]])('reads %j as %j', (typed, amount) => {
    expect(readAmount(typed)).toBe(amount);
    if (amount !== null) expect(readAmount(formatAmount(amount))).toBe(amount);
  });
});
