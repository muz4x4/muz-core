import { findShownCode, newShownKey, readShownCode, sealShown, shownCode } from '../backup';
import { plainText, type Timestamp } from '../domain';
import { createStore, type Backups, type DataStore, type DriveLinks, type LinkedPerson, type UnfinishedLink } from '../services';
import type { LinkWish, SettingsStore } from '../storage';
import { sha256, type DriveFile, type GoogleDrive } from './googleDrive';

/** After the last change made here, so each copy holds a run of them, and syncing goes first. */
const SEND_AFTER = 3_000;
/** All of every copy goes each time, so many or big ones go less often. */
const BIG = 200_000;
const SEND_BIG_AFTER = 60_000;
/** How often a device with no links looks whether another one has made any. Only after a change. */
const LOOK_EVERY = 10 * 60_000;
/** A device that was sending just then may have put the data back, so a blocked copy is looked at once more. */
const LOOK_AFTER_BLOCK = 90_000;
const CARRY_ON_AFTER = 5_000;
const CARRY_ON_LONGEST = 5 * 60_000;
/** Somebody let in this long ago may have been forgotten about, so it needs a new tap. A block never lapses. */
const LET_IN_LAPSES_AFTER = 24 * 60 * 60_000;
/** Google's own list can lag this far behind. */
const LIST_LAGS_FOR = 60_000;
/** Google's own limit for a property is 124 characters as it counts them, which an emoji takes several of. */
const LONGEST_NAME = 40;
const LONGEST_NAME_IN_BYTES = 120;

interface Tools {
  google: GoogleDrive;
  real: DataStore;
  backups: Backups;
  settings: SettingsStore;
  version: string;
  repoName: string;
  appName: string;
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
class LinkError extends Error {
  override name = 'LinkDataError';
}
/** Trying again by itself wouldn't help. */
class FinalError extends LinkError {}

/**
 * Gives each person a copy of the user's data of their own, which their private link opens, as in docs/showing.md. So one
 * can be emptied without touching the others, and filled again without a new link. Everything about it is in the file
 * itself, for all the user's devices. Nothing is ever read back from it, so nothing of the user's can be lost.
 */
export async function createLinks({ google, real, backups, settings, version, repoName, appName, device, deviceId, account, folder, syncing, mayShow, run, now }: Tools) {
  /** The data that was dealt with last. */
  let handled: unknown = null;
  let lookedAt = -Infinity;
  let sentAt = -Infinity;
  /** Of each copy, as it was last sent from here. */
  const sizes = new Map<string, number>();
  let hasAny = false;
  let lookAgainAt = Infinity;
  /** What this device has just done. Null for one that it removed. */
  const recent = new Map<string, { file: DriveFile | null; at: Timestamp }>();
  let wishes: LinkWish[] = (await settings.get('linkWishes')) ?? [];
  const unfinished = createStore<UnfinishedLink[]>([]);
  let isKept = true;
  /** Of the wishes being carried out. */
  let busy = 0;
  let failures = 0;
  let carryOnAfter = 0;
  let called: { account: string; name: string } | null = null;

  const note = (id: string, file: DriveFile | null) => { recent.set(id, { file, at: now() }); };
  async function findAll(): Promise<DriveFile[]> {
    const listed = await google.listLinks();
    lookedAt = now();
    const all = new Map(listed.map((file) => [file.id, file]));
    for (const [id, { file, at }] of recent) {
      if (Math.abs(now() - at) > LIST_LAGS_FOR) recent.delete(id);
      else if (file) all.set(id, file);
      else all.delete(id);
    }
    hasAny = all.size > 0;
    return [...all.values()].sort((one, other) => one.createdAt - other.createdAt || (one.id < other.id ? -1 : 1));
  }

  /** It is in the file's details, which Google gives only to the user's own apps. */
  async function keyOf(file: DriveFile): Promise<string | null> {
    const found = file.note === null ? null : await backups.openNote(file.note);
    return typeof found === 'object' && found !== null && 'key' in found && typeof found.key === 'string' ? found.key : null;
  }
  /** A device that doesn't sync has data of its own. So it writes only what it wrote last, and the others leave that alone. */
  const isFromHere = (file: DriveFile) => file.deviceId === deviceId() || (syncing() !== 'off' && file.isSynced);

  async function ownName(): Promise<string> {
    if (called?.account !== account()) called = { account: account(), name: (await google.userName())?.slice(0, 60) ?? 'Someone' };
    return called.name;
  }
  const printOf = async () => (await sha256(`${await ownName()}${plainText(real.get().data)}`)).slice(0, 32);
  const about = (id: string, who: string) => ({ id, name: `${who} can look (${appName})`, role: 'link' as const, deviceId: deviceId(), device });

  /** Takes the user's data out of it. Their app then takes it off their device. */
  async function empty(file: DriveFile, key: string, more: { who?: string; since?: Timestamp } = {}): Promise<void> {
    note(file.id, await google.replace({ ...about(file.id, file.who ?? ''), same: 'nothing', isSynced: file.isSynced, isPaused: true, ...more }, await sealShown(repoName, { owner: await ownName() }, key)));
    lookAgainAt = now() + LOOK_AFTER_BLOCK;
  }

  /** With no `file` it makes it. `letIn` also ends a block, which a plain change never does. */
  async function send(file: DriveFile | null, { id, key, who }: { id: string; key: string; who: string }, { letIn = null, isTaken = false }: { letIn?: Timestamp | null; isTaken?: boolean } = {}): Promise<void> {
    // This window's data would be older than what is saved.
    if (!(await real.isCurrent())) throw new LinkError('Your data was changed in another window. Close and reopen the app, then try again.');
    const { data, backup } = real.get();
    const same = await printOf();
    const text = await sealShown(repoName, { ...data, changedAt: backup.lastChangeAt, appVersion: version, owner: await ownName() }, key);
    const details = {
      ...about(id, who), same, note: await backups.sealNote({ key }),
      // A device that stops syncing mustn't shut out the others. One that takes over means to.
      isSynced: syncing() !== 'off' || (!isTaken && (file?.isSynced ?? false)),
      ...(letIn === null ? {} : { who, isPaused: false, since: letIn }),
    };
    const sent = file ? await google.replace(details, text) : await google.create(details, text, await folder());
    sizes.set(id, text.length);
    sentAt = now();
    note(id, sent);
    // Another of the user's devices blocked them meanwhile.
    if (sent.isPaused) await empty(sent, key);
  }

  const isSame = (one: LinkWish, other: LinkWish) => one.id === other.id && one.askedAt === other.askedAt;
  async function keepWishes(next: LinkWish[]): Promise<void> {
    wishes = next;
    unfinished.set(next.map(({ id, who, want }) => ({ id, name: who, want })));
    // If it can't be kept, blocking somebody matters more. It then lasts only while the app is open.
    isKept = await (next.length > 0 ? settings.set('linkWishes', next) : settings.remove('linkWishes')).then(() => true, () => false);
  }
  const forget = (wish: LinkWish) => keepWishes(wishes.filter((one) => !isSame(one, wish)));
  await keepWishes(wishes);

  /** Each step can be done twice. So whatever was cut off, and wherever, it starts again from the first. */
  async function carryOut(wish: LinkWish, isAgain: boolean): Promise<void> {
    const { id, key, who, want, askedAt, isBack } = wish;
    const file = await google.look(id);
    if (isAgain && want === 'look' && now() - askedAt > LET_IN_LAPSES_AFTER) return;
    // Any of the user's devices may have done something else with it since.
    if (isAgain && want !== 'gone' && (file?.since ?? 0) > askedAt) return;
    if (want === 'look') {
      if (!mayShow()) throw new LinkError('Your data can’t be shown to anyone just now.');
      if (!file && isBack) throw new FinalError(`${who}’s copy is gone from your Google Drive, so their link can’t work again. Invite them again.`);
      await send(file, { id, key, who }, { letIn: askedAt });
      // After that, so that nobody is ever let in to an empty one.
      await google.openLink(id);
      hasAny = true;
      return;
    }
    if (!file) return note(id, null);
    // Also before it goes, because Google still gives what is in the bin to whoever has the link.
    await empty(file, key, { who, since: askedAt });
    if (want === 'blocked') return;
    await google.closeLink(id);
    await google.bin(id);
    note(id, null);
  }
  /** In the line of jobs. By its turn the user may have wanted something else for the same person. */
  const carry = (wish: LinkWish, isAgain: boolean) => run(async () => {
    if (!wishes.some((one) => isSame(one, wish))) return;
    await carryOut(wish, isAgain);
    await forget(wish);
  });

  async function ask(wish: Omit<LinkWish, 'account' | 'askedAt'>): Promise<void> {
    const before = wishes.find(({ id }) => id === wish.id);
    const next: LinkWish = { ...wish, account: account(), askedAt: Math.max(now(), (before?.askedAt ?? 0) + 1) };
    busy += 1;
    try {
      // Before Google hears of it, because an iPhone stops an app that is left.
      await keepWishes([...wishes.filter((one) => one !== before), next]);
      await carry(next, false);
    } catch (error) {
      if (error instanceof FinalError) await forget(next);
      else carryOnAfter = now() + CARRY_ON_AFTER;
      throw error;
    } finally {
      busy -= 1;
    }
  }
  async function askAbout({ id, name, link }: LinkedPerson, want: LinkWish['want']): Promise<void> {
    // Not asked of Google, because a block has to be kept even when there is no connection.
    const code = findShownCode(link);
    const key = wishes.find((one) => one.id === id)?.key ?? (code === null ? null : readShownCode(code).key);
    // Only if somebody has altered the file's details. Emptying it needs no particular key.
    if (!key && want === 'look') throw new LinkError(`${name}’s link can’t be read. Remove them, then invite them again.`);
    await ask({ id, key: key ?? newShownKey(), who: name, want, isBack: want === 'look' });
  }

  const open = () => wishes.filter((one) => one.account === account());
  /** Returns what went wrong last. Shutting people out comes first. */
  async function carryOn(): Promise<unknown> {
    let wrong: unknown = null;
    busy += 1;
    try {
      // Another window may have finished some.
      const kept = isKept ? await settings.read('linkWishes').then((found) => found ?? [], () => null) : null;
      if (kept) await keepWishes(kept);
      for (const wish of open().sort((one, other) => Number(one.want === 'look') - Number(other.want === 'look'))) {
        try {
          await carry(wish, true);
        } catch (error) {
          wrong = error;
          if (error instanceof FinalError) await forget(wish);
        }
      }
    } finally {
      busy -= 1;
    }
    failures = wrong === null ? 0 : failures + 1;
    carryOnAfter = now() + Math.min(CARRY_ON_AFTER * 2 ** failures, CARRY_ON_LONGEST);
    return wrong;
  }

  const toPerson = async (file: DriveFile): Promise<LinkedPerson> => ({
    id: file.id, name: file.who ?? 'Someone', isBlocked: file.isPaused, since: file.since, isFromHere: isFromHere(file),
    link: `${location.origin}${location.pathname.replace(/index\.html$/, '')}#/look/${shownCode(file.id, (await keyOf(file)) ?? '')}`,
  });

  const links: DriveLinks = {
    unfinished,
    list: () => run(async () => {
      const waiting = new Set(wishes.filter(({ want, isBack }) => want === 'look' && !isBack).map(({ id }) => id));
      // One that isn't ready has no link that works yet.
      return Promise.all((await findAll()).filter(({ id }) => !waiting.has(id)).map(toPerson));
    }),
    async invite(name) {
      const who = name.trim().replace(/\s+/g, ' ');
      if (who === '') throw new LinkError('Type a name first.');
      if (who.length > LONGEST_NAME || new TextEncoder().encode(who).length > LONGEST_NAME_IN_BYTES) throw new LinkError('That name is too long. Use a shorter one.');
      if (!mayShow()) throw new LinkError('Your data can’t be shown to anyone just now.');
      const id = await run(async () => {
        if ((await findAll()).some((file) => file.who?.toLowerCase() === who.toLowerCase())) throw new LinkError(`You have a ${who} already. Use another name, so that you can tell them apart.`);
        const [made = ''] = await google.newIds(1);
        return made;
      });
      await ask({ id, key: newShownKey(), who, want: 'look', isBack: false });
      return id;
    },
    block: (person) => askAbout(person, 'blocked'),
    letBackIn: (person) => askAbout(person, 'look'),
    remove: (person) => askAbout(person, 'gone'),
    takeOver: () => run(async () => {
      if (!mayShow()) throw new LinkError('Your data can’t be shown to anyone just now.');
      for (const file of await findAll()) {
        const key = await keyOf(file);
        if (key && !file.isPaused) await send(file, { id: file.id, key, who: file.who ?? '' }, { isTaken: true });
      }
    }),
    async finish() {
      const wrong = await carryOn();
      if (wrong) throw wrong;
    },
  };

  function isDue(): boolean {
    if (now() >= lookAgainAt) return true;
    if (!mayShow() || handled === real.get().data) return false;
    if (!hasAny && now() - lookedAt < LOOK_EVERY) return false;
    const size = [...sizes.values()].reduce((sum, one) => sum + one, 0);
    return Math.abs(now() - (real.get().backup.lastChangeAt ?? 0)) >= SEND_AFTER && syncing() !== 'waiting' && (size < BIG || now() - sentAt >= SEND_BIG_AFTER);
  }

  return {
    links,
    isDue,
    isOwed: () => busy === 0 && now() >= carryOnAfter && open().length > 0,
    carryOn,
    async look(): Promise<void> {
      const { data } = real.get();
      const files = await findAll();
      lookAgainAt = Infinity;
      const same = files.length > 0 ? await printOf() : '';
      const maySend = mayShow();
      for (const file of files) {
        // What the user asked for about this one comes first.
        if (wishes.some(({ id }) => id === file.id)) continue;
        const key = await keyOf(file);
        if (!key) continue;
        if (file.isPaused && file.same !== 'nothing') await empty(file, key);
        else if (maySend && !file.isPaused && file.same !== same && isFromHere(file)) await send(file, { id: file.id, key, who: file.who ?? '' });
      }
      if (maySend) handled = data;
    },
    /** Another device may have written an older copy over one meanwhile. */
    lookAgain(): void {
      handled = null;
      lookedAt = -Infinity;
      [failures, carryOnAfter] = [0, 0];
    },
  };
}
