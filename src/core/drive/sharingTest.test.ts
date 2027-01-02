// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { createGoogleDrive } from './googleDrive';
import { createPretendGoogle, type PretendGoogle } from './pretendGoogle';
import { createSharingTest } from './sharingTest';

const APP = 'made-up-app';
const SECOND = ['second', 'made-up.test'].join('@');
let google: PretendGoogle;
let picked: string[] = [];
beforeEach(() => {
  google = createPretendGoogle('first');
  google.others.set('second-pass', { email: SECOND, picked: new Set() });
  picked = [];
  vi.stubGlobal('fetch', google.fetch);
});

function person(pass: string, account: string) {
  const drive = createGoogleDrive(APP, 'Made-up app', () => pass);
  const test = createSharingTest({
    google: drive, device: 'iPad', deviceId: () => pass, account: () => account, run: (work) => work(),
    folder: async () => drive.folder(await drive.list()), pick: async (ids) => { picked.push(ids); return null; },
  });
  return { drive, test };
}
const files = () => google.in(APP, 'test').sort((one, other) => (one.name < other.name ? -1 : 1));
async function started() {
  const [first, second] = [person('good-pass', 'first').test, person('second-pass', SECOND)];
  await first.make(SECOND);
  const code = second.test.codeIn(`Here: ${(await first.look())?.link}`) ?? '';
  return { first, second: second.test, drive: second.drive, code };
}
const choose = () => { for (const { id } of files()) google.others.get('second-pass')?.picked.add(id); };

it('changes the one file, is refused the other, and then may change both', async () => {
  const { first, second, code } = await started();
  expect(await second.tryIt(code)).toBe('pick');
  await second.pick(code);
  expect(picked).toEqual([files().map(({ id }) => id).join(',')]);
  choose();
  expect(await second.tryIt(code)).toMatchObject([
    { mayChange: true, refusal: null, isThere: true, isRight: true },
    { mayChange: false, refusal: '403, insufficientFilePermissions', isThere: false, isRight: true },
  ]);
  expect((await first.look())?.parts).toMatchObject([{ words: expect.stringMatching(/^Changed by the second/) as string }, { words: 'Not changed yet' }]);
  await first.allow();
  expect(await second.tryIt(code)).toMatchObject([{ isRight: true }, { mayChange: true, refusal: null, isRight: true }]);
  await first.end();
  expect(files()).toEqual([]);
  expect(await first.look()).toBeNull();
});

it('says so when Google does not do as it should', async () => {
  const { second, code } = await started();
  choose();
  const [one, two] = files();
  for (const [file, role] of [[one, 'reader'], [two, 'writer']] as const) for (const viewer of file?.viewers ?? []) viewer.role = role;
  expect(await second.tryIt(code)).toMatchObject([{ isRight: false, refusal: '403, insufficientFilePermissions' }, { isRight: false, refusal: null }]);
});

it('never shares, changes or bins a file that isn’t the test’s own', async () => {
  const { first, drive } = await started();
  const real = google.put({ name: 'backup', appProperties: { app: APP, role: 'backup' }, text: 'mine', viewers: [{ id: 'v', email: SECOND, role: 'writer' }] });
  google.others.get('second-pass')?.picked.add(real.id);
  await expect(drive.changeTest(real.id, 'gone')).rejects.toThrow();
  await expect(person('good-pass', 'first').drive.shareTest(real.id, SECOND, true)).rejects.toThrow();
  await expect(person('good-pass', 'first').drive.changeTest(files()[0]?.id ?? '', 'x')).rejects.toThrow();
  await first.end();
  expect(real).toMatchObject({ text: 'mine', trashed: false });
  expect(real.viewers).toHaveLength(1);
});

it('refuses the same account, and its own files', async () => {
  const { first, code } = await started();
  await expect(first.make('first')).rejects.toThrow('email address');
  await expect(person('good-pass', SECOND).test.make(SECOND)).rejects.toThrow('signed in with here');
  await expect(first.tryIt(code)).rejects.toThrow('your own');
  expect(files()).toHaveLength(2);
});
