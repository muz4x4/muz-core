import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { NewerVersionError, type RecordKinds } from '../domain';
import { fails, notes, savedNotes, works } from '../testing';
import { openDatabase, openRollback, type Database, type Rollback, type SavedDocument } from './database';
import { openSaved } from './openSaved';

let database: Database;
let rollback: Rollback;
let count = 0;
const old = savedNotes(notes());

beforeEach(async () => {
  count += 1;
  database = await openDatabase(`app-${count}`);
  rollback = await openRollback(`app-${count}`);
  await database.put('data', old, 'current');
});

const open = (kinds: RecordKinds, appVersion = '1.1.0', isTryingAgain = false) => openSaved({ repoName: `app-${count}`, database, rollback, kinds, appVersion, isTryingAgain, now: () => 100 });
const current = () => database.get('data', 'current');
const marker = () => rollback.get('state', 'marker');

/** A kind of data that an earlier release brought in. */
const lists = { one: 'List', many: 'Lists', problem: () => null, changes: [], samples: [] };

/** Lets everything through except what a test wants to go wrong. */
function breaking<T extends object>(target: T, method: string, replacement: (real: (...args: never[]) => unknown, ...args: never[]) => unknown): T {
  return new Proxy(target, {
    get(real, name) {
      const value = Reflect.get(real, name, real) as unknown;
      if (typeof value !== 'function') return value;
      const bound = value.bind(real) as (...args: never[]) => unknown;
      return name === method ? (...args: never[]) => replacement(bound, ...args) : bound;
    },
  });
}

describe('a format change that works', () => {
  it('changes every record and keeps the copy from before', async () => {
    const opened = await open(notes(works));
    expect(opened).toMatchObject({ stage: 'ready', changed: { copiedAt: 100 }, document: { formats: { notes: 2 }, revision: 6, savedBy: '1.1.0' } });
    expect((await current())?.records['notes']).toEqual({ n0: { title: 'Note 0', colour: 'blue' }, n1: { title: 'Note 1', colour: 'blue' }, n2: { title: 'Note 2', colour: 'blue' } });
    expect((await rollback.get('copy', 'latest'))?.document).toEqual(old);
    expect(await marker()).toBeUndefined();
  });

  it('isn’t done twice', async () => {
    await open(notes(works));
    expect(await open(notes(works))).toMatchObject({ stage: 'ready', changed: null });
  });

  it('starts over from what another window saved meanwhile', async () => {
    let hasSaved = false;
    const slow = { what: 'Slow', change: async (record: Record<string, unknown>) => {
      if (!hasSaved) {
        hasSaved = true;
        await database.put('data', { ...old, records: { notes: { n9: { title: 'New here' } } }, revision: 6 }, 'current');
      }
      return record;
    } };
    expect(await open(notes(slow))).toMatchObject({ stage: 'ready', document: { records: { notes: { n9: { title: 'New here' } } }, revision: 7 } });
  });
});

it('starts over from what an older window saved meanwhile, though it also gave a new kind of data its place', async () => {
  let hasSaved = false;
  const slow = { what: 'Slow', change: async (record: Record<string, unknown>) => {
    if (!hasSaved) {
      hasSaved = true;
      await database.put('data', { ...old, formats: { ...old.formats, lists: 1 }, records: { notes: { n9: { title: 'New here' } }, lists: {} }, revision: 6 }, 'current');
    }
    return record;
  } };
  expect(await open({ ...notes(slow), lists })).toMatchObject({ stage: 'ready', document: { records: { notes: { n9: { title: 'New here' } } } } });
});

describe('a format change that fails', () => {
  it('leaves the data as it was, with the reason, and doesn’t try again by itself', async () => {
    const reason = 'One note had a date the new version couldn’t read.';
    expect(await open(notes(works, fails))).toMatchObject({ stage: 'view-only', failure: { reason, appVersion: '1.1.0' } });
    expect(await current()).toEqual(old);
    expect(await marker()).toBeUndefined();
    // A step that works now would show if it were tried.
    expect(await open(notes(works, works))).toMatchObject({ stage: 'view-only', failure: { reason } });
  });

  it('is tried again when asked, or by the next version', async () => {
    await open(notes(fails));
    expect(await open(notes(works), '1.1.0', true)).toMatchObject({ stage: 'ready' });
    expect(await rollback.get('state', 'failure')).toBeUndefined();
    await database.put('data', { ...old, revision: 9 }, 'current');
    await open(notes(fails));
    expect(await open(notes(works), '1.1.1')).toMatchObject({ stage: 'ready' });
  });

  it.each([
    ['throws something unexpected', { what: 'Add a colour', change: () => { throw new TypeError('x is undefined'); } }, 'The step “Add a colour” didn’t work for one note.'],
    ['leaves a record the app can’t use', { what: 'Drop the title', change: () => ({}) }, 'One note has no title.'],
  ])('is undone when it %s', async (_, step, reason) => {
    expect(await open(notes(step))).toMatchObject({ stage: 'view-only', failure: { reason } });
    expect(await current()).toEqual(old);
  });

  it('puts the copy back when the data was saved in its new form but doesn’t read back the same', async () => {
    let reads = 0;
    const real = database;
    // The second read is the check after saving.
    database = breaking(real, 'get', async (get, ...args) => {
      const found = (await get(...args)) as SavedDocument;
      reads += 1;
      return reads === 2 ? { ...found, records: {} } : found;
    });
    expect(await open(notes(works))).toMatchObject({ stage: 'view-only', failure: { reason: 'Your data didn’t save properly in its new form.' } });
    // The number goes up, so a window still holding the changed data can't save over it.
    expect(await real.get('data', 'current')).toEqual({ ...old, revision: 7 });
  });
});

describe('when there is no safety copy', () => {
  it('doesn’t start when there is no room, and never brings back the copy from an earlier change', async () => {
    await open(notes(works));
    const edited = { ...((await current()) as SavedDocument), records: { notes: { n0: { title: 'Written since', colour: 'blue' } } }, revision: 7 };
    await database.put('data', edited, 'current');
    const real = rollback;
    rollback = breaking(real, 'put', (put, ...args) => (args[0] === 'copy' as never ? Promise.reject(new DOMException('Full', 'QuotaExceededError')) : put(...args)));
    expect(await open(notes(works, works), '1.2.0')).toMatchObject({ stage: 'view-only', failure: { reason: expect.stringContaining('enough free space') } });
    expect(await current()).toEqual(edited);
    expect((await real.get('copy', 'latest'))?.document).toEqual(old);
  });

  it('doesn’t start when the copy doesn’t read back the same', async () => {
    rollback = breaking(rollback, 'get', async (get, ...args) => (args[0] === 'copy' as never ? undefined : get(...args)));
    expect(await open(notes(works))).toMatchObject({ stage: 'view-only', failure: { reason: expect.stringContaining('couldn’t be checked') } });
    expect(await current()).toEqual(old);
  });
});

describe('a change that was cut off', () => {
  beforeEach(async () => {
    await rollback.put('copy', { document: old, madeAt: 50, toFormats: { notes: 2 } }, 'latest');
    await rollback.put('state', { startedAt: 50, appVersion: '1.1.0' }, 'marker');
  });

  it('puts the copy back first, says so, and waits to be asked', async () => {
    await database.put('data', { ...old, formats: { notes: 2 }, records: { notes: {} }, revision: 6 }, 'current');
    expect(await open(notes(works))).toMatchObject({ stage: 'view-only', failure: { reason: 'The app was closed before the update had finished. To finish it now, tap Try again.' } });
    expect(await current()).toEqual({ ...old, revision: 7 });
    expect(await marker()).toBeUndefined();
    expect(await open(notes(works), '1.1.0', true)).toMatchObject({ stage: 'ready' });
  });

  it('puts the copy back when the data is gone altogether', async () => {
    await database.delete('data', 'current');
    await open(notes(works));
    expect((await current())?.records).toEqual(old.records);
  });

  it('keeps what an older window saved since, because the change had saved nothing', async () => {
    const since = { ...old, records: { notes: { n9: { title: 'New here' } } }, revision: 6 };
    await database.put('data', since, 'current');
    await open(notes(works));
    expect(await current()).toEqual(since);
  });

  it('keeps what an older window saved since, though it also gave a new kind of data its place', async () => {
    const since = { ...old, formats: { ...old.formats, lists: 1 }, records: { notes: { n9: { title: 'New here' } }, lists: {} }, revision: 6 };
    await database.put('data', since, 'current');
    await open({ ...notes(works), lists });
    expect(await current()).toEqual(since);
  });

  it('still opens, to look and back up, when there is no room to note the reason', async () => {
    const real = rollback;
    rollback = breaking(real, 'transaction', () => { throw new DOMException('Full', 'QuotaExceededError'); });
    expect(await open(notes(works))).toMatchObject({ stage: 'view-only', document: old, failure: { reason: 'The app was closed before the update had finished. To finish it now, tap Try again.' } });
    rollback = real;
    expect(await open(notes(works), '1.1.1')).toMatchObject({ stage: 'ready' });
  });

  it('goes straight to a newer version’s change', async () => {
    expect(await open(notes(works), '1.1.1')).toMatchObject({ stage: 'ready', document: { formats: { notes: 2 } } });
  });
});

describe('opening', () => {
  it('starts new when nothing is saved', async () => {
    await database.delete('data', 'current');
    expect(await open(notes())).toEqual({ stage: 'new' });
  });

  it('refuses data from a newer version, and leaves it alone', async () => {
    const newer = { ...old, formats: { notes: 9 } };
    await database.put('data', newer, 'current');
    await expect(open(notes())).rejects.toThrow(NewerVersionError);
    expect(await current()).toEqual(newer);
  });

  it.each([
    ['a record is wrong', { ...old, records: { notes: { n0: { title: 4 } } } }],
    ['records are missing', { ...old, records: {} }],
    ['it has no format', { ...old, formats: undefined }],
  ])('says the data is damaged when %s, and leaves it alone', async (_, damaged) => {
    await database.put('data', damaged as never, 'current');
    expect(await open(notes())).toMatchObject({ stage: 'damaged' });
    expect(await current()).toEqual(damaged);
  });

  it('gives a new kind of data a place without a format change', async () => {
    const kinds = { ...notes(), lists: { one: 'List', many: 'Lists', problem: () => null, changes: [], samples: [], first: () => ({ main: { title: 'Main' } }) } };
    expect(await open(kinds)).toMatchObject({ stage: 'ready', changed: null, document: { formats: { notes: 1, lists: 1 }, records: { lists: { main: { title: 'Main' } } } } });
  });
});
