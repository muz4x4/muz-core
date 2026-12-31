import { expect, it } from 'vitest';
import { beginSync, noteChanges, questionsIn, recordsIn, settle, type SharedCopy, type SyncState } from './sync';
import { mergeCopy } from './syncMerge';
import { changeCopyFormat } from './syncFormat';
import { plainText } from './syncParts';
import { stepProblem } from './syncSteps';
import type { JoiningRules, RecordKind, RecordKinds, Records, SavedRecord } from './types';

/**
 * Random changes on three devices with wrong clocks, checked against a slow stand-in that remembers every change ever
 * made and exactly which ones each device had seen. The real code remembers far less, and must still come to the same.
 */
const kinds: RecordKinds = {
  things: {
    one: 'Thing', many: 'Things', problem: () => null, changes: [], samples: [],
    joining: { name: 'later', price: 'ask', currency: 'ask', count: 'ask', from: 'later', to: 'later', labels: 'each' },
    together: [['price', 'currency'], ['from', 'to']],
  },
};
/** What is joined as one, and so written as one. */
const UNITS = [['name'], ['price', 'currency'], ['count'], ['from', 'to']];
const LABELS = ['red', 'big', 'old'];

/** One change to one unit of one record, and every change its device knew of when it was made. */
interface Change {
  number: number;
  unit: string;
  value: unknown;
  knew: ReadonlySet<Change>;
}
interface File {
  copy: SharedCopy;
  knows: ReadonlySet<Change>;
}

class Device {
  records: Records = { things: {} };
  state: SyncState;
  knows = new Set<Change>();
  /** Older copies too, because a file can be read late. */
  sent: File[] = [];
  constructor(readonly name: string, private clock: number) {
    this.state = beginSync(this.records, kinds, name, name, 0);
  }
  get things(): Record<string, SavedRecord> { return this.records['things'] ?? {}; }
  now = () => (this.clock += 1);
  note(units: [string, unknown][], nextNumber: () => number): void {
    const knew = new Set(this.knows);
    for (const [unit, value] of units) this.knows.add({ number: nextNumber(), unit, value, knew });
  }
  edit(things: Record<string, SavedRecord>): void {
    const after = { things };
    this.state = noteChanges(this.state, this.records, after, kinds, this.now());
    this.records = after;
  }
  send(): File {
    const { seen, devices, records, replaced } = this.state;
    const file = { copy: JSON.parse(JSON.stringify({ seen, devices, records, replaced })) as SharedCopy, knows: new Set(this.knows) };
    this.sent.push(file);
    return file;
  }
  read({ copy, knows }: File): void {
    this.state = mergeCopy(this.state, copy, kinds, this.now());
    this.records = recordsIn(this.state, this.records);
    for (const change of knows) this.knows.add(change);
  }
}

/** The same numbers every time for one seed, so a failure can be run again. */
function random(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}
const valueOf = (record: SavedRecord, unit: readonly string[]): SavedRecord => Object.fromEntries(unit.filter((field) => record[field] !== undefined).map((field) => [field, record[field]]));

/** The changes to a unit that nobody had seen when they changed it again. */
function unseen(changes: ReadonlySet<Change>, unit: string): Change[] {
  const all = [...changes].filter((change) => change.unit === unit);
  return all.filter((change) => !all.some((later) => later.knew.has(change)));
}

function change(seed: number): readonly [Device, Device, Device] {
  const pick = random(seed);
  const one = <T>(list: readonly T[]): T => list[pick(list.length)] as T;
  const devices = [new Device('a', 1_000), new Device('b', 900_000), new Device('c', 5)] as const;
  let made = 0;
  const next = () => (made += 1);
  for (let step = 0; step < 70; step += 1) {
    const device = one(devices);
    const id = one(['r1', 'r2', 'r3']);
    const was = device.things[id];
    const what = pick(10);
    if (what < 4 || (what === 4 && !was)) {
      const fresh: SavedRecord = { name: '', price: 0, currency: 'AUD', count: 0, from: 0, to: 0, labels: [] };
      const unit = one(UNITS);
      const field = one(unit);
      const record: SavedRecord = { ...(was ?? fresh), [field]: field === 'currency' ? one(['AUD', 'JPY', undefined]) : next() };
      if (record['currency'] === undefined) Reflect.deleteProperty(record, 'currency');
      if (plainText(record) === plainText(was)) continue;
      // A record made anew writes every part whose value isn't what the deleted one had, so the stand-in is told the same.
      const old = device.state.records['things']?.[id];
      const changed = UNITS.filter((each) => !old || each.some((part) => plainText(old.parts[part]?.[0]?.[3]) !== plainText(record[part])));
      const labels = record['labels'] as string[];
      const changedLabels = LABELS.filter((label) => (old?.parts[`labels\t${label}`]?.[0]?.[3] === true) !== labels.includes(label));
      device.note([[`${id} here`, true], ...changed.map((each): [string, unknown] => [`${id} ${each.join()}`, valueOf(record, each)]), ...changedLabels.map((label): [string, unknown] => [`${id} ${label}`, labels.includes(label)])], next);
      device.edit({ ...device.things, [id]: record });
    } else if (what === 4 && was) {
      device.note([[`${id} here`, false]], next);
      device.edit(Object.fromEntries(Object.entries(device.things).filter(([each]) => each !== id)));
    } else if (what === 5 && was) {
      const label = one(LABELS);
      const labels = was['labels'] as string[];
      const isIn = !labels.includes(label);
      device.note([[`${id} here`, true], [`${id} ${label}`, isIn]], next);
      device.edit({ ...device.things, [id]: { ...was, labels: isIn ? [...labels, label] : labels.filter((each) => each !== label) } });
    } else if (what === 6) {
      const [question] = questionsIn(device.state, kinds);
      if (!question) continue;
      const { values } = one(question.choices);
      device.note([[`${question.id} here`, true], [`${question.id} ${question.fields.join()}`, values]], next);
      device.state = settle(device.state, question, values, kinds, device.now());
      device.records = recordsIn(device.state, device.records);
    } else {
      const other = one(devices.filter((each) => each !== device));
      device.read(pick(3) === 0 && other.sent.length > 0 ? one(other.sent) : other.send());
    }
    check(device);
  }
  return devices;
}

function run(seed: number): { questions: number; cameBack: number } {
  const devices = change(seed);
  for (let round = 0; round < 3; round += 1) for (const device of devices) for (const other of devices) if (other !== device) device.read(other.send());

  const [first, ...rest] = devices;
  check(first);
  for (const other of rest) {
    expect(plainText(other.state.records)).toBe(plainText(first.state.records));
    expect(plainText(other.records)).toBe(plainText(first.records));
    expect(plainText(questionsIn(other.state, kinds))).toBe(plainText(questionsIn(first.state, kinds)));
  }
  return { questions: questionsIn(first.state, kinds).length, cameBack: first.state.replaced.filter(({ field }) => field === null).length };
}

/** Holds at every moment on every device, not only at the end. */
function check(device: Device): void {
  const questions = questionsIn(device.state, kinds);
  for (const id of ['r1', 'r2', 'r3']) {
    const record = device.things[id];
    expect(record !== undefined).toBe(unseen(device.knows, `${id} here`).some(({ value }) => value === true));
    if (!record) continue;
    for (const unit of UNITS) {
      const open = [...new Set(unseen(device.knows, `${id} ${unit.join()}`).map(({ value }) => plainText(value)))].sort();
      // What is shown is always one that nobody has replaced, whole.
      expect(open).toContain(plainText(valueOf(record, unit)));
      if (kinds['things']?.joining?.[unit[0] as string] === 'later') checkNotes(device, id, unit, record);
      if (kinds['things']?.joining?.[unit[0] as string] !== 'ask') continue;
      const asked = questions.find((question) => question.id === id && question.fields.includes(unit[0] as string));
      expect(asked ? asked.choices.map(({ values }) => plainText(values)).sort() : [plainText(valueOf(record, unit))]).toEqual(open);
    }
    for (const label of LABELS) {
      const open = unseen(device.knows, `${id} ${label}`).map(({ value }) => value);
      expect(open.length === 0 ? [false] : open).toContain((record['labels'] as string[]).includes(label));
    }
  }
}

/** Whatever lost to a change that hadn't seen it was noted, field by field. */
function checkNotes(device: Device, id: string, unit: readonly string[], record: SavedRecord): void {
  for (const { value } of unseen(device.knows, `${id} ${unit.join()}`)) {
    for (const field of unit) {
      const lost = (value as SavedRecord)[field];
      // Nothing is lost if another change had already put the same value there.
      const isElsewhere = [...device.knows].some((other) => other.unit === `${id} ${unit.join()}` && other.value !== value && (other.value as SavedRecord)[field] === lost);
      if (lost !== record[field] && !isElsewhere) expect(device.state.replaced.some((note) => note.id === id && note.field === field && note.lost === lost)).toBe(true);
    }
  }
}

/** One of each thing a step may do: new names, a list too, a new field, a field split, an amount worked out with its own currency, a set made one field, and a field dropped. */
const count = { count: 'ask' } as const;
const [first, second] = [
  { joining: { name: 'later', price: 'ask', currency: 'ask', ...count, from: 'later', to: 'later', labels: 'each' }, together: [['price', 'currency'], ['from', 'to']] },
  { joining: { title: 'later', amount: 'ask', currency: 'ask', ...count, from: 'later', to: 'later', labels: 'each' }, together: [['amount', 'currency'], ['from', 'to']] },
] as const satisfies JoiningRules[];
const newer: RecordKinds = {
  things: {
    ...kinds['things'] as RecordKind,
    joining: { title: 'later', isEven: 'later', money: 'ask', from: 'later', to: 'later', tags: 'each', colour: 'later' },
    together: [['from', 'to']],
    samples: [
      { name: 'Hat', price: 1, currency: 'AUD', count: 1, from: 1, to: 2, labels: ['red', 'big'] },
      { title: 'Hat', amount: 100, currency: 'AUD', count: 1, from: 1, to: 2, labels: ['red', 'big'] },
    ],
    changes: [
      { what: 'New names, in cents', joinedBy: first, renamed: { title: 'name', amount: 'price' }, change: ({ name, price, ...rest }) => ({ ...rest, title: name, amount: Number(price) * (rest['currency'] === 'JPY' ? 1 : 100) }) },
      { what: 'One amount', joinedBy: second, renamed: { money: 'amount', tags: 'labels', title: 'title', isEven: 'title' }, dropped: ['currency', 'count'], change: ({ amount, currency, labels, count: _, ...rest }) => ({ ...rest, isEven: Number(rest['title']) % 2 === 0, tags: labels, money: `${amount} ${currency}`, colour: 'blue' }) },
    ],
  },
};

it('the steps tried here are ones that an app may have', async () => {
  for (const place of [0, 1]) expect(await stepProblem(newer['things'] as RecordKind, place)).toBeNull();
});

it('changing the format on each device before joining ends the same as joining first', async () => {
  let questions = 0;
  for (let seed = 1; seed <= 50; seed += 1) {
    const devices = change(seed);
    const join = (states: SyncState[], by: RecordKinds) => states.reduce((mine, other) => mergeCopy(mine, other, by, 1));
    const joinedFirst = await changeCopyFormat(join(devices.map(({ state }) => state), kinds), { things: 1 }, newer);
    const changedFirst = await Promise.all(devices.map(({ state }) => changeCopyFormat(state, { things: 1 }, newer)));
    for (const joined of [join(changedFirst, newer), join([...changedFirst].reverse(), newer)]) {
      expect(plainText(joined.records), `seed ${seed}`).toBe(plainText(joinedFirst.records));
    }
    questions += questionsIn(joinedFirst, newer).length;
  }
  expect(questions).toBeGreaterThan(20);
}, 60_000);

it('three devices end the same, lose nothing and ask about every amount they should', () => {
  let [questions, cameBack] = [0, 0];
  for (let seed = 1; seed <= 100; seed += 1) {
    try {
      const found = run(seed);
      [questions, cameBack] = [questions + found.questions, cameBack + found.cameBack];
    } catch (error) {
      throw new Error(`Seed ${seed} failed`, { cause: error });
    }
  }
  // Or the changes were too tame to prove anything.
  expect(questions).toBeGreaterThan(50);
  expect(cameBack).toBeGreaterThan(50);
}, 60_000);
