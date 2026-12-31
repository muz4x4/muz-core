// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NEVER_CHANGED } from '../domain';
import { createDataStore } from '../services';
import { openDatabase, type Database } from './database';
import { createRepository } from './repository';
import { createSaveLimit } from './saveLimit';
import { createSettings } from './settings';

let database: Database;
let count = 0;
beforeEach(async () => {
  database = await openDatabase(`limit-${(count += 1)}`);
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
});
afterEach(() => void vi.useRealTimers());

const STUCK = 'This device has stopped saving. Close the app fully';
/** Storage that says nothing until it is let go. */
function stickPut(): () => void {
  let letGo = () => {};
  const gate = new Promise<void>((resolve) => { letGo = resolve; });
  const real = database.put.bind(database) as (...values: unknown[]) => unknown;
  let isFirst = true;
  database = new Proxy(database, {
    get(target, name) {
      const found: unknown = Reflect.get(target, name);
      if (typeof found !== 'function') return found;
      if (name !== 'put') return found.bind(target) as unknown;
      return (...values: unknown[]) => {
        if (!isFirst) return real(...values);
        isFirst = false;
        return gate.then(() => real(...values));
      };
    },
  });
  return letGo;
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

it('stops waiting after 15 seconds awake, refuses what comes behind it, and goes on once it has ended', async () => {
  const limit = createSaveLimit();
  let finish = () => {};
  const stuck = limit(() => new Promise<void>((resolve) => { finish = resolve; }));
  const said = expect(stuck).rejects.toThrow(STUCK);
  await vi.advanceTimersByTimeAsync(14_000);
  expect(await limit(async () => 'fine')).toBe('fine');
  await vi.advanceTimersByTimeAsync(1_000);
  await said;
  const next = vi.fn(async () => 'fine');
  await expect(limit(next)).rejects.toThrow(STUCK);
  expect(next).not.toHaveBeenCalled();
  finish();
  await settle();
  expect(await limit(next)).toBe('fine');
});

it('a setting that goes in late doesn’t replace what was wanted since', async () => {
  const letGo = stickPut();
  const settings = createSettings(database);
  const draft = { id: '1', kind: 'notes', name: 'Old', canSave: true, values: {} };
  const said = expect(settings.set('draft', draft)).rejects.toThrow(STUCK);
  await vi.advanceTimersByTimeAsync(15_000);
  await said;
  // The user has saved it by now.
  await expect(settings.remove('draft')).rejects.toThrow(STUCK);
  await expect(settings.set('setup', 'done')).rejects.toThrow(STUCK);
  await expect(settings.set('backupLock', { salt: new Uint8Array(1) } as never)).rejects.toThrow(STUCK);
  letGo();
  await settle();
  expect(await settings.get('draft')).toBeUndefined();
  expect(await settings.get('setup')).toBe('done');
  // The user was told that this one wasn't set.
  expect(await settings.get('backupLock')).toBeUndefined();
  await settings.set('setup', 'started');
  expect(await settings.read('setup')).toBe('started');
});

it('data that goes in late is never written over, and nothing is left waiting', async () => {
  const data = { formats: { notes: 1 }, records: { notes: {} } };
  const withNote = (title: string) => ({ notes: { [title]: { title } } });
  let letGo = () => {};
  const gate = new Promise<void>((resolve) => { letGo = resolve; });
  const real = database.transaction.bind(database);
  let isStuck = true;
  const slow = new Proxy(database, {
    get(target, name) {
      const found: unknown = Reflect.get(target, name);
      if (name === 'transaction') {
        return (...values: Parameters<typeof real>) => {
          if (!isStuck) return real(...values);
          isStuck = false;
          return { store: { get: () => gate.then(() => undefined), put: (value: never) => database.put('data', value, 'current') }, done: Promise.resolve() };
        };
      }
      return typeof found === 'function' ? found.bind(target) as unknown : found;
    },
  });
  const store = createDataStore(createRepository(slow, '1.0.0', 0), { data, backup: NEVER_CHANGED }, { check: () => undefined });
  const saving = store.edit(() => withNote('First'));
  await vi.advanceTimersByTimeAsync(14_000);
  expect(store.isSaving()).toBe(true);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(await saving).toContain(STUCK);
  // An update may go ahead now, and the screen shows what is known to be saved.
  expect(store.isSaving()).toBe(false);
  expect(store.saveProblem.get()).toContain('check that your last change is there');
  expect(store.get().data).toBe(data);
  letGo();
  await settle();
  expect(await store.edit(() => withNote('Second'))).toContain(STUCK);
  await expect(store.isCurrent()).rejects.toThrow(STUCK);
  expect((await database.get('data', 'current'))?.records).toEqual(withNote('First'));
});
