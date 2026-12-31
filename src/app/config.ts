import type { CoreConfig } from '../core/domain/config.ts';

/** What makes this app itself. The core refuses to start if these can't work together. */
export const config: CoreConfig = {
  repoName: 'muz-core',
  appName: 'Muz Core',
  description: 'A simple list that stays on your device. A test app for the parts Muz’s apps share.',
  logo: 'icon.svg',
  themeColour: '#15161c',
  encrypt: true,
  drive: false,
  sync: false,
};
