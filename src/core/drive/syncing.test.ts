// @vitest-environment jsdom
import { Blob as RealBlob } from 'node:buffer';
import { IDBFactory } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { questionsIn, type RecordKinds, type SavedRecord, type SyncSaved } from '../domain';
import { createUpdates, startCore, type Core, type Drive, type DrivePlugin, type DriveSync, type StartAnswers } from '../services';
import { openDatabase } from '../storage';
import { TEST_CONFIG } from '../testing';
import { takeAnswer, type SignInAnswer } from './googleSignIn';
import { openDrive } from './openDrive';
import { createPretendGoogle, type PretendGoogle } from './pretendGoogle';

const APP = 'sync-app';
const PASSPHRASE = 'made up words for tests';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const kinds = (changes: RecordKinds[string]['changes'] = []): RecordKinds => ({
  things: {
    one: 'Thing', many: 'Things', changes, samples: changes.map(() => ({ name: 'Old', price: 1 })),
    problem: ({ name }) => (typeof name === 'string' ? null : 'has no name'),
    joining: { name: 'later', price: 'ask', file: 'later', ...(changes.length > 0 ? { colour: 'later' as const } : {}) },
  },
});

let google: PretendGoogle;
let left: string[] = [];
let ahead = 0;
const clock = Date.now.bind(Date);
const now = () => clock() + ahead;
const plugin: DrivePlugin = {
  takeAnswer,
  open: (parts, answer) => openDrive({ ...parts, mayLeave: () => false, mayLeaveNow: () => false }, answer as SignInAnswer | null, { now, leaveFor: (address) => void left.push(address) }),
};

beforeEach(() => {
  google = createPretendGoogle();
  // The test browser's own can't be read back.
  vi.stubGlobal('Blob', RealBlob);
  left = [];
  ahead = 0;
  vi.stubGlobal('fetch', google.fetch);
  vi.stubGlobal('setInterval', () => 0);
  sessionStorage.clear();
  localStorage.clear();
  location.hash = '';
});
afterEach(() => vi.unstubAllGlobals());

/** A pretend iPhone or iPad, with storage of its own. */
class Device {
  storage = new IDBFactory();
  core!: Core & { drive: Drive };
  version = '1.0.0';
  kinds = kinds();
  /** Off in an app that has stopped locking what it sends. */
  encrypt = true;

  async open(): Promise<this> {
    vi.stubGlobal('indexedDB', this.storage);
    const core = await startCore({
      config: { ...TEST_CONFIG, repoName: APP, drive: true, googleClientId: 'made-up', sync: true, encrypt: this.encrypt, files: this.encrypt ? 'locked' : 'open' }, kinds: this.kinds, version: this.version, drivePlugin: plugin,
      demo: () => ({}), isUnsavedScreen: () => false, updates: createUpdates(APP, this.version, () => false),
    });
    this.core = core as Core & { drive: Drive };
    return this;
  }
  get sync(): DriveSync {
    if (!this.core.drive.sync) throw new Error('No syncing');
    return this.core.drive.sync;
  }
  get status() { return this.core.drive.state.get().sync; }
  get things(): Record<string, SavedRecord> { return this.core.real.get().data.records['things'] ?? {}; }
  get saved(): SyncSaved { return this.core.real.get().sync as SyncSaved; }
  get questions() { return questionsIn(this.saved.state, this.kinds); }

  async signIn(): Promise<void> {
    vi.stubGlobal('indexedDB', this.storage);
    await this.core.drive.signIn();
    const state = new URL(left.at(-1) ?? '').searchParams.get('state') ?? '';
    location.hash = `#${new URLSearchParams({ state, scope: 'https://www.googleapis.com/auth/drive.file', access_token: 'good-pass', expires_in: '360000000' })}`;
    await this.open();
  }
  put(id: string, record: SavedRecord) {
    ahead += 10;
    return this.core.real.edit((records) => ({ ...records, things: { ...records['things'], [id]: { ...records['things']?.[id], ...record } } }));
  }
  remove(id: string) {
    return this.core.real.edit((records) => ({ ...records, things: Object.fromEntries(Object.entries(records['things'] ?? {}).filter(([one]) => one !== id)) }));
  }
  start(answers?: StartAnswers) { return this.sync.start(answers); }
  async look(): Promise<void> {
    ahead += 1000;
    expect(await this.sync.now()).toBeNull();
  }
}

async function device(things: Record<string, SavedRecord> = {}, passphrase: string | null = PASSPHRASE, made = new Device()): Promise<Device> {
  await made.open();
  made.core.setSetup('done');
  for (const [id, thing] of Object.entries(things)) await made.put(id, thing);
  if (passphrase) await made.core.backups.setPassphrase(passphrase);
  await made.signIn();
  return made;
}
/** Two or more that share one thing. */
async function devices(count = 2): Promise<Device[]> {
  const first = await device({ hat: { name: 'Hat', price: 10 } });
  expect(await first.start()).toEqual({ isDone: true });
  const all = [first];
  while (all.length < count) {
    const next = await device({}, 'words from another device');
    expect(await next.start({ passphrase: PASSPHRASE })).toEqual({ isDone: true });
    all.push(next);
  }
  return all;
}
async function settleDown(all: Device[], rounds = 3): Promise<void> {
  for (let round = 0; round < rounds; round += 1) for (const one of all) await one.look();
}
/** A second device that was given all the data of the first, its name included. */
async function copyOf(a: Device): Promise<Device> {
  vi.stubGlobal('indexedDB', a.storage);
  const from = await openDatabase(APP);
  const twin = await device();
  vi.stubGlobal('indexedDB', twin.storage);
  const to = await openDatabase(APP);
  const current = await from.get('data', 'current');
  if (!current) throw new Error('Nothing saved');
  await to.put('data', current, 'current');
  for (const key of await from.getAllKeys('settings')) await to.put('settings', await from.get('settings', key), key);
  return twin.open();
}
const syncFiles = () => google.in(APP, 'sync');
const reads = () => google.asked.filter((asked) => /^GET .*files\/\w/.test(asked)).length;
/** Only the number of each file, and so the least that can be asked. */
const SMALL = 'GET /drive/v3/files versions';
const uploads = () => google.asked.filter((asked) => asked.includes('/upload/')).length;

describe('turning it on', () => {
  it('sends what is here when Drive is empty, and a new device takes it in without being asked', async () => {
    const [a, b] = await devices() as [Device, Device];
    expect(b.things).toEqual(a.things);
    expect(b.status).toMatchObject({ stage: 'synced', isWaiting: false });
    expect(syncFiles().map(({ appProperties }) => appProperties['part']).sort()).toEqual(['changes', 'changes', 'whole', 'whole']);
    expect(syncFiles().some(({ text }) => text.includes('"Hat"'))).toBe(false);
  });

  it('says that it is being turned on until it is on, or has something to ask', async () => {
    const a = await device({ hat: { name: 'Hat', price: 10 } });
    const turningOn = a.start();
    expect(a.status).toMatchObject({ stage: 'ready', isStarting: true });
    await turningOn;
    expect(a.status).toMatchObject({ stage: 'synced', isStarting: false });
    const b = await device({}, 'words from another device');
    await b.start();
    expect(b.status).toMatchObject({ stage: 'ready', isStarting: false });
  });

  it('goes on between devices when one has stopped locking, and asks a new one for nothing once all have', async () => {
    const [a, b] = await devices() as [Device, Device];
    a.encrypt = false;
    await a.open();
    await a.put('scarf', { name: 'Scarf', price: 5 });
    await settleDown([a, b]);
    await b.put('glove', { name: 'Glove', price: 7 });
    await settleDown([a, b]);
    for (const one of [a, b]) {
      expect(Object.keys(one.things).sort()).toEqual(['glove', 'hat', 'scarf']);
      expect(one.status).toMatchObject({ stage: 'synced', isWaiting: false });
    }
    b.encrypt = false;
    await b.open();
    await settleDown([b, a]);
    const fresh = new Device();
    fresh.encrypt = false;
    const c = await device({}, null, fresh);
    expect(await c.start()).toEqual({ isDone: true });
    expect(c.things).toEqual(a.things);
  });

  it('asks for the passphrase of the other device, and refuses a wrong one', async () => {
    await (await device({ hat: { name: 'Hat', price: 10 } })).start();
    const b = await device({}, 'words from another device');
    expect(await b.start()).toMatchObject({ needs: 'passphrase', locked: [{ sharedAt: Math.max(...syncFiles().map(({ modifiedTime }) => Date.parse(modifiedTime))) }] });
    expect(await b.start({ passphrase: 'wrong words' })).toMatchObject({ problem: expect.stringContaining('passphrase') });
    expect(b.things).toEqual({});
  });

  it('takes the passphrase of the others on a device that has none, and makes up none if there are no others', async () => {
    const b = await device({}, null);
    expect(await b.start()).toEqual({ needs: 'new-passphrase' });
    expect(b.status).toMatchObject({ stage: 'ready' });
    expect(syncFiles()).toEqual([]);
    await (await device({ hat: { name: 'Hat', price: 10 } })).start();
    expect(await b.start()).toMatchObject({ needs: 'passphrase' });
    expect(await b.start({ passphrase: 'wrong words' })).toMatchObject({ problem: expect.stringContaining('passphrase') });
    expect(b.core.backups.hasPassphrase.get()).toBe(false);
    expect(await b.start({ passphrase: PASSPHRASE })).toEqual({ isDone: true });
    expect(b.things).toMatchObject({ hat: { name: 'Hat' } });
  });

  it.each([['drive', ['hat']], ['together', ['cup', 'hat']]] as const)('asks when both have different data, and makes a backup before “%s”', async (choice, kept) => {
    await (await device({ hat: { name: 'Hat', price: 10 } })).start();
    const b = await device({ cup: { name: 'Cup', price: 3 } });
    expect(await b.start({ passphrase: PASSPHRASE })).toEqual({ needs: 'choice', counts: { things: 1 } });
    expect(Object.keys(b.things)).toEqual(['cup']);
    const before = google.in(APP, 'backup').length;
    expect(await b.start({ choice })).toEqual({ isDone: true });
    expect(Object.keys(b.things).sort()).toEqual(kept);
    expect(google.in(APP, 'backup')).toHaveLength(before + 1);
  });

  it('takes nothing away that is typed while it is being turned on', async () => {
    await (await device({ hat: { name: 'Hat', price: 10 } })).start();
    const b = await device({ cup: { name: 'Cup', price: 3 } });
    await b.start({ passphrase: PASSPHRASE });
    vi.stubGlobal('fetch', async (...asked: Parameters<typeof google.fetch>) => {
      const answer = await google.fetch(...asked);
      if (String(asked[0]).includes('/upload/')) {
        vi.stubGlobal('fetch', google.fetch);
        await b.put('pen', { name: 'Pen', price: 4 });
      }
      return answer;
    });
    expect(await b.start({ choice: 'drive' })).toMatchObject({ problem: expect.stringContaining('Try again') });
    expect(Object.keys(b.things).sort()).toEqual(['cup', 'pen']);
  });

  it('does nothing until it is turned on, and goes on noting changes once it is off', async () => {
    const a = await device({ hat: { name: 'Hat', price: 10 } });
    await a.core.drive.look();
    expect([a.status?.stage, syncFiles().length, a.core.real.get().sync ?? null]).toEqual(['ready', 0, null]);
    const [b, c] = await devices() as [Device, Device];
    await b.sync.stop();
    await b.put('hat', { price: 12 });
    await b.open();
    ahead += MINUTE;
    await b.core.drive.look();
    expect(b.status?.stage).toBe('off');
    await c.look();
    expect(c.things['hat']).toMatchObject({ price: 10 });
    expect(await b.start()).toEqual({ isDone: true });
    await c.look();
    expect(c.things['hat']).toMatchObject({ price: 12 });
  });

  it('stops for another Google account, and starts afresh there only when told to', async () => {
    const [a] = await devices() as [Device];
    await a.core.drive.disconnect();
    google.email = 'someone-else';
    await a.signIn();
    await a.put('hat', { price: 77 });
    const before = uploads();
    ahead += MINUTE;
    await a.core.drive.look();
    await a.sync.now();
    expect(a.status?.stage).toBe('account');
    expect(syncFiles()).toHaveLength(4);
    expect(uploads() - before).toBeLessThanOrEqual(1);
    expect(await a.start()).toEqual({ needs: 'account', was: 'made-up' });
  });

  it('carries on by itself after disconnecting and coming back to the same account', async () => {
    const [a, b] = await devices() as [Device, Device];
    await a.core.drive.disconnect();
    await a.put('hat', { price: 15 });
    await b.put('cup', { name: 'Cup', price: 2 });
    await b.look();
    await a.signIn();
    await settleDown([a, b]);
    expect(a.things).toEqual({ hat: { name: 'Hat', price: 15 }, cup: { name: 'Cup', price: 2 } });
    expect(b.things).toEqual(a.things);
  });
});

describe('everyday', () => {
  it('asks one small question when nothing is new, and fetches only the small file when something is', async () => {
    const [a, b] = await devices() as [Device, Device];
    await settleDown([a, b]);
    await b.look();
    google.asked.length = 0;
    await b.look();
    expect(google.asked).toEqual([SMALL]);
    // Now and then it asks for everything, because some things come due by time alone.
    ahead += 6 * MINUTE;
    await b.look();
    expect(google.asked).toEqual([SMALL, 'GET /drive/v3/files']);
    await b.look();
    expect(google.asked.at(-1)).toBe(SMALL);
    await a.put('hat', { name: 'Red hat' });
    await a.look();
    expect(uploads()).toBe(1);
    google.asked.length = 0;
    await b.look();
    // It asks whose file it is, and then for the file.
    expect(reads()).toBe(2);
    expect(b.things['hat']).toEqual({ name: 'Red hat', price: 10 });
  });

  it('misses nothing when it was away for many changes and several whole copies', async () => {
    const [a, b] = await devices() as [Device, Device];
    for (let i = 0; i < 40; i += 1) {
      await a.put(`n${i}`, { name: `Thing ${i} ${Array.from({ length: 30 }, Math.random).join('')}`, price: i });
      await a.look();
    }
    expect(new Set(a.saved.arrived.filter(({ isWhole }) => isWhole)).size).toBeGreaterThan(1);
    await b.look();
    expect(b.things).toEqual(a.things);
  });

  it('keeps both of two different amounts, and one answer settles it on every device', async () => {
    const [a, b, c] = await devices(3) as [Device, Device, Device];
    await a.put('hat', { price: 20 });
    await b.put('hat', { price: 30 });
    await settleDown([a, b, c]);
    expect([a, b, c].map(({ questions }) => questions.length)).toEqual([1, 1, 1]);
    const [question] = c.questions;
    if (!question) throw new Error('No question');
    expect(await c.core.real.settle(question, { price: 20 })).toBeNull();
    expect(await c.core.real.settle(question, { price: 30 })).toContain('changed on another device');
    await settleDown([a, b, c]);
    for (const one of [a, b, c]) expect([one.questions.length, one.things['hat']?.['price']]).toEqual([0, 20]);
  });

  it('looks more often while a question is open, so that it closes soon after the answer, but not for ever', async () => {
    const [a, b] = await devices() as [Device, Device];
    await a.put('hat', { price: 20 });
    await b.put('hat', { price: 30 });
    await settleDown([a, b]);
    const [question] = a.questions;
    if (!question) throw new Error('No question');
    const looks = async (after: number) => {
      const before = google.asked.length;
      ahead += after;
      await b.core.drive.look();
      return google.asked.length > before;
    };
    expect(await looks(2_000)).toBe(false);
    await a.core.real.settle(question, { price: 20 });
    await a.look();
    expect(await looks(4_000)).toBe(true);
    expect(b.questions).toEqual([]);
    expect(await looks(6_000)).toBe(false);

    await a.put('hat', { price: 21 });
    await b.put('hat', { price: 31 });
    await settleDown([a, b]);
    expect(await looks(6_000)).toBe(true);
    await looks(3 * MINUTE);
    expect(await looks(6_000)).toBe(false);
  });

  it('passes on a deletion, and a restore counts as new changes', async () => {
    const [a, b] = await devices() as [Device, Device];
    const { data } = a.core.real.get();
    await a.remove('hat');
    await settleDown([a, b]);
    expect(b.things).toEqual({});
    await a.core.real.replaceAll(data, null);
    await settleDown([a, b]);
    expect(b.things).toEqual({ hat: { name: 'Hat', price: 10 } });
  });

  it('ends undo when another device’s work comes in, and not before', async () => {
    const [a, b] = await devices() as [Device, Device];
    await a.put('hat', { name: 'Red hat' });
    await a.look();
    expect(a.core.real.steps.get().past).toHaveLength(1);
    await b.put('cup', { name: 'Cup', price: 1 });
    await b.look();
    await a.look();
    expect(a.core.real.steps.get().past).toHaveLength(0);
  });
});

describe('when it is cut off', () => {
  it('sees that a file arrived though the answer was lost, and doesn’t send it again', async () => {
    const [a, b] = await devices() as [Device, Device];
    await settleDown([a, b]);
    await a.put('hat', { price: 11 });
    google.loseAnswers = 1;
    expect(await a.sync.now()).toContain('can’t be reached');
    expect(a.status).toMatchObject({ stage: 'offline', isWaiting: true });
    await a.open();
    google.asked.length = 0;
    await a.look();
    expect(uploads()).toBe(0);
    expect(a.status).toMatchObject({ stage: 'synced', isWaiting: false });
    expect(a.saved.state.me).toBe(Object.keys(a.saved.state.devices)[0]);
    await b.look();
    expect(b.things['hat']).toMatchObject({ price: 11 });
  });

  it.each([0, 1, 2, 3, 4, 5, 6])('ends the same if the connection drops after %i requests of turning it on', async (reached) => {
    const a = await device({ hat: { name: 'Hat', price: 10 } });
    let count = 0;
    vi.stubGlobal('fetch', (...asked: Parameters<typeof google.fetch>) => {
      count += 1;
      if (count > reached + 1) throw new TypeError('Failed to fetch');
      return google.fetch(...asked);
    });
    await a.start();
    vi.stubGlobal('fetch', google.fetch);
    await a.open();
    expect(await a.start()).toEqual({ isDone: true });
    const b = await device();
    expect(await b.start({ passphrase: PASSPHRASE })).toEqual({ isDone: true });
    expect(b.things).toEqual({ hat: { name: 'Hat', price: 10 } });
  });

  it('sends the small file after a whole copy that it was cut off from, and until then the others make do', async () => {
    const [a, b] = await devices() as [Device, Device];
    await settleDown([a, b]);
    await a.put('hat', { price: 16 });
    // Whatever changed since goes in a new whole copy after an update.
    a.version = '1.0.1';
    await a.open();
    let sent = 0;
    vi.stubGlobal('fetch', (address: string, options: RequestInit) => {
      if (address.includes('/upload/') && (sent += 1) > 1) throw new TypeError('Failed to fetch');
      return google.fetch(address, options);
    });
    await a.sync.now();
    vi.stubGlobal('fetch', google.fetch);
    const goesWith = () => syncFiles().filter(({ appProperties }) => appProperties['device'] === a.saved.state.me).map(({ appProperties }) => appProperties['goesWith']);
    expect(new Set(goesWith()).size).toBe(2);
    await b.look();
    expect(b.things['hat']).toMatchObject({ price: 10 });
    ahead += 2 * MINUTE;
    await b.look();
    expect(b.things['hat']).toMatchObject({ price: 16 });
    await a.look();
    expect(new Set(goesWith()).size).toBe(1);
  });

  it('keeps a change made at any moment while it sends', async () => {
    for (let moment = 1; moment < 14; moment += 1) {
      google = createPretendGoogle();
      sessionStorage.clear();
      vi.stubGlobal('fetch', google.fetch);
      const [a, b] = await devices() as [Device, Device];
      await settleDown([a, b]);
      // Enough for a new whole copy.
      await a.put('big', { name: Array.from({ length: 2500 }, Math.random).join(''), price: 1 });
      let [count, change]: [number, Promise<unknown>] = [0, Promise.resolve()];
      vi.stubGlobal('fetch', async (...asked: Parameters<typeof google.fetch>) => {
        count += 1;
        const answer = await google.fetch(...asked);
        // The other device reads what is there just then, and never sees it again.
        if (count === moment) {
          vi.stubGlobal('fetch', google.fetch);
          await b.sync.now();
          await (change = a.put('late', { name: 'Late', price: moment }));
        }
        return answer;
      });
      await a.look();
      await change;
      vi.stubGlobal('fetch', google.fetch);
      await settleDown([a, b], 2);
      // Not because it was put right afterwards.
      expect([moment, b.things, b.status?.repairedAt]).toEqual([moment, a.things, null]);
      if (count >= moment) expect(b.things['late']).toEqual({ name: 'Late', price: moment });
    }
  });

  it('sends its own files again if they were deleted, or arrived damaged', async () => {
    const [a, b] = await devices() as [Device, Device];
    for (const file of syncFiles()) if (file.appProperties['device'] === a.saved.state.me) file.trashed = true;
    await a.put('hat', { price: 12 });
    await a.look();
    await b.look();
    expect(b.things['hat']).toMatchObject({ price: 12 });
    await a.put('hat', { price: 13 });
    google.garble = (text) => text.replace('"data":"', '"data":"AAAA');
    await a.sync.now();
    google.garble = (text) => text;
    await b.look();
    expect(b.things['hat']).toMatchObject({ price: 12 });
    await a.look();
    ahead += 11 * MINUTE;
    await b.look();
    expect(b.things['hat']).toMatchObject({ price: 13 });
  });
});

describe('when something is wrong', () => {
  it('names the device whose file can’t be read, and goes on with the others', async () => {
    const [a, b, c] = await devices(3) as [Device, Device, Device];
    await settleDown([a, b, c]);
    for (const file of syncFiles()) if (file.appProperties['device'] === a.saved.state.me) Object.assign(file, { text: 'rubbish' });
    await b.put('hat', { price: 12 });
    await b.look();
    await c.look();
    expect(c.things['hat']).toMatchObject({ price: 12 });
    expect(c.status).toMatchObject({ stage: 'problem', problem: expect.stringContaining('can’t be read') });
    google.asked.length = 0;
    ahead += 31_000;
    await c.core.drive.look();
    // A backup that was due asks for a name too.
    expect(google.asked.filter((asked) => /^GET .*files\/(?!generateIds)/.test(asked))).toEqual([]);
    await a.look();
    await settleDown([a, b, c]);
    expect([c.status?.stage, a.things]).toEqual(['synced', c.things]);
  });

  it('asks for a new passphrase, and then goes on', async () => {
    const [a, b] = await devices() as [Device, Device];
    ahead += MINUTE;
    await new Promise((resolve) => setTimeout(resolve, 5));
    await a.core.backups.setPassphrase('quite new words here');
    await a.put('hat', { price: 14 });
    await a.look();
    await b.put('cup', { name: 'Cup', price: 1 });
    await b.look();
    expect(b.status?.stage).toBe('passphrase');
    expect(b.things['hat']).toMatchObject({ price: 10 });
    expect(await b.sync.unlock('not these')).toContain('passphrase');
    expect(await b.sync.unlock('quite new words here')).toBeNull();
    await settleDown([a, b]);
    expect(b.things).toEqual({ hat: { name: 'Hat', price: 14 }, cup: { name: 'Cup', price: 1 } });
    expect(a.things).toEqual(b.things);
  });

  it('gives a device whose data went back in time a new name, and loses neither side', async () => {
    const [a, b] = await devices() as [Device, Device];
    const database = async () => { vi.stubGlobal('indexedDB', a.storage); return openDatabase(APP); };
    const old = await (await database()).get('data', 'current');
    await a.put('cup', { name: 'Cup', price: 1 });
    await a.look();
    if (!old) throw new Error('Nothing saved');
    await (await database()).put('data', old, 'current');
    await a.open();
    expect(a.things['cup']).toBeUndefined();
    const { me } = a.saved.state;
    await a.put('pen', { name: 'Pen', price: 2 });
    await settleDown([a, b]);
    expect(a.saved.state.me).not.toBe(me);
    for (const one of [a, b]) expect([Object.keys(one.things).sort(), one.questions]).toEqual([['cup', 'hat', 'pen'], []]);
  });

  it('keeps the work of both when one device’s data was copied to a second', async () => {
    const [a, b] = await devices() as [Device, Device];
    const twin = await copyOf(a);
    await a.put('hat', { price: 20 });
    await a.look();
    await twin.put('hat', { name: 'Twin hat' });
    await twin.put('cup', { name: 'Cup', price: 1 });
    await twin.look();
    await a.put('pen', { name: 'Pen', price: 2 });
    await settleDown([a, twin, b], 4);
    expect(new Set([a, twin, b].map((one) => one.saved.state.me)).size).toBe(3);
    for (const one of [a, twin, b]) expect(one.things).toEqual({ hat: { name: 'Twin hat', price: 20 }, cup: { name: 'Cup', price: 1 }, pen: { name: 'Pen', price: 2 } });
  });

  it('keeps a change that a copied device wrote over before anyone had read it', async () => {
    const [a, b] = await devices() as [Device, Device];
    const twin = await copyOf(a);
    await twin.put('cup', { name: 'Cup', price: 1 });
    // Both look before either sends.
    let [arrive, go]: [() => void, () => void] = [() => undefined, () => undefined];
    const arrived = new Promise<void>((resolve) => { arrive = resolve; });
    const wait = new Promise<void>((resolve) => { go = resolve; });
    vi.stubGlobal('fetch', async (address: string, options: RequestInit) => {
      if (address.includes('/upload/')) {
        arrive();
        await wait;
      }
      return google.fetch(address, options);
    });
    const sending = twin.sync.now();
    await arrived;
    vi.stubGlobal('fetch', google.fetch);
    await a.put('hat', { price: 44 });
    await a.look();
    go();
    expect(await sending).toBeNull();
    expect(syncFiles()).toHaveLength(4);
    await settleDown([a, twin, b], 4);
    for (const one of [a, twin, b]) expect([one.things, one.status?.repairedAt]).toEqual([{ hat: { name: 'Hat', price: 44 }, cup: { name: 'Cup', price: 1 } }, null]);
  });

  it('puts devices right that should match and don’t, after a backup, and stops if it happens again', async () => {
    const [a, b] = await devices() as [Device, Device];
    await b.put('cup', { name: 'Cup', price: 1 });
    await settleDown([a, b]);
    const backups = google.in(APP, 'backup').length;
    const lose = () => a.core.real.sync((state) => {
      const kept = state.sync as SyncSaved;
      const { cup: _cup, ...things } = kept.state.records['things'] ?? {};
      return { ...kept, state: { ...kept.state, records: { things } }, read: {} };
    });
    await lose();
    expect(a.things['cup']).toBeUndefined();
    await a.look();
    expect(a.things['cup']).toEqual({ name: 'Cup', price: 1 });
    expect(google.in(APP, 'backup').length).toBeGreaterThan(backups);
    expect(a.status?.repairedAt).not.toBeNull();
    // A device says what it has taken in once it has been quiet for a while.
    ahead += 11 * MINUTE;
    await settleDown([a, b]);
    expect([a.status?.stage, b.status?.stage, b.things]).toEqual(['synced', 'synced', a.things]);
    await lose();
    await a.look();
    expect(a.status).toMatchObject({ stage: 'problem', problem: expect.stringContaining('didn’t last') });
    const before = uploads();
    await a.put('pen', { name: 'Pen', price: 1 });
    await a.look();
    expect(uploads()).toBe(before);
    expect(await a.sync.startAgain()).toBeNull();
    await settleDown([a, b]);
    expect([a.status?.stage, a.things]).toEqual(['synced', b.things]);
    ahead += DAY;
  });

  it('asks to be turned on again if its details can’t be read, and keeps the data', async () => {
    const [a, b] = await devices() as [Device, Device];
    vi.stubGlobal('indexedDB', a.storage);
    const database = await openDatabase(APP);
    const current = await database.get('data', 'current');
    if (!current) throw new Error('Nothing saved');
    await database.put('data', { ...current, sync: { nonsense: true } as never }, 'current');
    await a.open();
    expect([a.status?.stage, a.things]).toEqual(['lost', b.things]);
    expect(await a.start()).toEqual({ isDone: true });
    expect(a.things).toEqual(b.things);
  });

  it('waits for an update when another device has a newer format, and then has everything', async () => {
    const [a, b] = await devices() as [Device, Device];
    a.version = '2.0.0';
    a.kinds = kinds([{ what: 'Give each a colour', change: (thing) => ({ ...thing, colour: 'blue' }), joinedBy: { joining: { name: 'later', price: 'ask' } } }]);
    await b.put('cup', { name: 'Cup', price: 1 });
    await a.open();
    await a.put('hat', { price: 21 });
    await a.look();
    await b.look();
    expect(b.status).toMatchObject({ stage: 'update' });
    expect(b.things['hat']).toEqual({ name: 'Hat', price: 10 });
    await a.look();
    expect(a.things['cup']).toEqual({ name: 'Cup', price: 1, colour: 'blue' });
    [b.version, b.kinds] = [a.version, a.kinds];
    await b.open();
    await settleDown([a, b]);
    expect([b.status?.stage, b.things]).toEqual(['synced', a.things]);
    expect(b.things['hat']).toEqual({ name: 'Hat', price: 21, colour: 'blue' });
  });
});

describe('faults that a review found', () => {
  it('tells a new passphrase from an old one, although the old one came from a device whose clock is ahead', async () => {
    const real = Date.now;
    const a = await device({ hat: { name: 'Hat', price: 10 } }, null);
    Date.now = () => real() + 60 * MINUTE;
    await a.core.backups.setPassphrase(PASSPHRASE);
    Date.now = real;
    await a.start();
    const b = await device({});
    await b.start({ passphrase: PASSPHRASE });
    await b.core.backups.setPassphrase('quite new words here');
    await b.put('hat', { price: 99 });
    await b.look();
    await a.look();
    expect(a.status?.stage).toBe('passphrase');
    expect(await a.sync.unlock('quite new words here')).toBeNull();
    expect(a.things).toEqual(b.things);
  });

  it('never says synced while another device’s changes are under an older passphrase', async () => {
    const [a, b] = await devices() as [Device, Device];
    await settleDown([a, b]);
    await b.put('hat', { price: 12 });
    await b.look();
    await a.core.backups.setPassphrase('quite new words here');
    await a.look();
    expect(a.status).toMatchObject({ stage: 'problem', problem: expect.stringContaining('older passphrase') });
    await b.sync.unlock('quite new words here');
    await settleDown([a, b]);
    expect([a.status?.stage, a.things]).toEqual(['synced', b.things]);
  });

  it('has to be turned on again after damaged data was put back, and says so', async () => {
    const [a] = await devices() as [Device];
    const { data } = a.core.real.get();
    vi.stubGlobal('indexedDB', a.storage);
    const database = await openDatabase(APP);
    const current = await database.get('data', 'current');
    if (!current) throw new Error('Nothing saved');
    await database.put('data', { ...current, records: 'rubbish' as never }, 'current');
    await a.open();
    await a.core.real.replaceAll(data, null);
    expect(a.status?.stage).toBe('lost');
    await a.open();
    expect(a.status?.stage).toBe('lost');
  });

  it('makes a new backup before it replaces anything if the last one was binned, or has another passphrase', async () => {
    await (await device({ hat: { name: 'Hat', price: 10 } })).start();
    const b = await device({ cup: { name: 'Cup', price: 3 } }, 'words from another device');
    await b.core.drive.backUpNow();
    await b.start({ passphrase: PASSPHRASE });
    const [old] = google.in(APP, 'backup');
    await b.start({ choice: 'drive' });
    expect(google.in(APP, 'backup').filter(({ id }) => id !== old?.id)).toHaveLength(1);
    const c = await device({ cup: { name: 'Cup', price: 3 } });
    await c.start({ passphrase: PASSPHRASE });
    await c.core.drive.backUpNow();
    for (const file of google.in(APP, 'backup')) file.trashed = true;
    await c.start({ choice: 'drive' });
    expect(google.in(APP, 'backup')).toHaveLength(1);
  });

  it('keeps its name through many small changes', async () => {
    const [a, b] = await devices() as [Device, Device];
    for (let i = 0; i < 40; i += 1) {
      await a.put('hat', { price: i });
      await a.look();
    }
    await b.look();
    expect([syncFiles().length, Object.keys(b.saved.state.devices).length, b.things]).toEqual([4, 2, a.things]);
  });

  describe('what every copy of the app starts with', () => {
    const named = (names: string[]) => () => Object.fromEntries(names.map((name) => [name, { name, price: 0 }]));
    const thing = kinds()['things'] as RecordKinds[string];
    const startingWith = (kind: RecordKinds, things: Record<string, SavedRecord> = {}) => device(things, PASSPHRASE, Object.assign(new Device(), { kinds: kind }));

    it('takes what Drive has without asking if nobody has touched it', async () => {
      const started = { things: { ...thing, first: named(['food', 'travel']) } };
      const a = await startingWith(started, { hat: { name: 'Hat', price: 1 } });
      await a.remove('food');
      await a.start();
      const b = await startingWith(started);
      expect(await b.start({ passphrase: PASSPHRASE })).toEqual({ isDone: true });
      expect(b.things).toEqual(a.things);
    });

    it('notes one that was deleted from a kind that the others don’t have yet', async () => {
      const a = await startingWith({ things: thing }, { hat: { name: 'Hat', price: 1 } });
      await a.start();
      const both = { things: thing, places: { ...thing, first: named(['home', 'work']) } };
      const b = await startingWith(both);
      await b.core.real.edit((records) => ({ ...records, places: { work: records['places']?.['work'] ?? {} } }));
      await b.start({ passphrase: PASSPHRASE });
      await b.start({ choice: 'together' });
      [a.kinds, a.version] = [both, '2.0.0'];
      await a.open();
      ahead += 11 * MINUTE;
      await settleDown([a, b]);
      for (const one of [a, b]) expect([Object.keys(one.core.real.get().data.records['places'] ?? {}), one.status?.repairedAt]).toEqual([['work'], null]);
    });
  });

  it('leaves the files under its old name if another device has just sent there', async () => {
    const [a, b] = await devices() as [Device, Device];
    const twin = await copyOf(a);
    await a.put('pen', { name: 'Pen', price: 1 });
    await a.look();
    // Just after the twin has read a's files, as it sends its own.
    const { put } = google;
    let isSent = false;
    google.put = (file) => {
      const made = put(file);
      const theirs = syncFiles().find(({ appProperties }) => appProperties['device'] === a.saved.state.me && appProperties['part'] === 'changes');
      if (!isSent && theirs) Object.assign(theirs, { text: `${theirs.text} ` });
      isSent = true;
      return made;
    };
    const { me } = a.saved.state;
    await twin.look();
    google.put = put;
    expect(isSent).toBe(true);
    expect(syncFiles().filter(({ appProperties }) => appProperties['device'] === me)).toHaveLength(2);
    expect(twin.saved.former).toEqual([me]);
    await settleDown([b]);
  });

  it('knows that one of the things every copy starts with was deleted', async () => {
    const first = () => ({ food: { name: 'Food', price: 0 } });
    const withFirst = async (things: Record<string, SavedRecord>) => {
      const made = new Device();
      made.kinds = { things: { ...kinds()['things'] as RecordKinds[string], first } };
      return device(things, PASSPHRASE, made);
    };
    const a = await withFirst({ hat: { name: 'Hat', price: 1 } });
    await a.remove('food');
    expect(await a.start()).toEqual({ isDone: true });
    const b = await withFirst({});
    await b.start({ passphrase: PASSPHRASE });
    expect(await b.start({ choice: 'drive' })).toEqual({ isDone: true });
    ahead += 11 * MINUTE;
    await settleDown([a, b]);
    for (const one of [a, b]) expect([Object.keys(one.things), one.status?.repairedAt]).toEqual([['hat'], null]);
  });

  it('doesn’t ask over and over while something stops it', async () => {
    const [a, b] = await devices() as [Device, Device];
    await a.core.backups.setPassphrase('quite new words here');
    await a.look();
    await b.put('hat', { price: 12 });
    ahead += 2000;
    await b.look();
    google.asked.length = 0;
    for (let i = 0; i < 10; i += 1) {
      ahead += 500;
      await b.core.drive.look();
    }
    expect(google.asked.filter((asked) => asked === 'GET /drive/v3/files').length).toBeLessThanOrEqual(1);
    ahead += MINUTE;
    google.asked.length = 0;
    await b.sync.now();
    expect(google.asked).toEqual(['GET /drive/v3/files']);
  });

  it('bins its own damaged files from under an old name, and lets the user forget a device that is gone', async () => {
    const [a, b] = await devices() as [Device, Device];
    const { me } = a.saved.state;
    await a.core.real.sync((state) => ({ ...(state.sync as SyncSaved), tried: [], arrived: [], whole: null, changes: null }));
    for (const file of syncFiles()) if (file.appProperties['device'] === me && file.appProperties['part'] === 'changes') Object.assign(file, { text: 'rubbish' });
    await a.look();
    expect(a.saved.state.me).not.toBe(me);
    expect([syncFiles().filter(({ appProperties }) => appProperties['device'] === me).length, a.saved.former, a.status?.stage]).toEqual([0, [], 'synced']);
    await b.look();
    for (const file of syncFiles()) if (file.appProperties['device'] === a.saved.state.me) Object.assign(file, { text: 'rubbish' });
    await b.look();
    expect(b.status).toMatchObject({ stage: 'problem', deviceId: a.saved.state.me });
    expect(await b.sync.forget(a.saved.state.me)).toBeNull();
    expect(b.status?.stage).toBe('synced');
  });

  /** Arrives as rubbish, if it is the small file. */
  function spoilChanges(): () => void {
    const { change } = google;
    google.change = (file, what, bytes) => change(file, what, file?.appProperties['part'] === 'changes' ? Buffer.from('rubbish') : bytes);
    return () => { google.change = change; };
  }

  it('sends the small file although the app was closed just after the whole copy', async () => {
    const [a, b] = await devices() as [Device, Device];
    await settleDown([a, b]);
    await a.core.backups.setPassphrase('quite new words here');
    const { goesWith } = a.saved.changes ?? {};
    await a.look();
    const { changes } = a.saved;
    if (!changes || !goesWith) throw new Error('Not sent');
    // As it was between the two.
    await a.core.real.sync((state) => ({ ...(state.sync as SyncSaved), changes: { ...changes, goesWith } }));
    const before = uploads();
    await a.look();
    expect([uploads() > before, a.saved.changes?.goesWith]).toEqual([true, a.saved.sent?.whole]);
  });

  it('doesn’t write over its own newer whole copy when its data goes back in time and the small file is damaged', async () => {
    const [a, b] = await devices() as [Device, Device];
    const old = a.saved;
    const { data } = a.core.real.get();
    await a.put('cup', { name: 'Cup', price: 7 });
    await a.core.real.sync((state) => ({ ...(state.sync as SyncSaved), lock: '' }));
    await a.look();
    for (const file of syncFiles()) if (file.appProperties['device'] === old.state.me && file.appProperties['part'] === 'changes') Object.assign(file, { text: 'rubbish' });
    await a.core.real.replaceAll(data, null);
    await a.core.real.sync(() => old);
    await settleDown([a, b]);
    for (const one of [a, b]) expect([Object.keys(one.things).sort(), one.status?.stage]).toEqual([['cup', 'hat'], 'synced']);
  });

  it('reads what it can of a device that its data was copied from, before it bins those files, and only once', async () => {
    const [a, b] = await devices() as [Device, Device];
    const twin = await copyOf(a);
    await a.put('pen', { name: 'Pen', price: 1 });
    await a.look();
    await a.put('cup', { name: 'Cup', price: 7 });
    await a.core.real.sync((state) => ({ ...(state.sync as SyncSaved), lock: '' }));
    const stop = spoilChanges();
    await a.sync.now();
    stop();
    await twin.look();
    await b.look();
    expect(Object.keys(b.things).sort()).toEqual(['cup', 'hat', 'pen']);
    await settleDown([a, twin, b]);
    expect([twin.saved.former, a.status?.stage, syncFiles().length]).toEqual([[], 'synced', 6]);
  });

  it('leaves nothing behind under an old name that a later passphrase would lock for good', async () => {
    const [a, b] = await devices() as [Device, Device];
    await a.core.real.sync((state) => ({ ...(state.sync as SyncSaved), tried: [], arrived: [], whole: null, changes: null }));
    await settleDown([a, b]);
    await a.core.backups.setPassphrase('quite new words here');
    await a.look();
    await b.look();
    expect(await b.sync.unlock('quite new words here')).toBeNull();
    for (const one of [a, b]) {
      one.version = '1.0.1';
      await one.open();
    }
    await settleDown([a, b]);
    expect([a.status?.stage, b.status?.stage, syncFiles().length]).toEqual(['synced', 'synced', 4]);
  });

  it('keeps a small file under its old name while it has something that nobody else has read', async () => {
    const [a, b] = await devices() as [Device, Device];
    await settleDown([a, b]);
    const old = a.saved;
    const { data } = a.core.real.get();
    await a.put('cup', { name: 'Cup', price: 7 });
    await a.look();
    for (const file of syncFiles()) if (file.appProperties['device'] === old.state.me && file.appProperties['part'] === 'whole') Object.assign(file, { text: 'rubbish' });
    await a.core.real.replaceAll(data, null);
    await a.core.real.sync(() => old);
    await a.look();
    expect(a.status?.stage).toBe('problem');
    await b.look();
    ahead += 11 * MINUTE;
    await settleDown([b, a]);
    for (const one of [a, b]) expect([Object.keys(one.things).sort(), one.status?.stage]).toEqual([['cup', 'hat'], 'synced']);
  });

  it('sends its own changes as soon as ever while another device’s file is damaged', async () => {
    const [a, b] = await devices() as [Device, Device];
    for (const file of syncFiles()) if (file.appProperties['device'] === b.saved.state.me) Object.assign(file, { text: 'rubbish' });
    await a.sync.setEvery(60 * MINUTE);
    await a.look();
    expect(a.status?.stage).toBe('problem');
    await a.put('hat', { price: 88 });
    ahead += 2000;
    await a.core.drive.look();
    expect(a.status?.isWaiting).toBe(false);
  });

  it('tries again soon when this device couldn’t save, and blames no other device', async () => {
    const [a, b] = await devices() as [Device, Device];
    await b.put('cup', { name: 'Cup', price: 1 });
    await b.look();
    const { put } = IDBObjectStore.prototype;
    let isOnce = true;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...all: Parameters<typeof put>) {
      if (isOnce && this.name === 'data') {
        isOnce = false;
        throw new DOMException('full', 'QuotaExceededError');
      }
      return put.apply(this, all);
    });
    await a.sync.now();
    vi.restoreAllMocks();
    expect(a.status).toMatchObject({ stage: 'problem', device: null });
    await a.sync.now();
    expect([a.status?.stage, a.things]).toEqual(['synced', b.things]);
  });

  it('doesn’t call a right passphrase wrong because a third device still has the old one', async () => {
    const [a, b, c] = await devices(3) as [Device, Device, Device];
    await settleDown([a, b, c]);
    await a.core.backups.setPassphrase('quite new words here');
    await a.look();
    await b.look();
    for (const file of syncFiles()) if (file.appProperties['device'] === a.saved.state.me) file.trashed = true;
    await c.put('pen', { name: 'Pen', price: 1 });
    await c.look();
    for (const file of google.files.values()) if (file.appProperties['device'] === a.saved.state.me) file.trashed = false;
    expect(await b.sync.unlock('quite new words here')).toBeNull();
    expect(b.status).toMatchObject({ stage: 'problem', problem: expect.stringContaining('older passphrase') });
  });

  it('keeps what a newer version of the app starts with, when a device that never had it is joined', async () => {
    const withFirst = async (things: Record<string, SavedRecord>, names: string[]) => {
      const made = new Device();
      made.kinds = { things: { ...kinds()['things'] as RecordKinds[string], first: () => Object.fromEntries(names.map((name) => [name, { name, price: 0 }])) } };
      return device(things, PASSPHRASE, made);
    };
    const a = await withFirst({ hat: { name: 'Hat', price: 1 } }, ['food']);
    const b = await withFirst({ trip: { name: 'Trip', price: 9 } }, ['food', 'travel']);
    a.kinds = b.kinds;
    await a.open();
    await a.start();
    await b.start({ passphrase: PASSPHRASE });
    expect(await b.start({ choice: 'together' })).toEqual({ isDone: true });
    ahead += 11 * MINUTE;
    await settleDown([a, b]);
    for (const one of [a, b]) expect([Object.keys(one.things).sort(), one.status?.repairedAt]).toEqual([['food', 'hat', 'travel', 'trip'], null]);
  });

  it('goes on with the others when Google refuses one file', async () => {
    const [a, b, c] = await devices(3) as [Device, Device, Device];
    await a.put('hat', { price: 50 });
    await a.look();
    await b.put('cup', { name: 'Cup', price: 1 });
    await b.look();
    const refused = new Set(syncFiles().filter(({ appProperties }) => appProperties['device'] === a.saved.state.me).map(({ id }) => id));
    vi.stubGlobal('fetch', (address: string, options: RequestInit) => ([...refused].some((id) => address.includes(`/${id}?alt=media`)) ? Promise.resolve(new Response('{}', { status: 403 })) : google.fetch(address, options)));
    await c.look();
    expect(c.things['cup']).toEqual({ name: 'Cup', price: 1 });
    expect(c.status?.stage).toBe('problem');
  });

  it('sends nothing with “Sync now” once it is off', async () => {
    const [a] = await devices() as [Device];
    await a.sync.stop();
    await a.put('hat', { price: 12 });
    const before = [uploads(), a.status?.syncedAt];
    ahead += MINUTE;
    await a.sync.now();
    expect([uploads(), a.status?.syncedAt]).toEqual(before);
  });
});

describe('three devices, with whatever can go wrong on the way', () => {
  /** The same run every time for the same number. */
  const randomFrom = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };

  it.each(Array.from({ length: Number(process.env['SYNC_RUNS'] ?? 12) }, (_, seed) => seed))('ends the same on all, with nothing lost (%i)', async (seed) => {
    const random = randomFrom(seed);
    const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)] as T;
    const all = await devices(3);
    const added = new Set(['hat']);
    const prices = new Set<unknown>([10]);
    for (let step = 0; step < 25; step += 1) {
      const one = pick(all);
      const what = random();
      if (what < 0.25) {
        const id = `n${step}`;
        added.add(id);
        await one.put(id, { name: id, price: step, ...(random() < 0.3 ? { name: Array.from({ length: 200 }, random).join('') } : {}) });
      } else if (what < 0.4) {
        prices.add(step);
        await one.put('hat', { price: step });
      } else if (what < 0.5) await one.open();
      else {
        const trouble = random();
        let count = Math.floor(random() * 9);
        if (trouble < 0.3) vi.stubGlobal('fetch', (...asked: Parameters<typeof google.fetch>) => {
          count -= 1;
          if (count < 0) throw new TypeError('Failed to fetch');
          return google.fetch(...asked);
        });
        if (trouble > 0.3 && trouble < 0.5) google.loseAnswers = 1;
        if (trouble > 0.5 && trouble < 0.6) google.garble = (text) => (text.includes('"data"') ? text.replace('"data":"', '"data":"AAAA') : text);
        ahead += random() < 0.2 ? 11 * MINUTE : 1000;
        await one.sync.now();
        vi.stubGlobal('fetch', google.fetch);
        google.loseAnswers = 0;
        google.garble = (text) => text;
      }
    }
    for (let round = 0; round < 4; round += 1) {
      ahead += 11 * MINUTE;
      await settleDown(all, 1);
    }
    for (const one of all) {
      expect(one.status?.stage).toBe('synced');
      expect(one.status?.repairedAt).toBeNull();
      expect(one.things).toEqual(all[0]?.things);
      expect(one.questions).toEqual(all[0]?.questions);
      expect(Object.keys(one.things).sort()).toEqual([...added].sort());
      expect(prices).toContain(one.things['hat']?.['price']);
    }
    expect(new Set(all.flatMap(({ saved }) => Object.keys(saved.state.devices))).size).toBe(3);
  });
});

describe('what the screens lean on', () => {
  it('leaves only after a last sync, and changes nothing if Google can’t be reached', async () => {
    const [a, b] = await devices() as [Device, Device];
    await settleDown([a, b]);
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    expect(await a.sync.leave()).toMatch(/can’t be reached/);
    expect(a.saved.isOn).toBe(true);
    vi.stubGlobal('fetch', google.fetch);
    ahead += MINUTE;
    await b.put('cup', { name: 'Cup', price: 1 });
    await b.look();
    expect(await a.sync.leave()).toBeNull();
    expect(a.things).toHaveProperty('cup');
    expect(a.status?.stage).toBe('off');
    expect(syncFiles()).toHaveLength(2);
  });

  it('can be left off when its details can’t be read', async () => {
    const [a] = await devices(1) as [Device];
    await a.core.real.sync(() => 'lost');
    expect(a.status?.stage).toBe('lost');
    expect(await a.sync.stop()).toBeNull();
    expect(a.status?.stage).toBe('ready');
    expect(a.things).toHaveProperty('hat');
  });

  it('turns on without the devices whose passphrases are lost, and leaves their backups', async () => {
    await devices(1);
    // Each was left behind when the app was removed, and each had a passphrase of its own.
    const older = await device({}, 'words of an older install');
    expect(await older.start({ leaveOutLocked: true })).toEqual({ isDone: true });
    for (const file of google.files.values()) if (file.appProperties['role'] === 'sync') file.trashed = false;
    expect(syncFiles()).toHaveLength(4);
    const backups = google.in(APP, 'backup').length;
    const b = await device({ cup: { name: 'Cup', price: 2 } }, 'new words on the same iPad');
    const answer = await b.start();
    expect(answer).toMatchObject({ needs: 'passphrase', locked: [{}, {}] });
    expect(await b.start({ leaveOutLocked: true })).toEqual({ isDone: true });
    expect(Object.keys(b.things)).toEqual(['cup']);
    expect(google.in(APP, 'backup')).toHaveLength(backups);
    await b.look();
    expect(b.status?.stage).toBe('synced');
    expect(syncFiles()).toHaveLength(2);
  });

  it('says which account was wrong, although syncing was the first to notice', async () => {
    const [a] = await devices(1) as [Device];
    google.email = 'someone-else';
    await a.signIn();
    await a.sync.now();
    await a.core.drive.look();
    expect(a.core.drive.state.get().problem).toMatch(/^You signed in as someone-else/);
  });

  it('tries again soon after a failure, however seldom it checks', async () => {
    const [a] = await devices(1) as [Device];
    await a.look();
    await a.sync.setEvery(60 * MINUTE);
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    await a.sync.now();
    expect(a.status?.stage).toBe('offline');
    vi.stubGlobal('fetch', google.fetch);
    ahead += MINUTE;
    await a.core.drive.look();
    expect(a.status?.stage).toBe('synced');
  });

  it('names a file that another device sent, and never says to take it off', async () => {
    const [a, b] = await devices() as [Device, Device];
    await settleDown([a, b]);
    const file = await a.core.files.add(Object.assign(new RealBlob(['made up'], { type: 'application/pdf' }), { name: 'x.pdf' }) as unknown as File);
    await a.put('hat', { file: file as never });
    await a.look();
    await b.look();
    ahead += MINUTE;
    await b.core.drive.look();
    expect(b.core.drive.state.get().problem).toMatch(/hasn’t arrived in Google Drive yet/);
    expect(await b.core.drive.bringBack(file)).toMatchObject({ isFault: false, words: expect.stringContaining('isn’t in Google Drive yet') });
    await a.core.drive.look();
    expect(a.core.drive.state.get().isBackedUp).toBe(true);
    ahead += 10 * MINUTE;
    await b.core.drive.look();
    expect(b.core.drive.state.get()).toMatchObject({ isBackedUp: true, waiting: 0, problem: null });
    expect(google.in(APP, 'file')).toHaveLength(1);
    expect(await b.core.drive.bringBack(file)).toBeNull();
    expect(await b.core.files.read(file)).not.toBeNull();
  });

  it('still finds another device’s file by a tap, after looking by itself for its own', async () => {
    const [a, b] = await devices() as [Device, Device];
    const file = await a.core.files.add(Object.assign(new RealBlob(['made up'], { type: 'application/pdf' }), { name: 'x.pdf' }) as unknown as File);
    await a.put('hat', { file: file as never });
    await settleDown([a, b]);
    ahead += MINUTE;
    await a.core.drive.look();
    await b.sync.stop();
    for (let look = 0; look < 2; look += 1) {
      ahead += 10 * MINUTE;
      await b.core.drive.look();
    }
    expect(await b.core.drive.bringBack(file)).toBeNull();
  });
});

describe('another device’s newer backup, with syncing off', () => {
  // The time of the last change comes from the device's own clock, so that has to move too.
  beforeEach(() => void vi.spyOn(Date, 'now').mockImplementation(now));
  afterEach(() => vi.restoreAllMocks());
  const newer = (one: Device) => one.core.drive.state.get().newer;
  const reopen = async (one: Device) => {
    ahead += 15 * MINUTE;
    await one.open();
    await one.core.drive.look();
  };
  /** The pretend Google's clock moves on a minute with each file, so the devices' clock is moved past it and the two are set alike. */
  const backUp = async (one: Device) => {
    ahead += 60 * MINUTE;
    google.skip(Date.now() - Date.parse(google.put({}).createdTime));
    const before = google.in(APP, 'backup').length;
    await one.core.drive.look();
    expect(google.in(APP, 'backup')).toHaveLength(before + 1);
    ahead += 5 * MINUTE;
  };
  const change = (one: Device, price: number) => one.put('hat', { name: 'Hat', price });
  async function two(isSameKey = false) {
    const a = await device({ hat: { name: 'Hat', price: 10 } });
    const b = await device({ cup: { name: 'Cup', price: 1 } });
    await backUp(b);
    await backUp(a);
    if (isSameKey) {
      const copy = (await a.core.drive.list()).backups.find(({ isFromHere }) => isFromHere);
      if (!copy) throw new Error('No backup');
      await b.core.drive.list();
      const text = await b.core.drive.read(copy);
      const opened = await b.core.backups.open(text, PASSPHRASE);
      if (!opened) throw new Error('Locked');
      expect(await b.core.backups.restore(b.core.real, opened)).toBeNull();
      await b.core.backups.adopt(text, PASSPHRASE);
    }
    return [a, b] as const;
  }

  it('says so until it is looked at or ignored, and again for the next one', async () => {
    const [a, b] = await two();
    await reopen(b);
    const first = newer(b);
    expect(first).toMatchObject({ id: expect.any(String) });
    // Neither a newer one nor a change here puts away what nobody has dealt with.
    await change(a, 11);
    await backUp(a);
    await b.put('pen', { name: 'Pen', price: 2 });
    await reopen(b);
    const second = newer(b);
    expect(second?.id).not.toBe(first?.id);
    if (!first || !second) throw new Error('Nothing newer');
    // Ignoring the one that was on the screen says nothing about the one that came after it.
    await b.core.drive.hideNewer(first.madeAt);
    expect(newer(b)).toEqual(second);
    await b.core.drive.hideNewer(second.madeAt);
    await reopen(b);
    expect(newer(b)).toBeNull();
    await change(a, 12);
    await backUp(a);
    await reopen(b);
    expect(newer(b)).not.toBeNull();
  });

  it('isn’t hidden by a change made before the first look', async () => {
    const [a, b] = await two();
    await change(a, 11);
    await backUp(a);
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Load failed')));
    await reopen(b);
    await change(b, 12);
    vi.stubGlobal('fetch', google.fetch);
    await reopen(b);
    expect(newer(b)).not.toBeNull();
  });

  it('says nothing about one that holds the same, also after a change here', async () => {
    const [a, b] = await two(true);
    await backUp(b);
    await reopen(a);
    expect(newer(a)).toBeNull();
    await change(a, 11);
    await backUp(a);
    expect(newer(a)).toBeNull();
  });

  it('still says so about what never arrived because syncing was turned off while offline', async () => {
    const [a, b] = await devices() as [Device, Device];
    await settleDown([a, b]);
    await change(a, 77);
    await a.look();
    await backUp(a);
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Load failed')));
    expect(await b.sync.stop()).toBeNull();
    vi.stubGlobal('fetch', google.fetch);
    await reopen(b);
    expect(b.things['hat']?.['price']).toBe(10);
    expect(newer(b)).not.toBeNull();
  });

  it('tells a device that has just connected about a backup that was there, whatever was typed before', async () => {
    await backUp(await device({ hat: { name: 'Hat', price: 10 } }));
    ahead += 60 * MINUTE;
    const b = await device({ cup: { name: 'Cup', price: 1 } });
    await b.core.drive.look();
    expect(newer(b)).not.toBeNull();
  });

  it('says nothing while the devices sync, or about what came then', async () => {
    const [a, b] = await two(true);
    await change(b, 11);
    await backUp(b);
    await reopen(a);
    expect(newer(a)).not.toBeNull();
    await a.start();
    expect(newer(a)).toBeNull();
    expect(await a.sync.stop()).toBeNull();
    expect(newer(a)).toBeNull();
  });
});
