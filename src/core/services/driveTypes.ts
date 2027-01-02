import type { CoreConfig, FileRef, RecordKinds, SavedData, Timestamp } from '../domain';
import type { FileStore, RollbackCopy, SettingsStore } from '../storage';
import type { Backups, KeptFiles } from './backups';
import type { DataStore } from './dataStore';
import type { Store } from './store';

export interface DriveState {
  /** Whether the user has connected Google Drive on this device. */
  isOn: boolean;
  email: string | null;
  /** The job under way, for a progress bar. `fraction` runs from 0 to 1. */
  step: { text: string; fraction: number; /** It carries on from the same place later. */ mayLeave: boolean } | null;
  /** Attached files that aren't in Drive. The rest of the data is there already. */
  waiting: number;
  /** What went wrong last, in words the user can act on. */
  problem: string | null;
  /** Google wants the user to sign in again, and the app can't do it for them. */
  needsUser: boolean;
  /** Whether Google will answer now. False once the pass has run out, also if it can be renewed without the user. */
  hasPass: boolean;
  /** For a short pop-up. `expired`: the page is about to go to Google and back. */
  notice: 'expired' | 'offline' | null;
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
  /** Null in an app that doesn't sync. */
  sync: SyncStatus | null;
  /** Another device's backup that the user hasn't seen, made after what was here. Never while this device syncs. */
  newer: { id: string; device: string; madeAt: Timestamp } | null;
  /** Whether to ask for a sign-in over whatever screen is open. */
  shouldRemind: boolean;
}

/**
 * `ready` hasn't been turned on, `off` was turned off, and `lost` has to be turned on again because its details can't be
 * read. `waiting` has changes to send or a check to make. From `sign-in` on, only the user can put it right.
 */
export type SyncStage = 'ready' | 'off' | 'lost' | 'waiting' | 'synced' | 'offline' | 'sign-in' | 'account' | 'passphrase' | 'update' | 'problem';
export interface SyncStatus {
  stage: SyncStage;
  /** Whether this device has changes that the others can't get yet. */
  isWaiting: boolean;
  /** How many. */
  waiting: number;
  syncedAt: Timestamp | null;
  /** Which device it is about, such as `iPad`, and the name to `forget` it by. */
  device: string | null;
  deviceId: string | null;
  problem: string | null;
  /** When syncing last put itself right. */
  repairedAt: Timestamp | null;
  /** It has never been turned on here, and the user hasn't said that they don't want it. */
  isOffered: boolean;
  /** It is being turned on, which reads every other device first and can take a while. */
  isStarting: boolean;
}
/** What turning syncing on came to. `needs` is something only the user can give. */
export type StartAnswer =
  | { isDone: true }
  | { needs: 'passphrase'; /** Such as `iPad`. */ device: string; deviceId: string; /** Every device whose files this one can't open, and when each last sent something. An old one may be from before the app was removed. */ locked: { device: string; sharedAt: Timestamp }[] }
  | { needs: 'choice'; /** What the other devices have. */ counts: Record<string, number> }
  /** This device has no passphrase, and there is nothing from another device that one would open. */
  | { needs: 'new-passphrase' }
  | { needs: 'account'; /** The one it synced through before. */ was: string }
  | { problem: string };
export interface StartAnswers {
  /** `drive` replaces what is here with the other devices' data, after a backup. `together` joins the two. */
  choice?: 'together' | 'drive';
  passphrase?: string;
  /** Leaves the old account's devices behind. */
  isNewAccount?: boolean;
  /** Bins the sync files of every device whose passphrase the user no longer has. After several old installs, each can have had its own. */
  leaveOutLocked?: boolean;
}
/** Keeps this device the same as the user's others. */
export interface DriveSync {
  start(answers?: StartAnswers): Promise<StartAnswer>;
  /** Sends what is still to go first, if it can. What is in Drive stays there. */
  stop(): Promise<string | null>;
  now(): Promise<string | null>;
  /** After the passphrase was changed on another device. */
  unlock(passphrase: string): Promise<string | null>;
  /** For a device that is no longer used, so its files can't be written again. They go to the Drive bin. */
  forget(deviceId: string): Promise<string | null>;
  /** For a user who is leaving Google Drive. Syncs once more, turns syncing off here, and bins this device's own files there. */
  leave(): Promise<string | null>;
  /** Reads everything again and puts right whatever differs, after a safety copy. */
  startAgain(): Promise<string | null>;
  /** How often to look for other devices' changes, in milliseconds. */
  every: Store<number>;
  setEvery(every: number): Promise<string | null>;
}

/** Somebody that Google lets look at a file. */
export interface Viewer {
  id: string;
  email: string;
  /** As Google names them, if it does. */
  name: string | null;
}
/** Somebody the user has let look at their data, now or before. */
export interface Person {
  email: string;
  name: string | null;
  /** What Google goes by. Null while they're blocked. */
  viewerId: string | null;
  /** When they were let in, or blocked. Null if it isn't known. */
  since: Timestamp | null;
}
export interface ShownTo {
  /** Those who can look come first. */
  people: Person[];
  /** What a viewer needs besides their Google account. Null while nobody may look. */
  link: string | null;
  /** False if another device keeps the copy up to date, and this one's changes don't reach it. */
  isFromHere: boolean;
  /** False if this device can't open the copy, because it was made with another passphrase. Then `takeOver` is the only way on. */
  canOpen: boolean;
}
/** What the user asked for and Google hasn't done yet. Until it has, whoever is to be blocked or removed can still look. */
export interface UnfinishedPerson {
  email: string;
  want: 'look' | 'blocked' | 'gone';
  /** They were blocked, and are let back in. */
  isBack: boolean;
  /** The Google account it is for. */
  account: string;
  /** Why Google won't do it. Otherwise it carries on by itself. */
  problem: string | null;
}
/** Lets other people look at this user's data. Each job throws an error with words for the user. */
export interface DriveShowing {
  /** Kept on the device, so that it carries on when the app comes back or opens again. */
  unfinished: Store<UnfinishedPerson[]>;
  /** Tries those now. */
  finish(): Promise<ShownTo>;
  shownTo(): Promise<ShownTo>;
  /** Also for somebody who was blocked. */
  invite(email: string): Promise<ShownTo>;
  /** Google refuses them from then on, and they stay on the list. With the last one, the copy is emptied. It stays in Drive, so that the same link works for whoever is let back in. */
  block(person: Person): Promise<ShownTo>;
  /** The same, and they leave the list. */
  remove(person: Person): Promise<ShownTo>;
  /** Puts this device's data in place of what people see, also if another device made it. Google's list of who can look stays. */
  takeOver(): Promise<ShownTo>;
}

/** Somebody with a private link of their own. */
export interface LinkedPerson {
  id: string;
  name: string;
  link: string;
  isBlocked: boolean;
  /** Since when they can look, or can't. */
  since: Timestamp | null;
  /** False if another device keeps their copy up to date, and this one's changes don't reach it. */
  isFromHere: boolean;
}
/** What the user asked for and Google hasn't done yet. It carries on by itself. */
export interface UnfinishedLink {
  id: string;
  name: string;
  want: 'look' | 'blocked' | 'gone';
}
/** Lets people look with a link each, and no Google account. Each job throws an error with words for the user. */
export interface DriveLinks {
  /** Kept on the device, so that it carries on when the app comes back or opens again. */
  unfinished: Store<UnfinishedLink[]>;
  list(): Promise<LinkedPerson[]>;
  /** Gives back their ID. */
  invite(name: string): Promise<string>;
  /** Empties their copy. Their link stays, and works again once they are let back in. */
  block(person: LinkedPerson): Promise<void>;
  letBackIn(person: LinkedPerson): Promise<void>;
  /** Their link never works again. */
  remove(person: LinkedPerson): Promise<void>;
  /** Puts this device's data in place of what everyone sees. */
  takeOver(): Promise<void>;
  /** Tries what isn't finished now. */
  finish(): Promise<void>;
}

export interface LookingState {
  /** Null while this device looks at nobody's. */
  owner: string | null;
  id: string | null;
  /** In this app's own formats. Null if it can't be shown, and then `problem` says why. */
  data: SavedData | null;
  changedAt: Timestamp | null;
  checkedAt: Timestamp | null;
  /** The last check didn't get through. */
  isOffline: boolean;
  problem: string | null;
}
/** Somebody who shows this user their data. */
export interface LookedPerson {
  id: string;
  owner: string;
  email: string | null;
  /** Opens it again, as `add` takes it. */
  code: string;
  /** Whether their data is on this device. */
  isHere: boolean;
  /** With a private link, which needs no sign-in. */
  byLink: boolean;
  /** They have stopped showing it. */
  isGone: boolean;
  /** And the user hasn't been told yet. Without `isGone`, it has come back. */
  isNews: boolean;
  changedAt: Timestamp | null;
  checkedAt: Timestamp | null;
}
/** `pick`: Google has to be told by the user that this app may open the file. */
export type LookAnswer = { isDone: true } | { needs: 'pick'; /** They have just been to Google's list, and it still can't be opened. */ isAgain: boolean } | { problem: string };
/** Looks at what other people show, one at a time. */
export interface DriveLooking {
  /** The one that is open, or that `enterLooking` would open. */
  state: Store<LookingState>;
  /** Everyone, in the order they were added. */
  lists: Store<LookedPerson[]>;
  /** Takes another one in place of it. */
  choose(id: string): Promise<string | null>;
  /** Takes the code out of what was pasted. Null if there is none. */
  codeIn(text: string): string | null;
  add(code: string): Promise<LookAnswer>;
  /** What the app may open and that isn't on this device yet. `isAgain`: they have just been to Google's list. */
  find(): Promise<{ found: { id: string; owner: string; email: string | null }[]; isAgain: boolean } | { problem: string }>;
  /** One of those. It needs no link, if its owner's app shows data without one. */
  addFound(id: string): Promise<LookAnswer>;
  /** As `pick`, with whatever others show to choose from, or every file for `isOtherWay`. Comes back to `look/<screen>`. */
  pickAny(screen: string, isOtherWay?: boolean): Promise<string | null>;
  /** Leaves for Google's list of files, and comes back to the screen that is open now. `isOtherWay`: on Google's sign-in pages. */
  pick(code: string, isOtherWay?: boolean): Promise<string | null>;
  check(id: string): Promise<string | null>;
  /** The user has read that somebody has stopped showing it. */
  dismiss(id: string): Promise<void>;
  /** Whether it was in front of the user when the app closed. */
  wasOpen: boolean;
  /** Checks run often only while it is open in front of the user. `aside`: the demo is, and the user comes back to this. */
  setOpen(isOpen: boolean | 'aside'): void;
  /** Takes one off this device, and off the list. */
  end(id: string): Promise<string | null>;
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
  /** In bytes, without the attached files. */
  size: number;
  /** How many attached files it uses, and how many had still to be sent when it was made. */
  files: number;
  waiting: number;
  /** In bytes. Null for a backup that doesn't say. */
  filesSize: number | null;
  /** It stays at least until then. Null when that depends on what comes after it. */
  keptUntil: Timestamp | null;
  /** Why it has a place: the newest, the last one of its month, or from just before a restore. */
  keptAs: 'newest' | 'month' | 'restore' | null;
}

/** The optional part, in `src/core/drive`. Jobs resolve to the reason they weren't done, or null. */
export interface Drive {
  state: Store<DriveState>;
  /** Null in an app that doesn't sync. */
  sync: DriveSync | null;
  /** Both null in an app with `showing` off. */
  showing: DriveShowing | null;
  looking: DriveLooking | null;
  /** Null in an app without private links. */
  links: DriveLinks | null;
  /** Whether something is under way that closing the app would spoil. Sending attached files only goes on later. */
  isBusy(): boolean;
  /** Leaves for Google's page, and comes back to the screen that is open now. */
  signIn(): Promise<string | null>;
  /** What is in Drive stays there. */
  disconnect(): Promise<void>;
  backUpNow(): Promise<string | null>;
  /** Throws an error with words for the user. */
  list(): Promise<{ backups: DriveCopy[]; rollbacks: DriveCopy[] }>;
  read(copy: DriveCopy): Promise<string>;
  /** Which of these attached files can't be had from Drive as they were. */
  gone(wanted: readonly FileRef[], files: KeptFiles): Promise<FileRef[]>;
  /** Brings them to this device, and gives back any that turned out to be damaged. Throws an error with words for the user. */
  bring(wanted: readonly FileRef[], files: KeptFiles): Promise<FileRef[]>;
  /** Brings back one file that this device has lost. */
  bringBack(ref: FileRef): Promise<{ words: string; /** False if it just hasn't been sent yet. */ isFault: boolean } | null>;
  /**
   * For a screen that needs Google. Renews a pass that has run out, once, by leaving for Google and coming back to the
   * same screen, unless that would cost the user something. `ask`: only a tap on `DriveSignIn` helps now. Without a
   * connection it says so in the pop-up, but not when `isAgain`. `isScreenFree`: the screen marks what is half done with `data-holds`, so it may be left
   * although it is on the app's list of screens with unsaved work.
   */
  reconnect(how?: { isAgain?: boolean; isScreenFree?: boolean }): Promise<'ready' | 'leaving' | 'offline' | 'ask'>;
  snooze(): Promise<void>;
  /** Puts the message about little room away for a while. */
  hideSpaceWarning(): Promise<void>;
  /** The user has seen other devices' backups up to then, or doesn't want to. */
  hideNewer(upTo: Timestamp): Promise<void>;
  /** For good, or until Drive is connected again. */
  hideSyncOffer(): Promise<void>;
  /** Does whatever is due. It also runs by itself every few seconds. */
  look(): Promise<void>;
}

export interface DriveParts {
  config: CoreConfig;
  kinds: RecordKinds;
  settings: SettingsStore;
  version: string;
  files: FileStore;
  real: DataStore;
  backups: Backups;
  rollbackCopy(): Promise<RollbackCopy | null>;
  /** Everything on the device that could name an attached file. */
  filesInUse(): Promise<Set<string>>;
  /** False while there is no data that may be backed up, such as when it can't be read. */
  mayBackUp(): boolean;
  /** Whether the page could go to Google and back without the user losing or missing anything. */
  mayLeave(): boolean;
  /** The same, for when the user has just asked for something that needs Google. */
  mayLeaveNow(isScreenFree: boolean): boolean;
}

/** What `src/core/drive` gives the core. An app that doesn't use Google Drive hasn't got that folder. */
export interface DrivePlugin {
  /** Takes Google's answer out of the address. Called before anything else reads that. */
  takeAnswer(repoName: string): unknown;
  open(parts: DriveParts, answer: unknown): Promise<Drive>;
}
