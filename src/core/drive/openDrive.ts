import { countRecords, countsIn, deviceKindHere, localDate, type Timestamp } from '../domain';
import { createStore, type Drive, type DriveCopy, type DriveParts, type DriveState } from '../services';
import type { DriveRecord, RollbackCopy } from '../storage';
import { createGoogleDrive, DriveError, sha256, type DriveFile, type GoogleDrive } from './googleDrive';
import { openGoogleSignIn, type SignInAnswer } from './googleSignIn';
import { backupsToKeep } from './retention';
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

const newRecord = (deviceId: string = crypto.randomUUID()): DriveRecord => ({
  deviceId, lastBackupAt: null, newest: null, beforeRestores: [], attempt: null, checkedAt: 0, unfinished: null, rollbackSent: null, remindAfter: 0,
});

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
  let record: DriveRecord = (await settings.get('drive')) ?? newRecord();
  /** It changes only while the app is opening. */
  const rollback = await parts.rollbackCopy().catch(() => null);
  let isBusy = false;
  let step: DriveState['step'] = null;
  let problem = answer && 'problem' in answer ? SIGN_IN_WORDS[answer.problem] : null;
  let wasInterrupted = record.unfinished === 'started';
  /** The pass already known to be for the right account. */
  let checkedToken: string | null = null;
  let isFull = false;
  let failures = 0;
  let tryAfter = 0;

  let lastKeep: Promise<unknown> = Promise.resolve();
  /** Another window may have changed the record, so each change is made to what is saved, one at a time. */
  function change(make: (saved: DriveRecord) => DriveRecord): Promise<void> {
    const keeping = lastKeep.then(async () => {
      record = make((await settings.get('drive')) ?? record);
      await settings.set('drive', record);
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
  const isRollbackDue = () => rollback !== null && nameOf(rollback) !== record.rollbackSent;
  function isUpToDate(): boolean {
    if (record.holds === undefined) return lastChange() === null && countRecords(real.get().data, kinds) === 0;
    return record.holds === whatIsHere();
  }
  /** Google Drive has to have everything, even what is safe in a file already. */
  function isBackupDue(): boolean {
    if (record.unfinished) return true;
    return !isUpToDate() && Math.abs(now() - (lastChange() ?? 0)) >= BACK_UP_AFTER;
  }

  function isRoomShort(): boolean {
    const { left = null, limit = null } = record.space ?? {};
    return left !== null && limit !== null && left < Math.min(NEARLY_FULL, limit * NEARLY_FULL_PART);
  }

  function look(): DriveState {
    const isOn = signIn.isOn();
    const needsUser = signIn.needsUser();
    const isBackedUp = isOn && !record.unfinished && isUpToDate();
    const isWaiting = !isBackedUp || isRollbackDue();
    return {
      isOn, email: signIn.email(), step, problem, needsUser, isBackedUp, lastBackupAt: record.lastBackupAt,
      space: isOn && record.space ? { own: record.space.own, left: record.space.left, limit: record.space.limit } : null,
      isNearlyFull: isOn && isRoomShort() && now() >= (record.spaceRemindAfter ?? 0), isFull: isOn && isFull,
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
    if (!expected) {
      await signIn.setEmail(email);
      // It may be another account than before, which holds nothing of what this device remembers.
      await change(({ deviceId, unfinished }) => ({ ...newRecord(deviceId), unfinished }));
    }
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
        await signIn.reload();
        if (!signIn.isOn()) throw new JobError('Google Drive was disconnected in another window.');
        await change((saved) => saved);
        await checkAccount();
        return work();
      };
      const result = await ('locks' in navigator ? navigator.locks.request(`${config.repoName}-drive`, { ifAvailable: true }, run) : run(true));
      failures = 0;
      tryAfter = 0;
      return result as T;
    } catch (error) {
      const reason = error instanceof DriveError ? error.reason : null;
      if (reason === 'full') isFull = true;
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

  /**
   * Sends a file, unless an earlier try turns out to have arrived after all. Without that, each answer lost on the way
   * back would leave another copy. `key` says what it holds.
   */
  async function deliver(role: 'backup' | 'rollback', key: string, make: () => Promise<{ fileName: string; text: string; madeAt: Timestamp; held: number; note?: string }>) {
    const before = record.attempt;
    if (before) {
      const arrived = await google.findWhole(before.id, before.sum);
      if (arrived && before.role === role && before.key === key) return { made: arrived, files: await google.list(), madeAt: before.madeAt, held: before.held };
    }
    const { fileName, text, madeAt, held, note } = await make();
    const files = await google.list();
    const folder = await google.folder(files);
    const id = await google.newId();
    await keep({ attempt: { id, sum: await sha256(text), role, key, madeAt, held } });
    say(role === 'backup' ? 'Sending it to Google Drive' : 'Sending the rollback copy to Google Drive', 0.45);
    const made = await google.create({ id, name: fileName, role, deviceId: record.deviceId, device, text, ...(note ? { note } : {}) }, folder);
    return { made, files, madeAt, held };
  }

  /** Keeps a backup from before a restore. The first ones of a day stay, because the good one is most likely from before the first restore. */
  function protect(saved: DriveRecord, id: string | null): DriveRecord {
    // Those that are still kept stay in the list, because Restore gives the user their date.
    const kept = saved.beforeRestores.filter(({ at }) => Math.abs(now() - at) < KEPT_BEFORE_RESTORES_FOR);
    const today = kept.filter(({ at }) => localDate(at) === localDate(now()));
    if (id === null || kept.some((one) => one.id === id) || today.length >= KEPT_BEFORE_RESTORES) return saved;
    return { ...saved, beforeRestores: [...kept, { id, at: now() }] };
  }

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
    wasInterrupted = false;
    await real.confirmBackup(madeAt, held);
    return true;
  }

  async function sendBackup(): Promise<void> {
    if (!canLock()) throw new JobError('Choose a backup passphrase first.');
    // This window's data would be older than what is saved.
    if (!(await real.isCurrent())) throw new JobError('Your data was changed in another window. Close and reopen the app, then try again.');
    say(backups.isEncrypted ? 'Locking your data with your passphrase' : 'Getting your data ready', 0.15);
    if (await findSame()) return;
    await keep({ unfinished: 'started' });
    let holds = whatIsHere();
    let replacements = real.replacements.get();
    let print: string | null = null;
    const { made, files, madeAt, held } = await deliver('backup', holds, async () => {
      // Read in the same moment as the data itself.
      holds = whatIsHere();
      replacements = real.replacements.get();
      const printing = printHere();
      const counts = countsIn(real.get().data, kinds);
      const prepared = await backups.prepare(real, device);
      print = await printing;
      return { ...prepared, note: await backups.sealNote(counts) };
    });
    await change((saved) => {
      const next = { ...saved, unfinished: null, attempt: null, holds, newest: made.id, lastBackupAt: madeAt, checkedAt: now(), contents: [...(print ? [{ id: made.id, print }] : []), ...(saved.contents ?? [])].slice(0, KEPT_CONTENTS) };
      // A restore while this was on its way, so this holds what was there before it.
      return real.replacements.get() === replacements ? next : protect(next, made.id);
    });
    wasInterrupted = false;
    isFull = false;
    // If it can't be noted, the light stays yellow and says so. The backup itself is safe.
    await real.confirmBackup(madeAt, held);
    say('Tidying up old backups', 0.85);
    const mine = files.filter((file) => file.role === 'backup' && file.deviceId === record.deviceId && file.id !== made.id);
    const kept = backupsToKeep([made, ...mine], keptForRestores(), now());
    const old = mine.filter(({ id }) => !kept.has(id));
    await tidy(old);
    await noteSpace([made, ...files.filter((file) => file.id !== made.id && !old.includes(file))]);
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

  async function sendRollback(copy: RollbackCopy): Promise<void> {
    const { made, files } = await deliver('rollback', nameOf(copy), async () => ({ ...(await backups.prepareRollback(copy)), madeAt: copy.madeAt, held: 0 }));
    await keep({ rollbackSent: nameOf(copy), attempt: null });
    await tidy(files.filter((file) => file.role === 'rollback' && file.deviceId === record.deviceId && file.id !== made.id).slice(KEPT_ROLLBACKS - 1));
  }

  /** The user can bin a backup in Drive itself, and then this device needs a new one there. */
  async function checkNewest(files: readonly DriveFile[]): Promise<void> {
    const { newest } = record;
    // One made a moment ago can be missing from the list, so ask for it by name before believing that.
    if (newest && !files.some(({ id }) => id === newest) && !(await google.isThere(newest))) {
      await change(({ holds: _holds, ...saved }) => ({ ...saved, newest: null }));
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
    if (!signIn.isOn() || isBusy || !(isBackupDue() || isRollbackDue() || isCheckDue) || now() < tryAfter) return;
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
      let refusal: unknown = null;
      if (rollback && isRollbackDue()) {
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
      }
      if (isBackupDue()) await sendBackup();
      if (refusal) throw refusal;
    }).catch(() => undefined);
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
    return new Map(devices.flatMap((device) => [...backupsToKeep(made.filter(({ deviceId }) => deviceId === device), device === record.deviceId ? keptForRestores() : new Map(), now())]));
  }

  const toCopy = async (file: DriveFile, plan: ReturnType<typeof planFor>): Promise<DriveCopy> => ({
    id: file.id, name: file.name, madeAt: file.createdAt, device: file.device, isFromHere: file.deviceId === record.deviceId,
    counts: readCounts(file.note && (await backups.openNote(file.note))), isSameAsHere: file.id === record.newest && isUpToDate(),
    restoredAt: record.beforeRestores.find(({ id }) => id === file.id)?.at ?? null,
    size: file.size, keptUntil: plan.get(file.id)?.until ?? null, keptAs: plan.get(file.id)?.why ?? null,
  });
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
      await change(({ deviceId }) => newRecord(deviceId));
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
      return job(sendBackup).then(() => null, textOf);
    },
    async list() {
      listed = await job(async () => {
        const files = await google.list();
        await checkNewest(files);
        await noteSpace(files, true);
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
    async snooze() {
      await keep({ remindAfter: now() + DAY });
      refresh();
    },
    async hideSpaceWarning() {
      await keep({ spaceRemindAfter: now() + HIDE_SPACE_FOR });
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
  // One whose answer was lost may be there as well, and hold more.
  real.replacements.subscribe(() => void change((saved) => protect(protect(saved, saved.newest), saved.attempt?.role === 'backup' ? saved.attempt.id : null)).catch(() => undefined));
  setInterval(() => void drive.look(), LOOK_EVERY);
  return drive;
}

const readCounts = (note: unknown): Record<string, number> | null =>
  (typeof note === 'object' && note !== null && Object.values(note).every((count) => typeof count === 'number') ? note as Record<string, number> : null);
const textOf = (error: unknown): string => (error instanceof Error ? error.message : 'Something went wrong with Google Drive.');
function wordsFor(error: unknown): string {
  if (error instanceof DriveError) return DRIVE_WORDS[error.reason];
  return error instanceof JobError || (error instanceof Error && error.name.endsWith('DataError')) ? error.message : 'Something went wrong with Google Drive. The app will try again by itself.';
}
