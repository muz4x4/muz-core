// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RecordKinds } from '../domain';
import { createUpdates, startCore, type Core, type Drive, type DriveLooking, type DrivePlugin, type DriveShowing } from '../services';
import { openDatabase } from '../storage';
import { TEST_CONFIG } from '../testing';
import { takeAnswer, type SignInAnswer } from './googleSignIn';
import { openDrive } from './openDrive';
import { createPretendGoogle, type PretendGoogle } from './pretendGoogle';

const APP = 'show-app';
const PASSPHRASE = 'made up words for tests';
const FRIEND = 'friend at made-up.test'.replace(' at ', '@');
const kinds: RecordKinds = { things: { one: 'Thing', many: 'Things', changes: [], samples: [], problem: ({ name }) => (typeof name === 'string' ? null : 'has no name'), joining: { name: 'later', price: 'ask' } } };

let google: PretendGoogle;
let left: string[] = [];
let ahead = 0;
const clock = Date.now.bind(Date);
const now = () => clock() + ahead;
const plugin: DrivePlugin = {
  takeAnswer,
  open: (parts, answer) => openDrive({ ...parts, mayLeave: () => true, mayLeaveNow: () => true }, answer as SignInAnswer | null, { now, leaveFor: (address) => void left.push(address) }),
};
beforeEach(() => {
  google = createPretendGoogle('owner');
  google.others.set('friend-pass', { email: FRIEND, picked: new Set() });
  left = [];
  ahead = 0;
  vi.stubGlobal('fetch', google.fetch);
  vi.stubGlobal('setInterval', () => 0);
  sessionStorage.clear();
  location.hash = '';
});
afterEach(() => vi.unstubAllGlobals());

class Device {
  storage = new IDBFactory();
  core!: Core & { drive: Drive & { showing: DriveShowing; looking: DriveLooking } };
  kinds = kinds;
  constructor(readonly pass = 'good-pass') {}
  async open(): Promise<this> {
    vi.stubGlobal('indexedDB', this.storage);
    sessionStorage.clear();
    this.core = await startCore({
      config: { ...TEST_CONFIG, repoName: APP, drive: true, googleClientId: '123-made-up', googlePickerKey: 'made-up-key', sync: true, showing: true }, kinds: this.kinds, version: '1.0.0', drivePlugin: plugin,
      demo: () => ({}), isUnsavedScreen: () => false, updates: createUpdates(APP, '1.0.0', () => false),
    }) as Device['core'];
    return this;
  }
  async signIn(): Promise<void> {
    vi.stubGlobal('indexedDB', this.storage);
    await this.core.drive.signIn();
    const kept = sessionStorage.getItem(`${APP}:google-sign-in`) ?? '';
    const state = new URL(left.at(-1) ?? '').searchParams.get('state') ?? '';
    sessionStorage.setItem(`${APP}:google-sign-in`, kept);
    location.hash = `#${new URLSearchParams({ state, scope: 'https://www.googleapis.com/auth/drive.file', access_token: this.pass, expires_in: '360000000' })}`;
    vi.spyOn(Storage.prototype, 'clear').mockImplementationOnce(() => undefined);
    await this.open();
  }
  put(name: string) {
    ahead += 10;
    return this.core.real.edit((records) => ({ ...records, things: { ...records['things'], [name]: { name, price: 1 } } }));
  }
  /** Long enough for anything that is due. */
  async wait(time = 60_000): Promise<void> {
    vi.stubGlobal('indexedDB', this.storage);
    ahead += time;
    await this.core.drive.look();
  }
  get seen(): string[] { return Object.keys(this.core.drive.looking.state.get().data?.records['things'] ?? {}); }
}
async function owner(...names: string[]): Promise<Device> {
  const made = await new Device().open();
  made.core.setSetup('done');
  for (const name of names) await made.put(name);
  await made.core.backups.setPassphrase(PASSPHRASE);
  await made.signIn();
  return made;
}
const views = () => google.in(APP, 'view');
const codeOf = (link: string | null) => decodeURIComponent((link ?? '').split('#/look/')[1] ?? '');
const pickIt = () => { for (const file of views()) google.others.get('friend-pass')?.picked.add(file.id); };
/** A friend who was let in, and has picked the file. */
async function friendOf(from: Device): Promise<Device> {
  const { link } = await from.core.drive.showing.invite(FRIEND);
  const friend = await new Device('friend-pass').open();
  await friend.signIn();
  pickIt();
  expect(await friend.core.drive.looking.add(codeOf(link))).toEqual({ isDone: true });
  friend.core.enterLooking();
  return friend;
}

it('shows a friend everything, view only, and then each change', async () => {
  const from = await owner('Hat');
  const { link, viewers } = await from.core.drive.showing.invite(FRIEND);
  expect(viewers).toMatchObject([{ email: FRIEND }]);
  const friend = await new Device('friend-pass').open();
  await friend.signIn();
  const code = friend.core.drive.looking.codeIn(`Made-up words.\n\n${link}\nBye`) ?? '';
  expect(code).toBe(codeOf(link));
  // Google says it isn't there until the user has picked it.
  expect(await friend.core.drive.looking.add(code)).toEqual({ needs: 'pick' });
  pickIt();
  expect(await friend.core.drive.looking.add(code)).toEqual({ isDone: true });
  expect(friend.seen).toEqual(['Hat']);
  friend.core.enterLooking();
  const { mode, data } = friend.core.workspace.get();
  expect([mode, data.isViewOnly]).toEqual(['looking', true]);
  expect(await data.edit(() => ({}))).not.toBeNull();

  await from.put('Scarf');
  await from.wait();
  await friend.wait();
  expect(friend.seen).toEqual(['Hat', 'Scarf']);
  expect(Object.keys(friend.core.workspace.get().data.get().data.records['things'] ?? {})).toEqual(['Hat', 'Scarf']);
  // Their own data is untouched.
  expect(friend.core.real.get().data.records['things']).toEqual({});
});

it('asks only for the fingerprint, and fetches the file only when it has changed', async () => {
  const from = await owner('Hat');
  const friend = await friendOf(from);
  await friend.wait();
  const fetched = vi.fn(google.fetch);
  vi.stubGlobal('fetch', fetched);
  const contents = () => fetched.mock.calls.filter(([address]) => String(address).includes('alt=media')).length;
  for (let round = 0; round < 3; round += 1) await friend.wait(31_000);
  expect([fetched.mock.calls.length, contents()]).toEqual([3, 0]);
  await from.put('Scarf');
  await from.wait(5_000);
  fetched.mockClear();
  await friend.wait(31_000);
  expect(contents()).toBe(1);
  // And nothing at all while the user has their own data in front of them.
  friend.core.leaveLooking();
  fetched.mockClear();
  await friend.wait();
  expect(fetched).not.toHaveBeenCalled();
});

it('locks the copy with a key of its own, which opens nothing else', async () => {
  const from = await owner('Hat');
  const { link } = await from.core.drive.showing.invite(FRIEND);
  const [view] = views();
  const all = `${view?.text} ${JSON.stringify(view?.appProperties)}`;
  expect(all).not.toContain('Hat');
  expect(all).not.toContain(PASSPHRASE);
  const key = codeOf(link).split('.')[1] ?? '-';
  expect(all.replaceAll('+', '-').replaceAll('/', '_')).not.toContain(key);
  for (const value of Object.entries(view?.appProperties ?? {})) expect(value.join('').length).toBeLessThanOrEqual(124);
  // A wrong key opens nothing.
  const friend = await new Device('friend-pass').open();
  await friend.signIn();
  pickIt();
  expect(await friend.core.drive.looking.add(`${view?.id}.${'A'.repeat(43)}`)).toMatchObject({ problem: expect.stringContaining('doesn’t open') });
  expect(friend.core.drive.looking.state.get().owner).toBeNull();
});

it('takes it off a removed friend’s device, and only once Google has said so twice', async () => {
  const from = await owner('Hat');
  const friend = await friendOf(from);
  const { viewers } = await from.core.drive.showing.shownTo();
  expect(await from.core.drive.showing.remove(viewers[0] ?? { id: '', email: '' })).toMatchObject({ viewers: [], link: null });
  expect(views()).toHaveLength(0);
  await friend.wait();
  expect(friend.seen).toEqual(['Hat']);
  await friend.wait(20_000);
  expect(friend.core.drive.looking.state.get()).toMatchObject({ owner: null, data: null, problem: expect.stringContaining('no longer shows') });
  expect(friend.core.workspace.get().mode).toBe('real');
  vi.stubGlobal('indexedDB', friend.storage);
  expect(await (await openDatabase(APP)).get('settings', 'lookedAt')).toBeUndefined();
  // The owner's goes on as before.
  expect(from.core.real.get().data.records['things']).toHaveProperty('Hat');
});

it('keeps the last copy while offline, and opens with it again', async () => {
  const friend = await friendOf(await owner('Hat'));
  google.fault = 'drop';
  await friend.wait();
  expect(friend.core.drive.looking.state.get()).toMatchObject({ isOffline: true, problem: null });
  expect(friend.seen).toEqual(['Hat']);
  await friend.open();
  // Somebody with nothing of their own sees it straight away.
  expect(friend.core.workspace.get().mode).toBe('looking');
  expect(friend.seen).toEqual(['Hat']);
});

it('goes on from any of the owner’s devices that sync, and puts right an older copy', async () => {
  const a = await owner('Hat');
  expect(await a.core.drive.sync?.start()).toEqual({ isDone: true });
  const friend = await friendOf(a);
  const b = await new Device().open();
  b.core.setSetup('done');
  await b.core.backups.setPassphrase('other made up words');
  await b.signIn();
  expect(await b.core.drive.sync?.start({ passphrase: PASSPHRASE })).toEqual({ isDone: true });
  await b.put('Scarf');
  // The first look sends it to the other devices, and only after that is it shown.
  await b.wait();
  await b.wait();
  await friend.wait();
  expect(friend.seen.sort()).toEqual(['Hat', 'Scarf']);
  expect(views()).toHaveLength(1);

  // As if a slower device had written over it.
  const [view] = views();
  if (view) view.appProperties['same'] = 'older';
  const sent = () => google.asked.filter((asked) => asked === `PATCH /upload/drive/v3/files/${view?.id}`).length;
  const before = sent();
  document.dispatchEvent(new Event('visibilitychange'));
  await b.wait();
  await b.wait();
  expect(sent()).toBeGreaterThan(before);
});

it('leaves the copy alone on another device that doesn’t sync, because its data differs', async () => {
  const a = await owner('Hat');
  const friend = await friendOf(a);
  const b = await owner('Secret');
  await b.put('More');
  await b.wait();
  await friend.wait();
  expect(friend.seen).toEqual(['Hat']);
  expect((await b.core.drive.showing.shownTo().catch((error: Error) => error.message))).toContain('another passphrase');
});

it('says so if Google won’t share, or the address is the user’s own', async () => {
  const from = await owner('Hat');
  await expect(from.core.drive.showing.invite('nobody at made-up.test'.replace(' at ', '@'))).rejects.toThrow('Google wouldn’t share');
  await expect(from.core.drive.showing.invite('not an address')).rejects.toThrow('isn’t an email address');
  const mine = await from.core.drive.showing.invite(FRIEND);
  expect(await from.core.drive.looking.add(codeOf(mine.link))).toMatchObject({ problem: expect.stringContaining('the people you let look') });
});

it('asks for an update when the owner has a newer version, and keeps what it has', async () => {
  const from = await owner('Hat');
  const friend = await friendOf(from);
  from.kinds = { things: { ...kinds['things'] as RecordKinds[string], changes: [{ what: 'Made up', change: (thing) => ({ ...thing, colour: 'red' }), joinedBy: 'nothing' }], samples: [{ name: 'Old', price: 1 }], joining: { name: 'later', price: 'ask', colour: 'later' } } };
  await from.open();
  await from.wait();
  await friend.wait();
  expect(friend.core.drive.looking.state.get()).toMatchObject({ data: null, problem: expect.stringContaining('Update this one') });
  friend.kinds = from.kinds;
  await friend.open();
  expect(friend.seen).toEqual(['Hat']);
});

it('lists everyone, however many there are', async () => {
  const from = await owner('Hat');
  await from.core.drive.showing.invite(FRIEND);
  const [view] = views();
  if (view) view.viewers = Array.from({ length: 250 }, (_, at) => ({ id: `many-${at}`, email: `many ${at}` }));
  expect((await from.core.drive.showing.shownTo()).viewers).toHaveLength(250);
});

it('never shows or bins a file that isn’t the copy made for it', async () => {
  const from = await owner('Hat');
  await from.core.drive.backUpNow();
  await friendOf(from);
  for (const { viewers, appProperties } of google.files.values()) expect(viewers.length > 0).toBe(appProperties['role'] === 'view');
});

it('leaves for Google’s list with what that page needs, or for the sign-in pages', async () => {
  const from = await owner('Hat');
  const { link } = await from.core.drive.showing.invite(FRIEND);
  const friend = await new Device('friend-pass').open();
  await friend.signIn();
  await friend.core.drive.looking.pick(codeOf(link));
  expect(left.at(-1)).toBe('pick-file.html');
  expect(JSON.parse(sessionStorage.getItem(`${APP}:pick`) ?? '{}')).toMatchObject({ token: 'friend-pass', project: '123', file: views()[0]?.id });
  await friend.core.drive.looking.pick(codeOf(link), true);
  expect(Object.fromEntries(new URL(left.at(-1) ?? '').searchParams)).toMatchObject({ trigger_onepick: 'true', file_ids: views()[0]?.id, scope: 'https://www.googleapis.com/auth/drive.file' });
});
