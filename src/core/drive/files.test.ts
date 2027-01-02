// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { Blob as RealBlob } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { openDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seal } from '../backup';
import { filesIn, type FileRef, type Records } from '../domain';
import { bringFiles, createUpdates, splitBackup, startCore, type Core, type Drive, type DrivePlugin } from '../services';
import { openFileStore, openRollback, PIECE } from '../storage';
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
let passLasts = '3600';
const now = () => Date.now() + ahead;
const realInterval = globalThis.setInterval;

beforeEach(() => {
  app = `files-${(count += 1)}`;
  google = createPretendGoogle();
  left = [];
  ahead = 0;
  passLasts = '3600';
  vi.stubGlobal('fetch', (address: string, options: RequestInit) => google.fetch(address, options));
  vi.stubGlobal('setInterval', () => 0);
  // The one in jsdom can't be read.
  vi.stubGlobal('Blob', RealBlob);
  sessionStorage.clear();
  location.hash = '';
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const plugin: DrivePlugin = {
  takeAnswer,
  open: (parts, answer) => openDrive({ ...parts, mayLeave: () => true, mayLeaveNow: () => true }, answer as SignInAnswer | null, { now, leaveFor: (address) => void left.push(address) }),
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
  location.hash = `#${new URLSearchParams({ state, scope: 'https://www.googleapis.com/auth/drive.file', access_token: 'good-pass', expires_in: passLasts })}`;
}
async function connected(files: 'locked' | 'open' = 'locked'): Promise<Ready> {
  const core = await start(files);
  core.setSetup('done');
  await core.backups.setPassphrase(PASSPHRASE);
  await signIn(core);
  return start(files);
}
/** Another device: the same app and the same Drive, with nothing saved. */
async function otherDevice(files: 'locked' | 'open' = 'locked', encrypt = true): Promise<Ready> {
  for (const { name } of await indexedDB.databases()) if (name?.startsWith(app)) indexedDB.deleteDatabase(name);
  const core = await start(files, encrypt);
  core.setSetup('started');
  await signIn(core);
  return start(files, encrypt);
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
  const missing = await core.fileStore.claim(refs.map(({ file }) => file));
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

describe('an app that stops locking what it sends', () => {
  it('still says what is in its old backups and restores them, files too, with the passphrase only on a new device', async () => {
    const before = await connected();
    const file = await attach(before, 'Hat', 'made-up contents');
    await wait(before);
    expect(backupsThere()).toHaveLength(1);

    const after = await start('open', false);
    await wait(after);
    const old = (await after.drive.list()).backups.at(-1);
    expect(old?.counts).toEqual({ notes: 1 });
    await after.real.edit(remove('Hat'));
    await restore(after, (await after.drive.list()).backups.length - 1);
    expect(after.real.get().data.records['notes']).toHaveProperty('Hat');

    const fresh = await otherDevice('open', false);
    const { backups } = await fresh.drive.list();
    const locked = backups.at(-1);
    if (!locked) throw new Error('Nothing there');
    expect(await fresh.backups.open(await fresh.drive.read(locked))).toBeNull();
    expect(await restore(fresh, backups.length - 1)).toEqual({ gone: [], broken: [] });
    expect((await contentsOf(fresh, file))?.toString()).toBe('made-up contents');
  });
});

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
    expect((await core.drive.list()).backups[0]).toMatchObject({ files: 3, filesSize: big.length + small.length });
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

  it('never takes one that nothing uses', async () => {
    const core = await connected();
    await attach(core, 'Old', randomBytes(300));
    await wait(core);
    await core.real.edit(remove('Old'));
    for (let made = 0; made < 9; made += 1) {
      await core.real.edit(write(`Note ${made}`));
      await wait(core);
    }
    expect(filesThere()).toHaveLength(1);
  }, 30_000);
});

/** Google refuses every file of this size, for a reason of its own. */
function refuseSize(size: number): void {
  const fetching = google.fetch;
  vi.stubGlobal('fetch', async (address: string, options: RequestInit) =>
    (new Headers(options.headers).get('X-Upload-Content-Length') === String(size) ? new Response('{}', { status: 403 }) : fetching(address, options)));
}
async function losePiece(name: string, file: string): Promise<void> {
  const database = await openDB(`${name}-files`);
  await database.delete('pieces', [file, 0]);
  database.close();
}
const namesIn = async (core: Ready, place = 0) => {
  const { backups } = await core.drive.list();
  const opened = await core.backups.open(await core.drive.read(backups[place] as (typeof backups)[number]));
  return { files: Object.keys(opened?.files ?? {}), notes: Object.keys(opened?.data.records['notes'] ?? {}), waiting: backups[place]?.waiting };
};

describe('one bad file', () => {
  it('that Google keeps refusing doesn’t cost the history, or keep the others out of the backup', async () => {
    const core = await connected('open');
    refuseSize(9 * MB);
    await attach(core, 'Refused', new Uint8Array(9 * MB));
    const good = [];
    for (let made = 0; made < 5; made += 1) good.push(await attach(core, `Good ${made}`, randomBytes(900)));
    await wait(core);
    await wait(core, 10 * MINUTE);
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: false, waiting: 1 });
    expect((await namesIn(core)).files.sort()).toEqual(good.map(({ file }) => file).sort());
    for (let day = 0; day < 6; day += 1) {
      await core.real.edit(write(`Day ${day}`));
      google.skip(DAY);
      await wait(core, MINUTE);
    }
    const days = new Set(backupsThere().map(({ createdTime }) => createdTime.slice(0, 10)));
    expect(days.size).toBeGreaterThanOrEqual(6);
  }, 60_000);

  it('that can’t be read on this device is named, and the others still go', async () => {
    const core = await connected();
    const bad = await attach(core, 'Bad', randomBytes(900));
    for (let made = 0; made < 8; made += 1) await attach(core, `Good ${made}`, randomBytes(900));
    await losePiece(app, bad.file);
    await wait(core);
    expect(filesThere()).toHaveLength(8);
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: false, waiting: 1, problem: expect.stringContaining('“Bad.pdf”') });
    expect((await namesIn(core)).files).toHaveLength(8);
    expect(core.real.get().backup.firstUnsavedChangeAt).not.toBeNull();
  }, 30_000);
});

describe('files missing from this device', () => {
  const loseFiles = async () => {
    indexedDB.deleteDatabase(`${app}-files`);
    return start();
  };
  it('stay in every new backup, stay in Drive, and can be brought back', async () => {
    const contents = randomBytes(5 * MB);
    const ref = await attach(await connected(), 'Scan', contents);
    await wait(await start());
    const core = await loseFiles();
    expect(await contentsOf(core, ref)).toBeNull();
    for (let made = 0; made < 9; made += 1) {
      await core.real.edit(write(`Note ${made}`));
      await wait(core);
    }
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: true, waiting: 0 });
    expect((await namesIn(core)).files).toEqual([ref.file]);
    expect(filesThere()).toHaveLength(1);
    expect(await core.drive.bringBack(ref)).toBeNull();
    expect(await contentsOf(core, ref)).toEqual(contents);
  }, 30_000);

  it('and not in Drive either are named, and the light stays yellow', async () => {
    const ref = await attach(await connected(), 'Scan', randomBytes(900));
    const core = await loseFiles();
    await wait(core);
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: false, waiting: 1, problem: expect.stringContaining('“Scan.pdf” can’t be found') });
    expect(core.real.get().backup.firstUnsavedChangeAt).not.toBeNull();
    expect(await core.drive.bringBack(ref)).toMatchObject({ isFault: true, words: expect.stringContaining('isn’t in Google Drive either') });
    const { missing } = await core.backups.prepare(core.real);
    expect(missing).toBe(1);
  }, 30_000);
});

describe('in one short moment', () => {
  it('a file attached while the backup is being made is never passed over', async () => {
    const core = await connected();
    await core.real.edit(write('First'));
    ahead += MINUTE;
    const all = core.fileStore.sent.all;
    let isDone = false;
    await attach(core, 'Early', randomBytes(300));
    core.fileStore.sent.all = async () => {
      const found = await all();
      // The last look before the data is read.
      if (!isDone && [...found.values()].some(({ isThere }) => isThere)) {
        isDone = true;
        await attach(core, 'Late', randomBytes(400));
      }
      return found;
    };
    await core.drive.look();
    expect(isDone).toBe(true);
    for (const _ of [1, 2]) await wait(core);
    expect(filesThere()).toHaveLength(2);
    const { files, notes: titles } = await namesIn(core);
    expect(files).toHaveLength(2);
    expect(titles).toContain('Late');
    for (const { text } of backupsThere()) {
      const opened = await core.backups.open(text);
      const wanted = filesIn(opened?.data.records ?? {}).size;
      const waiting = Number(backupsThere().find((file) => file.text === text)?.appProperties['waiting'] ?? 0);
      expect(Object.keys(opened?.files ?? {}).length + waiting).toBe(wanted);
    }
  }, 30_000);

  it('a file that is attached again just as it would be dropped is kept', async () => {
    const store = openFileStore(app);
    const again = () => store.add(fileOf('the same', 'a'), 'a');
    const { file } = await again();
    for (let turn = 0; turn < 12; turn += 1) {
      await store.clearUnused(new Set(), 0);
      const clearing = store.clearUnused(new Set(), 8 * DAY);
      for (let i = 0; i < turn; i += 1) await new Promise((resolve) => setImmediate(resolve));
      await Promise.all([again(), clearing]);
      expect(String(Buffer.from(await store.piece(file, 0)))).toBe('the same');
      expect((await store.sizes()).get(file)).toBe(8);
    }
  });
});

describe('storage that stops answering', () => {
  it('ends the backup with what to do, and holds up nothing', async () => {
    const core = await connected();
    await core.real.edit(write('First'));
    ahead += MINUTE;
    vi.stubGlobal('setInterval', realInterval);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const put = IDBObjectStore.prototype.put;
    let isStuck = true;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...value) {
      // A request that never ends.
      if (isStuck && this.name === 'settings') return Object.assign(Object.create(IDBRequest.prototype) as IDBRequest<IDBValidKey>, { addEventListener() {}, removeEventListener() {} });
      return put.apply(this, value);
    });
    const looking = core.drive.look();
    await vi.waitFor(() => expect(core.drive.isBusy()).toBe(true));
    for (let second = 0; second < 40; second += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    await looking;
    vi.useRealTimers();
    expect(core.drive.isBusy()).toBe(false);
    // Only undo, which ends by itself.
    expect(core.hold()).toBe('undo');
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: false, problem: expect.stringContaining('has stopped saving') });
    isStuck = false;
    spy.mockRestore();
  }, 30_000);
});

describe('small print', () => {
  it('goes on from what Google confirmed, even if the browser isn’t shown how much has arrived', async () => {
    const core = await connected('open');
    google.hidesRange = true;
    const contents = randomBytes(13 * MB);
    await attach(core, 'Film', contents);
    ahead += MINUTE;
    const fetching = google.fetch;
    let parts = 0;
    vi.stubGlobal('fetch', async (address: string, options: RequestInit) => {
      if (address.includes('upload_id') && (parts += 1) === 3) throw new TypeError('cut');
      return fetching(address, options);
    });
    await core.drive.look();
    expect(core.drive.state.get().isBackedUp).toBe(false);
    await wait(core);
    expect(core.drive.state.get().isBackedUp).toBe(true);
    expect(google.sessions.size).toBe(1);
    // Four parts, the one that was cut, and one question about how far it was.
    expect(parts).toBe(6);
    expect(filesThere()[0]?.bytes.equals(contents)).toBe(true);
  }, 30_000);

  it('a file that doesn’t fit leaves nothing behind', async () => {
    const store = openFileStore(app);
    const put = IDBObjectStore.prototype.put;
    let pieces = 0;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...value) {
      if (this.name === 'pieces' && (pieces += 1) === 2) throw new DOMException('full', 'QuotaExceededError');
      return put.apply(this, value);
    });
    await expect(store.add(fileOf(randomBytes(9 * MB), 'big'), 'big')).rejects.toThrow('full');
    spy.mockRestore();
    const database = await openDB(`${app}-files`);
    expect(await database.count('pieces')).toBe(0);
    expect(await database.count('files')).toBe(0);
    database.close();
  });

  it('an app that changes to locked files never loses sight of the open one', async () => {
    const core = await connected('open');
    const ref = await attach(core, 'Manual', randomBytes(9 * MB));
    await wait(core);
    const changed = await start('locked');
    await changed.real.edit(write('Later'));
    google.cutParts = 1;
    await wait(changed);
    await changed.real.edit(write('Later still'));
    await wait(changed);
    for (const { text } of backupsThere()) expect(Object.keys((await changed.backups.open(text))?.files ?? {})).toEqual([ref.file]);
    await wait(changed);
    expect(changed.drive.state.get().isBackedUp).toBe(true);
    expect(filesThere()).toHaveLength(2);
  }, 30_000);

  it('a backup with files says that an older app can’t open it, however small', async () => {
    const core = await connected();
    await attach(core, 'a', 'a');
    await wait(core);
    expect(JSON.parse(backupsThere()[0]?.text ?? '')).toMatchObject({ fileVersion: 2 });
    const text = await seal(app, { files: {} }, null);
    expect(JSON.parse(text)).toMatchObject({ fileVersion: 2 });
    expect(JSON.parse(await seal(app, {}, null))).toMatchObject({ fileVersion: 1 });
  });

  it('the app starts even if the place for files can’t be opened', async () => {
    const opening = indexedDB.open.bind(indexedDB);
    const spy = vi.spyOn(indexedDB, 'open').mockImplementation((name, version) => {
      if (name.endsWith('-files')) throw new DOMException('broken', 'UnknownError');
      return opening(name, version);
    });
    const core = await start();
    expect(await core.real.edit(write('Still works'))).toBeNull();
    spy.mockRestore();
    expect((await attach(core, 'Now', 'again')).size).toBe(5);
  });
});

const loseFile = async (file: string) => {
  const database = await openDB(`${app}-files`);
  await database.delete('files', file);
  await database.delete('pieces', [file, 0]);
  database.close();
};
/** Google's answer to whatever `isFor` picks. */
function answerWith(status: number, isFor: (address: string, options: RequestInit) => boolean): void {
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', async (address: string, options: RequestInit) => (isFor(address, options) ? new Response('{}', { status }) : real(address, options)));
}
async function idle(core: Ready): Promise<void> {
  await vi.waitFor(() => expect(core.drive.state.get().step).toBeNull(), { timeout: 20_000 });
}
async function withRollback(core: Ready): Promise<void> {
  const document = { ...core.real.get().data, savedBy: '0.9.0', revision: 1, backup: core.real.get().backup };
  const rollback = await openRollback(app);
  await rollback.put('copy', { madeAt: now(), toFormats: document.formats, document }, 'latest');
  rollback.close();
}

describe('one thing that is wrong', () => {
  it('such as an old backup that Google won’t hand over, doesn’t stop new ones', async () => {
    let core = await connected();
    await attach(core, 'First', randomBytes(900));
    await wait(core);
    const old = backupsThere()[0]?.id ?? '';
    const lost = await attach(core, 'Lost', randomBytes(900));
    await loseFile(lost.file);
    answerWith(403, (address) => address.includes(`${old}?alt=media`));
    core = await start();
    await core.real.edit(write('Later'));
    await wait(core);
    await idle(core);
    expect(backupsThere().length).toBeGreaterThan(1);
    expect((await core.drive.list()).backups.length).toBeGreaterThan(1);
  }, 30_000);

  it.each([[false], [true]])('such as a place for files that can’t be opened, doesn’t stop the notes, with a file attached: %s', async (hasFile) => {
    let core = await connected();
    if (hasFile) await attach(core, 'Film', randomBytes(900));
    const open = indexedDB.open.bind(indexedDB);
    vi.spyOn(indexedDB, 'open').mockImplementation((name, version) => {
      if (name.endsWith('-files')) throw new DOMException('broken', 'UnknownError');
      return open(name, version);
    });
    core = await start();
    await core.real.edit(write('Plain'));
    await wait(core);
    await idle(core);
    const [made] = backupsThere();
    expect(Object.keys((await core.backups.open(made?.text ?? ''))?.data.records['notes'] ?? {})).toContain('Plain');
    expect((await core.drive.list()).backups[0]?.waiting).toBe(hasFile ? 1 : 0);
    expect(core.drive.state.get().isBackedUp).toBe(!hasFile);
  }, 30_000);

  it('such as a place for files that stays broken for days, doesn’t cost the way back to a file', async () => {
    let core = await connected();
    const contents = randomBytes(3 * MB);
    const ref = await attach(core, 'Film', contents);
    await wait(core);
    await idle(core);
    const nextDay = async (title: string) => {
      ahead += DAY;
      google.skip(DAY);
      await signIn(core);
      core = await start();
      await core.real.edit(write(title));
      await wait(core);
      await idle(core);
    };
    const open = indexedDB.open.bind(indexedDB);
    const spy = vi.spyOn(indexedDB, 'open').mockImplementation((name, version) => {
      if (name.endsWith('-files')) throw new DOMException('broken', 'UnknownError');
      return open(name, version);
    });
    for (let day = 0; day < 9; day += 1) await nextDay(`Day ${day}`);
    expect(core.drive.state.get().waiting).toBe(0);
    spy.mockRestore();
    indexedDB.deleteDatabase(`${app}-files`);
    for (let day = 9; day < 12; day += 1) await nextDay(`Day ${day}`);
    expect(await core.drive.bringBack(ref)).toBeNull();
    expect(await contentsOf(core, ref)).toEqual(contents);
  }, 60_000);

  it('such as a lost file whose only backup has an old passphrase, doesn’t cost that backup', async () => {
    let core = await connected();
    await attach(core, 'Film', randomBytes(3 * MB));
    await wait(core);
    await idle(core);
    const [only] = backupsThere();
    await core.backups.setPassphrase('another made up phrase');
    indexedDB.deleteDatabase(`${app}-files`);
    core = await start();
    for (const title of ['A', 'B', 'C']) await attach(core, title, randomBytes(300));
    for (let day = 0; day < 9; day += 1) {
      ahead += DAY;
      google.skip(DAY);
      await signIn(core);
      core = await start();
      await core.real.edit(write(`Day ${day}`));
      await wait(core);
      await idle(core);
    }
    expect(backupsThere().map(({ id }) => id)).toContain(only?.id);
  }, 60_000);

  it.each([[900], [9 * MB]])('such as an app that closed too soon, doesn’t cost an open file of %s bytes that was edited since', async (size) => {
    const core = await connected('open');
    await attach(core, 'Plan', randomBytes(size));
    ahead += MINUTE;
    // It arrives, but the answer doesn’t get back.
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', async (address: string, options: RequestInit) => {
      const answer = await real(address, options);
      if (filesThere().length > 0) throw new TypeError('Cut');
      return answer;
    });
    await core.drive.look();
    await idle(core);
    vi.stubGlobal('fetch', real);
    const [edited] = filesThere();
    if (!edited) throw new Error('It never arrived');
    edited.bytes = Buffer.from('their own work');
    for (let tries = 0; tries < 3; tries += 1) {
      await wait(core, 6 * MINUTE);
      await idle(core);
    }
    expect(edited.trashed).toBe(false);
    expect(filesThere()).toHaveLength(2);
    expect(core.drive.state.get().isBackedUp).toBe(true);
  }, 30_000);

  it('such as a part that went missing without a word, doesn’t send empty ones for ever', async () => {
    const core = await connected('open');
    google.hidesRange = true;
    google.cutParts = 1;
    const contents = randomBytes(13 * MB);
    await attach(core, 'Film', contents);
    const real = globalThis.fetch;
    const ranges: string[] = [];
    vi.stubGlobal('fetch', async (address: string, options: RequestInit) => {
      if (!address.includes('upload_id')) return real(address, options);
      ranges.push(new Headers(options.headers).get('Content-Range') ?? '');
      if (ranges.length > 60) throw new TypeError('For ever');
      const answer = await real(address, options);
      return answer.status === 400 ? new Response('', { status: 308 }) : answer;
    });
    for (let tries = 0; tries < 4; tries += 1) {
      await wait(core, 6 * MINUTE);
      await idle(core);
    }
    expect(ranges.length).toBeLessThan(20);
    expect(filesThere().map(({ bytes }) => bytes.equals(contents))).toEqual([true]);
    expect(core.drive.state.get().isBackedUp).toBe(true);
  }, 60_000);
});

describe('a file that only the rollback copy uses', () => {
  async function onlyThere(size: number): Promise<[Ready, FileRef]> {
    const core = await connected();
    const ref = await attach(core, 'Old', randomBytes(size));
    await withRollback(core);
    await core.real.edit(remove('Old'));
    return [await start(), ref];
  }
  const isNamed = async (core: Ready, ref: FileRef) => {
    const [copy] = google.in(app, 'rollback');
    const id = (await core.backups.open(copy?.text ?? ''))?.files?.[ref.file]?.id;
    return filesThere().some((file) => file.id === id);
  };

  it('stays in Drive until the copy there names it', async () => {
    const [core, ref] = await onlyThere(9 * MB);
    let refusals = 1;
    // The second copy itself, once.
    answerWith(503, (address, options) => filesThere().length > 0 && refusals > 0 && address.includes('/upload/') && options.method === 'POST' && (refusals -= 1) === 0);
    for (let tries = 0; tries < 5; tries += 1) {
      await core.real.edit(write(`Note ${tries}`));
      await wait(core, 6 * MINUTE);
      await idle(core);
    }
    expect(refusals).toBe(0);
    expect(google.in(app, 'rollback').map(({ appProperties }) => appProperties['waiting'])).toEqual([undefined]);
    expect(await isNamed(core, ref)).toBe(true);
  }, 60_000);

  it('goes there even while one of today’s files is stuck', async () => {
    const [core, ref] = await onlyThere(9 * MB);
    const lost = await attach(core, 'Lost', randomBytes(900));
    await loseFile(lost.file);
    for (let tries = 0; tries < 5; tries += 1) {
      await wait(core, 2 * MINUTE);
      await idle(core);
    }
    expect(await isNamed(core, ref)).toBe(true);
  }, 60_000);

  it('makes way for a tap', async () => {
    const [core] = await onlyThere(30 * MB);
    const looking = wait(core);
    await vi.waitFor(() => expect(google.asked.filter((asked) => asked.startsWith('PUT ')).length).toBeGreaterThan(1), { timeout: 20_000, interval: 1 });
    await core.drive.list();
    expect(filesThere()).toHaveLength(0);
    await looking;
    await wait(core);
    await idle(core);
    expect(filesThere()).toHaveLength(1);
  }, 60_000);
});

describe('a rollback copy', () => {
  it('that went up before its files is sent again once they are there', async () => {
    const core = await connected();
    const ref = await attach(core, 'Film', randomBytes(9 * MB));
    await withRollback(core);
    const again = await start();
    await wait(again);
    await wait(again);
    const copies = google.in(app, 'rollback');
    expect(copies.map(({ appProperties }) => appProperties['waiting'])).toEqual([undefined]);
    expect(Object.keys((await again.backups.open(copies[0]?.text ?? ''))?.files ?? {})).toEqual([ref.file]);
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
    expect((await store.sizes()).size).toBe(2);
    await store.clearUnused(new Set([used.file, unused.file]), 6.5 * DAY);
    await store.clearUnused(inUse, 7 * DAY);
    expect((await store.sizes()).size).toBe(2);
    await store.clearUnused(inUse, 14 * DAY);
    expect([...(await store.sizes()).keys()]).toEqual([used.file]);
  });
});

describe('clearing out of Google Drive', () => {
  // It is done only while there is a pass, which then often comes from a backup.
  beforeEach(() => { passLasts = '360000000'; });
  /** Takes every backup that isn't the newest out of Drive, as time does. */
  const dropOld = () => { for (const file of backupsThere().slice(0, -1)) file.trashed = true; };
  const days = async (core: Ready, count: number) => { for (let day = 0; day < count; day += 1) await wait(core, DAY); };
  /** One file that no item and no backup uses any more. */
  async function unused(files: 'locked' | 'open' = 'locked') {
    const core = await connected(files);
    const contents = randomBytes(5000);
    const ref = await attach(core, 'Scan', contents);
    await wait(core);
    const document = core.real.get().data.records;
    await core.real.edit(remove('Scan'));
    await wait(core);
    return { core, ref, contents, document };
  }

  it('bins a file only once nothing here has used it for a week, and then no backup for another', async () => {
    const { core } = await unused();
    await days(core, 20);
    // The first backup still has it.
    expect(filesThere()).toHaveLength(1);
    dropOld();
    await days(core, 6);
    expect(filesThere()).toHaveLength(1);
    await days(core, 3);
    expect(filesThere()).toHaveLength(0);
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: true, problem: null });
    // In the bin, not gone.
    expect([...google.files.values()].filter(({ appProperties, trashed }) => appProperties['role'] === 'file' && trashed)).toHaveLength(1);
  });

  it('reads no backup again while the one that needs it is there', async () => {
    const { core } = await unused();
    await days(core, 9);
    google.asked.length = 0;
    await days(core, 3);
    expect(google.asked.filter((asked) => /^GET .*files\/\w/.test(asked))).toEqual([]);
  });

  it('keeps what an item uses, also one that came back in the last week', async () => {
    const { core, document } = await unused();
    dropOld();
    await days(core, 12);
    expect(filesThere()).toHaveLength(1);
    await core.real.edit(() => document);
    await days(core, 30);
    expect(filesThere()).toHaveLength(1);
  });

  it('takes a file back out of the bin when it is needed after all, also if this device has lost it', async () => {
    const { core, ref, contents, document } = await unused();
    dropOld();
    await days(core, 20);
    expect(filesThere()).toHaveLength(0);
    await core.fileStore.drop(ref.file);
    await core.real.edit(() => document);
    await wait(core);
    expect(filesThere()).toHaveLength(1);
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: true, waiting: 0, problem: null });
    expect(await core.drive.bringBack(ref)).toBeNull();
    expect((await contentsOf(core, ref))?.equals(contents)).toBe(true);
  });

  it('sends it again if it is gone from the bin too', async () => {
    const { core, document } = await unused();
    dropOld();
    await days(core, 20);
    for (const file of [...google.files.values()]) if (file.appProperties['role'] === 'file') google.files.delete(file.id);
    await core.real.edit(() => document);
    await wait(core);
    expect(filesThere()).toHaveLength(1);
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: true, waiting: 0, problem: null });
  });

  it.each([['a backup that can’t be read', 'another passphrase'], ['a rollback copy that can’t be read', 'damaged']])('keeps everything that %s may need', async (_what, why) => {
    const { core } = await unused();
    google.skip(DAY);
    google.put({ appProperties: { app, role: why === 'damaged' ? 'rollback' : 'backup', device: 'another-device', kind: 'iPad', uses: '1' }, text: 'nobody can read this' });
    dropOld();
    for (const file of google.in(app, 'rollback')) file.trashed = false;
    for (const file of google.files.values()) if (file.appProperties['device'] === 'another-device') file.trashed = false;
    await days(core, 40);
    expect(filesThere()).toHaveLength(1);
  });

  it('leaves alone what somebody has edited, and what another device sent', async () => {
    const { core } = await unused('open');
    const [mine] = filesThere();
    if (!mine) throw new Error('Nothing sent');
    mine.bytes = Buffer.from('edited by hand');
    google.put({ appProperties: { app, role: 'file', device: 'another-device', was: 'x' }, text: 'theirs' });
    dropOld();
    await days(core, 40);
    expect(filesThere()).toHaveLength(2);
  });

  it('waits for another day if a backup came in while it was looking', async () => {
    const { core } = await unused();
    dropOld();
    await days(core, 14);
    expect(filesThere()).toHaveLength(1);
    let lists = 0;
    vi.stubGlobal('fetch', (address: string, options: RequestInit) => {
      if (/\/files\?q=/.test(address) && (lists += 1) === 2) google.put({ appProperties: { app, role: 'backup', device: 'another-device', kind: 'iPad', uses: '1' }, text: 'nobody can read this' });
      return google.fetch(address, options);
    });
    await days(core, 1);
    expect(lists).toBeGreaterThanOrEqual(2);
    await days(core, 20);
    expect(filesThere()).toHaveLength(1);
  });

  it('goes on backing up when Google won’t take one out of the bin, and sends it again', async () => {
    const { core, document } = await unused();
    dropOld();
    await days(core, 20);
    expect(filesThere()).toHaveLength(0);
    vi.stubGlobal('fetch', async (address: string, options: RequestInit) => (options.method === 'PATCH' && String(options.body) === '{"trashed":false}' ? new Response('{}', { status: 403 }) : google.fetch(address, options)));
    await core.real.edit(() => document);
    await wait(core);
    expect(filesThere()).toHaveLength(1);
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: true, waiting: 0, problem: null });
    expect((await core.drive.list()).backups.length).toBeGreaterThan(0);
  });

  it('keeps a file that was sent again after the backup that can’t be read', async () => {
    const { core } = await unused('open');
    await core.real.edit(write('Later'));
    for (const file of backupsThere()) file.trashed = true;
    google.put({ appProperties: { app, role: 'backup', device: 'another-device', kind: 'iPad', uses: '1' }, text: 'nobody can read this', createdTime: '2020-01-01T00:00:00Z' });
    await days(core, 40);
    expect(filesThere()).toHaveLength(1);
  });

  it('bins it later if Google didn’t the first time', async () => {
    const { core } = await unused();
    dropOld();
    await days(core, 13);
    vi.stubGlobal('fetch', async (address: string, options: RequestInit) => (options.method === 'PATCH' && String(options.body) === '{"trashed":true}' ? new Response('{}', { status: 403 }) : google.fetch(address, options)));
    await days(core, 6);
    expect(filesThere()).toHaveLength(1);
    vi.stubGlobal('fetch', (address: string, options: RequestInit) => google.fetch(address, options));
    await days(core, 20);
    expect(filesThere()).toHaveLength(0);
  });

  it('keeps the key of a file in the bin while Google’s list still has it', async () => {
    const { core, ref, contents, document } = await unused();
    dropOld();
    await days(core, 13);
    const late = filesThere()[0];
    if (!late) throw new Error('The file should still be there');
    // Google's list goes on showing it, but a question about the file itself knows better.
    vi.stubGlobal('fetch', async (address: string, options: RequestInit) => {
      const isList = new URL(address).searchParams.has('q');
      const was = late.trashed;
      if (isList) late.trashed = false;
      try { return await google.fetch(address, options); } finally { if (isList) late.trashed = was; }
    });
    await days(core, 8);
    expect(late.trashed).toBe(true);
    await core.fileStore.drop(ref.file);
    await core.real.edit(() => document);
    await wait(core);
    expect(late.trashed).toBe(false);
    expect(await core.drive.bringBack(ref)).toBeNull();
    expect((await contentsOf(core, ref))?.equals(contents)).toBe(true);
  });

  it('never bins a file that belongs to another person', async () => {
    const { core } = await unused();
    dropOld();
    await days(core, 13);
    const [theirs] = filesThere();
    if (!theirs) throw new Error('The file should still be there');
    // Google's list can be behind, so the last look before it goes has to see it too.
    vi.stubGlobal('fetch', async (address: string, options: RequestInit) => {
      theirs.ownedByMe = new URL(address).searchParams.has('q');
      return google.fetch(address, options);
    });
    await days(core, 10);
    expect(theirs.trashed).toBe(false);
  });

  it('never offers what another person shared as a backup', async () => {
    const core = await connected();
    await core.real.edit(write('Mine'));
    await wait(core);
    const before = (await core.drive.list()).backups.length;
    google.put({ appProperties: { app, role: 'backup', device: 'their-device', kind: 'iPhone' }, text: 'theirs', ownedByMe: false });
    expect((await core.drive.list()).backups).toHaveLength(before);
  });
});
