import type { Extra } from '../app/extras';
import { readTestBuild } from './kinds';
import { libraryKind } from './library';
import { SharingTestScreen } from './SharingTestScreen';
import { testRecord } from './testRecord';
import { TestVersionScreen } from './TestVersionScreen';

/** Found by `src/app/extras.ts`. An app started from Muz Core doesn't have this folder, and needs no change to go without it. */
export const extras: Extra[] = [
  {
    kinds: { testRecord: testRecord(readTestBuild(__BUILD_EXTRA__)), library: libraryKind },
    screen: 'test-version', title: 'Test version', detail: 'What this build should have done', Screen: TestVersionScreen,
  },
  // Goes once Muz has run it on two real Google accounts.
  { kinds: {}, screen: 'sharing-test', title: 'Sharing test', detail: 'Can a second Google account change a file?', Screen: SharingTestScreen, worksWhenNew: true },
];
