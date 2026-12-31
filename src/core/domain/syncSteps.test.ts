import { describe, expect, it } from 'vitest';
import { stepProblem } from './syncSteps';
import type { FormatChange, JoiningRules, SavedRecord } from './types';

const before: JoiningRules = { joining: { name: 'later', note: 'later', price: 'ask', currency: 'ask', fee: 'ask', labels: 'each', people: 'each' }, together: [['price', 'currency']] };
const sample = { name: 'Hat', note: 'Red', price: 10, currency: 'AUD', fee: 2, labels: ['Home', 'Work'], people: ['Sam', 'Kim'] };
const { joining = {} } = before;
const without = (...fields: string[]) => Object.fromEntries(Object.entries(joining).filter(([field]) => !fields.includes(field)));

const problem = (change: FormatChange['change'], more: Partial<FormatChange> = {}, after: JoiningRules = before) =>
  stepProblem({ one: 'Thing', many: 'Things', problem: () => null, samples: [sample], changes: [{ what: 'A step', change, joinedBy: before, ...more }], ...after }, 0);

describe('a format step in an app that syncs', () => {
  it('may change a value, add a field, or give one a new name', async () => {
    expect(await problem((record) => record)).toBeNull();
    expect(await problem((record) => ({ ...record, price: Number(record['price']) * (record['currency'] === 'JPY' ? 1 : 100) }))).toBeNull();
    expect(await problem((record) => ({ ...record, colour: 'blue' }), {}, { ...before, joining: { ...joining, colour: 'later' } })).toBeNull();
    expect(await problem(({ name, ...rest }) => ({ ...rest, title: name }), { renamed: { title: 'name' } }, { ...before, joining: { ...without('name'), title: 'later' } })).toBeNull();
    expect(await problem(({ note: _, ...rest }) => rest, { dropped: ['note'] }, { ...before, joining: without('note') })).toBeNull();
  });

  it('may make one field of a set, or split one', async () => {
    expect(await problem(({ price, currency, ...rest }) => ({ ...rest, money: `${price} ${currency}` }), { renamed: { money: 'price' }, dropped: ['currency'] }, { joining: { ...without('price', 'currency'), money: 'ask' } })).toBeNull();
    const split = (renamed: Record<string, string>) => problem((record) => ({ ...record, name: String(record['name'])[0], rest: String(record['name']).slice(1) }), { renamed }, { ...before, joining: { ...joining, rest: 'later' } });
    expect(await split({ name: 'name', rest: 'name' })).toBeNull();
    expect(await split({ rest: 'name' })).toContain('own name');
  });

  it('may change the names in a list, each by itself', async () => {
    const labels = (change: (labels: string[]) => string[]) => problem((record) => ({ ...record, labels: change((record['labels'] ?? []) as string[]) }));
    expect(await labels((all) => [...new Set(all.map((label) => label.toLowerCase()))])).toBeNull();
    expect(await labels((all) => all.slice(0, 1))).toContain('by itself: labels');
    expect(await labels((all) => [...all, 'New'])).toContain('by itself: labels');
  });

  it('must say what became of every field', async () => {
    const both = ({ name, note, ...rest }: SavedRecord) => ({ ...rest, title: name, memo: note });
    const after = { ...before, joining: { ...without('name', 'note'), title: 'later', memo: 'later' } as const };
    expect(await problem(both, {}, after)).toContain('name');
    expect(await problem(both, { renamed: { title: 'name' } }, after)).toContain('note');
    expect(await problem(both, { renamed: { title: 'name', memo: 'nte' } }, after)).toContain('note');
    expect(await problem(both, { renamed: { title: 'note', memo: 'name' } }, after)).toContain('isn’t joined with');
    expect(await problem(both, { renamed: { title: 'name', memo: 'note' } }, after)).toBeNull();
    expect(await problem((record) => record, { renamed: { title: 'name' } })).toContain('title');
    expect(await problem((record) => record, { dropped: ['note'] })).toContain('dropped');
  });

  it('may not change how a field is joined, or what it belongs with', async () => {
    expect(await problem((record) => record, {}, { ...before, joining: { ...joining, note: 'ask' } })).toContain('joined: note');
    expect(await problem((record) => record, {}, { ...before, joining: { ...joining, labels: 'later' } })).toContain('joined: labels');
    expect(await problem((record) => record, {}, { ...before, together: [['price', 'currency', 'fee']] })).toContain('in a set');
    // Each half is allowed, and so is taking a set apart.
    expect(await problem((record) => record, {}, { joining })).toBeNull();
  });

  it('may not make a field from one that it isn’t joined with', async () => {
    const more = (rule: 'ask' | 'later' | 'each', field: string) => ({ ...before, joining: { ...joining, [field]: rule } });
    expect(await problem((record) => ({ ...record, total: Number(record['price']) + Number(record['fee']) }), {}, more('ask', 'total'))).toContain('total, from');
    expect(await problem((record) => ({ ...record, tags: [record['note']] }), {}, more('each', 'tags'))).toContain('tags, from note');
    const people = ({ people: moved, ...rest }: SavedRecord) => ({ ...rest, labels: [...(rest['labels'] ?? []) as string[], ...(moved ?? []) as string[]] });
    expect(await problem(people, { dropped: ['people'] }, { ...before, joining: without('people') })).toContain('labels, from people');
  });

  it('is refused though the values tried are ones it can’t take, or it uses a field only when another is missing', async () => {
    const dated = { ...before, joining: { ...joining, name: 'later' } as const };
    const at = { ...dated, joining: { ...dated.joining, at: 'later' } as const };
    const steps = (change: FormatChange['change'], record: SavedRecord, rules: JoiningRules, after: JoiningRules, more: Partial<FormatChange> = {}) =>
      stepProblem({ one: 'Thing', many: 'Things', problem: () => null, samples: [record], changes: [{ what: 'A step', change, joinedBy: rules, ...more }], ...after }, 0);
    expect(await steps((record) => ({ ...record, at: new Date(String(record['name'])).toISOString() }), { ...sample, name: '2026-05-09' }, dated, at)).toContain('at, from name');
    // Two parts of one object, taken apart without saying so.
    const cost = { joining: { cost: 'ask' } } as const;
    expect(await steps(({ cost: old }) => ({ cost: (old as SavedRecord)['net'], fee: (old as SavedRecord)['fee'] }), { cost: { net: 5, fee: 1 } }, cost, { joining: { cost: 'ask', fee: 'ask' } })).toContain('fee, from cost');
    const two = { joining: { price: 'later', cost: 'later' } } as const;
    expect(await steps(({ price, cost: old }) => ({ price: price ?? old }), { price: 1, cost: 2 }, two, { joining: { price: 'later' } }, { dropped: ['cost'] })).toContain('price, from cost');
    const signed = { joining: { amount: 'ask' } } as const;
    expect(await steps(({ amount }) => ({ amount: Math.abs(Number(amount)), type: Number(amount) < 0 ? 'refund' : 'purchase' }), { amount: 10 }, signed, { joining: { amount: 'ask', type: 'ask' } })).toContain('type, from amount');
    const shared = { joining: { amount: 'ask', type: 'ask', share: 'ask' }, together: [['amount', 'type']] } as const;
    const useShare = (record: SavedRecord) => ({ ...record, amount: record['type'] === 'split' ? record['share'] : record['amount'] });
    expect(await steps(useShare, { amount: 50, type: 'one', share: 25 }, shared, shared, { alsoTry: { type: ['split'] } })).toContain('amount, from share');
    expect(await steps(({ day }) => ({ day: new Date(String(day)).toISOString() }), { day: '2026-12-31' }, { joining: { day: 'later' } }, { joining: { day: 'later' } })).toBeNull();
    const picky = ({ price }: SavedRecord) => ({ price: { small: 1, large: 2 }[String(price)] ?? (() => { throw new Error('Unknown'); })() });
    const size = { joining: { price: 'later' } } as const;
    expect(await steps(picky, { price: 'small' }, size, size)).toContain('alsoTry');
    expect(await steps(picky, { price: 'small' }, size, size, { alsoTry: { price: ['large'] } })).toBeNull();
  });

  it('is refused if it makes something else each time, or no longer a list of names', async () => {
    expect(await problem((record) => ({ ...record, id: crypto.randomUUID() }), {}, { ...before, joining: { ...joining, id: 'later' } })).toContain('disagree: id');
    expect(await problem((record) => ({ ...record, at: Date.now() }), {}, { ...before, joining: { ...joining, at: 'later' } })).toContain('disagree: at');
    expect(await problem((record) => ({ ...record, labels: ((record['labels'] ?? []) as string[]).map((name) => ({ name })) }))).toContain('a list of names or ids: labels');
  });

  it('needs the rules from before it, unless the app didn’t sync yet, and a whole sample', async () => {
    const step = { what: 'A step', change: (record: SavedRecord) => record };
    const kind = { one: 'Thing', many: 'Things', problem: () => null, samples: [sample], ...before };
    expect(await stepProblem({ ...kind, changes: [step] }, 0)).toContain('joinedBy');
    expect(await stepProblem({ ...kind, changes: [{ ...step, joinedBy: 'nothing' }] }, 0)).toBeNull();
    expect(await stepProblem({ ...kind, changes: [{ ...step, joinedBy: before }], samples: [{ name: 'Hat' }] }, 0)).toContain('needs this field');
    expect(await stepProblem({ ...kind, changes: [step], samples: [] }, 0)).toContain('no sample');
  });
});
