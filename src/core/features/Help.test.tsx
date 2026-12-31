// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Core } from '../services';
import { Help, HOW_BACKUPS_WORK } from './Help';
import { CoreContext } from './hooks';

const core = { config: { appName: 'Some App', encrypt: true, drive: false }, drive: null, version: '1.0.0' } as unknown as Core;
const topics = [{ title: 'Using it', simple: ['Tap Add.'], more: [{ points: ['Tap twice.'] }] }];
const show = () => render(<CoreContext value={core}><Help intro="Hello" topics={topics} /></CoreContext>);
const more = () => screen.getAllByRole('button', { name: /this$/ })[0] as HTMLElement;

beforeEach(() => history.replaceState(null, '', '#/help'));
afterEach(cleanup);

it('shows the app’s own topics first, and the detail only when asked', async () => {
  show();
  expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual(['Something’s wrong', 'Using it', 'Backups', 'Updates']);
  expect(screen.queryByText('Tap twice.')).toBeNull();
  await userEvent.click(more());
  expect(screen.getByText('Tap twice.')).toBeTruthy();
  expect(more().textContent).toBe('Less about this');
});

it('is as it was left after going to an answer and back, and closed when opened afresh', async () => {
  show();
  await userEvent.click(more());
  await userEvent.click(screen.getByRole('button', { name: 'I forgot my passphrase' }));
  expect(location.hash).toBe('#/help/passphrase');
  expect(screen.getByRole('button', { name: 'Choose a new passphrase' })).toBeTruthy();
  await act(async () => {
    const back = new Promise((resolve) => { window.addEventListener('popstate', resolve, { once: true }); });
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    await back;
  });
  expect(screen.getByText('Tap twice.')).toBeTruthy();
  cleanup();
  history.pushState({ steps: 1 }, '', '#/help');
  show();
  expect(screen.queryByText('Tap twice.')).toBeNull();
});

it('opens the detail about backups on a page of its own', () => {
  history.replaceState(null, '', `#/help/${HOW_BACKUPS_WORK}`);
  show();
  expect(screen.getByRole('heading', { name: 'How backups work' })).toBeTruthy();
  expect(screen.getByText(/asks for the one it was locked with/)).toBeTruthy();
});
