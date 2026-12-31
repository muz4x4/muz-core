import { isCount, TEST_KINDS, type TestKind } from './kinds.ts';

/**
 * Works out a build's number and its test data changes from what is live now. `live` is the published `version.json`,
 * or null before the first release. `kindName` is empty for a normal release.
 */
export function planTestBuild(live: Record<string, unknown> | null, kindName: string, version: string, run: number): { version: string; extra: Record<string, unknown> } {
  const known = live === null ? 0 : live['testDataChanges'];
  if (!isCount(known)) throw new Error('The live version.json doesn’t say how many test data changes there have been, so a new build might not open people’s data.');
  if (kindName === '') return { version, extra: { testDataChanges: known } };
  if (!Object.hasOwn(TEST_KINDS, kindName)) throw new Error(`There is no kind of test version called “${kindName}”.`);
  const kind: TestKind = TEST_KINDS[kindName as keyof typeof TEST_KINDS];
  return { version: `${version}-t${run}`, extra: { testDataChanges: kind === 'plain' ? known : known + 1, testKind: kind } };
}
