import { describe, expect, it } from 'vitest';
import { NewerVersionError, UnreadableDataError } from './savedData';
import { beginSync, moveToSync, noteChanges, questionsIn, recordsIn, isBehindItself, renameDevice, settle, settleAll, type Question, type SharedCopy, type SyncState } from './sync';
import { changeCopyFormat, readCopy, readSyncState, writeCopy } from './syncFormat';
import { mergeCopy } from './syncMerge';
import { joiningProblem, plainText } from './syncParts';
import type { FormatChange, RecordKind, RecordKinds, Records, SavedRecord } from './types';

const thing = (more: Partial<RecordKind> = {}): RecordKind =>
  ({ one: 'Thing', many: 'Things', problem: () => null, changes: [], samples: [], joining: { name: 'later', price: 'ask', note: 'later' }, ...more });
const kinds: RecordKinds = { things: thing() };

/** A device with its own clock, which knows nothing but what it reads from the others' files. */
class Device {
  state: SyncState;
  records: Records = { things: {} };
  constructor(readonly name: string, private clock = 1_000, readonly kinds = { things: thing() } as RecordKinds) {
    this.state = beginSync(this.records, kinds, name, name, 0);
  }
  now = () => (this.clock += 1);
  edit(change: (records: Record<string, SavedRecord>) => Record<string, SavedRecord>): this {
    const after = { ...this.records, things: change(this.records['things'] ?? {}) };
    this.state = noteChanges(this.state, this.records, after, this.kinds, this.now());
    this.records = after;
    return this;
  }
  set = (id: string, fields: SavedRecord) => this.edit((all) => ({ ...all, [id]: { ...all[id], ...fields } }));
  remove = (id: string) => this.edit((all) => Object.fromEntries(Object.entries(all).filter(([one]) => one !== id)));
  /** As it would come out of a file. */
  file = (): SharedCopy => JSON.parse(JSON.stringify({ seen: this.state.seen, devices: this.state.devices, records: this.state.records, replaced: this.state.replaced })) as SharedCopy;
  read(file: SharedCopy): this {
    this.state = mergeCopy(this.state, file, this.kinds, this.now());
    this.records = recordsIn(this.state, this.records);
    return this;
  }
  answer(question: Question, values: SavedRecord): this {
    this.state = settle(this.state, question, values, this.kinds, this.now());
    this.records = recordsIn(this.state, this.records);
    return this;
  }
  get things() { return this.records['things'] ?? {}; }
  get questions() { return questionsIn(this.state, this.kinds); }
}
/** Until nobody learns anything new. */
function talk(...devices: Device[]): void {
  for (let round = 0; round < 10; round += 1) {
    const before = devices.map(({ state }) => state);
    for (const one of devices) for (const other of devices) if (one !== other) one.read(other.file());
    if (devices.every(({ state }, place) => state === before[place])) return;
  }
  throw new Error('They never settle');
}
const pair = (clock?: number) => {
  const [a, b] = [new Device('a'), new Device('b', clock)];
  a.set('x', { name: 'Hat', price: 10, note: '' });
  talk(a, b);
  return [a, b] as const;
};

describe('two devices', () => {
  it('join changes to different fields of one record', () => {
    const [a, b] = pair();
    a.set('x', { name: 'Red hat' });
    b.set('x', { price: 12 });
    talk(a, b);
    expect(a.things).toEqual({ x: { name: 'Red hat', price: 12, note: '' } });
    expect(b.things).toEqual(a.things);
    expect(a.questions).toEqual([]);
  });

  it('let the later change win, and say what it replaced', () => {
    const [a, b] = pair(50_000);
    a.set('x', { name: 'From a' });
    b.set('x', { name: 'From b' });
    talk(a, b);
    expect(a.things['x']?.['name']).toBe('From b');
    expect(b.things['x']?.['name']).toBe('From b');
    expect(a.state.replaced).toMatchObject([{ id: 'x', field: 'name', lost: 'From a' }]);
  });

  it('ask about an amount that both changed, and the answer settles it for both', () => {
    const [a, b] = pair();
    a.set('x', { price: 11 });
    b.set('x', { price: 12 });
    talk(a, b);
    expect(a.questions[0]?.choices.map(({ values, device }) => [values, device]).sort((one, other) => plainText(one) < plainText(other) ? -1 : 1)).toEqual([[{ price: 11 }, 'a'], [{ price: 12 }, 'b']]);
    expect(b.questions).toEqual(a.questions);
    b.answer(b.questions[0] as Question, { price: 11 });
    talk(a, b);
    expect([a, b].map(({ things, questions }) => [things['x']?.['price'], questions])).toEqual([[11, []], [11, []]]);
  });

  it('ask nothing when both made the same change, or one had seen the other', () => {
    const [a, b] = pair();
    a.set('x', { price: 11 });
    b.set('x', { price: 11 });
    talk(a, b);
    expect(a.questions).toEqual([]);
    a.set('x', { price: 12 });
    b.read(a.file()).set('x', { price: 13 });
    talk(a, b);
    expect([a.things['x']?.['price'], a.questions]).toEqual([13, []]);
  });

  it('never let a wrong clock make old data win', () => {
    const [a, b] = [new Device('a', 9_000_000), new Device('b', 5)];
    a.set('x', { name: 'Old', price: 1, note: '' });
    b.read(a.file()).set('x', { name: 'New' });
    talk(a, b);
    expect(a.things['x']?.['name']).toBe('New');
    b.remove('x');
    talk(a, b);
    expect(a.things).toEqual({});
  });

  it('keep an item edited on one while the other deleted it, whole, but not one deleted after the edit was seen', () => {
    const [a, b] = pair();
    a.remove('x');
    b.set('x', { price: 99 });
    talk(a, b);
    expect(a.things).toEqual({ x: { name: 'Hat', price: 99, note: '' } });
    expect(a.state.replaced).toMatchObject([{ id: 'x', field: null }]);
    a.remove('x');
    talk(a, b);
    expect(b.things).toEqual({});
  });

  it('take a deletion back, as undo does', () => {
    const [a, b] = pair();
    const before = a.things;
    a.remove('x');
    talk(a, b);
    a.edit(() => before);
    talk(a, b);
    expect(b.things).toEqual(before);
  });

  it('a restore counts as new changes, and closes every question', () => {
    const [a, b] = pair();
    a.set('x', { price: 11 });
    b.set('x', { price: 12 });
    b.set('y', { name: 'New', price: 1, note: '' });
    talk(a, b);
    a.edit(() => ({ x: { name: 'Hat', price: 10, note: '' } }));
    a.state = settleAll(a.state, kinds, a.now());
    talk(a, b);
    expect(b.things).toEqual({ x: { name: 'Hat', price: 10, note: '' } });
    expect(b.questions).toEqual([]);
  });

  it('drop a field that was taken away', () => {
    const [a, b] = pair();
    b.edit(({ x }) => ({ x: Object.fromEntries(Object.entries(x ?? {}).filter(([field]) => field !== 'note')) }));
    talk(a, b);
    expect(a.things['x']).toEqual({ name: 'Hat', price: 10 });
  });

  it('that already hold the same data when they begin ask nothing', () => {
    const same = { things: { x: { name: 'Hat', price: 10, note: '' } } };
    const [a, b] = [new Device('a'), new Device('b')];
    for (const device of [a, b]) [device.state, device.records] = [beginSync(same, kinds, device.name, device.name, 5), same];
    talk(a, b);
    expect([a.questions, a.things, a.state.replaced]).toEqual([[], same.things, []]);
  });
});

describe('fields that belong together', () => {
  const priced: RecordKinds = { things: thing({ joining: { name: 'later', price: 'ask', currency: 'ask', from: 'later', to: 'later' }, together: [['price', 'currency'], ['from', 'to']] }) };
  const two = () => {
    const [a, b] = [new Device('a', 1_000, priced), new Device('b', 50_000, priced)];
    a.set('x', { name: 'Hat', price: 10, currency: 'AUD', from: 1, to: 9 });
    talk(a, b);
    return [a, b] as const;
  };

  it('are never mixed from two devices', () => {
    const [a, b] = two();
    a.set('x', { from: 5 });
    b.set('x', { to: 3 });
    talk(a, b);
    // Field by field that would be from 5 to 3, which nobody chose.
    expect([a, b].map(({ things: { x } }) => [x?.['from'], x?.['to']])).toEqual([[1, 3], [1, 3]]);
  });

  it('are asked about as one, and answered as one', () => {
    const [a, b] = two();
    a.set('x', { price: 11 });
    b.set('x', { currency: 'USD' });
    talk(a, b);
    expect(a.questions).toHaveLength(1);
    expect(a.questions[0]?.choices.map(({ values }) => values)).toEqual([{ price: 10, currency: 'USD' }, { price: 11, currency: 'AUD' }]);
    a.answer(a.questions[0] as Question, { price: 11, currency: 'AUD' });
    talk(a, b);
    expect(b.things['x']).toMatchObject({ price: 11, currency: 'AUD' });
    expect(b.questions).toEqual([]);
  });
});

it('a list is joined name by name', () => {
  const labelled: RecordKinds = { things: thing({ joining: { name: 'later', labels: 'each' } }) };
  const [a, b] = [new Device('a', 1_000, labelled), new Device('b', 50_000, labelled)];
  a.set('x', { name: 'Hat', labels: ['home', 'old'] });
  talk(a, b);
  a.set('x', { labels: ['home', 'old', 'red'] });
  b.set('x', { labels: ['home', 'big'] });
  talk(a, b);
  expect(a.things['x']?.['labels']).toEqual(['big', 'home', 'red']);
  a.set('x', { labels: [] });
  talk(a, b);
  expect(b.things['x']).toEqual({ name: 'Hat', labels: [] });
});

describe('moving from an app’s own syncing', () => {
  const shared = { things: { x: { name: 'Hat', price: 10, note: '' }, y: { name: 'Coat', price: 5, note: '' } } };
  const move = (name: string, records: Records) => {
    const device = new Device(name);
    [device.state, device.records] = [moveToSync(shared, records, kinds, name, name, 100), records];
    return device;
  };

  it('neither doubles nor loses anything, and brings back nothing deleted', () => {
    const [a, b] = [move('a', shared), move('b', shared)];
    a.remove('y').set('x', { price: 11 });
    talk(a, b);
    expect(b.things).toEqual({ x: { name: 'Hat', price: 11, note: '' } });
    // One that is updated months later, and still holds what everyone had.
    const late = move('late', shared);
    talk(a, b, late);
    expect(late.things).toEqual(b.things);
    expect([a, b, late].flatMap(({ questions, state }) => [...questions, ...state.replaced])).toEqual([]);
  });

  it('asks about an amount that was changed offline and never sent the old way', () => {
    const a = move('a', shared).set('x', { price: 11 });
    const late = move('late', { things: { ...shared.things, x: { ...shared.things.x, price: 12 }, z: { name: 'New', price: 1, note: '' } } });
    talk(a, late);
    expect(a.questions[0]?.choices.map(({ values }) => values['price']).sort()).toEqual([11, 12]);
    expect(Object.keys(a.things).sort()).toEqual(['x', 'y', 'z']);
  });
});

it('what every new copy starts with never beats a real change', () => {
  const started: RecordKinds = { things: thing({ first: () => ({ main: { name: 'Main', price: 0 } }) }) };
  const first = { things: { main: { name: 'Main', price: 0 } } };
  const a = noteChanges(beginSync(first, started, 'a', 'a', 5), first, { things: { main: { name: 'Mine', price: 7 } } }, started, 6);
  const b = beginSync(first, started, 'b', 'b', 1_000);
  const joined = mergeCopy(b, a, started, 2_000);
  expect(recordsIn(joined, first)).toEqual({ things: { main: { name: 'Mine', price: 7 } } });
  expect(questionsIn(joined, started)).toEqual([]);
});

describe('a device whose data went back in time', () => {
  it('gets a new name, and neither side loses a change', () => {
    const [a, b] = pair();
    const old = structuredClone(a.state);
    const oldRecords = a.records;
    a.set('x', { name: 'Sent, then forgotten' });
    a.set('y', { name: 'Also sent', price: 1, note: '' });
    const itsFile = a.file();
    b.read(itsFile);
    [a.state, a.records] = [old, oldRecords];
    const sent = old.seen['a'] ?? 0;
    a.set('x', { note: 'Made since' });
    a.set('z', { name: 'New', price: 2, note: '' });
    expect([isBehindItself(a.state, b.file(), sent), isBehindItself(a.state, b.file(), sent + 2)]).toEqual([true, false]);
    a.state = renameDevice(a.state, 'a2', sent);
    a.read(itsFile);
    talk(a, b);
    expect(b.things).toEqual({ x: { name: 'Sent, then forgotten', price: 10, note: 'Made since' }, y: { name: 'Also sent', price: 1, note: '' }, z: { name: 'New', price: 2, note: '' } });
    expect(plainText(a.things)).toBe(plainText(b.things));
  });
});

describe('a format change', () => {
  const rename: FormatChange = { what: 'Call it title, in cents', renamed: { title: 'name' }, change: ({ name, price, ...rest }) => ({ ...rest, title: name, price: Number(price) * 100, colour: 'blue' }) };
  const newer: RecordKinds = { things: thing({ changes: [rename], joining: { title: 'later', price: 'ask', note: 'later', colour: 'later' } }) };

  it('done on each device by itself still joins what they changed before it', async () => {
    const [a, b] = pair();
    a.set('x', { name: 'Renamed on a', price: 11 });
    b.set('x', { price: 12, note: 'From b' });
    b.set('gone', { name: 'Gone', price: 0, note: '' }).remove('gone');
    const [one, other] = await Promise.all([a, b].map((device) => changeCopyFormat(device.state, { things: 1 }, newer)));
    if (!one || !other) throw new Error('Nothing changed');
    // A real change to the new field beats what the format change put there.
    const edited = noteChanges(one, {}, { things: { x: { ...recordsIn(one, {})['things']?.['x'], colour: 'red' } } }, newer, 3_000);
    const joined = mergeCopy(edited, other, newer, 5_000);
    expect(recordsIn(joined, {})).toEqual({ things: { x: { title: 'Renamed on a', price: 1100, note: 'From b', colour: 'red' } } });
    expect(questionsIn(joined, newer)[0]?.choices.map(({ values }) => values['price']).sort()).toEqual([1100, 1200]);
    expect(plainText(mergeCopy(other, edited, newer, 5_000).records)).toBe(plainText(joined.records));
    // A question from before it is asked in the new format.
    a.read(b.file());
    expect(questionsIn(await changeCopyFormat(a.state, { things: 1 }, newer), newer)[0]?.choices.map(({ values }) => values['price']).sort()).toEqual([1100, 1200]);
  });
});

/** Each device changes its format by itself, and only then do they join. */
async function changeEach(devices: readonly Device[], newer: RecordKinds): Promise<SyncState[]> {
  const states = await Promise.all(devices.map(({ state }) => changeCopyFormat(state, { things: 1 }, newer)));
  for (let round = 0; round < 3; round += 1) for (const [place, state] of states.entries()) states[place] = states.reduce((mine, other) => mergeCopy(mine, other, newer, 1), state);
  expect(new Set(states.map(({ records }) => plainText(records))).size).toBe(1);
  return states;
}
const inUse = ([state]: SyncState[]) => recordsIn(state as SyncState, {})['things']?.['x'];
const asked = ([state]: SyncState[], made: RecordKinds) => questionsIn(state as SyncState, made).flatMap(({ choices }) => choices.map(({ values }) => plainText(values))).sort();

describe('a format change, with changes from before it', () => {
  it('keeps an open question when the amount gets a new name', async () => {
    const [a, b] = pair();
    a.set('x', { price: 11 });
    b.set('x', { price: 12 });
    a.read(b.file());
    const newer: RecordKinds = { things: thing({ joining: { name: 'later', cost: 'ask', note: 'later' }, changes: [{ what: 'Call it cost', renamed: { cost: 'price' }, change: ({ price, ...rest }) => ({ ...rest, cost: price }) }] }) };
    expect(asked(await changeEach([a, b], newer), newer)).toEqual(['{"cost":11}', '{"cost":12}']);
  });

  it('keeps a question about an amount that one device took away', async () => {
    const [a, b] = pair(50_000);
    a.set('x', { price: 11 });
    b.edit(({ x }) => ({ x: Object.fromEntries(Object.entries(x ?? {}).filter(([field]) => field !== 'price')) }));
    a.read(b.file());
    const newer: RecordKinds = { things: thing({ changes: [{ what: 'Nothing much', change: (record) => record }] }) };
    expect(asked(await changeEach([a, b], newer), newer)).toEqual(['{"price":11}', '{}']);
  });

  it('reads each amount with its own currency', async () => {
    const priced = { joining: { name: 'later', price: 'ask', currency: 'ask' }, together: [['price', 'currency']] } as const;
    const [a, b] = [new Device('a', 1, { things: thing(priced) }), new Device('b', 1, { things: thing(priced) })];
    a.set('x', { name: 'Hat', price: 10, currency: 'AUD' });
    talk(a, b);
    a.set('x', { price: 11 });
    b.set('x', { price: 1000, currency: 'JPY' });
    talk(a, b);
    const newer: RecordKinds = { things: thing({ ...priced, changes: [{ what: 'In cents', change: (record) => ({ ...record, price: Number(record['price']) * (record['currency'] === 'JPY' ? 1 : 100) }) }] }) };
    expect(asked(await changeEach([a, b], newer), newer)).toEqual(['{"currency":"AUD","price":1100}', '{"currency":"JPY","price":1000}']);
  });

  it('keeps two new names apart, and lets a real change beat what a new field starts with', async () => {
    const [a, b] = pair();
    b.set('x', { name: 'Red hat' });
    a.now();
    a.now();
    a.set('x', { price: 12 });
    const newer: RecordKinds = { things: thing({ joining: { title: 'later', cost: 'ask', note: 'later', colour: 'later' }, changes: [
      { what: 'Call it title', renamed: { title: 'name' }, change: ({ name, ...rest }) => ({ ...rest, title: name }) },
      { what: 'Call it cost', renamed: { cost: 'price' }, change: ({ price, ...rest }) => ({ ...rest, cost: price, colour: 'blue' }) },
    ] }) };
    const states = await changeEach([a, b], newer);
    expect([inUse(states), asked(states, newer)]).toEqual([{ title: 'Red hat', cost: 12, note: '', colour: 'blue' }, []]);
  });

  it('brings back nothing that was taken out of a list', async () => {
    const label = (rule: 'each' | 'later') => thing({ joining: { name: 'later', labels: rule } });
    for (const [rule, field] of [['each', 'tags'], ['later', 'labels']] as const) {
      const [a, b] = [new Device('a', 1, { things: label(rule) }), new Device('b', 1, { things: label(rule) })];
      a.set('x', { name: 'Hat', labels: ['p', 'q'] });
      talk(a, b);
      b.set('x', { labels: ['p'] });
      const newer: RecordKinds = { things: thing({ joining: { name: 'later', [field]: 'each' }, changes: [{ what: 'Call it tags', renamed: field === 'tags' ? { tags: 'labels' } : {}, change: ({ labels, ...rest }) => ({ ...rest, [field]: labels }) }] }) };
      expect(inUse(await changeEach([a, b], newer))).toEqual({ name: 'Hat', [field]: ['p'] });
      expect(inUse(await changeEach([b, a], newer))).toEqual({ name: 'Hat', [field]: ['p'] });
    }
  });

  it('asks, if a step worked one amount out of another field and the devices disagree', async () => {
    const total: RecordKinds = { things: thing({ changes: [{ what: 'Work out the total', change: (record) => ({ ...record, price: Number(record['price']) * Number(record['note'] || 1) }) }] }) };
    const [a, b] = pair();
    b.set('x', { note: '3' });
    expect(asked(await changeEach([a, b], total), total)).toEqual(['{"price":10}', '{"price":30}']);
  });

  const kindWith = (more: Partial<RecordKind>): RecordKinds => ({ things: thing(more) });

  it('keeps a change whose value the step leaves out', async () => {
    const [a, b] = pair();
    a.set('x', { price: 0 });
    const newer = kindWith({ changes: [{ what: 'Leave out nothing', change: ({ price, ...rest }) => (price === 0 ? rest : { ...rest, price }) }] });
    expect(inUse(await changeEach([a, b], newer))).toEqual({ name: 'Hat', note: '' });
    b.set('x', { price: 11 });
    expect(asked(await changeEach([a, b], newer), newer)).toEqual(['{"price":11}', '{}']);
  });

  it('reads an amount with its currency when a step makes one field of them', async () => {
    const priced = kindWith({ joining: { name: 'later', price: 'ask', currency: 'ask' }, together: [['price', 'currency']] });
    const [a, b] = [new Device('a', 1, priced), new Device('b', 1, priced)];
    a.set('x', { name: 'Hat', price: 11, currency: 'AUD' });
    b.set('x', { name: 'Hat', price: 1000, currency: 'JPY' });
    talk(a, b);
    const newer = kindWith({ joining: { name: 'later', money: 'ask' }, changes: [{ what: 'One field', renamed: { money: 'price' }, change: ({ price, currency, ...rest }) => ({ ...rest, money: `${price} ${currency}` }) }] });
    expect(asked(await changeEach([a, b], newer), newer)).toEqual(['{"money":"1000 JPY"}', '{"money":"11 AUD"}']);
  });

  it('keeps a name added to a list when the step renames it, and lets one be put back later', async () => {
    const listed = kindWith({ joining: { name: 'later', labels: 'each' } });
    const [a, b] = [new Device('a', 1, listed), new Device('b', 1, listed)];
    a.set('x', { name: 'Hat', labels: ['q'] });
    talk(a, b);
    b.set('x', { labels: ['old', 'q'] });
    const mapped = kindWith({ joining: { name: 'later', labels: 'each' }, changes: [{ what: 'Say archived', change: (record) => ({ ...record, labels: (record['labels'] as string[]).map((label) => (label === 'old' ? 'archived' : label)) }) }] });
    for (const order of [[a, b], [b, a]]) expect(inUse(await changeEach(order, mapped))).toEqual({ name: 'Hat', labels: ['archived', 'q'] });
    b.set('x', { labels: [] });
    const whole = kindWith({ joining: { name: 'later', labels: 'later' }, changes: [{ what: 'As one', change: (record) => record }] });
    const state = await changeCopyFormat(b.state, { things: 1 }, whole);
    expect(inUse([noteChanges(state, {}, { things: { x: { name: 'Hat', labels: ['q'] } } }, whole, 1)])).toEqual({ name: 'Hat', labels: ['q'] });
  });

  it('knows a new field from an older one of the same name, and both halves of a split one', async () => {
    const [a, b] = pair(50_000);
    b.set('x', { name: 'Red hat' });
    const reused = kindWith({ joining: { title: 'later', name: 'later', price: 'ask', note: 'later' }, changes: [
      { what: 'Call it title', renamed: { title: 'name' }, change: ({ name, ...rest }) => ({ ...rest, title: name }) }, { what: 'A new name', change: (record) => ({ ...record, name: 'none' }) },
    ] });
    const [one, other] = await Promise.all([a, b].map(({ state }) => changeCopyFormat(state, { things: 1 }, reused)));
    if (!one || !other) throw new Error('Nothing changed');
    const edited = noteChanges(one, {}, { things: { x: { title: 'Hat', name: 'Mine', price: 10, note: '' } } }, reused, 1);
    expect(inUse([mergeCopy(edited, other, reused, 1)])).toMatchObject({ title: 'Red hat', name: 'Mine' });

    const split = kindWith({ joining: { date: 'later', time: 'later', price: 'ask', note: 'later' }, changes: [{ what: 'Split it', renamed: { date: 'name', time: 'name' }, change: ({ name, ...rest }) => (name === undefined ? rest : { ...rest, date: `${name} d`, time: `${name} t` }) }] });
    b.edit(({ x }) => ({ x: Object.fromEntries(Object.entries(x ?? {}).filter(([field]) => field !== 'name')) }));
    expect(inUse(await changeEach([a, b], split))).toEqual({ price: 10, note: '' });
  });

  it('brings a record back with its lists, though the step failed for the deleted one', async () => {
    const listed = kindWith({ joining: { name: 'later', labels: 'each' } });
    const [a, b] = [new Device('a', 1, listed), new Device('b', 1, listed)];
    a.set('x', { name: 'Bad', labels: ['q'] });
    talk(a, b);
    b.set('x', { name: 'Good' });
    a.remove('x');
    const newer = kindWith({ joining: { name: 'later', labels: 'each' }, changes: [{ what: 'Check it', change: (record) => { if (record['name'] === 'Bad') throw new Error('Bad'); return record; } }] });
    for (const order of [[a, b], [b, a]]) expect(inUse(await changeEach(order, newer))).toEqual({ name: 'Good', labels: ['q'] });
  });

  it('that adds a field to a set keeps the set whole', async () => {
    const [a, b] = pair();
    a.set('x', { price: 11 });
    const newer: RecordKinds = { things: thing({ joining: { name: 'later', price: 'later', currency: 'later', note: 'later' }, together: [['price', 'currency']], changes: [{ what: 'Add a currency', change: (record) => ({ ...record, currency: 'AUD' }) }] }) };
    const [one, other] = await Promise.all([a, b].map(({ state }) => changeCopyFormat(state, { things: 1 }, newer)));
    if (!one || !other) throw new Error('Nothing changed');
    const edited = noteChanges(other, {}, { things: { x: { name: 'Hat', price: 900, currency: 'JPY', note: '' } } }, newer, 1);
    expect(inUse([mergeCopy(one, edited, newer, 1)])).toMatchObject({ price: 11, currency: 'AUD' });
  });

  it('that changes the names in a list keeps what was put in and taken out', async () => {
    const listed = kindWith({ joining: { labels: 'each' } });
    const lower = kindWith({ joining: { labels: 'each' }, changes: [{ what: 'Small letters', change: ({ labels }) => ({ labels: [...new Set((labels as string[]).map((label) => label.toLowerCase()))] }) }] });
    const [a, b] = [new Device('a', 1_000, listed), new Device('b', 50_000, listed)];
    a.set('x', { labels: ['Home', 'Work', 'red'] });
    talk(a, b);
    a.set('x', { labels: ['Work', 'red', 'Red'] });
    b.set('x', { labels: ['Home', 'Work', 'Big'] });
    expect(inUse(await changeEach([a, b], lower))).toEqual({ labels: ['big', 'red', 'work'] });
  });

  it('never fills in a field that was added to a set from another device’s change', async () => {
    const newer = kindWith({ joining: { name: 'later', price: 'ask', note: 'later', rate: 'ask' }, together: [['price', 'rate']], changes: [{ what: 'A rate', joinedBy: { joining: { name: 'later', price: 'ask', note: 'later' } }, change: (record) => record }] });
    const [a, b] = pair(50_000);
    b.set('x', { price: 99 });
    const [one, other] = await Promise.all([a, b].map(({ state }) => changeCopyFormat(state, { things: 1 }, newer)));
    if (!one || !other) throw new Error('Nothing changed');
    const edited = noteChanges(one, {}, { things: { x: { name: 'Hat', price: 500, rate: 0.01, note: '' } } }, newer, 3_000);
    const joined = mergeCopy(edited, other, newer, 1);
    expect(asked([joined], newer)).toEqual(['{"price":500,"rate":0.01}', '{"price":99}']);
    expect(inUse([joined])).toEqual({ name: 'Hat', price: 99, note: '' });
  });

  it('keeps a change to a set that is made one field, whichever field gives it its name', async () => {
    const one = { joining: { price: 'later' } } as const;
    const two = { joining: { price: 'later', currency: 'later' }, together: [['price', 'currency']] } as const;
    const newer = kindWith({ joining: { money: 'later' }, changes: [
      { what: 'Add a currency', joinedBy: one, change: (record) => ({ ...record, currency: 'AUD' }) },
      { what: 'One field', joinedBy: two, renamed: { money: 'currency' }, dropped: ['price'], change: ({ price, currency }) => ({ money: `${currency} ${price}` }) },
    ] });
    const [a, b] = [new Device('a', 1_000, kindWith(one)), new Device('b', 1_100, kindWith(one))];
    a.set('x', { price: 50 });
    talk(a, b);
    b.set('x', { price: 40 });
    expect(inUse(await changeEach([a, b], newer))).toEqual({ money: 'AUD 40' });
  });

  it('keeps a name out of a list that was put in and taken out under two spellings', async () => {
    const listed = { joining: { labels: 'each' } } as const;
    const newer = kindWith({ ...listed, changes: [{ what: 'Small letters', joinedBy: listed, change: ({ labels }) => ({ labels: [...new Set((labels as string[]).map((name) => name.toLowerCase()))] }) }] });
    const [a, b] = [new Device('a', 1_000, kindWith(listed)), new Device('b', 1_100, kindWith(listed))];
    a.set('x', { labels: ['home'] });
    talk(a, b);
    b.set('x', { labels: ['Home'] });
    talk(a, b);
    b.set('x', { labels: [] });
    expect(inUse(await changeEach([a, b], newer))).toEqual({ labels: [] });
  });

  it('never names a note after a field that was only added to its set', async () => {
    const one = { joining: { price: 'later' } } as const;
    const two = { joining: { price: 'later', currency: 'later' }, together: [['price', 'currency']] } as const;
    const newer = kindWith({ joining: { currency: 'later' }, changes: [
      { what: 'Add a currency', joinedBy: one, change: (record) => ({ ...record, currency: 'AUD' }) }, { what: 'Drop the price', joinedBy: two, dropped: ['price'], change: ({ currency }) => ({ currency }) },
    ] });
    const [a, b] = [new Device('a', 1_000, kindWith(one)), new Device('b', 50_000, kindWith(one))];
    a.set('x', { price: 50 });
    talk(a, b);
    a.set('x', { price: 60 });
    b.set('x', { price: 70 });
    talk(a, b);
    expect((await changeCopyFormat(a.state, { things: 1 }, newer)).replaced.map(({ field }) => field)).toEqual(['price']);
  });

  it('keeps a name out of a list though it used to be another’s', async () => {
    const listed = { joining: { labels: 'each' } } as const;
    const names = (change: (names: string[]) => string[]): FormatChange => ({ what: 'Names', joinedBy: listed, change: ({ labels }) => ({ labels: change(labels as string[]) }) });
    const newer = kindWith({ ...listed, changes: [names((all) => all.filter((name) => name !== 'Old')), names((all) => all.map((name) => (name === 'Archive' ? 'Old' : name)))] });
    const [a, b] = [new Device('a', 1_000, kindWith(listed)), new Device('b', 1_100, kindWith(listed))];
    a.set('x', { labels: ['Old', 'Archive'] });
    talk(a, b);
    a.set('x', { labels: ['Old'] });
    expect(inUse(await changeEach([a, b], newer))).toEqual({ labels: [] });
  });

  it('knows a new field from one of the same name that was dropped, whichever versions a device went through', async () => {
    const drop: FormatChange = { what: 'Drop the note', dropped: ['note'], change: ({ note: _, ...rest }) => rest };
    const [two, three] = [[drop], [drop, { what: 'A new note', change: (record: SavedRecord) => ({ ...record, note: 'none' }) }]]
      .map((changes, place) => kindWith({ changes, joining: { name: 'later', price: 'ask', ...(place === 1 ? { note: 'later' as const } : {}) } }));
    const [a, b] = [new Device('a', 900_000), new Device('b')];
    a.set('x', { name: 'Hat', price: 10, note: 'Old' });
    talk(a, b);
    const straight = await changeCopyFormat(a.state, { things: 1 }, three as RecordKinds);
    const byWayOf = await changeCopyFormat(await changeCopyFormat(b.state, { things: 1 }, two as RecordKinds), { things: 2 }, three as RecordKinds);
    const edited = noteChanges(byWayOf, {}, { things: { x: { name: 'Hat', price: 10, note: 'Mine' } } }, three as RecordKinds, 1);
    expect(inUse([mergeCopy(straight, edited, three as RecordKinds, 1)])?.['note']).toBe('Mine');
  });

  it('tries out each open change without needing a record the app would accept', async () => {
    const checked = { joining: { from: 'ask', to: 'ask' }, problem: ({ from, to }: SavedRecord) => (Number(from) > Number(to) ? 'ends before it starts' : null) } as const;
    const [a, b] = [new Device('a', 1, kindWith(checked)), new Device('b', 50_000, kindWith(checked))];
    a.set('x', { from: 1, to: 9 });
    talk(a, b);
    a.set('x', { from: 5 });
    b.set('x', { from: 2, to: 3 });
    a.read(b.file());
    const newer = kindWith({ ...checked, changes: [{ what: 'Nothing much', change: (record) => record }] });
    expect(asked(await changeEach([a, b], newer), newer)).toEqual(['{"from":2}', '{"from":5}']);
  });

});

it('a device that comes back after a long time brings nothing deleted back, and what it changed meanwhile is joined', () => {
  const [a, b] = pair();
  a.set('y', { name: 'Coat', price: 5, note: '' });
  talk(a, b);
  a.remove('y');
  for (let change = 0; change < 500; change += 1) a.set('x', { note: `${change}` });
  b.set('z', { name: 'Made while away', price: 1, note: '' });
  talk(a, b);
  expect(Object.keys(b.things).sort()).toEqual(['x', 'z']);
  expect(a.things).toEqual(b.things);
});

describe('a question that has changed since it was shown', () => {
  it('isn’t closed by an answer to the old one', () => {
    const [a, b] = pair();
    const c = new Device('c');
    c.read(a.file());
    a.set('x', { price: 11 });
    b.set('x', { price: 12 });
    c.set('x', { price: 13 });
    a.read(b.file());
    const old = a.questions[0] as Question;
    a.read(c.file()).answer(old, { price: 11 });
    expect(a.questions[0]?.choices.map(({ values }) => values['price']).sort()).toEqual([11, 12, 13]);
    const now = a.questions[0] as Question;
    a.remove('x').answer(now, { price: 11 });
    expect(a.things).toEqual({});
  });
});

it('the device whose change lost hears of it, even if another device joined the two', () => {
  const [a, b] = pair(50_000);
  const c = new Device('c');
  c.read(a.file());
  a.set('x', { name: 'From a' });
  b.set('x', { name: 'From b' });
  a.read(c.read(a.file()).read(b.file()).file());
  expect(a.state.replaced).toMatchObject([{ id: 'x', field: 'name', lost: 'From a' }]);
  talk(a, b, c);
  expect(b.state.replaced).toHaveLength(1);
});

it('a set of fields stays whole when a record hasn’t got one of them', () => {
  for (const rule of ['later', 'ask'] as const) {
    const priced: RecordKinds = { things: thing({ joining: { name: 'later', price: rule, currency: rule }, together: [['price', 'currency']] }) };
    const [a, b] = [new Device('a', 50_000, priced), new Device('b', 1, priced)];
    a.set('x', { name: 'Hat', price: 10 });
    talk(a, b);
    a.set('x', { price: 11 });
    b.set('x', { price: 900, currency: 'JPY' });
    talk(a, b);
    expect([{ name: 'Hat', price: 11 }, { name: 'Hat', price: 900, currency: 'JPY' }]).toContainEqual(a.things['x']);
    if (rule === 'later') continue;
    expect(a.questions[0]?.choices.map(({ values }) => plainText(values)).sort()).toEqual(['{"currency":"JPY","price":900}', '{"price":11}']);
    a.answer(a.questions[0] as Question, { price: 11 });
    talk(a, b);
    expect(b.things['x']).toEqual({ name: 'Hat', price: 11 });
  }
});

it('a name put in a list stays when another device takes the whole list away', () => {
  const labelled: RecordKinds = { things: thing({ joining: { name: 'later', labels: 'each' } }) };
  const [a, b] = [new Device('a', 1, labelled), new Device('b', 1, labelled)];
  a.set('x', { name: 'Hat', labels: ['old'] });
  talk(a, b);
  a.edit(() => ({ x: { name: 'Hat' } }));
  b.set('x', { labels: ['old', 'big'] });
  talk(a, b);
  expect(a.things['x']).toEqual({ name: 'Hat', labels: ['big'] });
});

it('saved syncing data that can’t be used is refused', () => {
  const { state } = pair()[0];
  expect(readSyncState(state)).toBe(state);
  for (const wrong of [undefined, {}, { ...state, seen: null }, { ...state, records: { things: { x: { here: [], parts: {} } } } }]) expect(readSyncState(wrong)).toBeNull();
});

describe('a copy from another device', () => {
  const file = (made: RecordKinds = kinds) => JSON.parse(JSON.stringify(writeCopy(new Device('a').set('x', { name: 'Hat', price: 1, note: '' }).state, { things: 1 }, made))) as Record<string, unknown>;

  it('is read as it was written', async () => {
    expect(recordsIn(await readCopy(file(), kinds), {})).toEqual({ things: { x: { name: 'Hat', price: 1, note: '' } } });
  });

  it('is read though a kind has nothing in it yet, as after an update that adds one', async () => {
    const more: RecordKinds = { ...kinds, labels: thing() };
    const state = await changeCopyFormat(new Device('a').set('x', { name: 'Hat', price: 1, note: '' }).state, { things: 1 }, more);
    const copy: unknown = JSON.parse(JSON.stringify(writeCopy(state, { things: 1, labels: 1 }, more)));
    expect(recordsIn(await readCopy(copy, more), {})).toEqual({ things: { x: { name: 'Hat', price: 1, note: '' } }, labels: {} });
  });

  it('is refused if a newer version made it, or one that joins by other rules', async () => {
    for (const newer of [{ ...file(), syncFormat: 2 }, { ...file(), formats: { things: 2 } }, file({ things: thing({ joining: { name: 'later', price: 'later', note: 'later' } }) })]) {
      await expect(readCopy(newer, kinds)).rejects.toThrow(NewerVersionError);
    }
  });

  it('is refused if it is damaged', async () => {
    for (const wrong of [null, {}, { ...file(), copy: {} }, { ...file(), copy: { ...(file()['copy'] as object), seen: 3 } }]) {
      const reading = readCopy(wrong, kinds);
      await expect(reading).rejects.toThrow(UnreadableDataError);
      await expect(reading).rejects.not.toThrow(NewerVersionError);
    }
  });

  it('from an older version still joins, by the newer rules', async () => {
    const asksNow: RecordKinds = { things: thing({ changes: [{ what: 'Ask about the note', change: (record) => record }], joining: { name: 'later', price: 'ask', note: 'ask' } }) };
    expect(recordsIn(await readCopy(file(), asksNow), {})['things']).toHaveProperty('x');
  });
});

it('a kind’s joining rules are checked', () => {
  const problem = (more: Partial<RecordKind>) => joiningProblem(thing(more), ['name', 'price', 'note']);
  expect(problem({})).toBeNull();
  expect(problem({ joining: { name: 'later' } })).toContain('price');
  expect(problem({ together: [['name', 'price']] })).toContain('one rule');
  expect(problem({ together: [['name', 'note'], ['note']] })).toContain('two sets');
});
