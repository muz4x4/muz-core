import { createHash } from 'node:crypto';

/** One file in the pretend Drive. */
export interface PretendFile {
  id: string;
  name: string;
  mimeType: string;
  parents: string[];
  appProperties: Record<string, string>;
  createdTime: string;
  trashed: boolean;
  text: string;
}
export interface PretendAnswer {
  status: number;
  body: string;
}

/** Answers as Google Drive does, as far as the app asks. For the tests only, and no proof of the real one. */
export function createPretendGoogle(email = 'made-up') {
  const files = new Map<string, PretendFile>();
  const tokens = new Set(['good-pass']);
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
  const google = {
    files,
    tokens,
    email,
    /** Every request, such as `GET /drive/v3/files`. */
    asked: [] as string[],
    /** Answers this instead, while it is set. `drop` cuts the connection. */
    fault: null as null | 'drop' | { status: number; body: string },
    /** Keeps this many files, but cuts the connection before saying so. */
    loseAnswers: 0,
    /** Room in the whole account. Null has no limit. */
    quota: { limit: '16106127360', usage: '1000000000' } as { limit?: string; usage: string },
    /** Leaves out what a file adds up to. */
    hidesSums: false,
    /** Changes what arrives, as a poor connection could. */
    garble: (text: string) => text,
    /** Time passes for Google. */
    skip(time: number) { clock += time; },
    put(file: Partial<PretendFile>): PretendFile {
      count += 1;
      clock += 60_000;
      const made = { id: `file-${count}`, name: 'Made up', mimeType: 'application/octet-stream', parents: [], appProperties: {}, createdTime: new Date(clock).toISOString(), trashed: false, text: '', ...file };
      files.set(made.id, made);
      return made;
    },
    in: (app: string, role: string) => [...files.values()].filter((file) => !file.trashed && file.appProperties['app'] === app && file.appProperties['role'] === role),

    /** Null cuts the connection. */
    answer(address: string, method = 'GET', token = '', body = ''): PretendAnswer | null {
      const url = new URL(address);
      google.asked.push(`${method} ${url.pathname}`);
      if (google.fault === 'drop') return null;
      if (url.pathname === '/generate_204') return { status: 204, body: '' };
      if (google.fault) return google.fault;
      if (!tokens.has(token)) return { status: 401, body: '{}' };
      const reply = (value: unknown) => ({ status: 200, body: JSON.stringify(value) });
      if (url.pathname === '/drive/v3/about') return reply({ user: { emailAddress: google.email }, storageQuota: google.quota });
      const [, isUpload, id] = /^\/(upload\/)?drive\/v3\/files(?:\/([^/]+))?$/.exec(url.pathname) ?? [];
      const show = (file: PretendFile) => describe(file, google.hidesSums);
      if (id === 'generateIds') return reply({ ids: [`given-${(given += 1)}`] });
      if (id) {
        const file = files.get(decodeURIComponent(id));
        if (!file) return { status: 404, body: '{}' };
        if (url.searchParams.get('alt') === 'media') return { status: 200, body: file.text };
        if (method === 'PATCH') {
          Object.assign(file, JSON.parse(body));
          if (file.trashed) binInside(file.id);
        }
        return reply(show(file));
      }
      if (method === 'POST' && isUpload) {
        const [, details = '', contents = ''] = body.split(/--part-[\w-]+/);
        const wanted = JSON.parse(details.slice(details.indexOf('\r\n\r\n'))) as Partial<PretendFile>;
        if (wanted.id && files.has(wanted.id)) return { status: 409, body: '{}' };
        if (!wanted.parents?.every((parent) => files.has(parent))) return { status: 404, body: '{}' };
        const text = contents.slice(contents.indexOf('\r\n\r\n') + 4, -2);
        if (Buffer.byteLength(text) > 5 * 1024 * 1024) return { status: 413, body: '{}' };
        const made = google.put({ ...wanted, text: google.garble(text) });
        if (google.loseAnswers > 0) {
          google.loseAnswers -= 1;
          return null;
        }
        return reply(show(made));
      }
      if (method === 'POST') return reply(show(google.put(JSON.parse(body))));
      const owner = /value='([^']+)'/.exec(url.searchParams.get('q') ?? '')?.[1];
      return reply({ files: [...files.values()].filter((file) => !file.trashed && file.appProperties['app'] === owner).map(show) });
    },
    /** Takes the place of `fetch`. */
    fetch: async (address: string | URL | Request, options: RequestInit = {}): Promise<Response> => {
      const pass = new Headers(options.headers).get('Authorization')?.replace('Bearer ', '');
      const found = google.answer(String(address), options.method, pass, String(options.body ?? ''));
      if (!found) throw new TypeError('Failed to fetch');
      return new Response(found.status === 204 ? null : found.body, { status: found.status });
    },
  };
  return google;
}
export type PretendGoogle = ReturnType<typeof createPretendGoogle>;

const describe = (file: PretendFile, hidesSums: boolean) => ({
  id: file.id, name: file.name, size: String(Buffer.byteLength(file.text)), createdTime: file.createdTime, appProperties: file.appProperties, trashed: file.trashed,
  ...(hidesSums ? {} : { sha256Checksum: createHash('sha256').update(file.text).digest('hex') }),
});
