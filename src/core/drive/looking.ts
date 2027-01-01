import { findShownCode, openShown, readShownCode } from '../backup';
import { changeFormat, isRecord, NewerVersionError, readSavedData, type RecordKinds, type SavedData, type Timestamp } from '../domain';
import { createStore, type DriveLooking, type LookingState } from '../services';
import type { LookedAt, SettingsStore } from '../storage';
import { DriveError, type GoogleDrive } from './googleDrive';

/** Google says the same of a file that is gone and of one it can't find just now, so it is asked twice before the copy goes. */
const ASK_AGAIN_AFTER = 15_000;

interface Tools {
  google: GoogleDrive;
  settings: SettingsStore;
  kinds: RecordKinds;
  repoName: string;
  account(): string;
  /** Runs one job at a time, signed in to the right account. What it throws has words for the user. */
  run<T>(work: () => Promise<T>): Promise<T>;
  pick(code: string, fileId: string, isOtherWay: boolean): Promise<string | null>;
  now(): Timestamp;
}

const NOBODY: LookingState = { owner: null, id: null, data: null, changedAt: null, checkedAt: null, isOffline: false, problem: null };
const textOf = (error: unknown): string => (error instanceof Error ? error.message : 'Something went wrong. Try again.');

/**
 * Shows what another person shows, as in docs/showing.md. It only ever reads their file, and what it fetched is kept apart
 * from the user's own data.
 */
export async function createLooking({ google, settings, kinds, repoName, account, run, pick, now }: Tools) {
  let kept: LookedAt | null = (await settings.get('lookedAt')) ?? null;
  let isOpen = false;
  let triedAt = -Infinity;
  let goneSince: Timestamp | null = null;
  const state = createStore<LookingState>(NOBODY);

  /** Brings it to this app's formats, which may be newer than the owner's. */
  async function show(): Promise<void> {
    if (!kept) return state.set(NOBODY);
    const { owner, id, changedAt, checkedAt } = kept;
    const about = { owner, id, changedAt, checkedAt, isOffline: false };
    try {
      state.set({ ...about, data: await changeFormat(readSavedData(kept.data, kinds), kinds), problem: null });
    } catch (error) {
      state.set({ ...about, data: null, problem: error instanceof NewerVersionError ? `${owner} has a newer version of the app. Update this one to see their data.` : `What ${owner} shows can’t be read.` });
    }
  }
  await show();

  async function keep(next: LookedAt | null): Promise<void> {
    await (next ? settings.set('lookedAt', next) : settings.remove('lookedAt'));
    kept = next;
  }

  async function fetchIt(id: string, key: string, owner: string, sum: string | null): Promise<void> {
    const contents = await openShown(repoName, await google.readOther(id), key);
    const { formats, records, changedAt } = isRecord(contents) ? contents : {};
    const data = { formats, records } as SavedData;
    await keep({ id, key, owner, account: account(), sum, data, changedAt: typeof changedAt === 'number' ? changedAt : null, checkedAt: now() });
    await show();
  }

  /** Asks only for what the file adds up to, and fetches the file if that has changed. */
  const check = () => run(async () => {
    if (!kept) return;
    const { id, key, owner, sum } = kept;
    if (kept.account !== account()) throw new WrongAccountError(`You’re signed in to another Google account. ${owner} let ${kept.account} look.`);
    const there = await google.lookAtOther(id);
    if (!there) {
      if (goneSince !== null && now() - goneSince >= ASK_AGAIN_AFTER) {
        goneSince = null;
        await keep(null);
        state.set({ ...NOBODY, problem: `${owner} no longer shows you their data, so it was taken off this device.` });
      } else goneSince ??= now();
      return;
    }
    goneSince = null;
    if (there.sum === null || there.sum !== sum) return fetchIt(id, key, owner, there.sum);
    kept = { ...kept, checkedAt: now() };
    // Only says when, so it needn't be kept each time.
    state.set({ ...state.get(), checkedAt: kept.checkedAt, isOffline: false, problem: state.get().data ? null : state.get().problem });
  });

  const looking: DriveLooking = {
    state,
    codeIn: findShownCode,
    add: (code) => run(async () => {
      const { id, key } = readShownCode(code);
      const there = await google.lookAtOther(id);
      if (!there) return { needs: 'pick' as const };
      if (there.isMine) return { problem: 'That link is for the people you let look at your own data. Send it to them.' };
      await fetchIt(id, key, there.owner, there.sum);
      return { isDone: true as const };
    }).catch((error: unknown) => ({ problem: error instanceof Error && error.name === 'BackupError' ? 'That link doesn’t open the file. Ask for a new one.' : textOf(error) })),
    pick: (code, isOtherWay = false) => pick(code, readShownCode(code).id, isOtherWay),
    async check() {
      triedAt = now();
      try {
        await check();
        return null;
      } catch (error) {
        const { cause } = error as Error;
        const isOffline = cause instanceof DriveError && ['unreachable', 'busy', 'signed-out'].includes(cause.reason);
        state.set({ ...state.get(), isOffline, problem: isOffline ? null : textOf(error) });
        return textOf(error);
      }
    },
    setOpen(next) {
      if (next && !isOpen) triedAt = -Infinity;
      isOpen = next;
    },
    async end() {
      const refusal = await keep(null).then(() => null, textOf);
      if (refusal === null) await show();
      return refusal;
    },
  };
  return {
    looking,
    /** While Google says it is gone it is asked again soon. */
    isDue: (every: number) => isOpen && kept !== null && Math.abs(now() - triedAt) >= (goneSince === null ? every : ASK_AGAIN_AFTER),
    lookAgain: () => { triedAt = -Infinity; },
  };
}

class WrongAccountError extends Error {
  override name = 'AccountDataError';
}
