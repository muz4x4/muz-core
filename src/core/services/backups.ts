import {
  backupFileName, BackupError, contentsOf, createLock, deriveLock, isSameLock, lockName, openNote, readBackup, readEnvelope, seal, sealBackup, sealNote, shareOrDownload, suggestPassphrase, tidyPassphrase, unseal, type BackupContents, type KeptFiles, type ShareOutcome,
} from '../backup';
import { appFormat, checkRecords, filesIn, totalSize, deviceKindHere, needsChange, readSavedData, type CoreConfig, type RecordKinds, type Timestamp } from '../domain';
import type { BackupLock, FileStore, RollbackCopy, SettingsStore, UnfinishedBackup } from '../storage';
import { MOST_IN_A_FILE, packFiles } from './attachedFiles';
import type { DataStore } from './dataStore';
import { createStore, type Store } from './store';

export interface PreparedBackup extends UnfinishedBackup {
  text: string;
  /** In a backup to a file, the attached files that come after the text. */
  parts?: Blob[];
}
export type { KeptFiles };
/** `lock` is what the file was sealed with, so a new device can go on using the same passphrase. */
export type OpenedBackup = BackupContents & { lock: BackupLock | null };

export interface Backups {
  isEncrypted: boolean;
  hasPassphrase: Store<boolean>;
  suggestPassphrase(): Promise<string>;
  setPassphrase(passphrase: string): Promise<void>;
  /** Makes the whole file ahead of time, because an iPhone opens the share sheet only straight after a tap. */
  prepare(data: DataStore): Promise<PreparedBackup>;
  /** A backup for Google Drive, where the attached files already are. */
  prepareForDrive(data: DataStore, device: string, files: KeptFiles): Promise<PreparedBackup>;
  /** Changes with the passphrase. */
  lockName(): string;
  /** When the passphrase in use was chosen. */
  lockMadeAt(): Timestamp;
  /** For the files that devices leave for each other. They are locked like a backup. */
  sealFile(contents: object): Promise<string>;
  openFile(text: string): Promise<{ is: 'open'; contents: unknown } | { is: 'locked'; madeAt: Timestamp }>;
  /** Uses the passphrase that locked this file from now on. Throws in words if it isn't the right one. */
  adopt(text: string, passphrase: string): Promise<void>;
  sealNote(note: object): Promise<string>;
  /** Null if this device can't open it. */
  openNote(note: string): Promise<unknown>;
  /** The rollback copy as a file, to keep somewhere other than this device. */
  prepareRollback(copy: RollbackCopy, files: KeptFiles): Promise<{ fileName: string; text: string }>;
  /** Everything in data that the app can't use, as it was found. Restore refuses it, but a fixed version may open it. */
  prepareDamaged(document: unknown): Promise<{ fileName: string; text: string }>;
  /** A file handed over but not yet confirmed. It is remembered if the app closes. */
  unfinished: Store<UnfinishedBackup | null>;
  /** True if the app was closed with a backup unfinished. */
  wasInterrupted: Store<boolean>;
  share(prepared: PreparedBackup): Promise<ShareOutcome>;
  /** The user says the file saved. Only now is anything counted as backed up. */
  confirm(data: DataStore): Promise<void>;
  drop(): Promise<void>;
  /** Checks a whole backup without changing anything. Null if it needs a passphrase that wasn't given. */
  open(text: string, passphrase?: string): Promise<OpenedBackup | null>;
  /** Everything or nothing. A rollback copy isn't a backup, so it leaves the light yellow. */
  restore(data: DataStore, opened: OpenedBackup, isRollback?: boolean): Promise<string | null>;
}

export async function createBackups(config: CoreConfig, kinds: RecordKinds, settings: SettingsStore, appVersion: string, fileStore: FileStore): Promise<Backups> {
  const app = config.repoName;
  let lock = (await settings.get('backupLock')) ?? null;
  const hasPassphrase = createStore(lock !== null);
  const unfinished = createStore((await settings.get('unfinishedBackup')) ?? null);
  const wasInterrupted = createStore(unfinished.get() !== null);

  async function keepLock(next: BackupLock): Promise<void> {
    await settings.set('backupLock', next);
    lock = next;
    hasPassphrase.set(true);
  }

  async function drop(): Promise<void> {
    unfinished.set(null);
    wasInterrupted.set(false);
    // If it stays, the app only asks about it once more.
    await settings.remove('unfinishedBackup').catch(() => undefined);
  }

  function lockToUse(): BackupLock | null {
    if (config.encrypt && !lock) throw new Error('Choose a backup passphrase first.');
    return config.encrypt ? lock : null;
  }

  /** Reads a new file as Restore would, because one that can't be opened is worse than none. */
  async function checkFile(text: string, used: BackupLock | null): Promise<void> {
    const envelope = readEnvelope(app, text);
    const saved = readSavedData(envelope.isLocked && used ? await unseal(envelope, used) : !envelope.isLocked && (await contentsOf(envelope)), kinds);
    // While an update has failed the data is in its old format, which only a fixed version can check.
    if (!needsChange(saved, kinds)) checkRecords(saved, kinds);
  }

  async function prepare(store: DataStore, files: KeptFiles, device?: string): Promise<PreparedBackup> {
    const used = lockToUse();
    const { data, backup } = store.get();
    // The data may have changed while the files were read.
    const wanted = filesIn(data.records);
    const madeAt = Date.now();
    const text = await sealBackup(app, { data, createdAt: madeAt, appVersion, lastChangeAt: backup.lastChangeAt, files: Object.fromEntries(Object.entries(files).filter(([file]) => wanted.has(file))) }, used);
    await checkFile(text, used);
    return { fileName: backupFileName(app, madeAt, device), text, madeAt, held: backup.unsavedChanges };
  }

  return {
    isEncrypted: config.encrypt,
    hasPassphrase,
    suggestPassphrase,
    async setPassphrase(passphrase) {
      const next = await createLock(tidyPassphrase(passphrase));
      // Later than the one it replaces, even if that came from a device whose clock is ahead.
      await keepLock({ ...next, madeAt: Math.max(next.madeAt, (lock?.madeAt ?? 0) + 1) });
    },
    async prepare(store) {
      const refs = [...filesIn(store.get().data.records).values()];
      if (totalSize(refs) > MOST_IN_A_FILE) throw new TooManyFilesError();
      const { files, parts, missing } = await packFiles(fileStore, refs, config.encrypt);
      return { ...(await prepare(store, files)), parts, ...(missing > 0 ? { missing } : {}) };
    },
    prepareForDrive: (store, device, files) => prepare(store, files, device),
    lockName: () => lockName(config.encrypt ? lock : null),
    lockMadeAt: () => lock?.madeAt ?? 0,
    sealFile: (contents) => seal(app, contents, lockToUse()),
    async openFile(text) {
      const envelope = readEnvelope(app, text);
      if (!envelope.isLocked) return { is: 'open', contents: await contentsOf(envelope) };
      if (!lock || !isSameLock(envelope, lock)) return { is: 'locked', madeAt: envelope.lockMadeAt };
      return { is: 'open', contents: await unseal(envelope, lock) };
    },
    async adopt(text, passphrase) {
      const envelope = readEnvelope(app, text);
      if (!envelope.isLocked) return;
      const next = await deriveLock(tidyPassphrase(passphrase), envelope);
      await unseal(envelope, next);
      await keepLock(next);
    },
    sealNote: (note) => sealNote(note, lockToUse()),
    /** An app that no longer locks what it sends still has notes in Drive from when it did. */
    openNote: async (note) => (config.encrypt ? openNote(note, lock) : ((await openNote(note, null)) ?? (lock && openNote(note, lock)))),
    async prepareRollback({ document, madeAt, toFormats }, files) {
      const used = lockToUse();
      const { formats, records, savedBy } = document;
      const text = await sealBackup(app, { data: { formats, records }, createdAt: madeAt, appVersion: savedBy, lastChangeAt: document.backup.lastChangeAt, files }, used);
      await checkFile(text, used);
      const name = `${app}-ROLLBACK-format${appFormat(formats)}-to-${appFormat(toFormats)}-app${savedBy}`;
      return { fileName: backupFileName(name, madeAt, deviceKindHere()), text };
    },
    async prepareDamaged(document) {
      const madeAt = Date.now();
      const contents = { ...(typeof document === 'object' ? document : { document }), createdAt: madeAt, appVersion };
      return { fileName: backupFileName(`${app}-DAMAGED`, madeAt), text: await seal(app, contents, lockToUse()) };
    },
    unfinished,
    wasInterrupted,
    async share({ text, parts = [], ...file }) {
      wasInterrupted.set(false);
      // Not awaited, because waiting would use up the tap that lets the share sheet open.
      const noting = settings.set('unfinishedBackup', file).catch(() => undefined);
      const outcome = await shareOrDownload(file.fileName, parts.length > 0 ? [text, '\n', ...parts] : [text]);
      await noting;
      if (outcome === 'cancelled') await drop();
      else unfinished.set(file);
      return outcome;
    },
    async confirm(store) {
      const file = unfinished.get();
      // Without all of its files it isn't a whole backup, so the light doesn't change.
      if (file && (file.missing || (await store.confirmBackup(file.madeAt, file.held)) === null)) await drop();
    },
    drop,
    async open(text, passphrase) {
      const envelope = readEnvelope(app, text);
      if (!envelope.isLocked) return { ...(await readBackup(await contentsOf(envelope), kinds)), lock: null };
      if (passphrase === undefined && !(lock && isSameLock(envelope, lock))) return null;
      const used = passphrase === undefined ? (lock as BackupLock) : await deriveLock(tidyPassphrase(passphrase), envelope);
      const contents = await unseal(envelope, used).catch((error: unknown) => {
        throw error instanceof BackupError ? error : new BackupError('That backup is damaged, so nothing was restored.');
      });
      return { ...(await readBackup(contents, kinds)), lock: used };
    },
    async restore(store, opened, isRollback = false) {
      const problem = await store.replaceAll(opened.data, isRollback ? null : opened.createdAt);
      // The data is back by now. Without this the user is only asked to choose a passphrase again.
      if (problem === null && !lock && opened.lock) await keepLock(opened.lock).catch(() => undefined);
      return problem;
    },
  };
}

/** A backup file has a limit that Google Drive doesn't. The message is for the user. */
export class TooManyFilesError extends Error {
  override name = 'TooManyFilesError';
  constructor() {
    super(`Your attached files come to more than ${MOST_IN_A_FILE / 1024 / 1024} MB, which is too much for one backup file.`);
  }
}
