import { newShownKey, openShown, sealShown, shownCode, takeKey, withKey } from '../backup';
import { isRecord, plainText, type Timestamp } from '../domain';
import { createStore, type Backups, type DataStore, type DriveShowing, type Person, type ShownTo, type UnfinishedPerson } from '../services';
import type { PersonWish, SettingsStore, ShownCopy } from '../storage';
import { DriveError, sha256, shownType, type DriveFile, type GoogleDrive } from './googleDrive';

/** After the last change made here, so one file holds a run of them, and syncing goes first. */
const SEND_AFTER = 3_000;
/** The whole copy goes each time, so a big one goes less often. */
const BIG = 200_000;
const SEND_BIG_AFTER = 60_000;
/** How often a device that shows nothing looks whether another one does. Only after a change. */
const LOOK_EVERY = 10 * 60_000;
/** After something wasn't finished, and then twice as long each time. */
const CARRY_ON_AFTER = 5_000;
const CARRY_ON_LONGEST = 5 * 60_000;
/** An invitation this old may have been forgotten, so it needs a new tap. A block never lapses. */
const INVITE_LAPSES_AFTER = 24 * 60 * 60_000;
/** Longer, so that no device can let in somebody whom another has removed since. */
const REMEMBER_REMOVED_FOR = 2 * INVITE_LAPSES_AFTER;
/** By address, in small letters. `isGone` is somebody who was removed, and isn't shown. */
type Noted = Record<string, { email: string; name: string | null; since: Timestamp; isBlocked: boolean; isGone?: boolean; /** Of the tap, which can be well before Google did it. Missing before 0.15.2. */ askedAt?: Timestamp }>;
const nameless = (email: string): string => email.trim().toLowerCase();

interface Tools {
  google: GoogleDrive;
  real: DataStore;
  backups: Backups;
  settings: SettingsStore;
  version: string;
  repoName: string;
  appName: string;
  /** Without a link, as `showing` in `config.ts` says. */
  isOpen: boolean;
  device: string;
  deviceId(): string;
  account(): string;
  folder(): Promise<string>;
  /** `waiting` has changes of other devices to take in, or of its own to send. */
  syncing(): 'off' | 'waiting' | 'synced';
  /** False while the data here mustn't go anywhere. */
  mayShow(): boolean;
  /** Runs one job at a time, signed in to the right account. What it throws has words for the user. */
  run<T>(work: () => Promise<T>): Promise<T>;
  now(): Timestamp;
}

/** Words for the user. */
class ShowError extends Error {
  override name = 'ShowDataError';
}
/** Trying again by itself wouldn't help. */
class FinalError extends ShowError {}

/**
 * Keeps one copy of the user's data in their Drive for the people they chose, as in docs/showing.md. It is made from the
 * data here and never read back, so whatever becomes of it, nothing of the user's is lost.
 */
export async function createShowing({ google, real, backups, settings, version, repoName, appName, isOpen, device, deviceId, account, folder, syncing, mayShow, run, now }: Tools) {
  let own: ShownCopy | null = (await settings.get('shownCopy')) ?? null;
  /** The data that was dealt with last. */
  let handled: unknown = null;
  let lookedAt = -Infinity;
  let sentAt = -Infinity;
  let size = 0;
  /** Nobody looks at the one there is, so it waits for somebody to be let in. */
  let isPaused = false;
  /** Just made here, so perhaps too new for Google's list. */
  let madePeople: string | null = null;
  /** As the user last saw it. */
  let lastNoted: Noted = {};
  let isKept = true;
  let wishes: PersonWish[] = (await settings.get('personWishes')) ?? [];
  const unfinished = createStore<UnfinishedPerson[]>([]);
  /** Of the wishes being carried out. */
  let busy = 0;
  let failures = 0;
  let carryOnAfter = 0;
  let called: { account: string; name: string } | null = null;

  const mine = () => (own?.account === account() ? own : null);
  async function keep(next: ShownCopy | null): Promise<void> {
    await (next ? settings.set('shownCopy', next) : settings.remove('shownCopy'));
    own = next;
  }

  /** The copy, whichever of the user's devices made it. If two did at the same moment, every device takes the older. */
  async function find(): Promise<DriveFile | null> {
    const listed = (await google.listViews()).sort((one, other) => one.createdAt - other.createdAt || (one.id < other.id ? -1 : 1))[0];
    const known = mine();
    // Google's list can lag behind.
    const file = listed ?? (known && (await google.look(known.id)));
    lookedAt = now();
    if (!file && known) await keep(null);
    isPaused = file?.isPaused ?? false;
    return file?.role === 'view' ? file : null;
  }

  /**
   * The key goes beside the file, locked with the passphrase that the user's devices share. After a new passphrase it can still be
   * read from a copy that needs no link. Null if this device can't open it.
   */
  async function keyOf(file: DriveFile): Promise<string | null> {
    const known = mine();
    if (known?.id === file.id) return known.key;
    const note = file.note === null ? null : await backups.openNote(file.note);
    const key = typeof note === 'object' && note !== null && 'key' in note && typeof note.key === 'string' ? note.key : isOpen ? takeKey(await google.read(file)).key : null;
    if (key) await keep({ ...known, id: file.id, key, account: account() });
    return key;
  }

  /**
   * A device that doesn't sync has data of its own. So it writes only if it wrote last, and a device that syncs leaves the
   * copy of one that doesn't alone. Otherwise two lists could take turns in front of whoever looks.
   */
  const isFromHere = (file: DriveFile) => file.deviceId === deviceId() || (syncing() !== 'off' && file.isSynced);

  /** Without the key, Google could tell when the data is the same as before. It differs once the app's `showing` does, so the copy is sent again then. */
  const printOf = async (key: string) => (await sha256(`${key}${isOpen ? 'open' : ''}${plainText(real.get().data)}`)).slice(0, 32);
  const sealFor = async (contents: object, key: string) => {
    const text = await sealShown(repoName, contents, key);
    return isOpen ? withKey(text, key) : text;
  };

  /** With the owner's name in it, because whoever is let in by several people picks it from a list. */
  async function nameFor(): Promise<string> {
    if (called?.account !== account()) called = { account: account(), name: (await google.userName()) ?? account() };
    return `${called.name.slice(0, 60)}’s data (${appName})`;
  }

  /** With no `file` it makes the first one. */
  async function send(file: DriveFile | null, key: string, id: string, isTaken = false): Promise<DriveFile> {
    // This window's data would be older than what is saved.
    if (!(await real.isCurrent())) throw new ShowError('Your data was changed in another window. Close and reopen the app, then try again.');
    const { data, backup } = real.get();
    const same = await printOf(key);
    const text = await sealFor({ ...data, changedAt: backup.lastChangeAt, appVersion: version }, key);
    const details = {
      id, name: await nameFor(), role: 'view' as const, type: shownType(repoName), deviceId: deviceId(), device, same, note: await backups.sealNote({ key }),
      // A device that stops syncing mustn't shut out the others. One that takes over means to.
      isSynced: syncing() !== 'off' || (!isTaken && (file?.isSynced ?? false)),
    };
    const sent = file ? await google.replace(details, text) : await google.create(details, text, await folder());
    [sentAt, size, handled] = [now(), text.length, data];
    return sent;
  }

  /** Takes the user's data out of it. The file stays, because Google then knows it for whoever picked it before. */
  async function pause(file: DriveFile, key: string): Promise<void> {
    await google.replace({
      id: file.id, name: await nameFor(), role: 'view', type: shownType(repoName), deviceId: deviceId(), device, note: await backups.sealNote({ key }), same: 'nothing', isSynced: file.isSynced, isPaused: true,
    }, await sealFor({}, key));
    isPaused = true;
  }

  async function make(): Promise<DriveFile> {
    const [id = ''] = await google.newIds(1);
    const key = newShownKey();
    // First, so that one whose answer is lost is found again.
    await keep({ ...mine(), id, key, account: account() });
    return send(null, key, id);
  }

  /** Who is on the user's list, by address. What Google says about who can look comes first, so this only adds to it. */
  async function readPeople(key: string): Promise<{ file: DriveFile | null; noted: Noted }> {
    const listed = (await google.listPeople()).sort((one, other) => one.createdAt - other.createdAt || (one.id < other.id ? -1 : 1))[0];
    const file = listed ?? (madePeople === null ? null : await google.look(madePeople));
    if (!file) return { file, noted: {} };
    try {
      const contents = await openShown(repoName, await google.read(file), key);
      return { file, noted: isRecord(contents) && isRecord(contents['people']) ? contents['people'] as Noted : {} };
    } catch (error) {
      // Locked with the key of an earlier copy. It opens nothing any more, so the list starts again.
      if (error instanceof Error && error.name === 'BackupError') return { file, noted: {} };
      throw error;
    }
  }
  async function notePeople(key: string, make: (noted: Noted) => Noted): Promise<void> {
    const { file, noted } = await readPeople(key);
    const people = Object.fromEntries(Object.entries(make(noted)).filter(([, one]) => !one.isGone || now() - one.since < REMEMBER_REMOVED_FOR));
    const text = await sealShown(repoName, { people }, key);
    const details = { name: `People who can look (${appName})`, role: 'people' as const, deviceId: deviceId(), device };
    if (file) await google.replace({ ...details, id: file.id }, text);
    else {
      const [id = ''] = await google.newIds(1);
      madePeople = (await google.create({ ...details, id }, text, await folder())).id;
    }
  }
  const about = (noted: Noted, email: string) => (Object.hasOwn(noted, nameless(email)) ? noted[nameless(email)] : undefined);

  const askedFor = (noted: Noted, email: string): Timestamp | null => about(noted, email)?.askedAt ?? about(noted, email)?.since ?? null;

  async function tell(file: DriveFile | null): Promise<ShownTo> {
    if (!file) return { people: [], link: null, isFromHere: true, canOpen: true };
    const [viewers, key] = [await google.viewers(file.id), await keyOf(file)];
    if (!key) return { people: viewers.map(({ id, email, name }) => ({ email, name, viewerId: id, since: null })), link: null, isFromHere: false, canOpen: false };
    const { noted } = await readPeople(key);
    lastNoted = noted;
    const looking = viewers.map(({ id, email, name }): Person => {
      const note = about(noted, email);
      return { email, name: name ?? note?.name ?? null, viewerId: id, since: note && !note.isBlocked && !note.isGone ? note.since : null };
    });
    const blocked = Object.values(noted).filter(({ isBlocked, email }) => isBlocked && !viewers.some((one) => nameless(one.email) === nameless(email)))
      .map(({ email, name, since }): Person => ({ email, name, viewerId: null, since }));
    return {
      people: [...looking, ...blocked], isFromHere: isFromHere(file), canOpen: true,
      link: viewers.length > 0 ? `${location.origin}${location.pathname.replace(/index\.html$/, '')}#/look/${shownCode(file.id, key)}` : null,
    };
  }

  /**
   * Google refuses them from then on. Once nobody is left, the copy is emptied. It looks who is there itself, because this
   * may be the second try, or another device's work.
   */
  async function shutOut(file: DriveFile, { email, viewerId }: PersonWish): Promise<void> {
    const areThey = (one: { id: string; email: string }) => one.id === viewerId || (email.includes('@') && nameless(one.email) === nameless(email));
    for (const one of (await google.viewers(file.id)).filter(areThey)) await google.removeViewer(file.id, one.id);
    const left = await google.viewers(file.id);
    if (left.some(areThey)) throw new ShowError('Google hasn’t shut them out yet.');
    if (left.length > 0 || file.isPaused) return;
    const key = await keyOf(file);
    if (key) await pause(file, key);
  }

  const isSame = (one: PersonWish, other: PersonWish) => one.email === other.email && one.askedAt === other.askedAt && one.want === other.want;
  const isLast = (wish: PersonWish) => wishes.some((one) => isSame(one, wish));
  async function keepWishes(next: PersonWish[]): Promise<void> {
    wishes = next;
    unfinished.set(next.map(({ email, want, account, isBack, problem }) => ({ email, want, account, isBack: isBack ?? false, problem: problem ?? null })));
    // If it can't be kept, blocking somebody matters more. It then lasts only while the app is open.
    isKept = await (next.length > 0 ? settings.set('personWishes', next) : settings.remove('personWishes')).then(() => true, () => false);
  }
  const forget = (wish: PersonWish) => keepWishes(wishes.filter((one) => !isSame(one, wish)));
  await keepWishes(wishes);

  /** Each step can be done twice. So whatever was cut off, and wherever, it starts again from the first. */
  async function carryOut(wish: PersonWish, isAgain: boolean): Promise<DriveFile | null> {
    const { email, name, want } = wish;
    let file = await find();
    const key = file && (await keyOf(file));
    if (isAgain) {
      const since = key ? askedFor((await readPeople(key)).noted, email) : null;
      if (since !== null && since > wish.askedAt && since !== wish.seen) return file;
      if (want === 'look' && now() - wish.askedAt > INVITE_LAPSES_AFTER) return file;
    }
    const note = (key: string, since: Timestamp) => notePeople(key, (noted) => ({
      ...noted, [nameless(email)]: { email, name: name ?? about(noted, email)?.name ?? null, since, askedAt: wish.askedAt, isBlocked: want === 'blocked', ...(want === 'gone' ? { isGone: true } : {}) },
    }));
    if (want !== 'look') {
      if (!file) return null;
      // First, so that they can't drop off the list. Until Google has shut them out, it still shows that they can look.
      if (key && want === 'blocked') await note(key, wish.askedAt);
      await shutOut(file, wish);
      // They could look until now.
      if (key && (isAgain || want === 'gone')) await note(key, now());
      return file;
    }
    if (!mayShow()) throw new ShowError('Your data can’t be shown to anyone just now.');
    if (file?.isPaused) {
      // Its data goes back in first, so nobody is let in to an empty one.
      if (key) file = await send(file, key, file.id);
      else {
        // Locked with a passphrase that isn't used any more. Nobody can look at it, so nobody loses it.
        await google.bin(file.id);
        file = null;
      }
    }
    file ??= await make();
    const opens = await keyOf(file);
    if (!opens) throw new FinalError('Another of your devices made the copy that others look at, with another passphrase. Use that device, or show what’s on this one instead.');
    await google.addViewer(file.id, email).catch((error: unknown) => {
      throw error instanceof DriveError && error.reason === 'refused' ? new FinalError('Google wouldn’t share with that address. Check that it’s right, and that it’s for a Google account.') : error;
    });
    await note(opens, now());
    return file;
  }

  /** In the line of jobs. By its turn the user may have wanted something else for the same person. */
  const carry = (wish: PersonWish, isAgain: boolean) => run(async () => {
    if (!isLast(wish)) return tell(await find());
    const file = await carryOut(wish, isAgain);
    await forget(wish);
    return tell(file);
  });

  async function ask(want: PersonWish['want'], email: string, name: string | null, viewerId: string | null): Promise<ShownTo> {
    const before = wishes.find((one) => nameless(one.email) === nameless(email));
    const wish: PersonWish = { email, name, want, viewerId, account: account(), askedAt: Math.max(now(), (before?.askedAt ?? 0) + 1), seen: askedFor(lastNoted, email), isBack: want === 'look' && (before?.isBack ?? about(lastNoted, email)?.isBlocked ?? false) };
    busy += 1;
    try {
      // Before Google hears of it, because an iPhone stops an app that is left.
      await keepWishes([...wishes.filter((one) => one !== before), wish]);
      return await carry(wish, false);
    } catch (error) {
      // The user is looking at the answer.
      if (error instanceof FinalError) await forget(wish);
      else carryOnAfter = now() + CARRY_ON_AFTER;
      throw error;
    } finally {
      busy -= 1;
    }
  }

  const open = () => wishes.filter((one) => !one.problem && one.account === account());
  /** Returns what went wrong last. Shutting people out comes first. */
  async function carryOn(): Promise<unknown> {
    let wrong: unknown = null;
    busy += 1;
    try {
      // Another window may have finished some.
      const kept = isKept ? await settings.read('personWishes').then((found) => found ?? [], () => null) : null;
      if (kept) await keepWishes(kept);
      for (const wish of open().sort((one, other) => Number(one.want === 'look') - Number(other.want === 'look'))) {
        try {
          await carry(wish, true);
        } catch (error) {
          wrong = error;
          if (error instanceof FinalError) await keepWishes(wishes.map((one) => (isSame(one, wish) ? { ...one, problem: error.message } : one)));
        }
      }
    } finally {
      busy -= 1;
    }
    failures = wrong === null ? 0 : failures + 1;
    carryOnAfter = now() + Math.min(CARRY_ON_AFTER * 2 ** failures, CARRY_ON_LONGEST);
    return wrong;
  }

  const showing: DriveShowing = {
    unfinished,
    async finish() {
      await keepWishes(wishes.map(({ problem: _, ...wish }) => wish));
      const wrong = await carryOn();
      if (wrong) throw wrong;
      return showing.shownTo();
    },
    shownTo: () => run(async () => tell(await find())),
    async invite(email) {
      if (!mayShow()) throw new ShowError('Your data can’t be shown to anyone just now.');
      const address = email.trim();
      if (!/^\S+@\S+\.\S+$/.test(address)) throw new ShowError('That isn’t an email address.');
      if (address.toLowerCase() === account()) throw new ShowError('That’s your own account. Your own devices use Syncing instead.');
      return ask('look', address, null, null);
    },
    block: ({ email, name, viewerId }) => ask('blocked', email, name, viewerId),
    remove: ({ email, name, viewerId }) => ask('gone', email, name, viewerId),
    takeOver: () => run(async () => {
      if (!mayShow()) throw new ShowError('Your data can’t be shown to anyone just now.');
      const file = await find();
      if (!file) return tell(null);
      // In the same file, or everybody would have to pick it again. With a new key only their link has to change.
      const key = (await keyOf(file)) ?? newShownKey();
      const sent = await send(file, key, file.id, true);
      await keep({ ...mine(), id: file.id, key, account: account() });
      return tell(sent);
    }),
  };

  function isDue(): boolean {
    if (!mayShow() || handled === real.get().data) return false;
    if ((!mine() || isPaused) && now() - lookedAt < LOOK_EVERY) return false;
    return Math.abs(now() - (real.get().backup.lastChangeAt ?? 0)) >= SEND_AFTER && syncing() !== 'waiting' && (size < BIG || now() - sentAt >= SEND_BIG_AFTER);
  }

  return {
    showing,
    isDue,
    isOwed: () => busy === 0 && now() >= carryOnAfter && open().length > 0,
    carryOn,
    async look(): Promise<void> {
      const { data } = real.get();
      const file = await find();
      const key = file && isFromHere(file) ? await keyOf(file) : null;
      if (file && key && !file.isPaused && (file.same !== (await printOf(key)) || file.name !== (await nameFor()))) await send(file, key, file.id);
      else handled = data;
    },
    /** Another device may have written an older copy over it meanwhile. */
    lookAgain(): void {
      handled = null;
      lookedAt = -Infinity;
      [failures, carryOnAfter] = [0, 0];
    },
  };
}
