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
  /** Not finished yet, so it must be off. */
  sync: boolean;
  /** Public. Never a client secret. */
  googleClientId?: string;
}

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Stops the app before it touches any data if its settings can't work. */
export function checkConfig(config: CoreConfig): void {
  const problem = configProblem(config);
  if (problem) throw new ConfigError(problem);
}

function configProblem({ repoName, appName, drive, sync, googleClientId }: CoreConfig): string | null {
  if (!repoName) return 'config.ts has no repoName, so the app can’t tell which saved data is its own.';
  if (!/^[a-z0-9][a-z0-9-]*$/.test(repoName)) return 'repoName in config.ts must be the repo’s name: small letters, numbers and dashes.';
  if (!appName) return 'config.ts has no appName.';
  if (sync && !drive) return 'config.ts turns sync on without drive. Syncing works through Google Drive.';
  if (drive && !googleClientId) return 'config.ts turns drive on without a googleClientId.';
  if (sync) return 'config.ts turns sync on, but this version of the core can’t sync yet.';
  return null;
}
