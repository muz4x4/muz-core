/** Turns saved values into text. Dates and times follow the device, with no fixed country. */

/** Made once each, because making one for every row of a long list is slow. */
const plainDate = (month: 'short' | 'long') => new Intl.DateTimeFormat(undefined, { day: 'numeric', month, year: 'numeric', timeZone: 'UTC' });
const PLAIN_DATES = { short: plainDate('short'), long: plainDate('long') };

/** `2026-01-31` as `31 Jan 2026`, or however the device's own language writes it. */
export const formatDate = (isoDate: string, month: 'short' | 'long' = 'short'): string => PLAIN_DATES[month].format(new Date(`${isoDate}T00:00:00Z`));

export function formatTime(time: number, hasSeconds = false): string {
  return new Date(time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', ...(hasSeconds ? { second: '2-digit' } : {}) });
}

/** The day of a moment, in the device's time zone. */
export const formatDay = (time: number): string => new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

/** A moment in the device's time zone, such as `today at 9:12 am`. Reads on from other words. */
export function formatMoment(time: number, now = Date.now(), hasSeconds = false): string {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const day = new Date(time);
  const yesterday = new Date(midnight);
  yesterday.setDate(yesterday.getDate() - 1);
  if (time >= midnight && time <= now) return `today at ${formatTime(time, hasSeconds)}`;
  if (time >= yesterday.getTime() && time < midnight) return `yesterday at ${formatTime(time, hasSeconds)}`;
  return `${day.toLocaleDateString(undefined, { day: 'numeric', month: 'long', ...(day.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) })}, ${formatTime(time, hasSeconds)}`;
}

const UNITS = ['KB', 'MB', 'GB', 'TB'];
/** Such as `12.4 GB`. Anything smaller than 1 KB counts as that. */
export function formatSize(bytes: number): string {
  let size = Math.max(1, bytes / 1024);
  let place = 0;
  while (size >= 1000 && place < UNITS.length - 1) {
    size /= 1024;
    place += 1;
  }
  return `${size.toLocaleString(undefined, { maximumFractionDigits: size < 100 && place > 0 ? 1 : 0 })} ${UNITS[place]}`;
}

export const capitalise = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
export const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;
