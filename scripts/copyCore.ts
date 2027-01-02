import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hashCore, LOCK, packageVersion } from './coreFiles.ts';

/** The part for Google Drive, which only an app with `drive` on in its `config.ts` gets. */
const DRIVE = 'src/core/drive';
const CONFIG = 'src/app/config.ts';
const usesDrive = (app: string): boolean => /^\s*drive: true,/m.test(readFileSync(join(app, CONFIG), 'utf8'));

/** Replaces an app's core with this one, and notes which it is. */
export function copyCore(from: string, to: string): string {
  if (!existsSync(join(to, 'package.json'))) throw new Error(`${to} isn’t an app.`);
  rmSync(join(to, 'src/core'), { recursive: true, force: true });
  cpSync(join(from, 'src/core'), join(to, 'src/core'), { recursive: true });
  if (!usesDrive(to)) rmSync(join(to, DRIVE), { recursive: true, force: true });
  const version = packageVersion(from);
  writeFileSync(join(to, LOCK), `${JSON.stringify({ version, sha256: hashCore(to) }, null, 2)}\n`);
  return version;
}

/** Only Muz Core has these. The rest of an app works without them. */
const LEFT_OUT = [
  'src/test-versions', '.github/workflows/test-version.yml', 'e2e/full/test-versions.spec.ts', 'e2e/full/builds.ts', 'e2e/drive.spec.ts', 'e2e/files.spec.ts', 'e2e/setup.spec.ts', 'e2e/simple.spec.ts', 'e2e/links.spec.ts', 'e2e/clock.spec.ts', 'e2e/sync.spec.ts', 'e2e/showing.spec.ts', 'e2e/googleSteps.ts', 'e2e/pretendServer.ts', 'e2e/pretendSignIn.ts',
  'scripts/newApp.test.ts', 'scripts/copyCore.ts', 'scripts/copy-core.ts', 'scripts/new-app.ts', 'scripts/list-apps.ts', 'docs', 'CHANGELOG.md', 'README.md', 'CLAUDE.md',
  '.git', 'node_modules', 'dist', 'builds', 'test-results', 'playwright-report', '.personal-words',
];
const NAMED = ['package.json', 'package-lock.json', 'src/app/config.ts', 'e2e/app.spec.ts', 'e2e/full/updates.spec.ts'];

/** Starts a new app as a copy of Muz Core, without its test versions. The folder must not exist yet. */
export function startApp(from: string, to: string, repoName: string, appName: string): void {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(repoName)) throw new Error('The repo’s name must be small letters, numbers and dashes.');
  if (existsSync(to)) throw new Error(`${to} is already there.`);
  cpSync(from, to, { recursive: true, filter: (path) => !LEFT_OUT.some((left) => path === join(from, left)) });
  for (const file of NAMED) {
    const path = join(to, file);
    if (!existsSync(path)) continue;
    writeFileSync(path, readFileSync(path, 'utf8').replaceAll('muz-core', repoName).replaceAll('Muz Core', appName));
  }
  // Google accepts only addresses on its list, so Drive starts off, and Muz Core's client ID stays behind.
  const settings = readFileSync(join(to, CONFIG), 'utf8');
  writeFileSync(join(to, CONFIG), settings.replace(/(?: {2}\/\/.*\n)? {2}encrypt: .*\n/, '  // Turn this off only for an app with nothing private in it.\n  encrypt: true,\n').replace("files: 'open'", "files: 'locked'").replace('  drive: true,', '  drive: false,').replace('  sync: true,', '  sync: false,').replace(/ {2}showing: .*\n/, '').replace(/(?: {2}\/\/.*\n)? {2}googlePickerKey: .*\n/, '').replace(/(?: {2}\/\/.*\n)? {2}googleLinkKey: .*\n/, '').replace(/(?: {2}\/\/.*\n)? {2}googleClientId: .*\n/, ''));
  const version = packageVersion(from);
  for (const file of ['package.json', 'package-lock.json']) {
    const path = join(to, file);
    if (existsSync(path)) writeFileSync(path, readFileSync(path, 'utf8').replace(`"version": "${version}"`, '"version": "0.1.0"').replace(`"version": "${version}"`, '"version": "0.1.0"').replace(/.*"build:locked".*\n/, ''));
  }
  writeFileSync(join(to, 'README.md'), `# ${appName}\n\nStarted from Muz Core. Say here what the app is for.\n\n## Licence\n© ${new Date().getFullYear()} Muz. All rights reserved. Provided as is, with no warranty.\n`);
  writeFileSync(join(to, 'CLAUDE.md'), `# ${appName}: project brief\n\n**Stage: building (0.x).**\n\n1. \`src/core/\` is a copy of Muz Core and is never edited here. Fix it in muz-core, then copy it with \`scripts/copy-core.ts\` there. \`npm run core\` checks it.\n2. The app's own files are in \`src/app/\`: \`config.ts\`, \`records.ts\` and \`unsavedScreens.ts\` are what the core needs.\n3. The version is in \`package.json\` only.\n4. \`npm run check\` runs every fast check, and \`npm run e2e\` the browser tests.\n`);
  copyCore(from, to);
}
