import { isIsoDate, localDate, type IsoDate, type Records, type SavedRecord, type Timestamp } from '../core/domain';

export interface Item {
  title: string;
  amount: number;
  date: IsoDate;
  isDone: boolean;
  savedAt: Timestamp;
}
export type Items = Record<string, Item>;

/** What is wrong with a saved item, in words that follow "One item", or null. */
export function itemProblem({ title, amount, date, isDone, savedAt }: SavedRecord): string | null {
  if (typeof title !== 'string') return 'has a title that can’t be read';
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return 'has an amount that can’t be read';
  if (!isIsoDate(date)) return 'has a date that can’t be read';
  if (typeof isDone !== 'boolean') return 'doesn’t say whether it’s done';
  return typeof savedAt === 'number' ? null : 'doesn’t say when it was saved';
}

/** Checked as they were opened, so they can be trusted here. */
export const itemsIn = (records: Records): Items => (records['items'] ?? {}) as unknown as Items;

const withItems = (records: Records, items: Items): Records => ({ ...records, items: items as unknown as Record<string, SavedRecord> });

export function addItem(records: Records, id: string, now: Timestamp): Records {
  return withItems(records, { ...itemsIn(records), [id]: { title: '', amount: 0, date: localDate(now), isDone: false, savedAt: now } });
}

export function changeItem(records: Records, id: string, change: Partial<Omit<Item, 'savedAt'>>, now: Timestamp): Records {
  const items = itemsIn(records);
  const item = items[id];
  return item ? withItems(records, { ...items, [id]: { ...item, ...change, savedAt: now } }) : records;
}

export function deleteItems(records: Records, ids: ReadonlySet<string>): Records {
  const items = itemsIn(records);
  if (![...ids].some((id) => Object.hasOwn(items, id))) return records;
  return withItems(records, Object.fromEntries(Object.entries(items).filter(([id]) => !ids.has(id))));
}

/** What is left to do comes first, soonest at the top. What is done follows, latest at the top. */
export function inOrder(items: Items): [string, Item][] {
  return Object.entries(items).sort(([, one], [, other]) => {
    if (one.isDone !== other.isDone) return one.isDone ? 1 : -1;
    return one.date.localeCompare(other.date) * (one.isDone ? -1 : 1) || one.savedAt - other.savedAt;
  });
}

export const titleOf = ({ title }: Item): string => title.trim() || 'Untitled item';

/** Amounts stay in one style, because the box reads them back the way they are shown. */
export const formatAmount = (amount: number): string => amount.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Null if it isn't an amount. An empty box is nothing, and commas may only split thousands. */
export function readAmount(typed: string): number | null {
  const tidy = typed.trim().replace('−', '-');
  if (tidy === '') return 0;
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)?(?:\.\d{0,2})?$/.test(tidy) || !/\d/.test(tidy)) return null;
  const amount = Number(tidy.replaceAll(',', ''));
  // A few hundred digits are more than a number can hold.
  return Number.isFinite(amount) ? amount : null;
}
