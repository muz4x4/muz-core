import { createHash } from 'node:crypto';

/** What Google calls the permission of whoever has the link. */
const ANYONE = 'anyoneWithLink';

/** One file in the pretend Drive. */
export interface PretendFile {
  id: string;
  name: string;
  mimeType: string;
  parents: string[];
  appProperties: Record<string, string>;
  createdTime: string;
  modifiedTime: string;
  trashed: boolean;
  /** False for what another person shared. */
  ownedByMe: boolean;
  /** Who else may look at it. `id` is the permission's. */
  viewers: { id: string; email: string }[];
  /** For another person's file. */
  ownerName?: string;
  ownerEmail?: string;
  text: string;
  /** What is in it. `text` is the same, read as words. */
  bytes: Buffer;
}
export interface PretendAnswer {
  status: number;
  body: string | Buffer;
  headers?: Record<string, string>;
}

/** Answers as Google Drive does, as far as the app asks. For the tests only, and no proof of the real one. */
export function createPretendGoogle(email = 'made-up') {
  const files = new Map<string, PretendFile>();
  const tokens = new Set(['good-pass']);
  /** Other people, by their pass. They see only what was shown to them and then picked. */
  const others = new Map<string, { email: string; picked: Set<string> }>();
  /** Files on their way in parts. */
  const sessions = new Map<string, { wanted: Partial<PretendFile>; into?: PretendFile; size: number; arrived: Buffer }>();
  let count = 0;
  let given = 0;
  /** What is in a binned folder is binned with it. */
  const binInside = (folder: string) => {
    for (const file of files.values()) {
      if (!file.parents.includes(folder) || file.trashed) continue;
      file.trashed = true;
      binInside(file.id);
    }
  };
  let clock = Date.parse('2026-01-02T00:00:00Z');
  function readUpload(url: URL, bytes: Buffer) {
    const isInParts = url.searchParams.get('uploadType') === 'resumable';
    // Read as single bytes, so that places in the text are places in the file.
    const [, details = '', contents = ''] = isInParts ? ['', `\r\n\r\n${bytes.toString('latin1')}`] : bytes.toString('latin1').split(/--part-[\w-]+/);
    const wanted = JSON.parse(Buffer.from(details.slice(details.indexOf('\r\n\r\n')), 'latin1').toString()) as Partial<PretendFile>;
    return { isInParts, wanted, data: Buffer.from(contents.slice(contents.indexOf('\r\n\r\n') + 4, -2), 'latin1') };
  }
  function beginParts(wanted: Partial<PretendFile>, headers: Record<string, string>, into?: PretendFile): PretendAnswer {
    const name = `session-${sessions.size + 1}`;
    sessions.set(name, { wanted, size: Number(headers['x-upload-content-length']), arrived: Buffer.alloc(0), ...(into ? { into } : {}) });
    return { status: 200, body: '', headers: { Location: `https://www.googleapis.com/upload/drive/v3/files${into ? `/${into.id}` : ''}?uploadType=resumable&upload_id=${name}` } };
  }
  const ownerOf = (file: PretendFile) => ({ displayName: file.ownerName ?? 'Made-up Owner', emailAddress: file.ownerEmail ?? google.email });
  const google = {
    files,
    tokens,
    others,
    sessions,
    email,
    /** Every request, such as `GET /drive/v3/files`. */
    asked: [] as string[],
    /** Answers this instead, while it is set. `drop` cuts the connection. */
    fault: null as null | 'drop' | { status: number; body: string },
    /** Keeps this many files, but cuts the connection before saying so. */
    loseAnswers: 0,
    /** Room in the whole account. Null has no limit. */
    quota: { limit: '16106127360', usage: '1000000000' } as { limit?: string; usage: string },
    /** Leaves out of its list whatever was made less than this long ago. */
    listsAfter: 0,
    /** Keeps the browser from seeing how much of a file has arrived. */
    hidesRange: false,
    /** Leaves out what a file adds up to. */
    hidesSums: false,
    /** Changes what arrives, as a poor connection could. */
    garble: (text: string) => text,
    /** Cuts the connection in the middle of this many parts. Half of each has arrived by then. */
    cutParts: 0,
    /** The most bytes that came in one request. */
    biggest: 0,
    /** Time passes for Google. */
    skip(time: number) { clock += time; },
    put(file: Partial<PretendFile>): PretendFile {
      count += 1;
      clock += 60_000;
      const made = { id: `file-${count}`, name: 'Made up', mimeType: 'application/octet-stream', parents: [], appProperties: {}, createdTime: new Date(clock).toISOString(), modifiedTime: new Date(clock).toISOString(), trashed: false, ownedByMe: true, viewers: [], bytes: Buffer.from(file.text ?? ''), ...file } as PretendFile;
      Object.defineProperty(made, 'text', { get: () => made.bytes.toString(), set: (text: string) => { made.bytes = Buffer.from(text); }, enumerable: true });
      files.set(made.id, made);
      return made;
    },
    /** New contents for a file that is there. */
    change(file: PretendFile, wanted: Partial<PretendFile>, bytes: Buffer): PretendFile {
      clock += 1000;
      file.bytes = google.spoil(bytes);
      file.modifiedTime = new Date(clock).toISOString();
      return Object.assign(file, { ...wanted, appProperties: { ...file.appProperties, ...wanted.appProperties } });
    },
    in: (app: string, role: string) => [...files.values()].filter((file) => !file.trashed && file.appProperties['app'] === app && file.appProperties['role'] === role),

    /** Null cuts the connection. */
    answer(address: string, method = 'GET', token = '', sent: string | Buffer = '', headers: Record<string, string> = {}): PretendAnswer | null {
      const bytes = Buffer.from(sent);
      const body = bytes.toString();
      google.biggest = Math.max(google.biggest, bytes.length);
      const url = new URL(address);
      google.asked.push(`${method} ${url.pathname}${url.searchParams.get('fields') === 'files(id,version)' ? ' versions' : ''}`);
      if (google.fault === 'drop') return null;
      if (url.pathname === '/generate_204') return { status: 204, body: '' };
      if (google.fault) return google.fault;
      const session = url.searchParams.get('upload_id');
      if (session) return google.takePart(session, headers['content-range'] ?? '', bytes);
      const other = others.get(token);
      if (other) return google.answerOther(other, url, method);
      if (token === '' && url.searchParams.get('key')) return google.answerByLink(url, method);
      if (!tokens.has(token)) return { status: 401, body: '{}' };
      const reply = (value: unknown) => ({ status: 200, body: JSON.stringify(value) });
      if (url.pathname === '/drive/v3/about') return reply({ user: { displayName: 'Made-up Owner', emailAddress: google.email }, storageQuota: google.quota });
      const [, isUpload, id] = /^\/(upload\/)?drive\/v3\/files(?:\/([^/]+))?$/.exec(url.pathname) ?? [];
      const [, shownFile, viewer] = /^\/drive\/v3\/files\/([^/]+)\/permissions(?:\/([^/]+))?$/.exec(url.pathname) ?? [];
      if (shownFile) {
        const file = files.get(shownFile);
        if (!file) return { status: 404, body: '{}' };
        if (method === 'POST') {
          const { emailAddress = '', role, type } = JSON.parse(body) as { emailAddress?: string; role: string; type: string };
          if (type === 'anyone' && role === 'reader') {
            file.viewers = [...file.viewers.filter(({ id }) => id !== ANYONE), { id: ANYONE, email: '' }];
            return reply({ id: ANYONE });
          }
          if (role !== 'reader' || emailAddress.startsWith('nobody')) return { status: 400, body: '{"error":{"errors":[{"reason":"invalidSharingRequest"}]}}' };
          file.viewers = [...file.viewers.filter(({ email }) => email !== emailAddress), { id: `viewer-${(given += 1)}`, email: emailAddress }];
          return reply({ id: file.viewers.at(-1)?.id });
        }
        if (method === 'DELETE') {
          file.viewers = file.viewers.filter(({ id }) => id !== viewer);
          return { status: 204, body: '' };
        }
        const all = [{ id: 'own', emailAddress: google.email, role: 'owner' }, ...file.viewers.map(({ id, email }) => ({ id, emailAddress: email, role: 'reader' }))];
        const from = Number(url.searchParams.get('pageToken'));
        return reply({ permissions: all.slice(from, from + 100), ...(all.length > from + 100 ? { nextPageToken: String(from + 100) } : {}) });
      }
      const show = (file: PretendFile) => describe(file, google.hidesSums);
      if (id === 'generateIds') return reply({ ids: Array.from({ length: Number(url.searchParams.get('count')) }, () => `given-${(given += 1)}`) });
      if (id) {
        const file = files.get(decodeURIComponent(id));
        if (!file) return { status: 404, body: '{}' };
        if (url.searchParams.get('alt') === 'media') {
          const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(headers['range'] ?? '') ?? [];
          return from === undefined ? { status: 200, body: file.bytes } : { status: 206, body: file.bytes.subarray(Number(from), Number(to) + 1) };
        }
        if (method === 'PATCH' && isUpload) {
          const { wanted, data, isInParts } = readUpload(url, bytes);
          if (isInParts) return beginParts(wanted, headers, file);
          if (data.length > 5 * 1024 * 1024) return { status: 413, body: '{}' };
          google.change(file, wanted, data);
          if (google.loseAnswers > 0) {
            google.loseAnswers -= 1;
            return null;
          }
        } else if (method === 'PATCH') {
          Object.assign(file, JSON.parse(body));
          if (file.trashed) binInside(file.id);
        }
        return reply(show(file));
      }
      if (method === 'POST' && isUpload) {
        const { wanted, data, isInParts } = readUpload(url, bytes);
        if (wanted.id && files.has(wanted.id)) return { status: 409, body: '{}' };
        if (!wanted.parents?.every((parent) => files.has(parent))) return { status: 404, body: '{}' };
        if (isInParts) return beginParts(wanted, headers);
        if (data.length > 5 * 1024 * 1024) return { status: 413, body: '{}' };
        const made = google.put({ ...wanted, bytes: google.spoil(data) });
        if (google.loseAnswers > 0) {
          google.loseAnswers -= 1;
          return null;
        }
        return reply(show(made));
      }
      if (method === 'POST') return reply(show(google.put(JSON.parse(body))));
      const [owner, role] = [...(url.searchParams.get('q') ?? '').matchAll(/value='([^']+)'/g)].map(([, value]) => value);
      return reply({ files: [...files.values()].filter((file) => !file.trashed && (file.ownedByMe || !(url.searchParams.get('q') ?? '').includes("'me' in owners")) && file.appProperties['app'] === owner && (!role || file.appProperties['role'] === role) && (google.listsAfter === 0 || clock - Date.parse(file.createdTime) >= google.listsAfter)).map(url.searchParams.get('fields') === 'files(id,version)' ? (file) => ({ id: file.id, version: versionOf(file) }) : show) });
    },
    /** With a key and no sign-in. One in the bin can still be read. Google leaves out the SHA-256. */
    answerByLink(url: URL, method: string): PretendAnswer {
      const [, id = ''] = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname) ?? [];
      const file = files.get(id);
      if (!file?.viewers.some((one) => one.id === ANYONE)) return { status: 404, body: '{}' };
      if (method !== 'GET') return { status: 403, body: '{}' };
      if (url.searchParams.get('alt') === 'media') return { status: 200, body: file.bytes };
      return { status: 200, body: JSON.stringify({ trashed: file.trashed, md5Checksum: createHash('md5').update(file.bytes).digest('hex') }) };
    },
    /** As another person. They can only ever look. */
    answerOther({ email, picked }: { email: string; picked: Set<string> }, url: URL, method: string): PretendAnswer {
      const reply = (value: unknown) => ({ status: 200, body: JSON.stringify(value) });
      if (url.pathname === '/drive/v3/about') return reply({ user: { emailAddress: email }, storageQuota: google.quota });
      const [, id = ''] = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname) ?? [];
      if (id === '') {
        const type = /mimeType='([^']+)'/.exec(url.searchParams.get('q') ?? '')?.[1];
        return reply({ files: [...files.values()].filter((file) => picked.has(file.id) && !file.trashed && file.mimeType === type && file.viewers.some((one) => one.email === email)).map((file) => ({ id: file.id, owners: [ownerOf(file)] })) });
      }
      const file = files.get(id);
      if (!file || !picked.has(id) || !file.viewers.some((one) => one.email === email)) return { status: 404, body: '{}' };
      if (method !== 'GET') return { status: 403, body: '{}' };
      if (url.searchParams.get('alt') === 'media') return { status: 200, body: file.bytes };
      return reply({ ...describe(file, google.hidesSums), ownedByMe: false, owners: [ownerOf(file)] });
    },
    spoil: (data: Buffer): Buffer => {
      const text = data.toString('latin1');
      const next = google.garble(text);
      return next === text ? data : Buffer.from(next, 'latin1');
    },
    /** As Google does: a part has to start where the last one ended, and all but the last come in lots of 256 KB. */
    takePart(name: string, range: string, bytes: Buffer): PretendAnswer | null {
      const session = sessions.get(name);
      // The browser's check beforehand gets a 404 without permission, so an app sees no answer at all.
      if (!session) return null;
      const goOn = (): PretendAnswer => ({ status: 308, body: '', headers: session.arrived.length > 0 && !google.hidesRange ? { Range: `bytes=0-${session.arrived.length - 1}` } : {} });
      const [, from, to, size] = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range) ?? [];
      const made = [...files.values()].find(({ id }) => id === session.wanted.id);
      if (made) return { status: 200, body: JSON.stringify(describe(made, google.hidesSums)) };
      if (from === undefined) return goOn();
      const isLast = Number(to) + 1 === session.size;
      if (Number(from) !== session.arrived.length || Number(size) !== session.size || Number(to) - Number(from) + 1 !== bytes.length || (!isLast && bytes.length % (256 * 1024) !== 0)) return { status: 400, body: '{}' };
      if (google.cutParts > 0) {
        google.cutParts -= 1;
        session.arrived = Buffer.concat([session.arrived, bytes.subarray(0, Math.floor(bytes.length / 2 / (256 * 1024)) * 256 * 1024)]);
        return null;
      }
      session.arrived = Buffer.concat([session.arrived, bytes]);
      if (!isLast) return goOn();
      const done = session.into ? google.change(session.into, session.wanted, session.arrived) : google.put({ ...session.wanted, bytes: google.spoil(session.arrived) });
      if (google.loseAnswers > 0) {
        google.loseAnswers -= 1;
        return null;
      }
      return { status: 200, body: JSON.stringify(describe(done, google.hidesSums)) };
    },
    /** Takes the place of `fetch`. */
    fetch: async (address: string | URL | Request, options: RequestInit = {}): Promise<Response> => {
      const headers = Object.fromEntries(new Headers(options.headers));
      const body = Buffer.from(await new Response(options.body ?? '').arrayBuffer());
      const found = google.answer(String(address), options.method, headers['authorization']?.replace('Bearer ', ''), body, headers);
      if (!found) throw new TypeError('Failed to fetch');
      return new Response(found.status === 204 ? null : new Uint8Array(Buffer.from(found.body)), { status: found.status, headers: found.headers ?? {} });
    },
  };
  return google;
}
export type PretendGoogle = ReturnType<typeof createPretendGoogle>;

/** Goes by everything that is in it, so a file that a test alters counts as changed too. Google counts up, which makes no difference here. */
const versionOf = ({ name, bytes, modifiedTime, appProperties }: PretendFile) => String(parseInt(createHash('sha256').update(JSON.stringify([name, modifiedTime, appProperties])).update(bytes).digest('hex').slice(0, 12), 16));
const describe = (file: PretendFile, hidesSums: boolean) => ({
  id: file.id, name: file.name, size: String(file.bytes.length), createdTime: file.createdTime, modifiedTime: file.modifiedTime, appProperties: file.appProperties, trashed: file.trashed, ownedByMe: file.ownedByMe, version: versionOf(file),
  ...(hidesSums ? {} : { sha256Checksum: createHash('sha256').update(file.bytes).digest('hex') }),
});
