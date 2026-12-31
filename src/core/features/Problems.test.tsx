// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createUpdates } from '../services';
import { Changing, CrashScreen, StartProblem } from './Problems';

afterEach(cleanup);

function Broken(): never {
  throw new Error('Made to fail');
}

it.each([
  ['Updating your data', <Changing />],
  ['The app couldn’t start', <StartProblem error={new Error('No storage')} version="1.0.0" updates={createUpdates('problems', '1.0.0', () => false)} />],
  ['Something went wrong', <CrashScreen><Broken /></CrashScreen>],
])('shows “%s” in a frame that keeps it clear of the clock', (heading, shown) => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  render(shown);
  expect(screen.getByRole('main').contains(screen.getByRole('heading', { name: heading }))).toBe(true);
});
