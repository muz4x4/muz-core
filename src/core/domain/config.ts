/** What each app tells the core about itself, in `src/app/config.ts`. */
export interface CoreConfig {
  /** Starts the name of the database, storage keys, caches and backup files. Never changes. */
  repoName: string;
  /** Shown on screen, and the name that a saved passphrase is filed under. */
  appName: string;
  description: string;
  logo: string;
  themeColour: string;
  /** Backups are locked with a passphrase. Changing it after release is a major change. */
  encrypt: boolean;
  /** Backs up to the user's own Google Drive too. Needs `src/core/drive`. */
  drive: boolean;
  /**
   * For an app whose records can have files attached, such as PDFs or photos. `locked`: in Google Drive only the app can
   * open them. `open`: they are ordinary files there, with their own names, for anyone who can see that Drive. It can be
   * changed later. A backup file on the device follows `encrypt`.
   */
  files?: 'locked' | 'open';
  /** Offers to keep the user's devices the same, through their Google Drive. See docs/syncing.md before choosing it. */
  sync: boolean;
  /**
   * Lets the user show their data, view only, to other people with Google accounts of their own. Needs `drive`. `locked`:
   * they need the owner's link, which opens the copy they look at. `open`: they need no link, and only Google's sharing
   * protects that copy. Private data needs `locked`. See docs/showing.md.
   */
  showing?: 'locked' | 'open';
  /** Public. Never a client secret. */
  googleClientId?: string;
  /** For Google's own list of files, when `showing` is on. Public too, and it works only from the app's address. */
  googlePickerKey?: string;
  /**
   * The user can then give each person a private link of their own, which needs no Google account to look. Whoever gets a
   * link can look, so it is refused where `encrypt` is on. Needs `showing`. Public, and it works only from the app's address.
   */
  googleLinkKey?: string;
}

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Stops the app before it touches any data if its settings can't work. */
export function checkConfig(config: CoreConfig): void {
  const problem = configProblem(config);
  if (problem) throw new ConfigError(problem);
}

function configProblem({ repoName, appName, drive, sync, showing, files, encrypt, googleClientId, googleLinkKey }: CoreConfig): string | null {
  if (!repoName) return 'config.ts has no repoName, so the app can’t tell which saved data is its own.';
  if (!/^[a-z0-9][a-z0-9-]*$/.test(repoName)) return 'repoName in config.ts must be the repo’s name: small letters, numbers and dashes.';
  if (!appName) return 'config.ts has no appName.';
  if (sync && !drive) return 'config.ts turns sync on without drive. Syncing works through Google Drive.';
  if (showing && !drive) return 'config.ts turns showing on without drive. Showing works through Google Drive.';
  if (drive && !googleClientId) return 'config.ts turns drive on without a googleClientId.';
  if (googleLinkKey && !showing) return 'config.ts has a googleLinkKey with showing off.';
  if (googleLinkKey && encrypt) return 'config.ts has a googleLinkKey with encrypt on. Whoever gets a private link can look, so private data can’t have them.';
  if (files === 'locked' && !encrypt) return 'config.ts sets files to locked with encrypt off. The keys that open the files would then be there for anyone to read.';
  return null;
}
