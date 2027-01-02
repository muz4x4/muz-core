// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecordKinds } from '../domain';
import { createUpdates, startCore, type Core, type Drive, type DriveLooking, type DrivePlugin, type DriveShowing, type Person } from '../services';
import { openDatabase, type LookedList } from '../storage';
import { TEST_CONFIG } from '../testing';
import { takeAnswer, type SignInAnswer } from './googleSignIn';
import { openDrive } from './openDrive';
import { createPretendGoogle, type PretendGoogle } from './pretendGoogle';

const APP = 'show-app';
const PASSPHRASE = 'made up words for tests';
const FRIEND = 'friend at made-up.test'.replace(' at ', '@');
const REFUSED = 'nobody at made-up.test'.replace(' at ', '@');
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
  showing: 'locked' | 'open' = 'locked';
  constructor(readonly pass = 'good-pass') {}
  async open(): Promise<this> {
    vi.stubGlobal('indexedDB', this.storage);
    sessionStorage.clear();
    this.core = await startCore({
      config: { ...TEST_CONFIG, repoName: APP, drive: true, googleClientId: '123-made-up', googlePickerKey: 'made-up-key', sync: true, showing: this.showing }, kinds: this.kinds, version: '1.0.0', drivePlugin: plugin,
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
  const { link, people } = await from.core.drive.showing.invite(FRIEND);
  expect(people).toMatchObject([{ email: FRIEND }]);
  const friend = await new Device('friend-pass').open();
  await friend.signIn();
  const code = friend.core.drive.looking.codeIn(`Made-up words.\n\n${link}\nBye`) ?? '';
  expect(code).toBe(codeOf(link));
  // Google says it isn't there until the user has picked it.
  expect(await friend.core.drive.looking.add(code)).toEqual({ needs: 'pick', isAgain: false });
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

it('comes back from the demo to the person who was open, also once the app has opened afresh', async () => {
  const from = await owner('Hat');
  const friend = await friendOf(from);
  friend.core.setSetup('done');
  const open = () => { const { mode, data } = friend.core.workspace.get(); return [mode, ...Object.keys(data.get().data.records['things'] ?? {})]; };
  friend.core.enterDemo();
  // As its Reset button does.
  friend.core.enterDemo();
  await from.put('Scarf');
  await from.wait();
  await friend.wait();
  expect(open()).toEqual(['demo']);
  friend.core.leaveDemo();
  await friend.wait();
  expect(open()).toEqual(['looking', 'Hat', 'Scarf']);

  // An update opens the app afresh in the demo.
  friend.core.enterDemo();
  await friend.wait(1);
  vi.spyOn(Storage.prototype, 'clear').mockImplementationOnce(() => undefined);
  await friend.open();
  expect(open()).toEqual(['demo']);
  friend.core.leaveDemo();
  expect(open()).toEqual(['looking', 'Hat', 'Scarf']);

  // Closing the app ends the demo.
  friend.core.enterDemo();
  await friend.wait(1);
  await friend.open();
  expect(open()).toEqual(['looking', 'Hat', 'Scarf']);

  // From the user's own data, and once the other person's has gone, it goes to their own.
  friend.core.leaveLooking();
  friend.core.enterDemo();
  friend.core.leaveDemo();
  expect(open()).toEqual(['real']);
  friend.core.enterLooking();
  friend.core.enterDemo();
  await friend.core.drive.looking.end(views()[0]?.id ?? '');
  friend.core.leaveDemo();
  expect(open()).toEqual(['real']);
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
  // With its quotes, because random letters can hold these three by chance.
  expect(all).not.toMatch(/["\\]Hat["\\]/);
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

const personOf = async (from: Device, email = FRIEND): Promise<Person> => (await from.core.drive.showing.shownTo()).people.find((one) => one.email === email) ?? { email, name: null, viewerId: null, since: null };
const lists = (device: Device) => device.core.drive.looking.lists.get();
const comeBack = () => document.dispatchEvent(new Event('visibilitychange'));
/** Once Google has said twice that it isn't there. */
async function noticeGone(friend: Device): Promise<void> {
  await friend.wait();
  await friend.wait(20_000);
}

it('takes it off a removed friend’s device, only once Google has said so twice, and says so until it is read', async () => {
  const from = await owner('Hat');
  const friend = await friendOf(from);
  expect(await from.core.drive.showing.remove(await personOf(from))).toMatchObject({ people: [], link: null });
  await friend.wait();
  expect(friend.seen).toEqual(['Hat']);
  await friend.wait(20_000);
  expect(friend.core.drive.looking.state.get()).toMatchObject({ owner: null, data: null });
  expect(friend.core.workspace.get().mode).toBe('real');
  const [{ id } = { id: '' }] = lists(friend);
  expect(lists(friend)).toMatchObject([{ isHere: false, isGone: true, isNews: true }]);
  vi.stubGlobal('indexedDB', friend.storage);
  expect(await (await openDatabase(APP)).get('settings', `lookedData:${id}`)).toBeUndefined();
  await friend.open();
  expect(lists(friend)).toMatchObject([{ isNews: true }]);
  await friend.core.drive.looking.dismiss(id);
  await friend.open();
  expect(lists(friend)).toMatchObject([{ isGone: true, isNews: false }]);
  // The owner's goes on as before.
  expect(from.core.real.get().data.records['things']).toHaveProperty('Hat');
});

it('never takes no connection, or a lapsed sign-in, for the end of it', async () => {
  const friend = await friendOf(await owner('Hat'));
  const me = google.others.get('friend-pass');
  for (const fault of ['drop', { status: 401, body: '{}' }, { status: 503, body: '{}' }, { status: 403, body: '{"error":{"errors":[{"reason":"rateLimitExceeded"}]}}' }] as const) {
    google.fault = fault;
    for (let round = 0; round < 3; round += 1) await friend.wait(700_000);
    google.fault = null;
    expect([friend.seen, lists(friend)[0]?.isGone]).toEqual([['Hat'], false]);
  }
  expect(me).toBeDefined();
});

it('blocks somebody at Google, and lets them back in with the same link and no new choice of file', async () => {
  const from = await owner('Hat');
  const friend = await friendOf(from);
  const { link } = await from.core.drive.showing.shownTo();
  expect((await personOf(from)).since).not.toBeNull();
  const blocked = await from.core.drive.showing.block(await personOf(from));
  expect(blocked).toMatchObject({ link: null, people: [{ email: FRIEND, viewerId: null, since: expect.any(Number) }] });
  const [view] = views();
  expect(view?.viewers).toEqual([]);
  await noticeGone(friend);
  await friend.core.drive.looking.dismiss(view?.id ?? '');
  // Nothing goes to an empty copy.
  const before = view?.text;
  await from.put('Scarf');
  await from.wait();
  expect(views()[0]?.text).toBe(before);

  const back = await from.core.drive.showing.invite(FRIEND);
  expect(back.link).toBe(link);
  expect(back.people).toMatchObject([{ email: FRIEND, viewerId: expect.any(String) }]);
  await friend.wait(120_000);
  comeBack();
  // By itself, with no tap and no link.
  await vi.waitFor(() => expect(lists(friend)).toMatchObject([{ isHere: true, isGone: false, isNews: false }]));
  expect(await friend.core.drive.looking.choose(view?.id ?? '')).toBeNull();
  expect(friend.seen.sort()).toEqual(['Hat', 'Scarf']);
  // Removing somebody who is blocked only takes them off the list.
  await from.core.drive.showing.block(await personOf(from));
  expect(await from.core.drive.showing.remove(await personOf(from))).toMatchObject({ people: [] });
});

it('keeps the same list of people on the owner’s other devices, where nobody else can read it', async () => {
  const from = await owner('Hat');
  await from.core.drive.showing.invite(FRIEND);
  await from.core.drive.showing.block(await personOf(from));
  const other = await new Device().open();
  other.core.setSetup('done');
  await other.signIn();
  await other.core.backups.setPassphrase('other made up words');
  expect(await other.core.drive.showing.shownTo()).toMatchObject({ canOpen: false, people: [] });
  const [people] = google.in(APP, 'people');
  expect(people?.text).not.toContain(FRIEND);
  expect(people?.viewers).toEqual([]);
  expect(await other.core.drive.sync?.start({ passphrase: PASSPHRASE })).toBeDefined();
});

it('puts the owner’s name on the file, and renames one that was made before', async () => {
  const from = await owner('Hat');
  await friendOf(from);
  const [view] = views();
  expect(view?.name).toBe(`Made-up Owner’s data (${TEST_CONFIG.appName})`);
  if (view) view.name = `${TEST_CONFIG.appName} for others to look at.view`;
  await from.open();
  await from.wait();
  expect(views().map(({ id, name }) => [id, name])).toEqual([[view?.id, `Made-up Owner’s data (${TEST_CONFIG.appName})`]]);
});

/** Another person's copy, as their app would have made it: the same contents under a new ID. */
function second(name: string, email: string): string {
  const [view] = views();
  const made = google.put({ ...view, id: `second-${name}`, text: view?.text ?? '', bytes: Buffer.from(view?.bytes ?? ''), viewers: [{ id: 'v', email: FRIEND }], ownerName: name, ownerEmail: email });
  google.others.get('friend-pass')?.picked.add(made.id);
  return made.id;
}

it('keeps several people’s lists apart, swaps between them, and opens with the last one', async () => {
  const from = await owner('Hat');
  const { link } = await from.core.drive.showing.invite(FRIEND);
  const friend = await friendOf(from);
  friend.core.setSetup('done');
  await friend.put('Mine');
  const [, key] = codeOf(link).split('.');
  const first = views()[0]?.id ?? '';
  const other = second('Other', 'other');
  await from.put('Scarf');
  await from.wait();
  const { looking } = friend.core.drive;
  expect(await looking.add(`${other}.${key}`)).toEqual({ isDone: true });
  friend.core.enterLooking();
  expect(lists(friend).map(({ id, owner: by }) => [id, by])).toEqual([[first, 'Made-up Owner'], [other, 'Other']]);
  expect([friend.seen, friend.core.workspace.get().whose]).toEqual([['Hat'], other]);

  // Offline, what is here opens at once.
  google.fault = 'drop';
  expect(await looking.choose(first)).toBeNull();
  friend.core.enterLooking();
  expect([friend.seen, friend.core.workspace.get().whose]).toEqual([['Hat'], first]);
  google.fault = null;
  await friend.wait(1_000);
  expect(friend.seen.sort()).toEqual(['Hat', 'Scarf']);

  // Opens with it again, also after the app was closed.
  await friend.open();
  expect(friend.core.workspace.get()).toMatchObject({ mode: 'looking', whose: first });
  friend.core.leaveLooking();
  await friend.open();
  expect(friend.core.workspace.get().mode).toBe('real');
  expect(friend.core.real.get().data.records['things']).toHaveProperty('Mine');

  // Taking one off leaves the other.
  expect(await friend.core.drive.looking.end(first)).toBeNull();
  await friend.open();
  expect(lists(friend).map(({ id }) => id)).toEqual([other]);
  expect(await friend.core.drive.looking.choose(other)).toBeNull();
  expect(friend.seen).toEqual(['Hat']);
});

it('doesn’t put a slow list in front of the one tapped after it', async () => {
  const from = await owner('Hat');
  const { link } = await from.core.drive.showing.invite(FRIEND);
  const friend = await friendOf(from);
  const other = second('Other', 'other');
  await friend.core.drive.looking.add(`${other}.${codeOf(link).split('.')[1]}`);
  const first = views()[0]?.id ?? '';
  const { looking } = friend.core.drive;
  await Promise.all([looking.choose(first), looking.choose(other)]);
  expect(looking.state.get().id).toBe(other);
  // And one taken off while it is being fetched stays off.
  const checking = looking.check(other);
  await looking.end(other);
  await checking;
  expect(lists(friend).map(({ id }) => id)).toEqual([first]);
});

it('keeps the one list that somebody had open in 0.10', async () => {
  const friend = await friendOf(await owner('Hat'));
  vi.stubGlobal('indexedDB', friend.storage);
  const database = await openDatabase(APP);
  const [list] = (await database.get('settings', 'lookedLists')) as LookedList[];
  const data = await database.get('settings', `lookedData:${list?.id}`);
  const { email: _, ...rest } = list ?? { email: null };
  await database.put('settings', { ...rest, data }, 'lookedAt');
  for (const key of ['lookedLists', 'lookingAt', `lookedData:${list?.id}`]) await database.delete('settings', key);
  google.fault = 'drop';
  await friend.open();
  expect([friend.core.workspace.get().mode, friend.seen]).toEqual(['looking', ['Hat']]);
  expect(await database.get('settings', 'lookedAt')).toBeUndefined();
  await friend.open();
  expect([lists(friend).length, friend.seen]).toEqual([1, ['Hat']]);
  google.fault = null;
  await friend.wait();
  expect(lists(friend)).toMatchObject([{ owner: 'Made-up Owner', email: google.email }]);
});

it('says so when the wrong file was chosen', async () => {
  const from = await owner('Hat');
  const { link } = await from.core.drive.showing.invite(FRIEND);
  const friend = await new Device('friend-pass').open();
  await friend.signIn();
  const { looking } = friend.core.drive;
  expect(await looking.add(codeOf(link))).toEqual({ needs: 'pick', isAgain: false });
  await looking.pick(codeOf(link));
  expect(await looking.add(codeOf(link))).toEqual({ needs: 'pick', isAgain: true });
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
  expect(await b.core.drive.showing.shownTo()).toMatchObject({ canOpen: false, isFromHere: false, people: [{ email: FRIEND }] });
  await expect(b.core.drive.showing.invite(FRIEND)).rejects.toThrow('another passphrase');
});

describe.each(['open', 'locked'] as const)('after the owner added the app again, with data shown as “%s”', (showing) => {
  async function again(passphrase: string) {
    const from = await owner('Hat');
    from.showing = showing;
    await from.open();
    const friend = new Device('friend-pass');
    friend.showing = showing;
    const { link } = await from.core.drive.showing.invite(FRIEND);
    await friend.open();
    await friend.signIn();
    pickIt();
    expect(await friend.core.drive.looking.add(codeOf(link))).toEqual({ isDone: true });
    friend.core.enterLooking();
    const now = new Device();
    now.showing = showing;
    await now.open();
    now.core.setSetup('done');
    await now.core.backups.setPassphrase(passphrase);
    await now.signIn();
    await now.put('Scarf');
    return { from, friend, now };
  }

  it('shows what is here instead, in the same file and with the same people, and then each change', async () => {
    const { from, friend, now: here } = await again('a new passphrase here');
    const [view] = views();
    await here.wait();
    await friend.wait();
    expect(friend.seen).toEqual(['Hat']);
    expect(await here.core.drive.showing.shownTo()).toMatchObject({ isFromHere: false, canOpen: showing === 'open' });

    const taken = await here.core.drive.showing.takeOver();
    expect(taken).toMatchObject({ isFromHere: true, canOpen: true, people: [{ email: FRIEND }] });
    // Since when they could look is kept with the key that opens what was noted.
    expect(taken.people[0]?.since === null).toBe(showing === 'locked');
    expect(views().map(({ id }) => id)).toEqual([view?.id]);
    if (showing === 'locked') expect(await friend.core.drive.looking.add(codeOf(taken.link))).toEqual({ isDone: true });
    await friend.wait();
    expect(friend.seen).toEqual(['Scarf']);
    await here.put('Gloves');
    await here.wait();
    await friend.wait();
    expect(friend.seen.sort()).toEqual(['Gloves', 'Scarf']);
    // The other device, if there still is one, doesn't write over it.
    await from.put('Old');
    await from.wait();
    expect(await from.core.drive.showing.shownTo()).toMatchObject({ isFromHere: false });
    await friend.wait();
    expect(friend.seen.sort()).toEqual(['Gloves', 'Scarf']);
  });
});

it('needs no taking over once both sync, as after adding the app again and getting the data back', async () => {
  const from = await owner('Hat');
  await from.core.drive.sync?.start();
  const friend = await friendOf(from);
  const here = await new Device().open();
  here.core.setSetup('started');
  await here.signIn();
  expect(await here.core.drive.sync?.start()).toMatchObject({ needs: 'passphrase' });
  expect(await here.core.drive.sync?.start({ passphrase: PASSPHRASE })).toEqual({ isDone: true });
  expect(await here.core.drive.showing.shownTo()).toMatchObject({ isFromHere: true, canOpen: true });
  await here.put('Scarf');
  await here.wait();
  await here.wait();
  await friend.wait();
  expect(friend.seen.sort()).toEqual(['Hat', 'Scarf']);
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
  expect((await from.core.drive.showing.shownTo()).people).toHaveLength(250);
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

/** As in an app whose owners send no link. */
async function openly(pass?: string): Promise<Device> {
  const made = new Device(pass);
  made.showing = 'open';
  await made.open();
  return made;
}

it('needs no link where the app says so, on a second device too', async () => {
  const from = await openly();
  from.core.setSetup('done');
  await from.put('Hat');
  await from.core.backups.setPassphrase(PASSPHRASE);
  await from.signIn();
  await from.core.drive.showing.invite(FRIEND);
  const friend = await openly('friend-pass');
  await friend.signIn();
  const { looking } = friend.core.drive;
  expect(await looking.find()).toEqual({ found: [], isAgain: false });
  expect(await looking.pickAny('add')).toBeNull();
  expect(JSON.parse(sessionStorage.getItem(`${APP}:pick`) ?? '{}')).toMatchObject({ file: null, type: `application/vnd.${APP}.shown`, code: 'add' });
  pickIt();
  const [view] = views();
  const found = [{ id: view?.id, owner: 'Made-up Owner', email: google.email }];
  expect(await looking.find()).toEqual({ found, isAgain: true });
  expect(await looking.addFound(view?.id ?? '')).toEqual({ isDone: true });
  friend.core.enterLooking();
  expect(friend.seen).toEqual(['Hat']);
  expect(await looking.find()).toEqual({ found: [], isAgain: false });
  await from.put('Scarf');
  await from.wait();
  await friend.wait();
  expect(friend.seen).toEqual(['Hat', 'Scarf']);

  const second = await openly('friend-pass');
  await second.signIn();
  expect(await second.core.drive.looking.find()).toEqual({ found, isAgain: false });
  // The owner's own list and backups never carry a key.
  for (const role of ['people', 'backup', 'sync']) for (const { bytes } of google.in(APP, role)) expect(bytes.toString().startsWith('{')).toBe(true);
  await from.core.drive.showing.block((await from.core.drive.showing.shownTo()).people[0] as Person);
  expect(await second.core.drive.looking.find()).toEqual({ found: [], isAgain: false });
});

it('asks for a link where the owner’s app locks it, and sends the copy again once the app stops doing so', async () => {
  const from = await owner('Hat');
  const friend = await friendOf(from);
  const other = await openly('friend-pass');
  await other.signIn();
  const id = views()[0]?.id ?? '';
  expect(await other.core.drive.looking.addFound(id)).toEqual({ problem: 'What Made-up Owner shows is locked. Ask them for their link.' });
  expect(other.core.drive.looking.lists.get()).toEqual([]);
  from.showing = 'open';
  await from.open();
  await from.wait();
  expect(views().map((file) => file.id)).toEqual([id]);
  expect(await other.core.drive.looking.addFound(id)).toEqual({ isDone: true });
  // Whoever came with the link goes on as before.
  await friend.wait();
  expect(friend.seen).toEqual(['Hat']);
  expect(friend.core.drive.looking.state.get().problem).toBeNull();
});

describe('when Google isn’t reached before the app is left', () => {
  const viewersNow = () => views()[0]?.viewers.map(({ email }) => email);
  const waitingFor = (from: Device) => from.core.drive.showing.unfinished.get().map(({ email, want }) => [email, want]);
  /** Cuts the connection at the nth request from now, as an iPhone does to an app that is left. */
  function cutAt(nth: number): void {
    const { answer } = google;
    let asked = 0;
    google.answer = (...sent) => ((asked += 1) >= nth ? null : answer(...sent));
    restore = () => { google.answer = answer; };
  }
  let restore: () => void = () => undefined;

  it('blocks them by itself once the app opens again, and says so until then', async () => {
    const from = await owner('Hat');
    await from.core.drive.showing.invite(FRIEND);
    const person = await personOf(from);
    google.fault = 'drop';
    await expect(from.core.drive.showing.block(person)).rejects.toThrow();
    await from.open();
    expect(waitingFor(from)).toEqual([[FRIEND, 'blocked']]);
    expect(viewersNow()).toEqual([FRIEND]);
    google.fault = null;
    await from.wait();
    expect(viewersNow()).toEqual([]);
    expect(waitingFor(from)).toEqual([]);
    expect(await from.core.drive.showing.shownTo()).toMatchObject({ people: [{ email: FRIEND, viewerId: null }] });
    await from.open();
    expect(waitingFor(from)).toEqual([]);
  });

  it.each(['block', 'remove', 'let back in'] as const)('finishes “%s” wherever it was cut off', async (job) => {
    const from = await owner('Hat');
    const { showing } = from.core.drive;
    for (let nth = 1, isDone = false; !isDone; nth += 1) {
      await showing.invite(FRIEND);
      const person = await personOf(from);
      if (job === 'let back in') await showing.block(person);
      cutAt(nth);
      isDone = await (job === 'block' ? showing.block(person) : job === 'remove' ? showing.remove(person) : showing.invite(FRIEND)).then(() => true, () => false);
      restore();
      await from.wait();
      expect([nth, waitingFor(from)]).toEqual([nth, []]);
      expect([nth, viewersNow()]).toEqual([nth, job === 'let back in' ? [FRIEND] : []]);
      const { people } = await showing.shownTo();
      expect([nth, people.map(({ viewerId }) => viewerId === null)]).toEqual([nth, job === 'block' ? [true] : job === 'remove' ? [] : [false]]);
      // With nobody left it is empty, and with somebody it isn't.
      expect([nth, views()[0]?.appProperties['paused']]).toEqual([nth, job === 'let back in' ? 'no' : 'yes']);
      expect(nth).toBeLessThan(40);
    }
  });

  it('does only what was wanted last', async () => {
    const from = await owner('Hat');
    const { showing } = from.core.drive;
    await showing.invite(FRIEND);
    await showing.block(await personOf(from));
    google.fault = 'drop';
    await expect(showing.invite(FRIEND)).rejects.toThrow();
    await expect(showing.block({ email: FRIEND, name: null, viewerId: null, since: null })).rejects.toThrow();
    google.fault = null;
    await from.wait();
    expect(viewersNow()).toEqual([]);
    expect(waitingFor(from)).toEqual([]);
  });

  it.each(['block', 'remove'] as const)('never lets in somebody after another device chose “%s”', async (job) => {
    const a = await owner('Hat');
    expect(await a.core.drive.sync?.start()).toEqual({ isDone: true });
    await a.core.drive.showing.invite(FRIEND);
    await a.core.drive.showing.block(await personOf(a));
    const b = await new Device().open();
    b.core.setSetup('done');
    await b.core.backups.setPassphrase('other made up words');
    await b.signIn();
    expect(await b.core.drive.sync?.start({ passphrase: PASSPHRASE })).toEqual({ isDone: true });
    google.fault = 'drop';
    await expect(a.core.drive.showing.invite(FRIEND)).rejects.toThrow();
    google.fault = null;
    ahead += 1_000;
    await b.core.drive.showing.invite(FRIEND);
    ahead += 1_000;
    await b.core.drive.showing[job](await personOf(b));
    await a.wait();
    expect(viewersNow()).toEqual([]);
    expect(waitingFor(a)).toEqual([]);
  });

  it('lets an old invitation lapse, but never a block', async () => {
    const from = await owner('Hat');
    const { showing } = from.core.drive;
    await showing.invite(FRIEND);
    const person = await personOf(from);
    google.fault = 'drop';
    await expect(showing.block(person)).rejects.toThrow();
    await expect(showing.invite('second at made-up.test'.replace(' at ', '@'))).rejects.toThrow();
    google.fault = null;
    await from.wait(25 * 60 * 60_000);
    expect(viewersNow()).toEqual([]);
    expect(waitingFor(from)).toEqual([]);
  });

  it('doesn’t try an address that Google refuses again, and says why', async () => {
    const from = await owner('Hat');
    const { showing } = from.core.drive;
    await expect(showing.invite(REFUSED)).rejects.toThrow('wouldn’t share');
    expect(showing.unfinished.get()).toEqual([]);
    google.fault = 'drop';
    await expect(showing.invite(REFUSED)).rejects.toThrow();
    google.fault = null;
    await from.wait();
    expect(showing.unfinished.get()).toMatchObject([{ problem: expect.stringContaining('wouldn’t share') }]);
    const before = google.asked.length;
    await from.wait();
    expect(google.asked.slice(before).filter((asked) => asked.startsWith('POST'))).toEqual([]);
    await showing.remove({ email: REFUSED, name: null, viewerId: null, since: null });
    expect(showing.unfinished.get()).toEqual([]);
  });
});
