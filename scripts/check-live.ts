/** Waits until the site gives out the version just published, so the next build can trust what it reads there. */
import { readFileSync } from 'node:fs';
import { config } from '../src/app/config.ts';
import { liveAddress } from './live.ts';

const GIVE_UP_AFTER = 5 * 60_000;
const LOOK_EVERY = 10_000;
const wanted = readFileSync('dist/version.json', 'utf8').trim();

for (const startedAt = Date.now(); ; await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY))) {
  const live = await fetch(`${liveAddress(config.repoName)}?${Date.now()}`, { cache: 'no-store' }).then((response) => response.text(), () => '');
  if (live.trim() === wanted) break;
  if (Date.now() - startedAt > GIVE_UP_AFTER) {
    console.error(`The site still doesn’t give out ${wanted}. Don’t make another version until it does.`);
    process.exit(1);
  }
}
console.log(`Live: ${wanted}`);
