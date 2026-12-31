/**
 * Works out what to publish, just before it is built. Writes BUILD_VERSION and BUILD_EXTRA for the build, or `skip=true`
 * if this version is live already. Stops if it can't tell what is live, because a build that guessed might not open
 * people's data.
 *
 * TEST_KIND is the kind of test version, or empty for a normal release.
 */
import { appendFileSync, existsSync } from 'node:fs';
import { config } from '../src/app/config.ts';
import { compareVersions } from '../src/core/domain/versions.ts';
import { packageVersion } from './coreFiles.ts';
import { readLive } from './live.ts';

const { GITHUB_ENV, GITHUB_OUTPUT, GITHUB_REPOSITORY = '', GITHUB_RUN_NUMBER = '0', GH_TOKEN = '', TEST_KIND = '' } = process.env;
/** Written out here, because an app started from Muz Core has no such file to take it from. */
type PlanTestBuild = (live: Record<string, unknown> | null, kindName: string, version: string, run: number) => { version: string; extra: Record<string, unknown> };
const TEST_PLAN = new URL('../src/test-versions/plan.ts', import.meta.url);

const live = await readLive(config.repoName, GITHUB_REPOSITORY, GH_TOKEN);
let plan = { version: packageVersion('.'), extra: {} as Record<string, unknown> };
if (existsSync(TEST_PLAN)) {
  const { planTestBuild } = (await import(TEST_PLAN.href)) as { planTestBuild: PlanTestBuild };
  plan = planTestBuild(live, TEST_KIND, plan.version, Number(GITHUB_RUN_NUMBER));
}

const liveVersion = String(live?.['version'] ?? '');
if (live && compareVersions(plan.version, liveVersion) <= 0) {
  // A test version must always arrive, so this can only be an old commit.
  if (TEST_KIND) throw new Error(`${plan.version} isn’t newer than ${liveVersion}, which is live.`);
  console.log(`::notice::Nothing was published, because ${plan.version} isn’t newer than ${liveVersion}, which is live. Raise the version in package.json to release.`);
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, 'skip=true\n');
} else {
  console.log(`Publishing ${plan.version} over ${liveVersion || 'nothing'}: ${JSON.stringify(plan.extra)}`);
  if (GITHUB_ENV) appendFileSync(GITHUB_ENV, `BUILD_VERSION=${plan.version}\nBUILD_EXTRA=${JSON.stringify(plan.extra)}\n`);
}
