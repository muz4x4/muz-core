import { changeFormat, isRecord, localDate, pad, readSavedData, type RecordKinds, type SavedData, type Timestamp } from '../domain';
import type { BackupLock } from '../storage';
import { BackupError, seal } from './envelope';

export interface BackupContents {
  data: SavedData;
  createdAt: Timestamp;
  appVersion: string;
  /** When the data was last changed. Missing in a backup from before 0.4.2. */
  lastChangeAt?: Timestamp | null;
}

/** The data goes in as it is, so a backup made while an update has failed is in the old format. */
export function sealBackup(app: string, { data, createdAt, appVersion, lastChangeAt }: BackupContents, lock: BackupLock | null): Promise<string> {
  return seal(app, { formats: data.formats, records: data.records, createdAt, appVersion, ...(lastChangeAt ? { lastChangeAt } : {}) }, lock);
}

/** Checks everything, and brings an older format up to date, without changing what is on the device. */
export async function readBackup(contents: unknown, kinds: RecordKinds): Promise<BackupContents> {
  if (!isRecord(contents) || typeof contents['createdAt'] !== 'number') throw new BackupError('That backup is damaged, so nothing was restored.');
  const data = await changeFormat(readSavedData(contents, kinds), kinds);
  const { lastChangeAt } = contents;
  return { data, createdAt: contents['createdAt'], appVersion: String(contents['appVersion']), ...(typeof lastChangeAt === 'number' ? { lastChangeAt } : {}) };
}

export function backupFileName(app: string, time: Timestamp, device?: string): string {
  const at = new Date(time);
  return `${app}-${localDate(time)}-${pad(at.getHours())}${pad(at.getMinutes())}${device ? `-${device}` : ''}.backup`;
}
