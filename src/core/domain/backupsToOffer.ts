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
 * The one or two backups most likely to be wanted, newest first: the newest that differs from what is here, and one from
 * a few days before. Other devices' may hold different data, so they are offered only when this one has none to go back to.
 */
export function backupsToOffer<T extends Offerable>(copies: readonly T[], now: Timestamp): T[] {
  const differing = copies.filter(({ isSameAsHere }) => !isSameAsHere).sort((one, other) => other.madeAt - one.madeAt);
  const own = differing.filter(({ isFromHere }) => isFromHere);
  const [newest, ...rest] = own.length > 0 ? own : differing;
  if (!newest) return [];
  const earlier = rest.filter(({ madeAt }) => localDate(madeAt) < localDate(newest.madeAt));
  const older = earlier.find(({ madeAt }) => daysAgo(madeAt, now) >= A_FEW_DAYS) ?? earlier.at(-1);
  return older ? [newest, older] : [newest];
}
