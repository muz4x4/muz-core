// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { UpdateState, Updates } from './services';
import { createStore } from './services/store';
import { openDatabase } from './storage';
import { openApp } from './start';
import { notes, savedNotes, TEST_CONFIG } from './testing';

const state = createStore<UpdateState>({ stage: 'current' });
const updates = { version: '1.0.0', state, check: vi.fn(async () => 'found' as const), switchNow: vi.fn(), reopen: vi.fn(), history: () => [] } satisfies Updates;
let mayReopen = () => false;
vi.mock('./services/updates', () => ({
  switchBeforeStart: async () => false,
  createUpdates: (_name: string, _version: string, may: () => boolean) => { mayReopen = may; return updates; },
}));

let repoName = '';
let count = 0;
beforeEach(() => {
  repoName = `start-${(count += 1)}`;
  document.body.innerHTML = '<div id="root"></div>';
  state.set({ stage: 'current' });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
const open = () => act(() => openApp({ config: { ...TEST_CONFIG, repoName }, kinds: notes(), version: '1.0.0', demo: () => ({}), isUnsavedScreen: () => false }, <p>The app</p>));

it('still gets a fixed version when the data can’t be opened', async () => {
  await (await openDatabase(repoName)).put('data', { ...savedNotes(notes()), formats: { notes: 9 } }, 'current');
  await open();
  expect(screen.getByRole('heading', { name: 'Update the app' })).toBeTruthy();
  expect(screen.getByText(/^Version 1\.0\.0\./)).toBeTruthy();
  expect(mayReopen()).toBe(true);
  // It looks for one by itself, and again when asked.
  expect(updates.check).toHaveBeenCalledTimes(1);
  await act(async () => screen.getByRole('button', { name: 'Try again' }).click());
  expect(updates.check).toHaveBeenCalledTimes(2);
  act(() => state.set({ stage: 'downloading', isSlow: false, hasReopened: false }));
  expect(screen.getByText(/Getting the new version/)).toBeTruthy();
  act(() => state.set({ stage: 'ready', version: '1.0.1', isOverdue: false, hasTried: false }));
  await act(async () => screen.getByRole('button', { name: 'Update now' }).click());
  expect(updates.switchNow).toHaveBeenCalled();
});

it('says so when the data takes too long to open, never reopens before that, and opens once it can', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  // Another window holds it.
  let letGo: () => void = () => undefined;
  const isFree = new Promise<void>((resolve) => { letGo = resolve; });
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: async (_: string, run: () => unknown) => { await isFree; return run(); } } });
  const opening = openApp({ config: { ...TEST_CONFIG, repoName }, kinds: notes(), version: '1.0.0', demo: () => ({}), isUnsavedScreen: () => false }, <p>The app</p>);
  await act(async () => { await vi.advanceTimersByTimeAsync(9_000); });
  expect(mayReopen()).toBe(false);
  await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
  expect(screen.getByRole('alert').textContent).toContain('taking a long time');
  expect(mayReopen()).toBe(true);
  vi.useRealTimers();
  await act(async () => { letGo(); await opening; });
  expect(screen.getByText('The app')).toBeTruthy();
  Reflect.deleteProperty(navigator, 'locks');
});
