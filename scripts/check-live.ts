/**
 * Waits until the site gives out every file just published. The next build can then trust what it reads there, and
 * nobody is told to update while GitHub still hands out some files of the version before.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../src/app/config.ts';
import { liveAddress } from './live.ts';

// GitHub keeps a file for up to 10 minutes.
const GIVE_UP_AFTER = 12 * 60_000;
const LOOK_EVERY = 10_000;
const site = new URL('.', liveAddress(config.repoName));

async function isLive(name: string): Promise<boolean> {
  try {
    const response = await fetch(new URL(`${name}?${Date.now()}`, site), { cache: 'no-store' });
    return response.ok && Buffer.from(await response.arrayBuffer()).equals(readFileSync(join('dist', name)));
  } catch {
    return false;
  }
}

let left = readdirSync('dist', { recursive: true, encoding: 'utf8' }).filter((name) => statSync(join('dist', name)).isFile());
const count = left.length;
for (const startedAt = Date.now(); ; await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY))) {
  const found = await Promise.all(left.map(isLive));
  left = left.filter((_, index) => !found[index]);
  if (left.length === 0) break;
  if (Date.now() - startedAt > GIVE_UP_AFTER) {
    console.error(`The site still doesn’t give out ${left.length} of the ${count} new files, such as ${left[0]}. Don’t make another version until it does.`);
    process.exit(1);
  }
}
console.log(`Live: all ${count} files of ${readFileSync('dist/version.json', 'utf8').trim()}`);
