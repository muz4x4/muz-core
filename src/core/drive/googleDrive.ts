import { addGently, createChecksum, type Timestamp } from '../domain';
import type { Viewer } from '../services';
import { PIECE, type Bytes } from '../storage';

const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOADS = 'https://www.googleapis.com/upload/drive/v3/files';
const ABOUT = 'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress),storageQuota(limit,usage)';
const FOLDER_TYPE = 'application/vnd.google-apps.folder';
const FIELDS = 'id,name,size,createdTime,modifiedTime,sha256Checksum,appProperties';
/** For `sync` files. Google's own count of the changes to a file. */
const SYNC_FIELDS = `${FIELDS},version`;
const TIMEOUT = 30_000;
/** On top of that, for a slow connection: characters a millisecond. */
const SLOWEST = 20;
/** Google's own limit for a file sent in one request is 5 MB. A bigger one goes a part at a time. */
export const MOST_AT_ONCE = PIECE + 1024;

/** Google's own limit for one of a file's properties, its name included. */
const LONGEST_PROPERTY = 124;

/** Google's answer to a part when it wants the next one. */
const GOES_ON = 308;

/** The one folder that all of Muz's apps share. Each has its own folder inside. */
export const SHARED_FOLDER = 'MUZ-APPS';

/** `files` is a folder with one device's attached files, and `file` is one of them. `sync` is what a device tells the others, and `view` the copy that other people look at, and `people` the user's own list of them. `link` is one person's own copy, which a private link opens. */
export type DriveRole = 'folder' | 'backup' | 'rollback' | 'files' | 'file' | 'sync' | 'view' | 'people' | 'link';
export interface DriveFile {
  id: string;
  name: string;
  role: DriveRole;
  deviceId: string | null;
  /** Such as `iPad`. */
  device: string;
  size: number;
  createdAt: Timestamp;
  changedAt: Timestamp;
  /** A few locked words about what is in it. */
  note: string | null;
  /** A locked word that is the same for two backups that hold the same. */
  same: string | null;
  /** The SHA-256 of what is there now, if Google says. */
  sum: string | null;
  /** How many attached files a backup uses, and how many more were still to come when it was made. */
  uses: number;
  waiting: number;
  /** How big the ones it uses are, in bytes. Null for a backup from before 0.6.1, which didn't say. */
  usesSize: number | null;
  /** For an attached file, the SHA-256 of what was sent. If `sum` differs, somebody has changed it since. */
  was: string | null;
  /** For a `sync` file, which of a device's two it is, and the name of the whole copy it goes with. */
  part: SyncPart | null;
  /** For a `link` file: who it is for, as the user typed it, and since when they can look, or can't. */
  who: string | null;
  since: Timestamp | null;
  /** For a `view` or `link` file: whether it was last sent by a device that syncs. */
  isSynced: boolean;
  /** For those too: it is empty, because nobody may look just now. */
  isPaused: boolean;
  goesWith: string | null;
  /** Goes up with every change to the file. Only for `sync` files, and null if Google doesn't say. */
  version: string | null;
}
/** Of the copy that others look at, so that Google's list can leave out everything else. */
export const shownType = (app: string): string => `application/vnd.${app}.shown`;
export type SyncPart = 'whole' | 'changes';

export type DriveProblem = 'signed-out' | 'unreachable' | 'full' | 'gone' | 'busy' | 'refused' | 'damaged' | 'not-ours';
export class DriveError extends Error {
  override name = 'DriveError';
  constructor(readonly reason: DriveProblem) {
    super(`Google Drive: ${reason}`);
  }
}

export interface NewFile {
  /** From `newId`. Known before it is sent, so a file whose answer was lost can be found again. */
  id: string;
  name: string;
  role: 'backup' | 'rollback' | 'file' | 'sync' | 'view' | 'people' | 'link';
  deviceId: string;
  device: string;
  /** Such as `application/pdf`, so that Google Drive can show it. Left out for what only the app can open. */
  type?: string;
  note?: string;
  same?: string;
  uses?: number;
  waiting?: number;
  usesSize?: number;
  was?: string;
  part?: SyncPart;
  goesWith?: string;
  isSynced?: boolean;
  /** Left out for a `link` file, it stays as it is. */
  isPaused?: boolean;
  who?: string;
  since?: Timestamp;
}
/** How far a file sent in parts has got: all there, how much of it is, or no longer known to Google. */
export type Upload = 'done' | 'over' | { at: number };

export interface GoogleDrive {
  /** Every file this app has made, newest first. */
  list(): Promise<DriveFile[]>;
  read(file: DriveFile): Promise<string>;
  /** From byte `from`, up to but not including `to`. */
  readPart(fileId: string, from: number, to: number): Promise<Bytes>;
  /** At least one. */
  newIds(count: number): Promise<string[]>;
  /** Gives it back only once Google holds exactly what was sent. One that arrived damaged goes to the bin. */
  create(file: NewFile, contents: Bytes | string, folderId: string, stop?: AbortSignal): Promise<DriveFile>;
  /** Only the `sync` files, which is the question asked most. */
  listSync(): Promise<DriveFile[]>;
  /** The least that tells whether any of those has changed, as `versionsOf` gives for a list. Null if Google doesn't say. */
  syncVersions(): Promise<string | null>;
  /** New contents for a file that is there. It holds the old or the new, never part of one. */
  replace(file: NewFile, contents: string): Promise<DriveFile>;
  /** Asks to send a file in parts. Gives the address to send them to, which lasts a week. */
  begin(file: NewFile, size: number, folderId: string): Promise<string>;
  /** `known` is how much it has said it has before, for a browser that isn't shown that again. */
  howFar(session: string, size: number, known?: number): Promise<Upload>;
  sendPart(session: string, bytes: Bytes, from: number, size: number, stop?: AbortSignal): Promise<Upload>;
  /** A file sent earlier, if all of it is there. One that arrived damaged goes to the bin, unless `mayBin` is false. `sum` is from `sha256`. */
  findWhole(fileId: string, sum: string, mayBin?: boolean): Promise<DriveFile | null>;
  /** The file as it is now. Null if it is gone, or in the bin. */
  look(fileId: string): Promise<DriveFile | null>;
  /** Whether it is still there, and not in the bin. */
  isThere(fileId: string): Promise<boolean>;
  /** The app's folder inside the shared one. Either is made if it is missing. */
  folder(files: readonly DriveFile[]): Promise<string>;
  /** The folder inside that one for the files attached on this device. */
  filesFolder(files: readonly DriveFile[], deviceId: string, device: string): Promise<string>;
  /** To the Drive bin, where Google keeps it for 30 days. */
  bin(fileId: string): Promise<void>;
  /** Out of the bin again, if it is an attached file. Gives back the file, or null if it is gone. */
  unbin(fileId: string): Promise<DriveFile | null>;
  /** The copies that other people look at. There should be one at most. */
  listViews(): Promise<DriveFile[]>;
  /** The user's own list of who may look, which nobody else gets. */
  listPeople(): Promise<DriveFile[]>;
  /** Who may look at it, without the owner. */
  viewers(fileId: string): Promise<Viewer[]>;
  /** Only ever to look. Google then refuses them any change. */
  addViewer(fileId: string, email: string): Promise<void>;
  removeViewer(fileId: string, viewerId: string): Promise<void>;
  /** The copies that private links open. */
  listLinks(): Promise<DriveFile[]>;
  /** Lets whoever has its link look, with no sign-in, or ends that. Only ever a `link` file. */
  openLink(fileId: string): Promise<void>;
  closeLink(fileId: string): Promise<void>;
  /** As `lookAtOther` and `readOther`, for a copy that a link opens. They need no sign-in. */
  lookByLink(fileId: string): Promise<{ sum: string | null } | null>;
  readByLink(fileId: string): Promise<string>;
  /** A file that another person shows, which is never changed from here. Null if Google doesn't let this user see it. */
  lookAtOther(fileId: string): Promise<{ sum: string | null; isMine: boolean; owner: string; email: string | null } | null>;
  readOther(fileId: string): Promise<string>;
  /** What other people show that the user has let this app open, on any of their devices. */
  listOthers(): Promise<{ id: string; owner: string; email: string | null }[]>;
  email(): Promise<string>;
  /** What other people see the user called. Null if Google doesn't say. */
  userName(): Promise<string | null>;
  /** For the whole Google account, in bytes. `limit` is null when there is none. */
  space(): Promise<{ limit: number | null; left: number | null }>;
}

/**
 * Only this app's own files. Google lets an app reach whatever any app of the same Google project has made, and Muz's
 * apps share one. So each file says which app it belongs to, and that is checked here before a file is read or binned,
 * and not only asked for in the search.
 */
export function createGoogleDrive(app: string, appName: string, getToken: () => string | null, linkKey?: string): GoogleDrive {
  /** Made since the app opened, so perhaps too new for a list. */
  let madeFolder: string | null = null;
  let madeFilesFolder: string | null = null;

  /** `stop` cuts it off, and so does taking too long for its size. */
  async function reach(url: string, { signal: stop, referrerPolicy = 'no-referrer', ...options }: RequestInit, size: number): Promise<Response> {
    const cut = new AbortController();
    const end = () => cut.abort();
    const timer = setTimeout(end, TIMEOUT + Math.ceil(size / SLOWEST));
    stop?.addEventListener('abort', end);
    try {
      if (stop?.aborted) throw new DriveError('unreachable');
      const response = await fetch(url, { ...options, credentials: 'omit', referrerPolicy, cache: 'no-store', signal: cut.signal });
      // Read here, so that a body which stops part way is cut off as well.
      const body = await response.arrayBuffer();
      return new Response(response.status === 204 ? null : body, { status: response.status, headers: response.headers });
    } catch {
      throw new DriveError('unreachable');
    } finally {
      clearTimeout(timer);
      stop?.removeEventListener('abort', end);
    }
  }

  async function send(url: string, options: RequestInit = {}, size = 0): Promise<Response> {
    const token = getToken();
    if (!token) throw new DriveError('signed-out');
    const response = await reach(url, { ...options, headers: { ...options.headers, Authorization: `Bearer ${token}` } }, size);
    if (response.ok) return response;
    throw new DriveError(await problemIn(response));
  }

  /** Google takes the key only from the app's own address, so it has to be told that, and no more than that. */
  async function askByLink(fileId: string, query: string): Promise<Response> {
    const response = await reach(`${FILES}/${encodeURIComponent(fileId)}?${query}&key=${encodeURIComponent(linkKey ?? '')}`, { referrerPolicy: 'strict-origin' }, 0);
    if (response.ok) return response;
    throw new DriveError(await problemIn(response));
  }

  /** The address says who may use it, so it takes no sign-in. */
  async function sendTo(session: string, range: string, bytes: Bytes | null, after: number, stop?: AbortSignal): Promise<Upload> {
    const response = await reach(session, { method: 'PUT', headers: { 'Content-Range': range }, body: bytes, ...(stop ? { signal: stop } : {}) }, bytes?.length ?? 0);
    if (response.status === GOES_ON) {
      // Such as `bytes=0-1048575`. Without it nothing has arrived, or the browser wasn't shown it. After a part, going on
      // is safe either way: Google refuses a gap, and the checksum has the last word.
      const last = /-(\d+)$/.exec(response.headers.get('Range') ?? '')?.[1];
      return { at: last === undefined ? after : Number(last) + 1 };
    }
    if (response.ok) return 'done';
    const problem = await problemIn(response);
    if (problem === 'busy' || problem === 'full') throw new DriveError(problem);
    return 'over';
  }
  const ask = async (url: string, options?: RequestInit, size?: number): Promise<Record<string, unknown>> => {
    const response = await send(url, options, size);
    try {
      return (await response.json()) as Record<string, unknown>;
    } catch {
      // The connection dropped part way.
      throw new DriveError('unreachable');
    }
  };
  const sendJson = (method: string, body: object): RequestInit => ({ method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

  // Google also lists what another person shared, once this one has picked it here. That is never a device or a backup of theirs.
  const queryFor = (owner: string, role?: DriveRole) => `appProperties has { key='app' and value='${owner}' }${role ? ` and appProperties has { key='role' and value='${role}' }` : ''} and trashed=false and 'me' in owners`;
  async function search(owner: string, role?: DriveRole, fields = FIELDS): Promise<unknown[]> {
    const found: unknown[] = [];
    let page: string | undefined;
    do {
      const query = new URLSearchParams({
        q: queryFor(owner, role),
        fields: `nextPageToken,files(${fields})`, orderBy: 'createdTime desc', pageSize: '1000', ...(page ? { pageToken: page } : {}),
      });
      const { files, nextPageToken } = await ask(`${FILES}?${query}`);
      if (!Array.isArray(files)) throw new DriveError('refused');
      found.push(...files.filter((file) => ownerOf(file) === owner));
      page = typeof nextPageToken === 'string' ? nextPageToken : undefined;
    } while (page);
    return found;
  }

  /** The file as it is now, or null if it is gone, in the bin, another app's or another person's. */
  async function lookUpRaw(fileId: string): Promise<Record<string, unknown> | null> {
    try {
      const file = await ask(`${FILES}/${encodeURIComponent(fileId)}?fields=${FIELDS},trashed,ownedByMe`);
      return file['trashed'] !== true && file['ownedByMe'] !== false && ownerOf(file) === app ? file : null;
    } catch (error) {
      if (error instanceof DriveError && error.reason === 'gone') return null;
      throw error;
    }
  }

  const lookUp = async (fileId: string): Promise<DriveFile | null> => {
    const file = await lookUpRaw(fileId);
    return file && toFile(file);
  };
  const fetchText = async (fileId: string, size = 0): Promise<string> => (await send(`${FILES}/${encodeURIComponent(fileId)}?alt=media`, {}, size)).text();

  async function readPart(fileId: string, from: number, to: number): Promise<Bytes> {
    if (to <= from) return new Uint8Array();
    const response = await send(`${FILES}/${encodeURIComponent(fileId)}?alt=media`, { headers: { Range: `bytes=${from}-${to - 1}` } }, to - from);
    const bytes = new Uint8Array(await response.arrayBuffer());
    // Whatever gives the whole file instead.
    const part = response.status === 206 ? bytes : bytes.slice(from, to);
    if (part.length !== to - from) throw new DriveError('unreachable');
    return part;
  }

  /** What is there adds up to. Google should always say. If it doesn't, the only proof is to read it back. */
  async function sumOf(file: DriveFile): Promise<string> {
    if (file.sum) return file.sum;
    const sum = createChecksum();
    for (let at = 0; at < file.size; at += PIECE) await addGently(sum, await readPart(file.id, at, Math.min(at + PIECE, file.size)));
    return sum.end();
  }

  /** So that nothing but a copy made for it can ever be shown to anyone. */
  async function checkView(fileId: string, role: DriveRole = 'view'): Promise<void> {
    const file = await lookUp(fileId);
    if (!file) throw new DriveError('gone');
    if (file.role !== role) throw new DriveError('not-ours');
  }

  async function bin(fileId: string): Promise<void> {
    const file = await lookUp(fileId);
    if (!file) return;
    if (file.role === 'folder' || file.role === 'files') throw new DriveError('not-ours');
    await ask(`${FILES}/${encodeURIComponent(fileId)}?fields=id`, sendJson('PATCH', { trashed: true }));
  }

  async function findWhole(fileId: string, sum: string, mayBin = true): Promise<DriveFile | null> {
    const file = await lookUp(fileId);
    if (!file) return null;
    if ((await sumOf(file)) === sum) return file;
    if (mayBin) await bin(fileId);
    return null;
  }

  const makeFolder = async (name: string, owner: string, parent?: string, more: Record<string, string> = {}) =>
    toFile(await ask(`${FILES}?fields=${FIELDS}`, sendJson('POST', { name, mimeType: FOLDER_TYPE, ...(parent ? { parents: [parent] } : {}), appProperties: { app: owner, role: 'folder', ...more } })));
  const describe = ({ id, name, role, deviceId, device, type, note, same, uses, waiting, usesSize, was, part, goesWith, isSynced, isPaused, who, since }: NewFile, folderId: string | null) => ({
    // Neither can be changed later.
    ...(folderId === null ? {} : { id, parents: [folderId] }), name, mimeType: type ?? 'application/octet-stream',
    appProperties: {
      app, role, device: deviceId, kind: device, ...(note && `note${note}`.length <= LONGEST_PROPERTY ? { note } : {}), ...(same ? { same } : {}),
      ...(uses ? { uses: String(uses) } : {}), ...(usesSize ? { usesSize: String(usesSize) } : {}), ...(waiting ? { waiting: String(waiting) } : {}), ...(was ? { was } : {}), ...(part ? { part } : {}), ...(goesWith ? { goesWith } : {}), ...(role === 'view' ? { synced: isSynced ? 'yes' : 'no', paused: isPaused ? 'yes' : 'no' } : {}),
      ...(role === 'link' ? { synced: isSynced ? 'yes' : 'no', ...(isPaused === undefined ? {} : { paused: isPaused ? 'yes' : 'no' }), ...(who === undefined ? {} : { who }), ...(since === undefined ? {} : { since: String(since) }) } : {}),
    },
  });

  /** Two devices can each make one at the same moment. Every device then uses the older. */
  const oldest = (files: readonly DriveFile[]) => files.filter(({ role }) => role === 'folder').sort((one, other) => one.createdAt - other.createdAt || (one.id < other.id ? -1 : 1))[0];

  /** Where a new file goes, or new contents for one that is there. */
  const placeFor = ({ id }: NewFile, folderId: string | null) => (folderId === null ? { method: 'PATCH', url: `${UPLOADS}/${encodeURIComponent(id)}` } : { method: 'POST', url: UPLOADS });

  /** With no `folderId` the file is there already. */
  async function begin(file: NewFile, size: number, folderId: string | null): Promise<string> {
    const place = placeFor(file, folderId);
    const { method, body, headers } = sendJson(place.method, describe(file, folderId));
    const response = await send(`${place.url}?uploadType=resumable&fields=${FIELDS}`, {
      method, body, headers: { ...headers, 'X-Upload-Content-Type': file.type ?? 'application/octet-stream', 'X-Upload-Content-Length': String(size) },
    } as RequestInit);
    const session = response.headers.get('Location');
    if (!session?.startsWith(`${place.url}?`)) throw new DriveError('refused');
    return session;
  }
  /** Google answers for an address it has forgotten in a way that the browser takes for no connection at all. */
  async function howFar(session: string, size: number, known = 0): Promise<Upload> {
    const look = () => sendTo(session, `bytes */${size}`, null, known);
    const isUnreachable = (error: unknown) => error instanceof DriveError && error.reason === 'unreachable';
    try {
      return await look();
    } catch (error) {
      if (!isUnreachable(error)) throw error;
    }
    // Throws if there really is no connection. If there is one, it is asked once more, as a cut can be short.
    await ask(ABOUT);
    return look().catch((error: unknown) => {
      if (isUnreachable(error)) return 'over';
      throw error;
    });
  }
  const sendPart = (session: string, bytes: Bytes, from: number, size: number, stop?: AbortSignal) => sendTo(session, `bytes ${from}-${from + bytes.length - 1}/${size}`, bytes, from + bytes.length, stop);

  /** From memory, so if the app closes it starts again. An attached file doesn't: that is read from the device. */
  async function createInParts(file: NewFile, bytes: Bytes, folderId: string | null, stop?: AbortSignal): Promise<DriveFile> {
    const session = await begin(file, bytes.length, folderId);
    let far: Upload = { at: 0 };
    for (let failures = 0; far !== 'done'; ) {
      if (far === 'over' || far.at >= bytes.length) throw new DriveError('busy');
      const { at }: { at: number } = far;
      far = await sendPart(session, bytes.slice(at, at + PIECE), at, bytes.length, stop).catch((error: unknown) => {
        failures += 1;
        if (failures > 3 || stop?.aborted || !(error instanceof DriveError) || error.reason === 'full') throw error;
        return howFar(session, bytes.length, at);
      });
    }
    const whole = await findWhole(file.id, await sha256(bytes), folderId !== null);
    if (!whole) throw new DriveError('damaged');
    return whole;
  }

  async function folder(files: readonly DriveFile[]): Promise<string> {
    const mine = oldest(files)?.id ?? (madeFolder && (await lookUp(madeFolder))?.id);
    if (mine) return mine;
    const shared = oldest((await search(SHARED_FOLDER)).map(toFile)) ?? (await makeFolder(SHARED_FOLDER, SHARED_FOLDER));
    madeFolder = (await makeFolder(appName, app, shared.id)).id;
    return madeFolder;
  }

  async function create(file: NewFile, contents: Bytes | string, folderId: string | null, stop?: AbortSignal): Promise<DriveFile> {
    const bytes = typeof contents === 'string' ? new TextEncoder().encode(contents) : contents;
    if (bytes.length > MOST_AT_ONCE) return createInParts(file, bytes, folderId, stop);
    const { method, url } = placeFor(file, folderId);
    const edge = `part-${crypto.randomUUID()}`;
    const type = file.type ?? 'application/octet-stream';
    const words = new TextEncoder();
    const before = words.encode(`--${edge}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(describe(file, folderId))}\r\n--${edge}\r\nContent-Type: ${type}\r\n\r\n`);
    const after = words.encode(`\r\n--${edge}--`);
    const body = new Uint8Array(before.length + bytes.length + after.length);
    body.set(before);
    body.set(bytes, before.length);
    body.set(after, before.length + bytes.length);
    const made = await ask(`${url}?uploadType=multipart&fields=${FIELDS}`, { method, body, headers: { 'Content-Type': `multipart/related; boundary=${edge}` }, ...(stop ? { signal: stop } : {}) }, body.length);
    const sum = await sha256(bytes);
    const whole = made['sha256Checksum'] === sum ? toFile(made) : await findWhole(file.id, sum, folderId !== null);
    if (!whole) throw new DriveError('damaged');
    return whole;
  }

  return {
    list: async () => (await search(app)).map(toFile).sort((one, other) => other.createdAt - one.createdAt),
    async read(file) {
      if (!(await lookUp(file.id))) throw new DriveError('gone');
      return fetchText(file.id, file.size);
    },
    readPart,
    async newIds(count) {
      const { ids } = await ask(`${FILES}/generateIds?count=${count}&space=drive&fields=ids`);
      if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => typeof id === 'string')) throw new DriveError('refused');
      return ids;
    },
    findWhole,
    look: lookUp,
    isThere: async (fileId) => (await lookUp(fileId)) !== null,
    listSync: async () => (await search(app, 'sync', SYNC_FIELDS)).map(toFile),
    async syncVersions() {
      // The address is the same each time, so that the browser needn't ask Google first whether it may.
      const { files } = await ask(`${FILES}?${new URLSearchParams({ q: queryFor(app, 'sync'), fields: 'files(id,version)' })}`);
      if (!Array.isArray(files)) throw new DriveError('refused');
      return versionsOf(files.map((file) => ({ id: String((file as { id?: unknown }).id), version: versionOf(file) })));
    },
    create,
    async replace(file, contents) {
      if (!(await lookUp(file.id))) throw new DriveError('gone');
      return create(file, contents, null);
    },
    begin,
    howFar,
    sendPart,
    folder,
    async filesFolder(files, deviceId, device) {
      const own = files.filter((file) => file.role === 'files' && file.deviceId === deviceId).at(-1)?.id ?? (madeFilesFolder && (await lookUp(madeFilesFolder))?.id);
      madeFilesFolder = own || (await makeFolder(`Files from ${device || 'a device'}`, app, await folder(files), { role: 'files', device: deviceId, kind: device })).id;
      return madeFilesFolder;
    },
    bin,
    async unbin(fileId) {
      const address = `${FILES}/${encodeURIComponent(fileId)}?fields=${FIELDS},trashed,ownedByMe`;
      try {
        const file = await ask(address);
        if (ownerOf(file) !== app || file['ownedByMe'] === false || toFile(file).role !== 'file') return null;
        if (file['trashed'] !== true) return toFile(file);
        const back = await ask(address, sendJson('PATCH', { trashed: false }));
        // Such as when its folder is in the bin.
        if (back['trashed'] === true) throw new DriveError('refused');
        return toFile(back);
      } catch (error) {
        if (error instanceof DriveError && error.reason === 'gone') return null;
        throw error;
      }
    },
    listViews: async () => (await search(app, 'view')).map(toFile),
    listPeople: async () => (await search(app, 'people')).map(toFile),
    async viewers(fileId) {
      await checkView(fileId);
      const found: { id: string; emailAddress?: string; displayName?: string; role: string }[] = [];
      let page = '';
      do {
        // Google gives 100 at a time.
        const { permissions, nextPageToken } = await ask(`${FILES}/${encodeURIComponent(fileId)}/permissions?pageSize=100&fields=nextPageToken,permissions(id,emailAddress,displayName,role)${page && `&pageToken=${encodeURIComponent(page)}`}`);
        if (!Array.isArray(permissions)) throw new DriveError('refused');
        found.push(...permissions as typeof found);
        page = typeof nextPageToken === 'string' ? nextPageToken : '';
      } while (page !== '');
      return found.filter(({ role }) => role !== 'owner').map(({ id, emailAddress, displayName }) => ({ id, email: emailAddress ?? 'Someone', name: displayName || null }));
    },
    async addViewer(fileId, email) {
      await checkView(fileId);
      await ask(`${FILES}/${encodeURIComponent(fileId)}/permissions?sendNotificationEmail=false&fields=id`, sendJson('POST', { type: 'user', role: 'reader', emailAddress: email }));
    },
    async removeViewer(fileId, viewerId) {
      await checkView(fileId);
      await send(`${FILES}/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(viewerId)}`, { method: 'DELETE' }).catch((error: unknown) => {
        if (!(error instanceof DriveError) || error.reason !== 'gone') throw error;
      });
    },
    listLinks: async () => (await search(app, 'link')).map(toFile),
    async openLink(fileId) {
      await checkView(fileId, 'link');
      await ask(`${FILES}/${encodeURIComponent(fileId)}/permissions?fields=id`, sendJson('POST', { type: 'anyone', role: 'reader', allowFileDiscovery: false }));
    },
    async closeLink(fileId) {
      await checkView(fileId, 'link');
      await send(`${FILES}/${encodeURIComponent(fileId)}/permissions/anyoneWithLink`, { method: 'DELETE' }).catch((error: unknown) => {
        if (!(error instanceof DriveError) || error.reason !== 'gone') throw error;
      });
    },
    async lookByLink(fileId) {
      try {
        // Without a sign-in Google leaves out the SHA-256.
        const file = (await (await askByLink(fileId, 'fields=md5Checksum,trashed')).json()) as Record<string, unknown>;
        return file['trashed'] === true ? null : { sum: typeof file['md5Checksum'] === 'string' ? file['md5Checksum'] : null };
      } catch (error) {
        if (error instanceof DriveError && error.reason === 'gone') return null;
        throw error;
      }
    },
    readByLink: async (fileId) => (await askByLink(fileId, 'alt=media')).text(),
    async lookAtOther(fileId) {
      try {
        const file = await ask(`${FILES}/${encodeURIComponent(fileId)}?fields=sha256Checksum,trashed,ownedByMe,owners(displayName,emailAddress)`);
        if (file['trashed'] === true) return null;
        return { sum: typeof file['sha256Checksum'] === 'string' ? file['sha256Checksum'] : null, isMine: file['ownedByMe'] === true, ...whoOwns(file) };
      } catch (error) {
        if (error instanceof DriveError && error.reason === 'gone') return null;
        throw error;
      }
    },
    readOther: (fileId) => fetchText(fileId),
    async listOthers() {
      const query = new URLSearchParams({ q: `mimeType='${shownType(app)}' and not 'me' in owners and trashed=false`, fields: 'files(id,owners(displayName,emailAddress))', orderBy: 'createdTime desc', pageSize: '1000' });
      const { files } = await ask(`${FILES}?${query}`);
      if (!Array.isArray(files)) throw new DriveError('refused');
      return files.map((file: { id: string }) => ({ id: file.id, ...whoOwns(file) }));
    },
    async email() {
      const { user } = await ask(ABOUT);
      const address = (user as { emailAddress?: unknown } | undefined)?.emailAddress;
      if (typeof address !== 'string' || address === '') throw new DriveError('refused');
      return address;
    },
    async userName() {
      const { displayName } = ((await ask(ABOUT))['user'] ?? {}) as { displayName?: unknown };
      return typeof displayName === 'string' && displayName.trim() !== '' ? displayName.trim() : null;
    },
    async space() {
      const { limit, usage } = ((await ask(ABOUT))['storageQuota'] ?? {}) as { limit?: unknown; usage?: unknown };
      const [most, used] = [Number(limit), Number(usage)];
      return limit === undefined || !Number.isFinite(most) || !Number.isFinite(used) ? { limit: null, left: null } : { limit: most, left: Math.max(0, most - used) };
    },
  };
}

function whoOwns(file: object): { owner: string; email: string | null } {
  const [owner] = ((file as { owners?: unknown }).owners ?? []) as { displayName?: string; emailAddress?: string }[];
  return { owner: owner?.displayName || owner?.emailAddress || 'Someone', email: owner?.emailAddress ?? null };
}
const propertiesOf = (file: unknown) => ((file as { appProperties?: Record<string, string> } | null)?.appProperties ?? {});
/** Google gives a number as text. */
const versionOf = (file: unknown): string | null => {
  const { version } = file as { version?: unknown };
  return typeof version === 'string' || typeof version === 'number' ? String(version) : null;
};
/** The same for two lists in which nothing has changed. */
export const versionsOf = (files: readonly Pick<DriveFile, 'id' | 'version'>[]): string | null =>
  files.some(({ version }) => version === null) ? null : files.map(({ id, version }) => `${id} ${version}`).sort().join('\n');
const ownerOf = (file: unknown): string | undefined => propertiesOf(file)['app'];

function toFile(file: unknown): DriveFile {
  const { id, name, size, createdTime, modifiedTime, sha256Checksum } = file as Record<string, unknown>;
  const { role, device, kind, note, same, uses, waiting, usesSize, was, part, goesWith, synced, paused, who, since } = propertiesOf(file);
  return {
    id: String(id), name: String(name), role: role as DriveRole, deviceId: device ?? null, device: kind ?? '',
    size: Number(size) || 0, createdAt: Date.parse(String(createdTime)) || 0, note: note ?? null, same: same ?? null,
    sum: typeof sha256Checksum === 'string' ? sha256Checksum : null, uses: Number(uses) || 0, waiting: Number(waiting) || 0, usesSize: Number(usesSize) || null, was: was ?? null,
    changedAt: Date.parse(String(modifiedTime)) || 0, part: part === 'whole' || part === 'changes' ? part : null, goesWith: goesWith ?? null, version: versionOf(file), isSynced: synced === 'yes', isPaused: paused === 'yes', who: who ?? null, since: Number(since) || null,
  };
}

export async function sha256(contents: string | Bytes): Promise<string> {
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', typeof contents === 'string' ? new TextEncoder().encode(contents) : contents));
  return [...sum].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function problemIn(response: Response): Promise<DriveProblem> {
  if (response.status === 401) return 'signed-out';
  if (response.status === 404 || response.status === 410) return 'gone';
  const why = await response.text().catch(() => '');
  if (why.includes('storageQuotaExceeded')) return 'full';
  return response.status === 429 || response.status >= 500 || /rateLimitExceeded|automated queries/i.test(why) ? 'busy' : 'refused';
}
