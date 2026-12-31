import type { Timestamp } from './types';

const DAY = 86_400_000;
export const OVERDUE_AFTER = 3 * DAY;

export interface BackupRecord {
  lastBackupAt: Timestamp | null;
  /** The oldest change that no backup holds. */
  firstUnsavedChangeAt: Timestamp | null;
  lastChangeAt: Timestamp | null;
  remindAfter: Timestamp | null;
  /** How many changes no backup holds. */
  unsavedChanges: number;
  /** Goes up with every change and never down, so two made in the same moment can be told apart. Missing in data from before 0.4.0. */
  changes?: number;
}

export type BackupStatus = 'backed-up' | 'due' | 'overdue';

export const NEVER_CHANGED: BackupRecord = {
  lastBackupAt: null,
  firstUnsavedChangeAt: null,
  lastChangeAt: null,
  remindAfter: null,
  unsavedChanges: 0,
};

export function backupStatus(record: BackupRecord, now: Timestamp): BackupStatus {
  if (record.firstUnsavedChangeAt === null) return 'backed-up';
  return now - record.firstUnsavedChangeAt >= OVERDUE_AFTER ? 'overdue' : 'due';
}

export function recordChange(record: BackupRecord, now: Timestamp): BackupRecord {
  return { ...record, firstUnsavedChangeAt: record.firstUnsavedChangeAt ?? now, lastChangeAt: now, unsavedChanges: record.unsavedChanges + 1, changes: (record.changes ?? 0) + 1 };
}

/** `madeAt` is when the backup was prepared, and `held` how many changes were waiting then. The user may confirm it a while later. */
export function recordBackup(record: BackupRecord, madeAt: Timestamp, held: number, now: Timestamp): BackupRecord {
  // The count as well as the time, because a device's clock can be put back.
  const changedSince = record.unsavedChanges > held || (record.lastChangeAt !== null && record.lastChangeAt > madeAt);
  return {
    ...record,
    lastBackupAt: now,
    firstUnsavedChangeAt: changedSince ? record.lastChangeAt ?? now : null,
    remindAfter: null,
    unsavedChanges: changedSince ? Math.max(1, record.unsavedChanges - held) : 0,
  };
}

export function shouldRemind(record: BackupRecord, now: Timestamp): boolean {
  return backupStatus(record, now) === 'overdue' && now >= (record.remindAfter ?? 0);
}

export function snoozeReminder(record: BackupRecord, now: Timestamp): BackupRecord {
  return { ...record, remindAfter: now + DAY };
}
