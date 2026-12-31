import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import { config } from '../../src/app/config';

const BASE = `/${config.repoName}/`;
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

/** Serves one build, then others from the same address, as releases do. */
export async function openSite(first: string) {
  let folder = first;
  let releases = 0;
  let onlyNumber: string | null = null;
  let isSavingStuck = false;
  let wait = 0;
  let isDown = false;
  let oldPage: Buffer | null = null;
  const server = createServer((request, response) => {
    if (isDown) return void response.writeHead(503).end();
    const path = normalize(new URL(request.url ?? '/', 'http://localhost').pathname.replace(BASE, '/'));
    const send = (type: string, body: string | Buffer) => void response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' }).end(body);
    if (onlyNumber && path.endsWith('version.json')) return send('application/json', JSON.stringify({ version: onlyNumber }));
    if (oldPage && /^\/(index\.html)?$/.test(path)) return send('text/html', oldPage);
    const file = join(folder, path === '/' ? 'index.html' : path);
    if (!existsSync(file)) return void response.writeHead(404).end();
    // The real limit is too long to sit through.
    if (path.endsWith('worker-fetch.js')) return send('text/javascript', readFileSync(file, 'utf8').replace('GIVE_UP_AFTER = 90_000', 'GIVE_UP_AFTER = 3_000'));
    // The same build twice has to look new.
    if (path.endsWith('sw.js')) return send('text/javascript', `${readFileSync(file, 'utf8')}\n// Release ${releases}${isSavingStuck ? '\nCacheStorage.prototype.match = () => new Promise(() => undefined);' : ''}`);
    const isAsset = path.includes('assets/');
    setTimeout(() => send(TYPES[extname(file)] ?? 'application/octet-stream', readFileSync(file)), isAsset ? wait : 0);
  });
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
  return {
    address: `http://localhost:${(server.address() as AddressInfo).port}${BASE}`,
    /** Every file of the app takes this long to arrive, as on a phone's connection. */
    slowDown(time: number) { wait = time; },
    release(next: string) { folder = next; releases += 1; isSavingStuck = false; },
    /**
     * Just after a release, GitHub can still hand out the page of the version before, with everything else new. It
     * ignores what comes after `?`, which is how the service worker asks for the right one.
     */
    releaseWithOldPage(next: string) { oldPage = readFileSync(join(folder, 'index.html')); folder = next; releases += 1; },
    /**
     * Answers that it is unavailable. Cutting the connection instead can crash the network part of Playwright's WebKit,
     * and a test's saved data, which that part keeps in memory, goes with it (9 of 100 runs; none of 340 on disk).
     */
    goDown() { isDown = true; },
    comeBackUp() { isDown = false; },
    pageArrives() { oldPage = null; },
    releaseStuck() { releases += 1; isSavingStuck = true; },
    publishNumberOnly(version: string) { onlyNumber = version; },
    close: () => server.close(),
  };
}
