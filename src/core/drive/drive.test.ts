// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Records } from '../domain';
import { createUpdates, startCore, type Core, type CoreParts, type Drive } from '../services';
import { openDatabase } from '../storage';
import { fails, notes, TEST_CONFIG, works } from '../testing';
import type { DrivePlugin } from '../services';
import { SHARED_FOLDER } from './googleDrive';
import { takeAnswer, type SignInAnswer } from './googleSignIn';
import { openDrive } from './openDrive';
import { createPretendGoogle, type PretendGoogle } from './pretendGoogle';

const PASSPHRASE = 'made up words for tests';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
let count = 0;
let app = '';
let google: PretendGoogle;
/** Where the page went. */
let left: string[] = [];
/** How far ahead of the real time the tests are. */
let ahead = 0;
let isFree = true;
const now = () => Date.now() + ahead;

beforeEach(() => {
  app = `drive-${(count += 1)}`;
  google = createPretendGoogle();
  left = [];
  ahead = 0;
  isFree = true;
  vi.stubGlobal('fetch', google.fetch);
  vi.stubGlobal('setInterval', () => 0);
  sessionStorage.clear();
  location.hash = '';
});
afterEach(() => vi.unstubAllGlobals());

/** The real one, but with the tests' clock, and without going anywhere. */
const plugin: DrivePlugin = {
  takeAnswer,
  open: (parts, answer) => openDrive({ ...parts, mayLeave: () => isFree, mayLeaveNow: (isScreenFree) => isFree || isScreenFree }, answer as SignInAnswer | null, { now, leaveFor: (address) => void left.push(address) }),
};
async function start(parts: Partial<CoreParts> = {}, name = app): Promise<Core & { drive: Drive }> {
  const core = await startCore({
    config: { ...TEST_CONFIG, repoName: name, drive: true, googleClientId: 'made-up' }, kinds: notes(), version: '1.0.0', drivePlugin: plugin,
    demo: () => ({}), isUnsavedScreen: () => false, updates: createUpdates(name, '1.0.0', () => false), ...parts,
  });
  if (!core.drive) throw new Error('No drive');
  return core as Core & { drive: Drive };
}
const write = (words: string) => (records: Records): Records => ({ ...records, notes: { ...records['notes'], [words]: { title: words } } });
const without = (words: string) => (records: Records): Records => ({ ...records, notes: Object.fromEntries(Object.entries(records['notes'] ?? {}).filter(([id]) => id !== words)) });

/** What Google adds to the address when it sends the user back. */
function comeBack(answer: Record<string, string>): void {
  const state = new URL(left.at(-1) ?? 'https://example.com').searchParams.get('state') ?? '';
  location.hash = `#${new URLSearchParams({ state, scope: 'https://www.googleapis.com/auth/drive.file', ...answer })}`;
}
const PASS = { access_token: 'good-pass', expires_in: '3600' };

/** A device with one note and a passphrase, signed in to Google. */
async function connected(parts: Partial<CoreParts> = {}) {
  const core = await start(parts);
  core.setSetup('done');
  await core.real.edit(write('First'));
  await core.backups.setPassphrase(PASSPHRASE);
  await core.drive.signIn();
  comeBack(PASS);
  return start(parts);
}
const backupsThere = () => google.in(app, 'backup');
/** Good backups that this device made on six earlier days. */
async function earlierDays() {
  const { deviceId = '' } = (await (await openDatabase(app)).get('settings', 'drive') as { deviceId?: string } | undefined) ?? {};
  const made = Array.from({ length: 6 }, (_, day) => {
    google.skip(DAY);
    return google.put({ name: `Day ${day}`, appProperties: { app, role: 'backup', device: deviceId }, text: 'x'.repeat(400) });
  });
  google.skip(DAY);
  return () => made.length && google.in(app, 'backup').filter(({ name }) => name.startsWith('Day ')).length;
}
const rollbacksThere = () => google.in(app, 'rollback');
/** Long enough after a change for the app to back it up. */
async function wait(drive: Drive, time = MINUTE): Promise<void> {
  ahead += time;
  await drive.look();
}

describe('signing in', () => {
  it('says so when the phone has lost the note of a sign-in, and never uses that answer', async () => {
    await (await start()).drive.signIn();
    comeBack(PASS);
    sessionStorage.clear();
    const { drive } = await start();
    expect(drive.state.get()).toMatchObject({ isOn: false, problem: expect.stringContaining('didn’t finish') });
    expect(location.hash).toBe('#/backup');
  });

  it('a phone that loses the note is sent to Google once, not over and over', async () => {
    await wait((await connected()).drive);
    const { drive, real } = await start();
    await real.edit(write('Second'));
    ahead += 2 * 60 * MINUTE;
    const before = left.length;
    await drive.look();
    expect(left).toHaveLength(before + 1);
    comeBack(PASS);
    sessionStorage.clear();
    const back = await start();
    expect(back.drive.state.get().needsUser).toBe(true);
    await wait(back.drive, 30 * MINUTE);
    expect(left).toHaveLength(before + 1);
  });

  it('asks only for the app’s own files, and comes back to the same screen without the pass in the address', async () => {
    location.hash = '#/restore';
    const core = await start();
    expect(await core.drive.signIn()).toBeNull();
    const query = new URL(left[0] ?? '').searchParams;
    expect(Object.fromEntries(query)).toMatchObject({ client_id: 'made-up', response_type: 'token', scope: 'https://www.googleapis.com/auth/drive.file', prompt: 'select_account' });
    comeBack(PASS);
    const back = await start();
    expect(location.hash).toBe('#/restore');
    expect(back.drive.state.get()).toMatchObject({ isOn: true, problem: null });
  });

  it('ignores an answer it didn’t ask for', async () => {
    location.hash = `#${new URLSearchParams({ state: 'someone-else', ...PASS })}`;
    expect((await start()).drive.state.get().isOn).toBe(false);
    expect(location.hash).not.toContain('good-pass');
  });

  it('never leaves when Google can’t be reached', async () => {
    google.fault = 'drop';
    expect(await (await start()).drive.signIn()).toContain('can’t be reached');
    expect(left).toEqual([]);
  });

  it.each([
    [{ error: 'access_denied' }, 'didn’t finish'],
    [{ ...PASS, scope: 'email' }, 'leave that box ticked'],
  ])('stays off after %j', async (answer, words) => {
    await (await start()).drive.signIn();
    comeBack(answer as Record<string, string>);
    const state = (await start()).drive.state.get();
    expect(state.isOn).toBe(false);
    expect(state.problem).toContain(words);
  });

  it('refuses another account, and sends nothing', async () => {
    const core = await connected();
    await wait(core.drive);
    expect(backupsThere()).toHaveLength(1);
    await core.real.edit(write('Second'));
    ahead += 2 * 60 * MINUTE;
    await core.drive.look();
    google.email = 'someone-else';
    comeBack(PASS);
    const other = await start();
    await wait(other.drive);
    expect(other.drive.state.get()).toMatchObject({ needsUser: true, problem: expect.stringContaining('Nothing was sent') });
    expect(backupsThere()).toHaveLength(1);
  });
});

describe('a pass that has run out', () => {
  async function lapsed() {
    const core = await connected();
    await wait(core.drive);
    left = [];
    await core.real.edit(write('Second'));
    ahead += 2 * 60 * MINUTE;
    return core;
  }

  it('is renewed without a question, but only when nothing is half done', async () => {
    const { drive } = await lapsed();
    isFree = false;
    await drive.look();
    expect(left).toEqual([]);
    expect(drive.state.get().needsUser).toBe(false);
    isFree = true;
    await drive.look();
    expect(new URL(left[0] ?? '').searchParams.get('prompt')).toBe('none');
    comeBack(PASS);
    const back = await start();
    await back.drive.look();
    expect(back.drive.state.get()).toMatchObject({ isBackedUp: true, needsUser: false });
    expect(back.real.get().backup.unsavedChanges).toBe(0);
  });

  it('is left alone while there is nothing to send', async () => {
    const core = await connected();
    await wait(core.drive);
    left = [];
    await wait(core.drive, 5 * 60 * MINUTE);
    expect(left).toEqual([]);
    expect(core.drive.state.get()).toMatchObject({ needsUser: false, shouldRemind: false });
  });

  it('asks the user once Google won’t renew it, and can be put off for a day', async () => {
    const { drive } = await lapsed();
    await drive.look();
    comeBack({ error: 'interaction_required' });
    const back = await start();
    await back.drive.look();
    expect(back.drive.state.get()).toMatchObject({ needsUser: true, shouldRemind: true });
    expect(left).toHaveLength(1);
    await back.drive.snooze();
    expect(back.drive.state.get().shouldRemind).toBe(false);
    await wait(back.drive, 25 * 60 * MINUTE);
    expect(back.drive.state.get().shouldRemind).toBe(true);
  });

  it('tries again soon after a time with no connection', async () => {
    const { drive } = await lapsed();
    google.fault = 'drop';
    await drive.look();
    google.fault = null;
    await drive.look();
    expect(left).toEqual([]);
    await wait(drive, 6_000);
    expect(left).toHaveLength(1);
  });

  it('waits its turn while another window reads its list', async () => {
    const core = await connected();
    await wait(core.drive);
    await core.real.edit(write('Second'));
    let free = () => {};
    const isFreeAgain = new Promise<void>((resolve) => { free = resolve; });
    const request = async (_: string, { ifAvailable }: { ifAvailable?: boolean }, run: (lock: unknown) => unknown) => {
      if (ifAvailable) return run(null);
      await isFreeAgain;
      return run({});
    };
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
    const end = core.drive.backUpNow();
    free();
    expect(await end).toBeNull();
    // One that never ends is said to be busy.
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: () => Promise.reject(new DOMException('Made up', 'TimeoutError')) } });
    expect(await core.drive.backUpNow()).toContain('busy in another window');
    Reflect.deleteProperty(navigator, 'locks');
  });

  it('is in the list as soon as it is made, also while Google’s own list lags behind', async () => {
    const core = await connected();
    google.listsAfter = 60 * MINUTE;
    await core.real.edit(write('Second'));
    expect(await core.drive.backUpNow()).toBeNull();
    const { backups } = await core.drive.list();
    expect(backups[0]).toMatchObject({ isFromHere: true, isSameAsHere: true });
  });

  describe('on a screen that needs Google', () => {
    it('is renewed once, back to the same screen, after saying why', async () => {
      const { drive } = await lapsed();
      location.hash = '#/restore/one';
      expect(drive.state.get()).toMatchObject({ notice: null });
      const end = drive.reconnect();
      await vi.waitFor(() => expect(drive.state.get()).toMatchObject({ notice: 'expired', hasPass: false }));
      expect(left).toEqual([]);
      expect(await end).toBe('leaving');
      expect(left).toHaveLength(1);
      comeBack({ error: 'interaction_required' });
      const back = await start();
      expect(location.hash).toBe('#/restore/one');
      expect(await back.drive.reconnect()).toBe('ask');
      expect(left).toHaveLength(1);
    });

    it('never leaves by itself while something is half done, also if that began during the pop-up', async () => {
      const { drive } = await lapsed();
      isFree = false;
      expect(await drive.reconnect()).toBe('ask');
      expect(drive.state.get().notice).toBeNull();
      isFree = true;
      const end = drive.reconnect();
      await vi.waitFor(() => expect(drive.state.get().notice).toBe('expired'));
      isFree = false;
      expect(await end).toBe('ask');
      expect(drive.state.get().notice).toBeNull();
      expect(left).toEqual([]);
      // It wasn't a try, so the next one still goes.
      isFree = true;
      expect(await drive.reconnect()).toBe('leaving');
    });

    it('stays if the user moves on to another screen during the pop-up, but not for a tap on the same one', async () => {
      const { drive } = await lapsed();
      isFree = false;
      location.hash = '#/restore';
      const end = drive.reconnect({ isScreenFree: true });
      await vi.waitFor(() => expect(drive.state.get().notice).toBe('expired'));
      location.hash = '#/setup';
      expect(await end).toBe('ask');
      expect(left).toEqual([]);
      location.hash = '#/restore';
      const next = drive.reconnect({ isScreenFree: true });
      await vi.waitFor(() => expect(drive.state.get().notice).toBe('expired'));
      location.hash = '#/restore/one';
      expect(await next).toBe('leaving');
    });

    it('asks the user if the device won’t note the try, or it could go round and round', async () => {
      const { drive } = await lapsed();
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new Error('Made up'); });
      expect(await drive.reconnect()).toBe('ask');
      expect(drive.state.get().notice).toBeNull();
      vi.restoreAllMocks();
      expect(left).toEqual([]);
    });

    it('stays where it is without a connection, and says so once', async () => {
      const { drive } = await lapsed();
      google.fault = 'drop';
      expect(await drive.reconnect({ isAgain: true })).toBe('offline');
      expect(drive.state.get().notice).toBeNull();
      expect(await drive.reconnect()).toBe('offline');
      expect(drive.state.get().notice).toBe('offline');
      google.fault = null;
      expect(await drive.reconnect({ isAgain: true })).toBe('leaving');
      expect(left).toHaveLength(1);
    });
  });

  it('makes the backup that was asked for once the user is back', async () => {
    const { drive } = await lapsed();
    expect(await drive.backUpNow()).toBeNull();
    comeBack(PASS);
    const back = await start();
    expect(back.drive.state.get().wasInterrupted).toBe(false);
    await back.drive.look();
    expect(back.drive.state.get().isBackedUp).toBe(true);
  });

  it('is noticed when Google refuses it early', async () => {
    const core = await connected();
    google.tokens.clear();
    await wait(core.drive);
    expect(backupsThere()).toHaveLength(0);
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: false });
  });
});

describe('backing up', () => {
  it('waits for a run of changes to end, locks it, and turns the light green', async () => {
    const core = await connected();
    await core.drive.look();
    expect(backupsThere()).toHaveLength(0);
    await wait(core.drive);
    const [made] = backupsThere();
    expect(made?.name).toMatch(new RegExp(`^${app}-\\d{4}-\\d\\d-\\d\\d-\\d{4}-\\w+\\.backup$`));
    expect(made?.text).not.toContain('First');
    expect(core.real.get().backup).toMatchObject({ unsavedChanges: 0, firstUnsavedChangeAt: null });
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: true, step: null, problem: null });
    expect((await core.backups.open(made?.text ?? ''))?.data).toEqual(core.real.get().data);
    await wait(core.drive);
    expect(backupsThere()).toHaveLength(1);
  });

  it('puts everything in the app’s folder, inside the one that all the apps share', async () => {
    const elsewhere = google.put({ name: SHARED_FOLDER, appProperties: { app: SHARED_FOLDER, role: 'folder' } });
    await wait((await connected()).drive);
    const [folder] = google.in(app, 'folder');
    expect(folder).toMatchObject({ name: 'Demo App', parents: [elsewhere.id] });
    expect(backupsThere()[0]?.parents).toEqual([folder?.id]);
    expect(google.in(SHARED_FOLDER, 'folder')).toHaveLength(1);
  });

  it('makes its folder again after the user has binned it', async () => {
    const core = await connected();
    await wait(core.drive);
    for (const file of google.files.values()) file.trashed = true;
    await core.real.edit(write('Second'));
    await wait(core.drive);
    expect(backupsThere()[0]?.parents).toEqual([google.in(app, 'folder')[0]?.id]);
    expect(google.in(app, 'folder')[0]?.parents).toEqual([google.in(SHARED_FOLDER, 'folder')[0]?.id]);
  });

  it('keeps changes made during the upload for the next one', async () => {
    const core = await connected();
    const sending = google.fetch;
    let hasEdited = false;
    vi.stubGlobal('fetch', async (address: string, options: RequestInit) => {
      if (address.includes('/upload/') && !hasEdited) {
        hasEdited = true;
        await core.real.edit(write('Meanwhile'));
      }
      return sending(address, options);
    });
    await wait(core.drive);
    expect(core.real.get().backup.unsavedChanges).toBe(1);
    expect(core.drive.state.get().isBackedUp).toBe(false);
    await wait(core.drive);
    expect((await core.backups.open(google.in(app, 'backup').at(-1)?.text ?? ''))?.data.records['notes']).toHaveProperty('Meanwhile');
  });

  it('keeps the newest seven from this device, and bins nothing of another device or app', async () => {
    const own = (name: string) => ({ app: name, role: 'backup', device: 'another-device' });
    const kept = [google.put({ appProperties: own(app) }), google.put({ appProperties: own('muz-portfolio') })];
    const core = await connected();
    for (let made = 0; made < 9; made += 1) {
      await core.real.edit(write(`Note ${made}`));
      expect(await core.drive.backUpNow()).toBeNull();
    }
    expect(backupsThere().filter(({ appProperties }) => appProperties['device'] !== 'another-device')).toHaveLength(7);
    expect(kept.every(({ trashed }) => !trashed)).toBe(true);
  });

  it('counts nothing that didn’t arrive whole, and keeps the last good one', async () => {
    const core = await connected();
    await wait(core.drive);
    const [good] = backupsThere();
    await core.real.edit(write('Second'));
    google.garble = (text) => text.slice(0, -5);
    await wait(core.drive);
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: false, problem: expect.stringContaining('whole') });
    expect(core.real.get().backup.unsavedChanges).toBe(1);
    expect(good?.trashed).toBe(false);
  });

  it('starts again by itself after the app closed part way, and says so only if that takes a while', async () => {
    const core = await connected();
    google.fault = 'drop';
    await wait(core.drive);
    google.fault = null;
    const again = await start();
    // Google says who it is before anything is marked as begun, so cut it off later than that.
    expect(again.drive.state.get().isBackedUp).toBe(false);
    const sending = google.fetch;
    vi.stubGlobal('fetch', (address: string, options: RequestInit) => (address.includes('/upload/') ? Promise.reject(new TypeError('Load failed')) : sending(address, options)));
    await again.drive.look();
    vi.stubGlobal('fetch', sending);
    const reopened = await start();
    expect(reopened.drive.state.get().wasInterrupted).toBe(false);
    vi.stubGlobal('fetch', (address: string, options: RequestInit) => (address.includes('/upload/') ? Promise.reject(new TypeError('Load failed')) : sending(address, options)));
    await wait(reopened.drive, 21_000);
    expect(reopened.drive.state.get().wasInterrupted).toBe(true);
    vi.stubGlobal('fetch', sending);
    ahead += MINUTE;
    await reopened.drive.look();
    expect(reopened.drive.state.get()).toMatchObject({ wasInterrupted: false, isBackedUp: true });
    expect(backupsThere()).toHaveLength(1);
  });

  it('goes to Google just to look for another device’s backup only now and then, and only once there has been one', async () => {
    await wait((await connected()).drive);
    const open = async (time: number) => {
      ahead += time;
      const { drive } = await start();
      const before = left.length;
      await drive.look();
      const isSent = left.length > before;
      if (isSent) {
        comeBack(PASS);
        await (await start()).drive.look();
      }
      return isSent;
    };
    expect(await open(5 * 60 * MINUTE)).toBe(false);
    google.put({ appProperties: { app, role: 'backup', device: 'another-device', kind: 'iPad' }, createdTime: new Date(now()).toISOString() });
    await (await start()).drive.signIn();
    comeBack(PASS);
    const { drive } = await start();
    await drive.look();
    expect(drive.state.get().newer).toMatchObject({ device: 'iPad' });
    expect(await open(2 * 60 * MINUTE)).toBe(false);
    expect(await open(3 * 60 * MINUTE)).toBe(true);
    expect(await open(2 * 60 * MINUTE)).toBe(false);
  });

  it('a restore adds nothing when what it brings back is there already, and the list says which backup is which', async () => {
    const core = await connected();
    await wait(core.drive);
    await core.real.edit(write('Phone only'));
    await wait(core.drive);
    const [first, second] = backupsThere();
    const other = google.put({ appProperties: { app, role: 'backup', device: 'another-device', kind: 'iPad' } });
    const restore = async (file: typeof first) => {
      const opened = await core.backups.open(file?.text ?? '');
      if (opened) await core.backups.restore(core.real, opened);
      await wait(core.drive);
    };
    for (let tried = 0; tried < 3; tried += 1) {
      await restore(first);
      expect(core.real.get().backup.firstUnsavedChangeAt).toBeNull();
      await restore(second);
    }
    await restore(first);
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: true, problem: null });
    expect(backupsThere()).toEqual([first, second, other]);
    expect((await core.drive.list()).backups).toMatchObject([
      { id: other.id, isFromHere: false, counts: null, isSameAsHere: false },
      { id: second?.id, counts: { notes: 2 }, isSameAsHere: false, restoredAt: expect.any(Number), keptAs: 'newest' },
      { id: first?.id, counts: { notes: 1 }, isSameAsHere: true },
    ]);
    // Google can read this part of a file.
    expect(second?.appProperties['note']).toMatch(/^[\w+/=]{40,}$/);
    // A backup locked with the old passphrase isn't the same as one with the new.
    await core.backups.setPassphrase('other words for tests');
    await core.real.edit(write('Phone only'));
    await core.real.edit(without('Phone only'));
    await wait(core.drive);
    expect(backupsThere()).toHaveLength(4);
  });

  it('a restore still makes a backup when the one it matches is gone from Drive', async () => {
    const core = await connected();
    await wait(core.drive);
    const [first] = backupsThere();
    const opened = await core.backups.open(first?.text ?? '');
    if (!first || !opened) throw new Error('No backup');
    first.trashed = true;
    await core.backups.restore(core.real, opened);
    await wait(core.drive);
    expect(backupsThere()).toHaveLength(1);
  });

  it('sends one that is too big for a single request in parts, and carries on after a cut', async () => {
    const core = await connected();
    // Random, so that it doesn't shrink.
    const words = Array.from({ length: 130 }, () => Buffer.from(crypto.getRandomValues(new Uint8Array(48_000))).toString('base64')).join('');
    await core.real.edit(write(words));
    google.cutParts = 2;
    await wait(core.drive);
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: true, problem: null });
    expect(google.biggest).toBeLessThanOrEqual(4 * 1024 * 1024);
    const { backups: [copy] } = await core.drive.list();
    const opened = copy && (await core.backups.open(await core.drive.read(copy)));
    expect(Object.keys(opened?.data.records['notes'] ?? {})).toContain(words);
  }, 20_000);

  it.each([
    [{ status: 403, body: 'storageQuotaExceeded' }, 'is full'],
    [{ status: 503, body: '' }, 'is busy'],
    [{ status: 403, body: 'no' }, 'refused'],
  ])('says what went wrong for %j, and doesn’t hammer Google', async (fault, words) => {
    const core = await connected();
    google.fault = fault;
    await wait(core.drive);
    expect(core.drive.state.get().problem).toContain(words);
    const asked = google.asked.length;
    await wait(core.drive, 10_000);
    expect(google.asked).toHaveLength(asked);
    google.fault = null;
    await wait(core.drive, 6 * MINUTE);
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: true, problem: null });
  });

  it('never trusts the device about being offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await wait((await connected()).drive);
    expect(backupsThere()).toHaveLength(1);
  });

  it('never sends what is older than another window has saved', async () => {
    const [one, other] = [await connected(), await start()];
    await other.real.edit(write('Newer'));
    await wait(one.drive);
    expect(backupsThere()).toHaveLength(0);
    expect(one.drive.state.get().problem).toContain('another window');
  });

  it('never puts an empty backup in place of data it can’t read', async () => {
    const core = await connected();
    await wait(core.drive);
    const database = await openDatabase(app);
    const document = await database.get('data', 'current');
    await database.put('data', { ...document, records: { notes: { n: { title: 5 } } } } as never, 'current');
    const damaged = await start();
    expect(damaged.damage.get()).not.toBeNull();
    // What is there can still be brought back.
    expect((await damaged.drive.list()).backups).toMatchObject([{ isFromHere: true }]);
    await damaged.backups.prepare(damaged.real);
    await wait(damaged.drive, 5 * MINUTE);
    // Not even tried.
    expect(damaged.drive.state.get().problem).toBeNull();
    expect(backupsThere()).toHaveLength(1);
    expect(google.asked.filter((asked) => asked.startsWith('POST /upload'))).toHaveLength(1);
  });

  it('stops after disconnecting, and leaves what is in Drive', async () => {
    const core = await connected();
    await wait(core.drive);
    await core.drive.disconnect();
    await core.real.edit(write('Second'));
    await wait(core.drive);
    expect(backupsThere()).toHaveLength(1);
    expect((await start()).drive.state.get()).toMatchObject({ isOn: false, email: null, lastBackupAt: null });
  });
});

describe('which old backups are kept', () => {
  it('a day of deletions one at a time leaves earlier days, and the fullest of today', async () => {
    const core = await connected();
    for (let note = 0; note < 8; note += 1) await core.real.edit(write(`A longer made-up note, number ${note}`));
    await wait(core.drive);
    const [full] = backupsThere();
    const left = await earlierDays();
    for (let note = 0; note < 8; note += 1) {
      await core.real.edit(without(`A longer made-up note, number ${note}`));
      await wait(core.drive);
    }
    expect(left()).toBe(5);
    expect(backupsThere()).toHaveLength(7);
    // Of the newest day only, so the one before the earlier days has gone.
    expect(full?.trashed).toBe(true);
  });

  it('lost answers leave no more than one copy of the same data', async () => {
    const core = await connected();
    await wait(core.drive);
    const left = await earlierDays();
    const before = backupsThere().length;
    await core.real.edit(write('Second'));
    google.loseAnswers = 1;
    await wait(core.drive);
    expect(core.drive.state.get().isBackedUp).toBe(false);
    await wait(core.drive);
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: true, problem: null });
    expect(core.real.get().backup.unsavedChanges).toBe(0);
    expect(backupsThere().length).toBeLessThanOrEqual(before + 1);
    expect(google.asked.filter((asked) => asked.startsWith('POST /upload'))).toHaveLength(2);
    expect(left()).toBeGreaterThanOrEqual(5);
  });

  it('answers lost over and over, with new data each time, can’t push out earlier days', async () => {
    const core = await connected();
    await wait(core.drive);
    const left = await earlierDays();
    google.loseAnswers = 7;
    for (let tried = 0; tried < 8; tried += 1) {
      await core.real.edit(write(`Try ${tried}`));
      await wait(core.drive);
    }
    expect(core.drive.state.get().isBackedUp).toBe(true);
    expect(left()).toBeGreaterThanOrEqual(5);
  });

  it('a rollback copy whose answer was lost isn’t sent twice', async () => {
    await wait((await connected()).drive);
    const updated = await start({ kinds: notes(works), version: '1.1.0' });
    google.loseAnswers = 1;
    await wait(updated.drive);
    await wait(updated.drive);
    expect(rollbacksThere()).toHaveLength(1);
    expect(updated.drive.state.get().problem).toBeNull();
  });

  it('damaged uploads are binned, never listed, and push nothing out', async () => {
    const core = await connected();
    await wait(core.drive);
    const left = await earlierDays();
    const before = backupsThere().length;
    google.garble = (text) => text.slice(0, -5);
    await core.real.edit(write('Second'));
    for (let tried = 0; tried < 7; tried += 1) await wait(core.drive, 6 * MINUTE);
    expect(backupsThere()).toHaveLength(before);
    expect((await core.drive.list()).backups).toHaveLength(before);
    google.garble = (text) => text;
    await wait(core.drive, 6 * MINUTE);
    expect(core.drive.state.get().isBackedUp).toBe(true);
    expect(left()).toBeGreaterThanOrEqual(5);
  });

  it('a file is read back when Google doesn’t say what it adds up to', async () => {
    const core = await connected();
    google.hidesSums = true;
    await wait(core.drive);
    expect(core.drive.state.get().isBackedUp).toBe(true);
    google.garble = (text) => text.slice(0, -5);
    await core.real.edit(write('Second'));
    await wait(core.drive);
    expect(core.drive.state.get().isBackedUp).toBe(false);
    expect(backupsThere()).toHaveLength(1);
  });

  it('a wrong restore never costs the good backup from just before it', async () => {
    const core = await connected();
    await wait(core.drive);
    const older = await core.backups.open(backupsThere()[0]?.text ?? '');
    await core.real.edit(without('First'));
    await core.real.edit(write('A'));
    await wait(core.drive);
    const good = backupsThere().at(-1);
    await earlierDays();
    if (!older) throw new Error('No backup');
    for (let tried = 0; tried < 5; tried += 1) {
      await core.backups.restore(core.real, older);
      await core.real.edit(write(`A much longer note than any before it, number ${tried}`));
      await wait(core.drive);
    }
    expect(good?.trashed).toBe(false);
    // The first three from before a restore that day, on top of the seven. Each keeps the date that Restore gave.
    expect(backupsThere()).toHaveLength(10);
    const { backups } = await core.drive.list();
    expect(backups.filter(({ keptAs }) => keptAs === 'restore')).toHaveLength(3);
  });

  it.each(['/generateIds', '/upload/'])('nor the one that was still on its way when the restore was made, at %s', async (place) => {
    const core = await connected();
    await wait(core.drive);
    const older = await core.backups.open(backupsThere()[0]?.text ?? '');
    if (!older) throw new Error('No backup');
    await earlierDays();
    await core.real.edit(write('Good'));
    const sending = google.fetch;
    let isRestored = false;
    vi.stubGlobal('fetch', async (address: string, options: RequestInit) => {
      if (address.includes(place) && !isRestored) {
        isRestored = true;
        await core.backups.restore(core.real, older);
      }
      return sending(address, options);
    });
    await wait(core.drive);
    const good = backupsThere().at(-1);
    for (let tried = 0; tried < 8; tried += 1) {
      await core.real.edit(write(`A much longer note than any before it, number ${tried}`));
      await wait(core.drive);
    }
    expect(isRestored).toBe(true);
    expect(good?.trashed).toBe(false);
  });

  it('those from before a restore give up their places after a week', async () => {
    const core = await connected();
    await wait(core.drive);
    const older = await core.backups.open(backupsThere()[0]?.text ?? '');
    if (!older) throw new Error('No backup');
    const early = [...backupsThere()];
    for (let tried = 0; tried < 3; tried += 1) {
      await core.backups.restore(core.real, older);
      await core.real.edit(write(`Try ${tried}`));
      await wait(core.drive);
      early.push(...backupsThere().slice(-1));
    }
    for (let day = 0; day < 10; day += 1) {
      google.skip(DAY);
      ahead += DAY;
      await core.drive.signIn();
      comeBack(PASS);
      const next = await start();
      await next.real.edit(write(`Day ${day}`));
      await wait(next.drive);
    }
    expect(backupsThere()).toHaveLength(7);
    expect(early.filter(({ trashed }) => !trashed)).toHaveLength(0);
  });

  it('a change in the same millisecond as the last one still counts', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    try {
      const core = await connected();
      await core.real.edit(write('Second'));
      await wait(core.drive);
      expect(core.drive.state.get().isBackedUp).toBe(true);
      await core.real.edit(write('Third'));
      expect(core.drive.state.get().isBackedUp).toBe(false);
    } finally {
      vi.mocked(Date.now).mockRestore();
    }
  });

  it('the last one of each month stays for a year, whatever else is made', async () => {
    const core = await connected();
    await wait(core.drive);
    const { deviceId = '' } = await (await openDatabase(app)).get('settings', 'drive') as { deviceId?: string };
    google.skip(Date.parse('2026-12-01T00:00:00Z') - Date.parse('2026-01-02T00:00:00Z'));
    const day = (date: string) => google.put({ name: date, createdTime: `${date}T02:00:00Z`, appProperties: { app, role: 'backup', device: deviceId }, text: 'x'.repeat(400) });
    const [tooOld, ...months] = ['2025-06-30', '2026-02-28', '2026-03-31', '2026-09-12'].map(day);
    const notLast = day('2026-09-11');
    vi.setSystemTime(new Date('2026-12-02T02:00:00Z'));
    try {
      for (let made = 0; made < 10; made += 1) {
        google.skip(DAY);
        await core.real.edit(write(`Note ${made}`));
        expect(await core.drive.backUpNow()).toBeNull();
      }
      expect(months.map(({ trashed }) => trashed)).toEqual([false, false, false]);
      expect([tooOld, notLast].map((file) => file?.trashed)).toEqual([true, true]);
      const { backups } = await core.drive.list();
      expect(backups.find(({ name }) => name === '2026-03-31')?.keptUntil).toBe(Date.parse('2027-03-31T02:00:00Z'));
      expect(backups[0]).toMatchObject({ keptAs: 'newest', keptUntil: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it('says how much room there is, warns before Drive is full, and never lets that stop a backup', async () => {
    const core = await connected();
    await wait(core.drive);
    const { size, ...shown } = { size: Buffer.byteLength(backupsThere()[0]?.text ?? ''), left: 16106127360 - 1000000000, limit: 16106127360 };
    expect(core.drive.state.get()).toMatchObject({ space: { own: size, ...shown }, isNearlyFull: false, isFull: false });
    google.quota = { limit: '16106127360', usage: '16000000000' };
    await core.drive.list();
    expect(core.drive.state.get()).toMatchObject({ space: { left: 106127360 }, isNearlyFull: true });
    await core.drive.hideSpaceWarning();
    expect(core.drive.state.get().isNearlyFull).toBe(false);
    google.quota = { usage: '16000000000' };
    await core.drive.list();
    expect(core.drive.state.get()).toMatchObject({ space: { left: null, limit: null }, isNearlyFull: false });
    // The answer about room can't be read.
    google.quota = null as never;
    await core.real.edit(write('Second'));
    await wait(core.drive, 30 * MINUTE);
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: true, problem: null });
    google.fault = { status: 403, body: 'storageQuotaExceeded' };
    await core.real.edit(write('Third'));
    await wait(core.drive);
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: false, isFull: true, problem: expect.stringContaining('full') });
    google.fault = null;
    await wait(core.drive, 6 * MINUTE);
    expect(core.drive.state.get()).toMatchObject({ isBackedUp: true, isFull: false });
  });

  it('a backup that the user bins in Drive is made again', async () => {
    const core = await connected();
    await wait(core.drive);
    for (const file of backupsThere()) file.trashed = true;
    await core.drive.list();
    expect(core.drive.state.get().isBackedUp).toBe(false);
    await wait(core.drive);
    expect(core.drive.state.get().isBackedUp).toBe(true);
    // Also without the user looking, about once a day.
    for (const file of backupsThere()) file.trashed = true;
    ahead += DAY;
    await core.drive.signIn();
    comeBack(PASS);
    const later = await start();
    await later.drive.look();
    expect(backupsThere()).toHaveLength(1);
  });
});

describe('two windows', () => {
  it('a disconnect in one ends it in the other too', async () => {
    const [one, other] = [await connected(), await start()];
    await one.drive.disconnect();
    await wait(other.drive);
    await other.drive.backUpNow();
    expect(backupsThere()).toHaveLength(0);
    expect((await start()).drive.state.get().isOn).toBe(false);
  });
});

describe('restoring', () => {
  it('brings a backup to a new device, which then uses the same passphrase', async () => {
    const core = await connected();
    await wait(core.drive);
    const data = core.real.get().data;
    // Another device, as far as storage goes.
    const database = await openDatabase(app);
    await database.clear('data');
    await database.clear('settings');
    ahead = 0;
    await (await start()).drive.signIn();
    comeBack(PASS);
    const fresh = await start();
    const { backups: [copy] } = await fresh.drive.list();
    if (!copy) throw new Error('Nothing listed');
    expect(copy.isFromHere).toBe(false);
    const text = await fresh.drive.read(copy);
    expect(await fresh.backups.open(text)).toBeNull();
    const opened = await fresh.backups.open(text, PASSPHRASE);
    if (opened) expect(await fresh.backups.restore(fresh.real, opened)).toBeNull();
    expect(fresh.real.get().data).toEqual(data);
  });

  it('never lists or reads another app’s files, even if Google hands them over', async () => {
    const core = await connected();
    await wait(core.drive);
    const theirs = google.put({ appProperties: { app: 'muz-portfolio', role: 'backup', device: 'x' }, text: 'theirs' });
    const answer = google.answer.bind(google);
    google.answer = (address, ...rest) => {
      const found = answer(address, ...rest);
      if (!found || !address.includes('q=')) return found;
      return { ...found, body: JSON.stringify({ files: [...JSON.parse(String(found.body)).files, { ...theirs, size: '6' }] }) };
    };
    expect((await core.drive.list()).backups).toHaveLength(1);
    await expect(core.drive.read({ id: theirs.id, name: '', madeAt: 0, device: '', isFromHere: true, counts: null, isSameAsHere: false, restoredAt: null, size: 0, keptUntil: null, keptAs: null, files: 0, filesSize: null, waiting: 0 })).rejects.toThrow('no longer');
    for (let made = 0; made < 9; made += 1) {
      await core.real.edit(write(`Note ${made}`));
      await core.drive.backUpNow();
    }
    expect(theirs.trashed).toBe(false);
  });
});

describe('rollback copies', () => {
  it('go to Drive after an update changes the format, named and locked, apart from the backups', async () => {
    const core = await connected();
    await wait(core.drive);
    const updated = await start({ kinds: notes(works), version: '1.1.0' });
    await updated.drive.look();
    const [copy, ...more] = rollbacksThere();
    expect(more).toEqual([]);
    expect(copy?.name).toMatch(new RegExp(`^${app}-ROLLBACK-format1-to-2-app1\\.0\\.0-\\d{4}-\\d\\d-\\d\\d-\\d{4}-\\w+\\.backup$`));
    expect(copy?.text).not.toContain('First');
    const { rollbacks: [listed] } = await updated.drive.list();
    if (!listed) throw new Error('Nothing listed');
    const opened = await updated.backups.open(await updated.drive.read(listed));
    await updated.real.edit(write('Newer'));
    if (opened) await updated.backups.restore(updated.real, opened, true);
    expect(updated.real.get().data.records['notes']).toEqual({ First: { title: 'First', colour: 'blue' } });
    // It isn't a backup, so the light doesn't turn green.
    expect(updated.real.get().backup.unsavedChanges).toBeGreaterThan(0);
    await updated.drive.look();
    expect(rollbacksThere()).toHaveLength(1);
  });

  it('are sent once for one update that keeps failing, and never hold it up', async () => {
    const core = await connected();
    await wait(core.drive);
    google.fault = 'drop';
    const failed = await start({ kinds: notes(fails), version: '1.1.0' });
    expect(failed.failure).not.toBeNull();
    await failed.drive.look();
    expect(rollbacksThere()).toHaveLength(0);
    google.fault = null;
    await wait(failed.drive);
    sessionStorage.setItem(`${app}:try-again`, 'yes');
    await wait((await start({ kinds: notes(fails), version: '1.1.0' })).drive);
    expect(rollbacksThere()).toHaveLength(1);
  });

  it('that keep being refused never stop the backups', async () => {
    await wait((await connected()).drive);
    const updated = await start({ kinds: notes(works), version: '1.1.0' });
    await updated.real.edit(write('Newer'));
    const sending = google.fetch;
    vi.stubGlobal('fetch', (address: string, options: RequestInit) => (new TextDecoder().decode(options?.body as Uint8Array | undefined).includes('ROLLBACK') ? Promise.resolve(new Response('no', { status: 403 })) : sending(address, options)));
    await wait(updated.drive);
    expect(updated.drive.state.get()).toMatchObject({ isBackedUp: true, problem: expect.stringContaining('refused') });
    expect(rollbacksThere()).toHaveLength(0);
  });

  it('are kept to the last two from this device', async () => {
    await wait((await connected()).drive);
    const steps = [works, works, works];
    for (let made = 1; made <= steps.length; made += 1) await wait((await start({ kinds: notes(...steps.slice(0, made)), version: `1.${made}.0` })).drive);
    expect(rollbacksThere().map(({ name }) => /format\d-to-\d/.exec(name)?.[0])).toEqual(['format2-to-3', 'format3-to-4']);
    expect(backupsThere()).toHaveLength(1);
  });
});
