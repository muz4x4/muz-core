import { findShownCode, openShown, readShownCode, takeKey } from '../backup';
import { changeFormat, isRecord, NewerVersionError, readSavedData, type RecordKinds, type SavedData, type Timestamp } from '../domain';
import { createStore, type DriveLooking, type LookAnswer, type LookedPerson, type LookingState } from '../services';
import type { LookedList, SettingsStore } from '../storage';
import { DriveError, type GoogleDrive } from './googleDrive';

/** Google says the same of a file that is gone and of one it can't find just now, so it is asked twice before the copy goes. */
const ASK_AGAIN_AFTER = 15_000;
/** The ones that aren't open are asked about when the user comes back to the app, but no more often than this. */
const ASK_OTHERS_AFTER = 60_000;

interface Tools {
  google: GoogleDrive;
  settings: SettingsStore;
  kinds: RecordKinds;
  repoName: string;
  account(): string;
  /** Runs one job at a time, signed in to the right account. What it throws has words for the user. */
  run<T>(work: () => Promise<T>): Promise<T>;
  /** Comes back to `code`'s screen. With no file, Google's list has whatever others show, or everything for `isOtherWay`. */
  pick(code: string, fileId: string | null, isOtherWay: boolean): Promise<string | null>;
  /** Whether the user has just been to Google's list for this file. True only once. */
  hasPicked(fileId: string | null): boolean;
  now(): Timestamp;
}

const NOBODY: LookingState = { owner: null, id: null, data: null, changedAt: null, checkedAt: null, isOffline: false, problem: null };
const textOf = (error: unknown): string => (error instanceof Error ? error.message : 'Something went wrong. Try again.');
const dataOf = (id: string) => `lookedData:${id}` as const;

/**
 * Shows what other people show, as in docs/showing.md. It only ever reads their files. What it fetched is kept apart from
 * the user's own data, and each person's from the others'. Only the one that is open is in memory.
 */
export async function createLooking({ google, settings, kinds, repoName, account, run, pick, hasPicked, now }: Tools) {
  let kept: LookedList[] = (await settings.get('lookedLists')) ?? [];
  /** From 0.10, until it has been moved. */
  const old = await settings.get('lookedAt');
  /** The one in `state`. */
  let openId: string | null = null;
  let isOpen = false;
  let isAside = false;
  /** Grows with every tap, so that a slow one can't take the place of a later one. */
  let turn = 0;
  const triedAt = new Map<string, Timestamp>();
  const checkedAt = new Map<string, Timestamp>();
  const goneSince = new Map<string, Timestamp>();
  const wanted = new Set<string>();
  const state = createStore<LookingState>(NOBODY);
  const lists = createStore<LookedPerson[]>([]);

  const find = (id: string | null) => kept.find((list) => list.id === id);
  const checked = (list: LookedList) => checkedAt.get(list.id) ?? list.checkedAt;
  function tell(): void {
    lists.set(kept.map((list) => ({ id: list.id, owner: list.owner, email: list.email, code: `${list.id}.${list.key}`, isHere: list.sum !== null, isGone: list.isGone ?? false, isNews: list.isNews ?? false, changedAt: list.changedAt, checkedAt: checked(list) })));
  }

  let lastChange: Promise<unknown> = Promise.resolve();
  /** Another window may have changed the list, so each change is made to what is saved, one at a time. */
  function change(make: (saved: LookedList[]) => LookedList[]): Promise<void> {
    const changing = lastChange.then(async () => {
      const next = make((await settings.read('lookedLists')) ?? []);
      await settings.set('lookedLists', next);
      kept = next;
      tell();
    });
    lastChange = changing.catch(() => undefined);
    return changing;
  }
  const put = (list: LookedList) => change((saved) => saved.map((one) => (one.id === list.id ? list : one)));

  /** Brings it to this app's formats, which may be newer than the owner's. */
  async function read(list: LookedList, data: SavedData): Promise<LookingState> {
    const { owner, id, changedAt } = list;
    const about = { owner, id, changedAt, checkedAt: checked(list), isOffline: false };
    try {
      return { ...about, data: await changeFormat(readSavedData(data, kinds), kinds), problem: null };
    } catch (error) {
      return { ...about, data: null, problem: error instanceof NewerVersionError ? `${owner} has a newer version of the app. Update this one to see their data.` : `What ${owner} shows can’t be read.` };
    }
  }
  function open(next: LookingState): void {
    openId = next.id;
    state.set(next);
    note();
  }
  /** So that the app opens with the same one again. */
  function note(): void {
    void ((isOpen || isAside) && openId !== null ? settings.set('lookingAt', openId) : settings.remove('lookingAt')).catch(() => undefined);
  }

  // The one list of 0.10. It goes only once it is safe in its new place, so an update that is cut off starts this again.
  if (old && !find(old.id)) {
    const { data, ...about } = old;
    const list: LookedList = { ...about, sum: old.sum ?? '', email: null };
    try {
      await settings.set(dataOf(old.id), data);
      await change((saved) => [...saved.filter(({ id }) => id !== old.id), list]);
      await settings.remove('lookedAt');
    } catch {
      kept = [...kept, list];
    }
  } else if (old) await settings.remove('lookedAt').catch(() => undefined);
  tell();
  const last = await settings.get('lookingAt');
  const first = [find(last ?? null), ...kept].find((list) => list && list.sum !== null);
  const firstData = first && ((await settings.get(dataOf(first.id))) ?? (old?.id === first.id ? old.data : undefined));
  if (first && firstData) {
    state.set(await read(first, firstData));
    openId = first.id;
  }
  for (const { id } of kept) wanted.add(id);

  /** False if the user took it off the list meanwhile. */
  async function keep(list: LookedList, data: SavedData): Promise<boolean> {
    await settings.set(dataOf(list.id), data);
    checkedAt.delete(list.id);
    await put(list);
    if (find(list.id)) return true;
    await settings.remove(dataOf(list.id));
    return false;
  }

  async function fetchIt(list: LookedList, sum: string | null): Promise<{ list: LookedList; data: SavedData }> {
    const { key: own, text } = takeKey(await google.readOther(list.id));
    const key = own ?? list.key;
    if (key === '') throw new NeedsLinkError(`What ${list.owner} shows is locked. Ask them for their link.`);
    const contents = await openShown(repoName, text, key);
    const { formats, records, changedAt } = isRecord(contents) ? contents : {};
    const data = { formats, records } as SavedData;
    // Google should always say. If it doesn't, this is fetched each time.
    const { isGone: _, isNews: __, ...about } = list;
    return { data, list: { ...about, key, sum: sum ?? '', changedAt: typeof changedAt === 'number' ? changedAt : null, checkedAt: now() } };
  }

  /** Who it was stays on the list, so that they can show it again. */
  async function takeAway(list: LookedList): Promise<void> {
    await settings.remove(dataOf(list.id));
    await put({ ...list, sum: null, isGone: true, isNews: true });
    goneSince.delete(list.id);
    if (openId === list.id) open(NOBODY);
  }

  /** Asks only for what the file adds up to, and fetches the file if that has changed. */
  const check = (id: string) => run(async () => {
    const list = find(id);
    if (!list) return;
    const { owner } = list;
    if (list.account !== account()) throw new WrongAccountError(`You’re signed in to another Google account. ${owner} let ${list.account} look.`);
    const there = await google.lookAtOther(id);
    if (!there) {
      const since = goneSince.get(id);
      if (list.isGone) return;
      if (since === undefined) goneSince.set(id, now());
      else if (now() - since >= ASK_AGAIN_AFTER) await takeAway(list);
      return;
    }
    goneSince.delete(id);
    if (there.sum === null || there.sum !== list.sum) {
      const got = await fetchIt({ ...list, owner: there.owner, email: there.email }, there.sum);
      if (!(await keep(got.list, got.data)) || openId !== id) return;
      const next = await read(got.list, got.data);
      if (openId === id) open(next);
      return;
    }
    // Such as for one from 0.10, which has no address.
    if (there.owner !== list.owner || there.email !== list.email) await put({ ...list, owner: there.owner, email: there.email });
    // Only says when, so it needn't be kept each time.
    checkedAt.set(id, now());
    tell();
    if (openId === id) state.set({ ...state.get(), owner: there.owner, checkedAt: now(), isOffline: false, problem: state.get().data ? null : state.get().problem });
  });

  const take = ({ id, key }: { id: string; key: string }): Promise<LookAnswer> => run<LookAnswer>(async () => {
    const there = await google.lookAtOther(id);
    const isAgain = hasPicked(id);
    if (!there) return { needs: 'pick' as const, isAgain };
    if (there.isMine) return { problem: 'That link is for the people you let look at your own data. Send it to them.' };
    const list: LookedList = { id, key, owner: there.owner, email: there.email, account: account(), sum: null, changedAt: null, checkedAt: null };
    // Before it goes on the list, because a wrong link opens nothing.
    const got = await fetchIt(list, there.sum);
    // On the list before its data is here, so that no data is ever left behind with nothing to name it. An older copy of
    // the same person's, which is gone, makes way.
    const isOld = (one: LookedList) => one.isGone === true && one.email !== null && one.email === there.email && one.account === list.account;
    await change((saved) => (saved.some((one) => one.id === id) ? saved.map((one) => (one.id === id ? { ...one, key: got.list.key, account: list.account } : one)) : [...saved.filter((one) => !isOld(one)), list]));
    if (await keep(got.list, got.data)) {
      turn += 1;
      open(await read(got.list, got.data));
    }
    wanted.delete(id);
    return { isDone: true as const };
  }).catch((error: unknown) => ({ problem: error instanceof Error && error.name === 'BackupError' ? 'That link doesn’t open the file. Ask for a new one.' : textOf(error) }));

  const looking: DriveLooking = {
    state,
    lists,
    codeIn: findShownCode,
    add: (code) => take(readShownCode(code)),
    addFound: (id) => take({ id, key: '' }),
    find: () => run(async () => {
      const isAgain = hasPicked(null);
      const shown = await google.listOthers();
      return { found: shown.filter(({ id }) => find(id)?.sum == null), isAgain };
    }).catch((error: unknown) => ({ problem: textOf(error) })),
    pick: (code, isOtherWay = false) => pick(code, readShownCode(code).id, isOtherWay),
    pickAny: (screen, isOtherWay = false) => pick(screen, null, isOtherWay),
    async choose(id) {
      const mine = (turn += 1);
      const list = find(id);
      const data = list && (await settings.read(dataOf(id)).catch(() => undefined));
      if (!list || !data) return 'It isn’t on this device just now.';
      const next = await read(list, data);
      if (turn !== mine) return null;
      if (!next.data) return next.problem;
      triedAt.delete(id);
      open(next);
      return null;
    },
    async check(id) {
      triedAt.set(id, now());
      try {
        await check(id);
        if (!goneSince.has(id)) wanted.delete(id);
        return null;
      } catch (error) {
        wanted.delete(id);
        const { cause } = error as Error;
        const isOffline = cause instanceof DriveError && ['unreachable', 'busy', 'signed-out'].includes(cause.reason);
        if (openId === id) state.set({ ...state.get(), isOffline, problem: isOffline ? null : textOf(error) });
        return textOf(error);
      }
    },
    dismiss: (id) => change((saved) => saved.map((list) => (list.id === id ? { ...list, isNews: false } : list))).catch(() => undefined),
    wasOpen: last !== undefined && last === openId,
    setOpen(next) {
      if (next === true && !isOpen && openId) triedAt.delete(openId);
      isOpen = next === true;
      isAside = next === 'aside';
      note();
    },
    async end(id) {
      try {
        await settings.remove(dataOf(id));
        await change((saved) => saved.filter((list) => list.id !== id));
      } catch (error) {
        return textOf(error);
      }
      if (openId === id) open(NOBODY);
      return null;
    },
  };
  const isTriedSince = (id: string, every: number) => Math.abs(now() - (triedAt.get(id) ?? -Infinity)) < every;
  return {
    looking,
    /** The one in front of the user, when it is time. While Google says it is gone it is asked again soon. */
    due: (every: number): string | null => (isOpen && openId !== null && !isTriedSince(openId, goneSince.has(openId) ? ASK_AGAIN_AFTER : every) ? openId : null),
    /** One of the rest that hasn't been asked about since the user came to the app. */
    otherDue: (): string | null => kept.find(({ id, account: of }) => wanted.has(id) && !(isOpen && id === openId) && of === account() && !isTriedSince(id, goneSince.has(id) ? ASK_AGAIN_AFTER : 0))?.id ?? null,
    lookAgain(): void {
      if (openId) triedAt.delete(openId);
      for (const { id } of kept) if (!isTriedSince(id, ASK_OTHERS_AFTER)) wanted.add(id);
    },
  };
}

class NeedsLinkError extends Error {
  override name = 'LockedDataError';
}
class WrongAccountError extends Error {
  override name = 'AccountDataError';
}
