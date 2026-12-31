import { countRecords, deviceKindHere, localDate, type Timestamp } from '../domain';
import { createStore, type Drive, type DriveCopy, type DriveParts, type DriveState } from '../services';
import type { DriveRecord, RollbackCopy } from '../storage';
import { createGoogleDrive, DriveError, type DriveFile, type GoogleDrive } from './googleDrive';
import { openGoogleSignIn, type SignInAnswer } from './googleSignIn';
import { DRIVE_WORDS, SIGN_IN_WORDS } from './words';

/** For each device, because without syncing two devices can hold different data. */
const KEPT_BACKUPS = 7;
const KEPT_ROLLBACKS = 2;
/** After the last change, so one backup holds a run of them. */
const BACK_UP_AFTER = 20_000;
const LOOK_EVERY = 5_000;
/** After a failure for want of a connection, doubling each time up to the longest. */
const RETRY_FIRST = 5_000;
const RETRY_LONGEST = 60_000;
/** After any other failure, such as a full Drive, which trying again soon won't fix. */
const RETRY_LATER = 5 * 60_000;
const DAY = 86_400_000;

/** A reason in words for the user. */
class JobError extends Error {
  override name = 'JobError';
}

export interface Outside {
  now(): Timestamp;
  leaveFor(address: string): void;
}
const REAL: Outside = { now: () => Date.now(), leaveFor: (address) => location.replace(address) };

export async function openDrive(parts: DriveParts, answer: SignInAnswer | null, { now, leaveFor }: Outside = REAL): Promise<Drive> {
  const { config, kinds, settings, real, backups } = parts;
  const signIn = await openGoogleSignIn({ repoName: config.repoName, clientId: config.googleClientId ?? '', settings, answer, now, leaveFor });
  const google: GoogleDrive = createGoogleDrive(config.repoName, config.appName, signIn.token);
  const device = deviceKindHere();
  let record: DriveRecord = (await settings.get('drive')) ?? { deviceId: crypto.randomUUID(), lastBackupAt: null, lastAutomatic: null, unfinished: null, rollbackSent: null, remindAfter: 0 };
  /** It changes only while the app is opening. */
  const rollback = await parts.rollbackCopy().catch(() => null);
  let isBusy = false;
  let step: DriveState['step'] = null;
  let problem = answer && 'problem' in answer ? SIGN_IN_WORDS[answer.problem] : null;
  let wasInterrupted = record.unfinished === 'started';
  /** The pass already known to be for the right account. */
  let checkedToken: string | null = null;
  let failures = 0;
  let tryAfter = 0;

  async function keep(change: Partial<DriveRecord>): Promise<void> {
    record = { ...record, ...change };
    await settings.set('drive', record);
  }

  const canLock = () => !backups.isEncrypted || backups.hasPassphrase.get();
  const lastChange = () => real.get().backup.lastChangeAt;
  /** Which copy it is, whatever the time it was made, so trying a failed update again doesn't send the same data twice. */
  const nameOf = ({ document, toFormats }: RollbackCopy) => JSON.stringify([document.formats, toFormats, document.savedBy, document.backup.lastChangeAt]);
  const isRollbackDue = () => rollback !== null && nameOf(rollback) !== record.rollbackSent;
  function isUpToDate(): boolean {
    if (record.holds === undefined) return lastChange() === null && countRecords(real.get().data, kinds) === 0;
    return record.holds === lastChange();
  }
  /** Google Drive has to have everything, even what is safe in a file already. */
  function isBackupDue(): boolean {
    if (record.unfinished) return true;
    return !isUpToDate() && Math.abs(now() - (lastChange() ?? 0)) >= BACK_UP_AFTER;
  }

  function look(): DriveState {
    const isOn = signIn.isOn();
    const needsUser = signIn.needsUser();
    const isBackedUp = isOn && !record.unfinished && isUpToDate();
    const isWaiting = !isBackedUp || isRollbackDue();
    return {
      isOn, email: signIn.email(), step, problem, needsUser, isBackedUp, lastBackupAt: record.lastBackupAt,
      wasInterrupted: isOn && wasInterrupted, shouldRemind: needsUser && isWaiting && parts.mayBackUp() && now() >= record.remindAfter,
    };
  }
  const state = createStore(look());
  function refresh(): void {
    const next = look();
    if (JSON.stringify(next) !== JSON.stringify(state.get())) state.set(next);
  }
  const say = (text: string, fraction: number) => {
    step = { text, fraction };
    refresh();
  };

  /** Another account's Drive looks empty, so a backup there would seem to work while the real ones go stale. */
  async function checkAccount(): Promise<void> {
    const token = signIn.token();
    if (!token) throw new DriveError('signed-out');
    if (token === checkedToken) return;
    const [email, expected] = [await google.email(), signIn.email()];
    if (expected && email.toLowerCase() !== expected.toLowerCase()) {
      await signIn.dropToken(true);
      throw new JobError(`You signed in as ${email}, but this device uses ${expected}. Nothing was sent. Sign in as ${expected}, or disconnect first to change accounts.`);
    }
    if (!expected) await signIn.setEmail(email);
    checkedToken = token;
  }

  /** One at a time, also across windows. */
  async function job<T>(work: () => Promise<T>): Promise<T> {
    if (isBusy) throw new JobError('Google Drive is already busy. Wait a moment.');
    isBusy = true;
    problem = null;
    refresh();
    try {
      const run = async (lock: unknown) => {
        if (!lock) throw new JobError('Google Drive is busy in another window.');
        await checkAccount();
        return work();
      };
      const result = await ('locks' in navigator ? navigator.locks.request(`${config.repoName}-drive`, { ifAvailable: true }, run) : run(true));
      failures = 0;
      tryAfter = 0;
      return result as T;
    } catch (error) {
      const reason = error instanceof DriveError ? error.reason : null;
      if (reason === 'signed-out') await signIn.dropToken();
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

  async function sendBackup(isAutomatic: boolean): Promise<void> {
    if (!canLock()) throw new JobError('Choose a backup passphrase first.');
    // This window's data would be older than what is saved.
    if (!(await real.isCurrent())) throw new JobError('Your data was changed in another window. Close and reopen the app, then try again.');
    say(backups.isEncrypted ? 'Locking your data with your passphrase' : 'Getting your data ready', 0.15);
    await keep({ unfinished: 'started' });
    const holds = lastChange();
    const count = countRecords(real.get().data, kinds);
    const { fileName, text, madeAt, held } = await backups.prepare(real);
    const files = await google.list();
    const folder = await google.folder(files);
    say('Sending it to Google Drive', 0.45);
    const made = await google.create({ name: fileName, role: 'backup', deviceId: record.deviceId, device, isAutomatic, text }, folder);

    const before = record.lastAutomatic;
    await keep({ unfinished: null, holds, lastBackupAt: madeAt, ...(isAutomatic ? { lastAutomatic: { id: made.id, madeAt, count } } : {}) });
    wasInterrupted = false;
    // If it can't be noted, the light stays yellow and says so. The backup itself is safe.
    await real.confirmBackup(madeAt, held);
    say('Tidying up old backups', 0.85);
    // One that lost records doesn't take the place of the one before, because they may have gone by mistake.
    const replaced = isAutomatic && before && localDate(before.madeAt) === localDate(madeAt) && count >= before.count ? before.id : null;
    const mine = files.filter((file) => file.role === 'backup' && file.deviceId === record.deviceId && file.id !== made.id);
    await tidy([...mine.filter(({ id }) => id === replaced), ...mine.filter(({ id }) => id !== replaced).slice(KEPT_BACKUPS - 1)]);
  }

  async function sendRollback(copy: RollbackCopy): Promise<void> {
    say('Sending the rollback copy to Google Drive', 0.45);
    const { fileName, text } = await backups.prepareRollback(copy);
    const files = await google.list();
    const made = await google.create({ name: fileName, role: 'rollback', deviceId: record.deviceId, device, text }, await google.folder(files));
    await keep({ rollbackSent: nameOf(copy) });
    await tidy(files.filter((file) => file.role === 'rollback' && file.deviceId === record.deviceId && file.id !== made.id).slice(KEPT_ROLLBACKS - 1));
  }

  /** Only once the new one is safely there. What can't be tidied now is tidied after the next one. */
  async function tidy(files: readonly DriveFile[]): Promise<void> {
    for (const { id } of files) await google.bin(id).catch(() => undefined);
  }

  async function doWhatIsDue(): Promise<void> {
    if (isBusy || signIn.isLeaving() || document.hidden || !signIn.isOn() || !parts.mayBackUp() || !canLock()) return;
    if (!(isBackupDue() || isRollbackDue()) || now() < tryAfter) return;
    if (!signIn.token()) {
      const isReached = await signIn.renewQuietly(parts.mayLeave);
      if (!isReached) {
        tryAfter = now() + Math.min(RETRY_FIRST * 2 ** failures, RETRY_LONGEST);
        failures += 1;
      }
      return;
    }
    // The reason is on screen. It is tried again by itself.
    await job(async () => {
      if (rollback && isRollbackDue()) await sendRollback(rollback);
      if (isBackupDue()) await sendBackup(record.unfinished !== 'asked');
    }).catch(() => undefined);
  }

  async function goToGoogle(): Promise<string | null> {
    problem = null;
    if (!(await signIn.begin())) problem = DRIVE_WORDS.unreachable;
    refresh();
    return problem;
  }

  const toCopy = (file: DriveFile): DriveCopy => ({ id: file.id, name: file.name, madeAt: file.createdAt, device: file.device, isFromHere: file.deviceId === record.deviceId });
  let listed: DriveFile[] = [];

  const drive: Drive = {
    state,
    isBusy: () => isBusy,
    signIn: goToGoogle,
    async disconnect() {
      await signIn.forget();
      checkedToken = null;
      problem = null;
      wasInterrupted = false;
      const { deviceId } = record;
      await settings.remove('drive');
      await keep({ deviceId, lastBackupAt: null, lastAutomatic: null, unfinished: null, rollbackSent: null, remindAfter: 0 });
      delete record.holds;
      await settings.set('drive', record);
      refresh();
    },
    async backUpNow() {
      if (!signIn.token()) {
        // Made as soon as the user is back.
        await keep({ unfinished: 'asked' });
        const refusal = await goToGoogle();
        if (refusal) await keep({ unfinished: null });
        refresh();
        return refusal;
      }
      return job(() => sendBackup(false)).then(() => null, textOf);
    },
    async list() {
      listed = await job(() => google.list());
      return { backups: listed.filter(({ role }) => role === 'backup').map(toCopy), rollbacks: listed.filter(({ role }) => role === 'rollback').map(toCopy) };
    },
    async read({ id }) {
      const file = listed.find((one) => one.id === id);
      if (!file) throw new JobError(DRIVE_WORDS.gone);
      return job(() => google.read(file));
    },
    async snooze() {
      await keep({ remindAfter: now() + DAY });
      refresh();
    },
    async look() {
      await doWhatIsDue();
      refresh();
    },
  };

  const cameBack = () => {
    if (document.hidden) return;
    // An iPhone pauses an app that is left, which cuts off whatever it was sending.
    if (record.unfinished === 'started' && !isBusy) wasInterrupted = true;
    tryAfter = 0;
    void drive.look();
  };
  document.addEventListener('visibilitychange', cameBack);
  // Only a reason to try sooner. The device can be wrong about being offline, so nothing waits for this.
  window.addEventListener('online', cameBack);
  real.subscribe(refresh);
  setInterval(() => void drive.look(), LOOK_EVERY);
  return drive;
}

const textOf = (error: unknown): string => (error instanceof Error ? error.message : 'Something went wrong with Google Drive.');
function wordsFor(error: unknown): string {
  if (error instanceof DriveError) return DRIVE_WORDS[error.reason];
  return error instanceof JobError || (error instanceof Error && error.name.endsWith('DataError')) ? error.message : 'Something went wrong with Google Drive. The app will try again by itself.';
}
