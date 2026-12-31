// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { Blob as RealBlob } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { filesIn, type FileRef, type Records } from '../domain';
import { bringFiles, createUpdates, splitBackup, startCore, type Core, type Drive, type DrivePlugin } from '../services';
import { openFileStore, PIECE } from '../storage';
import { notes, TEST_CONFIG } from '../testing';
import { takeAnswer, type SignInAnswer } from './googleSignIn';
import { openDrive } from './openDrive';
import { createPretendGoogle, type PretendGoogle } from './pretendGoogle';

const PASSPHRASE = 'made up words for tests';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const MB = 1024 * 1024;
let count = 0;
let app = '';
let google: PretendGoogle;
let left: string[] = [];
let ahead = 0;
const now = () => Date.now() + ahead;

beforeEach(() => {
  app = `files-${(count += 1)}`;
  google = createPretendGoogle();
  left = [];
  ahead = 0;
  vi.stubGlobal('fetch', (address: string, options: RequestInit) => google.fetch(address, options));
  vi.stubGlobal('setInterval', () => 0);
  // The one in jsdom can't be read.
  vi.stubGlobal('Blob', RealBlob);
  sessionStorage.clear();
  location.hash = '';
});
afterEach(() => vi.unstubAllGlobals());

const plugin: DrivePlugin = {
  takeAnswer,
  open: (parts, answer) => openDrive({ ...parts, mayLeave: () => true }, answer as SignInAnswer | null, { now, leaveFor: (address) => void left.push(address) }),
};
type Ready = Core & { drive: Drive };
/** A new `name` is another device with the same app, so its database is taken from there. */
async function start(files: 'locked' | 'open' = 'locked', encrypt = true): Promise<Ready> {
  const core = await startCore({
    config: { ...TEST_CONFIG, repoName: app, drive: true, googleClientId: 'made-up', files, encrypt }, kinds: notes(), version: '1.0.0', drivePlugin: plugin,
    demo: () => ({}), isUnsavedScreen: () => false, updates: createUpdates(app, '1.0.0', () => false),
  });
  return core as Ready;
}
async function signIn(core: Ready): Promise<void> {
  await core.drive.signIn();
  const state = new URL(left.at(-1) ?? '').searchParams.get('state') ?? '';
  location.hash = `#${new URLSearchParams({ state, scope: 'https://www.googleapis.com/auth/drive.file', access_token: 'good-pass', expires_in: '3600' })}`;
}
async function connected(files: 'locked' | 'open' = 'locked'): Promise<Ready> {
  const core = await start(files);
  core.setSetup('done');
  await core.backups.setPassphrase(PASSPHRASE);
  await signIn(core);
  return start(files);
}
/** Another device: the same app and the same Drive, with nothing saved. */
async function otherDevice(files: 'locked' | 'open' = 'locked'): Promise<Ready> {
  for (const { name } of await indexedDB.databases()) if (name?.startsWith(app)) indexedDB.deleteDatabase(name);
  const core = await start(files);
  core.setSetup('started');
  await signIn(core);
  return start(files);
}

const fileOf = (contents: Uint8Array | string, name: string, type = 'application/pdf') =>
  Object.assign(new RealBlob([contents as Uint8Array<ArrayBuffer>], { type }), { name }) as unknown as File;
async function attach(core: Core, title: string, contents: Uint8Array | string, name = `${title}.pdf`): Promise<FileRef> {
  const file = await core.files.add(fileOf(contents, name));
  await core.real.edit((records): Records => ({ ...records, notes: { ...records['notes'], [title]: { title, file } } }));
  return file;
}
const write = (title: string) => (records: Records): Records => ({ ...records, notes: { ...records['notes'], [title]: { title } } });
const remove = (title: string) => (records: Records): Records => ({ ...records, notes: Object.fromEntries(Object.entries(records['notes'] ?? {}).filter(([id]) => id !== title)) });
async function wait(core: Ready, time = MINUTE): Promise<void> {
  ahead += time;
  google.skip(time);
  await core.drive.look();
}
const filesThere = () => google.in(app, 'file');
const backupsThere = () => google.in(app, 'backup');
const sentNow = () => google.asked.filter((asked) => asked.includes('/upload/')).length;

/** Restores the newest backup, as the screen does, and gives back what couldn't be had. */
async function restore(core: Ready, place = 0): Promise<{ gone: FileRef[]; broken: FileRef[] }> {
  const copy = (await core.drive.list()).backups[place];
  if (!copy) throw new Error('Nothing there');
  const text = await core.drive.read(copy);
  const opened = (await core.backups.open(text)) ?? (await core.backups.open(text, PASSPHRASE));
  if (!opened) throw new Error('Not opened');
  const refs = [...filesIn(opened.data.records).values()];
  const missing = await core.fileStore.missing(refs.map(({ file }) => file));
  const wanted = refs.filter(({ file }) => missing.has(file));
  const gone = await core.drive.gone(wanted, opened.files ?? {});
  const broken = await core.drive.bring(wanted.filter((ref) => !gone.includes(ref)), opened.files ?? {});
  expect(await core.backups.restore(core.real, opened)).toBeNull();
  return { gone, broken };
}
const contentsOf = async (core: Core, ref: FileRef) => {
  const blob = await core.files.read(ref);
  return blob && Buffer.from(await blob.arrayBuffer());
};

describe('attached files in Google Drive', () => {
  it('sends each one once, a big one in parts, and a new device gets them all back', async () => {
    const core = await connected();
    const big = randomBytes(9 * MB + 5);
    const small = randomBytes(2000);
    const refs = [await attach(core, 'Scan', big), await attach(core, 'Receipt', small), await attach(core, 'Empty', '')];
    await wait(core);
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: true, waiting: 0, problem: null });
    expect(filesThere()).toHaveLength(3);
    expect(google.biggest).toBeLessThan(5 * MB);
    // Nothing in Drive gives away what it is.
    expect(filesThere().map(({ name }) => name).join()).not.toMatch(/Scan|Receipt/);
    expect(filesThere().some(({ bytes }) => bytes.includes(small.subarray(0, 32)) || bytes.includes(big.subarray(0, 32)))).toBe(false);

    const before = sentNow();
    await core.real.edit(write('A small change'));
    await wait(core);
    expect(sentNow() - before).toBe(1);
    expect(backupsThere().at(-1)?.bytes.length).toBeLessThan(3000);

    const fresh = await otherDevice();
    expect(await restore(fresh)).toEqual({ gone: [], broken: [] });
    expect(await contentsOf(fresh, refs[0] as FileRef)).toEqual(big);
    expect(await contentsOf(fresh, refs[1] as FileRef)).toEqual(small);
    expect((await contentsOf(fresh, refs[2] as FileRef))?.length).toBe(0);
  }, 30_000);

  it('carries on from the same place after a cut and after the app closes', async () => {
    const core = await connected();
    const big = randomBytes(18 * MB);
    await attach(core, 'Film', big);
    google.cutParts = 1;
    await wait(core);
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: false, waiting: 1, problem: expect.stringContaining('can’t be reached') });
    const [session] = google.sessions.values();
    expect(session?.arrived.length).toBe(2 * MB);
    const again = await start();
    await wait(again);
    expect(again.drive.state.get()).toMatchObject({ isBackedUp: true, waiting: 0 });
    // One address, so nothing that had arrived was sent again.
    expect(google.sessions.size).toBe(1);
    const fresh = await otherDevice();
    await restore(fresh);
    expect(await contentsOf(fresh, [...filesIn(fresh.real.get().data.records).values()][0] as FileRef)).toEqual(big);
  }, 30_000);

  it('starts a file again when Google has forgotten the rest of it, and finds one whose answer was lost', async () => {
    const core = await connected();
    await attach(core, 'Film', randomBytes(9 * MB));
    google.cutParts = 1;
    await wait(core);
    google.sessions.clear();
    google.loseAnswers = 0;
    await wait(core);
    expect(core.drive.state.get().isBackedUp).toBe(true);
    await attach(core, 'Second film', randomBytes(6 * MB));
    ahead += MINUTE;
    // The backup itself comes first, and its answer arrives.
    const fetching = google.fetch;
    let parts = 0;
    vi.stubGlobal('fetch', async (address: string, options: RequestInit) => {
      if (address.includes('upload_id') && (parts += 1) === 2) google.loseAnswers = 1;
      return fetching(address, options);
    });
    await core.drive.look();
    await wait(core);
    expect(core.drive.state.get().isBackedUp).toBe(true);
    expect(filesThere()).toHaveLength(2);
  }, 30_000);

  it('sends the data first, says it isn’t finished, and puts a full backup in its place', async () => {
    const core = await connected();
    await attach(core, 'Film', randomBytes(9 * MB));
    google.cutParts = 1;
    await wait(core);
    expect(backupsThere().map(({ appProperties }) => appProperties['waiting'])).toEqual(['1']);
    // The light goes by this, so it must not be green.
    expect(core.real.get().backup.firstUnsavedChangeAt).not.toBeNull();
    const { backups: [copy] } = await core.drive.list();
    expect(copy).toMatchObject({ waiting: 1 });
    await wait(core);
    expect(core.real.get().backup.firstUnsavedChangeAt).toBeNull();
    expect(backupsThere().map(({ appProperties }) => appProperties['waiting'])).toEqual([undefined]);
  }, 30_000);

  it('lets a change cut in, and the backup that ends it holds that change', async () => {
    const core = await connected();
    await attach(core, 'Film', randomBytes(17 * MB));
    ahead += MINUTE;
    const fetching = google.fetch;
    let parts = 0;
    vi.stubGlobal('fetch', async (address: string, options: RequestInit) => {
      if (address.includes('upload_id') && (parts += 1) === 2) {
        await core.real.edit(write('Meanwhile'));
        ahead += MINUTE;
      }
      return fetching(address, options);
    });
    await core.drive.look();
    await vi.waitFor(() => expect(core.drive.state.get()).toMatchObject({ isBackedUp: true, step: null }), 20_000);
    expect(google.sessions.size).toBe(1);
    const fresh = await otherDevice();
    expect(await restore(fresh)).toEqual({ gone: [], broken: [] });
    expect(Object.keys(fresh.real.get().data.records['notes'] ?? {}).sort()).toEqual(['Film', 'Meanwhile']);
  }, 30_000);

  it('a tap on Restore cuts in at once, without a word about a failure', async () => {
    const core = await connected();
    await attach(core, 'Film', randomBytes(17 * MB));
    ahead += MINUTE;
    const fetching = google.fetch;
    let listing: Promise<unknown> | null = null;
    vi.stubGlobal('fetch', async (address: string, options: RequestInit) => {
      if (address.includes('upload_id')) {
        expect(core.drive.isBusy()).toBe(false);
        listing ??= core.drive.list();
      }
      return fetching(address, options);
    });
    await core.drive.look();
    expect(await listing).toMatchObject({ backups: [{ waiting: 1 }] });
    expect(core.drive.state.get().problem).toBeNull();
    vi.stubGlobal('fetch', fetching);
    await wait(core);
    expect(core.drive.state.get().isBackedUp).toBe(true);
  }, 30_000);

  it('a tap on Restore waits for a backup that is under way, instead of being refused', async () => {
    const core = await connected();
    await core.real.edit(write('Small'));
    ahead += MINUTE;
    let listing: ReturnType<Drive['list']> | null = null;
    core.drive.state.subscribe(() => { if (core.drive.isBusy()) listing ??= core.drive.list(); });
    await core.drive.look();
    expect(await listing).toMatchObject({ backups: [{ waiting: 0 }] });
  });

  it('bins one that didn’t arrive whole and sends it again', async () => {
    const core = await connected();
    await attach(core, 'Receipt', randomBytes(3 * MB));
    // Always different, whatever the last one was.
    google.garble = (text) => `${text.slice(0, -1)}${text.endsWith('!') ? '?' : '!'}`;
    await wait(core);
    google.garble = (text) => text;
    expect(core.drive.state.get().isBackedUp).toBe(false);
    expect(filesThere()).toHaveLength(0);
    await wait(core, 10 * MINUTE);
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: true, problem: null });
    expect(filesThere()).toHaveLength(1);
  }, 30_000);

  it('makes words smaller, and restores them', async () => {
    const core = await connected();
    const words = 'the same made-up words over and over. '.repeat(200_000);
    const ref = await attach(core, 'Notes', words, 'notes.txt');
    await wait(core);
    expect(filesThere()[0]?.bytes.length).toBeLessThan(words.length / 50);
    const fresh = await otherDevice();
    await restore(fresh);
    expect(String(await contentsOf(fresh, ref))).toBe(words);
  }, 30_000);

  it('says which can’t be had, and brings back everything else', async () => {
    const core = await connected();
    const kept = await attach(core, 'Kept', randomBytes(500));
    const [binned, spoilt] = [await attach(core, 'Binned', randomBytes(600)), await attach(core, 'Spoilt', randomBytes(700))];
    await wait(core);
    const [, second, third] = filesThere();
    if (!second || !third) throw new Error('Not sent');
    second.trashed = true;
    google.hidesSums = true;
    third.bytes = Buffer.concat([third.bytes.subarray(0, -1), Buffer.from([(third.bytes.at(-1) ?? 0) ^ 1])]);
    const fresh = await otherDevice();
    expect(await restore(fresh)).toEqual({ gone: [binned], broken: [spoilt] });
    expect((await contentsOf(fresh, kept))?.length).toBe(500);
    expect(await contentsOf(fresh, spoilt)).toBeNull();
  }, 30_000);

  it('an interrupted restore changes nothing, and fetches only the rest the next time', async () => {
    const core = await connected();
    const refs = [await attach(core, 'One', randomBytes(5 * MB)), await attach(core, 'Two', randomBytes(5 * MB))];
    await wait(core);
    const fresh = await otherDevice();
    const fetching = google.fetch;
    let parts = 0;
    vi.stubGlobal('fetch', async (address: string, options: RequestInit) => {
      if (new Headers(options.headers).has('Range') && (parts += 1) === 4) throw new TypeError('cut');
      return fetching(address, options);
    });
    await expect(restore(fresh)).rejects.toThrow('can’t be reached');
    expect(fresh.real.get().data.records['notes']).toEqual({});
    await restore(fresh);
    expect(parts).toBe(5);
    expect((await contentsOf(fresh, refs[1] as FileRef))?.length).toBe(5 * MB);
  }, 30_000);
});

describe('open files, for looking at in Google Drive', () => {
  it('are ordinary files with their own names, in this device’s folder', async () => {
    const core = await connected('open');
    const contents = randomBytes(5 * MB);
    await attach(core, 'Manual', contents, 'Kettle manual.pdf');
    await wait(core);
    const [file] = filesThere();
    expect(file).toMatchObject({ name: 'Kettle manual.pdf', mimeType: 'application/pdf' });
    expect(file?.bytes.equals(contents)).toBe(true);
    expect(google.files.get(file?.parents[0] ?? '')?.name).toMatch(/^Files from /);
    // The data itself stays locked.
    expect(backupsThere()[0]?.text).not.toContain('Kettle');
  }, 30_000);

  it('sends a good copy again if somebody edits one, leaves the edited one, and never restores it', async () => {
    const core = await connected('open');
    const contents = randomBytes(900);
    const ref = await attach(core, 'Manual', contents);
    await wait(core);
    const [edited] = filesThere();
    if (!edited) throw new Error('Not sent');
    edited.bytes = Buffer.from('somebody wrote on it');
    const fresh = await otherDevice('open');
    expect((await restore(fresh)).gone).toEqual([ref]);
    // It still can't be had, so this device goes on without it.
    expect(await contentsOf(fresh, ref)).toBeNull();
  }, 30_000);

  it('notices once a day has passed and there is a sign-in', async () => {
    const core = await connected('open');
    await attach(core, 'Manual', randomBytes(900));
    await wait(core);
    const [edited] = filesThere();
    if (!edited) throw new Error('Not sent');
    edited.bytes = Buffer.from('somebody wrote on it');
    ahead += DAY - MINUTE;
    google.skip(DAY);
    // The pass has run out by then, and a check alone isn't worth a trip to Google.
    await wait(core);
    expect(filesThere()).toHaveLength(1);
    await signIn(core);
    const again = await start('open');
    await wait(again);
    await wait(again);
    expect(again.drive.state.get()).toMatchObject({ isBackedUp: true, waiting: 0 });
    expect(filesThere()).toHaveLength(2);
    expect(edited.trashed).toBe(false);
  }, 30_000);

  it('go up again locked when an app changes its mind, and older backups still open', async () => {
    const core = await connected('open');
    const contents = randomBytes(900);
    const ref = await attach(core, 'Manual', contents);
    await wait(core);
    const changed = await start('locked');
    await changed.real.edit(write('Later'));
    await wait(changed);
    expect(changed.drive.state.get()).toMatchObject({ isBackedUp: true, waiting: 0 });
    expect(filesThere().map(({ name }) => name)).toEqual(['Manual.pdf', expect.stringContaining('-FILE-')]);
    const fresh = await otherDevice('locked');
    await restore(fresh, 1);
    expect(await contentsOf(fresh, ref)).toEqual(contents);
  }, 30_000);
});

describe('clearing out', () => {
  /** What every backup in Drive needs has to be there, whatever has happened. */
  async function checkAllCanBeRestored(core: Ready): Promise<void> {
    const there = new Set(filesThere().map(({ id }) => id));
    for (const { text } of backupsThere()) {
      const opened = await core.backups.open(text);
      const files = opened?.files ?? {};
      expect(Object.values(files).filter(({ id }) => !there.has(id ?? ''))).toEqual([]);
    }
  }

  it('never takes a file that a backup still needs, through a long run of made-up changes', async () => {
    const core = await connected();
    let seed = 7;
    const pick = (most: number) => (seed = (seed * 48_271) % 2_147_483_647) % most;
    for (let step = 0; step < 60; step += 1) {
      const names = Object.keys(core.real.get().data.records['notes'] ?? {});
      const title = names[pick(Math.max(names.length, 1))];
      if (title && pick(3) === 0) await core.real.edit(remove(title));
      else await attach(core, `Note ${step}`, randomBytes(200 + pick(300)));
      await wait(core, pick(2) ? DAY / 2 : MINUTE);
      if (left.length > 1) {
        // The pass runs out now and then.
        google.tokens.add('good-pass');
      }
      if (!core.drive.state.get().isBackedUp) return expect(core.drive.state.get().needsUser || left.length > 1).toBe(true);
      await checkAllCanBeRestored(core);
    }
  }, 60_000);

  it('bins a file once no backup uses it', async () => {
    const core = await connected();
    await attach(core, 'Old', randomBytes(300));
    await wait(core);
    await core.real.edit(remove('Old'));
    for (let made = 0; made < 9; made += 1) {
      await core.real.edit(write(`Note ${made}`));
      await wait(core);
    }
    await checkAllCanBeRestored(core);
    // The biggest of the day may be the one with the file, so go by what is left.
    const uses = backupsThere().some(({ appProperties }) => appProperties['uses']);
    expect(filesThere()).toHaveLength(uses ? 1 : 0);
    expect([...google.files.values()].filter(({ trashed, appProperties }) => trashed && appProperties['role'] === 'folder')).toEqual([]);
  }, 30_000);

  it('clears nothing while it can’t tell what one of its own backups uses', async () => {
    const core = await connected();
    await attach(core, 'Old', randomBytes(300));
    await wait(core);
    // As if this device had forgotten, and the passphrase had been changed since.
    const store = await openFileStore(app);
    for (const id of (await store.uses.all()).keys()) await store.uses.remove(id);
    await core.backups.setPassphrase('another made up phrase');
    await core.real.edit(remove('Old'));
    for (let made = 0; made < 4; made += 1) {
      await core.real.edit(write(`Note ${made}`));
      await wait(core);
    }
    expect(filesThere()).toHaveLength(1);
  }, 30_000);
});

describe('attached files in a backup file', () => {
  it.each([true, false])('go in after the data and come back whole, with encrypt %s', async (encrypt) => {
    const core = await start(encrypt ? 'locked' : 'open', encrypt);
    if (encrypt) await core.backups.setPassphrase(PASSPHRASE);
    const big = randomBytes(PIECE + 77);
    const ref = await attach(core, 'Scan', big);
    const words = await attach(core, 'Words', 'over and over '.repeat(5000), 'words.txt');
    const { text, parts = [] } = await core.backups.prepare(core.real);
    const whole = new Blob([text, '\n', ...parts]);
    expect(whole.size).toBeLessThan(big.length + (encrypt ? 6000 : 80_000));
    for (const { name } of await indexedDB.databases()) if (name?.startsWith(app)) indexedDB.deleteDatabase(name);

    const fresh = await start(encrypt ? 'locked' : 'open', encrypt);
    const split = await splitBackup(whole);
    const opened = await fresh.backups.open(split.text, encrypt ? PASSPHRASE : undefined);
    const broken = await bringFiles(fresh.fileStore, [ref, words], opened?.files ?? {}, async ({ from = 0 }, start_, end) => new Uint8Array(await split.rest.slice(from + start_, from + end).arrayBuffer()), () => undefined);
    expect(broken).toEqual([]);
    expect(await contentsOf(fresh, ref)).toEqual(big);
    expect(String(await contentsOf(fresh, words))).toBe('over and over '.repeat(5000));
  }, 30_000);
});

describe('files on the device', () => {
  it('stay for a week after nothing uses them, and are kept if something does again', async () => {
    const store = await openFileStore(app);
    const [used, unused] = [await store.add(fileOf('used', 'a'), 'a'), await store.add(fileOf('unused', 'b'), 'b')];
    const inUse = new Set([used.file]);
    await store.clearUnused(inUse, 0);
    await store.clearUnused(inUse, 6 * DAY);
    expect((await store.missing([used.file, unused.file])).size).toBe(0);
    await store.clearUnused(new Set([used.file, unused.file]), 6.5 * DAY);
    await store.clearUnused(inUse, 7 * DAY);
    expect((await store.missing([unused.file])).size).toBe(0);
    await store.clearUnused(inUse, 14 * DAY);
    expect(await store.missing([used.file, unused.file])).toEqual(new Set([unused.file]));
  });
});
