import {
  NEVER_CHANGED, noteChanges, recordBackup, recordChange, recordsIn, settle, settleAll, snoozeReminder, UnreadableDataError, withState,
  type Question, type RecordKinds, type Records, type SavedData, type SavedRecord, type SyncPlace, type SyncSaved, type Timestamp,
} from '../domain';
import { SaveRefusedError, StuckSaveError, type DataState, type Repository } from '../storage';
import { createStore, type Store } from './store';

const MOST_STEPS = 50;
const NOT_SAVED = 'This device wouldn’t save it. It may be low on space. Close and reopen the app, then try again.';
const VIEW_ONLY = 'You can look, but not change anything, until a fixed version arrives.';

/** What can be undone and redone, nearest last. Kept only while the app is open. */
export interface Steps {
  past: readonly Records[];
  undone: readonly Records[];
}
const NO_STEPS: Steps = { past: [], undone: [] };

/**
 * The user's data. Every change is saved to the device first, and shown only once that has worked.
 * Each change resolves to the reason it wasn't made, or null.
 */
export interface DataStore extends Store<DataState> {
  isViewOnly: boolean;
  /** Why the last save failed, until dismissed. The app shows it over any screen, so no screen can forget to. */
  saveProblem: Store<string | null>;
  dismissSaveProblem(): void;
  steps: Store<Steps>;
  edit(change: (records: Records) => Records): Promise<string | null>;
  undo(): Promise<string | null>;
  redo(): Promise<string | null>;
  /** Replaces everything. It can't be undone. `backedUpAt` is set if a backup holds exactly this. */
  replaceAll(data: SavedData, backedUpAt: Timestamp | null): Promise<string | null>;
  /** Answers a question about values that two devices changed. If it has changed meanwhile, nothing happens and it says so. */
  settle(question: Question, values: SavedRecord): Promise<string | null>;
  /**
   * Saves what syncing made of the data, and the records with it. Undo ends there, or it would take back another
   * device's work. The reason it wasn't saved is given back but not shown.
   */
  sync(change: (state: DataState) => SyncPlace, isReplacingAll?: boolean): Promise<string | null>;
  /** How many times everything has been replaced since the app opened. */
  replacements: Store<number>;
  confirmBackup(madeAt: Timestamp, held: number): Promise<string | null>;
  snoozeBackupReminder(): Promise<string | null>;
  /** False once another window has saved something that this one hasn't read. */
  isCurrent(): Promise<boolean>;
  /** True while a save is under way. */
  isSaving(): boolean;
}

interface Options {
  isViewOnly?: boolean;
  /** Only for an app that syncs. */
  kinds?: RecordKinds;
  now?(): Timestamp;
  /** Throws if the app couldn't open this data again. One bad record would lock the user out of all the rest. */
  check(data: SavedData): void;
}

export function createDataStore(repository: Repository, initial: DataState, { isViewOnly = false, kinds = {}, now = Date.now, check }: Options): DataStore {
  const store = createStore(initial);
  const steps = createStore(NO_STEPS);
  const replacements = createStore(0);
  const saveProblem = createStore<string | null>(null);
  let lastSave: Promise<unknown> = Promise.resolve();
  let saving = 0;

  /** One at a time, so each change builds on the one before it. */
  function update(change: (state: DataState) => DataState, nextSteps: (before: Records, next: Records) => Steps = steps.get, isQuiet = false): Promise<string | null> {
    saving += 1;
    const save = lastSave.then(async () => {
      const before = store.get();
      let next = before;
      try {
        next = change(before);
        if (next === before) return null;
        if (next.data !== before.data) check(next.data);
        await repository.save(next);
        steps.set(nextSteps(before.data.records, next.data.records));
        store.set(next);
        return null;
      } catch (error) {
        const problem = error instanceof SaveRefusedError || error instanceof StuckSaveError ? error.message : error instanceof UnreadableDataError ? `${error.message} Your data is as it was before.` : NOT_SAVED;
        if (!isQuiet || error instanceof StuckSaveError) saveProblem.set(problem);
        // It may still go in, and no backup would have it. So the light says that there is something to back up.
        if (error instanceof StuckSaveError && next.data !== before.data) store.set({ ...before, backup: recordChange(before.backup, now()) });
        return problem;
      } finally {
        saving -= 1;
      }
    });
    lastSave = save;
    return save;
  }

  /** Whatever changed the records, the other devices have to hear of it. */
  const withSync = (before: DataState, next: DataState): DataState => (before.sync && before.sync !== 'lost'
    ? { ...next, sync: withState(before.sync, noteChanges(before.sync.state, before.data.records, next.data.records, kinds, now())) } : next);
  function withRecords(state: DataState, sync: SyncSaved): DataState {
    const records = recordsIn(sync.state, state.data.records);
    if (records === state.data.records) return { ...state, sync };
    return { data: { ...state.data, records }, backup: recordChange(state.backup, now()), sync };
  }

  function edit(change: (records: Records) => Records, nextSteps: (before: Records) => Steps): Promise<string | null> {
    if (isViewOnly) return Promise.resolve(VIEW_ONLY);
    return update((state) => {
      const records = change(state.data.records);
      return records === state.data.records ? state : withSync(state, { ...state, data: { ...state.data, records }, backup: recordChange(state.backup, now()) });
    }, nextSteps);
  }

  return {
    get: store.get,
    subscribe: store.subscribe,
    isViewOnly,
    saveProblem,
    dismissSaveProblem: () => saveProblem.set(null),
    steps,
    edit: (change) => edit(change, (before) => ({ past: [...steps.get().past, before].slice(-MOST_STEPS), undone: [] })),
    undo: () => edit((records) => steps.get().past.at(-1) ?? records, (before) => {
      const { past, undone } = steps.get();
      return { past: past.slice(0, -1), undone: [...undone, before] };
    }),
    redo: () => edit((records) => steps.get().undone.at(-1) ?? records, (before) => {
      const { past, undone } = steps.get();
      return { past: [...past, before], undone: undone.slice(0, -1) };
    }),
    replacements,
    replaceAll: (data, backedUpAt) => (isViewOnly ? Promise.resolve(VIEW_ONLY) : update(
      (state) => {
        const { backup } = state;
        const next = withSync(state, { ...state, data, backup: backedUpAt === null ? recordChange(backup, now()) : { ...NEVER_CHANGED, lastBackupAt: backedUpAt, lastChangeAt: backedUpAt, changes: (backup.changes ?? 0) + 1 } });
        // What was restored is the answer to every question.
        return next.sync && next.sync !== 'lost' ? { ...next, sync: withState(next.sync, settleAll(next.sync.state, kinds, now())) } : next;
      },
      () => NO_STEPS,
    ).then((problem) => {
      if (problem === null) replacements.set(replacements.get() + 1);
      return problem;
    })),
    async settle(question, values) {
      if (isViewOnly) return VIEW_ONLY;
      let isOld = false;
      const problem = await update((state) => {
        if (!state.sync || state.sync === 'lost') return state;
        const next = settle(state.sync.state, question, values, kinds, now());
        isOld = next === state.sync.state;
        return isOld ? state : withRecords(state, withState(state.sync, next));
      }, () => NO_STEPS);
      return problem ?? (isOld ? 'This has just changed on another device. Look at it again.' : null);
    },
    sync: (change, isReplacingAll = false) => (isViewOnly ? Promise.resolve(VIEW_ONLY) : update((state) => {
      const sync = change(state);
      return sync === (state.sync ?? null) ? state : sync && sync !== 'lost' ? withRecords(state, sync) : { ...state, sync };
    }, (before, next) => (before === next ? steps.get() : NO_STEPS), true).then((problem) => {
      if (problem === null && isReplacingAll) replacements.set(replacements.get() + 1);
      return problem;
    })),
    confirmBackup: (madeAt, held) => update((state) => ({ ...state, backup: recordBackup(state.backup, madeAt, held, now()) })),
    snoozeBackupReminder: () => update((state) => ({ ...state, backup: snoozeReminder(state.backup, now()) })),
    isCurrent: repository.isCurrent,
    isSaving: () => saving > 0,
  };
}
