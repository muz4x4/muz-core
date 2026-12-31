/** Turns saved values into text. Dates and times follow the device, with no fixed country. */

/** `2026-01-31` as `31 Jan 2026`, or however the device's own language writes it. */
export function formatDate(isoDate: string, month: 'short' | 'long' = 'short'): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month, year: 'numeric', timeZone: 'UTC' });
}

export function formatTime(time: number): string {
  return new Date(time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** A moment in the device's time zone, such as `today at 9:12 am`. Reads on from other words. */
export function formatMoment(time: number, now = Date.now()): string {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const day = new Date(time);
  const yesterday = new Date(midnight);
  yesterday.setDate(yesterday.getDate() - 1);
  if (time >= midnight && time <= now) return `today at ${formatTime(time)}`;
  if (time >= yesterday.getTime() && time < midnight) return `yesterday at ${formatTime(time)}`;
  return `${day.toLocaleDateString(undefined, { day: 'numeric', month: 'long', ...(day.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) })}, ${formatTime(time)}`;
}

export const capitalise = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
export const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;
