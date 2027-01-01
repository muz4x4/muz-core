import type { BackupRecord, SavedData, SyncPlace } from '../domain';
import type { Database } from './database';
import { createSaveLimit, StuckSaveError } from './saveLimit';

export interface DataState {
  data: SavedData;
  backup: BackupRecord;
  sync?: SyncPlace;
}

export interface Repository {
  save(state: DataState): Promise<void>;
  /** False once another window has saved something that this one hasn't read. */
  isCurrent(): Promise<boolean>;
}

/** A save that would lose something. The message says why, in words for the user. */
export class SaveRefusedError extends Error {
  override name = 'SaveRefusedError';
}

/** `opened` is the revision this window has read. `isDamaged` keeps the unreadable data aside when a good copy takes its place. */
export function createRepository(database: Database, appVersion: string, opened: number, isDamaged = false): Repository {
  let revision = opened;
  let keepAside = isDamaged;
  /** Kept until the app is reopened. If that save goes in late after all, the data here is older than what is saved, and must not replace it. */
  let stuck: StuckSaveError | null = null;
  const limit = createSaveLimit();
  /** Apart, so that a slow look doesn't refuse a save. */
  const limitLooks = createSaveLimit();

  async function write({ data, backup, sync }: DataState): Promise<void> {
    const transaction = database.transaction('data', 'readwrite');
    const saved = await transaction.store.get('current');
    if (!keepAside && (saved?.revision ?? 0) !== revision) {
      await transaction.done;
      throw new SaveRefusedError('Your data was changed in another window. Close and reopen the app, then try again.');
    }
    const last = typeof saved?.revision === 'number' ? saved.revision : 0;
    if (saved && keepAside) await transaction.store.put(saved, `unreadable-${last}`);
    await transaction.store.put({ formats: data.formats, records: data.records, backup, ...(sync ? { sync } : {}), revision: last + 1, savedBy: appVersion }, 'current');
    await transaction.done;
    revision = last + 1;
    keepAside = false;
  }

  return {
    async isCurrent() {
      if (stuck) throw stuck;
      return ((await limitLooks(() => database.get('data', 'current')))?.revision ?? 0) === revision;
    },
    async save(state) {
      if (stuck) throw stuck;
      try {
        await limit(() => write(state));
      } catch (error) {
        if (error instanceof StuckSaveError) stuck = error;
        throw error;
      }
    },
  };
}

/** Keeps nothing. Used by the demo, which is gone once the app closes. */
export const forgetful: Repository = { save: async () => undefined, isCurrent: async () => true };
