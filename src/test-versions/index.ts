import type { Extra } from '../app/extras';
import { readTestBuild } from './kinds';
import { libraryKind } from './library';
import { testRecord } from './testRecord';
import { TestVersionScreen } from './TestVersionScreen';

/** Found by `src/app/extras.ts`. An app started from Muz Core doesn't have this folder, and needs no change to go without it. */
export const extra: Extra = {
  kinds: { testRecord: testRecord(readTestBuild(__BUILD_EXTRA__)), library: libraryKind },
  screen: 'test-version',
  title: 'Test version',
  Screen: TestVersionScreen,
};
