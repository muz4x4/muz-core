import { isFileRef, isIsoDate, localDate, type FileRef, type IsoDate, type Records, type SavedRecord, type Timestamp } from '../core/domain';

export interface Item {
  title: string;
  amount: number;
  date: IsoDate;
  isDone: boolean;
  file: FileRef | null;
  savedAt: Timestamp;
}
export type Items = Record<string, Item>;

/** What is wrong with a saved item, in words that follow "One item", or null. */
export function itemProblem({ title, amount, date, isDone, file, savedAt }: SavedRecord): string | null {
  if (typeof title !== 'string') return 'has a title that can’t be read';
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return 'has an amount that can’t be read';
  if (!isIsoDate(date)) return 'has a date that can’t be read';
  if (typeof isDone !== 'boolean') return 'doesn’t say whether it’s done';
  if (file !== null && !isFileRef(file)) return 'has an attached file that can’t be read';
  return typeof savedAt === 'number' ? null : 'doesn’t say when it was saved';
}

/** Checked as they were opened, so they can be trusted here. */
export const itemsIn = (records: Records): Items => (records['items'] ?? {}) as unknown as Items;

const withItems = (records: Records, items: Items): Records => ({ ...records, items: items as unknown as Record<string, SavedRecord> });

/** Adds the item if there is none by that id. What `fields` leaves out stays as it was. */
export function saveItem(records: Records, id: string, fields: Partial<Omit<Item, 'savedAt'>>, now: Timestamp): Records {
  const items = itemsIn(records);
  const item = items[id] ?? { title: '', amount: 0, date: localDate(now), isDone: false, file: null };
  return withItems(records, { ...items, [id]: { ...item, ...fields, savedAt: now } });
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

/** Made once, because making one for every row of a long list is slow. */
const AMOUNT = new Intl.NumberFormat('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Amounts stay in one style, because the box reads them back the way they are shown. */
export const formatAmount = (amount: number): string => AMOUNT.format(amount);

/** Null if it isn't an amount. An empty box is nothing, and commas may only split thousands. */
export function readAmount(typed: string): number | null {
  const tidy = typed.trim().replace('−', '-');
  if (tidy === '') return 0;
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)?(?:\.\d{0,2})?$/.test(tidy) || !/\d/.test(tidy)) return null;
  const amount = Number(tidy.replaceAll(',', ''));
  // A few hundred digits are more than a number can hold.
  return Number.isFinite(amount) ? amount : null;
}

/** An item as it stands in the boxes, where an amount can be half typed. */
export type ItemForm = { title: string; amount: string; date: string; isDone: boolean; /** The attached file as text, because a draft holds only that. Empty if there is none. */ file: string };

export const formOf = ({ title, amount, date, isDone, file }: Item): ItemForm => ({ title, amount: formatAmount(amount), date, isDone, file: file ? JSON.stringify(file) : '' });
export const fileOf = ({ file }: Pick<ItemForm, 'file'>): FileRef | null => (file === '' ? null : (JSON.parse(file) as FileRef));

export const amountProblem = ({ amount }: Partial<ItemForm>): string | undefined =>
  amount !== undefined && readAmount(amount) === null ? 'That isn’t an amount. Try something like 42.50.' : undefined;
export const dateProblem = ({ date }: Partial<ItemForm>): string | undefined =>
  date !== undefined && !isIsoDate(date) ? 'Every item needs a date.' : undefined;

/** Null if a box holds something that can't be saved. */
export function readForm({ amount: typed, file, ...rest }: Partial<ItemForm>): Partial<Item> | null {
  if (amountProblem({ ...(typed === undefined ? {} : { amount: typed }) }) || dateProblem(rest)) return null;
  const amount = typed === undefined ? null : readAmount(typed);
  return { ...rest, ...(amount === null ? {} : { amount }), ...(file === undefined ? {} : { file: fileOf({ file }) }) };
}
