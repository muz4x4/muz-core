import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { packageVersion } from '../../scripts/coreFiles';
import type { TEST_KINDS } from '../../src/test-versions/kinds';
import { planTestBuild } from '../../src/test-versions/plan';

const FOLDER = 'builds';
const NOW = packageVersion('.');
/** The next release, whatever the version is now. */
const NEXT = NOW.replace(/\d+$/, (last) => String(Number(last) + 1));

/** One after another, each carrying on from the one before, as the workflow on GitHub does. */
export const VERSIONS = {
  first: version(1, 'Plain update', 0),
  plain: version(2, 'Plain update', 0),
  works: version(3, 'Data change that works', 0),
  fails: version(4, 'Data change that fails', 1),
  fixed: version(5, 'Plain update', 2),
  slow: version(6, 'Slow data change', 2),
  release: { folder: `${FOLDER}/release`, ...planTestBuild({ testDataChanges: 3 }, '', NEXT, 7) },
};

/** Slow is 4 seconds here and 30 in a real one. */
function version(run: number, kind: keyof typeof TEST_KINDS, changesBefore: number) {
  const { version, extra } = planTestBuild({ testDataChanges: changesBefore }, kind, NOW, run);
  return { folder: `${FOLDER}/t${run}`, version, extra: { ...extra, slowSeconds: 4 } };
}

/** Run once, before the full tests. */
export default function buildAll(): void {
  rmSync(FOLDER, { recursive: true, force: true });
  for (const { folder, version, extra } of Object.values(VERSIONS)) {
    execFileSync('npx', ['vite', 'build', '--outDir', folder, '--logLevel', 'error'], { env: { ...process.env, BUILD_VERSION: version, BUILD_EXTRA: JSON.stringify(extra) } });
  }
}
