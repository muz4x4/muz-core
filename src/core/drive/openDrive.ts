import { countRecords, countsIn, deviceKindHere, filesIn, localDate, plainText, questionsIn, totalSize, type FileRef, type Timestamp } from '../domain';
import { AttachError, bringFiles, createStore, type KeptFiles, type Drive, type DriveCopy, type DriveParts, type DriveState } from '../services';
import { MissingPieceError, StuckSaveError, type DriveRecord, type RollbackCopy } from '../storage';
import { createClearing } from './clearing';
import { createFileSender } from './fileSender';
import { createGoogleDrive, DriveError, MOST_AT_ONCE, sha256, shownType, type DriveFile, type GoogleDrive } from './googleDrive';
import { openGoogleSignIn, type Renewal, type SignInAnswer } from './googleSignIn';
import { createLinks } from './links';
import { createLooking } from './looking';
import { backupsToKeep } from './retention';
import { createShowing } from './showing';
import { createSyncing } from './syncing';
import { DRIVE_WORDS, SIGN_IN_WORDS } from './words';

const KEPT_ROLLBACKS = 2;
/** In one day. */
const KEPT_BEFORE_RESTORES = 3;
/** After this long nobody is likely to be putting a wrong restore right. */
const KEPT_BEFORE_RESTORES_FOR = 7 * 86_400_000;
/** A few more than Drive keeps. One that is gone from there is looked for and not found. */
const KEPT_CONTENTS = 10;
/** After the last change, so one backup holds a run of them. */
const BACK_UP_AFTER = 20_000;
/** Little room: this much, or a twentieth of all of it in a small account. */
const NEARLY_FULL = 500 * 1024 * 1024;
const NEARLY_FULL_PART = 0.05;
const SPACE_EVERY = 60 * 60_000;
const HIDE_SPACE_FOR = 30 * 86_400_000;
const LOOK_EVERY = 5_000;
/** After a failure for want of a connection, doubling each time up to the longest. */
const RETRY_FIRST = 5_000;
const RETRY_LONGEST = 60_000;
/** After any other failure, such as a full Drive, which trying again soon won't fix. */
const RETRY_LATER = 5 * 60_000;
const DAY = 86_400_000;
/** So few attached files go before the backup, to save making it twice. */
const FEW_FILES = 3;
const WAIT_FOR_TURN = 10_000;
const SHOWN_BEFORE_LEAVING = 2_000;
/** The page never left, so the message goes too. */
const STILL_HERE = 20_000;
/** The app makes a cut-off backup again at once, so most are done before the user needs to hear of it. */
const SAY_INTERRUPTED_AFTER = 20_000;
const OFFLINE_SHOWN_FOR = 5_000;
/** While attached files are still going, a backup says this often where the new ones are. A lost device could otherwise leave files that nothing can open. */
const NAME_FILES_EVERY = 60 * 60_000;
/** For another device's backup, each time the app is opened or the user comes back, but for the latter not more often than this. */
const LOOK_ELSEWHERE_EVERY = 60_000;
/** The same when it takes a trip to Google's sign-in page, which the user sees. */
const GO_TO_LOOK_EVERY = 4 * 60 * 60_000;
/** For a file that nothing knows, while a backup that may name it can't be read. Looking takes a request for each backup. */
const SEARCH_AGAIN = 60 * 60_000;
const AT_ONCE = 5;
/** Several of these fit in memory at once. */
const SMALL = 2 * 1024 * 1024;
/** How often to look for other devices' changes, unless the user chooses otherwise. */
const SYNC_EVERY = 30_000;
/** After the last change made here, so one file holds a run of them. */
const SEND_AFTER = 1_000;
/** While a question is open, and for how long it goes on like that. */
const ASK_EVERY = 5_000;
const ASK_OFTEN_FOR = 2 * 60_000;
const NOTE_SYNCED_EVERY = 60_000;

const newRecord = (deviceId: string = crypto.randomUUID()): DriveRecord => ({
  deviceId, lastBackupAt: null, newest: null, beforeRestores: [], attempt: null, checkedAt: 0, unfinished: null, rollbackSent: null, remindAfter: 0, newerSeen: 0,
});

/** A reason in words for the user. */
class JobError extends Error {
  override name = 'JobError';
}
/** An attached file that can't go, which is no reason to hold up anything else. */
class StuckError extends JobError {}

export interface Outside {
  now(): Timestamp;
  leaveFor(address: string): void;
}
const REAL: Outside = { now: () => Date.now(), leaveFor: (address) => location.replace(address) };

/** Without what it shows, which a tap changes. */
const screenNow = () => location.hash.split('/')[1] ?? '';

export async function openDrive(parts: DriveParts, answer: SignInAnswer | null, { now, leaveFor }: Outside = REAL): Promise<Drive> {
  const { config, kinds, settings, real, backups } = parts;
  const signIn = await openGoogleSignIn({ repoName: config.repoName, clientId: config.googleClientId ?? '', settings, answer, now, leaveFor });
  const google: GoogleDrive = createGoogleDrive(config.repoName, config.appName, signIn.token, config.googleLinkKey);
  const device = deviceKindHere();
  const sender = createFileSender({
    repoName: config.repoName, google, store: parts.files, isLocked: config.files === 'locked', device, now, deviceId: () => record.deviceId, account: () => (signIn.email() ?? '').toLowerCase(),
  });
  let record: DriveRecord = (await settings.get('drive')) ?? newRecord();
  /** It changes only while the app is opening. */
  const rollback = await parts.rollbackCopy().catch(() => null);
  let isBusy = false;
  let notice: DriveState['notice'] = null;
  let isNewerHere = false;
  /** Set while attached files are being sent. Anything else may cut in, because they carry on from the same place. */
  let sending: AbortController | null = null;
  let running: Promise<unknown> = Promise.resolve();
  let step: DriveState['step'] = null;
  let problem = answer && 'problem' in answer ? SIGN_IN_WORDS[answer.problem] : null;
  /** Since when the user has been back to a backup that was cut off. */
  let interruptedAt = record.unfinished === 'started' ? now() : null;
  /** The pass already known to be for the right account. */
  let checkedToken: string | null = null;
  let isFull = false;
  /** When the data here last changed, as it was when the app opened. */
  const changedBefore = real.get().backup.lastChangeAt ?? 0;
  let isLookWanted = true;
  let lookedHereAt = -Infinity;
  let failures = 0;
  let tryAfter = 0;
  /** The same for attached files, while one of them is stuck, and why. */
  let filesAfter = 0;
  /** And for those that only the rollback copy uses. */
  let rollbackAfter = 0;
  let stuck: string | null = null;

  const every = createStore((await settings.get('syncEvery')) ?? SYNC_EVERY);
  const syncing = config.sync ? createSyncing({
    google, real, backups, kinds, version: parts.version, repoName: config.repoName, device, now, account: () => (signIn.email() ?? '').toLowerCase(),
    folder: () => job(async () => google.folder(await google.list())),
    safetyCopy: () => job(async () => {
      // It looks in Drive for one that holds the same and that this passphrase opens, and only then makes no other.
      await sendBackup();
      await change((saved) => protect(saved, saved.newest, true));
    }),
  }) : null;
  const account = () => (signIn.email() ?? '').toLowerCase();
  let lastShown: Promise<unknown> = Promise.resolve();
  /** What is shown to others, or by them, in a line of its own. It takes moments, and mustn't wait for attached files. */
  function shownJob<T>(work: () => Promise<T>): Promise<T> {
    const under = lastShown.then(async () => {
      await signIn.reload();
      if (!signIn.isOn()) throw new JobError('Google Drive isn’t connected on this device.');
      await checkAccount();
      const made = await work();
      refresh();
      return made;
    }).catch(async (error: unknown) => {
      if (error instanceof DriveError && error.reason === 'signed-out') await signIn.dropToken().catch(() => undefined);
      refresh();
      throw inWords(error);
    });
    lastShown = under.catch(() => undefined);
    return under;
  }
  const inWords = (error: unknown) => (error instanceof DriveError ? new JobError(wordsFor(error), { cause: error }) : error instanceof Error && (error instanceof JobError || error.name.endsWith('DataError') || error.name === 'BackupError' || error instanceof StuckSaveError) ? error : new JobError(wordsFor(error)));
  /** In a line of its own too, as it needs no sign-in and mustn't wait for one. */
  let lastByLink: Promise<unknown> = Promise.resolve();
  function linkJob<T>(work: () => Promise<T>): Promise<T> {
    const under = lastByLink.then(work).catch((error: unknown) => { throw inWords(error); });
    lastByLink = under.catch(() => undefined);
    return under;
  }
  const showTools = {
    google, real, backups, settings, version: parts.version, repoName: config.repoName, appName: config.appName, device, deviceId: () => record.deviceId, account,
    folder: async () => google.folder(await google.list()),
    syncing: () => (!isSyncOn() ? 'off' : syncStatus()?.stage === 'synced' ? 'synced' : 'waiting'),
    mayShow: () => parts.mayBackUp() && !real.isViewOnly && canLock(),
    run: shownJob, now,
  } as const;
  const shown = config.showing ? await createShowing({ ...showTools, isOpen: config.showing === 'open' }) : null;
  const links = config.googleLinkKey ? await createLinks(showTools) : null;
  const pickNote = `${config.repoName}:picked`;
  const looked = config.showing ? await createLooking({
    google, settings, kinds, repoName: config.repoName, account, run: shownJob, runByLink: config.googleLinkKey ? linkJob : null, now,
    pick: async (code, fileId, isOtherWay) => {
      const refusal = await pickFile(code, fileId, isOtherWay);
      if (refusal === null) sessionStorage.setItem(pickNote, fileId ?? 'any');
      return refusal;
    },
    hasPicked(fileId) {
      const was = sessionStorage.getItem(pickNote) === (fileId ?? 'any');
      sessionStorage.removeItem(pickNote);
      return was;
    },
  }) : null;
  let isShowing = false;
  let shownAfter = 0;
  let syncedAt: Timestamp | null = (await settings.get('syncedAt')) ?? null;
  let notedAt = syncedAt ?? 0;
  let lookedAt = 0;
  let isSyncing = false;
  /** Since when a question about two values has been open in front of the user. */
  let askedAt: number | null = null;
  let questions: { of: unknown; isOpen: boolean } = { of: null, isOpen: false };
  let isOffline = false;
  let syncFailures = 0;
  let syncAfter = 0;
  let syncProblem: string | null = null;
  let lastSync: Promise<unknown> = Promise.resolve();

  let lastKeep: Promise<unknown> = Promise.resolve();
  /** Another window may have changed the record, so each change is made to what is saved, one at a time. */
  function change(make: (saved: DriveRecord) => DriveRecord): Promise<void> {
    const keeping = lastKeep.then(async () => {
      // After a save that got stuck, what is saved is older than what is known here.
      record = make((isNewerHere ? null : await settings.read('drive')) ?? record);
      try {
        await settings.set('drive', record);
        isNewerHere = false;
      } catch (error) {
        isNewerHere ||= error instanceof StuckSaveError;
        throw error;
      }
    });
    lastKeep = keeping.catch(() => undefined);
    return keeping;
  }
  const keep = (changes: Partial<DriveRecord>) => change((saved) => ({ ...saved, ...changes }));

  const canLock = () => !backups.isEncrypted || backups.hasPassphrase.get();
  const lastChange = () => real.get().backup.lastChangeAt;
  const whatIsHere = () => JSON.stringify([real.get().backup.changes ?? 0, lastChange()]);
  /** Which copy it is, whatever the time it was made, so trying a failed update again doesn't send the same data twice. */
  const nameOf = ({ document, toFormats }: RollbackCopy) => JSON.stringify([document.formats, toFormats, document.savedBy, document.backup.lastChangeAt]);
  const isRollbackDue = () => rollback !== null && (nameOf(rollback) !== record.rollbackSent || (record.isRollbackPart === true && now() >= rollbackAfter && !(waiting() > 0 && now() >= filesAfter)));
  function isUpToDate(): boolean {
    if (record.holds === undefined) return lastChange() === null && countRecords(real.get().data, kinds) === 0;
    return record.holds === whatIsHere();
  }
  /** Google Drive has to have everything, even what is safe in a file already. */
  function isBackupDue(): boolean {
    if (record.unfinished) return true;
    return !isUpToDate() && Math.abs(now() - (lastChange() ?? 0)) >= BACK_UP_AFTER;
  }

  const waiting = () => record.waiting ?? 0;
  const filesHere = (): Map<string, FileRef> => (config.files ? filesIn(real.get().data.records) : new Map());

  function isRoomShort(): boolean {
    const { left = null, limit = null } = record.space ?? {};
    return left !== null && limit !== null && left < Math.min(NEARLY_FULL, limit * NEARLY_FULL_PART);
  }

  const syncPlace = () => real.get().sync ?? null;
  const isSyncOn = () => {
    const kept = syncPlace();
    return syncing !== null && signIn.isOn() && !real.isViewOnly && kept !== null && kept !== 'lost' && kept.isOn;
  };
  const isRightAccount = () => {
    const kept = syncPlace();
    // Not known until Google has said, which it is asked at the first sync.
    return kept !== null && kept !== 'lost' && [kept.account, undefined].includes(signIn.email()?.toLowerCase());
  };
  /** An answer given on another device closes the question here, so for a while it's worth looking for one more often. */
  function checkEvery(): number {
    const kept = syncPlace();
    const state = kept && kept !== 'lost' ? kept.state : null;
    if (questions.of !== state) questions = { of: state, isOpen: state !== null && questionsIn(state, kinds).length > 0 };
    if (!questions.isOpen) askedAt = null;
    else askedAt ??= now();
    return askedAt !== null && now() - askedAt < ASK_OFTEN_FOR ? Math.min(every.get(), ASK_EVERY) : every.get();
  }
  function isSyncDue(): boolean {
    if (!syncing || !isSyncOn() || !isRightAccount()) return false;
    // `syncAfter` spaces these out. However seldom the user wants it to check, it shouldn't say Offline until then.
    if (isOffline && now() >= syncAfter) return true;
    const since = Math.abs(now() - lookedAt);
    // What keeps it from sending won't be gone within a second.
    if (!syncing.canSend()) return since >= (syncing.isWaiting() ? SYNC_EVERY : Math.max(every.get(), SYNC_EVERY));
    return (syncing.isWaiting() && Math.abs(now() - (lastChange() ?? 0)) >= SEND_AFTER) || since >= checkEvery();
  }
  /** How many times turning it on is under way. The user can leave that screen before it's done. */
  let starting = 0;
  function syncStatus(): DriveState['sync'] {
    if (!syncing) return null;
    const kept = syncPlace();
    const status = { isWaiting: false, waiting: 0, syncedAt, device: null, deviceId: null, problem: null, repairedAt: syncing.repairedAt(), isOffered: kept === null && signIn.isOn() && record.isSyncOfferHidden !== true, isStarting: starting > 0 };
    if (kept === null) return { ...status, stage: 'ready' };
    if (kept === 'lost') return { ...status, stage: 'lost' };
    if (!isSyncOn()) return { ...status, stage: 'off' };
    if (!isRightAccount()) return { ...status, stage: 'account' };
    const stop = syncing.stop();
    const isWaiting = syncing.isWaiting();
    const words = stop?.is === 'problem' ? stop.words : syncProblem;
    const stage = signIn.needsUser() ? 'sign-in' : stop && stop.is !== 'problem' ? stop.is : words ? 'problem' : isOffline ? 'offline' : isWaiting || lookedAt === 0 || !signIn.token() ? 'waiting' : 'synced';
    return { ...status, stage, isWaiting, waiting: syncing.waiting(), device: stop?.device ?? null, deviceId: stop?.deviceId ?? null, problem: words };
  }

  function look(): DriveState {
    const isOn = signIn.isOn();
    const needsUser = signIn.needsUser();
    const isBackedUp = isOn && !record.unfinished && isUpToDate() && waiting() === 0;
    const isWaiting = !isBackedUp || isRollbackDue();
    return {
      isOn, email: signIn.email(), step, waiting: isOn ? waiting() : 0, problem: problem ?? (waiting() > 0 ? stuck : null), needsUser, hasPass: isOn && signIn.token() !== null, notice, isBackedUp, lastBackupAt: record.lastBackupAt,
      space: isOn && record.space ? { own: record.space.own, left: record.space.left, limit: record.space.limit } : null,
      isNearlyFull: isOn && isRoomShort() && now() >= (record.spaceRemindAfter ?? 0), isFull: isOn && isFull, sync: syncStatus(), newer: isOn && !isSyncOn() ? record.newer ?? null : null,
      wasInterrupted: isOn && interruptedAt !== null && record.unfinished === 'started' && now() - interruptedAt >= SAY_INTERRUPTED_AFTER, shouldRemind: needsUser && (isWaiting || isSyncOn()) && parts.mayBackUp() && now() >= record.remindAfter,
    };
  }
  const state = createStore(look());
  function refresh(): void {
    const next = look();
    if (JSON.stringify(next) !== JSON.stringify(state.get())) state.set(next);
  }
  const say = (text: string, fraction: number, mayLeave = false) => {
    step = { text, fraction, mayLeave };
    refresh();
  };

  /** Another account's Drive looks empty, so a backup there would seem to work while the real ones go stale. */
  let checking: Promise<void> | null = null;
  /** Once, also when syncing asks at the same moment. */
  const checkAccount = () => (checking ??= doCheckAccount().finally(() => { checking = null; }));
  async function doCheckAccount(): Promise<void> {
    const token = signIn.token();
    if (!token) throw new DriveError('signed-out');
    if (token === checkedToken) return;
    const [email, expected] = [await google.email(), signIn.email()];
    if (expected && email.toLowerCase() !== expected.toLowerCase()) {
      await signIn.dropToken(true);
      // Whichever job noticed, every screen that asks for a sign-in has to say why.
      problem = `You signed in as ${email}, but this device uses ${expected}. Nothing was sent. Sign in as ${expected}, or disconnect first to change accounts.`;
      throw new JobError(problem);
    }
    if (!expected) {
      await signIn.setEmail(email);
      // It may be another account than before, which holds nothing of what this device remembers.
      await change(({ deviceId, unfinished }) => ({ ...newRecord(deviceId), unfinished }));
    }
    checkedToken = token;
  }

  /** One at a time, also across windows. */
  async function job<T>(work: () => Promise<T>): Promise<T> {
    sending?.abort();
    // Whatever is under way in this window ends by itself, so a tap waits its turn instead of being refused.
    while (isBusy) await running;
    const under = doJob(work);
    running = under.catch(() => undefined);
    return under;
  }

  async function doJob<T>(work: () => Promise<T>): Promise<T> {
    isBusy = true;
    problem = null;
    refresh();
    try {
      const run = async (lock: unknown) => {
        if (!lock) throw new JobError('Google Drive is busy in another window.');
        await signIn.reload();
        if (!signIn.isOn()) throw new JobError('Google Drive was disconnected in another window.');
        await change((saved) => saved);
        await checkAccount();
        return work();
      };
      // Another window may only be reading its list, so this waits a little for its turn.
      let hasTurn = false;
      const inTurn = (lock: unknown) => {
        hasTurn = true;
        return run(lock);
      };
      const result = await ('locks' in navigator
        ? navigator.locks.request(`${config.repoName}-drive`, { signal: AbortSignal.timeout(WAIT_FOR_TURN) }, inTurn).catch((error: unknown) => (hasTurn ? Promise.reject(error) : run(null)))
        : run(true));
      failures = 0;
      tryAfter = 0;
      return result as T;
    } catch (error) {
      // Something else wanted a turn, which isn't a failure.
      if (error instanceof CutIn) throw error;
      if (error instanceof StuckError) {
        stuck = error.message;
        filesAfter = now() + RETRY_LATER;
        throw error;
      }
      const reason = error instanceof DriveError ? error.reason : null;
      if (reason === 'full') isFull = true;
      if (reason === 'signed-out') await signIn.dropToken().catch(() => undefined);
      tryAfter = now() + (reason === 'signed-out' ? 0 : reason === 'unreachable' ? Math.min(RETRY_FIRST * 2 ** failures, RETRY_LONGEST) : RETRY_LATER);
      failures += 1;
      problem = wordsFor(error);
      throw new JobError(problem);
    } finally {
      isBusy = false;
      step = null;
      refresh();
    }
  }

  /**
   * Beside the other jobs, because sending attached files can take an hour. One at a time, also across windows. What goes
   * wrong shows only as the state of syncing. Null if another window is at it.
   */
  function syncJob<T>(work: () => Promise<T>): Promise<T | null> {
    const run = async (lock: unknown): Promise<T | null> => {
      if (!lock) return null;
      isSyncing = true;
      refresh();
      try {
        await signIn.reload();
        if (!signIn.isOn()) throw new JobError('Google Drive isn’t connected on this device.');
        await checkAccount();
        const result = await work();
        [syncFailures, syncAfter, isOffline, syncProblem] = [0, 0, false, null];
        return result;
      } catch (error) {
        const reason = error instanceof DriveError ? error.reason : null;
        if (reason === 'signed-out') await signIn.dropToken().catch(() => undefined);
        isOffline = reason === 'unreachable' || reason === 'busy';
        syncProblem = isOffline || reason === 'signed-out' ? null : wordsFor(error);
        syncAfter = now() + (reason === 'signed-out' ? 0 : isOffline ? Math.min(RETRY_FIRST * 2 ** syncFailures, RETRY_LONGEST) : RETRY_LONGEST);
        syncFailures += 1;
        throw new JobError(wordsFor(error));
      } finally {
        isSyncing = false;
        refresh();
      }
    };
    const under = lastSync.then(() => ('locks' in navigator ? navigator.locks.request(`${config.repoName}-sync`, { ifAvailable: true }, run) : run(true)));
    lastSync = under.catch(() => undefined);
    return under as Promise<T | null>;
  }

  /** For what the user asks for, which another window can't be doing already. */
  const asked = (work: () => Promise<string | null>): Promise<string | null> =>
    syncJob(async () => ({ refusal: await work() })).then((end) => (end ? end.refusal : 'Google Drive is busy in another window.'), textOf);

  /** Another window doing it is as good. */
  async function runSync(): Promise<void> {
    lookedAt = now();
    if (!(await syncing?.run()) || syncing?.stop()) return;
    syncedAt = now();
    if (syncedAt - notedAt < NOTE_SYNCED_EVERY) return;
    notedAt = syncedAt;
    await settings.set('syncedAt', syncedAt).catch(() => undefined);
  }

  async function syncIfDue(): Promise<void> {
    if (isSyncing || signIn.isLeaving() || document.hidden || !parts.mayBackUp() || !canLock() || !signIn.token() || now() < syncAfter || !isSyncDue()) return;
    await syncJob(runSync).catch(() => undefined);
  }

  /**
   * Sends a file, unless an earlier try turns out to have arrived after all. Without that, each answer lost on the way
   * back would leave another copy. `key` says what it holds.
   */
  async function deliver(role: 'backup' | 'rollback', key: string, make: (files: readonly DriveFile[]) => Promise<{ fileName: string; text: string; madeAt: Timestamp; held: number; note?: string; same?: string; uses?: number; usesSize?: number; waiting?: number }>) {
    const before = record.attempt;
    if (before) {
      const arrived = await google.findWhole(before.id, before.sum);
      if (arrived && before.role === role && before.key === key) return { made: arrived, files: await google.list(), madeAt: before.madeAt, held: before.held };
    }
    const files = await google.list();
    const { fileName, text, madeAt, held, note, same, uses = 0, usesSize = 0, waiting = 0 } = await make(files);
    const folder = await google.folder(files);
    const [id = ''] = await google.newIds(1);
    await keep({ attempt: { id, sum: await sha256(text), role, key, madeAt, held } });
    say(role === 'backup' ? 'Sending it to Google Drive' : 'Sending the rollback copy to Google Drive', 0.45);
    const made = await google.create({ id, name: fileName, role, deviceId: record.deviceId, device, uses, usesSize, waiting, ...(note ? { note } : {}), ...(same ? { same } : {}) }, text, folder);
    return { made, files, madeAt, held };
  }

  /** Keeps a backup from before a restore. The first ones of a day stay, because the good one is most likely from before the first restore. */
  function protect(saved: DriveRecord, id: string | null, isAlways = false): DriveRecord {
    // Those that are still kept stay in the list, because Restore gives the user their date.
    const kept = saved.beforeRestores.filter(({ at }) => Math.abs(now() - at) < KEPT_BEFORE_RESTORES_FOR);
    const today = kept.filter(({ at }) => localDate(at) === localDate(now()));
    if (id === null || kept.some((one) => one.id === id) || (!isAlways && today.length >= KEPT_BEFORE_RESTORES)) return saved;
    return { ...saved, beforeRestores: [...kept, { id, at: now() }] };
  }

  /** Short, and without the passphrase or the order things were typed in, so that it's the same on every device. */
  const wordFor = async () => (await sha256(plainText(real.get().data))).slice(0, 16);
  /** What a backup made now would hold. */
  const printHere = async () => sha256(JSON.stringify([real.get().data, backups.lockName()]));

  /** The backup from this device that already holds what is here, as after a restore. Another one would only make the good one harder to find. */
  async function findSame(): Promise<boolean> {
    const [holds, held, replacements] = [whatIsHere(), real.get().backup.unsavedChanges, real.replacements.get()];
    const madeAt = now();
    const print = await printHere();
    const known = record.contents?.find((one) => one.print === print);
    const same = known && (await google.look(known.id));
    if (!same || real.replacements.get() !== replacements) return false;
    await keep({ unfinished: null, holds, newest: same.id, lastBackupAt: same.createdAt, checkedAt: now() });
    interruptedAt = null;
    await real.confirmBackup(madeAt, held);
    return true;
  }

  async function sendBackup(): Promise<void> {
    if (!canLock()) throw new JobError('Choose a backup passphrase first.');
    // This window's data would be older than what is saved.
    if (!(await real.isCurrent())) throw new JobError('Your data was changed in another window. Close and reopen the app, then try again.');
    say(backups.isEncrypted ? 'Locking your data with your passphrase' : 'Getting your data ready', 0.15);
    if (waiting() === 0 && (await findSame())) return;
    await keep({ unfinished: 'started' });
    let holds = whatIsHere();
    let replacements = real.replacements.get();
    let print: string | null = null;
    let missing = 0;
    let isAnyLost: boolean | null = null;
    const { made, files, madeAt, held } = await deliver('backup', `${holds} ${waiting()}`, async (there) => {
      let few = await sendFew(there);
      // Something may have been attached while that was looked up, and then it would be in the data but not in the list.
      while (few.records !== real.get().data.records) few = await sendFew(there);
      const { kept } = few;
      ({ missing, isAnyLost } = few);
      // Read in the same moment as the data itself.
      holds = whatIsHere();
      replacements = real.replacements.get();
      const printing = printHere();
      const naming = wordFor();
      const counts = countsIn(real.get().data, kinds);
      const usesSize = sizeOf(filesIn(real.get().data.records).values(), kept);
      const prepared = await backups.prepareForDrive(real, device, kept);
      print = await printing;
      return { ...prepared, note: await backups.sealNote(counts), same: await backups.sealNote({ is: await naming }), uses: Object.keys(kept).length, usesSize, waiting: missing };
    });
    missing = made.waiting;
    await change((saved) => {
      const next = { ...saved, unfinished: null, attempt: null, holds, newest: made.id, lastBackupAt: madeAt, checkedAt: now(), waiting: missing, isBehind: false, contents: [...(print && missing === 0 ? [{ id: made.id, print }] : []), ...(saved.contents ?? [])].slice(0, KEPT_CONTENTS) };
      // A restore while this was on its way, so this holds what was there before it.
      return real.replacements.get() === replacements ? next : protect(next, made.id);
    });
    interruptedAt = null;
    isFull = false;
    // If it can't be noted, the light stays yellow and says so. The backup itself is safe.
    if (missing === 0) await real.confirmBackup(madeAt, held);
    await noteNewer(files);
    say('Tidying up old backups', 0.85);
    const mine = files.filter((file) => file.role === 'backup' && file.deviceId === record.deviceId && file.id !== made.id);
    const kept = planOf([made, ...mine], keptForRestores());
    // An older one may be the only one that says what opens a lost file, even if it can't be read just now.
    const mayGo = ({ uses }: DriveFile) => uses === 0 || !(isAnyLost ?? missing > 0);
    const old = mine.filter((file) => !kept.has(file.id) && mayGo(file));
    await tidy(old);
    await noteSpace([made, ...files.filter((file) => file.id !== made.id && !old.includes(file))]);
  }

  /**
   * One that was still waiting for attached files has done its work once a full one from later that day is there. Any
   * other has the same rights as a full one, because one file that never gets through mustn't cost the history.
   */
  const planOf = (backups: readonly DriveFile[], restores: Map<string, Timestamp>) => {
    const isDone = (file: DriveFile) => file.waiting > 0 && !restores.has(file.id) &&
      backups.some((other) => other.waiting === 0 && other.createdAt > file.createdAt && localDate(other.createdAt) === localDate(file.createdAt));
    return backupsToKeep(backups.filter((file) => !isDone(file)), restores, now());
  };

  const clearing = createClearing({
    google, backups, store: parts.files, now, filesInUse: parts.filesInUse, deviceId: () => record.deviceId, account: () => (signIn.email() ?? '').toLowerCase(),
    giveWay() {
      if (sending?.signal.aborted || document.hidden || isBackupDue()) throw new CutIn();
    },
  });
  let clearAfter = 0;
  /** Only while everything here is safe in Drive and there is a pass, and while syncing, once everything the others sent is here. */
  const isClearDue = () => Boolean(config.files) && signIn.token() !== null && now() >= clearAfter && Math.abs(now() - (record.clearedAt ?? 0)) >= DAY
    && !real.isViewOnly && isUpToDate() && !record.unfinished && waiting() === 0 && !isRollbackDue() && (syncPlace() === null || Boolean(isSyncOn() && syncing?.isSettled()));
  async function clearFiles(): Promise<void> {
    // Nobody is waiting for it, so a failure isn't worth telling.
    await clearing.run().then(() => keep({ clearedAt: now() }), (error: unknown) => {
      if (error instanceof CutIn) throw error;
      clearAfter = now() + SEARCH_AGAIN;
    });
  }

  const searched = new Map<string, Set<string>>();
  /** Looks in the backups for files that this device has lost track of. `mayUse` says which of those in Drive will do. */
  async function searchFor(wanted: readonly FileRef[], there: readonly DriveFile[], mayUse: (file: DriveFile) => boolean) {
    /** False if a backup couldn't be had, so that something may still turn up. */
    let isSure = true;
    const found: Record<string, KeptFiles[string] & { id: string }> = {};
    const usable = new Map(there.filter((file) => file.role === 'file' && mayUse(file)).map((file) => [file.id, file]));
    const left = new Set(wanted.map(({ file }) => file));
    for (const { id, sum } of usable.values()) {
      if (sum && left.delete(sum)) found[sum] = { id, sum };
    }
    for (const backup of there) {
      if (left.size === 0) break;
      if (backup.uses === 0 || (backup.role !== 'backup' && backup.role !== 'rollback')) continue;
      const name = `${backup.id} ${backups.lockName()}`;
      const without = searched.get(name) ?? new Set();
      if ([...left].every((file) => without.has(file))) continue;
      let isRead = true;
      const text = await google.read(backup).catch((error: unknown) => {
        if (!(error instanceof DriveError) || error.reason === 'signed-out' || error.reason === 'unreachable') throw error;
        // Whatever is wrong with this one mustn't stop everything else.
        if (error.reason !== 'gone') isSure = isRead = false;
        return null;
      });
      const opened = text === null ? null : await backups.open(text).catch(() => null);
      for (const [file, kept] of Object.entries(opened?.files ?? {})) {
        const { id } = kept;
        const inDrive = id === undefined ? undefined : usable.get(id);
        if (id !== undefined && inDrive && (inDrive.sum ?? kept.sum) === kept.sum && left.delete(file)) found[file] = { ...kept, id };
      }
      // A backup never changes, so it needn't be fetched again for the same ones.
      if (isRead) searched.set(name, new Set([...without, ...[...left].filter((file) => !opened?.files?.[file])]));
    }
    return { found, isSure };
  }

  /** When it is worth looking for each again. Never, until the app is next opened, if every backup could be read. */
  const notFound = new Map<string, Timestamp>();
  /** What was found while the place for files couldn't be opened. */
  const carried: Awaited<ReturnType<typeof searchFor>>['found'] = {};
  /** While the devices sync, a file attached on one of them is sent by that one, and the others only name it. */
  const mayName = ({ deviceId }: DriveFile) => deviceId === record.deviceId || isSyncOn();
  const searchAgain = (isSure: boolean): Timestamp => (isSyncOn() ? now() + RETRY_LATER : isSure ? Infinity : now() + SEARCH_AGAIN);
  /**
   * `sort`, but it first tries to find what is neither on this device nor known to be in Drive. The browser can lose one
   * database and keep another. Without syncing only what this device sent counts.
   */
  async function sortFiles(refs: readonly FileRef[], there: readonly DriveFile[]) {
    await clearing.putBack(refs.map(({ file }) => file));
    const sorted = await sender.sort(refs);
    const wanted = sorted.lost.filter(({ file }) => now() >= (notFound.get(file) ?? 0));
    if (wanted.length === 0) return sorted;
    const { found, isSure } = await searchFor(wanted, there, mayName);
    for (const [file, kept] of Object.entries(found)) await sender.adopt(file, kept);
    for (const { file } of wanted) if (!found[file]) notFound.set(file, searchAgain(isSure));
    return sender.sort(refs);
  }

  /**
   * `sortFiles` for a backup, which goes even if the place for files can't be opened. It then names what this device's
   * earlier backups name, or in time none would say where a file is and what opens it. The rest count as still to come.
   * `isFirst` also looks at what is in Drive now.
   */
  async function sortForBackup(refs: readonly FileRef[], there: readonly DriveFile[], isFirst = false): ReturnType<typeof sortFiles> {
    if (refs.length === 0) return { there: {}, pending: [], lost: [] };
    try {
      if (isFirst) await sender.check(there);
      return await sortFiles(refs, there);
    } catch (error) {
      if (error instanceof DriveError) throw error;
      const wanted = refs.filter(({ file }) => !carried[file] && now() >= (notFound.get(file) ?? 0));
      if (wanted.length > 0) {
        const { found, isSure } = await searchFor(wanted, there, mayName);
        Object.assign(carried, found);
        for (const { file } of wanted) if (!found[file]) notFound.set(file, searchAgain(isSure));
      }
      const isThere = ({ file }: FileRef) => carried[file] !== undefined && there.some(({ id, sum }) => id === carried[file]?.id && (sum ?? carried[file]?.sum) === carried[file]?.sum);
      return { there: Object.fromEntries(refs.filter(isThere).map(({ file }) => [file, carried[file] as (typeof carried)[string]])), pending: [], lost: refs.filter((ref) => !isThere(ref)) };
    }
  }

  /** Where the attached files are in Drive, and how many aren't there. A few small ones go now. */
  async function sendFew(there: readonly DriveFile[]) {
    let { records } = real.get().data;
    if (!config.files) return { kept: {}, missing: 0, isAnyLost: false, records };
    const { pending } = await sortForBackup([...filesHere().values()], there, true);
    if (pending.length > 0 && pending.length <= FEW_FILES && totalSize(pending) <= MOST_AT_ONCE) {
      const folder = await google.filesFolder(there, record.deviceId, device);
      for (const ref of pending) {
        say(`Sending ${ref.name}`, 0.3);
        // One that is refused is tried again with the rest. It mustn't stop the backup of everything else.
        await sender.send(ref, folder, new AbortController().signal, () => undefined).catch((error: unknown) => {
          if (error instanceof DriveError && ['signed-out', 'unreachable', 'full'].includes(error.reason)) throw error;
        });
      }
    }
    ({ records } = real.get().data);
    const sorted = await sortForBackup([...filesHere().values()], there);
    return { kept: sorted.there, missing: sorted.pending.length + sorted.lost.length, isAnyLost: sorted.lost.length > 0, records };
  }

  /** Sends attached files one after another, until they are all there or something else wants a turn. */
  async function sendFiles(stop: AbortController): Promise<void> {
    stuck = null;
    const there = await google.list();
    if (filesHere().size > 0) await fromStore(sender.check(there));
    const folder = await google.filesFolder(there, record.deviceId, device);
    let refusal: unknown = null;
    const refused = new Set<string>();
    let [seen, refs, pending, lost]: [unknown, FileRef[], FileRef[], FileRef[]] = [null, [], [], []];
    for (;;) {
      // The user can go on attaching and removing.
      if (seen !== real.get().data.records) {
        seen = real.get().data.records;
        refs = [...filesHere().values()];
        ({ pending, lost } = await fromStore(sortFiles(refs, there)));
      }
      const missing = pending.length + lost.length;
      // The full backup that this was for is still to be made.
      await keep({ waiting: missing, ...(missing === 0 ? { unfinished: 'asked' as const } : {}) });
      const batch = nextBatch(pending.filter(({ file }) => !refused.has(file)));
      if (batch.length === 0) break;
      const total = totalSize(refs) || 1;
      const sent = total - totalSize(pending);
      const parts = new Map<string, number>();
      const onPart = (ref: FileRef, part: number) => {
        // A change to the data itself is worth more, and is small.
        if (isBackupDue() || document.hidden) stop.abort();
        parts.set(ref.file, ref.size * part);
        say(`Sending ${ref.name}, ${refs.length - pending.length + batch.indexOf(ref) + 1} of ${refs.length}`, (sent + [...parts.values()].reduce((sum, one) => sum + one, 0)) / total, true);
      };
      for (const ref of batch) onPart(ref, 0);
      const results = stop.signal.aborted ? [] : await Promise.allSettled(batch.map((ref) => sender.send(ref, folder, stop.signal, (part) => onPart(ref, part))));
      const done = new Set(batch.filter((_, i) => results[i]?.status === 'fulfilled').map(({ file }) => file));
      pending = pending.filter(({ file }) => !done.has(file));
      if (done.size > 0) await keep({ isBehind: true });
      if (stop.signal.aborted) {
        await keep({ waiting: pending.length + lost.length || 1 });
        throw new CutIn();
      }
      for (const [i, result] of results.entries()) {
        if (result.status === 'fulfilled') continue;
        const error: unknown = result.reason;
        if (error instanceof DriveError && ['signed-out', 'unreachable', 'full', 'busy'].includes(error.reason)) throw error;
        if (error instanceof StuckSaveError) throw new StuckError(error.message);
        // Whatever is wrong with this one mustn't stop the others.
        refused.add(batch[i]?.file ?? '');
        refusal = error instanceof MissingPieceError ? new StuckError(`“${batch[i]?.name}” can’t be read on this device, so it isn’t in Google Drive. Attach it again to its item.`) : new StuckError(`“${batch[i]?.name}” didn’t go to Google Drive. ${wordsFor(error)}`);
      }
      if (record.isBehind && Math.abs(now() - (record.lastBackupAt ?? 0)) >= NAME_FILES_EVERY) {
        await sendBackup();
        seen = null;
      }
    }
    const [first] = lost;
    const which = first && `“${first.name}”${lost.length > 1 ? ` and ${lost.length - 1} more` : ''}`;
    // Taking it off here would take it off on the device that has it.
    if (which && !refusal) refusal = new StuckError(isSyncOn() ? `${which} ${lost.length > 1 ? 'haven’t' : 'hasn’t'} arrived in Google Drive yet. Open the app on the device where you attached ${lost.length > 1 ? 'them' : 'it'}, and leave it open until its backup light is green.` : `${which} can’t be found on this device or in Google Drive. Attach it again, or take it off its item.`);
    // From here on it is an ordinary backup, which has to finish.
    sending = null;
    if (!refusal || record.isBehind) await sendBackup();
    if (refusal) throw refusal;
  }

  /**
   * Whether another device has backed up something that the user hasn't seen. Without syncing, nothing else would say so.
   * It goes by what was seen and not by the last change here, or a change made before the first look would hide it for good.
   */
  async function noteNewer(files: readonly DriveFile[]): Promise<void> {
    isLookWanted = false;
    lookedHereAt = now();
    const others = files.filter((file) => file.role === 'backup' && file.deviceId !== record.deviceId);
    const [newest] = [...others].sort((one, other) => other.createdAt - one.createdAt);
    const opened = newest?.same ? await backups.openNote(newest.same) : null;
    const isSame = opened !== null && typeof opened === 'object' && 'is' in opened && opened.is === (await wordFor());
    await change((saved) => {
      const seen = saved.newerSeen ?? changedBefore;
      const next = { ...saved, lookedElsewhereAt: now(), hasOthers: others.length > 0, newerSeen: seen, newer: null };
      if (!newest || newest.createdAt <= seen) return next;
      if (isSame) return { ...next, newerSeen: newest.createdAt };
      if (isSyncOn()) return { ...next, newerSeen: joinedUpTo(seen) };
      return { ...next, newer: { id: newest.id, device: newest.device, madeAt: newest.createdAt } };
    }).catch(() => undefined);
  }
  /** What others backed up before the last sync that worked has been joined here. What came later hasn't, such as while this device was offline. */
  const joinedUpTo = (seen = 0): Timestamp => Math.max(seen, syncedAt ?? 0);
  function isLookDue(): boolean {
    if (!isLookWanted || isSyncOn() || real.isViewOnly) return false;
    if (signIn.token() !== null) return Math.abs(now() - lookedHereAt) >= LOOK_ELSEWHERE_EVERY;
    return record.hasOthers === true && Math.abs(now() - (record.lookedElsewhereAt ?? 0)) >= GO_TO_LOOK_EVERY;
  }

  const keptForRestores = () => new Map(record.beforeRestores.map(({ id, at }) => [id, at + KEPT_BEFORE_RESTORES_FOR]));

  /** Only to tell the user, so it never stops anything. `files` are this app's, from every device. */
  async function noteSpace(files: readonly DriveFile[], isWanted = false): Promise<void> {
    const own = files.reduce((total, { size }) => total + size, 0);
    const known = record.space;
    const isOld = !known || isRoomShort() || Math.abs(now() - known.at) >= SPACE_EVERY;
    const found = isWanted || isOld ? await google.space().catch(() => null) : null;
    const { limit, left, at } = found ? { ...found, at: now() } : known ?? { limit: null, left: null, at: 0 };
    if (found || known) await keep({ space: { own, limit, left, at } });
  }

  /** What only the rollback copy uses, once the files of today's data have gone. A tap can cut in, as it can on those. */
  async function sendRollbackFiles(copy: RollbackCopy, stop: AbortController): Promise<void> {
    const there = await google.list();
    const refs = [...filesIn(copy.document.records).values()];
    if (refs.length === 0) return;
    await fromStore(sender.check(there));
    const { pending } = await fromStore(sortFiles(refs, there));
    if (pending.length === 0) return;
    const folder = await google.filesFolder(there, record.deviceId, device);
    for (const ref of pending) {
      const onPart = (part: number) => {
        if (isBackupDue() || document.hidden) stop.abort();
        say(`Sending ${ref.name}`, part, true);
      };
      onPart(0);
      if (!stop.signal.aborted) {
        await sender.send(ref, folder, stop.signal, onPart).catch((error: unknown) => {
          if (stop.signal.aborted) return;
          if (error instanceof DriveError && ['signed-out', 'unreachable'].includes(error.reason)) throw error;
          // For now. One that Google refuses for good is left out in the end.
          if (error instanceof DriveError && ['full', 'busy'].includes(error.reason)) throw new StuckError(wordsFor(error));
        });
      }
      if (stop.signal.aborted) throw new CutIn();
    }
  }

  async function sendRollback(copy: RollbackCopy): Promise<void> {
    const isAgain = record.rollbackSent === nameOf(copy);
    let missing = 0;
    const { made, files } = await deliver('rollback', `${nameOf(copy)}${isAgain ? ' again' : ''}`, async (there) => {
      const refs = config.files ? [...filesIn(copy.document.records).values()] : [];
      // They may have been binned since they were sent.
      const sorted = await sortForBackup(refs, there, true);
      missing = sorted.pending.length + sorted.lost.length;
      return { ...(await backups.prepareRollback(copy, sorted.there)), madeAt: copy.madeAt, held: 0, uses: Object.keys(sorted.there).length, usesSize: sizeOf(refs, sorted.there), waiting: missing };
    });
    // The second one is as full as it will get.
    await keep({ rollbackSent: nameOf(copy), isRollbackPart: !isAgain && made.waiting > 0, attempt: null });
    const others = files.filter((file) => file.role === 'rollback' && file.deviceId === record.deviceId && file.id !== made.id);
    // One in which files were missing is the same copy, sent too soon.
    const early = isAgain ? others.filter((file) => file.waiting > 0).slice(0, 1) : [];
    await tidy([...early, ...others.filter((file) => !early.includes(file)).slice(KEPT_ROLLBACKS - 1)]);
  }

  /** The user can bin a backup in Drive itself, and then this device needs a new one there. */
  async function checkNewest(files: readonly DriveFile[]): Promise<void> {
    const { newest } = record;
    // One made a moment ago can be missing from the list, so ask for it by name before believing that.
    if (newest && !files.some(({ id }) => id === newest) && !(await google.isThere(newest))) {
      await change(({ holds: _holds, ...saved }) => ({ ...saved, newest: null }));
    }
    if (config.files) {
      const { pending, lost } = await sortForBackup([...filesHere().values()], files, true);
      const missing = pending.length + lost.length;
      if (record.holds !== undefined && missing > 0) await keep({ waiting: missing });
    }
    await keep({ checkedAt: now() });
  }

  /** Only once the new one is safely there. What can't be tidied now is tidied after the next one. */
  async function tidy(files: readonly DriveFile[]): Promise<void> {
    for (const { id } of files) await google.bin(id).catch(() => undefined);
  }

  async function doWhatIsDue(): Promise<void> {
    if (isBusy || signIn.isLeaving() || document.hidden || !signIn.isOn() || !parts.mayBackUp() || !canLock()) return;
    await signIn.reload();
    // Not worth a trip to Google by itself, so only while there is a pass.
    const isCheckDue = record.newest !== null && signIn.token() !== null && Math.abs(now() - record.checkedAt) >= DAY;
    if (!signIn.isOn() || isBusy || !(isBackupDue() || isRollbackDue() || isCheckDue || isLookDue() || isClearDue() || (waiting() > 0 && now() >= filesAfter) || (isSyncDue() && !signIn.token())) || now() < tryAfter) return;
    if (!signIn.token()) {
      if (['offline', 'failed'].includes(await renew(parts.mayLeave))) {
        tryAfter = now() + Math.min(RETRY_FIRST * 2 ** failures, RETRY_LONGEST);
        failures += 1;
      }
      return;
    }
    // The reason is on screen. It is tried again by itself.
    await job(async () => {
      let refusal: unknown = null;
      if (rollback && nameOf(rollback) !== record.rollbackSent) {
        await sendRollback(rollback).catch((error: unknown) => {
          if (error instanceof DriveError && (error.reason === 'signed-out' || error.reason === 'unreachable')) throw error;
          // Whatever is wrong with this one mustn't stop the backups.
          refusal = error;
        });
      }
      if (isCheckDue) {
        const files = await google.list();
        await checkNewest(files);
        await noteSpace(files);
        await noteNewer(files);
      }
      if (isBackupDue()) await sendBackup();
      if (isLookDue()) await noteNewer(await google.list());
      if (refusal) throw refusal;
    }).catch(() => undefined);
    if (waiting() > 0 && !isBusy && now() >= Math.max(tryAfter, filesAfter)) await sendInTurns(sendFiles);
    if (isClearDue() && !isBusy && now() >= tryAfter) await sendInTurns(clearFiles);
    if (!rollback || !record.isRollbackPart || !isRollbackDue() || isBusy || now() < tryAfter || isBackupDue()) return;
    const end = await sendInTurns((stop) => sendRollbackFiles(rollback, stop));
    if (end === 'done') await job(() => sendRollback(rollback)).catch(() => { rollbackAfter = now() + RETRY_LATER; });
    else if (end === 'failed') rollbackAfter = now() + RETRY_LATER;
  }

  /** A job that makes way for anything else. */
  async function sendInTurns(work: (stop: AbortController) => Promise<void>): Promise<'done' | 'cut' | 'failed'> {
    const stop = new AbortController();
    // Set once it is under way, because a job cuts in on whatever this names.
    const under = job(() => work(stop));
    sending = stop;
    const end = await under.then(() => 'done' as const, (error: unknown) => (error instanceof CutIn ? 'cut' : 'failed'));
    if (sending === stop) sending = null;
    // The change that cut in goes now. A tap has its own turn first.
    if (end === 'cut' && isBackupDue()) void drive.look();
    return end;
  }

  /** Long enough to read, because the screen then changes without a tap. */
  async function warn(): Promise<void> {
    show('expired', SHOWN_BEFORE_LEAVING + STILL_HERE);
    await new Promise((resolve) => setTimeout(resolve, SHOWN_BEFORE_LEAVING));
  }
  let lastNotice = 0;
  function show(next: DriveState['notice'], time: number): void {
    notice = next;
    const own = (lastNotice += 1);
    refresh();
    setTimeout(() => {
      if (own !== lastNotice) return;
      notice = null;
      refresh();
    }, time);
  }
  let renewing: Promise<Renewal> | null = null;
  /** One at a time, because each could leave the page. */
  function renew(mayLeave: () => boolean): Promise<Renewal> {
    renewing ??= signIn.renewQuietly(mayLeave, warn).catch(() => 'failed' as const).then((end) => {
      if (end !== 'leaving') notice = null;
      return end;
    }).finally(() => {
      renewing = null;
      refresh();
    });
    return renewing;
  }

  async function goToGoogle(): Promise<string | null> {
    problem = null;
    if (!(await signIn.begin())) problem = DRIVE_WORDS.unreachable;
    refresh();
    return problem;
  }

  /** Each device clears out only its own, so each has a plan of its own. What another was restored from, only it knows. */
  function planFor(files: readonly DriveFile[]) {
    const made = files.filter(({ role }) => role === 'backup');
    const devices = [...new Set(made.map(({ deviceId }) => deviceId))];
    return new Map(devices.flatMap((device) => [...planOf(made.filter(({ deviceId }) => deviceId === device), device === record.deviceId ? keptForRestores() : new Map())]));
  }

  const toCopy = async (file: DriveFile, plan: ReturnType<typeof planFor>): Promise<DriveCopy> => ({
    id: file.id, name: file.name, madeAt: file.createdAt, device: file.device, isFromHere: file.deviceId === record.deviceId,
    counts: readCounts(file.note && (await backups.openNote(file.note))), isSameAsHere: file.id === record.newest && isUpToDate(), files: file.uses, filesSize: file.usesSize, waiting: file.waiting,
    restoredAt: record.beforeRestores.find(({ id }) => id === file.id)?.at ?? null,
    size: file.size, keptUntil: plan.get(file.id)?.until ?? null, keptAs: plan.get(file.id)?.why ?? null,
  });
  let listed: DriveFile[] = [];

  /** The same file by another way, if the one that the backup names is gone. `there` has everything in Drive. */
  async function findFiles(wanted: readonly FileRef[], files: KeptFiles, there: readonly DriveFile[]) {
    const { there: sent } = await sender.sort(wanted);
    const found: KeptFiles = {};
    for (const { file } of wanted) {
      const isGood = (kept: KeptFiles[string] | undefined) => kept?.id !== undefined && there.some(({ id, sum }) => id === kept.id && (sum ?? kept.sum) === kept.sum);
      const open = there.find(({ role, sum }) => role === 'file' && sum === file);
      const best = isGood(files[file]) ? files[file] : isGood(sent[file]) ? sent[file] : open && { id: open.id, sum: file };
      if (best) found[file] = best;
    }
    return found;
  }

  // For a device that was connected before the app kept this. It is kept now, because going to Google to sign in opens the app afresh, by then with newer changes.
  if (signIn.isOn() && record.newerSeen === undefined) void keep({ newerSeen: changedBefore }).catch(() => undefined);

  /** Google's own list of files is the only way to another person's file. It runs a script of Google's, so it has a page of its own. */
  async function pickFile(code: string, fileId: string | null, isOtherWay: boolean): Promise<string | null> {
    const token = signIn.token();
    const key = config.googlePickerKey;
    if (key && token && !isOtherWay) {
      sessionStorage.setItem(`${config.repoName}:pick`, JSON.stringify({ token, key, project: config.googleClientId?.split('-')[0], file: fileId, type: shownType(config.repoName), code }));
      leaveFor('pick-file.html');
      return null;
    }
    return (await signIn.beginPicking(fileId !== null ? { file_ids: fileId } : isOtherWay ? {} : { mimetypes: shownType(config.repoName) })) ? null : DRIVE_WORDS.unreachable;
  }

  /** Every second or so, but it asks Google only when something is due. */
  async function lookShown(): Promise<void> {
    if (isShowing || signIn.isLeaving() || document.hidden) return;
    const byLink = looked?.dueByLink(every.get()) ?? null;
    if (byLink !== null) {
      isShowing = true;
      await looked?.looking.check(byLink).finally(() => { isShowing = false; });
    }
    if (!signIn.isOn()) return;
    // Only the one in front of the user is worth a trip to Google's sign-in page.
    const mustWait = now() < shownAfter;
    const due = mustWait ? null : looked?.due(every.get()) ?? (signIn.token() ? looked?.otherDue() ?? null : null);
    const shows = [shown, links].filter((one) => one !== null);
    const showingDue = mustWait ? [] : shows.filter((one) => one.isDue());
    // Somebody who should be blocked can still look, so this is worth a trip too, unless only the user can sign in.
    const owed = shows.filter((one) => one.isOwed());
    const isOwed = owed.length > 0 && (signIn.token() !== null || (!mustWait && !signIn.needsUser()));
    if (due === null && !isOwed && !(showingDue.length > 0 && signIn.token())) return;
    isShowing = true;
    try {
      // Backups renew it too, but somebody who only looks has none.
      if (!signIn.token()) {
        if (['offline', 'failed'].includes(await renew(parts.mayLeave))) shownAfter = now() + RETRY_LONGEST;
        return;
      }
      if (isOwed) for (const one of owed) await one.carryOn();
      if (due !== null) await looked?.looking.check(due);
      for (const one of showingDue) await shownJob(one.look).catch(() => { shownAfter = now() + RETRY_LONGEST; });
    } finally {
      isShowing = false;
    }
  }

  const drive: Drive = {
    state,
    showing: shown?.showing ?? null,
    looking: looked?.looking ?? null,
    links: links?.links ?? null,
    isBusy: () => (isBusy && !sending) || (isSyncing && (syncing?.isWaiting() ?? false)),
    sync: syncing && {
      every,
      async setEvery(next) {
        const refusal = await settings.set('syncEvery', next).then(() => null, textOf);
        if (refusal === null) every.set(next);
        return refusal;
      },
      async start(answers = {}) {
        starting += 1;
        refresh();
        const answer = await syncJob(() => syncing.start(answers)).catch((error: unknown) => ({ problem: textOf(error) })).finally(() => { starting -= 1; });
        if (answer && 'isDone' in answer && !syncing.stop()) [lookedAt, syncedAt] = [now(), now()];
        refresh();
        return answer ?? { problem: 'Google Drive is busy in another window.' };
      },
      async stop() {
        await syncJob(runSync).catch(() => undefined);
        const refusal = await syncing.turnOff().then(() => null, textOf);
        if (!refusal) await change((saved) => ({ ...saved, newer: null, newerSeen: joinedUpTo(saved.newerSeen) })).catch(() => undefined);
        refresh();
        return refusal;
      },
      now: () => syncJob(() => {
        syncing.lookAgain();
        return runSync();
      }).then(() => null, textOf),
      unlock: (passphrase) => asked(() => syncing.unlock(passphrase)),
      forget: (deviceId) => asked(() => syncing.forget(deviceId)),
      leave: () => asked(() => syncing.leave()),
      startAgain: () => asked(() => syncing.startAgain()),
    },
    signIn: goToGoogle,
    async reconnect({ isAgain = false, isScreenFree = false } = {}) {
      if (!signIn.isOn()) return 'ask';
      if (signIn.token()) {
        refresh();
        return 'ready';
      }
      if (signIn.isLeaving()) return 'leaving';
      // One that the app began by itself stops at the first touch, which may be the tap that led here.
      if (renewing && (await renewing) !== 'not-now') return drive.reconnect({ isAgain, isScreenFree });
      // The user may move on during the pop-up, and another screen has said nothing about itself.
      const asked = screenNow();
      const end = await renew(() => parts.mayLeaveNow(isScreenFree && screenNow() === asked));
      if (end === 'offline' && !isAgain) show('offline', OFFLINE_SHOWN_FOR);
      return end === 'ready' || end === 'leaving' || end === 'offline' ? end : 'ask';
    },
    async disconnect() {
      const refusal = await signIn.forget().then(() => null, textOf);
      checkedToken = null;
      problem = refusal;
      interruptedAt = null;
      await change(({ deviceId }) => newRecord(deviceId)).catch(() => undefined);
      refresh();
    },
    async backUpNow() {
      if (!signIn.token()) {
        // Made as soon as the user is back.
        const stopped = await keep({ unfinished: 'asked' }).then(() => null, textOf);
        if (stopped) {
          problem = stopped;
          refresh();
          return stopped;
        }
        // Says why the screen changes. Google may well ask nothing.
        if (!signIn.needsUser()) show('expired', STILL_HERE);
        const refusal = await goToGoogle();
        if (refusal) notice = null;
        if (refusal) await keep({ unfinished: null });
        refresh();
        return refusal;
      }
      return job(sendBackup).then(() => null, textOf);
    },
    async list() {
      listed = await job(async () => {
        const files = await google.list();
        await checkNewest(files);
        // Google's list can lag behind, and the one the user has just made is the one they look for.
        const newest = record.newest !== null && !files.some(({ id }) => id === record.newest) ? await google.look(record.newest) : null;
        if (newest) files.unshift(newest);
        await noteSpace(files, true);
        await noteNewer(files);
        // One that was never confirmed may be damaged.
        return files.filter(({ id }) => id !== record.attempt?.id);
      });
      const plan = planFor(listed);
      const [made, rollbacks] = await Promise.all((['backup', 'rollback'] as const).map((wanted) => Promise.all(listed.filter(({ role }) => role === wanted).map((file) => toCopy(file, plan)))));
      return { backups: made ?? [], rollbacks: rollbacks ?? [] };
    },
    async read({ id }) {
      const file = listed.find((one) => one.id === id);
      if (!file) throw new JobError(DRIVE_WORDS.gone);
      return job(() => google.read(file));
    },
    async gone(wanted, files) {
      if (wanted.length === 0) return [];
      const found = await findFiles(wanted, files, listed);
      return wanted.filter(({ file }) => !found[file]);
    },
    bring: (wanted, files) => job(async () => {
      const found = await findFiles(wanted, files, await google.list());
      const total = totalSize(wanted) || 1;
      return bringFiles(parts.files, wanted, found, ({ id }, from, to) => google.readPart(id as string, from, to), (ref, done) => say(`Getting ${ref.name}, ${wanted.indexOf(ref) + 1} of ${wanted.length}`, done / total));
    }),
    async bringBack(ref) {
      return job(async () => {
        await clearing.putBack([ref.file]);
        const there = await google.list();
        const found = { ...(await searchFor([ref], there, () => true)).found, ...(await findFiles([ref], {}, there)) };
        if (!found[ref.file]) return isSyncOn() ? { isFault: false, words: 'It isn’t in Google Drive yet. Open the app on the device where you attached it, and leave it open until its backup light is green.' } : { isFault: true, words: 'It isn’t in Google Drive either, as far as this device can tell.' };
        const broken = await bringFiles(parts.files, [ref], found, ({ id }, from, to) => google.readPart(id as string, from, to), (_, done) => say(`Getting ${ref.name}`, done / (ref.size || 1)));
        return broken.length > 0 ? { isFault: true, words: 'The one in Google Drive is damaged.' } : null;
      }).catch((error: unknown) => ({ isFault: true, words: textOf(error) }));
    },
    async snooze() {
      await keep({ remindAfter: now() + DAY }).catch(() => undefined);
      refresh();
    },
    async hideSpaceWarning() {
      await keep({ spaceRemindAfter: now() + HIDE_SPACE_FOR }).catch(() => undefined);
      refresh();
    },
    async hideNewer(upTo) {
      await change((saved) => ({ ...saved, newerSeen: Math.max(saved.newerSeen ?? 0, upTo), newer: saved.newer && saved.newer.madeAt > upTo ? saved.newer : null })).catch(() => undefined);
      refresh();
    },
    async hideSyncOffer() {
      await keep({ isSyncOfferHidden: true }).catch(() => undefined);
      refresh();
    },
    async look() {
      await Promise.all([syncIfDue(), lookShown(), doWhatIsDue().catch((error: unknown) => { problem = wordsFor(error); })]);
      refresh();
    },
  };

  const cameBack = () => {
    if (document.hidden) return;
    // An iPhone pauses an app that is left, which cuts off whatever it was sending.
    if (record.unfinished === 'started' && !isBusy) interruptedAt = now();
    tryAfter = 0;
    filesAfter = 0;
    syncAfter = 0;
    lookedAt = 0;
    askedAt = null;
    isLookWanted = true;
    shownAfter = 0;
    shown?.lookAgain();
    links?.lookAgain();
    looked?.lookAgain();
    void drive.look();
  };
  document.addEventListener('visibilitychange', cameBack);
  // Only a reason to try sooner. The device can be wrong about being offline, so nothing waits for this.
  window.addEventListener('online', cameBack);
  real.subscribe(refresh);
  // One whose answer was lost may be there as well, and hold more.
  real.replacements.subscribe(() => void change((saved) => protect(protect(saved, saved.newest), saved.attempt?.role === 'backup' ? saved.attempt.id : null)).catch(() => undefined));
  setInterval(() => void drive.look(), LOOK_EVERY);
  if (syncing) setInterval(() => void syncIfDue(), 500);
  if (shown) setInterval(() => void lookShown(), 1_000);
  return drive;
}

/** Small ones go several at a time, because most of the time each takes is spent waiting for Google. */
function nextBatch(pending: readonly FileRef[]): FileRef[] {
  const [first] = pending;
  if (!first) return [];
  const small = pending.filter(({ size }) => size <= SMALL);
  return first.size <= SMALL ? small.slice(0, AT_ONCE) : [first];
}

/** If the place for files can't be used, that mustn't hold up the backups of the data itself. */
const fromStore = <T>(work: Promise<T>): Promise<T> => work.catch((error: unknown) => {
  if (error instanceof DriveError) throw error;
  throw new StuckError(error instanceof StuckSaveError ? error.message : 'The attached files can’t be opened on this device, so they aren’t going to Google Drive. Close the app fully and open it again.');
});

/** Sending attached files made way for something else. */
class CutIn extends Error {}

/** Of the files that the backup really uses. */
const sizeOf = (refs: Iterable<FileRef>, kept: object): number => totalSize([...refs].filter(({ file }) => Object.hasOwn(kept, file)));

const readCounts = (note: unknown): Record<string, number> | null =>
  (typeof note === 'object' && note !== null && Object.values(note).every((count) => typeof count === 'number') ? note as Record<string, number> : null);
const textOf = (error: unknown): string => (error instanceof Error ? error.message : 'Something went wrong with Google Drive.');
function wordsFor(error: unknown): string {
  if (error instanceof DriveError) return DRIVE_WORDS[error.reason];
  return error instanceof JobError || error instanceof AttachError || error instanceof StuckSaveError || (error instanceof Error && error.name.endsWith('DataError')) ? error.message : 'Something went wrong with Google Drive. The app will try again by itself.';
}
