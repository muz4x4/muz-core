import { localDate } from './dates';
import type { Timestamp } from './types';

const DAY = 86_400_000;
/** Old enough that a mistake made yesterday isn't in it. */
const A_FEW_DAYS = 3;

export interface Offerable {
  madeAt: Timestamp;
  isFromHere: boolean;
  /** It holds just what is on this device now, so restoring it would do nothing. */
  isSameAsHere: boolean;
}

/** How many days ago it was made, by the calendar on this device. */
export const daysAgo = (time: Timestamp, now: Timestamp): number => Math.round((Date.parse(localDate(now)) - Date.parse(localDate(time))) / DAY);

/**
 * The backups most likely to be wanted, newest first: the newest that differs from what is here, and one from a few days
 * before. Other devices' may hold different data, so they are offered only when this one has none to go back to. This
 * device's newest always comes first, also when it holds just what is here, or a user who has just backed up would think
 * it's lost.
 */
export function backupsToOffer<T extends Offerable>(copies: readonly T[], now: Timestamp): T[] {
  const sorted = [...copies].sort((one, other) => other.madeAt - one.madeAt);
  const latest = sorted.find(({ isFromHere }) => isFromHere);
  const same = latest?.isSameAsHere ? [latest] : [];
  const differing = sorted.filter(({ isSameAsHere }) => !isSameAsHere);
  const own = differing.filter(({ isFromHere }) => isFromHere);
  const [newest, ...rest] = own.length > 0 ? own : differing;
  if (!newest) return same;
  const earlier = rest.filter(({ madeAt }) => localDate(madeAt) < localDate(newest.madeAt));
  const older = earlier.find(({ madeAt }) => daysAgo(madeAt, now) >= A_FEW_DAYS) ?? earlier.at(-1);
  return older ? [...same, newest, older] : [...same, newest];
}
