import type { SavedData, Timestamp } from '../domain';
import { createSaveLimit, StuckSaveError } from './saveLimit';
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
  /** How many attached files aren't in it, because they aren't on this device. */
  missing?: number;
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

/** What has been typed into one record and not saved. */
export interface Draft {
  id: string;
  /** The kind of data it belongs to. */
  kind: string;
  /** What to call it when asking about it. */
  name: string;
  /** False while a box holds something that can't be saved, such as half an amount. */
  canSave: boolean;
  /** Only what the user changed, as it stood in the boxes. */
  values: Record<string, string | boolean>;
  /** All the boxes as they were when the typing began. Left out for a new record. */
  from?: Record<string, string | boolean>;
}

/** The sign-in to Google. It stays on this device, and never goes in a backup. */
export interface GoogleSession {
  token: string;
  expiresAt: Timestamp;
  /** Which account this device backs up to. Null until Google has said. */
  email: string | null;
  /** Google won't renew the pass without the user. */
  mustAsk: boolean;
  /** When the app last tried to renew it by itself. */
  renewedAt: Timestamp;
}
/** What this device has put in Google Drive. */
export interface DriveRecord {
  deviceId: string;
  /** Which data the newest backup there holds: how many changes had been made, and when the last was. Undefined until there is one. */
  holds?: string;
  lastBackupAt: Timestamp | null;
  /** What each backup from this device holds, so data that is already there isn't sent again. Missing in one from before 0.4.1. */
  contents?: { id: string; print: string }[];
  /** The backup that holds what is on this device, if one does. */
  newest: string | null;
  /** The newest backup at the time of each restore, the first few of each day for a week, so a wrong restore can't cost the good one. */
  beforeRestores: { id: string; at: Timestamp }[];
  /** A file being sent. If the answer is lost, it can be found by its ID and checked. */
  attempt: { id: string; sum: string; role: 'backup' | 'rollback'; /** What it holds. */ key: string; madeAt: Timestamp; held: number } | null;
  /** When the app last made sure that the newest backup is still there. */
  checkedAt: Timestamp;
  /** `asked` waits for a sign-in. `started` means that one was cut off. */
  unfinished: 'asked' | 'started' | null;
  /** Which rollback copy was sent last. */
  rollbackSent: string | null;
  /** Some of its attached files weren't there yet, so it is still to be sent again. */
  isRollbackPart?: boolean;
  remindAfter: Timestamp;
  /** The room in Google Drive, and when that was. */
  space?: { own: number; left: number | null; limit: number | null; at: Timestamp };
  spaceRemindAfter?: Timestamp;
  /** The user has been told that syncing is off, and wants to leave it so. */
  isSyncOfferHidden?: boolean;
  /** Another device's backup to tell the user about, until they look at it or ignore it. */
  newer?: { id: string; device: string; madeAt: Timestamp } | null;
  /** Up to when other devices' backups were made that need no telling: looked at, ignored, or the same as what was here. */
  newerSeen?: Timestamp;
  /** When attached files that nothing needs were last looked for. */
  clearedAt?: Timestamp;
  /** When it last looked for one. */
  lookedElsewhereAt?: Timestamp;
  /** Another device has backed up there too, which makes it worth looking. */
  hasOthers?: boolean;
  /** How many attached files the newest backup is still waiting for. The data itself is in it. */
  waiting?: number;
  /** Attached files have been sent since the newest backup, which therefore can't say where they are or what opens them. */
  isBehind?: boolean;
}

/** The copy in Drive that other people look at. */
export interface ShownCopy {
  id: string;
  /** Opens that copy and nothing else. */
  key: string;
  /** The Google account whose Drive it is in. */
  account: string;
}
/** What the user last asked for somebody who may look, or may not. It is kept until Google has done it. */
export interface PersonWish {
  email: string;
  name: string | null;
  want: 'look' | 'blocked' | 'gone';
  /** What Google goes by, if they could look when it was asked. */
  viewerId: string | null;
  account: string;
  askedAt: Timestamp;
  /** What the list said about them then. A change made since, on any device, counts instead of this one. */
  seen: Timestamp | null;
  /** They were blocked, and are let back in. */
  isBack?: boolean;
  /** Google will never do it, and why. It waits for the user. */
  problem?: string;
}
/** Another person who shows their data. That is kept apart, as `lookedData:` and the ID, and this stays after they stop, so they can start again. */
/** As `PersonWish`, for somebody with a private link of their own. */
export interface LinkWish {
  /** Of their copy in Drive, and what opens that. */
  id: string;
  key: string;
  who: string;
  want: 'look' | 'blocked' | 'gone';
  account: string;
  askedAt: Timestamp;
  /** They were blocked, and are let back in. */
  isBack: boolean;
}
export interface LookedList {
  /** Of the file they show. */
  id: string;
  key: string;
  /** Who shows it, as Google names them, and their address if it says. */
  owner: string;
  email: string | null;
  /** The user's own Google account that was let in. Empty for a private link, which needs none. */
  account: string;
  /** What the file added up to when it was fetched. Null if its data isn't here. */
  sum: string | null;
  /** When its owner last changed something. */
  changedAt: Timestamp | null;
  /** When this device last made sure that it has the newest. */
  checkedAt: Timestamp | null;
  /** Its owner no longer shows it, so its data was taken off this device. */
  isGone?: boolean;
  /** And the user hasn't been told yet. Without `isGone`, it has come back. */
  isNews?: boolean;
}
/** How 0.10 kept the one list it could have. */
export interface LookedAt {
  id: string;
  key: string;
  /** Who shows it, as Google names them. */
  owner: string;
  account: string;
  /** What the file added up to when it was fetched. */
  sum: string | null;
  /** As it was sent, in the sender's formats. */
  data: SavedData;
  /** When its owner last changed something. */
  changedAt: Timestamp | null;
  /** When this device last made sure that it has the newest. */
  checkedAt: Timestamp;
}

interface Settings {
  backupLock: BackupLock;
  unfinishedBackup: UnfinishedBackup;
  /** Missing until the user has chosen how to start. */
  setup: 'started' | 'done';
  lastVersion: string;
  lastUpdate: LastUpdate;
  draft: Draft;
  googleSession: GoogleSession;
  drive: DriveRecord;
  shownCopy: ShownCopy;
  /** At most one for each address. */
  personWishes: PersonWish[];
  /** At most one for each link. */
  linkWishes: LinkWish[];
  /** Only until it has been moved to the two below. */
  lookedAt: LookedAt;
  lookedLists: LookedList[];
  /** As it was sent, in the sender's formats. It never mixes with the user's own, and is in no backup. */
  [data: `lookedData:${string}`]: SavedData;
  /** Which of them is open. Missing while the user's own data is. */
  lookingAt: string;
  /** How often to look for other devices' changes, in milliseconds. */
  syncEvery: number;
  /** When this device last had everything the others had sent, to the minute. */
  syncedAt: Timestamp;
  /** When the user put off the message about a wrong clock, by that clock. */
  clockHiddenAt: Timestamp;
}

export interface SettingsStore {
  /** For while the app opens. It waits for as long as it takes, because the app says so itself. */
  get<K extends keyof Settings>(key: K): Promise<Settings[K] | undefined>;
  /** For later: it gives up on storage that doesn't answer, so that nothing waits for it for ever. */
  read<K extends keyof Settings>(key: K): Promise<Settings[K] | undefined>;
  set<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void>;
  remove(key: keyof Settings): Promise<void>;
}

export function createSettings(database: Database): SettingsStore {
  const limit = createSaveLimit();
  /** Apart, so that a stuck look doesn't refuse a save. */
  const limitReads = createSaveLimit();
  /** The last wish for each setting that came while a save was stuck. */
  const owed = new Map<keyof Settings, () => Promise<unknown>>();
  const stuck = new Set<Promise<unknown>>();

  /**
   * One that is stuck can still go in later, and would then leave something old, such as a draft of what has been saved
   * since. So what was wanted last goes in straight after the last of them. Not the lock for backups: the user was told
   * that a new passphrase wasn't set.
   */
  async function save(key: keyof Settings, work: () => Promise<unknown>): Promise<void> {
    if (stuck.size > 0) {
      if (key !== 'backupLock') owed.set(key, work);
      throw new StuckSaveError();
    }
    let under: Promise<unknown> | null = null;
    try {
      await limit(() => (under = work()));
    } catch (error) {
      if (error instanceof StuckSaveError && under) follow(under);
      throw error;
    }
  }

  function follow(under: Promise<unknown>): void {
    stuck.add(under);
    void under.catch(() => undefined).then(() => {
      stuck.delete(under);
      if (stuck.size > 0) return;
      // All begun in this moment, so anything saved from now on goes in after them.
      for (const wish of owed.values()) void wish().catch(() => undefined);
      owed.clear();
    });
  }

  return {
    get: async (key) => (await database.get('settings', key)) as never,
    read: async (key) => (await limitReads(() => database.get('settings', key))) as never,
    set: (key, value) => save(key, () => database.put('settings', value, key)),
    remove: (key) => save(key, () => database.delete('settings', key)),
  };
}
