// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CoreContext, createUpdates, currentRoute, startCore, whatHolds, type Core, type RecordKinds } from '../core';
import { openDatabase } from '../core/storage';
import { fails } from '../core/testing';
import { App } from './App';
import { config } from './config';
import { demo } from './demo';
import { extras } from './extras';
import { records } from './records';
import { holdsWork, SCREENS } from './unsavedScreens';

let count = 0;
let repoName = '';
beforeEach(() => {
  repoName = `screens-${(count += 1)}`;
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  Element.prototype.scrollTo = () => undefined;
  sessionStorage.clear();
  location.hash = '';
});
afterEach(cleanup);

const start = (kinds: RecordKinds = records, version = '1.0.0') => startCore({
  config: { ...config, repoName }, kinds: Object.assign({}, kinds, ...extras.map((extra) => extra.kinds)), version, updates: createUpdates(repoName, version, () => false), demo, isUnsavedScreen: () => holdsWork(currentRoute().screen),
});
const show = (core: Core) => act(async () => void render(<CoreContext value={core}><App /></CoreContext>));
async function started() {
  const core = await start();
  await core.real.edit((now) => ({ ...now, ...demo() }));
  core.setSetup('done');
  return core;
}

describe.each([...Object.keys(SCREENS), ...extras.map((extra) => extra.screen)])('the screen “%s”', (name) => {
  it('opens with your data and in the demo, with the bar and a way back', async () => {
    const core = await started();
    location.hash = name === 'item' ? '#/item/bike' : `#/${name}`;
    await show(core);
    for (const mode of ['real', 'demo']) {
      if (mode === 'demo') await act(async () => core.enterDemo());
      expect(screen.getByRole('button', { name: 'Settings' })).toBeTruthy();
      expect(screen.getAllByRole('button', { name: /^Version 1\.0\.0/ })[0]).toBeTruthy();
      expect(screen.queryByRole('button', { name: /^Backup: / }) === null).toBe(mode === 'demo');
      if (name !== '') expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
    }
  });

  it('holds an update only if it is listed as holding work', async () => {
    const core = await start();
    location.hash = `#/${name}`;
    expect(whatHolds(core.real, holdsWork(currentRoute().screen))).toBe(name in SCREENS && SCREENS[name as keyof typeof SCREENS] === 'holds' ? 'screen' : null);
  });
});

it('starts with three choices, and the line about risk', async () => {
  await show(await start());
  for (const name of [/^Try the demo/, /^Set up/, /^Restore/]) expect(screen.getByRole('button', { name })).toBeTruthy();
  expect(screen.getByText(/Free to use at your own risk/)).toBeTruthy();
});

it('saves an item as it is typed, and never half an amount', async () => {
  const user = userEvent.setup();
  const core = await started();
  location.hash = '#/item/bike';
  await show(core);
  const amount = screen.getByLabelText('Amount');
  await user.clear(amount);
  await user.type(amount, '99.5x');
  expect(screen.getByText(/isn’t saved/)).toBeTruthy();
  await user.type(amount, '{Backspace}');
  await user.type(screen.getByLabelText('Title'), '!');
  const saved = (await start()).real.get().data.records['items']?.['bike'];
  expect(saved).toMatchObject({ amount: 99.5, title: 'Bike service!' });
  // Nothing typed is unsaved, so only Undo could hold an update once the user leaves the box.
  await act(async () => (document.activeElement as HTMLElement).blur());
  expect(core.hold()).toBe('undo');
});

it('shows a save that failed over any screen', async () => {
  const [one, other] = [await started(), await start()];
  await show(one);
  await other.real.edit((now) => ({ ...now, ...demo() }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Bike service is done' }));
  expect(await screen.findByRole('alertdialog', { name: 'That wasn’t saved' })).toBeTruthy();
});

it('shows old data in a plain list when an update failed, with backup but no editing', async () => {
  await started();
  const items = records['items'];
  if (!items) throw new Error('No items');
  await show(await start({ items: { ...items, changes: [fails] } }, '1.1.0'));
  expect(screen.getByRole('alert').textContent).toMatch(/Your data is back as it was\.One note had a date/);
  expect(screen.getByText('View only')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Add item' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: /^Bike service/ }));
  expect(screen.getByText('Amount: 180')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Back up' }));
  expect(screen.getByRole('button', { name: 'Choose a passphrase first' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Restore/ })).toBeNull();
});

it('shows what can still be read of damaged data, and lets it be kept', async () => {
  await started();
  const database = await openDatabase(repoName);
  const document = await database.get('data', 'current');
  if (!document) throw new Error('Nothing saved');
  Object.assign(document.records['items']?.['bike'] ?? {}, { amount: Infinity, savedAt: Infinity });
  await database.put('data', document, 'current');
  await show(await start());
  expect(screen.getByRole('alert').textContent).toBe('One item has an amount that can’t be read.');
  await userEvent.click(screen.getByRole('button', { name: /^Bike service/ }));
  expect(screen.getByText(/^Saved at: /)).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Camping stove/ })).toBeTruthy();
  expect(screen.getByText(/^Version 1\.0\.0\./)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Choose a passphrase to save it to a file' }));
  expect(screen.getByRole('checkbox')).toBeTruthy();
});
