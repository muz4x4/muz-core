import type { Timestamp } from './types';

/**
 * A clock that is out by less than this isn't mentioned. Nobody changes the same thing on two devices within two minutes
 * by chance, and a clock set by hand is often a minute out.
 */
export const CLOCK_MATTERS = 2 * 60_000;
/** A server gives whole seconds. */
const SECOND = 1_000;

/** One answer with the time from a server, and this device's own time just before and just after it. */
export interface TimeAnswer {
  sentAt: Timestamp;
  receivedAt: Timestamp;
  served: Timestamp;
}

/**
 * The least that this device's clock must be out by, and 0 if it may be right. Above 0 it is ahead. A slow answer can
 * hide an error but never make one up, because the server's time was read somewhere between the two moments.
 */
export function clockError({ sentAt, receivedAt, served }: TimeAnswer): number {
  if (sentAt > served + SECOND) return sentAt - served - SECOND;
  return receivedAt < served ? receivedAt - served : 0;
}

/**
 * Whether the server's time moved on with the real time between two answers. It stands still in an answer that was stored
 * on the way, and that would make a right clock look ahead. `least` and `most` are how long it can have been between them.
 */
export function isLiveTime(first: TimeAnswer, second: TimeAnswer, least: number, most: number): boolean {
  const passed = second.served - first.served;
  return passed > 0 && passed >= least - 2 * SECOND && passed <= most + 2 * SECOND;
}

/** Such as `about 3 hours ahead`. */
export function sayClockError(by: number): string {
  const minutes = Math.abs(by) / 60_000;
  const [size, unit] = minutes < 55 ? [minutes, 'minute'] : minutes < 48 * 60 ? [minutes / 60, 'hour'] : [minutes / 1440, 'day'];
  const count = Math.round(size);
  return `about ${count} ${unit}${count === 1 ? '' : 's'} ${by > 0 ? 'ahead' : 'behind'}`;
}

const APPLE = 'Open Settings, then General, then Date & Time. Turn on Set Automatically.';
/** The words on each kind of device, from Apple's and Microsoft's own pages on 2 January 2027. `kind` is from `deviceKind`. */
export function clockSteps(kind: string): string {
  if (kind === 'iPhone' || kind === 'iPad') return APPLE;
  if (kind === 'Mac') return 'Open System Settings, then General, then Date & Time. Turn on Set time and date automatically.';
  if (kind === 'Windows') return 'Open Settings, then Time & language, then Date & time. Turn on Set time automatically.';
  return 'Open this device’s settings for the date and time, and have them set automatically.';
}
