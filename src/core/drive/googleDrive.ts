import type { Timestamp } from '../domain';

const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOADS = 'https://www.googleapis.com/upload/drive/v3/files';
const ABOUT = 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)';
const FOLDER_TYPE = 'application/vnd.google-apps.folder';
const FIELDS = 'id,name,size,createdTime,sha256Checksum,appProperties';
const TIMEOUT = 30_000;
/** On top of that, for a slow connection: characters a millisecond. */
const SLOWEST = 20;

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
  isAutomatic: boolean;
  size: number;
  createdAt: Timestamp;
}

export type DriveProblem = 'signed-out' | 'unreachable' | 'full' | 'gone' | 'busy' | 'refused' | 'damaged' | 'not-ours';
export class DriveError extends Error {
  override name = 'DriveError';
  constructor(readonly reason: DriveProblem) {
    super(`Google Drive: ${reason}`);
  }
}

export interface NewFile {
  name: string;
  role: Exclude<DriveRole, 'folder'>;
  deviceId: string;
  device: string;
  isAutomatic?: boolean;
  text: string;
}

export interface GoogleDrive {
  /** Every file this app has made, newest first. */
  list(): Promise<DriveFile[]>;
  read(file: DriveFile): Promise<string>;
  /** Gives it back only once Google holds exactly what was sent. */
  create(file: NewFile, folderId: string): Promise<DriveFile>;
  /** The app's folder inside the shared one. Either is made if it is missing. */
  folder(files: readonly DriveFile[]): Promise<string>;
  /** To the Drive bin, where Google keeps it for 30 days. */
  bin(fileId: string): Promise<void>;
  email(): Promise<string>;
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
  async function lookUp(fileId: string, owner: string): Promise<DriveFile | null> {
    try {
      const file = await ask(`${FILES}/${encodeURIComponent(fileId)}?fields=${FIELDS},trashed`);
      return file['trashed'] !== true && ownerOf(file) === owner ? toFile(file) : null;
    } catch (error) {
      if (error instanceof DriveError && error.reason === 'gone') return null;
      throw error;
    }
  }

  const makeFolder = async (name: string, owner: string, parent?: string) =>
    toFile(await ask(`${FILES}?fields=${FIELDS}`, sendJson('POST', { name, mimeType: FOLDER_TYPE, ...(parent ? { parents: [parent] } : {}), appProperties: { app: owner, role: 'folder' } })));

  /** Two devices can each make one at the same moment. Every device then uses the older. */
  const oldest = (files: readonly DriveFile[]) => files.filter(({ role }) => role === 'folder').sort((one, other) => one.createdAt - other.createdAt || (one.id < other.id ? -1 : 1))[0];

  return {
    list: async () => (await search(app)).map(toFile).sort((one, other) => other.createdAt - one.createdAt),
    async read(file) {
      if (!(await lookUp(file.id, app))) throw new DriveError('gone');
      const response = await send(`${FILES}/${encodeURIComponent(file.id)}?alt=media`, {}, file.size);
      return response.text().catch(() => { throw new DriveError('unreachable'); });
    },
    async create({ name, role, deviceId, device, isAutomatic, text }, folderId) {
      const details = { name, parents: [folderId], mimeType: 'application/octet-stream', appProperties: { app, role, device: deviceId, kind: device, ...(isAutomatic ? { automatic: 'yes' } : {}) } };
      const edge = `part-${crypto.randomUUID()}`;
      const body = [
        `--${edge}`, 'Content-Type: application/json; charset=UTF-8', '', JSON.stringify(details),
        `--${edge}`, 'Content-Type: application/octet-stream', '', text, `--${edge}--`,
      ].join('\r\n');
      const made = await ask(`${UPLOADS}?uploadType=multipart&fields=${FIELDS}`, { method: 'POST', body, headers: { 'Content-Type': `multipart/related; boundary=${edge}` } }, body.length);
      if (made['sha256Checksum'] !== (await sha256(text))) throw new DriveError('damaged');
      return toFile(made);
    },
    async folder(files) {
      const mine = oldest(files)?.id ?? (madeFolder && (await lookUp(madeFolder, app))?.id);
      if (mine) return mine;
      const shared = oldest((await search(SHARED_FOLDER)).map(toFile)) ?? (await makeFolder(SHARED_FOLDER, SHARED_FOLDER));
      madeFolder = (await makeFolder(appName, app, shared.id)).id;
      return madeFolder;
    },
    async bin(fileId) {
      const file = await lookUp(fileId, app);
      if (!file) return;
      if (file.role === 'folder') throw new DriveError('not-ours');
      await ask(`${FILES}/${encodeURIComponent(fileId)}?fields=id`, sendJson('PATCH', { trashed: true }));
    },
    async email() {
      const { user } = await ask(ABOUT);
      const address = (user as { emailAddress?: unknown } | undefined)?.emailAddress;
      if (typeof address !== 'string' || address === '') throw new DriveError('refused');
      return address;
    },
  };
}

const propertiesOf = (file: unknown) => ((file as { appProperties?: Record<string, string> } | null)?.appProperties ?? {});
const ownerOf = (file: unknown): string | undefined => propertiesOf(file)['app'];

function toFile(file: unknown): DriveFile {
  const { id, name, size, createdTime } = file as Record<string, unknown>;
  const { role, device, kind, automatic } = propertiesOf(file);
  return {
    id: String(id), name: String(name), role: role as DriveRole, deviceId: device ?? null, device: kind ?? '', isAutomatic: automatic === 'yes',
    size: Number(size) || 0, createdAt: Date.parse(String(createdTime)) || 0,
  };
}

async function sha256(text: string): Promise<string> {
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
