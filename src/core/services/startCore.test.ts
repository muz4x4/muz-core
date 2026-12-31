// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Records } from '../domain';
import { openDatabase } from '../storage';
import { fails, notes, savedNotes, TEST_CONFIG, works } from '../testing';
import type { DriveParts, DrivePlugin } from './driveTypes';
import { startCore, type CoreParts } from './startCore';
import { createUpdates } from './updates';

vi.mock('../backup/shareFile', () => ({ shareOrDownload: vi.fn(async () => 'handed-over') }));

let count = 0;
let repoName = '';
beforeEach(() => {
  repoName = `core-${(count += 1)}`;
  sessionStorage.clear();
});

const start = (parts: Partial<CoreParts> = {}) =>
  startCore({ config: { ...TEST_CONFIG, repoName }, kinds: notes(), version: '1.0.0', demo: () => ({ notes: { d: { title: 'Made up' } } }), isUnsavedScreen: () => false, updates: createUpdates(repoName, '1.0.0', () => false), ...parts });
const write = (words: string) => (records: Records): Records => ({ ...records, notes: { ...records['notes'], [words]: { title: words } } });
const PASSPHRASE = 'made up words for tests';

it('keeps two apps in one browser apart', async () => {
  const one = await start();
  const other = await start({ config: { ...TEST_CONFIG, repoName: `${repoName}-other` } });
  await one.real.edit(write('One'));
  await other.real.edit(write('Other'));
  expect(Object.keys((await start()).real.get().data.records['notes'] ?? {})).toEqual(['One']);
  await one.backups.setPassphrase(PASSPHRASE);
  expect(other.backups.hasPassphrase.get()).toBe(false);
  await expect(other.backups.open((await one.backups.prepare(one.real)).text, PASSPHRASE)).rejects.toThrow('isn’t a complete backup from this app');
});

it('stops before it touches any data when a setting is wrong', async () => {
  await expect(start({ config: { ...TEST_CONFIG, repoName, sync: true } })).rejects.toThrow('without drive');
  expect((await indexedDB.databases()).map(({ name }) => name)).not.toContain(repoName);
});

it('keeps the demo away from real data', async () => {
  const core = await start();
  await core.real.edit(write('Mine'));
  core.enterDemo();
  await core.workspace.get().data.edit(write('Demo'));
  expect(core.workspace.get().mode).toBe('demo');
  core.leaveDemo();
  expect(Object.keys((await start()).real.get().data.records['notes'] ?? {})).toEqual(['Mine']);
  core.enterDemo();
  expect(Object.keys(core.workspace.get().data.get().data.records['notes'] ?? {})).toEqual(['d']);
});

describe('backups', () => {
  async function backedUp() {
    const core = await start();
    await core.real.edit(write('First'));
    await core.backups.setPassphrase(PASSPHRASE);
    return { core, prepared: await core.backups.prepare(core.real) };
  }

  it('turns green only on a yes, and remembers the question if the app closes', async () => {
    const { core, prepared } = await backedUp();
    expect(prepared.fileName).toMatch(new RegExp(`^${repoName}-\\d{4}-\\d{2}-\\d{2}-\\d{4}\\.backup$`));
    expect(prepared.text).not.toContain('First');
    await core.backups.share(prepared);
    expect(core.real.get().backup.unsavedChanges).toBe(1);
    const again = await start();
    expect(again.backups.wasInterrupted.get()).toBe(true);
    await again.backups.confirm(again.real);
    expect(again.real.get().backup).toMatchObject({ unsavedChanges: 0, firstUnsavedChangeAt: null });
    expect((await start()).backups.unfinished.get()).toBeNull();
  });

  it('restores on a new device, which then uses the same passphrase', async () => {
    const { core, prepared } = await backedUp();
    // Another device, as far as storage goes.
    await (await openDatabase(repoName)).clear('data');
    await (await openDatabase(repoName)).clear('settings');
    const fresh = await start();
    expect(await fresh.backups.open(prepared.text)).toBeNull();
    await expect(fresh.backups.open(prepared.text, 'not the passphrase')).rejects.toThrow('doesn’t open this backup');
    const opened = await fresh.backups.open(prepared.text, `  ${PASSPHRASE} `);
    expect(opened).not.toBeNull();
    if (opened) expect(await fresh.backups.restore(fresh.real, opened)).toBeNull();
    expect(fresh.real.get().data).toEqual(core.real.get().data);
    expect(fresh.backups.hasPassphrase.get()).toBe(true);
    expect(await fresh.backups.open(prepared.text)).not.toBeNull();
  });

  it('brings an old backup up to date, and refuses a damaged or newer one', async () => {
    const { prepared } = await backedUp();
    const updated = await start({ kinds: notes(works), version: '1.1.0' });
    expect((await updated.backups.open(prepared.text))?.data).toEqual({ formats: { notes: 2 }, records: { notes: { First: { title: 'First', colour: 'blue' } } } });
    await updated.real.edit((records) => records);
    const newer = (await updated.backups.prepare(updated.real)).text;
    await expect(updated.backups.open(prepared.text.slice(0, -20))).rejects.toThrow('isn’t a complete backup');
    await (await openDatabase(repoName)).clear('data');
    await expect((await start({ version: '1.2.0' })).backups.open(newer)).rejects.toThrow('newer version');
  });

  it('writes plain files when the app doesn’t encrypt', async () => {
    const core = await start({ config: { ...TEST_CONFIG, repoName, encrypt: false } });
    await core.real.edit(write('Plain'));
    const { text } = await core.backups.prepare(core.real);
    expect((await core.backups.open(text))?.data.records['notes']).toEqual({ Plain: { title: 'Plain' } });
    // As a version from before compression made it.
    expect((await core.backups.open(JSON.stringify({ app: repoName, fileVersion: 1, contents: { formats: { notes: 1 }, records: { notes: { a: { title: 'Older' } } }, createdAt: 1, appVersion: '0.4.0' } })))?.data.records['notes']).toEqual({ a: { title: 'Older' } });
    await expect(core.backups.open(JSON.stringify({ app: repoName, fileVersion: 1, contents: { formots: {}, records: {}, createdAt: 1 } }))).rejects.toThrow('damaged');
  });
});

describe('a file that can’t be trusted', () => {
  it('is never handed over as a backup when Restore would refuse it', async () => {
    const core = await start();
    await core.backups.setPassphrase(PASSPHRASE);
    const wrong = { ...core.real, get: () => ({ ...core.real.get(), data: { formats: { notes: 1 }, records: { notes: { n: { title: Infinity } } } } }) };
    await expect(core.backups.prepare(wrong)).rejects.toThrow('One note has no title.');
  });

  it('holds damaged data as it was found, for a fixed version to open', async () => {
    const damaged = { ...savedNotes(notes()), records: { notes: { n0: { title: 5 }, n1: { title: 'Fine' } } } };
    await (await openDatabase(repoName)).put('data', damaged, 'current');
    const core = await start();
    expect(core.damagedDocument).toEqual(damaged);
    await expect(core.backups.prepareDamaged(damaged)).rejects.toThrow('passphrase');
    await core.backups.setPassphrase(PASSPHRASE);
    const { fileName, text } = await core.backups.prepareDamaged(core.damagedDocument);
    expect(fileName).toContain('DAMAGED');
    await expect(core.backups.open(text)).rejects.toThrow('One note has no title.');
    const { notes: kind } = notes();
    if (kind) expect((await (await start({ kinds: { notes: { ...kind, problem: () => null } } })).backups.open(text))?.data.records).toEqual(damaged.records);
  });
});

it.each([
  ['drops a whole kind of data', () => ({})],
  ['adds a kind the app doesn’t have', (records: Records) => ({ ...records, others: {} })],
  ['leaves a record the app can’t use', (records: Records) => ({ ...records, notes: { n: { title: 5 } } })],
])('refuses a change that %s, and still opens afterwards', async (_, change) => {
  const core = await start();
  await core.real.edit(write('Kept'));
  expect(await core.real.edit(change)).not.toBeNull();
  const again = await start();
  expect(again.damage.get()).toBeNull();
  expect(Object.keys(again.real.get().data.records['notes'] ?? {})).toEqual(['Kept']);
});

it('finishes a restore even if the passphrase can’t be kept', async () => {
  const core = await start();
  await core.real.edit(write('First'));
  await core.backups.setPassphrase(PASSPHRASE);
  const { text } = await core.backups.prepare(core.real);
  const database = await openDatabase(repoName);
  await database.clear('data');
  await database.clear('settings');
  const fresh = await start();
  const opened = await fresh.backups.open(text, PASSPHRASE);
  // A lock that can't be saved, as on a full device.
  if (opened) expect(await fresh.backups.restore(fresh.real, { ...opened, lock: { key: (() => undefined) as never, salt: new Uint8Array(1), iterations: 1, madeAt: 1 } })).toBeNull();
  expect(Object.keys(fresh.real.get().data.records['notes'] ?? {})).toEqual(['First']);
  expect(fresh.backups.hasPassphrase.get()).toBe(false);
});

describe('an update that changes the format', () => {
  beforeEach(async () => {
    const core = await start();
    await core.real.edit(write('Kept'));
    await core.backups.setPassphrase(PASSPHRASE);
  });

  it('says how it went, and can go back to the rollback copy', async () => {
    const core = await start({ kinds: notes(works), version: '1.1.0' });
    expect(core.lastUpdate).toMatchObject({ from: '1.0.0', to: '1.1.0', countBefore: 1, countNow: 1, copiedAt: expect.any(Number) });
    await core.real.edit(write('Newer'));
    const copy = await core.rollbackCopy();
    expect(copy?.document.savedBy).toBe('1.0.0');
    if (copy) expect(await core.restoreRollback(copy)).toBeNull();
    expect(core.real.get().data.records['notes']).toEqual({ Kept: { title: 'Kept', colour: 'blue' } });
    expect((await start({ kinds: notes(works), version: '1.1.0' })).lastUpdate).toMatchObject({ from: '1.0.0' });
  });

  it('is view-only when it fails, and a backup made then opens in the fixed version', async () => {
    const broken = await start({ kinds: notes(fails), version: '1.1.0' });
    expect(broken.failure?.reason).toContain('One note had a date');
    expect(await broken.real.edit(write('No'))).not.toBeNull();
    const { text } = await broken.backups.prepare(broken.real);
    await broken.backups.share(await broken.backups.prepare(broken.real));
    await broken.backups.confirm(broken.real);
    const fixed = await start({ kinds: notes(works), version: '1.1.1' });
    expect(fixed.failure).toBeNull();
    expect(fixed.real.get()).toMatchObject({ data: { records: { notes: { Kept: { colour: 'blue' } } } }, backup: { unsavedChanges: 0 } });
    expect((await fixed.backups.open(text))?.data).toEqual(fixed.real.get().data);
  });
});

it('offers a way back when the saved data is damaged', async () => {
  await (await openDatabase(repoName)).put('data', { ...savedNotes(notes()), records: { notes: { n0: { title: 5 } } } }, 'current');
  const core = await start();
  expect(core.damage.get()).toBe('One note has no title.');
  expect(core.setup.get()).toBe('started');
});

it('lets Google’s page replace a screen only when nothing on it would be lost', async () => {
  let given: DriveParts | undefined;
  let isUnsaved = false;
  const plugin = { takeAnswer: () => null, open: async (parts: DriveParts) => { given = parts; return null; } } as unknown as DrivePlugin;
  const core = await start({ config: { ...TEST_CONFIG, repoName, drive: true, googleClientId: 'made-up' }, drivePlugin: plugin, isUnsavedScreen: () => isUnsaved });
  const mayLeave = (isScreenFree = false) => given?.mayLeaveNow(isScreenFree);
  expect(mayLeave()).toBe(true);
  isUnsaved = true;
  expect(mayLeave()).toBe(false);
  expect(mayLeave(true)).toBe(true);
  document.body.innerHTML = '<div data-holds></div>';
  expect(mayLeave(true)).toBe(false);
  document.body.innerHTML = '<input name="password">';
  expect(mayLeave(true)).toBe(false);
  document.body.innerHTML = '';
  // Undo ends when the page does.
  await core.real.edit(write('Just now'));
  expect(mayLeave(true)).toBe(false);
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000);
  expect(mayLeave(true)).toBe(true);
  vi.restoreAllMocks();
});
