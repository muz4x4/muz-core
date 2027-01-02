# Muz Core

The parts every Muz app shares: saved data, backup, restore, updates and the top bar. It comes with a tiny list app that shows them working, tests them, and is the starting copy for new apps.

**[Open the app](https://muz4x4.github.io/muz-core/)**. It is a test app for good, so never keep real data in it.

## Your data
- It stays on your device. There is no server. If you connect Google Drive, backups also go to your own Drive.
- An app with private data encrypts its backups with your passphrase before they leave the device. Nobody can recover a lost one. Muz Core itself has none, because it is a test app.

## For programmers
Needs Node 22.18 or newer.

```sh
npm install
npm run dev      # the app, reloading as you type
npm run check    # core, types, lint, tests, build and offline files
npm run e2e      # the app in a browser, after npm run build
npm run privacy  # looks for personal data; runs before every push
```

Start with [CLAUDE.md](CLAUDE.md), the project brief, then [the spec](docs/spec.md) and [the glossary](docs/glossary.md).

## Licence
© 2026 Muz. All rights reserved. Provided as is, with no warranty. The app's Help lists the licences of the tools and fonts it uses.
