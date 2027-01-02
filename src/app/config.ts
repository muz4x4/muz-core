import type { CoreConfig } from '../core/domain/config.ts';

/** What makes this app itself. The core refuses to start if these can't work together. */
export const config: CoreConfig = {
  repoName: 'muz-core',
  appName: 'Muz Core',
  description: 'A simple list that stays on your device. A test app for the parts Muz’s apps share.',
  logo: 'icon.svg',
  themeColour: '#15161c',
  // Muz chose no passphrase here on 2 January 2027, because nothing in this app is private. An app for money or health keeps it.
  encrypt: false,
  drive: true,
  files: 'open',
  sync: true,
  showing: 'open',
  // Shared with Muz Portfolio and Muz Spend Analyser. Public by design: Google accepts it only from addresses on its list.
  googleClientId: '143859906877-jutrdhuapac5icq971h96i8s9rpmcoi8.apps.googleusercontent.com',
  // Public by design too: Google accepts it only from `muz4x4.github.io`, and only for Google Drive.
  googleLinkKey: 'AIzaSyAMXGhKSqpmc3UWO_6mG3h-uYY7pegz8rQ',
};
