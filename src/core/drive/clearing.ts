import { possibleFilesIn, type Timestamp } from '../domain';
import type { Backups } from '../services';
import type { FileStore, SentFile } from '../storage';
import { DriveError, type DriveFile, type GoogleDrive } from './googleDrive';

/** Nothing on the device has used it for this long. */
const UNUSED_FOR = 7 * 86_400_000;
/** And after that, no backup has named it for this long. */
const FREE_FOR = 7 * 86_400_000;

interface Parts {
  google: GoogleDrive;
  backups: Backups;
  store: FileStore;
  deviceId(): string;
  account(): string;
  /** Everything on this device that could name a file: records, syncing, a draft, the rollback copy and data that can't be read. */
  filesInUse(): Promise<Set<string>>;
  /** Throws when something else wants a turn. */
  giveWay(): void;
  now(): Timestamp;
}

/** What one backup may need. Null if it can't be read, and so may need anything. */
type Needs = { files: ReadonlySet<string>; ids: ReadonlySet<string> } | null;

/**
 * Moves attached files to Google Drive's bin once nothing needs them. The rules are in docs/big-backups.md, section 4. A
 * mistake here loses files, so whatever isn't certain counts as needed.
 */
export function createClearing({ google, backups, store, deviceId, account, filesInUse, giveWay, now }: Parts) {
  /** A backup never changes, so each is read once. */
  const read = new Map<string, Needs>();
  const nameOf = ({ id }: DriveFile) => `${id} ${backups.lockName()}`;
  const isCopy = ({ role }: DriveFile) => role === 'backup' || role === 'rollback';

  async function needsOf(copy: DriveFile): Promise<Needs> {
    const known = read.get(nameOf(copy));
    if (known !== undefined) return known;
    // Before reading, because the passphrase can change meanwhile.
    const name = nameOf(copy);
    const text = await google.read(copy);
    const opened = await backups.open(text).catch(() => null);
    const kept = Object.entries(opened?.files ?? {});
    const needs: Needs = opened ? { files: new Set([...possibleFilesIn(opened.data), ...kept.map(([file]) => file)]), ids: new Set(kept.flatMap(([, { id }]) => (id ? [id] : []))) } : null;
    read.set(name, needs);
    return needs;
  }

  /** The newest copy that needs the file, from any device. */
  async function neededBy(file: string, { id }: DriveFile, copies: readonly DriveFile[]): Promise<string | null> {
    for (const copy of copies) {
      giveWay();
      // It says beside the file whether it has any, in every version that could.
      if (copy.uses === 0 && copy.waiting === 0) continue;
      const needs = await needsOf(copy);
      // Being older than the file proves nothing about one that can't be read, because a file that is sent again gets a new date.
      if (!needs || needs.ids.has(id) || needs.files.has(file)) return copy.id;
    }
    return null;
  }

  /** What is in Drive now, if it is just what this device sent. One that somebody has edited is their work. */
  const isOurs = (file: DriveFile | null | undefined, sent: SentFile): file is DriveFile =>
    file?.role === 'file' && file.deviceId === deviceId() && file.sum !== null && file.sum === sent.sum;

  return {
    /** Gives back how many went. */
    async run(): Promise<number> {
      const files = await google.list();
      const there = new Map(files.map((file) => [file.id, file]));
      const copies = files.filter(isCopy).sort((one, other) => other.createdAt - one.createdAt);
      const inUse = await filesInUse();
      const ready: [string, SentFile][] = [];
      for (const [file, sent] of await store.sent.all()) {
        giveWay();
        if (sent.binnedAt !== undefined && sent.account === account() && isOurs(there.get(sent.id), sent)) {
          // The list can be behind. Taken at its word, the key of a file in the bin would be forgotten.
          if (!isOurs(await google.look(sent.id), sent)) continue;
          // Google never binned it, or the user has taken it out again. So it starts from the beginning.
          const { binnedAt: _binnedAt, ...rest } = sent;
          await store.sent.set(file, { ...rest, isThere: true });
          continue;
        }
        if (!sent.isThere || sent.account !== account()) continue;
        const { unused, ...rest } = sent;
        const found = there.get(sent.id);
        if (inUse.has(file) || !isOurs(found, sent)) {
          if (unused) await store.sent.set(file, rest);
          continue;
        }
        if (!unused) await store.sent.set(file, { ...rest, unused: { since: now() } });
        if (!unused || now() - unused.since < UNUSED_FOR) continue;
        // Still there, so nothing has to be read.
        if (unused.neededBy !== undefined && there.has(unused.neededBy)) continue;
        if (unused.freeSince !== undefined && now() - unused.freeSince < FREE_FOR) continue;
        const copy = await neededBy(file, found, copies);
        if (copy !== null) await store.sent.set(file, { ...rest, unused: { since: unused.since, neededBy: copy } });
        else if (unused.freeSince === undefined) await store.sent.set(file, { ...rest, unused: { since: unused.since, freeSince: now() } });
        else ready.push([file, sent]);
      }
      if (ready.length === 0) return 0;
      // Reading can take a while, and another device may have backed up meanwhile. Then it waits for another day.
      const before = new Set(copies.map(({ id }) => id));
      if ((await google.list()).some((file) => isCopy(file) && !before.has(file.id))) return 0;
      let count = 0;
      for (const [file, sent] of ready) {
        giveWay();
        if ((await filesInUse()).has(file) || !isOurs(await google.look(sent.id), sent)) continue;
        const { unused: _unused, ...rest } = sent;
        // First, so that one that was binned is never taken to be there. Its key is kept, or nothing could open it again.
        await store.sent.set(file, { ...rest, isThere: false, binnedAt: now() });
        await google.bin(sent.id).catch(async (error: unknown) => {
          // It may have been binned all the same. If not, the next look finds it there.
          if (!(error instanceof DriveError)) throw error;
        });
        count += 1;
      }
      return count;
    },
    /** Takes what is needed after all back out of the bin, where Google keeps it for 30 days. */
    async putBack(wanted: Iterable<string>): Promise<void> {
      for (const file of wanted) {
        const sent = await store.sent.get(file);
        if (sent?.binnedAt === undefined || sent.account !== account()) continue;
        const { binnedAt: _binnedAt, ...rest } = sent;
        const found = await google.unbin(sent.id).catch((error: unknown) => {
          // One bad file mustn't stop a backup. Its key is kept, and it is sent again if it is still on the device.
          if (error instanceof DriveError && error.reason === 'refused') return 'refused' as const;
          throw error;
        });
        if (found === 'refused') continue;
        if (isOurs(found, sent)) await store.sent.set(file, { ...rest, isThere: true, sentAt: now() });
        // Gone for good, so it is sent again if it is still on the device.
        else await store.sent.remove(file);
      }
    },
  };
}
