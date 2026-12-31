/** What updating did here, and when, for finding out why one got stuck. It never holds anything the user typed. */
export interface HistoryEntry {
  at: number;
  what: string;
}
const KEEP = 40;

/** Kept outside the database, because an update can go wrong before that opens, and never worth an error. */
export function createHistory(repoName: string) {
  const key = `${repoName}:update-history`;
  function read(): HistoryEntry[] {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
      return Array.isArray(saved) ? saved.filter((entry): entry is HistoryEntry => typeof entry?.at === 'number' && typeof entry?.what === 'string') : [];
    } catch {
      return [];
    }
  }
  return {
    read,
    note(what: string): void {
      try {
        localStorage.setItem(key, JSON.stringify([...read(), { at: Date.now(), what }].slice(-KEEP)));
      } catch {
        // No room, or storage is turned off.
      }
    },
  };
}
