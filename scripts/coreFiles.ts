import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const CORE = 'src/core';
/** Says which version of the core an app has, and what its files must add up to. Muz Core itself has none, because its core is the original. */
export const LOCK = 'core.lock.json';

export interface CoreLock {
  version: string;
  sha256: string;
}

/** One number for everything in `src/core/`, names included, so any change shows. */
export function hashCore(root: string): string {
  const folder = join(root, CORE);
  const files = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
  const hash = createHash('sha256');
  for (const file of files) {
    const contents = readFileSync(file);
    hash.update(`${file.slice(folder.length).replaceAll('\\', '/')}\0${contents.length}\0`).update(contents);
  }
  return hash.digest('hex');
}

export function readLock(root: string): CoreLock | null {
  const path = join(root, LOCK);
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as CoreLock) : null;
}

/** Null if the core is as it was copied. */
export function coreProblem(root: string): string | null {
  const lock = readLock(root);
  if (!lock || hashCore(root) === lock.sha256) return null;
  return `Something in ${CORE}/ differs from Muz Core ${lock.version}. Change it in muz-core, then copy it here with scripts/copy-core.ts.`;
}

export const packageVersion = (root: string): string => (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }).version;
export const coreVersion = (root: string): string => readLock(root)?.version ?? packageVersion(root);
