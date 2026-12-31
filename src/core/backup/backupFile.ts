import { changeFormat, isRecord, localDate, pad, readSavedData, type RecordKinds, type SavedData, type Timestamp } from '../domain';
import type { BackupLock, KeptFile } from '../storage';
import { BackupError, seal } from './envelope';

/** Where each attached file is, by its SHA-256. */
export type KeptFiles = Record<string, KeptFile>;

export interface BackupContents {
  data: SavedData;
  createdAt: Timestamp;
  appVersion: string;
  /** When the data was last changed. Missing in a backup from before 0.4.2. */
  lastChangeAt?: Timestamp | null;
  /** Where each attached file is, by its SHA-256. One that isn't here wasn't there to be backed up. */
  files?: KeptFiles;
}

/** The data goes in as it is, so a backup made while an update has failed is in the old format. */
export function sealBackup(app: string, { data, createdAt, appVersion, lastChangeAt, files = {} }: BackupContents, lock: BackupLock | null): Promise<string> {
  return seal(app, { formats: data.formats, records: data.records, createdAt, appVersion, ...(lastChangeAt ? { lastChangeAt } : {}), ...(Object.keys(files).length > 0 ? { files } : {}) }, lock);
}

/** Checks everything, and brings an older format up to date, without changing what is on the device. */
export async function readBackup(contents: unknown, kinds: RecordKinds): Promise<BackupContents> {
  if (!isRecord(contents) || typeof contents['createdAt'] !== 'number') throw new BackupError('That backup is damaged, so nothing was restored.');
  const data = await changeFormat(readSavedData(contents, kinds), kinds);
  const { lastChangeAt, files } = contents;
  return { data, createdAt: contents['createdAt'], appVersion: String(contents['appVersion']), ...(typeof lastChangeAt === 'number' ? { lastChangeAt } : {}), files: readKeptFiles(files) };
}

/** Leaves out any that make no sense. The user is told which files a backup doesn't have, and it may hold a lot besides. */
export function readKeptFiles(files: unknown): KeptFiles {
  if (!isRecord(files)) return {};
  return Object.fromEntries(Object.entries(files).filter((entry): entry is [string, KeptFile] => {
    const file = entry[1];
    if (!isRecord(file) || typeof file['sum'] !== 'string') return false;
    const { lock, id, from } = file;
    if (typeof id !== 'string' && typeof from !== 'number') return false;
    return lock === undefined || (isRecord(lock) && typeof lock['key'] === 'string' && typeof lock['piece'] === 'number' && Array.isArray(lock['sizes']) && lock['sizes'].every((size) => typeof size === 'number'));
  }));
}

export function backupFileName(app: string, time: Timestamp, device?: string): string {
  const at = new Date(time);
  return `${app}-${localDate(time)}-${pad(at.getHours())}${pad(at.getMinutes())}${device ? `-${device}` : ''}.backup`;
}
