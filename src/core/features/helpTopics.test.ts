import { expect, it } from 'vitest';
import { coreAnswers, coreTopics, type HelpFor } from './helpTopics';

const FULL: HelpFor = { appName: 'Some App', encrypt: true, drive: true, files: 'locked', sync: true, showing: 'locked', isDriveOn: true, whyInstall: 'Because.' };
const PLAIN: HelpFor = { ...FULL, encrypt: false, drive: false, files: undefined, sync: false, showing: undefined, isDriveOn: false } as unknown as HelpFor;
const simple = (about: HelpFor) => coreTopics(about).flatMap((topic) => topic.simple).join(' ');
const all = (about: HelpFor) => JSON.stringify([coreTopics(about), coreAnswers(about)]);

it('keeps every warning about losing data in the simple part', () => {
  for (const about of [FULL, PLAIN]) {
    expect(simple(about)).toContain('Only a backup protects you');
    expect(simple(about)).toContain('Never remove the app');
  }
  expect(simple(FULL)).toContain('Nobody can open your backups without it');
});

it('says nothing about what an app hasn’t got', () => {
  expect(all(PLAIN)).not.toMatch(/Google|passphrase|attached|others look/i);
  expect(all(FULL)).toMatch(/MUZ-APPS.*Letting others look/);
});

it('explains private links only in an app that has them', () => {
  expect(all({ ...FULL, encrypt: false, googleLinkKey: 'made-up' })).toMatch(/They don’t sign in/);
  expect(all(FULL)).not.toMatch(/They don’t sign in|Paste the link/);
});

it('says that it backs up by itself only once Google Drive is connected', () => {
  expect(simple(FULL)).toContain('The app backs up by itself');
  expect(simple({ ...FULL, isDriveOn: false })).not.toContain('The app backs up by itself');
});
