import { CLOCK_MATTERS, clockError, isLiveTime, type TimeAnswer } from '../domain';
import type { SettingsStore } from '../storage';
import { createStore, type Store } from './store';

const DAY = 86_400_000;
const CHECK_EVERY = 30 * 60_000;
const ANSWER_WITHIN = 10_000;
/** Long enough to see a server's time move on. */
const ASK_AGAIN_AFTER = 3_000;

export interface ClockState {
  /** How far this device's clock is out, in milliseconds, and above 0 if it is ahead. 0 while it is right, or not known. */
  by: number;
  /** The user put the message off for a day. */
  isHidden: boolean;
}
export interface Clock {
  state: Store<ClockState>;
  /** `unknown` is for no answer, or one that can't be trusted. What was known before then stays. */
  check(): Promise<'right' | 'wrong' | 'unknown'>;
  hide(): void;
}

/**
 * Compares this device's clock with the server that the app comes from. The moments are compared, not what the clock
 * shows, so a right clock in any time zone is right. It only ever warns: see docs/syncing.md for why it corrects nothing.
 */
export function createClock(settings: SettingsStore): Clock {
  const state = createStore<ClockState>({ by: 0, isHidden: false });
  let checking: ReturnType<Clock['check']> | null = null;

  async function look(): ReturnType<Clock['check']> {
    const askedAt = performance.now();
    const first = await askTime();
    const answeredAt = performance.now();
    if (!first) return 'unknown';
    if (Math.abs(clockError(first)) < CLOCK_MATTERS) {
      if (state.get().by !== 0) void settings.remove('clockHiddenAt').catch(() => undefined);
      state.set({ by: 0, isHidden: false });
      return 'right';
    }
    // A stored answer, or a clock put right in this very moment, would look the same. So nothing is said after only one.
    await new Promise((resolve) => { setTimeout(resolve, ASK_AGAIN_AFTER); });
    const askedAgainAt = performance.now();
    const second = await askTime();
    if (!second || !isLiveTime(first, second, askedAgainAt - answeredAt, performance.now() - askedAt)) return 'unknown';
    const by = clockError(second);
    if (Math.abs(by) < CLOCK_MATTERS) return 'unknown';
    const hiddenAt = await settings.read('clockHiddenAt').catch(() => undefined);
    state.set({ by, isHidden: hiddenAt !== undefined && Math.abs(Date.now() - hiddenAt) < DAY });
    return 'wrong';
  }
  const check = () => (checking ??= look().finally(() => { checking = null; }));

  void check();
  setInterval(() => { if (!document.hidden) void check(); }, CHECK_EVERY);
  // The user may be back from putting it right.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void check(); });

  return {
    state,
    check,
    hide() {
      state.set({ ...state.get(), isHidden: true });
      // If it isn't kept, the message only comes back sooner.
      void settings.set('clockHiddenAt', Date.now()).catch(() => undefined);
    },
  };
}

async function askTime(): Promise<TimeAnswer | null> {
  const sentAt = Date.now();
  try {
    // Something new each time, so that nothing on the way has it stored.
    const response = await fetch(`${import.meta.env.BASE_URL}version.json?clock=${crypto.randomUUID()}`, { cache: 'no-store', signal: AbortSignal.timeout(ANSWER_WITHIN) });
    const receivedAt = Date.now();
    const served = Date.parse(response.headers.get('Date') ?? '');
    return response.ok && !Number.isNaN(served) ? { sentAt, receivedAt, served } : null;
  } catch {
    return null;
  }
}
