import type { CoreConfig, RecordKinds, Timestamp } from '../domain';
import type { RollbackCopy, SettingsStore } from '../storage';
import type { Backups } from './backups';
import type { DataStore } from './dataStore';
import type { Store } from './store';

export interface DriveState {
  /** Whether the user has connected Google Drive on this device. */
  isOn: boolean;
  email: string | null;
  /** The job under way, for a progress bar. `fraction` runs from 0 to 1. */
  step: { text: string; fraction: number } | null;
  /** What went wrong last, in words the user can act on. */
  problem: string | null;
  /** Google wants the user to sign in again, and the app can't do it for them. */
  needsUser: boolean;
  /** Whether Drive holds everything that is on this device. */
  isBackedUp: boolean;
  lastBackupAt: Timestamp | null;
  /** A backup was cut off, and is still to be made again. */
  wasInterrupted: boolean;
  /** Room in Google Drive, as it was when the app last looked. */
  space: DriveSpace | null;
  /** Little is left, and the user hasn't put that message away. */
  isNearlyFull: boolean;
  /** The last backup was refused for want of room. */
  isFull: boolean;
  /** Whether to ask for a sign-in over whatever screen is open. */
  shouldRemind: boolean;
}

export interface DriveSpace {
  /** What this app's files take up, from every device. */
  own: number;
  /** Null when the account has no limit of its own. */
  left: number | null;
  limit: number | null;
}

/** One backup or rollback copy in Drive. */
export interface DriveCopy {
  id: string;
  name: string;
  madeAt: Timestamp;
  /** Such as `iPad`. */
  device: string;
  isFromHere: boolean;
  /** How many records of each kind it holds. Null if this device can't tell, such as with another passphrase. */
  counts: Record<string, number> | null;
  /** It holds just what is on this device now. */
  isSameAsHere: boolean;
  /** When this device was restored while this was its newest backup, so going back to it undoes that. */
  restoredAt: Timestamp | null;
  /** In bytes. */
  size: number;
  /** It stays at least until then. Null when that depends on what comes after it. */
  keptUntil: Timestamp | null;
  /** Why it has a place: the newest, the last one of its month, or from just before a restore. */
  keptAs: 'newest' | 'month' | 'restore' | null;
}

/** The optional part, in `src/core/drive`. Jobs resolve to the reason they weren't done, or null. */
export interface Drive {
  state: Store<DriveState>;
  isBusy(): boolean;
  /** Leaves for Google's page, and comes back to the screen that is open now. */
  signIn(): Promise<string | null>;
  /** What is in Drive stays there. */
  disconnect(): Promise<void>;
  backUpNow(): Promise<string | null>;
  /** Throws an error with words for the user. */
  list(): Promise<{ backups: DriveCopy[]; rollbacks: DriveCopy[] }>;
  read(copy: DriveCopy): Promise<string>;
  snooze(): Promise<void>;
  /** Puts the message about little room away for a while. */
  hideSpaceWarning(): Promise<void>;
  /** Does whatever is due. It also runs by itself every few seconds. */
  look(): Promise<void>;
}

export interface DriveParts {
  config: CoreConfig;
  kinds: RecordKinds;
  settings: SettingsStore;
  real: DataStore;
  backups: Backups;
  rollbackCopy(): Promise<RollbackCopy | null>;
  /** False while there is no data that may be backed up, such as when it can't be read. */
  mayBackUp(): boolean;
  /** Whether the page could go to Google and back without the user losing or missing anything. */
  mayLeave(): boolean;
}

/** What `src/core/drive` gives the core. An app that doesn't use Google Drive hasn't got that folder. */
export interface DrivePlugin {
  /** Takes Google's answer out of the address. Called before anything else reads that. */
  takeAnswer(repoName: string): unknown;
  open(parts: DriveParts, answer: unknown): Promise<Drive>;
}
