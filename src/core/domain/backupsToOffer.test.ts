import { expect, it } from 'vitest';
import { backupsToOffer, daysAgo } from './backupsToOffer';

const at = (day: number, hour = 12) => new Date(2027, 0, day, hour).getTime();
const NOW = at(10, 9);
const copy = (madeAt: number, more: { isFromHere?: boolean; isSameAsHere?: boolean } = {}) => ({ madeAt, isFromHere: true, isSameAsHere: false, ...more });
const offered = (...copies: ReturnType<typeof copy>[]) => backupsToOffer(copies, NOW).map(({ madeAt }) => madeAt);

it('offers this device’s newest, the newest that differs from what is here, and the newest from three days ago or more', () => {
  expect(offered(copy(at(1)), copy(at(6)), copy(at(7, 23)), copy(at(8)), copy(at(9)), copy(at(10, 8), { isSameAsHere: true }))).toEqual([at(10, 8), at(9), at(7, 23)]);
});

it('takes the oldest earlier day when none is that old, and never two from one day', () => {
  expect(offered(copy(at(8)), copy(at(9)), copy(at(10, 8)))).toEqual([at(10, 8), at(8)]);
  expect(offered(copy(at(10, 7)), copy(at(10, 8)))).toEqual([at(10, 8)]);
});

it('offers other devices’ only when this one has none to go back to', () => {
  const other = copy(at(9, 20), { isFromHere: false });
  expect(offered(other, copy(at(8)))).toEqual([at(8)]);
  expect(offered(other, copy(at(10, 8), { isSameAsHere: true }))).toEqual([at(10, 8), at(9, 20)]);
  expect(offered()).toEqual([]);
});

it('shows a backup just made, when it is the only one', () => {
  expect(offered(copy(at(10, 8), { isSameAsHere: true }))).toEqual([at(10, 8)]);
});

it('counts days by the calendar, not in hours', () => {
  expect(daysAgo(at(9, 23), at(10, 1))).toBe(1);
  expect(daysAgo(at(10, 1), at(10, 23))).toBe(0);
});
