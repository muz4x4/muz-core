import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyCore, startApp } from './copyCore';
import { coreProblem, coreVersion, packageVersion } from './coreFiles';

const folder = mkdtempSync(join(tmpdir(), 'muz-new-app-'));
const app = join(folder, 'muz-made-up');
beforeAll(() => startApp('.', app, 'muz-made-up', 'Muz Made Up'));
afterAll(() => rmSync(folder, { recursive: true }));
const read = (file: string) => readFileSync(join(app, file), 'utf8');

describe('an app started from Muz Core', () => {
  it('has the core, but nothing of the test versions', () => {
    expect(existsSync(join(app, 'src/core/start.tsx'))).toBe(true);
    const files = readdirSync(app, { recursive: true }).map(String);
    expect(files.filter((file) => /test-?version/i.test(file))).toEqual([]);
    expect(files.filter((file) => file.startsWith('node_modules') || file.startsWith('.git/'))).toEqual([]);
  });
  it('has its own name and version', () => {
    expect(read('src/app/config.ts')).toContain("repoName: 'muz-made-up'");
    expect(read('src/app/config.ts')).not.toContain('Muz Core');
    expect(packageVersion(app)).toBe('0.1.0');
  });
  it('starts with a passphrase, which Muz Core itself goes without', () => {
    expect(read('src/app/config.ts')).toMatch(/encrypt: true,[^]*files: 'locked'/);
    expect(read('package.json')).not.toContain('build:locked');
  });
  it('starts without Google Drive, and gets that part once it is turned on', () => {
    expect(existsSync(join(app, 'src/core/drive'))).toBe(false);
    const settings = read('src/app/config.ts');
    expect(settings).toContain('sync: false');
    expect(settings).toContain('drive: false,');
    expect(settings).not.toMatch(/googleClientId|Google accepts/);
    writeFileSync(join(app, 'src/app/config.ts'), settings.replace('drive: false', 'drive: true'));
    copyCore('.', app);
    expect(existsSync(join(app, 'src/core/drive/index.ts'))).toBe(true);
    writeFileSync(join(app, 'src/app/config.ts'), settings);
    copyCore('.', app);
    expect(existsSync(join(app, 'src/core/drive'))).toBe(false);
  });
  it('uses nothing that was left out', () => {
    symlinkSync(resolve('node_modules'), join(app, 'node_modules'));
    execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit'], { cwd: app, stdio: 'pipe' });
    rmSync(join(app, 'node_modules'));
  }, 60_000);
});

describe('the check on the core', () => {
  it('passes a clean copy, and notices a changed, added or removed file', () => {
    expect(coreProblem(app)).toBeNull();
    expect(coreVersion(app)).toBe(packageVersion('.'));
    appendFileSync(join(app, 'src/core/index.ts'), '\n');
    expect(coreProblem(app)).toContain('differs');
    copyCore('.', app);
    writeFileSync(join(app, 'src/core/extra.ts'), '');
    expect(coreProblem(app)).toContain('differs');
    copyCore('.', app);
    expect(coreProblem(app)).toBeNull();
    rmSync(join(app, 'src/core/ui/format.ts'));
    expect(coreProblem(app)).toContain('differs');
  });
  it('has nothing to compare in Muz Core itself', () => expect(coreProblem('.')).toBeNull());
});
