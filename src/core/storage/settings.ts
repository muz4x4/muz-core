import type { Timestamp } from '../domain';
import type { Database } from './database';

export interface BackupLock {
  key: CryptoKey;
  salt: Uint8Array<ArrayBuffer>;
  iterations: number;
  madeAt: Timestamp;
}
/** A backup file handed over but not yet confirmed. */
export interface UnfinishedBackup {
  fileName: string;
  madeAt: Timestamp;
  /** How many changes it holds that no earlier backup does. */
  held: number;
}
/** What happened when this version first opened. */
export interface LastUpdate {
  from: string;
  to: string;
  at: Timestamp;
  countBefore: number;
  countNow: number;
  copiedAt: Timestamp | null;
}

interface Settings {
  backupLock: BackupLock;
  unfinishedBackup: UnfinishedBackup;
  /** Missing until the user has chosen how to start. */
  setup: 'started' | 'done';
  lastVersion: string;
  lastUpdate: LastUpdate;
}

export interface SettingsStore {
  get<K extends keyof Settings>(key: K): Promise<Settings[K] | undefined>;
  set<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void>;
  remove(key: keyof Settings): Promise<void>;
}

export function createSettings(database: Database): SettingsStore {
  return {
    get: async (key) => (await database.get('settings', key)) as never,
    set: async (key, value) => void (await database.put('settings', value, key)),
    remove: (key) => database.delete('settings', key),
  };
}
