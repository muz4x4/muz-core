import { FormatChangeError, NEVER_CHANGED, newestFormats, type CoreConfig, type FormatChange, type RecordKind, type RecordKinds, type SavedRecord } from './domain';
import type { SavedDocument } from './storage';

/** Made-up parts for the tests. Never used by the app. */
export const TEST_CONFIG: CoreConfig = {
  repoName: 'demo-app', appName: 'Demo App', description: 'Made up', logo: 'icon.svg', themeColour: '#000000', encrypt: true, drive: false, sync: false,
};

export const works: FormatChange = { what: 'Give each note a colour', change: (record) => ({ ...record, colour: 'blue' }) };
export const fails: FormatChange = { what: 'Read the date', change: () => { throw new FormatChangeError('One note had a date the new version couldn’t read.'); } };

export const notes = (...changes: FormatChange[]): RecordKinds => ({
  notes: {
    one: 'Note', many: 'Notes', changes, samples: changes.map(() => ({ title: 'Old' })),
    problem: ({ title, colour }: SavedRecord) => (typeof title !== 'string' ? 'has no title' : changes.includes(works) && colour !== 'blue' ? 'has no colour' : null),
  } satisfies RecordKind,
});

export const savedNotes = (kinds: RecordKinds, count = 3, revision = 5): SavedDocument => ({
  formats: newestFormats(kinds),
  records: { notes: Object.fromEntries(Array.from({ length: count }, (_, place) => [`n${place}`, { title: `Note ${place}` }])) },
  revision, backup: NEVER_CHANGED, savedBy: '1.0.0',
});
