# Muz Core: project brief

The parts every Muz app shares, and a tiny list app that shows and tests them. Muz owns it. Its users are Muz, trying updates on real devices, and whoever builds the next app.

**Stage: building (0.x).** Stage one passed its trial on a real iPad and iPhone on 31 December 2026. [docs/spec.md](docs/spec.md) says what it does and why. [docs/glossary.md](docs/glossary.md) has the words the code uses. Muz's three app skills (`new-muz-app`, `version-sync-backup-muz-app`, `release-muz-app`) hold the rules.

## Rules
1. **A test app for good, even after 1.0.** Every copy gets the test versions, so it never holds real data, and it always says so.
2. **Merging.** A change merges by itself once `test` passes, until an app with real data takes the core. From then on, every change to `src/core/` needs Muz's yes.
3. **Always ask first** about cost, a new account or permission, weaker privacy, deleting something, or anything that can't be undone.
4. **Stage two is being built, Google Drive first** (Muz, 31 December 2026). Drive backups are built, also with attached files ([design](docs/big-backups.md)). Syncing is built and on in this app only, for Muz to try ([docs/syncing.md](docs/syncing.md)). New apps start with it off. The trial of stage one on a real iPhone and iPad is done ([spec, section 13](docs/spec.md)).
5. **A fault in the core is a fault in every app.** Anything in `src/core/` that touches saved data, backup or updates needs a test that fails without the change.

## Where things are
| Folder | Holds | May use |
| --- | --- | --- |
| `src/core/domain` | Rules, with no browser parts | Nothing else |
| `src/core/storage`, `backup` | The database and format changes, backup files | `domain` |
| `src/core/services` | Saving, updates, backups, starting up | The three above |
| `src/core/drive` | Google Drive. Only apps with `drive` on get it, so nothing else in the core imports it but `plugins.ts` | The four above |
| `src/core/ui`, `features` | Controls, and the screens every app shares | Everything above but `drive` |
| `src/app` | This app: `config.ts`, `records.ts`, `unsavedScreens.ts` and its screens | The core, through `src/core` |
| `src/test-versions` | The test versions. New apps leave it out | The core, through `src/core` |
| `scripts` | Copying the core, new apps, publishing, privacy | |

Lint enforces this. The core never uses `src/app`, or it couldn't be copied.

## Commands
1. `npm run check`: everything but the browser tests. `npm run e2e`: the fast browser tests, after `npm run build`.
2. `FULL_TESTS=yes npm run e2e`: every size, both engines, and updates between real builds. Safari's engine needs `npx playwright install webkit`.
3. `node scripts/new-app.ts ../muz-some-app muz-some-app "Muz Some App"`: starts a new app.
4. `node scripts/copy-core.ts ../muz-some-app`: gives an app this core.
5. `node scripts/list-apps.ts`: updates [docs/apps.md](docs/apps.md) at each core release.

## Releases
1. The version is in `package.json` (and its lock file) only: `npm version 0.2.1 --no-git-tag-version`. Add it to `CHANGELOG.md`.
2. A merge to `main` publishes if the version is newer than the live one. A change with no new version publishes nothing.
3. **Test version:** Actions › Test version › Run workflow, on `main`. It publishes a number such as `0.2.0-t7`, and commits nothing.
4. `version.json` on the live site counts the test data changes so far. Each build carries on from there, so nothing builds if it can't be read.

## Data
1. To change a format, add a step to that kind of data in `records.ts` and a made-up sample of the old format. The format number counts the steps, so it is never typed. Never edit or remove a step that has been released.
2. If saved data can't be read, the app stops and says so. It never replaces it.
3. A plain date is `YYYY-MM-DD`. A moment is in UTC. Neither is ever saved as shown on screen.
4. All Muz's apps share storage at `muz4x4.github.io`, so every name starts with `repoName`, which never changes.

## Keeping personal data out of the repo
No secrets, email addresses, real people's names or real data in files, commits, pull requests, screenshots or tests. `npm run privacy` looks for them. Your own words to look for go in `.personal-words`, which Git ignores, or on one line in the environment variable `PERSONAL_WORDS_LINE`, with `|` between them.

## Gotchas
1. A box that is kept in a draft, or saved as it is typed, carries `data-saves`. Without it, a saved item left open counts as typed in and holds up updates.
2. An effect must not return what `scrollTo` returns: newer Chromium gives back a promise, and React then tries to call it.
3. Vite refuses to build while another build or preview of this folder runs. The full tests make their builds one after another, so run nothing else beside them.
4. A copy is put back only if its own change had begun. Without that check, an old copy could replace newer data.
5. A box that saves by itself, as a setting does, shows its change only once that has saved, a moment after the key was pressed. `Field` keeps what was typed until then, so use it for every box. A plain input loses letters. Test boxes with real key presses, because `fill` hides this.
6. A browser test on a desktop isn't proof of an iPhone. Installing, the share sheet, Face ID and updates still need real devices.
7. Move between screens only with `go`, `goInstead` and `goBack`, and wrap anything else that takes a record off the screen in `whenFree`. They ask about an unsaved draft first.
8. Every stored file has a checksum, and one that isn't the version's own stops the whole update. So `e2e/full/site.ts` must never alter a file on its way to the service worker. Nor may the worker pass `integrity` to `fetch`: the browser then gives nothing until the whole file is in, and slow connections never get the update.
9. `public/start-help.js` runs when the app can't, so it uses nothing of the app's and its name never changes.
10. Workbox asks for `index.html` at its plain address, and GitHub keeps a file for up to 10 minutes whatever follows the `?`. Just after a release that can be the old page.
11. **Muz Core shares its Google project with Portfolio and Spend Analyser, which hold real data.** Reach Drive only through `src/core/drive/googleDrive.ts`, which refuses files that aren't this app's own.
12. **Attached files leave Drive in one place only,** `src/core/drive/clearing.ts`, and only to the bin ([the rules](docs/big-backups.md)). A mistake there loses files, so any change to it needs its own review. `PIECE` in `fileStore.ts` never changes, because released backups are cut in those places.
13. Browser tests that pretend to be Google need `serviceWorkers: 'block'`, or the requests never reach the test.
14. **Storage on an iPad may never answer.** Every save goes through `createSaveLimit` in `saveLimit.ts`, which gives up after 15 seconds. Once the app is open, read a setting with `settings.read`, not `get`, which waits for ever. A save given up on can still go in later, so nothing newer may be lost to it.
15. **Google's own script runs on `public/pick-file.html` and nowhere else.** That page's policy is looser than the app's, so nothing of the user's is read or shown there. What another person shows is only ever looked at, never written to ([docs/showing.md](docs/showing.md)). The one exception is the sharing test, `src/core/drive/sharingTest.ts`, which writes only to made-up files of its own.
