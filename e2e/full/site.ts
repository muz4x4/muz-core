import type { Page, TestInfo } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import { config } from '../../src/app/config';

const BASE = `/${config.repoName}/`;
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const asked: string[] = [];
/**
 * What the app did and what was asked of the site, with the time in milliseconds, when a test of updates has failed. One
 * failed twice on 31 December 2026 with nothing to show why.
 */
export async function explainFailure(page: Page, info: TestInfo): Promise<void> {
  const requests = asked.splice(0);
  if (info.status === info.expectedStatus) return;
  const app = await page.evaluate(async (key) => {
    const worker = await Promise.race([navigator.serviceWorker.getRegistration(), new Promise<undefined>((resolve) => { setTimeout(resolve, 2_000); })]);
    const [installing, waiting, active, controller] = [worker?.installing, worker?.waiting, worker?.active, navigator.serviceWorker.controller].map((one) => one?.state ?? 'none');
    return { history: localStorage.getItem(key) ?? '[]', workers: { installing, waiting, active, controller }, session: { ...sessionStorage } };
  }, `${config.repoName}:update-history`).catch(() => null);
  const history = (JSON.parse(app?.history ?? '[]') as { at: number; what: string }[]).map(({ at, what }) => `${at} app: ${what}`);
  const lines = [...history, ...requests].sort((one, other) => parseInt(one, 10) - parseInt(other, 10));
  console.log([`${info.project.name}, ${info.title}`, JSON.stringify({ workers: app?.workers, session: app?.session, now: Date.now() }), ...lines.slice(-80)].join('\n'));
}

/** Serves one build, then others from the same address, as releases do. */
export async function openSite(first: string) {
  let folder = first;
  let releases = 0;
  let onlyNumber: string | null = null;
  let isSavingStuck = false;
  let wait = 0;
  let trickle = 0;
  let isDown = false;
  let looks = 0;
  let oldPage: Buffer | null = null;
  const server = createServer((request, response) => {
    asked.push(`${Date.now()} site: ${folder} ${request.url ?? ''}`);
    const path = normalize(new URL(request.url ?? '/', 'http://localhost').pathname.replace(BASE, '/'));
    const send = (type: string, body: string | Buffer) => void response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' }).end(body);
    if (path.endsWith('version.json')) looks += 1;
    if (isDown) return void response.writeHead(503).end();
    if (onlyNumber && path.endsWith('version.json')) return send('application/json', JSON.stringify({ version: onlyNumber }));
    if (oldPage && /^\/(index\.html)?$/.test(path)) return send('text/html', oldPage);
    const file = join(folder, path === '/' ? 'index.html' : path);
    if (!existsSync(file)) return void response.writeHead(404).end();
    // The real limit is too long to sit through.
    if (path.endsWith('worker-fetch.js')) return send('text/javascript', readFileSync(file, 'utf8').replace('GIVE_UP_AFTER = 90_000', 'GIVE_UP_AFTER = 3_000').replace('QUIET_FOR = 15_000', 'QUIET_FOR = 4_000'));
    // Not for the service worker, which refuses a file that isn't the version's own.
    if (path.endsWith('start-help.js') && request.headers['sec-fetch-dest'] === 'script') return send('text/javascript', readFileSync(file, 'utf8').replace('SAY_SLOW_AFTER = 12_000', 'SAY_SLOW_AFTER = 2_000'));
    if (trickle > 0 && /assets\/index-.*\.js$/.test(path)) return void sendSlowly(response, readFileSync(file), trickle);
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
    /** The app's script arrives piece by piece over this long, and never goes quiet. */
    trickleScript(time: number) { trickle = time; },
    release(next: string) { folder = next; releases += 1; isSavingStuck = false; },
    /**
     * Just after a release, GitHub can still hand out the page of the version before, with everything else new.
     * The service worker asks for the plain address, so nothing in what it asks says which page it wants.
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
    /**
     * Does something that opens the app or comes back to it, and waits until it has looked for a new version, as it then
     * always does. A release before that would be found at once, ahead of what the test does next.
     */
    async waitForLook(open: () => Promise<unknown>): Promise<void> {
      const before = looks;
      await open();
      while (looks === before) await new Promise((resolve) => setTimeout(resolve, 50));
      // The browser's own part of the look is asked for at the same moment.
      await new Promise((resolve) => setTimeout(resolve, 300));
    },
    close: () => server.close(),
  };
}

async function sendSlowly(response: ServerResponse, body: Buffer, time: number): Promise<void> {
  const pieces = 20;
  response.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-cache' });
  for (let piece = 0; piece < pieces; piece += 1) {
    response.write(body.subarray((body.length * piece) / pieces, (body.length * (piece + 1)) / pieces));
    await new Promise((resolve) => setTimeout(resolve, time / pieces));
  }
  response.end();
}
