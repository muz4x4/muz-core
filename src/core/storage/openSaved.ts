import {
  changeCopyFormat, changeFormat, checkRecords, FormatChangeError, needsChange, newestFormats, NewerVersionError, readSavedData, readSyncState, UnreadableDataError, type RecordKinds, type SavedData, type SyncPlace, type Timestamp,
} from '../domain';
import type { ChangeFailure, ChangeMarker, Database, Rollback, SavedDocument } from './database';

export type Opened =
  | { stage: 'new' }
  | { stage: 'ready'; document: SavedDocument; /** Set when the format has just been changed. */ changed: { before: SavedDocument; copiedAt: Timestamp } | null }
  /** The change failed. The data is as it was, in its old format. */
  | { stage: 'view-only'; document: SavedDocument; failure: ChangeFailure }
  | { stage: 'damaged'; problem: string; /** As it was found, whatever it is. */ document: unknown };

interface Parts {
  repoName: string;
  database: Database;
  rollback: Rollback;
  kinds: RecordKinds;
  appVersion: string;
  /** The user tapped Try again. Otherwise a version that has failed doesn't try twice. */
  isTryingAgain?: boolean;
  onChanging?(): void;
  now?(): Timestamp;
}

const CUT_OFF = 'The app was closed before the update had finished. To finish it now, tap Try again.';
const NO_ROOM = 'There isn’t enough free space on this device for a safety copy of your data.';
const MOST_TRIES = 3;

/** Another window saved while the change was running. What it saved is newer, so the change starts over from that. */
class ChangedMeanwhile extends Error {}

/** Opens the saved data and, if a new version needs it, changes its format. One window at a time. */
export function openSaved(parts: Parts): Promise<Opened> {
  const run = () => open(parts);
  return 'locks' in navigator ? navigator.locks.request(`${parts.repoName}-format`, run) : run();
}

async function open(parts: Parts): Promise<Opened> {
  const { database, rollback, kinds, appVersion, now = Date.now } = parts;
  // Only one window gets here at a time, so a marker means that the change was cut off, not that it is still going.
  const marker = (await rollback.get('state', 'marker')) as ChangeMarker | undefined;
  const cutOff: ChangeFailure | undefined = marker && { at: now(), appVersion: marker.appVersion, reason: CUT_OFF };
  if (cutOff) {
    await putBack(parts);
    // On a full device this can fail. The data is safe by now, so the app still opens, and tidies up another time.
    await undone(rollback, cutOff).catch(() => undefined);
  }

  const document = await database.get('data', 'current');
  if (!document) return { stage: 'new' };
  let saved: SavedData;
  try {
    saved = readSavedData(document, kinds);
    if (!needsChange(saved, kinds)) {
      checkRecords(saved, kinds);
      await rollback.delete('state', 'failure');
      return { stage: 'ready', document: withNewKinds(document, kinds), changed: null };
    }
  } catch (error) {
    // Data from a newer version isn't damaged, so it stops the app instead.
    if (error instanceof NewerVersionError || !(error instanceof UnreadableDataError)) throw error;
    return { stage: 'damaged', problem: error.message, document };
  }

  const failure = cutOff ?? ((await rollback.get('state', 'failure')) as ChangeFailure | undefined);
  if (failure?.appVersion === appVersion && !parts.isTryingAgain) return { stage: 'view-only', document, failure };
  parts.onChanging?.();
  return change(parts, document);
}

async function change(parts: Parts, first: SavedDocument): Promise<Opened> {
  const { database, rollback, kinds, appVersion, now = Date.now } = parts;
  let before = first;
  for (let attempt = 1; ; attempt += 1) {
    let hasBegun = false;
    try {
      const copiedAt = now();
      await keepCopy(rollback, before, copiedAt, kinds);
      await rollback.put('state', { startedAt: copiedAt, appVersion }, 'marker');
      hasBegun = true;
      const next: SavedDocument = { ...before, ...(await changeFormat(before, kinds)), ...(before.sync ? { sync: await changeSync(before, kinds) } : {}), revision: before.revision + 1, savedBy: appVersion };
      await replace(database, before.revision, next);
      await checkSaved(database, next, kinds);
      await finish(rollback);
      return { stage: 'ready', document: next, changed: { before, copiedAt } };
    } catch (error) {
      // Before that, nothing has changed and the copy may still be the one from an earlier change, which must not come back.
      const document = hasBegun ? await putBack(parts) : before;
      if (error instanceof ChangedMeanwhile && attempt < MOST_TRIES) {
        before = document;
        continue;
      }
      const failure = { at: now(), appVersion, reason: reasonFor(error) };
      // On a full device even this can fail. The app then tries once more when it is next opened, which is safe.
      await undone(rollback, failure).catch(() => undefined);
      return { stage: 'view-only', document, failure };
    }
  }
}

/** A fault in what syncing keeps never stops an update. The device then joins the others again, and asks first. */
async function changeSync({ sync, formats }: SavedDocument, kinds: RecordKinds): Promise<SyncPlace> {
  const state = sync && sync !== 'lost' ? readSyncState(sync.state) : null;
  if (!state) return 'lost';
  return changeCopyFormat(state, formats, kinds).then((changed) => ({ ...(sync as Exclude<SyncPlace, 'lost' | null>), state: changed }), () => 'lost' as const);
}

/** Saves the copy, then reads it back, because a copy that can't be read is no use. */
async function keepCopy(rollback: Rollback, document: SavedDocument, madeAt: Timestamp, kinds: RecordKinds): Promise<void> {
  await rollback.put('copy', { document, madeAt, toFormats: newestFormats(kinds) }, 'latest');
  const kept = await rollback.get('copy', 'latest');
  if (!isSame(kept?.document, document)) throw new FormatChangeError('The safety copy of your data couldn’t be checked, so the update didn’t start.');
}

async function replace(database: Database, revision: number, next: SavedDocument): Promise<void> {
  const transaction = database.transaction('data', 'readwrite');
  if ((await transaction.store.get('current'))?.revision !== revision) {
    await transaction.done;
    throw new ChangedMeanwhile('Another window saved something while the update was running.');
  }
  await transaction.store.put(next, 'current');
  await transaction.done;
}

async function checkSaved(database: Database, next: SavedDocument, kinds: RecordKinds): Promise<void> {
  const saved = await database.get('data', 'current');
  if (!isSame(saved, next)) throw new FormatChangeError('Your data didn’t save properly in its new form.');
  checkRecords(next, kinds);
}

/**
 * Puts the copy back, unless the data is still in its old format. The change only ever saves the new format, so then
 * nothing was changed, and anything different was saved since by another window. That window may also have given a new
 * kind of data its place, so only the kinds in the copy count.
 */
async function putBack({ database, rollback }: Parts): Promise<SavedDocument> {
  const copy = await rollback.get('copy', 'latest');
  const transaction = database.transaction('data', 'readwrite');
  const current = await transaction.store.get('current');
  let document = current;
  if (copy && Object.entries(copy.document.formats).some(([name, format]) => current?.formats?.[name] !== format)) {
    // A higher number than either, so a window still holding the changed data can't save over this.
    document = { ...copy.document, revision: Math.max(current?.revision ?? 0, copy.document.revision) + 1 };
    await transaction.store.put(document, 'current');
  }
  await transaction.done;
  if (!document) throw new UnreadableDataError('Your data couldn’t be read back after an update failed.');
  return document;
}

/** The reason is saved in the same step that clears the marker, so neither can be there without the other. */
async function undone(rollback: Rollback, failure: ChangeFailure): Promise<void> {
  const transaction = rollback.transaction('state', 'readwrite');
  await transaction.store.put(failure, 'failure');
  await transaction.store.delete('marker');
  await transaction.done;
}

async function finish(rollback: Rollback): Promise<void> {
  const transaction = rollback.transaction('state', 'readwrite');
  await transaction.store.delete('marker');
  await transaction.store.delete('failure');
  await transaction.done;
}

/** A new kind of data isn't a change to what is saved, so it only needs a place to go. */
function withNewKinds(document: SavedDocument, kinds: RecordKinds): SavedDocument {
  const added = Object.entries(kinds).filter(([name]) => !Object.hasOwn(document.formats, name));
  if (added.length === 0) return document;
  return {
    ...document,
    formats: { ...document.formats, ...newestFormats(Object.fromEntries(added)) },
    records: { ...document.records, ...Object.fromEntries(added.map(([name, kind]) => [name, kind.first?.() ?? {}])) },
  };
}

function reasonFor(error: unknown): string {
  if (error instanceof FormatChangeError || error instanceof UnreadableDataError || error instanceof ChangedMeanwhile) return error.message;
  if (error instanceof Error && error.name === 'QuotaExceededError') return NO_ROOM;
  return 'This device wouldn’t save your data in its new form.';
}

/** Saved data is plain, and IndexedDB keeps the order of its fields. */
const isSame = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other);
