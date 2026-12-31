import type { IsoDate, Timestamp } from './types';

export const pad = (part: number): string => String(part).padStart(2, '0');

/** The day it is on this device. */
export function localDate(time: Timestamp): IsoDate {
  const at = new Date(time);
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** A real day, written the one way dates are stored. */
export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(value);
}
