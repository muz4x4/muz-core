// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SettingsStore } from '../storage';
import { createClock } from './clock';

const HOUR = 3_600_000;
/** How far this device's clock is ahead. */
let ahead = 0;
let real = 0;
/** What the server says the time is. Null for no answer. */
let serve: () => number | null = () => real;
let kept: Record<string, unknown> = {};
const settings = {
  read: async (key: string) => kept[key], set: async (key: string, value: unknown) => { kept[key] = value; }, remove: async (key: string) => { Reflect.deleteProperty(kept, key); },
} as unknown as SettingsStore;
let heard: EventListener | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  [ahead, kept, serve] = [0, {}, () => real];
  const begun = Date.parse('2027-01-02T00:00:00Z');
  const clock = performance.now();
  const passed = () => performance.now() - clock;
  vi.spyOn(Date, 'now').mockImplementation(() => begun + passed() + ahead);
  vi.stubGlobal('fetch', vi.fn(async () => {
    real = begun + passed();
    const served = serve();
    if (served === null) throw new TypeError('Failed to fetch');
    return new Response('{}', { headers: { Date: new Date(served).toUTCString() } });
  }));
  vi.spyOn(document, 'addEventListener').mockImplementation((_type: string, listener: unknown) => { heard = listener as EventListener; });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const settle = () => vi.advanceTimersByTimeAsync(5_000);

it('says nothing about a clock that is right, or nearly', async () => {
  for (ahead of [0, 90_000, -90_000]) {
    const { state } = createClock(settings);
    await settle();
    expect(state.get().by).toBe(0);
  }
});

it.each([[3 * HOUR], [-3 * HOUR], [150_000]])('finds a clock that is out by %i', async (by) => {
  ahead = by;
  const { state } = createClock(settings);
  await settle();
  expect(Math.abs(state.get().by - by)).toBeLessThan(3_000);
});

it('says nothing offline, or about a stored answer, which makes a right clock look ahead', async () => {
  serve = () => null;
  const clock = createClock(settings);
  await settle();
  expect(clock.state.get().by).toBe(0);
  const old = real - 10 * 60_000;
  serve = () => old;
  const answer = clock.check();
  await settle();
  expect(await answer).toBe('unknown');
  expect(clock.state.get().by).toBe(0);
});

it('goes once the user is back from putting it right, and stays while it can’t be checked', async () => {
  ahead = HOUR;
  const { state } = createClock(settings);
  await settle();
  serve = () => null;
  heard?.(new Event('visibilitychange'));
  await settle();
  expect(state.get().by).not.toBe(0);
  [ahead, serve] = [0, () => real];
  heard?.(new Event('visibilitychange'));
  await settle();
  expect(state.get().by).toBe(0);
});

it('stays put off for a day, also after the app is opened again', async () => {
  ahead = HOUR;
  const first = createClock(settings);
  await settle();
  first.hide();
  expect(first.state.get().isHidden).toBe(true);
  const again = createClock(settings);
  await settle();
  expect(again.state.get()).toMatchObject({ isHidden: true });
  await vi.advanceTimersByTimeAsync(25 * HOUR);
  expect(again.state.get()).toMatchObject({ isHidden: false });
  expect(again.state.get().by).not.toBe(0);
});
