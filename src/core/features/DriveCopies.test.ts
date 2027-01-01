import { expect, it } from 'vitest';
import type { DriveCopy } from '../services';
import { saySize, sayWhatIsIn } from './DriveCopies';

const KB = 1024;
const kinds = { notes: { one: 'Note', many: 'Notes', changes: [], samples: [], problem: () => null } };
const copy = (more: Partial<DriveCopy>): DriveCopy => ({
  id: 'a', name: '', madeAt: 0, device: 'iPad', isFromHere: true, counts: { notes: 2 }, isSameAsHere: false, restoredAt: null,
  size: 8 * KB, files: 0, filesSize: null, waiting: 0, keptUntil: null, keptAs: null, ...more,
});
const said = (more: Partial<DriveCopy>) => [...sayWhatIsIn(copy(more), kinds), saySize(copy(more))].filter(Boolean).join(' · ');

it('counts the attached files in the size, and gives none when it isn’t known', () => {
  expect(said({})).toBe('2 notes · 8 KB');
  expect(said({ files: 32, filesSize: 80 * KB * KB })).toBe('2 notes · 32 attached files · 80 MB');
  expect(said({ files: 32 })).toBe('2 notes · 32 attached files');
});

it('never calls a backup of files alone empty', () => {
  expect(said({ counts: { notes: 0 }, files: 32 })).toBe('32 attached files');
  expect(said({ counts: { notes: 0 } })).toBe('0 notes · 8 KB');
});
