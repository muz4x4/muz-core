import { changeFormat, checkConfig, checkRecords, ConfigError, countRecords, emptyData, isRecord, NEVER_CHANGED, noteChanges, openSyncPlace, possibleFilesIn, readSavedData, type CoreConfig, type RecordKinds, type Records, type SavedData, type SyncPlace, type Timestamp, withState } from '../domain';
import {
  createRepository, createSettings, forgetful, openDatabase, openFileStore, openRollback, openSaved, type ChangeFailure, type Database, type LastUpdate, type Opened, type Rollback, type RollbackCopy, type FileStore, type SettingsStore,
} from '../storage';
import { createAttachedFiles, type AttachedFiles } from './attachedFiles';
import { createBackups, type Backups } from './backups';
import { createClock, type Clock } from './clock';
import { createDataStore, type DataStore } from './dataStore';
import { createDrafts, type DraftStore } from './drafts';
import type { Drive, DriveLooking, DrivePlugin } from './driveTypes';
import { lastTouch, UNDO_HOLDS_FOR, watchUser, whatHolds, type Hold } from './holding';
import { QUIET_FOR } from './quietMoment';
import { createStore, type Store } from './store';
import type { Updates } from './updates';

/** Everything an app gives the core. */
export interface CoreParts {
  config: CoreConfig;
  kinds: RecordKinds;
  version: string;
  /** Started first, so a fixed version can still arrive when the data can't be opened. */
  updates: Updates;
  /** Made-up records that fill every screen. */
  demo(): Records;
  /** Whether the open screen holds work that a reload would lose. */
  isUnsavedScreen(): boolean;
  /** Needed when `drive` is on. */
  drivePlugin?: DrivePlugin | undefined;
  /** Called if the saved data has to change format, which can take a while. */
  onChanging?(): void;
}

export interface Workspace {
  /** `looking` is at what another person shows, which can't be changed. */
  mode: 'real' | 'demo' | 'looking';
  /** Which person's, while looking. */
  whose?: string | null;
  data: DataStore;
  draft: DraftStore;
}
export type Setup = 'new' | 'started' | 'done';

export interface Core {
  config: CoreConfig;
  kinds: RecordKinds;
  version: string;
  workspace: Store<Workspace>;
  real: DataStore;
  enterDemo(): void;
  leaveDemo(): void;
  /** Shows another person's data on every screen of the app. Nothing happens if there is none. */
  enterLooking(): void;
  leaveLooking(): void;
  /** Why the last update was undone, while the data is view-only. */
  failure: ChangeFailure | null;
  /** Tries a failed update again, by opening the app afresh. */
  tryAgain(): void;
  /** Why the saved data couldn't be read, until a good copy has taken its place. */
  damage: Store<string | null>;
  /** The data that couldn't be read, as it was found. */
  damagedDocument: unknown;
  endRecovery(): void;
  setup: Store<Setup>;
  setSetup(setup: 'started' | 'done'): void;
  /** Null unless this version replaced another one. */
  lastUpdate: LastUpdate | null;
  backups: Backups;
  /** The contents of attached files, for an app with `files` in its settings. */
  files: AttachedFiles;
  fileStore: FileStore;
  /** Null in an app that doesn't use Google Drive. */
  drive: Drive | null;
  /** Null in an app that doesn't sync, because nothing else depends on the clock being right. */
  clock: Clock | null;
  /** The data as it was before the last format change. */
  rollbackCopy(): Promise<RollbackCopy | null>;
  restoreRollback(copy: RollbackCopy): Promise<string | null>;
  updates: Updates;
  hold(): Hold | null;
}

/** Opens the user's data. Throws, and changes nothing, if a newer version saved it or it can't be reached. */
export async function startCore(parts: CoreParts): Promise<Core> {
  const { config, kinds, version } = parts;
  checkConfig(config);
  const plugin = config.drive ? parts.drivePlugin : undefined;
  if (config.drive && !plugin) throw new ConfigError('config.ts turns drive on, but this copy of the core has no src/core/drive. Copy the core again.');
  const answer = plugin?.takeAnswer(config.repoName);
  const session = sessionKeys(config.repoName);
  const [database, rollback] = await Promise.all([openDatabase(config.repoName), openRollback(config.repoName)]);
  const fileStore = openFileStore(config.repoName);
  const settings = createSettings(database);

  const opened = await openSaved({
    repoName: config.repoName, database, rollback, kinds, appVersion: version, isTryingAgain: session.take('try-again'), ...(parts.onChanging ? { onChanging: parts.onChanging } : {}),
  });
  const lastUpdate = await noteUpdate(settings, opened, kinds, version);
  const real = openStore(opened, database, kinds, version, config.sync);
  const damage = createStore(opened.stage === 'damaged' ? opened.problem : null);

  // Asks the browser not to clear this app's data when space runs low.
  void navigator.storage?.persist?.().catch(() => false);

  if (opened.stage === 'ready' && config.files) void filesInUse(database, rollback).then((used) => fileStore.clearUnused(used, Date.now())).catch(() => undefined);

  // While the data can't be edited, a draft would hold up the version that fixes it. It stays on the device until then.
  const canEdit = opened.stage === 'ready' || opened.stage === 'new';
  const realWorkspace: Workspace = { mode: 'real', data: real, draft: createDrafts(canEdit ? (await settings.get('draft')) ?? null : null, (draft) => (draft ? settings.set('draft', draft) : settings.remove('draft'))) };
  const workspace = createStore(realWorkspace);
  let looking: DriveLooking | null = null;
  /** Another person's data was open before the demo, so that is where leaving it goes. */
  let isLookingAside = false;
  const enterDemo = () => {
    // The demo can also start afresh from inside itself.
    if (workspace.get().mode !== 'demo') isLookingAside = workspace.get().mode === 'looking';
    looking?.setOpen(isLookingAside && 'aside');
    session.put('demo');
    const data = { ...emptyData(kinds), records: { ...emptyData(kinds).records, ...parts.demo() } };
    workspace.set({ mode: 'demo', data: createDataStore(forgetful, { data, backup: NEVER_CHANGED }, { kinds, check: (next) => checkAll(next, kinds) }), draft: createDrafts() });
  };
  // An update may have reopened the app during the demo.
  if (session.has('demo') && damage.get() === null && opened.stage !== 'view-only') enterDemo();

  const setup = createStore<Setup>((await settings.get('setup')) ?? (opened.stage === 'new' ? 'new' : 'started'));
  watchUser();
  const backups = await createBackups(config, kinds, settings, version, fileStore);
  const rollbackCopy = async () => (await rollback.get('copy', 'latest')) ?? null;
  const inTheWay = () => whatHolds(workspace.get(), parts.isUnsavedScreen()) ?? (real.isSaving() ? 'moment' : null);
  // A new version goes first, because it reopens the page as well.
  const mayLeave = (hold = inTheWay()) => !document.hidden && hold === null && parts.updates.state.get().stage !== 'ready';
  /** After a tap, undo would hold for as long as the user is about. Here only a change made just now is worth it. */
  const holdNow = (isScreenFree: boolean) => {
    const hold = inTheWay();
    const mayGo = hold === 'undo' || (hold === 'screen' && isScreenFree);
    return mayGo && Date.now() >= (real.get().backup.lastChangeAt ?? 0) + UNDO_HOLDS_FOR ? null : hold;
  };
  const drive = (await plugin?.open({
    config, kinds, settings, version, files: fileStore, real, backups, rollbackCopy, filesInUse: () => filesInUse(database, rollback),
    // Data that can't be read shows as none, and none must never be backed up in its place.
    mayBackUp: () => damage.get() === null && setup.get() !== 'new',
    mayLeaveNow: (isScreenFree) => mayLeave(holdNow(isScreenFree)),
    mayLeave: () => mayLeave() && Date.now() >= lastTouch() + QUIET_FOR,
  }, answer)) ?? null;
  looking = drive?.looking ?? null;
  const showLooking = (data: SavedData) => workspace.set({ mode: 'looking', whose: looking?.state.get().id ?? null, data: createDataStore(forgetful, { data, backup: NEVER_CHANGED }, { isViewOnly: true, kinds, check: (next) => checkAll(next, kinds) }), draft: createDrafts() });
  const enterLooking = () => {
    const data = looking?.state.get().data;
    if (!data) return;
    session.take('demo');
    looking?.setOpen(true);
    showLooking(data);
  };
  const leaveLooking = () => {
    looking?.setOpen(false);
    if (workspace.get().mode === 'looking') workspace.set(realWorkspace);
  };
  looking?.state.subscribe(() => {
    const now = workspace.get();
    const data = looking?.state.get().data;
    if (now.mode !== 'looking' || now.data.get().data === data) return;
    if (data) showLooking(data);
    else leaveLooking();
  });
  // 0.10 kept word of it only until the app closed.
  const wasLooking = session.take('looking') || looking?.wasOpen === true;
  // Somebody with no data of their own here came only to look.
  if (damage.get() === null && workspace.get().mode === 'real' && (wasLooking || setup.get() === 'new')) enterLooking();
  else if (workspace.get().mode === 'demo' && wasLooking) {
    isLookingAside = true;
    looking?.setOpen('aside');
  }
  const hold = () => inTheWay() ?? (drive?.isBusy() ? 'moment' : null);

  return {
    config,
    kinds,
    version,
    workspace,
    real,
    enterDemo,
    enterLooking,
    leaveLooking,
    leaveDemo() {
      session.take('demo');
      // They may have stopped showing it meanwhile.
      if (isLookingAside && looking?.state.get().data) return enterLooking();
      looking?.setOpen(false);
      workspace.set(realWorkspace);
    },
    failure: opened.stage === 'view-only' ? opened.failure : null,
    tryAgain() {
      session.put('try-again');
      location.reload();
    },
    damage,
    damagedDocument: opened.stage === 'damaged' ? opened.document : null,
    endRecovery: () => damage.set(null),
    setup,
    setSetup(next) {
      setup.set(next);
      // Forgetting it only means that setup is offered again.
      void settings.set('setup', next).catch(() => undefined);
    },
    lastUpdate,
    backups,
    files: createAttachedFiles(fileStore),
    fileStore,
    drive,
    clock: config.sync ? createClock(settings) : null,
    rollbackCopy,
    async restoreRollback({ document }) {
      const { formats, records } = document;
      let data: SavedData;
      try {
        data = await changeFormat({ formats, records }, kinds);
      } catch (error) {
        return error instanceof Error ? error.message : 'It could not be restored. Nothing was changed.';
      }
      return real.replaceAll(data, null);
    },
    updates: parts.updates,
    hold,
  };
}

/** Everything on the device that could name a file counts, whatever it is. Read in the same order as things are saved. */
async function filesInUse(database: Database, rollback: Rollback): Promise<Set<string>> {
  const used = new Set<string>();
  const [draft, data, copy] = await Promise.all([database.get('settings', 'draft'), database.getAll('data'), rollback.get('copy', 'latest')]);
  for (const place of [draft, ...data, copy]) for (const file of possibleFilesIn(place)) used.add(file);
  return used;
}

/** The same checks as when it is opened, so nothing can be saved that would then be refused. */
const checkAll = (data: SavedData, kinds: RecordKinds): void => checkRecords(readSavedData(data, kinds), kinds);

function openStore(opened: Opened, database: Parameters<typeof createRepository>[0], kinds: RecordKinds, version: string, isSynced: boolean): DataStore {
  const check = (data: SavedData) => checkAll(data, kinds);
  if (opened.stage === 'new' || opened.stage === 'damaged') {
    // Syncing has to be turned on again once the data is back, and the user is told so.
    const wasSynced = isSynced && opened.stage === 'damaged' && isRecord(opened.document) && Boolean(opened.document['sync']);
    return createDataStore(createRepository(database, version, 0, opened.stage === 'damaged'), { data: emptyData(kinds), backup: NEVER_CHANGED, ...(wasSynced ? { sync: 'lost' as const } : {}) }, { kinds, check });
  }
  const { formats, records, revision, backup, savedBy, sync } = opened.document;
  // While view-only the data stays marked with the version whose format it is in.
  const isViewOnly = opened.stage === 'view-only';
  /** In case something changed the records without a word to syncing, such as a new kind of data being given its place. */
  const caughtUp = (place: SyncPlace) => (place && place !== 'lost' ? withState(place, noteChanges(place.state, {}, records, kinds, Date.now())) : place);
  // While view-only it is kept as it is, for the version that fixes the data.
  const place = !isSynced ? null : isViewOnly ? sync ?? null : caughtUp(openSyncPlace(sync, version));
  return createDataStore(createRepository(database, isViewOnly ? savedBy : version, revision), { data: { formats, records }, backup, sync: place }, { isViewOnly, kinds, check });
}

/** Remembers how the last update went, for the user to check. It never stops the app from opening. */
async function noteUpdate(settings: SettingsStore, opened: Opened, kinds: RecordKinds, version: string): Promise<LastUpdate | null> {
  try {
    const from = await settings.get('lastVersion');
    if (from !== version) await settings.set('lastVersion', version);
    const changed = opened.stage === 'ready' ? opened.changed : null;
    if (from === undefined || opened.stage === 'new' || opened.stage === 'damaged') return null;
    const last = await settings.get('lastUpdate');
    // A change that was cut off and then tried again finishes later than the version arrived.
    if (from === version && !changed) return last?.to === version ? last : null;
    const next: LastUpdate = {
      from: from === version ? last?.from ?? from : from,
      to: version,
      at: Date.now() satisfies Timestamp,
      countBefore: countRecords(changed?.before ?? opened.document, kinds),
      countNow: countRecords(opened.document, kinds),
      copiedAt: changed?.copiedAt ?? null,
    };
    await settings.set('lastUpdate', next);
    return next;
  } catch {
    return null;
  }
}

/** Notes that last through a reload, and are gone once the app closes. */
function sessionKeys(repoName: string) {
  const name = (key: string) => `${repoName}:${key}`;
  const has = (key: string) => sessionStorage.getItem(name(key)) !== null;
  return {
    has,
    put: (key: string) => sessionStorage.setItem(name(key), 'yes'),
    take(key: string): boolean {
      const was = has(key);
      sessionStorage.removeItem(name(key));
      return was;
    },
  };
}
