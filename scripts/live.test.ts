import { expect, it } from 'vitest';
import { readLive } from './live';

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
/** A pretend internet: the site's own answer, then GitHub's list of releases and their outcome. */
const internet = (site: () => Response, releases: string[] = []) => (address: string) => {
  if (address.startsWith('https://muz4x4.github.io/')) return Promise.resolve(site());
  if (address.includes('/deployments?')) return Promise.resolve(answer(releases.map((state) => ({ statuses_url: `https://made.up/${state}` }))));
  return Promise.resolve(answer([{ state: address.split('/').at(-1) }]));
};
const read = (get: ReturnType<typeof internet>) => readLive('demo-app', 'someone/demo-app', '', get, 0);

it('reads what is live', async () => expect(await read(internet(() => answer({ version: '1.0.0' })))).toEqual({ version: '1.0.0' }));
it('knows the first release, even after one that failed', async () => {
  expect(await read(internet(() => answer('', 404)))).toBeNull();
  expect(await read(internet(() => answer('', 404), ['failure']))).toBeNull();
});
it.each([
  ['the page is gone but there have been releases', internet(() => answer('', 404), ['success'])],
  ['the site is down', internet(() => answer('', 503))],
  ['what comes back is no use', internet(() => new Response('<html>'))],
])('stops when %s', async (_, get) => {
  await expect(read(get)).rejects.toThrow('nothing was built');
});
