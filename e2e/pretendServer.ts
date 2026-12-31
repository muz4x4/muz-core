import { createServer } from 'node:http';
import type { Page } from '@playwright/test';
import type { PretendGoogle } from '../src/core/drive/pretendGoogle';

/**
 * The pretend Google as a real server, because Playwright can't make up the 308 that Google answers to part of a file.
 * The test needs `bypassCSP`, since the app may reach nothing but Google itself.
 */
export async function serveGoogle(google: PretendGoogle): Promise<{ use(page: Page): Promise<void>; close(): void }> {
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const cors = {
        'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH', 'Access-Control-Expose-Headers': 'Location, Range',
        'Access-Control-Allow-Headers': request.headers['access-control-request-headers'] ?? '',
      };
      if (request.method === 'OPTIONS') return void response.writeHead(204, cors).end();
      const headers = Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name, String(value)]));
      const found = google.answer(`https://www.googleapis.com${request.url}`, request.method, headers['authorization']?.replace('Bearer ', ''), Buffer.concat(chunks), headers);
      if (!found) return void request.socket.destroy();
      response.writeHead(found.status, { ...cors, ...found.headers }).end(found.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    async use(page) {
      await page.addInitScript((to) => {
        const real = window.fetch;
        window.fetch = (from, options) => real(typeof from === 'string' ? from.replace('https://www.googleapis.com', to) : from, options);
      }, `http://127.0.0.1:${port}`);
      // `bypassCSP` is enough for Chromium, which wouldn't let a page made up by the test reach this server. It isn't for WebKit.
      if (page.context().browser()?.browserType().name() === 'chromium') return;
      await page.route(/\/(index\.html)?(\?.*)?$/, async (route) => {
        if (route.request().resourceType() !== 'document' || !route.request().url().startsWith('http://localhost')) return route.fallback();
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '') });
      });
    },
    close: () => void server.close(),
  };
}
