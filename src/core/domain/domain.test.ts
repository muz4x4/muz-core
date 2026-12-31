import { describe, expect, it } from 'vitest';
import { notes, TEST_CONFIG } from '../testing';
import { backupStatus, checkConfig, compareVersions, ConfigError, differencesIn, isIsoDate, NEVER_CHANGED, OVERDUE_AFTER, recordBackup, recordChange, shouldRemind, snoozeReminder } from '.';

it('puts versions in order, with test versions between releases', () => {
  const inOrder = ['nonsense', '0.1.9', '0.2.0', '0.2.0-t7', '0.2.0-t10', '0.2.1', '0.10.0', '1.0.0'];
  expect([...inOrder].reverse().sort(compareVersions)).toEqual(inOrder);
  expect(compareVersions('0.2.0-t7', '0.2.0-t7')).toBe(0);
});

it('says by name what a restore would do', () => {
  const kinds = { notes: { ...notes()['notes'], one: 'Note', many: 'Notes', problem: () => null, changes: [], samples: [], nameOf: (record: Record<string, unknown>) => String(record['title']) } };
  const data = (notes: Record<string, Record<string, unknown>>) => ({ formats: { notes: 1 }, records: { notes } });
  const here = data({ a: { title: 'Same', size: 1 }, b: { title: 'New name' }, c: { title: 'Only here' } });
  expect(differencesIn(here, data({ a: { size: 1, title: 'Same' }, b: { title: 'Old name' }, d: { title: 'Only there' } }), kinds)).toEqual({ comesBack: ['Only there'], goes: ['Only here'], changes: ['New name'] });
  expect(differencesIn(here, here, kinds)).toEqual({ comesBack: [], goes: [], changes: [] });
});

describe('settings', () => {
  it('accepts an app with no Drive', () => expect(() => checkConfig(TEST_CONFIG)).not.toThrow());
  it.each([
    [{ repoName: '' }, 'repoName'],
    [{ repoName: 'My App' }, 'repoName'],
    [{ appName: '' }, 'appName'],
    [{ sync: true }, 'without drive'],
    [{ drive: true }, 'googleClientId'],
    [{ drive: true, sync: true, googleClientId: 'made-up' }, 'can’t sync yet'],
  ])('refuses %j', (wrong, words) => {
    expect(() => checkConfig({ ...TEST_CONFIG, ...wrong })).toThrow(ConfigError);
    expect(() => checkConfig({ ...TEST_CONFIG, ...wrong })).toThrow(words);
  });
});

it('knows a real day', () => {
  expect(['2028-02-29', '2027-01-04'].every(isIsoDate)).toBe(true);
  expect(['2027-02-29', '2027-1-4', '04/01/2027', '', null, 20270104].some(isIsoDate)).toBe(false);
});

describe('the backup light', () => {
  const changed = recordChange(recordChange(NEVER_CHANGED, 1_000), 2_000);
  it('is green, then yellow, then red after 3 days', () => {
    expect(backupStatus(NEVER_CHANGED, 0)).toBe('backed-up');
    expect(backupStatus(changed, 2_000)).toBe('due');
    expect(backupStatus(changed, 1_000 + OVERDUE_AFTER)).toBe('overdue');
  });
  it('stays yellow for what changed after the backup was made', () => {
    expect(recordBackup(changed, 3_000, 2, 4_000)).toMatchObject({ firstUnsavedChangeAt: null, unsavedChanges: 0 });
    expect(recordBackup(changed, 1_500, 1, 4_000)).toMatchObject({ firstUnsavedChangeAt: 2_000, unsavedChanges: 1 });
    // The clock went back after the backup was made, so later changes look older than it.
    expect(recordBackup(changed, 9_000, 1, 9_500)).toMatchObject({ firstUnsavedChangeAt: 2_000, unsavedChanges: 1 });
  });
  it('reminds once a day', () => {
    const later = 1_000 + OVERDUE_AFTER;
    expect(shouldRemind(changed, later)).toBe(true);
    expect(shouldRemind(snoozeReminder(changed, later), later + 1_000)).toBe(false);
    expect(shouldRemind(snoozeReminder(changed, later), later + 86_400_000)).toBe(true);
  });
});
