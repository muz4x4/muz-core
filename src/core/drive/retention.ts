import { localDate } from '../domain';
import type { DriveFile } from './googleDrive';

const PLACES = 7;

/**
 * Which of one device's backups can go, once the newest is known to be whole. There are seven places, and they go in
 * this order, so that a day of deletions, or a wrong restore, can't push out what is needed to put it right:
 * the newest, those from just before a restore, the biggest of the newest day, then the last of each earlier day.
 * Any places left go to the newest of the rest.
 */
export function backupsToBin(backups: readonly DriveFile[], keepFirst: readonly string[]): DriveFile[] {
  const newestFirst = [...backups].sort((one, other) => other.createdAt - one.createdAt);
  const [newest] = newestFirst;
  if (!newest) return [];
  const dayOf = (file: DriveFile) => localDate(file.createdAt);
  // The size stands in for how much is in it, as Google already sees that.
  const biggest = newestFirst.filter((file) => dayOf(file) === dayOf(newest)).reduce((most, file) => (file.size > most.size ? file : most), newest);
  const lastOfDays = newestFirst.filter((file, place) => place > 0 && dayOf(file) !== dayOf(newestFirst[place - 1] as DriveFile));
  const kept = new Set([newest, ...newestFirst.filter(({ id }) => keepFirst.includes(id)), biggest, ...lastOfDays, ...newestFirst].map(({ id }) => id));
  const places = new Set([...kept].slice(0, PLACES));
  return newestFirst.filter(({ id }) => !places.has(id));
}
