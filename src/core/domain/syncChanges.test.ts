import { describe, expect, it } from 'vitest';
import { beginSync, noteChanges, questionsIn, recordsIn, renameDevice, settle, type SharedCopy, type SyncState } from './sync';
import { canJoinChanges, changesSince, fingerprint, hasSeenTheSame, repairWith, isDifferent, wholeWith, noteFor, type FileNote, followChanges, markChanges, markConfirmed, markRead, markWhole, needsWhole, type ReadMark, type SentMark } from './syncChanges';
import { mergeCopy } from './syncMerge';
import { plainText } from './syncParts';
import type { RecordKinds, Records, SavedRecord } from './types';

const kinds: RecordKinds = { things: {
  one: 'Thing', many: 'Things', problem: () => null, changes: [], samples: [], first: () => ({ main: { name: 'Main', price: 0, currency: 'AUD', labels: [] } }),
  joining: { name: 'later', price: 'ask', currency: 'ask', labels: 'each' }, together: [['price', 'currency']],
} };
const plainCopy = ({ seen, devices, records, replaced }: SyncState): SharedCopy => JSON.parse(JSON.stringify({ seen, devices, records, replaced })) as SharedCopy;
const size = (copy: SharedCopy): number => plainText(copy).length;

const formats = { things: 1 };
const noteOf = (copy: SharedCopy) => ({ print: fingerprint(copy), formats });

interface Sent { whole: { note: FileNote; copy: SharedCopy }; changes: { note: FileNote; copy: SharedCopy }; all: SharedCopy }

class Device {
  state: SyncState;
  sent: SentMark | null = null;
  files: Sent[] = [];
  read = new Map<string, ReadMark>();
  fetched = { whole: 0, changes: 0 };
  /** How often the fingerprints differed. */
  noticed = 0;
  constructor(readonly name: string, private clock: number, public records: Records = { things: { main: { name: 'Main', price: 0, currency: 'AUD', labels: [] } } }) {
    this.state = beginSync(this.records, kinds, name, name, 0);
  }
  get things(): Record<string, SavedRecord> { return this.records['things'] ?? {}; }
  now = () => (this.clock += 1);
  become(state: SyncState): void {
    if (this.sent) this.sent = followChanges(this.sent, this.state, state);
    this.state = state;
    this.records = recordsIn(state, this.records);
  }
  edit(things: Record<string, SavedRecord>): void {
    this.become(noteChanges(this.state, this.records, { things }, kinds, this.now()));
  }
  /** `isWhole` for a whole copy before its time, such as after an update. */
  send(isWhole = false): void {
    const all = plainCopy(this.state);
    const last = this.files.at(-1);
    if (last && this.sent && !this.sent.isShort && !isWhole) {
      const copy = plainCopy(changesSince(this.state, this.sent));
      this.sent = markChanges(this.sent, this.state, size(copy));
      this.files.push({ whole: last.whole, changes: { note: noteFor(this.state, this.sent, formats), copy }, all });
      if (!needsWhole(this.sent)) return;
    }
    // Straight after a small file, so whoever reads that one needn't fetch this.
    const before = this.files.at(-1);
    const isSame = before !== undefined && plainText([before.all.seen, before.all.records]) === plainText([all.seen, all.records]);
    const id = `${this.name}${this.files.length}`;
    this.sent = markWhole(this.state, id, size(all), this.sent, isSame);
    const note = noteFor(this.state, this.sent, formats);
    this.files.push({ whole: { note, copy: all }, changes: { note, copy: plainCopy(changesSince(this.state, this.sent)) }, all });
  }
  /** What an app does, checked against joining the whole copy as it was at that moment. */
  join(other: Device, file: Sent, isTrusting = false): boolean {
    const isLate = file !== other.files.at(-1);
    const expected = mergeCopy(this.state, file.all, kinds, 1);
    let state = this.state;
    let mark = this.read.get(other.name) ?? null;
    if (!isTrusting && !canJoinChanges(mark, file.changes.note.mark)) {
      const whole = wholeWith(file.whole.copy, file.whole.note, file.changes.copy, file.changes.note);
      if (!whole) throw new Error('They go together');
      expect(fingerprint(whole)).toBe(file.changes.note.print);
      state = mergeCopy(state, whole, kinds, 1);
      this.fetched.whole += 1;
    } else {
      state = mergeCopy(state, file.changes.copy, kinds, 1);
      this.fetched.changes += 1;
    }
    // One that is older than what this device has read says nothing about how far it is.
    if (!isLate || mark?.whole === file.changes.note.mark.whole) mark = markRead(mark, file.changes.note.mark);
    if (isDifferent(state, formats, file.changes.copy.seen, file.changes.note)) this.noticed += 1;
    this.become(state);
    if (mark) this.read.set(other.name, mark);
    const facts = ({ seen, records, replaced }: SyncState) => plainText([seen, records, replaced.map(({ change, lost }) => plainText([change, lost])).sort()]);
    return facts(state) === facts(expected);
  }
}

function random(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

/** Gives back how often a read ended otherwise than with the whole copy. */
function run(seed: number, isTrusting: boolean): { wrong: number; noticed: number; whole: number; changes: number } {
  const pick = random(seed);
  const one = <T>(list: readonly T[]): T => list[pick(list.length)] as T;
  const devices = [new Device('a', 1_000), new Device('b', 900_000), new Device('c', 5)];
  let wrong = 0;
  for (let step = 0; step < 120; step += 1) {
    const device = one(devices);
    const id = one(['r1', 'r2', 'r3', 'r4', 'r5', 'main']);
    const was = device.things[id];
    const what = pick(12);
    if (what < 4) {
      const fresh = id === 'main' ? { name: 'Main', price: 0, currency: 'AUD', labels: [] } : { name: `n${step}`, price: step, currency: 'AUD', labels: [] };
      device.edit({ ...device.things, [id]: was ? { ...was, ...one<SavedRecord>([{ name: `n${step}` }, { price: step }, { price: step, currency: 'JPY' }, { labels: [one(['p', 'q', 's'])] }]) } : fresh });
    } else if (what === 4) device.edit(Object.fromEntries(Object.entries(device.things).filter(([each]) => each !== id)));
    else if (what === 5) {
      const [question] = questionsIn(device.state, kinds);
      if (question) device.become(settle(device.state, question, question.choices[0]?.values ?? {}, kinds, device.now()));
    } else if (what < 9) device.send(pick(10) === 0);
    else {
      const other = one(devices.filter((each) => each !== device));
      const file = pick(4) === 0 ? one(other.files) : other.files.at(-1);
      if (file && !device.join(other, file, isTrusting)) wrong += 1;
    }
  }
  return { wrong, noticed: devices.reduce((sum, { noticed }) => sum + noticed, 0), whole: devices.reduce((sum, { fetched }) => sum + fetched.whole, 0), changes: devices.reduce((sum, { fetched }) => sum + fetched.changes, 0) };
}

describe('sending only what changed', () => {
  it('always ends as if the whole copy had been read, though files are missed, late or replaced', () => {
    let [whole, changes] = [0, 0];
    for (let seed = 1; seed <= 300; seed += 1) {
      const found = run(seed, false);
      expect([found.wrong, found.noticed], `seed ${seed}`).toEqual([0, 0]);
      [whole, changes] = [whole + found.whole, changes + found.changes];
    }
    // Both ways were tried often.
    expect(Math.min(whole, changes)).toBeGreaterThan(1_000);
  }, 60_000);

  it('would lose changes if a device didn’t look what a small file goes with, so the test above can tell', () => {
    let [wrong, noticed] = [0, 0];
    for (let seed = 1; seed <= 20; seed += 1) {
      const found = run(seed, true);
      [wrong, noticed] = [wrong + found.wrong, noticed + found.noticed];
    }
    expect(wrong).toBeGreaterThan(20);
    // And the fingerprint finds it afterwards, whatever the cause.
    expect(noticed).toBeGreaterThan(5);
  });

  it('puts itself right when a device wrongly believes that it has seen everything', () => {
    const [a, b] = [new Device('a', 1_000), new Device('b', 2_000)];
    const tell = (to: Device, from: Device) => to.become(mergeCopy(to.state, plainCopy(from.state), kinds, to.now()));
    a.edit({ ...a.things, x: { name: 'Hat', price: 10, labels: ['p'] }, y: { name: 'Coat', price: 1, labels: [] } });
    tell(b, a);
    tell(a, b);
    a.edit({ ...a.things, x: { name: 'Red hat', price: 11, labels: ['p', 'q'] }, z: { name: 'New', price: 5, labels: [] } });
    // As if b had lost all of that, but not the word that it had it.
    b.become({ ...b.state, seen: { ...b.state.seen, ...a.state.seen } });
    expect(isDifferent(b.state, formats, a.state.seen, noteOf(a.state))).toBe(true);
    b.become(repairWith(b.state, plainCopy(a.state), kinds, b.now()));
    expect(b.things['z']).toEqual({ name: 'New', price: 5, labels: [] });
    expect(b.things['x']).toEqual({ name: 'Red hat', price: 11, labels: ['p', 'q'] });
    tell(a, b);
    expect([a.things, fingerprint(a.state), questionsIn(a.state, kinds)]).toEqual([b.things, fingerprint(b.state), []]);
  });

  it('puts itself right after random faults, and loses nothing that both sides still showed', () => {
    let repairs = 0;
    for (let seed = 1; seed <= 400; seed += 1) {
      const pick = random(seed);
      const devices = [new Device('a', 1_000), new Device('b', 900_000), new Device('c', 5)];
      for (let step = 0; step < 25; step += 1) {
        const device = devices[pick(3)] as Device;
        const other = devices[pick(3)] as Device;
        const id = `r${pick(4)}`;
        const what = pick(10);
        if (what < 5) device.edit({ ...device.things, [id]: { name: `n${step}`, price: step, labels: [`l${pick(3)}`] } });
        else if (what === 5) device.edit(Object.fromEntries(Object.entries(device.things).filter(([each]) => each !== id)));
        // One in three reads fails, but is taken for done.
        else if (device !== other) device.become(pick(3) === 0 ? { ...device.state, seen: mergeCopy(device.state, plainCopy(other.state), kinds, 1).seen } : mergeCopy(device.state, plainCopy(other.state), kinds, device.now()));
      }
      for (let round = 0; round < 8; round += 1) for (const device of devices) for (const other of devices) {
        const theirs = plainCopy(other.state);
        if (!hasSeenTheSame(device.state, theirs.seen)) device.become(mergeCopy(device.state, theirs, kinds, device.now()));
        else if (isDifferent(device.state, formats, theirs.seen, noteOf(theirs))) {
          const shownByBoth = Object.keys(device.things).filter((each) => plainText(device.things[each]) === plainText(other.things[each]));
          const before = device.things;
          device.become(repairWith(device.state, theirs, kinds, device.now()));
          for (const each of shownByBoth) expect(device.things[each]).toEqual(before[each]);
          repairs += 1;
        }
      }
      expect(new Set(devices.map(({ state }) => fingerprint(state))).size, `seed ${seed}`).toBe(1);
      expect(new Set(devices.map(({ things }) => plainText(things))).size).toBe(1);
    }
    expect(repairs).toBeGreaterThan(30);
  }, 60_000);

  /** Three devices with one item, where b believes that it has seen whatever `change` did on a. */
  const three = (change: SavedRecord) => {
    const devices = [new Device('a', 1_000), new Device('b', 2_000), new Device('c', 3_000)] as const;
    const [a, b, c] = devices;
    const tell = (to: Device, from: Device) => to.become(mergeCopy(to.state, plainCopy(from.state), kinds, to.now()));
    const set = (device: Device, fields: SavedRecord) => device.edit({ ...device.things, x: { ...device.things['x'], ...fields } });
    const miss = (from: Device, by: Device, fields: SavedRecord) => {
      set(from, fields);
      by.become({ ...by.state, seen: { ...by.state.seen, ...from.state.seen } });
    };
    const settleDown = () => { for (let round = 0; round < 4; round += 1) for (const to of devices) for (const from of devices) if (to !== from) tell(to, from); };
    const asked = (device: Device) => questionsIn(device.state, kinds).flatMap(({ choices }) => choices.map(({ values }) => plainText(values))).sort();
    set(a, { name: 'Hat', price: 10, currency: 'AUD', labels: ['p'] });
    settleDown();
    miss(a, b, change);
    return { a, b, c, set, miss, settleDown, asked, repair: (one: Device, other: Device) => one.become(repairWith(one.state, plainCopy(other.state), kinds, one.now())) };
  };

  it('keeps an open question through a second repair, with each amount and its currency', () => {
    const { a, b, c, set, miss, settleDown, asked, repair } = three({ name: 'Red hat' });
    repair(b, a);
    settleDown();
    set(a, { price: 11 });
    set(c, { price: 900, currency: 'JPY' });
    settleDown();
    const both = ['{"currency":"AUD","price":11}', '{"currency":"JPY","price":900}'];
    expect(asked(a)).toEqual(both);
    for (const [one, other] of [[a, b], [b, c], [c, a]] as const) {
      // One of them loses its side of the question, and the word that it had it stays.
      const record = one.state.records['things']?.['x'];
      if (!record) throw new Error('No item');
      const half = Object.fromEntries(Object.entries(record.parts).map(([part, versions]) => [part, part === 'price' || part === 'currency' ? versions.slice(0, 1) : versions]));
      one.become({ ...one.state, records: { ...one.state.records, things: { ...one.state.records['things'], x: { ...record, parts: half } } } });
      expect(isDifferent(one.state, formats, other.state.seen, noteOf(other.state))).toBe(true);
      repair(one, other);
      expect(asked(one)).toEqual(both);
      settleDown();
      expect([a, b, c].map(asked)).toEqual([both, both, both]);
    }
    miss(a, b, { name: 'Blue hat' });
    repair(a, b);
    settleDown();
    expect([a, b, c].map(asked)).toEqual([both, both, both]);
  });

  it('leaves what both have alone in a repair, so a third device’s own change isn’t asked about', () => {
    const { a, b, c, set, settleDown, asked, repair } = three({ name: 'Red hat' });
    set(c, { price: 50, labels: [] });
    repair(b, a);
    settleDown();
    for (const device of [a, b, c]) expect([device.things['x'], asked(device)]).toEqual([{ name: 'Red hat', price: 50, currency: 'AUD', labels: [] }, []]);
  });

  it('lets a third device’s deletion stand, if both others agreed that the item is there', () => {
    const { a, b, c, settleDown, repair } = three({ name: 'Red hat' });
    const old = b.state.records['things']?.['x'];
    c.become(mergeCopy(c.state, plainCopy(a.state), kinds, 1));
    c.edit(Object.fromEntries(Object.entries(c.things).filter(([id]) => id !== 'x')));
    // b has everything of it but the new name.
    b.become({ ...b.state, records: structuredClone(a.state.records) });
    const now = b.state.records['things']?.['x'];
    if (!old || !now) throw new Error('No item');
    b.become({ ...b.state, records: { things: { ...b.state.records['things'], x: { ...now, parts: { ...now.parts, name: old.parts['name'] ?? [] } } } } });
    repair(b, a);
    settleDown();
    for (const device of [a, b, c]) expect(Object.keys(device.things)).toEqual(['main']);
  });

  it('tells the other device when only something from the start was missing', () => {
    const [a, b] = [new Device('a', 1), new Device('b', 1)];
    b.become({ ...b.state, records: { things: {} } });
    a.become(mergeCopy(a.state, plainCopy(b.state), kinds, 1));
    b.become({ ...b.state, seen: a.state.seen });
    expect(isDifferent(a.state, formats, b.state.seen, noteOf(b.state))).toBe(true);
    a.become(repairWith(a.state, plainCopy(b.state), kinds, 2));
    expect(hasSeenTheSame(b.state, a.state.seen)).toBe(false);
    b.become(mergeCopy(b.state, plainCopy(a.state), kinds, 3));
    expect(isDifferent(b.state, formats, a.state.seen, noteOf(a.state))).toBe(false);
    expect(b.things).toEqual(a.things);
  });

  it('counts a change as sent only once Drive has it', () => {
    const device = new Device('a', 1);
    device.send();
    const first = markConfirmed(device.sent as SentMark);
    device.sent = first;
    device.edit({ ...device.things, x: { name: 'Hat', price: 1, currency: 'AUD', labels: [] } });
    device.send();
    expect([device.sent.confirmed, device.sent.sending]).toEqual([first.confirmed, device.state.seen['a']]);
    device.send(true);
    expect(device.sent.confirmed).toBe(first.confirmed);
    expect(markConfirmed(device.sent).confirmed).toBe(device.state.seen['a']);
  });

  it('sends the whole copy after a new name', () => {
    const device = new Device('a', 1);
    device.edit({ ...device.things, x: { name: 'Hat', price: 1, currency: 'AUD', labels: [] } });
    device.send();
    device.become(renameDevice(device.state, 'a2', 0));
    expect(needsWhole(device.sent)).toBe(true);
  });

  it('ends the same when both repair at once, and asks about an amount only if it differs', () => {
    const { a, b, c, settleDown, asked, repair } = three({ price: 11 });
    const [ours, theirs] = [a.state, b.state];
    a.become(repairWith(ours, plainCopy(theirs), kinds, 9_000));
    b.become(repairWith(theirs, plainCopy(ours), kinds, 9_000));
    settleDown();
    expect(new Set([a, b, c].map(({ state }) => fingerprint(state))).size).toBe(1);
    expect([a.things['x']?.['price'], asked(a)]).toEqual([11, []]);
    repair(a, b);
    expect(a.things).toEqual(b.things);
  });

  it('doesn’t compare devices whose data is in different formats, or join files that don’t go together', () => {
    const { a, b } = three({ name: 'Red hat' });
    expect(isDifferent(b.state, formats, a.state.seen, { ...noteOf(a.state), formats: { things: 2 } })).toBe(false);
    a.send();
    a.edit({ ...a.things, y: { name: 'Coat', price: 1, currency: 'AUD', labels: [] } });
    a.send(true);
    const [first, second] = a.files;
    if (!first || !second) throw new Error('Not sent');
    expect(wholeWith(second.whole.copy, second.whole.note, first.changes.copy, first.changes.note)).toBeNull();
  });

  it('says which amount went, when each device claims to have replaced the other’s', () => {
    const { a, b } = three({ price: 11 });
    b.edit({ ...b.things, x: { ...b.things['x'], price: 12 } });
    const joined = mergeCopy(b.state, { ...plainCopy(a.state), seen: b.state.seen }, kinds, 1);
    expect(joined.replaced.map(({ lost }) => lost)).toContain(11);
    expect(mergeCopy(joined, { ...plainCopy(a.state), seen: b.state.seen }, kinds, 99)).toBe(joined);
  });

  it('needs the whole copy on a new device, or when what it goes with was never read', () => {
    const mark = { whole: 'two', number: 1, same: { whole: 'one', number: 7 } };
    expect(canJoinChanges(null, mark)).toBe(false);
    expect(canJoinChanges({ whole: 'one', number: 6 }, mark)).toBe(false);
    expect(canJoinChanges({ whole: 'one', number: 7 }, mark)).toBe(true);
    expect(canJoinChanges({ whole: 'two', number: 0 }, mark)).toBe(true);
    expect(canJoinChanges({ whole: 'older', number: 99 }, mark)).toBe(false);
  });

  it('sends the whole copy again if something changed that a small file wouldn’t show', () => {
    const device = new Device('a', 1);
    // As before an update brought this kind of data.
    device.become({ ...device.state, records: {} });
    device.send();
    device.edit({ main: { name: 'Main', price: 0, currency: 'AUD', labels: [] } });
    expect(needsWhole(device.sent)).toBe(true);
    device.send();
    expect(device.sent?.same).toBeNull();
  });
});
