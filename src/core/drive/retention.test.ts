import { expect, it } from 'vitest';
import type { DriveFile } from './googleDrive';
import { backupsToKeep } from './retention';

const DAY = 24 * 60 * 60_000;
const NOON = new Date(2026, 5, 20, 12).getTime();
const made = (daysAgo: number, uses: number, waiting: number): DriveFile => ({
  id: `${daysAgo}`, name: '', role: 'backup', deviceId: 'a', device: '', size: 100, createdAt: NOON - daysAgo * DAY, note: null, same: null, sum: null, uses, waiting, usesSize: null, was: null, changedAt: 0, part: null, goesWith: null, version: null, isSynced: false, isPaused: false, who: null, since: null,
});

it('keeps the backup that names the most files for as long as the newest one waits for some', () => {
  const later = Array.from({ length: 12 }, (_, day) => made(day, 1, 2));
  const kept = backupsToKeep([...later, made(12, 3, 0)], new Map(), NOON);
  expect(kept.has('12')).toBe(true);
  expect(kept.size).toBe(8);
  expect(backupsToKeep([made(0, 3, 0), ...later.slice(1), made(12, 3, 0)], new Map(), NOON).has('12')).toBe(false);
});
