import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { checkRecords, NEVER_CHANGED, type Records } from '../domain';
import { createRepository, forgetful, openDatabase, type Database, type Repository } from '../storage';
import { notes, savedNotes } from '../testing';
import { createDataStore } from './dataStore';

const first = savedNotes(notes(), 1, 0);
const state = { data: { formats: first.formats, records: first.records }, backup: NEVER_CHANGED };
const title = (words: string) => (records: Records): Records => ({ ...records, notes: { n0: { title: words } } });
const store = (repository: Repository = forgetful, isViewOnly = false) => createDataStore(repository, state, { isViewOnly, now: () => 1, check: (data) => checkRecords(data, notes()) });
const titleOf = (data: ReturnType<typeof store>) => data.get().data.records['notes']?.['n0']?.['title'];

describe('undo and redo', () => {
  it('walks back and forward, and a new change ends redo', async () => {
    const data = store();
    await data.edit(title('A'));
    await data.edit(title('B'));
    await data.undo();
    expect(titleOf(data)).toBe('A');
    await data.redo();
    expect(titleOf(data)).toBe('B');
    await data.undo();
    await data.edit(title('C'));
    await data.redo();
    expect(titleOf(data)).toBe('C');
    await data.undo();
    await data.undo();
    await data.undo();
    expect(titleOf(data)).toBe('Note 0');
  });

  it('undoes the letters typed in one box together', async () => {
    const data = store();
    for (const typed of ['H', 'He', 'Hey']) await data.edit(title(typed), 'box 1');
    await data.edit(title('Hey you'), 'box 2');
    await data.undo();
    expect(titleOf(data)).toBe('Hey');
    await data.undo();
    expect(titleOf(data)).toBe('Note 0');
  });
});

it('counts changes that aren’t backed up, and a restored backup counts as backed up', async () => {
  const data = store();
  await data.edit(title('A'));
  await data.edit((records) => records);
  expect(data.get().backup.unsavedChanges).toBe(1);
  await data.replaceAll(state.data, 77);
  expect(data.get().backup).toEqual({ ...NEVER_CHANGED, lastBackupAt: 77, lastChangeAt: 77 });
  expect(data.steps.get().past).toEqual([]);
});

it('never shows a change that wasn’t saved', async () => {
  const data = store({ save: () => Promise.reject(new DOMException('Full', 'QuotaExceededError')) });
  expect(await data.edit(title('A'))).toContain('wouldn’t save');
  expect(titleOf(data)).toBe('Note 0');
  expect(data.saveProblem.get()).toContain('wouldn’t save');
  expect(data.isSaving()).toBe(false);
});

it('refuses a change that would leave a record the app couldn’t open again', async () => {
  const data = store();
  expect(await data.edit((records) => ({ ...records, notes: { n0: { title: 5 } } }))).toContain('One note has no title.');
  expect(await data.replaceAll({ ...state.data, records: { notes: { n0: {} } } }, 1)).toContain('One note has no title.');
  expect(titleOf(data)).toBe('Note 0');
  expect(data.saveProblem.get()).toContain('One note has no title.');
});

it('changes nothing while view-only, except that a backup was made', async () => {
  const data = store(forgetful, true);
  expect(await data.edit(title('A'))).toContain('look');
  expect(await data.replaceAll(state.data, 1)).toContain('look');
  expect(titleOf(data)).toBe('Note 0');
  expect(await data.confirmBackup(1, 0)).toBeNull();
  expect(data.get().backup.lastBackupAt).toBe(1);
});

describe('two windows', () => {
  let database: Database;
  let count = 0;
  beforeEach(async () => { database = await openDatabase(`windows-${(count += 1)}`); });

  it('refuses a save over what the other one saved', async () => {
    const [one, other] = [store(createRepository(database, '1.0.0', 0)), store(createRepository(database, '1.0.0', 0))];
    expect(await one.edit(title('From one'))).toBeNull();
    expect(await other.edit(title('From the other'))).toContain('another window');
    expect(await one.edit(title('One again'))).toBeNull();
    expect((await database.get('data', 'current'))?.records['notes']).toEqual({ n0: { title: 'One again' } });
  });

  it('keeps damaged data aside when a good copy takes its place', async () => {
    await database.put('data', { revision: 4, broken: true } as never, 'current');
    const data = store(createRepository(database, '1.0.0', 0, true));
    expect(await data.replaceAll(state.data, 1)).toBeNull();
    expect(await data.edit(title('Next'))).toBeNull();
    expect(await database.get('data', 'unreadable-4')).toEqual({ revision: 4, broken: true });
    expect(await database.get('data', 'current')).toMatchObject({ revision: 6 });
  });
});
