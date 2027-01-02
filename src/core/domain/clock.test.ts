import { expect, it } from 'vitest';
import { clockError, clockSteps, isLiveTime, sayClockError } from './clock';

const NOON = Date.parse('2027-01-02T12:00:00Z');
const answer = (sent: number, received: number) => ({ sentAt: NOON + sent, receivedAt: NOON + received, served: NOON });

it('finds how far a clock is out, and never more than the answer proves', () => {
  expect(clockError(answer(-200, 300))).toBe(0);
  // The server leaves out part of a second.
  expect(clockError(answer(900, 950))).toBe(0);
  expect(clockError(answer(601_000, 601_200))).toBe(600_000);
  expect(clockError(answer(-600_200, -600_000))).toBe(-600_000);
  // An answer that took 9 minutes, as when the device slept.
  expect(clockError(answer(-300_000, 240_000))).toBe(0);
});

it('doesn’t trust a server’s time that stood still, or jumped', () => {
  const later = (by: number) => ({ ...answer(0, 0), served: NOON + by });
  expect(isLiveTime(later(0), later(3_000), 3_000, 3_400)).toBe(true);
  expect(isLiveTime(later(0), later(0), 1_000, 3_400)).toBe(false);
  expect(isLiveTime(later(0), later(-60_000), 3_000, 3_400)).toBe(false);
  expect(isLiveTime(later(0), later(60_000), 3_000, 3_400)).toBe(false);
});

it.each([[150_000, 'about 3 minutes ahead'], [-3_600_000, 'about 1 hour behind'], [3 * 3_600_000, 'about 3 hours ahead'], [-365 * 86_400_000, 'about 365 days behind']])('says %i as “%s”', (by, words) => {
  expect(sayClockError(by)).toBe(words);
});

it('names the switch as the device does', () => {
  expect(clockSteps('iPad')).toContain('Set Automatically');
  expect(clockSteps('Mac')).toContain('Set time and date automatically');
  expect(clockSteps('Windows')).toContain('Set time automatically');
  expect(clockSteps('Android')).not.toBe('');
});
