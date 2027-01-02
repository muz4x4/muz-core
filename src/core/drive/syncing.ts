import {
  beginSaved, beginSync, canJoinChanges, changesSince, countsIn, emptyData, fingerprint, followChanges, hasSeenTheSame, isBehindItself, isDifferent, isRecord, markChanges, markConfirmed, markRead, markWhole,
  mergeCopy, needsWhole, newDeviceName, NewerVersionError, noteArrival, noteFor, noteTry, plainText, readCopy, recordsIn, renameDevice, repairWith, sentBefore, sharedWith, UnreadableDataError, wholeWith, withState, writeCopy,
  type FileNote, type RecordKinds, type SavedData, type SharedCopy, type SyncSaved, type SyncState, type Timestamp,
} from '../domain';
import type { Backups, DataStore, StartAnswer, StartAnswers } from '../services';
import { DriveError, sha256, versionsOf, type DriveFile, type GoogleDrive, type NewFile, type SyncPart } from './googleDrive';

/** Why this device can't take in another's changes, until something is done about it. */
export type Stop = { is: 'passphrase' | 'update'; device: string; deviceId: string | null } | { is: 'problem'; device: string | null; deviceId: string | null; words: string } | null;

const NEWER = 'Another device has a newer version of the app. Update this one to keep syncing.';
const OTHER_WINDOW = 'Your data was changed in another window. Close and reopen the app to keep syncing.';
const AGAIN = 'Your devices don’t match, and putting them right didn’t last. Syncing has stopped on this device. Your data here is safe.';
const damagedWords = (device: string) => `The copy from your other device${device ? ` (${device})` : ''} can’t be read. Open the app there, so it can send it again.`;
const oldPassphrase = (device: string) => `Your other device${device ? ` (${device})` : ''} still uses an older passphrase, so its changes can’t be read here. Open the app there and give it the new one, or forget that device if you don’t use it any more.`;

/** After this long, a whole copy without its small file is one whose sender was cut off. */
const PAIR_WITHIN = 60_000;
/** A file that can't be read is tried again this often, in case the fault was on the way. */
const DAMAGED_AGAIN = 10 * 60_000;
/** The same when this device couldn't save what it read, or was busy. */
const TRY_AGAIN = 30_000;
/** And when it couldn't make a backup first, which can be big. */
const BACK_UP_AGAIN = 10 * 60_000;
/** Others' changes are passed on only this seldom, because their own files have them. */
const PASS_ON_AFTER = 10 * 60_000;
/** While nothing changes, the small question is enough in between. */
const CHECK_ALL_EVERY = 5 * 60_000;
/** Trouble again within this time isn't something that putting right can cure. */
const REPAIR_AGAIN = 24 * 60 * 60_000;
/** Even in an app with little data, or every change would send a whole copy as well. */
const SMALLEST_WHOLE = 20_000;

interface Tools {
  google: GoogleDrive;
  real: DataStore;
  backups: Backups;
  kinds: RecordKinds;
  version: string;
  repoName: string;
  /** Such as `iPad`. */
  device: string;
  /** Which Google account is signed in. */
  account(): string;
  /** The app's folder in Drive. */
  folder(): Promise<string>;
  /** Makes a backup of what is on this device, and keeps it for a while. */
  safetyCopy(): Promise<void>;
  now(): Timestamp;
}

/** Words for the user. Whatever it was, it is tried again. */
class SyncError extends Error {
  override name = 'SyncDataError';
}
interface Pair {
  device: string;
  whole: DriveFile | null;
  changes: DriveFile | null;
}
interface Read {
  copy: SharedCopy;
  note: FileNote;
  /** What its writer had sent before. */
  before: string[];
  key: string;
}
/** With `damage`, only the whole copy could be read, and that is what was wrong with the small file. */
type Opened = { is: 'open'; read: Read; damage?: unknown } | { is: 'locked'; text: string; madeAt: Timestamp };

/** Its two files belong together, so nothing more of it is on its way. */
const isWhole = ({ whole, changes }: Pair): boolean => whole !== null && changes !== null && changes.goesWith === whole.goesWith;
const keyOf = (file: DriveFile): string => file.sum ?? `${file.id} ${file.changedAt}`;

/**
 * Keeps this device the same as the others, as in docs/syncing.md. Each device has two files in Drive, which only it
 * writes, so two of them saving at once can't overwrite each other. Everything here runs one at a time.
 */
export function createSyncing({ google, real, backups, kinds, version, repoName, device, account, folder, safetyCopy, now }: Tools) {
  let stop: Stop = null;
  let repairedAt: Timestamp | null = null;
  /** Files not worth fetching again yet, by what they add up to. */
  const passedOver = new Map<string, { key: string; until: Timestamp; stop: Stop; isUsedUp?: boolean }>();
  /** When a whole copy without its small file was first seen. */
  const alone = new Map<string, Timestamp>();
  let sentAt: Timestamp = 0;
  let canSend = true;
  /**
   * How things were after the last check, if everything was joined and sent by then. While none of it has changed, there
   * is nothing to do, and the next check can ask Google much less.
   */
  let settled: { versions: string; kept: SyncSaved; lock: string; at: Timestamp } | null = null;

  const place = () => real.get().sync ?? null;
  const saved = (): SyncSaved => {
    const kept = place();
    if (!kept || kept === 'lost') throw new SyncError('Syncing is off on this device.');
    return kept;
  };
  /** Everything syncing keeps is saved together with the records. */
  async function save(change: (kept: SyncSaved) => SyncSaved, isReplacingAll = false): Promise<void> {
    const refusal = await real.sync((state) => (state.sync && state.sync !== 'lost' ? change(state.sync) : state.sync ?? null), isReplacingAll);
    if (refusal !== null) throw new SyncError(refusal);
  }

  /** Every device's two files. If there are ever more, the ones changed last. */
  function pairsIn(files: readonly DriveFile[]): Map<string, Pair> {
    const pairs = new Map<string, Pair>();
    for (const file of [...files].sort((one, other) => one.changedAt - other.changedAt || (one.id < other.id ? -1 : 1))) {
      if (!file.deviceId || !file.part) continue;
      const pair = pairs.get(file.deviceId) ?? { device: file.device, whole: null, changes: null };
      pairs.set(file.deviceId, { ...pair, [file.part]: file });
    }
    return pairs;
  }

  /** Checks all of it before any is used. Throws in words if it can't be used. */
  async function open(file: DriveFile): Promise<Opened> {
    const text = await google.read(file);
    let opened: Awaited<ReturnType<Backups['openFile']>>;
    try {
      opened = await backups.openFile(text);
      if (opened.is === 'locked') return { is: 'locked', text, madeAt: opened.madeAt };
      const { contents } = opened;
      if (!isRecord(contents) || !isNote(contents['note'])) throw new UnreadableDataError(damagedWords(file.device));
      const { note, before } = contents;
      const copy = await readCopy(contents, kinds);
      // The list can be older than the file.
      return { is: 'open', read: { copy, note, before: Array.isArray(before) ? before.map(String) : [], key: file.sum === null ? keyOf(file) : await sha256(text) } };
    } catch (error) {
      throw error instanceof NewerVersionError ? error : new UnreadableDataError(damagedWords(file.device));
    }
  }

  /** Everything one device has, from both its files. */
  async function openPair(id: string, first: Pair): Promise<Opened> {
    let pair = first;
    for (let attempt = 1; ; attempt += 1) {
      if (!pair.whole) throw new DriveError('gone');
      const whole = await open(pair.whole);
      // One of them is still under an older passphrase.
      if (whole.is === 'locked') return whole;
      let damage: unknown = null;
      const changes = pair.changes && await open(pair.changes).catch((error: unknown) => {
        if (!isDamage(error)) throw error;
        damage = error;
        return null;
      });
      if (damage) return { is: 'open', read: { ...whole.read, key: '' }, damage };
      if (changes?.is === 'locked') return changes;
      const joined = changes && wholeWith(whole.read.copy, whole.read.note, changes.read.copy, changes.read.note);
      if (joined) return { is: 'open', read: { ...changes.read, copy: joined } };
      if (attempt === 2) return { is: 'open', read: { ...whole.read, key: changes?.read.key ?? '' } };
      // It was writing just then.
      pair = pairsIn(await google.listSync()).get(id) ?? pair;
    }
  }

  /** Whether a file under this device's own name may be one that this device sent. */
  function isKnown({ sum }: DriveFile): boolean {
    const { tried, arrived, whole, changes } = saved();
    // A whole copy can be older than the last few tries.
    return sum === null || tried.includes(sum) || whole?.sum === sum || changes?.sum === sum || arrived.some((one) => one.sum === sum);
  }

  /**
   * If one of this device's own files isn't one it sent, its data went back in time, or was given to a second device. Its
   * name then means two things. So it takes a new one, and reads those files like any other device's.
   */
  async function checkOwn(files: readonly DriveFile[]): Promise<void> {
    const { state, whole, changes } = saved();
    const mine = files.filter(({ deviceId }) => deviceId === state.me);
    for (const file of mine) {
      // Asked for by name as well, because the list can be behind.
      const really = isKnown(file) ? file : await google.look(file.id);
      if (!really) continue;
      if (isKnown(really)) {
        // Sent once, and given up on before it arrived.
        if (![whole?.id, changes?.id].includes(file.id)) await google.bin(file.id).catch(() => undefined);
        continue;
      }
      // Another window may have sent it, and then the data here is only old.
      if (!(await real.isCurrent())) throw new SyncError(OTHER_WINDOW);
      const pair = pairsIn(mine).get(state.me);
      let theirs: Opened;
      try {
        // By itself, because damage to one says nothing about who sent the other.
        theirs = await open(really);
      } catch (error) {
        if (error instanceof DriveError || error instanceof NewerVersionError) throw error;
        // It arrived damaged, so sending it again puts it right.
        continue;
      }
      if (pair?.whole) theirs = await openPair(state.me, pair).catch((error: unknown) => {
        if (isDamage(error)) return theirs;
        throw error;
      });
      if (theirs.is === 'locked') {
        await takeNewName(sharedWith(saved(), { seen: {}, devices: {}, records: {}, replaced: [] }, []));
      } else {
        const { copy, before } = theirs.read;
        await takeNewName(sharedWith(saved(), copy, before));
      }
      return;
    }
    // One that is there after all, though the answer was lost.
    for (const part of ['whole', 'changes'] as const) await checkArrived(part, mine);
  }

  async function takeNewName(shared: number): Promise<void> {
    await save((kept) => ({ ...beginSaved(renameDevice(kept.state, newDeviceName(), shared), kept.account, version, kept.read), repairedAt: kept.repairedAt, former: [...kept.former, kept.state.me] }));
  }

  async function checkArrived(part: SyncPart, mine: readonly DriveFile[]): Promise<void> {
    const own = saved()[part];
    if (!own) return;
    const listed = mine.find(({ id }) => id === own.id);
    if (listed?.sum === own.sum) {
      if (!own.isThere) await confirm(part, own.sum);
      return;
    }
    if (listed && listed.sum === null && own.isThere) return;
    // The list can be behind, so it is asked for by name.
    const really = await google.findWhole(own.id, own.sum, false);
    if (really && !own.isThere) await confirm(part, own.sum);
    if (really) return;
    const isGone = !(await google.look(own.id));
    if (isGone || own.isThere) await save((kept) => ({ ...kept, [part]: isGone ? null : { ...own, isThere: false } }));
  }

  /** Drive holds it now, so the changes in it count as sent. */
  const confirm = (part: SyncPart, sum: string) => save((kept) => {
    const own = kept[part];
    if (!own || own.sum !== sum || !kept.sent) return kept;
    const sent = markConfirmed(kept.sent);
    return { ...kept, sent, [part]: { ...own, isThere: true }, arrived: noteArrival(kept.arrived, { sum, count: sent.confirmed, isWhole: part === 'whole' }) };
  });

  /** Joins what the others have sent since. Whatever is wrong with one, the rest are still read. */
  async function takeIn(files: readonly DriveFile[], isAll = false): Promise<Stop> {
    let found: Stop = null;
    const others = [...pairsIn(files)].filter(([id]) => id !== saved().state.me);
    for (const [id, pair] of others) {
      const key = keyFor(pair);
      const known = passedOver.get(id);
      if (!isAll && known?.key === key && now() < known.until) {
        found = worse(found, known.stop);
        continue;
      }
      try {
        const locked = await takeInOne(id, pair, isAll);
        passedOver.delete(id);
        if (!locked) continue;
        // Nothing is fetched again until the file or the passphrase here has changed.
        const why: Stop = locked.madeAt >= backups.lockMadeAt() ? { is: 'passphrase', device: pair.device, deviceId: id }
          // That device is the one to be asked. Until then its changes aren't here, so this one can't say that it is synced.
          : { is: 'problem', device: pair.device, deviceId: id, words: oldPassphrase(pair.device) };
        passedOver.set(id, { key, until: Infinity, stop: why });
        found = worse(found, why);
      } catch (error) {
        const reason = error instanceof DriveError ? error.reason : null;
        if (reason === 'gone') continue;
        // Google refusing one file says nothing about the rest.
        if (error instanceof StartOver || (reason !== null && reason !== 'refused' && reason !== 'damaged')) throw error;
        if (saved().isStopped) return { is: 'problem', device: pair.device, deviceId: null, words: AGAIN };
        if (isUnreadable(error) && saved().former.includes(id) && !(await hasMore(pair))) {
          // From before this device took a new name, so nobody may ever send it again. Whatever could be read is joined.
          passedOver.set(id, { key, until: now() + DAMAGED_AGAIN, stop: null, isUsedUp: true });
          continue;
        }
        if (isOwnFault(error)) {
          const here: Stop = { is: 'problem', device: null, deviceId: null, words: wordsOf(error) };
          found = worse(found, here);
          passedOver.set(id, { key, until: now() + (error.name === 'JobError' ? BACK_UP_AGAIN : TRY_AGAIN), stop: here });
          continue;
        }
        const why: Stop = error instanceof NewerVersionError ? { is: 'update', device: pair.device, deviceId: id } : { is: 'problem', device: pair.device, deviceId: id, words: reason ? damagedWords(pair.device) : wordsOf(error) };
        found = worse(found, why);
        passedOver.set(id, { key, until: now() + DAMAGED_AGAIN, stop: why });
      }
    }
    return found;
  }

  const keyFor = ({ whole, changes }: Pair): string => plainText([changes && keyOf(changes), whole && keyOf(whole), backups.lockName()]);

  /** Whether a small file, whose whole copy can't be read, still has something that isn't here. Another device may be able to use it. */
  async function hasMore({ changes }: Pair): Promise<boolean> {
    const opened = changes && await open(changes).catch((error: unknown) => {
      if (isUnreadable(error)) return null;
      throw error;
    });
    if (!opened) return false;
    const { seen } = saved().state;
    return opened.is === 'locked' || Object.entries(opened.read.copy.seen).some(([name, count]) => count > (Object.hasOwn(seen, name) ? seen[name] ?? 0 : 0));
  }

  /** Whether something has been sent since the list was made, by another device that goes by this name. */
  async function isReplaced({ whole, changes }: Pair): Promise<boolean> {
    for (const file of [whole, changes]) {
      const really = file && await google.look(file.id);
      if (really && keyOf(really) !== keyOf(file)) return true;
    }
    return false;
  }

  async function binFiles({ whole, changes }: Pair): Promise<void> {
    for (const file of [whole, changes]) {
      if (file) await google.bin(file.id).catch((error: unknown) => {
        if (!(error instanceof DriveError) || error.reason !== 'gone') throw error;
      });
    }
  }

  /**
   * Bins the files under this device's old names, or a later passphrase would leave them there for good, unreadable. Only
   * once everything in them is in this device's own files. Only once for each name too, because another device may still go
   * by it, if its data was copied to this one. That one then sends its files again.
   */
  async function tidyFormer(files: readonly DriveFile[]): Promise<void> {
    const { former, state, told, read } = saved();
    if (former.length === 0 || plainText(told) !== plainText(state.seen)) return;
    for (const [id, pair] of pairsIn(files)) {
      if (id === state.me || !former.includes(id)) continue;
      const [mark, over] = [read[id], passedOver.get(id)];
      const isRead = mark !== undefined && (!pair.changes || mark.key === keyOf(pair.changes)) && (!pair.whole || mark.whole === pair.whole.goesWith);
      if (!isRead && !(over?.isUsedUp && over.key === keyFor(pair))) continue;
      if (await isReplaced(pair)) continue;
      await binFiles(pair).catch((error: unknown) => {
        // It would only refuse again.
        if (!(error instanceof DriveError) || error.reason !== 'refused') throw error;
      });
      await save((kept) => ({ ...kept, former: kept.former.filter((name) => name !== id) }));
    }
  }

  /** Gives back a file that this device's passphrase doesn't open. */
  async function takeInOne(id: string, pair: Pair, isAll: boolean): Promise<Extract<Opened, { is: 'locked' }> | null> {
    const { whole, changes } = pair;
    const read = saved().read[id] ?? null;
    const isPair = changes !== null && whole !== null && changes.goesWith === whole.goesWith;
    const isNews = changes !== null && read?.key !== keyOf(changes);
    let opened: Opened | null = null;
    let isDamaged = false;
    if (!isAll && changes && isNews) {
      try {
        opened = await open(changes);
      } catch (error) {
        // The whole copy beside it may still have something new.
        if (!isDamage(error) || !whole || read?.whole === whole.goesWith) throw error;
        isDamaged = true;
      }
      if (opened?.is === 'locked') return opened;
      if (opened && !canJoinChanges(read, opened.read.note.mark)) opened = null;
    }
    // Its sender may be about to write the other one, which says whether the whole copy is worth fetching.
    const isCutOff = whole !== null && !isPair && read?.whole !== whole.goesWith && (read === null || now() - firstAlone(whole) >= PAIR_WITHIN);
    if (!opened && (isAll || isDamaged || (isNews && isPair) || isCutOff)) opened = await openPair(id, pair);
    if (!opened) return null;
    if (opened.is === 'locked') return opened;
    await join(id, pair, opened.read);
    if (opened.damage) throw opened.damage;
    return null;
  }

  function firstAlone(whole: DriveFile): Timestamp {
    const name = whole.goesWith ?? whole.id;
    const first = alone.get(name) ?? now();
    alone.set(name, first);
    return first;
  }

  async function join(id: string, pair: Pair, { copy, note, key }: Read): Promise<void> {
    const { sent } = saved();
    // It knows of changes that this device never tried to send, so this device's data went back in time.
    if (isBehindItself(saved().state, copy, Math.max(sent?.sending ?? 0, ...saved().arrived.map(({ count }) => count)))) {
      await takeNewName(sent?.confirmed ?? 0);
      throw new StartOver();
    }
    let isWrong = false;
    await save((kept) => {
      const { formats } = real.get().data;
      const state = hasSeenTheSame(kept.state, copy.seen) ? kept.state : mergeCopy(kept.state, copy, kinds, now());
      isWrong = isDifferent(state, formats, copy.seen, note);
      const read = { ...markRead(kept.read[id] ?? null, note.mark), key };
      if (state === kept.state && (isWrong || plainText(read) === plainText(kept.read[id] ?? null))) return kept;
      return { ...withState(kept, state), read: isWrong ? kept.read : { ...kept.read, [id]: read } };
    });
    if (isWrong) await repair(id, pair);
  }

  /** For two devices that have taken in the same changes and still differ. */
  async function repair(id: string, pair: Pair): Promise<void> {
    const last = saved().repairedAt;
    if (last !== null && Math.abs(now() - last) < REPAIR_AGAIN) {
      await save((kept) => ({ ...kept, isStopped: true }));
      throw new SyncError(AGAIN);
    }
    // First, because without one nothing is changed and there is no need to fetch anything.
    await safetyCopy();
    const opened = await openPair(id, pair);
    if (opened.is === 'locked') return;
    if (opened.damage) throw opened.damage;
    const { copy, note, key } = opened.read;
    // What is there may be older or newer than what looked wrong, or not whole.
    if (fingerprint(copy) !== note.print) throw new UnreadableDataError(damagedWords(pair.device));
    let isDone = false;
    await save((kept) => {
      if (!isDifferent(kept.state, real.get().data.formats, copy.seen, note)) return kept;
      isDone = true;
      const next = withState(kept, repairWith(kept.state, copy, kinds, now()));
      return { ...next, sent: next.sent && { ...next.sent, isShort: true }, repairedAt: now(), read: { ...next.read, [id]: { ...markRead(kept.read[id] ?? null, note.mark), key } } };
    });
    if (isDone) repairedAt = now();
  }

  /** Sends whatever the others can't get yet. */
  async function send(): Promise<void> {
    const kept = saved();
    const { state, sent, whole, changes, lock, told } = kept;
    const isWholeThere = sent !== null && whole?.isThere === true && lock === backups.lockName();
    let made: SyncState | null = null;
    if (isWholeThere && !sent.isShort) {
      const isNews = (state.seen[state.me] ?? 0) > sent.confirmed || !changes?.isThere || changes.goesWith !== sent.whole;
      const isOwed = plainText(state.seen) !== plainText(told) && now() - sentAt >= PASS_ON_AFTER;
      if (!isNews && !isOwed) return;
      made = await sendChanges(false);
      if (!needsWhole(saved().sent)) return;
    }
    await sendWhole(made);
    await sendChanges(true);
  }

  /** Read in one moment, so the files say just what the records were. */
  const snapshot = () => ({ kept: saved(), formats: real.get().data.formats });
  const seal = (state: SyncState, body: SyncState, mark: NonNullable<SyncSaved['sent']>, formats: Record<string, number>) =>
    backups.sealFile({ ...writeCopy(body, formats, kinds), note: noteFor(state, mark, formats), before: sentBefore(saved()) });

  /** `made`: what the last small file was made from. If nothing has changed since, whoever read that needn't fetch this. */
  async function sendWhole(made: SyncState | null): Promise<void> {
    const { kept, formats } = snapshot();
    const lock = backups.lockName();
    const { state } = kept;
    const mark = markWhole(state, newDeviceName(), 0, kept.sent, made === state);
    const text = await seal(state, state, mark, formats);
    await deliver('whole', text, mark.whole, (now) => ({
      ...now, lock, told: state.seen, sent: followChanges({ ...mark, size: Math.max(text.length, SMALLEST_WHOLE) }, state, now.state),
    }));
  }

  /** Gives back the state it was made from. `isFirst` goes straight after a whole copy. */
  async function sendChanges(isFirst: boolean): Promise<SyncState> {
    const { kept, formats } = snapshot();
    const { state, sent } = kept;
    if (!sent) throw new SyncError('Something went wrong with syncing. The app will try again by itself.');
    const mark = isFirst ? { ...sent, sending: state.seen[state.me] ?? 0 } : markChanges(sent, state, 0);
    const text = await seal(state, changesSince(state, mark), mark, formats);
    await deliver('changes', text, mark.whole, (now) => ({
      ...now, told: state.seen, sent: followChanges({ ...mark, sentSince: mark.sentSince + text.length, isShort: now.sent?.isShort ?? false }, state, now.state),
    }));
    return state;
  }

  /** Another window may have signed in to another account meanwhile. */
  function checkAccount(): void {
    if (saved().account !== account()) throw new SyncError('You signed in to another Google account, so nothing was sent.');
  }

  /** What it is about to send is saved first, so a cut-off is noticed and the file is known when it is seen again. */
  async function deliver(part: SyncPart, text: string, goesWith: string, note: (kept: SyncSaved) => SyncSaved): Promise<void> {
    const sum = await sha256(text);
    const own = saved()[part];
    // One that never arrived may still be on its way, so its name isn't used for another.
    const [id = ''] = own ? [own.id] : await google.newIds(1);
    const { me } = saved().state;
    await save((kept) => ({ ...note(kept), [part]: { id, sum, isThere: false, goesWith }, tried: noteTry(kept.tried, sum) }));
    checkAccount();
    const file: NewFile = { id, name: `${repoName}-${part === 'whole' ? 'SYNC' : 'CHANGES'}-${device || 'device'}.sync`, role: 'sync', deviceId: me, device, part, goesWith };
    if (own) {
      try {
        await google.replace(file, text);
      } catch (error) {
        if (!(error instanceof DriveError) || error.reason !== 'gone') throw error;
        await save((kept) => ({ ...kept, [part]: null }));
        return deliver(part, text, goesWith, note);
      }
    } else {
      const into = await folder();
      checkAccount();
      await google.create(file, text, into);
    }
    await confirm(part, sum);
    sentAt = now();
  }

  /** If Google won't answer the small question, the big one still works. */
  const smallCheck = () => google.syncVersions().catch((error: unknown) => {
    if (error instanceof DriveError && error.reason === 'refused') return null;
    throw error;
  });

  /** Gives back whether it did anything. */
  async function run(isAll = false): Promise<boolean> {
    if (!saved().isOn || saved().account !== account()) return false;
    canSend = !saved().isStopped;
    if (!canSend) {
      stop = { is: 'problem', device: null, deviceId: null, words: AGAIN };
      return false;
    }
    if (!isAll && settled && settled.kept === saved() && settled.lock === backups.lockName() && Math.abs(now() - settled.at) < CHECK_ALL_EVERY
      && (await smallCheck()) === settled.versions) return true;
    settled = null;
    for (let attempt = 1; ; attempt += 1) {
      const files = await google.listSync();
      const atStart = saved();
      try {
        await checkOwn(files);
        stop = await takeIn(files, isAll);
        // The others can still read this one, even while it can't read all of them. Not under an old passphrase, though.
        canSend = stop?.is !== 'passphrase' && !saved().isStopped;
        if (canSend) {
          await send();
          await tidyFormer(files);
        }
        const versions = versionsOf(files);
        // Nothing sent, nothing joined, and nothing left for later.
        if (versions !== null && stop === null && canSend && saved() === atStart && passedOver.size === 0 && [...pairsIn(files).values()].every(isWhole)) {
          settled = { versions, kept: atStart, lock: backups.lockName(), at: now() };
        }
        return true;
      } catch (error) {
        if (error instanceof StartOver && attempt < 3) continue;
        if (error instanceof DriveError) throw error;
        stop = error instanceof NewerVersionError ? { is: 'update', device, deviceId: null } : { is: 'problem', device: null, deviceId: null, words: wordsOf(error) };
        canSend = false;
        return true;
      }
    }
  }

  /** Reads every other device. One that is damaged is left out, and joined once it has been sent again. */
  async function openOthers(passphrase?: string): Promise<{ open: Map<string, Read>; locked: { text: string; device: string; deviceId: string } | null; allLocked: Locked[] }> {
    const kept = place();
    const me = kept && kept !== 'lost' ? kept.state.me : null;
    const found = new Map<string, Read>();
    let newest: { text: string; device: string; deviceId: string; madeAt: Timestamp } | null = null;
    const allLocked: Locked[] = [];
    let damaged: UnreadableDataError | null = null;
    for (const [id, pair] of pairsIn(await google.listSync())) {
      if (id === me) continue;
      try {
        const opened = await openPair(id, pair);
        if (opened.is === 'open') found.set(id, opened.read);
        else {
          allLocked.push({ pair, device: pair.device, sharedAt: Math.max(pair.whole?.changedAt ?? 0, pair.changes?.changedAt ?? 0) });
          if (!newest || opened.madeAt > newest.madeAt) newest = { text: opened.text, madeAt: opened.madeAt, device: pair.device, deviceId: id };
        }
      } catch (error) {
        if (error instanceof DriveError && error.reason === 'gone') continue;
        if (!(error instanceof UnreadableDataError) || error instanceof NewerVersionError) throw error;
        damaged = error;
      }
    }
    if (damaged && found.size === 0 && !newest) throw damaged;
    if (!newest || (found.size > 0 && newest.madeAt < backups.lockMadeAt())) return { open: found, locked: null, allLocked };
    if (passphrase === undefined) return { open: found, locked: newest, allLocked };
    const { text, device: whose } = newest;
    // What the lock says is about a backup, and nobody asked for one here.
    await backups.adopt(text, passphrase).catch((error: unknown) => {
      throw error instanceof UnreadableDataError ? new UnreadableDataError(`That isn’t the passphrase your ${whose || 'other device'} uses, so it doesn’t open what it shared. Nothing has changed here.`) : error;
    });
    return openOthers();
  }

  async function begin({ choice, passphrase, isNewAccount, leaveOutLocked }: StartAnswers): Promise<StartAnswer> {
    const kept = place();
    /** A new device has none, and can take the one that the others use. */
    const canLock = () => !backups.isEncrypted || backups.hasPassphrase.get();
    if (kept && kept !== 'lost') {
      if (!canLock()) return { problem: 'Choose a backup passphrase first.' };
      if (kept.account === account()) {
        await save((now) => ({ ...now, isOn: true }));
        await run();
        return { isDone: true };
      }
      if (!isNewAccount) return { needs: 'account', was: kept.account };
    }
    if (!(await real.isCurrent())) return { problem: OTHER_WINDOW };
    if (leaveOutLocked) for (const { pair } of (await openOthers()).allLocked) await binFiles(pair);
    const { open: found, locked, allLocked } = await openOthers(passphrase);
    if (locked) return { needs: 'passphrase', device: locked.device, deviceId: locked.deviceId, locked: allLocked.map(({ device: whose, sharedAt }) => ({ device: whose, sharedAt })).sort((one, other) => other.sharedAt - one.sharedAt) };
    if (!canLock()) return { needs: 'new-passphrase' };

    const { data } = real.get();
    const me = newDeviceName();
    const empty = emptyData(kinds).records;
    const copies = [...found.values()].map(({ copy }) => copy);
    const join = (state: SyncState) => copies.reduce<SyncState>((next, copy) => mergeCopy(next, copy, kinds, now()), state);
    // What the app starts with only counts for kinds that are newer than any copy there. Otherwise one that isn't there was deleted.
    const isNewKind = ([kind]: [string, unknown]) => !copies.some(({ records }) => Object.hasOwn(records, kind));
    const theirs = join(beginSync(Object.fromEntries(Object.entries(empty).filter(isNewKind)), kinds, me, device, 0));
    const inDrive = { ...data, records: recordsIn(theirs, empty) };
    // What the app itself put there, and nobody has touched, is nothing to ask about.
    const hasOwnRecords = ({ records }: SavedData) => Object.entries(records).some(([kind, all]) =>
      !kinds[kind]?.isHidden && plainText(all) !== plainText(empty[kind]));
    const isSame = plainText(inDrive.records) === plainText(data.records);
    const isBoth = found.size > 0 && hasOwnRecords(data) && hasOwnRecords(inDrive);
    if (isBoth && !isSame && choice === undefined) return { needs: 'choice', counts: countsIn(inDrive, kinds) };
    // Its own data would count as new changes, so what Drive has is taken alone.
    const takesDrive = found.size > 0 && (isSame || (isBoth ? choice === 'drive' : !hasOwnRecords(data)));
    if (isBoth && !isSame) await safetyCopy();
    let hasChanged = false;
    const read = Object.fromEntries([...found].map(([id, { note, key }]) => [id, { ...markRead(null, note.mark), key }]));
    const refusal = await real.sync((state) => {
      hasChanged = state.data !== data;
      if (hasChanged) return state.sync ?? null;
      return beginSaved(takesDrive ? { ...theirs, replaced: [] } : join(beginSync(data.records, kinds, me, device, state.backup.lastChangeAt ?? 0, found.size > 0 ? Object.fromEntries(Object.entries(theirs.records).filter((entry) => !isNewKind(entry))) : undefined)), account(), version, read);
    }, takesDrive && !isSame);
    if (refusal !== null) return { problem: refusal };
    if (hasChanged) return { problem: 'Something changed on this device just now. Try again.' };
    passedOver.clear();
    await run();
    return { isDone: true };
  }

  function waiting(): number {
    const kept = place();
    return kept === null || kept === 'lost' ? 0 : Math.max(0, (kept.state.seen[kept.state.me] ?? 0) - (kept.sent?.confirmed ?? 0));
  }

  return {
    run: () => run(),
    stop: () => stop,
    /** False while something keeps this device from sending at all, so that it isn't tried every moment. */
    canSend: () => canSend,
    /** For a tap on Sync now. What can't have changed, such as a file under another passphrase, is still passed over. */
    lookAgain(): void {
      for (const [id, { until }] of passedOver) if (until !== Infinity) passedOver.delete(id);
    },
    repairedAt: () => repairedAt,
    /** Everything the others have sent is here, and nothing is in doubt. */
    isSettled: () => settled !== null && settled.kept === place(),
    /** Whether there are changes that the others can't get yet. */
    isWaiting: () => waiting() > 0,
    waiting,
    async start(answers: StartAnswers): Promise<StartAnswer> {
      try {
        return await begin(answers);
      } catch (error) {
        if (error instanceof NewerVersionError) return { problem: NEWER };
        if (error instanceof UnreadableDataError || error instanceof SyncError) return { problem: error.message };
        throw error;
      }
    },
    /** Details that can't be read are of no use later either. */
    async turnOff(): Promise<void> {
      const refusal = await real.sync(({ sync }) => (sync && sync !== 'lost' ? { ...sync, isOn: false } : null));
      if (refusal !== null) throw new SyncError(refusal);
    },
    /** For when another device has a newer passphrase. */
    async unlock(passphrase: string): Promise<string | null> {
      try {
        await openOthers(passphrase);
      } catch (error) {
        if (error instanceof UnreadableDataError && !(error instanceof NewerVersionError)) return error.message;
        throw error;
      }
      passedOver.clear();
      // The passphrase is right, and the sync sign tells the rest.
      await run().catch((error: unknown) => {
        if (!(error instanceof DriveError)) throw error;
      });
      return null;
    },
    async forget(deviceId: string): Promise<string | null> {
      const pair = pairsIn(await google.listSync()).get(deviceId);
      if (pair && deviceId !== saved().state.me) await binFiles(pair);
      passedOver.delete(deviceId);
      await run();
      return null;
    },
    async leave(): Promise<string | null> {
      // The others can't get anything from here afterwards. Turned off last, so that a failure leaves everything as it was.
      await run();
      const pair = pairsIn(await google.listSync()).get(saved().state.me);
      if (pair) await binFiles(pair);
      await save((kept) => ({ ...kept, isOn: false }));
      return null;
    },
    /** What the app does by itself for devices that don't match, but asked for by the user, so whatever happened before. */
    async startAgain(): Promise<string | null> {
      await safetyCopy();
      passedOver.clear();
      await save((kept) => ({ ...kept, repairedAt: null, isStopped: false, read: {}, sent: kept.sent && { ...kept.sent, isShort: true } }));
      await run(true);
      return stop?.is === 'problem' ? stop.words : stop?.is === 'update' ? NEWER : null;
    },
  };
}
export type Syncing = ReturnType<typeof createSyncing>;

/** A device whose files are locked with another passphrase. */
interface Locked {
  pair: Pair;
  device: string;
  sharedAt: Timestamp;
}

/** This device has just taken a new name, so everything is looked at again. */
class StartOver extends Error {}

/** The one to tell the user about first. */
const rank = (stop: Stop): number => (stop === null ? 0 : { problem: 1, update: 2, passphrase: 3 }[stop.is]);
const worse = (one: Stop, other: Stop): Stop => (rank(other) > rank(one) ? other : one);
const isUnreadable = (error: unknown): boolean => error instanceof UnreadableDataError && !(error instanceof NewerVersionError);
/** Something wrong with one file, whatever it is. */
const isDamage = (error: unknown): boolean => isUnreadable(error) || (error instanceof DriveError && (error.reason === 'refused' || error.reason === 'damaged'));
/** It went wrong on this device, and not with the file. */
const isOwnFault = (error: unknown): error is Error => error instanceof Error && ['SyncDataError', 'JobError'].includes(error.name);
const wordsOf = (error: unknown): string => (error instanceof UnreadableDataError || isOwnFault(error) ? error.message : 'Something went wrong with syncing. The app will try again by itself.');
const isNote = (value: unknown): value is FileNote => {
  if (!isRecord(value) || typeof value['print'] !== 'number' || !isRecord(value['formats']) || !isRecord(value['mark'])) return false;
  const { whole, number, same } = value['mark'];
  return typeof whole === 'string' && typeof number === 'number' && (same === null || (isRecord(same) && typeof same['whole'] === 'string' && typeof same['number'] === 'number'));
};
