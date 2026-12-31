import type { Timestamp } from '../domain';

const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOADS = 'https://www.googleapis.com/upload/drive/v3/files';
const ABOUT = 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress),storageQuota(limit,usage)';
const FOLDER_TYPE = 'application/vnd.google-apps.folder';
const FIELDS = 'id,name,size,createdTime,sha256Checksum,appProperties';
const TIMEOUT = 30_000;
/** On top of that, for a slow connection: characters a millisecond. */
const SLOWEST = 20;
/** Google's own limit for a file sent in one request. A bigger one needs another way of sending, which isn't built. */
const BIGGEST = 5 * 1024 * 1024;

/** Google's own limit for one of a file's properties, its name included. */
const LONGEST_PROPERTY = 124;

/** The one folder that all of Muz's apps share. Each has its own folder inside. */
export const SHARED_FOLDER = 'MUZ-APPS';

export type DriveRole = 'folder' | 'backup' | 'rollback';
export interface DriveFile {
  id: string;
  name: string;
  role: DriveRole;
  deviceId: string | null;
  /** Such as `iPad`. */
  device: string;
  size: number;
  createdAt: Timestamp;
  /** A few locked words about what is in it. */
  note: string | null;
}

export type DriveProblem = 'signed-out' | 'unreachable' | 'full' | 'gone' | 'busy' | 'refused' | 'damaged' | 'too-big' | 'not-ours';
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
  role: Exclude<DriveRole, 'folder'>;
  deviceId: string;
  device: string;
  text: string;
  note?: string;
}

export interface GoogleDrive {
  /** Every file this app has made, newest first. */
  list(): Promise<DriveFile[]>;
  read(file: DriveFile): Promise<string>;
  newId(): Promise<string>;
  /** Gives it back only once Google holds exactly what was sent. One that arrived damaged goes to the bin. */
  create(file: NewFile, folderId: string): Promise<DriveFile>;
  /** A file sent earlier, if all of it is there. One that arrived damaged goes to the bin. `sum` is from `sha256`. */
  findWhole(fileId: string, sum: string): Promise<DriveFile | null>;
  /** The file as it is now. Null if it is gone, or in the bin. */
  look(fileId: string): Promise<DriveFile | null>;
  /** Whether it is still there, and not in the bin. */
  isThere(fileId: string): Promise<boolean>;
  /** The app's folder inside the shared one. Either is made if it is missing. */
  folder(files: readonly DriveFile[]): Promise<string>;
  /** To the Drive bin, where Google keeps it for 30 days. */
  bin(fileId: string): Promise<void>;
  email(): Promise<string>;
  /** For the whole Google account, in bytes. `limit` is null when there is none. */
  space(): Promise<{ limit: number | null; left: number | null }>;
}

/**
 * Only this app's own files. Google lets an app reach whatever any app of the same Google project has made, and Muz's
 * apps share one. So each file says which app it belongs to, and that is checked here before a file is read or binned,
 * and not only asked for in the search.
 */
export function createGoogleDrive(app: string, appName: string, getToken: () => string | null): GoogleDrive {
  /** Made since the app opened, so perhaps too new for a list. */
  let madeFolder: string | null = null;

  async function send(url: string, options: RequestInit = {}, size = 0): Promise<Response> {
    const token = getToken();
    if (!token) throw new DriveError('signed-out');
    let response: Response;
    try {
      response = await fetch(url, {
        ...options,
        headers: { ...options.headers, Authorization: `Bearer ${token}` },
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        signal: AbortSignal.timeout(TIMEOUT + Math.ceil(size / SLOWEST)),
      });
    } catch {
      throw new DriveError('unreachable');
    }
    if (response.ok) return response;
    throw new DriveError(await problemIn(response));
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

  async function search(owner: string): Promise<unknown[]> {
    const found: unknown[] = [];
    let page: string | undefined;
    do {
      const query = new URLSearchParams({
        q: `appProperties has { key='app' and value='${owner}' } and trashed=false`,
        fields: `nextPageToken,files(${FIELDS})`, orderBy: 'createdTime desc', pageSize: '1000', ...(page ? { pageToken: page } : {}),
      });
      const { files, nextPageToken } = await ask(`${FILES}?${query}`);
      if (!Array.isArray(files)) throw new DriveError('refused');
      found.push(...files.filter((file) => ownerOf(file) === owner));
      page = typeof nextPageToken === 'string' ? nextPageToken : undefined;
    } while (page);
    return found;
  }

  /** The file as it is now, or null if it is gone, in the bin or another app's. */
  async function lookUpRaw(fileId: string): Promise<Record<string, unknown> | null> {
    try {
      const file = await ask(`${FILES}/${encodeURIComponent(fileId)}?fields=${FIELDS},trashed`);
      return file['trashed'] !== true && ownerOf(file) === app ? file : null;
    } catch (error) {
      if (error instanceof DriveError && error.reason === 'gone') return null;
      throw error;
    }
  }

  const lookUp = async (fileId: string): Promise<DriveFile | null> => {
    const file = await lookUpRaw(fileId);
    return file && toFile(file);
  };
  const fetchText = async (fileId: string, size = 0): Promise<string> =>
    (await send(`${FILES}/${encodeURIComponent(fileId)}?alt=media`, {}, size)).text().catch(() => { throw new DriveError('unreachable'); });

  async function bin(fileId: string): Promise<void> {
    const file = await lookUp(fileId);
    if (!file) return;
    if (file.role === 'folder') throw new DriveError('not-ours');
    await ask(`${FILES}/${encodeURIComponent(fileId)}?fields=id`, sendJson('PATCH', { trashed: true }));
  }

  async function findWhole(fileId: string, sum: string): Promise<DriveFile | null> {
    const file = await lookUpRaw(fileId);
    if (!file) return null;
    // Google should always say what it adds up to. If it doesn't, the only proof is to read it back.
    const there = typeof file['sha256Checksum'] === 'string' ? file['sha256Checksum'] : await sha256(await fetchText(fileId, Number(file['size']) || 0));
    if (there === sum) return toFile(file);
    await bin(fileId);
    return null;
  }

  const makeFolder = async (name: string, owner: string, parent?: string) =>
    toFile(await ask(`${FILES}?fields=${FIELDS}`, sendJson('POST', { name, mimeType: FOLDER_TYPE, ...(parent ? { parents: [parent] } : {}), appProperties: { app: owner, role: 'folder' } })));

  /** Two devices can each make one at the same moment. Every device then uses the older. */
  const oldest = (files: readonly DriveFile[]) => files.filter(({ role }) => role === 'folder').sort((one, other) => one.createdAt - other.createdAt || (one.id < other.id ? -1 : 1))[0];

  return {
    list: async () => (await search(app)).map(toFile).sort((one, other) => other.createdAt - one.createdAt),
    async read(file) {
      if (!(await lookUp(file.id))) throw new DriveError('gone');
      return fetchText(file.id, file.size);
    },
    async newId() {
      const { ids } = await ask(`${FILES}/generateIds?count=1&space=drive&fields=ids`);
      const id: unknown = Array.isArray(ids) ? ids[0] : undefined;
      if (typeof id !== 'string') throw new DriveError('refused');
      return id;
    },
    findWhole,
    look: lookUp,
    isThere: async (fileId) => (await lookUp(fileId)) !== null,
    async create({ id, name, role, deviceId, device, text, note }, folderId) {
      if (new TextEncoder().encode(text).length > BIGGEST) throw new DriveError('too-big');
      const details = { id, name, parents: [folderId], mimeType: 'application/octet-stream', appProperties: { app, role, device: deviceId, kind: device, ...(note && `note${note}`.length <= LONGEST_PROPERTY ? { note } : {}) } };
      const edge = `part-${crypto.randomUUID()}`;
      const body = [
        `--${edge}`, 'Content-Type: application/json; charset=UTF-8', '', JSON.stringify(details),
        `--${edge}`, 'Content-Type: application/octet-stream', '', text, `--${edge}--`,
      ].join('\r\n');
      const made = await ask(`${UPLOADS}?uploadType=multipart&fields=${FIELDS}`, { method: 'POST', body, headers: { 'Content-Type': `multipart/related; boundary=${edge}` } }, body.length);
      const sum = await sha256(text);
      const whole = made['sha256Checksum'] === sum ? toFile(made) : await findWhole(id, sum);
      if (!whole) throw new DriveError('damaged');
      return whole;
    },
    async folder(files) {
      const mine = oldest(files)?.id ?? (madeFolder && (await lookUp(madeFolder))?.id);
      if (mine) return mine;
      const shared = oldest((await search(SHARED_FOLDER)).map(toFile)) ?? (await makeFolder(SHARED_FOLDER, SHARED_FOLDER));
      madeFolder = (await makeFolder(appName, app, shared.id)).id;
      return madeFolder;
    },
    bin,
    async email() {
      const { user } = await ask(ABOUT);
      const address = (user as { emailAddress?: unknown } | undefined)?.emailAddress;
      if (typeof address !== 'string' || address === '') throw new DriveError('refused');
      return address;
    },
    async space() {
      const { limit, usage } = ((await ask(ABOUT))['storageQuota'] ?? {}) as { limit?: unknown; usage?: unknown };
      const [most, used] = [Number(limit), Number(usage)];
      return limit === undefined || !Number.isFinite(most) || !Number.isFinite(used) ? { limit: null, left: null } : { limit: most, left: Math.max(0, most - used) };
    },
  };
}

const propertiesOf = (file: unknown) => ((file as { appProperties?: Record<string, string> } | null)?.appProperties ?? {});
const ownerOf = (file: unknown): string | undefined => propertiesOf(file)['app'];

function toFile(file: unknown): DriveFile {
  const { id, name, size, createdTime } = file as Record<string, unknown>;
  const { role, device, kind, note } = propertiesOf(file);
  return {
    id: String(id), name: String(name), role: role as DriveRole, deviceId: device ?? null, device: kind ?? '',
    size: Number(size) || 0, createdAt: Date.parse(String(createdTime)) || 0, note: note ?? null,
  };
}

export async function sha256(text: string): Promise<string> {
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...sum].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function problemIn(response: Response): Promise<DriveProblem> {
  if (response.status === 401) return 'signed-out';
  if (response.status === 404) return 'gone';
  const why = await response.text().catch(() => '');
  if (why.includes('storageQuotaExceeded')) return 'full';
  return response.status === 429 || response.status >= 500 || /rateLimitExceeded/i.test(why) ? 'busy' : 'refused';
}
