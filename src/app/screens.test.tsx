// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CoreContext, createUpdates, currentRoute, startCore, whatHolds, type Core, type RecordKinds } from '../core';
import { drivePlugin } from '../core/plugins';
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
/** The app looks for work every second or so. Left running, that outlives the pretend page on a slow machine, and fails the run. */
const clocks: ReturnType<typeof setInterval>[] = [];
const setAnInterval = globalThis.setInterval;
globalThis.setInterval = ((...given: Parameters<typeof setInterval>) => {
  const clock = setAnInterval(...given);
  clocks.push(clock);
  return clock;
}) as typeof setInterval;
afterEach(() => {
  cleanup();
  for (const clock of clocks.splice(0)) clearInterval(clock);
});

const start = (kinds: RecordKinds = records, version = '1.0.0', encrypt = config.encrypt) => startCore({
  // Private links go only with no passphrase.
  drivePlugin, config: { ...config, repoName, encrypt, ...(encrypt ? { googleLinkKey: '' } : {}) }, kinds: Object.assign({}, kinds, ...extras.map((extra) => extra.kinds)), version, updates: createUpdates(repoName, version, () => false), demo, isUnsavedScreen: () => holdsWork(currentRoute().screen),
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
    location.hash = name === 'item' ? '#/item/bike' : name === 'add' ? '#/add/one' : `#/${name}`;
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
    expect(whatHolds(core.workspace.get(), holdsWork(currentRoute().screen))).toBe(name in SCREENS && SCREENS[name as keyof typeof SCREENS] === 'holds' ? 'screen' : null);
  });
});

it('starts with three choices, and the line about risk', async () => {
  await show(await start());
  for (const name of [/^Try the demo/, /^Set up/, /^Look at someone/]) expect(screen.getByRole('button', { name })).toBeTruthy();
  expect(screen.getByText(/Free to use at your own risk/)).toBeTruthy();
});

const typing = async (core: Core, address: string) => {
  location.hash = address;
  await show(core);
  return userEvent.setup();
};
const savedItem = async (id: string) => (await start()).real.get().data.records['items']?.[id];

it('saves an item only when Save is tapped, as one change', async () => {
  const core = await started();
  const before = core.real.get().backup.unsavedChanges;
  const user = await typing(core, '#/item/bike');
  const save = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
  expect(save().disabled).toBe(true);
  await user.type(screen.getByLabelText('Title'), '!');
  await user.clear(screen.getByLabelText('Amount'));
  await user.type(screen.getByLabelText('Amount'), '99.5');
  expect(screen.getByText('Not saved yet.')).toBeTruthy();
  expect(await savedItem('bike')).toMatchObject({ amount: 180, title: 'Bike service' });
  expect(core.real.get().backup.unsavedChanges).toBe(before);
  expect(core.hold()).toBe('draft');
  await user.click(save());
  expect(await savedItem('bike')).toMatchObject({ amount: 99.5, title: 'Bike service!' });
  expect(core.real.get().backup.unsavedChanges).toBe(before + 1);
  expect(core.hold()).toBe('undo');
  await act(async () => void (await core.real.undo()));
  expect(await savedItem('bike')).toMatchObject({ amount: 180, title: 'Bike service' });
});

it('has nothing to save once a box is back as it was', async () => {
  const core = await started();
  const user = await typing(core, '#/item/bike');
  await user.type(screen.getByLabelText('Title'), '!{Backspace}');
  await user.clear(screen.getByLabelText('Amount'));
  await user.type(screen.getByLabelText('Amount'), '180');
  await user.tab();
  expect(core.workspace.get().draft.get()).toBeNull();
});

it('never saves half an amount, and says why', async () => {
  const core = await started();
  const user = await typing(core, '#/item/bike');
  await user.type(screen.getByLabelText('Amount'), 'x');
  expect(screen.getByText(/isn’t an amount/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(await savedItem('bike')).toMatchObject({ amount: 180 });
  await user.click(screen.getByRole('button', { name: 'Back' }));
  const question = screen.getByRole('alertdialog', { name: 'Discard what you typed in “Bike service”?' });
  expect(within(question).queryByRole('button', { name: 'Save' })).toBeNull();
});

it('asks before leaving something unsaved, whichever way the user goes', async () => {
  const core = await started();
  const user = await typing(core, '#/item/bike');
  await user.type(screen.getByLabelText('Title'), '!');
  await user.click(screen.getByRole('button', { name: 'Settings' }));
  await user.click(screen.getByRole('button', { name: 'Keep editing' }));
  expect(screen.getByLabelText<HTMLInputElement>('Title').value).toBe('Bike service!');
  expect(location.hash).toBe('#/item/bike');
  await user.click(screen.getByRole('button', { name: 'Settings' }));
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Save' }));
  expect(await screen.findByRole('heading', { name: 'Settings' })).toBeTruthy();
  expect(await savedItem('bike')).toMatchObject({ title: 'Bike service!' });

  await act(async () => { location.hash = '#/add/new-one'; });
  await user.type(await screen.findByLabelText('Title'), 'Hat');
  await user.click(screen.getByRole('button', { name: /^Backup: / }));
  await user.click(screen.getByRole('button', { name: 'Discard' }));
  expect(await screen.findByRole('heading', { name: 'Backup' })).toBeTruthy();
  expect(await savedItem('new-one')).toBeUndefined();
  expect(core.workspace.get().draft.get()).toBeNull();
});

it('gives back what was typed if the app closed before it was saved', async () => {
  const user = await typing(await started(), '#/add/new-one');
  await user.type(screen.getByLabelText('Title'), 'Hat');
  cleanup();
  location.hash = '';
  const core = await start();
  expect(core.real.get().data.records['items']).not.toHaveProperty('new-one');
  await show(core);
  expect(screen.getByLabelText<HTMLInputElement>('Title').value).toBe('Hat');
  expect(screen.getByText(/before the app closed/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(await savedItem('new-one')).toMatchObject({ title: 'Hat' });
  expect((await start()).workspace.get().draft.get()).toBeNull();
});

it('keeps what was typed when the device won’t save it', async () => {
  const [one, other] = [await started(), await start()];
  const user = await typing(one, '#/item/bike');
  await user.type(screen.getByLabelText('Title'), '!');
  await other.real.edit((now) => ({ ...now, ...demo() }));
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByRole('alertdialog', { name: 'That wasn’t saved' })).toBeTruthy();
  expect(one.workspace.get().draft.get()?.values).toEqual({ title: 'Bike service!' });
});

describe('an update that is ready', () => {
  const ready = (core: Core) => {
    const switchNow = vi.fn();
    return { switchNow, core: { ...core, updates: { ...core.updates, state: { get: () => READY, subscribe: () => () => undefined }, switchNow } } };
  };
  const READY = { stage: 'ready', version: '9.0.0', isOverdue: false, hasTried: false } as const;
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] }));
  afterEach(() => void vi.useRealTimers());
  /** A second at a time, as it passes for the user. */
  const wait = async (time: number) => {
    for (let passed = 0; passed < time; passed += 1_000) await act(async () => void vi.advanceTimersByTime(1_000));
  };

  it('asks for an unsaved item once the user has paused, saves it, and updates', async () => {
    const { switchNow, core } = ready(await started());
    const user = await typing(core, '#/item/bike');
    await user.type(screen.getByLabelText('Title'), '!');
    await wait(9_000);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await wait(3_000);
    const question = screen.getByRole('alertdialog', { name: 'Update ready' });
    expect(question.textContent).toContain('Save this item to finish updating. It only takes a few seconds.');
    await user.click(within(question).getByRole('button', { name: 'Save and update' }));
    expect(await savedItem('bike')).toMatchObject({ title: 'Bike service!' });
    await vi.waitFor(() => expect(switchNow).toHaveBeenCalled());
  });

  it('says that touching the screen is what holds it, and only then', async () => {
    const core = await start();
    core.setSetup('done');
    const overdue = { ...READY, isOverdue: true };
    location.hash = '#/help';
    await show({ ...core, updates: { ...core.updates, state: { get: () => overdue, subscribe: () => () => undefined } } });
    await act(async () => void window.dispatchEvent(new Event('pointerdown')));
    await wait(1_000);
    expect(screen.getByText(/once you haven’t touched the screen for 10 seconds/)).toBeTruthy();
    await wait(25_000);
    expect(screen.getByText(/the cause isn’t known/)).toBeTruthy();
  });

  it('leaves only the small message after Later', async () => {
    const { switchNow, core } = ready(await started());
    const user = await typing(core, '#/item/bike');
    await user.type(screen.getByLabelText('Title'), '!');
    await wait(12_000);
    await user.click(screen.getByRole('button', { name: 'Later' }));
    await wait(50 * 60_000);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByText('Save your item to finish.')).toBeTruthy();
    await wait(15 * 60_000);
    expect(screen.getByRole('alertdialog', { name: 'Update ready' })).toBeTruthy();
    expect(switchNow).not.toHaveBeenCalled();
  });

  it('offers to discard an item that can’t be saved yet', async () => {
    const { switchNow, core } = ready(await started());
    const user = await typing(core, '#/item/bike');
    await user.type(screen.getByLabelText('Amount'), 'x');
    await wait(12_000);
    expect(screen.getByRole('alertdialog').textContent).toContain('Finish or discard this item to update.');
    expect(screen.getByRole('button', { name: 'Go back to it' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Discard and update' }));
    await vi.waitFor(() => expect(switchNow).toHaveBeenCalled());
    expect(core.workspace.get().draft.get()).toBeNull();
  });

  it('is held by Undo only until five minutes after the last touch', async () => {
    const core = await started();
    const user = await typing(core, '');
    await user.click(screen.getByRole('checkbox', { name: 'Bike service is done' }));
    await vi.waitFor(() => expect(core.hold()).toBe('undo'));
    await wait(4 * 60_000);
    await user.click(screen.getByRole('heading', { name: 'Items' }));
    await wait(299_000);
    expect(core.hold()).toBe('undo');
    await wait(2_000);
    expect(core.hold()).toBeNull();
    // What isn't saved is held for good.
    await user.click(screen.getByRole('button', { name: /^Camping stove/ }));
    await user.type(screen.getByLabelText('Title'), '!');
    await wait(10 * 60_000);
    expect(core.hold()).toBe('draft');
  });

  it('says nothing over the screen when nobody is holding it up', async () => {
    await show(ready(await start()).core);
    await wait(60_000);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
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
  await show(await start({ items: { ...items, changes: [...items.changes, fails] } }, '1.1.0'));
  expect(screen.getByRole('alert').textContent).toMatch(/^The update didn’t workYour data is safe, and is back as it was\. You don’t need to do anything\. You can look at your items and back up, and editing will return when a fixed version arrives\.Why: One note had a date/);
  expect(screen.getByText('View only')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Add item' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: /^Bike service/ }));
  expect(screen.getByText('Amount: 180')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Back up' }));
  expect(await screen.findByRole('button', { name: 'Back up to a file instead' })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'More options' }));
  expect(screen.queryByText(/[Rr]estore/)).toBeNull();
});

it('shows what can still be read of damaged data, and lets it be kept', async () => {
  await started();
  const database = await openDatabase(repoName);
  const document = await database.get('data', 'current');
  if (!document) throw new Error('Nothing saved');
  Object.assign(document.records['items']?.['bike'] ?? {}, { amount: Infinity, savedAt: Infinity });
  await database.put('data', document, 'current');
  await show(await start(records, '1.0.0', true));
  expect(screen.getByRole('alert').textContent).toBe('One item has an amount that can’t be read.');
  await userEvent.click(screen.getByRole('button', { name: /^Bike service/ }));
  expect(screen.getByText(/^Saved at: /)).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Camping stove/ })).toBeTruthy();
  expect(screen.getByText(/^Version 1\.0\.0\./)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Choose a passphrase to save it to a file' }));
  expect(screen.getByRole('button', { name: /^Make me a new one/ })).toBeTruthy();
});
