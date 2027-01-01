// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { createStore, type Core, type UpdateState } from '../services';
import { CoreContext } from './hooks';
import { Strip } from './Strip';

afterEach(cleanup);

const READY: UpdateState = { stage: 'ready', version: '1.1.0', isOverdue: true, hasTried: false };
const button = (name: string) => screen.queryByRole('button', { name });

it.each([[null], [{ reason: 'Made to fail' }]])('keeps its box while a newer version arrives, with nothing in it to begin (failed update: %o)', async (failure) => {
  const state = createStore<UpdateState>(READY);
  const switchNow = vi.fn();
  const core = {
    config: {}, kinds: {}, drive: null, version: '1.0.0', failure, hold: () => null, updates: { state, switchNow },
    backups: { unfinished: createStore(null) }, workspace: createStore({ mode: 'real', draft: createStore(null) }),
    real: createStore({ backup: { unsavedChanges: 1, firstUnsavedChangeAt: Date.now(), lastBackupAt: null } }),
  } as unknown as Core;
  render(<CoreContext value={core}><Strip /></CoreContext>);
  await userEvent.click(button('Update now') as HTMLElement);
  const inBox = () => [...screen.getByRole('alertdialog').querySelectorAll('button')].map(({ textContent }) => textContent);
  expect(inBox()).toEqual(['Back up first', 'Update now', 'Close']);
  await userEvent.click(screen.getAllByRole('button', { name: 'Update now' }).at(-1) as HTMLElement);
  expect(switchNow).toHaveBeenCalledTimes(1);
  expect(inBox()).toEqual(['Updating…']);
  act(() => state.set({ stage: 'downloading', isSlow: false, hasReopened: false }));
  expect(inBox()).toEqual([]);
  act(() => state.set(READY));
  expect(inBox()).toEqual(['Updating…']);
});
