import { NEVER_CHANGED, recordBackup, recordChange, snoozeReminder, UnreadableDataError, type Records, type SavedData, type Timestamp } from '../domain';
import { SaveRefusedError, type DataState, type Repository } from '../storage';
import { createStore, type Store } from './store';

const MOST_STEPS = 50;
const NOT_SAVED = 'This device wouldn’t save it. It may be low on space. Close and reopen the app, then try again.';
const VIEW_ONLY = 'You can look, but not change anything, until a fixed version arrives.';

interface Step {
  records: Records;
  /** Edits with the same name in a row, such as the letters typed in one box, are undone together. */
  name: string | null;
}
/** What can be undone and redone, nearest last. Kept only while the app is open. */
export interface Steps {
  past: readonly Step[];
  undone: readonly Step[];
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
  edit(change: (records: Records) => Records, name?: string): Promise<string | null>;
  undo(): Promise<string | null>;
  redo(): Promise<string | null>;
  /** Replaces everything. It can't be undone. `backedUpAt` is set if a backup holds exactly this. */
  replaceAll(data: SavedData, backedUpAt: Timestamp | null): Promise<string | null>;
  confirmBackup(madeAt: Timestamp, held: number): Promise<string | null>;
  snoozeBackupReminder(): Promise<string | null>;
  /** True while a save is under way. */
  isSaving(): boolean;
}

interface Options {
  isViewOnly?: boolean;
  now?(): Timestamp;
  /** Throws if the app couldn't open this data again. One bad record would lock the user out of all the rest. */
  check(data: SavedData): void;
}

export function createDataStore(repository: Repository, initial: DataState, { isViewOnly = false, now = Date.now, check }: Options): DataStore {
  const store = createStore(initial);
  const steps = createStore(NO_STEPS);
  const saveProblem = createStore<string | null>(null);
  let lastSave: Promise<unknown> = Promise.resolve();
  let saving = 0;

  /** One at a time, so each change builds on the one before it. */
  function update(change: (state: DataState) => DataState, nextSteps: (before: Records) => Steps = steps.get): Promise<string | null> {
    saving += 1;
    const save = lastSave.then(async () => {
      try {
        const before = store.get();
        const next = change(before);
        if (next === before) return null;
        if (next.data !== before.data) check(next.data);
        await repository.save(next);
        steps.set(nextSteps(before.data.records));
        store.set(next);
        return null;
      } catch (error) {
        const problem = error instanceof SaveRefusedError ? error.message : error instanceof UnreadableDataError ? `${error.message} Your data is as it was before.` : NOT_SAVED;
        saveProblem.set(problem);
        return problem;
      } finally {
        saving -= 1;
      }
    });
    lastSave = save;
    return save;
  }

  function edit(change: (records: Records) => Records, nextSteps: (before: Records) => Steps): Promise<string | null> {
    if (isViewOnly) return Promise.resolve(VIEW_ONLY);
    return update((state) => {
      const records = change(state.data.records);
      return records === state.data.records ? state : { data: { ...state.data, records }, backup: recordChange(state.backup, now()) };
    }, nextSteps);
  }

  return {
    get: store.get,
    subscribe: store.subscribe,
    isViewOnly,
    saveProblem,
    dismissSaveProblem: () => saveProblem.set(null),
    steps,
    edit: (change, name) => edit(change, (before) => {
      const { past, undone } = steps.get();
      if (name !== undefined && past.at(-1)?.name === name && undone.length === 0) return { past, undone };
      return { past: [...past, { records: before, name: name ?? null }].slice(-MOST_STEPS), undone: [] };
    }),
    undo: () => edit((records) => steps.get().past.at(-1)?.records ?? records, (before) => {
      const { past, undone } = steps.get();
      return { past: past.slice(0, -1), undone: [...undone, { records: before, name: null }] };
    }),
    redo: () => edit((records) => steps.get().undone.at(-1)?.records ?? records, (before) => {
      const { past, undone } = steps.get();
      return { past: [...past, { records: before, name: null }], undone: undone.slice(0, -1) };
    }),
    replaceAll: (data, backedUpAt) => (isViewOnly ? Promise.resolve(VIEW_ONLY) : update(
      ({ backup }) => ({ data, backup: backedUpAt === null ? recordChange(backup, now()) : { ...NEVER_CHANGED, lastBackupAt: backedUpAt, lastChangeAt: backedUpAt } }),
      () => NO_STEPS,
    )),
    confirmBackup: (madeAt, held) => update((state) => ({ ...state, backup: recordBackup(state.backup, madeAt, held, now()) })),
    snoozeBackupReminder: () => update((state) => ({ ...state, backup: snoozeReminder(state.backup, now()) })),
    isSaving: () => saving > 0,
  };
}
