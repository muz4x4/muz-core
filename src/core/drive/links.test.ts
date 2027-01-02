// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { checkConfig, type RecordKinds } from '../domain';
import { createUpdates, startCore, type Core, type Drive, type DriveLinks, type DriveLooking, type DrivePlugin, type LinkedPerson } from '../services';
import { TEST_CONFIG } from '../testing';
import { takeAnswer, type SignInAnswer } from './googleSignIn';
import { openDrive } from './openDrive';
import { createPretendGoogle, type PretendFile, type PretendGoogle } from './pretendGoogle';

const APP = 'link-app';
const kinds: RecordKinds = { things: { one: 'Thing', many: 'Things', changes: [], samples: [], problem: ({ name }) => (typeof name === 'string' ? null : 'has no name'), joining: { name: 'later' } } };

let google: PretendGoogle;
let fetched: ReturnType<typeof vi.fn<PretendGoogle['fetch']>>;
let left: string[] = [];
let ahead = 0;
const clock = Date.now.bind(Date);
const plugin: DrivePlugin = {
  takeAnswer,
  open: (parts, answer) => openDrive({ ...parts, mayLeave: () => true, mayLeaveNow: () => true }, answer as SignInAnswer | null, { now: () => clock() + ahead, leaveFor: (address) => void left.push(address) }),
};
beforeEach(() => {
  google = createPretendGoogle('owner');
  fetched = vi.fn(google.fetch);
  left = [];
  ahead = 0;
  vi.stubGlobal('fetch', fetched);
  vi.stubGlobal('setInterval', () => 0);
  sessionStorage.clear();
  location.hash = '';
});
afterEach(() => vi.unstubAllGlobals());

class Device {
  storage = new IDBFactory();
  core!: Core & { drive: Drive & { links: DriveLinks; looking: DriveLooking } };
  async open(): Promise<this> {
    vi.stubGlobal('indexedDB', this.storage);
    sessionStorage.clear();
    this.core = await startCore({
      config: { ...TEST_CONFIG, encrypt: false, repoName: APP, drive: true, googleClientId: '123-made-up', googleLinkKey: 'made-up-key', sync: true, showing: 'open' }, kinds, version: '1.0.0', drivePlugin: plugin,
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
    location.hash = `#${new URLSearchParams({ state, scope: 'https://www.googleapis.com/auth/drive.file', access_token: 'good-pass', expires_in: '360000000' })}`;
    vi.spyOn(Storage.prototype, 'clear').mockImplementationOnce(() => undefined);
    await this.open();
  }
  put(name: string) {
    ahead += 10;
    return this.core.real.edit((records) => ({ ...records, things: { ...records['things'], [name]: { name } } }));
  }
  /** Long enough for anything that is due. */
  async wait(time = 60_000): Promise<void> {
    vi.stubGlobal('indexedDB', this.storage);
    ahead += time;
    await this.core.drive.look();
  }
  get seen(): string[] { return Object.keys(this.core.drive.looking.state.get().data?.records['things'] ?? {}).sort(); }
  get lists() { return this.core.drive.looking.lists.get(); }
  async person(name = 'Sam'): Promise<LinkedPerson> {
    const found = (await this.core.drive.links.list()).find((one) => one.name === name);
    if (!found) throw new Error(`${name} isn’t on the list`);
    return found;
  }
}
async function owner(...names: string[]): Promise<Device> {
  const made = await new Device().open();
  made.core.setSetup('done');
  for (const name of names) await made.put(name);
  await made.signIn();
  return made;
}
const copies = () => google.in(APP, 'link');
const codeOf = (link: string) => decodeURIComponent(link.split('#/look/')[1] ?? '');
const textIn = ({ text }: PretendFile) => text;
/** Somebody with nothing but the link, and no Google account. */
async function friendOf(from: Device, name = 'Sam'): Promise<Device> {
  await from.core.drive.links.invite(name);
  const friend = await new Device().open();
  expect(await friend.core.drive.looking.add(codeOf((await from.person(name)).link))).toEqual({ isDone: true });
  friend.core.enterLooking();
  return friend;
}

it('shows somebody with only a link everything, view only, and then each change, with no sign-in', async () => {
  const from = await owner('Hat');
  await from.core.drive.links.invite(' Sam ');
  const { link, ...person } = await from.person();
  expect(person).toMatchObject({ name: 'Sam', isBlocked: false, isFromHere: true });
  const friend = await new Device().open();
  fetched.mockClear();
  const code = friend.core.drive.looking.codeIn(`Made-up words ${link} bye`) ?? '';
  expect(await friend.core.drive.looking.add(code)).toEqual({ isDone: true });
  friend.core.enterLooking();
  expect(friend.seen).toEqual(['Hat']);
  expect(friend.lists).toMatchObject([{ owner: 'Made-up Owner', byLink: true, isHere: true, code: codeOf(link) }]);
  const { mode, data } = friend.core.workspace.get();
  expect([mode, data.isViewOnly]).toEqual(['looking', true]);
  expect(await data.edit(() => ({}))).not.toBeNull();
  // Google takes the key only from the app's own address, and the address is all it is told.
  for (const [, options] of fetched.mock.calls) expect([new Headers(options?.headers).has('Authorization'), options?.referrerPolicy]).toEqual([false, 'strict-origin']);

  await from.put('Scarf');
  await from.wait();
  await friend.wait();
  expect(friend.seen).toEqual(['Hat', 'Scarf']);
  // With nothing new, only a small question goes.
  fetched.mockClear();
  await friend.wait();
  expect(fetched.mock.calls.map(([address]) => String(address).includes('alt=media'))).toEqual([false]);
  expect(google.asked.some((asked) => /^(?:POST|PATCH|DELETE)/.test(asked) && asked.includes('undefined'))).toBe(false);
});

it('opens with the same person again, offline too', async () => {
  const friend = await friendOf(await owner('Hat'));
  google.fault = 'drop';
  await friend.wait();
  expect(friend.core.drive.looking.state.get()).toMatchObject({ isOffline: true, problem: null });
  await friend.open();
  expect([friend.core.workspace.get().mode, friend.seen]).toEqual(['looking', ['Hat']]);
});

it('blocks one person at the next check and nobody else, and lets them back in with nothing to do', async () => {
  const from = await owner('Hat');
  const friend = await friendOf(from);
  const other = await friendOf(from, 'Kim');
  await from.core.drive.links.block(await from.person());
  expect((await from.person()).isBlocked).toBe(true);
  // Nothing of the owner's is left in it, and no change goes there.
  const empty = copies().map(textIn)[0];
  await from.put('Scarf');
  await from.wait();
  expect(copies().map(textIn)[0]).toBe(empty);

  await friend.wait();
  await other.wait();
  expect([friend.seen, other.seen]).toEqual([[], ['Hat', 'Scarf']]);
  expect(friend.core.workspace.get().mode).toBe('real');
  const [{ id } = { id: '' }] = friend.lists;
  expect(friend.lists).toMatchObject([{ isGone: true, isNews: true, isHere: false }]);
  await friend.core.drive.looking.dismiss(id);
  // The link says so too, and the emptied copy isn't fetched again at each check.
  expect(await friend.core.drive.looking.add(codeOf((await from.person()).link))).toMatchObject({ problem: expect.stringContaining('isn’t showing you') });
  await friend.wait();
  fetched.mockClear();
  await friend.wait();
  expect(fetched.mock.calls.some(([address]) => String(address).includes('alt=media'))).toBe(false);

  await from.core.drive.links.letBackIn(await from.person());
  expect((await from.person()).isBlocked).toBe(false);
  await friend.wait();
  expect(friend.lists).toMatchObject([{ isGone: false, isNews: true, isHere: true }]);
  expect(await friend.core.drive.looking.choose(id)).toBeNull();
  expect(friend.seen).toEqual(['Hat', 'Scarf']);
});

it('ends a removed person’s link for good, with nothing left in the bin for it to open', async () => {
  const from = await owner('Hat');
  const friend = await friendOf(from);
  const { link, id } = await from.person();
  await from.core.drive.links.remove(await from.person());
  expect(await from.core.drive.links.list()).toEqual([]);
  const file = google.files.get(id);
  expect([file?.trashed, file?.viewers, file?.appProperties['same']]).toEqual([true, [], 'nothing']);
  await friend.wait();
  expect(friend.seen).toEqual(['Hat']);
  await friend.wait(20_000);
  expect([friend.seen, friend.lists[0]?.isGone]).toEqual([[], true]);
  expect(await (await new Device().open()).core.drive.looking.add(codeOf(link))).toMatchObject({ problem: expect.stringContaining('doesn’t work any more') });
});

it('carries on with a block that was cut off, also once the app has opened again', async () => {
  const from = await owner('Hat');
  await from.core.drive.links.invite('Sam');
  const sam = await from.person();
  google.fault = 'drop';
  await expect(from.core.drive.links.block(sam)).rejects.toThrow();
  expect(from.core.drive.links.unfinished.get()).toMatchObject([{ name: 'Sam', want: 'blocked' }]);
  await from.open();
  google.fault = null;
  // A change must not go to them meanwhile.
  await from.put('Scarf');
  await from.wait();
  expect(from.core.drive.links.unfinished.get()).toEqual([]);
  expect((await from.person()).isBlocked).toBe(true);
  expect(copies()[0]?.appProperties['same']).toBe('nothing');
});

it('makes one copy for an invitation whose answer was lost', async () => {
  const from = await owner('Hat');
  const newIds = google.answer.bind(google);
  google.answer = (address, method, ...rest) => {
    const answer = newIds(address, method, ...rest);
    return method === 'POST' && address.includes('/permissions') && !isLost ? ((isLost = true), null) : answer;
  };
  let isLost = false;
  await expect(from.core.drive.links.invite('Sam')).rejects.toThrow();
  // It has no link that is known to work yet.
  expect(await from.core.drive.links.list()).toEqual([]);
  await from.wait();
  expect([copies().length, (await from.person()).isBlocked]).toEqual([1, false]);
});

it('leaves a block alone when another device has done something since, and never lets in on an old wish', async () => {
  const from = await owner('Hat');
  await from.core.drive.links.invite('Sam');
  await from.core.drive.links.block(await from.person());
  const sam = await from.person();
  google.fault = 'drop';
  await expect(from.core.drive.links.letBackIn(sam)).rejects.toThrow();
  google.fault = null;
  const [file] = copies();
  // Another device blocks them later than this one's wish was made.
  ahead += 1000;
  const other = await new Device().open();
  other.core.setSetup('done');
  await other.signIn();
  await other.core.drive.links.block(await other.person());
  expect(file?.appProperties['paused']).toBe('yes');
  await from.wait(120_000);
  expect(from.core.drive.links.unfinished.get()).toEqual([]);
  expect((await from.person()).isBlocked).toBe(true);
});

it('empties a blocked copy again when another device was sending to it just then', async () => {
  const from = await owner('Hat');
  await from.core.drive.links.invite('Sam');
  const [file] = copies();
  const answer = google.answer.bind(google);
  // The block arrives between this device's look and its sending.
  google.answer = (address, method, ...rest) => {
    if (method === 'PATCH' && file && address.includes(file.id)) { google.answer = answer; file.appProperties['paused'] = 'yes'; }
    return answer(address, method, ...rest);
  };
  await from.put('Scarf');
  await from.wait();
  expect(file?.appProperties).toMatchObject({ paused: 'yes', same: 'nothing' });
  // And if that device was closed before it could.
  if (file) file.appProperties['same'] = 'something';
  await from.wait(100_000);
  expect(file?.appProperties).toMatchObject({ paused: 'yes', same: 'nothing' });
});

it('refuses a second person of the same name, an empty name and one too long for Google', async () => {
  const from = await owner('Hat');
  await from.core.drive.links.invite('Sam');
  for (const name of ['sam', ' ', 'x'.repeat(41), '👩‍👩‍👧‍👦'.repeat(3) + 'é'.repeat(40)]) await expect(from.core.drive.links.invite(name)).rejects.toThrow();
  expect(copies()).toHaveLength(1);
  for (const value of Object.entries(copies()[0]?.appProperties ?? {})) expect(value.join('').length).toBeLessThanOrEqual(124);
});

it('opens nothing with a wrong key, or part of a link', async () => {
  const from = await owner('Hat');
  await from.core.drive.links.invite('Sam');
  const friend = await new Device().open();
  expect(await friend.core.drive.looking.add(`${copies()[0]?.id}.${'A'.repeat(43)}`)).toMatchObject({ problem: expect.stringContaining('doesn’t open') });
  expect(await friend.core.drive.looking.add(`nothing-there.${'A'.repeat(43)}`)).toMatchObject({ problem: expect.stringContaining('doesn’t work') });
  expect(friend.lists).toEqual([]);
});

it('never has links in an app with a passphrase', () => {
  const config = { ...TEST_CONFIG, drive: true, googleClientId: 'made-up', showing: 'open', googleLinkKey: 'made-up' } as const;
  expect(() => checkConfig({ ...config, encrypt: true })).toThrow('googleLinkKey');
  expect(() => checkConfig({ ...config, encrypt: false })).not.toThrow();
});
