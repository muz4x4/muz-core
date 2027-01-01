import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { BackupRecord, SavedData, SyncPlace, Timestamp } from '../domain';

/** Everything the user has saved, in one record, so a save can never be half done. */
export interface SavedDocument extends SavedData {
  /** Goes up by one on every save, so two open copies of the app can't overwrite each other. */
  revision: number;
  backup: BackupRecord;
  /** Missing until this device syncs. Never in a backup. */
  sync?: SyncPlace;
  /** The version of the app that saved it. */
  savedBy: string;
}

interface AppDatabase extends DBSchema {
  /** `unreadable-1` and so on, by revision, hold data the app couldn't read, once a good copy has taken its place. */
  data: { key: 'current' | `unreadable-${number}`; value: SavedDocument };
  /** What belongs to this device only, such as the key that locks its backups. Never in a backup. */
  settings: { key: string; value: unknown };
}
export type Database = IDBPDatabase<AppDatabase>;

/** The whole of the data as it was before its format changed. */
export interface RollbackCopy {
  document: SavedDocument;
  madeAt: Timestamp;
  toFormats: Record<string, number>;
}
/** Saved before a change starts and cleared once it has passed its checks. Finding one means the change was cut off. */
export interface ChangeMarker {
  startedAt: Timestamp;
  appVersion: string;
}
/** Why the last change was undone, and which version of the app tried it. */
export interface ChangeFailure {
  at: Timestamp;
  appVersion: string;
  reason: string;
}
interface RollbackDatabase extends DBSchema {
  copy: { key: 'latest'; value: RollbackCopy };
  state: { key: 'marker' | 'failure'; value: ChangeMarker | ChangeFailure };
}
export type Rollback = IDBPDatabase<RollbackDatabase>;

/**
 * All of Muz's apps share one web address, and so one browser storage area. The app's own name keeps its data
 * apart, and nothing may clear storage broadly.
 */
export async function openDatabase(repoName: string): Promise<Database> {
  return openDB<AppDatabase>(repoName, 1, {
    upgrade(database) {
      database.createObjectStore('data');
      database.createObjectStore('settings');
    },
    // Another copy of the app needs a newer database, so let go of this one.
    blocking: (_current, _blocked, event) => (event.target as IDBDatabase).close(),
  });
}

/** In a database of its own, so nothing done to the main one can touch it. */
export async function openRollback(repoName: string): Promise<Rollback> {
  return openDB<RollbackDatabase>(`${repoName}-rollback`, 1, {
    upgrade(database) {
      database.createObjectStore('copy');
      database.createObjectStore('state');
    },
    blocking: (_current, _blocked, event) => (event.target as IDBDatabase).close(),
  });
}
