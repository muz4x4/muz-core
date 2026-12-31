import { countRecords, countsIn, deviceKindHere, filesIn, localDate, totalSize, type FileRef, type Timestamp } from '../domain';
import { bringFiles, createStore, type KeptFiles, type Drive, type DriveCopy, type DriveParts, type DriveState } from '../services';
import type { DriveRecord, RollbackCopy } from '../storage';
import { createFileSender } from './fileSender';
import { createGoogleDrive, DriveError, MOST_AT_ONCE, sha256, type DriveFile, type GoogleDrive } from './googleDrive';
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
/** So few attached files go before the backup, to save making it twice. */
const FEW_FILES = 3;
const AT_ONCE = 5;
/** Several of these fit in memory at once. */
const SMALL = 2 * 1024 * 1024;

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
  const sender = createFileSender({
    repoName: config.repoName, google, store: parts.files, isLocked: config.files === 'locked', device, now, deviceId: () => record.deviceId, account: () => (signIn.email() ?? '').toLowerCase(),
  });
  let record: DriveRecord = (await settings.get('drive')) ?? newRecord();
  /** It changes only while the app is opening. */
  const rollback = await parts.rollbackCopy().catch(() => null);
  let isBusy = false;
  /** Set while attached files are being sent. Anything else may cut in, because they carry on from the same place. */
  let sending: AbortController | null = null;
  let running: Promise<unknown> = Promise.resolve();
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

  const waiting = () => record.waiting ?? 0;
  const filesHere = (): Map<string, FileRef> => (config.files ? filesIn(real.get().data.records) : new Map());

  function isRoomShort(): boolean {
    const { left = null, limit = null } = record.space ?? {};
    return left !== null && limit !== null && left < Math.min(NEARLY_FULL, limit * NEARLY_FULL_PART);
  }

  function look(): DriveState {
    const isOn = signIn.isOn();
    const needsUser = signIn.needsUser();
    const isBackedUp = isOn && !record.unfinished && isUpToDate() && waiting() === 0;
    const isWaiting = !isBackedUp || isRollbackDue();
    return {
      isOn, email: signIn.email(), step, waiting: isOn ? waiting() : 0, problem, needsUser, isBackedUp, lastBackupAt: record.lastBackupAt,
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
  const say = (text: string, fraction: number, mayLeave = false) => {
    step = { text, fraction, mayLeave };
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
      const result = await ('locks' in navigator ? navigator.locks.request(`${config.repoName}-drive`, { ifAvailable: true }, run) : run(true));
      failures = 0;
      tryAfter = 0;
      return result as T;
    } catch (error) {
      // Something else wanted a turn, which isn't a failure.
      if (error instanceof CutIn) throw error;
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
  async function deliver(role: 'backup' | 'rollback', key: string, make: (files: readonly DriveFile[]) => Promise<{ fileName: string; text: string; madeAt: Timestamp; held: number; note?: string; uses?: string[]; waiting?: number }>) {
    const before = record.attempt;
    if (before) {
      const arrived = await google.findWhole(before.id, before.sum);
      if (arrived && before.role === role && before.key === key) return { made: arrived, files: await google.list(), madeAt: before.madeAt, held: before.held };
    }
    const files = await google.list();
    const { fileName, text, madeAt, held, note, uses = [], waiting = 0 } = await make(files);
    const folder = await google.folder(files);
    const [id = ''] = await google.newIds(1);
    await keep({ attempt: { id, sum: await sha256(text), role, key, madeAt, held } });
    say(role === 'backup' ? 'Sending it to Google Drive' : 'Sending the rollback copy to Google Drive', 0.45);
    // Known before it is there, so nothing it uses is cleared out in between.
    if (uses.length > 0) await parts.files.uses.set(id, uses);
    const made = await google.create({ id, name: fileName, role, deviceId: record.deviceId, device, uses: uses.length, waiting, ...(note ? { note } : {}) }, text, folder);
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
    if (waiting() === 0 && (await findSame())) return;
    await keep({ unfinished: 'started' });
    let holds = whatIsHere();
    let replacements = real.replacements.get();
    let print: string | null = null;
    let missing = 0;
    const { made, files, madeAt, held } = await deliver('backup', `${holds} ${waiting()}`, async (there) => {
      const { kept, pending } = await sendFew(there);
      missing = pending;
      // Read in the same moment as the data itself.
      holds = whatIsHere();
      replacements = real.replacements.get();
      const printing = printHere();
      const counts = countsIn(real.get().data, kinds);
      const prepared = await backups.prepareForDrive(real, device, kept);
      print = await printing;
      return { ...prepared, note: await backups.sealNote(counts), uses: Object.values(kept).map(({ id }) => id), waiting: missing };
    });
    missing = made.waiting;
    await change((saved) => {
      const next = { ...saved, unfinished: null, attempt: null, holds, newest: made.id, lastBackupAt: madeAt, checkedAt: now(), waiting: missing, contents: [...(print && missing === 0 ? [{ id: made.id, print }] : []), ...(saved.contents ?? [])].slice(0, KEPT_CONTENTS) };
      // A restore while this was on its way, so this holds what was there before it.
      return real.replacements.get() === replacements ? next : protect(next, made.id);
    });
    wasInterrupted = false;
    isFull = false;
    // If it can't be noted, the light stays yellow and says so. The backup itself is safe.
    if (missing === 0) await real.confirmBackup(madeAt, held);
    say('Tidying up old backups', 0.85);
    const mine = files.filter((file) => file.role === 'backup' && file.deviceId === record.deviceId && file.id !== made.id);
    const kept = planOf([made, ...mine], keptForRestores());
    const old = mine.filter(({ id }) => !kept.has(id));
    await tidy(old);
    const left = [made, ...files.filter((file) => file.id !== made.id && !old.includes(file))];
    const cleared = config.files || files.some(({ role }) => role === 'file') ? await clearFiles() : [];
    await noteSpace(left.filter(({ id }) => !cleared.includes(id)));
  }

  /** One that was still waiting for attached files has done its work once a newer one is there. */
  const planOf = (backups: readonly DriveFile[], restores: Map<string, Timestamp>) => {
    const newest = [...backups].sort((one, other) => other.createdAt - one.createdAt)[0];
    return backupsToKeep(backups.filter((file) => file.waiting === 0 || file === newest || restores.has(file.id)), restores, now());
  };

  /** Asks again what is there, because only that shows which backups still need their files. */
  async function clearFiles(): Promise<string[]> {
    return sender.clearOut(await google.list(), new Set(filesHere().keys()), async (backup) => {
      const opened = await backups.open(await google.read(backup)).catch(() => null);
      return opened && Object.values(opened.files ?? {}).flatMap(({ id }) => (id ? [id] : []));
    }).catch(() => []);
  }

  /** Where the attached files are in Drive, and how many have still to go there. A few small ones go now. */
  async function sendFew(there: readonly DriveFile[]) {
    if (!config.files) return { kept: {}, pending: 0 };
    await sender.check(there);
    const { pending } = await sender.sort(filesHere().values());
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
    const sorted = await sender.sort(filesHere().values());
    return { kept: sorted.there, pending: sorted.pending.length };
  }

  /** Sends attached files one after another, until they are all there or something else wants a turn. */
  async function sendFiles(stop: AbortController): Promise<void> {
    const there = await google.list();
    await sender.check(there);
    const folder = await google.filesFolder(there, record.deviceId, device);
    let refusal: unknown = null;
    const refused = new Set<string>();
    let [seen, refs, pending]: [unknown, FileRef[], FileRef[]] = [null, [], []];
    for (;;) {
      // The user can go on attaching and removing.
      if (seen !== real.get().data.records) {
        seen = real.get().data.records;
        refs = [...filesHere().values()];
        ({ pending } = await sender.sort(refs));
      }
      // The full backup that this was for is still to be made.
      await keep({ waiting: pending.length, ...(pending.length === 0 ? { unfinished: 'asked' as const } : {}) });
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
      if (stop.signal.aborted) {
        await keep({ waiting: pending.length || 1 });
        throw new CutIn();
      }
      for (const [i, result] of results.entries()) {
        if (result.status === 'fulfilled') continue;
        const error: unknown = result.reason;
        if (!(error instanceof DriveError) || ['signed-out', 'unreachable', 'full', 'busy'].includes(error.reason)) throw error;
        refused.add(batch[i]?.file ?? '');
        refusal = error;
      }
    }
    if (refusal) throw refusal;
    // From here on it is an ordinary backup, which has to finish.
    sending = null;
    await sendBackup();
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
    const { made, files } = await deliver('rollback', nameOf(copy), async () => {
      const { there } = await sender.sort(config.files ? filesIn(copy.document.records).values() : []);
      return { ...(await backups.prepareRollback(copy, there)), madeAt: copy.madeAt, held: 0, uses: Object.values(there).map(({ id }) => id) };
    });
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
    if (config.files) {
      await sender.check(files);
      const { pending } = await sender.sort(filesHere().values());
      if (record.holds !== undefined && pending.length > 0) await keep({ waiting: pending.length });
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
    if (!signIn.isOn() || isBusy || !(isBackupDue() || isRollbackDue() || isCheckDue || waiting() > 0) || now() < tryAfter) return;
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
    if (waiting() > 0 && !isBusy && now() >= tryAfter) await sendRest();
  }

  async function sendRest(): Promise<void> {
    const stop = new AbortController();
    let isCut = false;
    // Set once it is under way, because a job cuts in on whatever this names.
    const work = job(() => sendFiles(stop));
    sending = stop;
    await work.catch((error: unknown) => { isCut = error instanceof CutIn; });
    if (sending === stop) sending = null;
    // The change that cut in goes now. A tap has its own turn first.
    if (isCut && isBackupDue()) void drive.look();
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
    counts: readCounts(file.note && (await backups.openNote(file.note))), isSameAsHere: file.id === record.newest && isUpToDate(), files: file.uses, waiting: file.waiting,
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

  const drive: Drive = {
    state,
    isBusy: () => isBusy && !sending,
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

/** Small ones go several at a time, because most of the time each takes is spent waiting for Google. */
function nextBatch(pending: readonly FileRef[]): FileRef[] {
  const [first] = pending;
  if (!first) return [];
  const small = pending.filter(({ size }) => size <= SMALL);
  return first.size <= SMALL ? small.slice(0, AT_ONCE) : [first];
}

/** Sending attached files made way for something else. */
class CutIn extends Error {}

const readCounts = (note: unknown): Record<string, number> | null =>
  (typeof note === 'object' && note !== null && Object.values(note).every((count) => typeof count === 'number') ? note as Record<string, number> : null);
const textOf = (error: unknown): string => (error instanceof Error ? error.message : 'Something went wrong with Google Drive.');
function wordsFor(error: unknown): string {
  if (error instanceof DriveError) return DRIVE_WORDS[error.reason];
  return error instanceof JobError || (error instanceof Error && error.name.endsWith('DataError')) ? error.message : 'Something went wrong with Google Drive. The app will try again by itself.';
}
