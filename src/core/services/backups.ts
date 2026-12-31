import {
  backupFileName, BackupError, createLock, deriveLock, isSameLock, lockName, openNote, readBackup, readEnvelope, seal, sealBackup, sealNote, shareOrDownload, suggestPassphrase, tidyPassphrase, unseal, type BackupContents, type ShareOutcome,
} from '../backup';
import { appFormat, checkRecords, deviceKindHere, needsChange, readSavedData, type CoreConfig, type RecordKinds } from '../domain';
import type { BackupLock, RollbackCopy, SettingsStore, UnfinishedBackup } from '../storage';
import type { DataStore } from './dataStore';
import { createStore, type Store } from './store';

export interface PreparedBackup extends UnfinishedBackup {
  text: string;
}
/** `lock` is what the file was sealed with, so a new device can go on using the same passphrase. */
export type OpenedBackup = BackupContents & { lock: BackupLock | null };

export interface Backups {
  isEncrypted: boolean;
  hasPassphrase: Store<boolean>;
  suggestPassphrase(): Promise<string>;
  setPassphrase(passphrase: string): Promise<void>;
  /** Makes the whole file ahead of time, because an iPhone opens the share sheet only straight after a tap. */
  prepare(data: DataStore, device?: string): Promise<PreparedBackup>;
  /** Changes with the passphrase. */
  lockName(): string;
  sealNote(note: object): Promise<string>;
  /** Null if this device can't open it. */
  openNote(note: string): Promise<unknown>;
  /** The rollback copy as a file, to keep somewhere other than this device. */
  prepareRollback(copy: RollbackCopy): Promise<{ fileName: string; text: string }>;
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

export async function createBackups(config: CoreConfig, kinds: RecordKinds, settings: SettingsStore, appVersion: string): Promise<Backups> {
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
    await settings.remove('unfinishedBackup');
  }

  function lockToUse(): BackupLock | null {
    if (config.encrypt && !lock) throw new Error('Choose a backup passphrase first.');
    return config.encrypt ? lock : null;
  }

  /** Reads a new file as Restore would, because one that can't be opened is worse than none. */
  async function checkFile(text: string, used: BackupLock | null): Promise<void> {
    const envelope = readEnvelope(app, text);
    const saved = readSavedData(envelope.isLocked && used ? await unseal(envelope, used) : !envelope.isLocked && envelope.contents, kinds);
    // While an update has failed the data is in its old format, which only a fixed version can check.
    if (!needsChange(saved, kinds)) checkRecords(saved, kinds);
  }

  return {
    isEncrypted: config.encrypt,
    hasPassphrase,
    suggestPassphrase,
    setPassphrase: async (passphrase) => keepLock(await createLock(tidyPassphrase(passphrase))),
    async prepare(store, device) {
      const used = lockToUse();
      const { data, backup } = store.get();
      const madeAt = Date.now();
      const text = await sealBackup(app, { data, createdAt: madeAt, appVersion, lastChangeAt: backup.lastChangeAt }, used);
      await checkFile(text, used);
      return { fileName: backupFileName(app, madeAt, device), text, madeAt, held: backup.unsavedChanges };
    },
    lockName: () => lockName(lock),
    sealNote: (note) => sealNote(note, lockToUse()),
    openNote: (note) => openNote(note, config.encrypt ? lock : null),
    async prepareRollback({ document, madeAt, toFormats }) {
      const used = lockToUse();
      const { formats, records, savedBy } = document;
      const text = await sealBackup(app, { data: { formats, records }, createdAt: madeAt, appVersion: savedBy, lastChangeAt: document.backup.lastChangeAt }, used);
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
    async share({ text, ...file }) {
      wasInterrupted.set(false);
      // Not awaited, because waiting would use up the tap that lets the share sheet open.
      const noting = settings.set('unfinishedBackup', file).catch(() => undefined);
      const outcome = await shareOrDownload(file.fileName, text);
      await noting;
      if (outcome === 'cancelled') await drop();
      else unfinished.set(file);
      return outcome;
    },
    async confirm(store) {
      const file = unfinished.get();
      if (file && (await store.confirmBackup(file.madeAt, file.held)) === null) await drop();
    },
    drop,
    async open(text, passphrase) {
      const envelope = readEnvelope(app, text);
      if (!envelope.isLocked) return { ...(await readBackup(envelope.contents, kinds)), lock: null };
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
