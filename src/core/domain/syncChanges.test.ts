import { describe, expect, it } from 'vitest';
import { beginSync, noteChanges, questionsIn, recordsIn, settle, type SharedCopy, type SyncState } from './sync';
import { canJoinChanges, changesSince, fingerprint, hasSeenTheSame, repairWith, isDifferent, wholeWith, followChanges, markChanges, markRead, markWhole, needsWhole, type ChangesMark, type ReadMark, type SentMark } from './syncChanges';
import { mergeCopy } from './syncMerge';
import { plainText } from './syncParts';
import type { RecordKinds, Records, SavedRecord } from './types';

const kinds: RecordKinds = { things: {
  one: 'Thing', many: 'Things', problem: () => null, changes: [], samples: [], first: () => ({ main: { name: 'Main', price: 0, labels: [] } }),
  joining: { name: 'later', price: 'ask', labels: 'each' },
} };
const plainCopy = ({ seen, devices, records, replaced }: SyncState): SharedCopy => JSON.parse(JSON.stringify({ seen, devices, records, replaced })) as SharedCopy;
const size = (copy: SharedCopy): number => plainText(copy).length;

interface Sent { whole: { id: string; copy: SharedCopy }; changes: { mark: ChangesMark; copy: SharedCopy }; print: number; all: SharedCopy }

class Device {
  state: SyncState;
  sent: SentMark | null = null;
  files: Sent[] = [];
  read = new Map<string, ReadMark>();
  fetched = { whole: 0, changes: 0 };
  /** How often the fingerprints differed. */
  noticed = 0;
  constructor(readonly name: string, private clock: number, public records: Records = { things: { main: { name: 'Main', price: 0, labels: [] } } }) {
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
    const print = fingerprint(this.state);
    const all = plainCopy(this.state);
    const last = this.files.at(-1);
    if (last && this.sent && !this.sent.isShort && !isWhole) {
      const copy = plainCopy(changesSince(this.state, this.sent));
      this.sent = markChanges(this.sent, size(copy));
      this.files.push({ whole: last.whole, changes: { mark: this.sent, copy }, print, all });
      if (!needsWhole(this.sent)) return;
    }
    // Straight after a small file, so whoever reads that one needn't fetch this.
    const before = this.files.at(-1);
    const isSame = before !== undefined && plainText([before.all.seen, before.all.records]) === plainText([all.seen, all.records]);
    const id = `${this.name}${this.files.length}`;
    this.sent = markWhole(this.state, id, size(all), this.sent, isSame);
    this.files.push({ whole: { id, copy: all }, changes: { mark: this.sent, copy: plainCopy(changesSince(this.state, this.sent)) }, print, all });
  }
  /** What an app does, checked against joining the whole copy as it was at that moment. */
  join(other: Device, file: Sent, isTrusting = false): boolean {
    const isLate = file !== other.files.at(-1);
    const expected = mergeCopy(this.state, file.all, kinds, 1);
    let state = this.state;
    let mark = this.read.get(other.name) ?? null;
    if (!isTrusting && !canJoinChanges(mark, file.changes.mark)) {
      const whole = wholeWith(file.whole.copy, file.changes.copy);
      expect(fingerprint(whole)).toBe(file.print);
      state = mergeCopy(state, whole, kinds, 1);
      this.fetched.whole += 1;
    } else {
      state = mergeCopy(state, file.changes.copy, kinds, 1);
      this.fetched.changes += 1;
    }
    // One that is older than what this device has read says nothing about how far it is.
    if (!isLate || mark?.whole === file.changes.mark.whole) mark = markRead(mark, file.changes.mark);
    if (isDifferent(state, file.changes.copy.seen, file.print)) this.noticed += 1;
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
      const fresh = id === 'main' ? { name: 'Main', price: 0, labels: [] } : { name: `n${step}`, price: step, labels: [] };
      device.edit({ ...device.things, [id]: was ? { ...was, ...one<SavedRecord>([{ name: `n${step}` }, { price: step }, { labels: [one(['p', 'q', 's'])] }]) } : fresh });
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
    a.edit({ ...a.things, x: { name: 'Red hat', price: 11, labels: ['p', 'q'] }, z: { name: 'New', price: 5, labels: [] } });
    // As if b had lost all of that, but not the word that it had it.
    b.become({ ...b.state, seen: { ...b.state.seen, ...a.state.seen } });
    expect(isDifferent(b.state, a.state.seen, fingerprint(a.state))).toBe(true);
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
        else if (isDifferent(device.state, theirs.seen, fingerprint(theirs))) {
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

  it('needs the whole copy on a new device, or when what it goes with was never read', () => {
    const mark = { whole: 'two', number: 1, same: { whole: 'one', number: 7 } };
    expect(canJoinChanges(null, mark)).toBe(false);
    expect(canJoinChanges({ whole: 'one', number: 6 }, mark)).toBe(false);
    expect(canJoinChanges({ whole: 'one', number: 7 }, mark)).toBe(true);
    expect(canJoinChanges({ whole: 'two', number: 0 }, mark)).toBe(true);
    expect(canJoinChanges({ whole: 'older', number: 99 }, mark)).toBe(false);
  });

  it('sends the whole copy again if something changed that a small file wouldn’t show', () => {
    const device = new Device('a', 1, { things: {} });
    device.send();
    device.edit({ main: { name: 'Main', price: 0, labels: [] } });
    expect(needsWhole(device.sent)).toBe(true);
    device.send();
    expect(device.sent?.same).toBeNull();
  });
});
