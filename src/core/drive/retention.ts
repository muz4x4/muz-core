import { localDate, type Timestamp } from '../domain';
import type { DriveFile } from './googleDrive';

const PLACES = 7;
const KEPT_MONTHS = 12;

/** One backup to keep. `until` is null when no date can be given, because it goes when newer ones need its place. */
export interface Kept {
  why: 'newest' | 'month' | 'restore' | null;
  until: Timestamp | null;
}

/**
 * Which of one device's backups to keep, once the newest is known to be whole.
 *
 * The last one of each month is kept for a year, and one from just before a restore until the time that
 * `beforeRestores` gives. On top of those there are seven places, and they go in this order, so that a day of deletions
 * can't push out what is needed to put it right: the newest, the biggest of the newest day, then the last of each
 * earlier day. Any places left go to the newest of the rest. One more is kept while the newest still waits for attached files.
 */
export function backupsToKeep(backups: readonly DriveFile[], beforeRestores: ReadonlyMap<string, Timestamp>, now: Timestamp): Map<string, Kept> {
  const newestFirst = [...backups].sort((one, other) => other.createdAt - one.createdAt);
  const [newest] = newestFirst;
  const kept = new Map<string, Kept>();
  if (!newest) return kept;
  const dayOf = (file: DriveFile) => localDate(file.createdAt);
  const monthOf = (file: DriveFile) => dayOf(file).slice(0, 7);
  const lastOf = (periodOf: (file: DriveFile) => string) => newestFirst.filter((file, place) => place > 0 && periodOf(file) !== periodOf(newestFirst[place - 1] as DriveFile));
  // Until its month is over nobody knows which one is the last, so it needs one of the places until then.
  const monthly = lastOf(monthOf).filter((file) => aYearAfter(file.createdAt) > now);
  for (const file of monthly) kept.set(file.id, { why: 'month', until: aYearAfter(file.createdAt) });
  for (const { id } of newestFirst) {
    const until = beforeRestores.get(id) ?? 0;
    if (until > now && id !== newest.id && !kept.has(id)) kept.set(id, { why: 'restore', until });
  }

  // While some of the newest one's attached files are missing, an older one may be the only one that says what opens them.
  if (newest.waiting > 0) {
    const fullest = newestFirst.reduce((most, file) => (file.uses > most.uses ? file : most), newest);
    if (fullest.id !== newest.id && !kept.has(fullest.id)) kept.set(fullest.id, { why: null, until: null });
  }

  // The size stands in for how much is in it, as Google already sees that.
  const biggest = newestFirst.filter((file) => dayOf(file) === dayOf(newest)).reduce((most, file) => (file.size > most.size ? file : most), newest);
  const inTurn = [newest, biggest, ...lastOf(dayOf), ...newestFirst].map(({ id }) => id);
  const places = [...new Set(inTurn)].filter((id) => !kept.has(id)).slice(0, PLACES);
  for (const id of places) kept.set(id, { why: id === newest.id ? 'newest' : null, until: null });
  return kept;
}

function aYearAfter(time: Timestamp): Timestamp {
  const day = new Date(time);
  day.setMonth(day.getMonth() + KEPT_MONTHS);
  return day.getTime();
}
