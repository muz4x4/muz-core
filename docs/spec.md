# Muz Core: the spec

One small, tested module that every Muz app copies at a pinned version. It holds the parts that must behave the same everywhere: saved data, backup, restore, updates and the top bar, with Google Drive and syncing as an optional part.

Approved by Muz on 31 December 2026. **Stage one is built** and has been tried on a real iPad and iPhone (section 13). **Of stage two, Google Drive backups are built** (section 14) and have been tried with real Google Drive on both. Syncing is built, and is on in Muz Core so that it can be tried on real devices ([syncing.md](syncing.md)). No app with real data uses it yet. Section 11 has what was settled, and section 12 what stage two still has to do.

## 1. Where the rules live

The skills hold the rules. This document holds only what is specific to the core, so nothing is written twice.

| Subject | Skill |
| --- | --- |
| Updates, rollback copies, syncing, backup, restore, passphrases, Google Drive, and how to test them | `version-sync-backup-muz-app` |
| Names, repo setup, code, data, screens, help, demo, setup | `new-muz-app` |
| Changing and releasing | `release-muz-app` |

1. If this document and a skill disagree, the skill wins. An app's own `CLAUDE.md` wins over both.
2. Existing apps change only when Muz asks.

## 2. Two stages

| | Stage one: every app | Stage two: only apps that need it |
| --- | --- | --- |
| What | Saved data, format changes with a rollback copy on the device, backup to a file, passphrase, restore, updates, top bar | Google Drive backups, syncing, the second rollback copy in Drive |
| Folder | `src/core/` | `src/core/drive/`, left out of apps that don't use it |
| Done when | Stage one's tests pass and it has been tried on a real iPhone and iPad | The same, with a real Google sign-in and three devices |

1. The passphrase is in stage one because it changes what a backup file looks like. Adding it later would mean two kinds of file.
2. Stage two doesn't start until stage one is approved on real devices.
3. Syncing needs extra details saved with each item, so adding it to an app later changes that app's data format. The rollback copy covers that.

## 3. What each app supplies

Three files in `src/app/`. Nothing inside `src/core/` is ever edited in an app.

### `config.ts`: the settings

| Setting | Example | Notes |
| --- | --- | --- |
| `repoName` | `muz-core` | Starts the name of the database, storage keys, caches, backup files and Drive files. Never changes |
| `appName` | Muz Core | Top bar, passphrase box, backup screen |
| `logo` | `icon.svg` | Top bar and Home Screen icon |
| `themeColour` | `#15161c` | Status bar |
| `encrypt` | on or off | On for money or private data. Applies to backup files, Drive backups, synced copies and rollback copies in Drive |
| `drive` | on or off | Google Drive backups. Needs `src/core/drive`, which `copy-core.ts` gives only to apps with this on |
| `files` | `'locked'`, `'open'` or left out | For an app whose records can have files attached. `locked`: only the app can open them in Google Drive, and `encrypt` has to be on. `open`: ordinary files there, with their own names (Muz, 1 January 2027). It can be changed later |
| `sync` | on or off | Offers to keep the user's devices the same, through their Google Drive. Needs `drive` on. Off in a new app until Muz has tried it on real devices |
| `showing` | `locked`, `open`, or left out | Lets the user show their data to other people, view only ([showing.md](showing.md)). Needs `drive` on |
| `googleLinkKey` | a key, or left out | Each person who looks gets a private link, and needs no Google account ([showing.md](showing.md), section 9). Needs `showing` on and `encrypt` off |
| `googlePickerKey` | public key | For Google's file list, where somebody picks what they were shown. Without it the app uses Google's sign-in pages. Kept to this site and the Picker API in Google's settings |
| `googleClientId` | public ID | Needed when `drive` is on. Never a client secret |

1. The core refuses to start if `repoName` is missing, `sync` or `showing` is on without `drive`, `files` is `locked` without `encrypt`, `googleLinkKey` is there with `encrypt` on or `showing` off, or `drive` is on without a client ID.
2. Turning `encrypt`, `drive` or `sync` on or off after release is a major change. Once `encrypt` is off, a device that has the old passphrase still opens what was locked with it, and a new one asks for it. Muz Core turned it off in 0.16.0, because nothing in it is private (Muz, 2 January 2027).
3. The published version always comes from `version.json`, so it is no longer a setting.

### `records.ts`: the app's data

One entry for each kind of data, such as Items:

| Part | What it does |
| --- | --- |
| Check | Says whether a saved record is valid |
| Format changes | An ordered list, one step per change. The app's format number is the total of these steps plus one, so it is never typed by hand |
| Saved samples | One made-up sample per older format, for the tests |
| Joining rule | For each field: **ask**, **later change wins**, or **each** name in a list by itself. `together` names fields that change as one ([syncing.md](syncing.md)). Needed only when `sync` is on |

A test fails if a format change has no sample or, with `sync` on, a field has no joining rule or a step does something syncing can’t follow ([syncing.md](syncing.md), section 2).

### `unsavedScreens.ts`: screens that hold unsaved work

These hold back an update while they are open. A test asks about every new screen.

## 4. Top bar

| | Phone | iPad and wider | Tap |
| --- | --- | --- | --- |
| 1 | Logo | Logo and app name | About and Help |
| 2 | Version | Version | Update now |
| 3 | Sync sign (only with `sync` on) | The same | Sync now, or open what needs fixing |
| 4 | Backup light | The same | Open the backup screen |
| 5 | Gear, always far right | The same | Settings |

1. Undo and redo sit beside the content, on screens that change saved data.
2. The version is always visible, because tapping it is the way out of a stuck update.
3. The light and the sync sign use a shape or word as well as a colour, for people who can't tell red from green.
4. Messages, such as an update being held up, go in one strip under the bar. If there are several, the most serious shows first. If the user is what an update waits for, a pop-up says so once they have paused for 10 seconds, names what to do, and offers to do it. After **Later** only the strip stays, for an hour. Undo holds an update only until five minutes after the last touch (Muz, 31 December 2026).
5. In the demo, the coloured demo bar sits under the top bar, and the sync sign and backup light are hidden, because the demo is never backed up.

## 5. Changing the data format

The rules are in the skill. The core does it in this order:

1. Pause saving, syncing and editing.
2. Save a full copy in its own database, `<repoName>-rollback`, then read it back and compare it.
3. With `drive` on, start sending the second copy. Never wait for it.
4. Apply each format step in turn, then check every record and the number of records.
5. If all is well, mark the change complete and let editing and syncing start again.
6. If anything fails, put the copy back, record which step failed, and show the message. The app stays view-only, with backup available.

The new version's own screens may not understand the old data, so view-only is a plain list built into the core that can show any format. A backup made then is in the old format, which later versions can open.

A marker is saved before step 4 and cleared at step 5. If the app opens and finds it, the change was cut off, so the copy goes back first.

**Limits**
1. The app needs room for about two copies of its data.
2. Only faults the app can detect are undone automatically. For anything else, Restore lists the rollback copy.

## 6. The Muz Core app

A real but tiny app in its own repo, `muz-core`. It is the working example, the test bed and the starting copy for new apps. Its only data is one table, **Items**:

| Field | Kind | Changed on two devices |
| --- | --- | --- |
| Title | text | Later change wins, with a note of what was replaced |
| Amount | number | **Keep both and ask** |
| Date | plain date | Later change wins, with a note |
| Done | yes or no | Later change wins, with a note |
| File | attached file | Later change wins, with a note |
| Saved at | moment in UTC | Set by the app |

1. Actions: add, edit, save, delete, undo, redo, and select several to delete. A record is saved with its **Save** button. Settings save by themselves.
2. When only the amount clashes, the other fields are still joined. Until the question is answered, the list shows both amounts and nothing is lost.
3. What is typed is a **draft** until it is saved: kept on this device only, shown again if the app closes first, and never counted by undo, backup or syncing. Leaving it asks Save or Discard. A draft holds back an update.
4. "Later" means the change that had seen the other one. The clock decides only when neither had.

## 7. Test versions, for trying updates on real devices

Muz makes one from any device, with no code change:

1. On GitHub, open `muz-core` › Actions › **Test version** › Run workflow, and pick a kind.
2. It builds, runs the fast tests and publishes to the normal address. Expect a few minutes.
3. Installed copies update by themselves, as with any release.

| Kind | What should happen |
| --- | --- |
| **Plain update** | The version number changes and the data is untouched |
| **Data change that works** | The same, and a new rollback copy appears in Restore |
| **Data change that fails** | The data comes back whole, the reason shows and the app is view-only. The next plain update fixes it |
| **Slow data change** | Takes 30 seconds, so there is time to close the app part way. The data comes back whole |

**How it works**
1. The number is made when it is built, such as `0.2.0-t7`. It counts as newer than `0.2.0` and older than `0.2.1`. Nothing is committed, so the protection on `main` stays as it is.
2. The data changes act on a small test record beside Items, never on Items itself. The rollback copy still holds everything.
3. `version.json` also holds the number of test data changes so far. Every build, normal releases included, reads it and carries on from there. Otherwise the next release couldn't open the data. If it can't be read, the build stops.
4. Settings shows which kind is running and what should happen.
5. The test parts sit in `src/test-versions/`, outside the core. The script that starts a new app leaves them out, and a test checks that.

6. Publishing waits until GitHub gives out every new file, which can take up to 10 minutes. Try the update once the run has its green tick.

**The catch:** every copy of Muz Core gets the test versions, so it can never hold real data. Its "test app" notice stays for good, even after 1.0.

## 8. How apps use the core

1. A script copies the core into the app at a chosen version. New apps start as a copy of `muz-core`, without its test versions.
2. The app's `test` check fails if anything in `src/core/` differs from that version. Fixes are made once, in `muz-core`, then copied out.
3. Taking a new core version is a major release for that app. Nothing loads live from another site.
4. **Who has which version:** each app adds its core version to the `version.json` it already publishes. A script in `muz-core` reads them all and updates `docs/apps.md` at each core release:

| App | App version | Core version | Behind? |
| --- | --- | --- | --- |
| Muz Core | 0.2.0 | 0.2.0 | No |
| *(example)* Muz New App | 1.1.0 | 0.1.0 | Yes |

## 9. Merging and releases

1. Until the first real data, changes to `muz-core` merge by themselves once `test` passes.
2. After that, every change to the core needs Muz's yes.
3. **First real data** means the first time an app with real data takes the core, because Muz Core itself never holds any.
4. Copying the core into any other app always follows that app's own rules.

## 10. Tests

Section 7 of `version-sync-backup-muz-app` lists what to test. The core adds:

1. Settings: each wrong combination in section 3 stops the app with a clear message.
2. Two apps with different `repoName`s in one browser never touch each other's data.
3. Top bar: every state at 320 points wide, phone, iPad and desktop size.
4. Stage one passes with the `drive` folder removed.
5. The `src/core/` check notices a changed file.
6. Each kind of test version, one after another and then a normal release, with the same data all the way through.

## 11. Settled

Muz, 31 December 2026:
1. **Name:** Muz Core, repo `muz-core`. Never renamed. Public, copyright kept, no open licence.
2. **It includes the standard starting parts** (demo, setup, help, tests), not only the core.
3. **Is it worth building?** A shared core also spreads its faults to every app, and pays off only if several apps use it. The first plan was to use stage one in one new app before deciding on stage two. After the trial Muz chose to go on with Google Drive straight away.
4. **An item deleted on one device and edited on another:** the edit wins and the item comes back, with a note. Deleting it again takes one tap, while a lost edit can't be recovered.
5. **Copied from Portfolio,** except joining field by field, where Cadence is the example. Neither can be copied as it is:
   - Portfolio joins whole records, and a wrong clock can't bring back data it knows was replaced.
   - Cadence joins field by field, but goes by the clock alone.
   - Stage two needs both, so that is new code and its riskiest part.
   - The rollback is new code too, because Portfolio keeps a copy but never puts it back by itself.
6. **The rollback code is reviewed separately,** with the storage, backup and update code, before stage one is approved.

## 12. For stage two

1. **Every app's Drive files go in one folder, `MUZ-APPS`, with a folder for each app inside it** (Muz, 31 December 2026).
2. **This may not work across all the apps, and needs a real test first.** With the `drive.file` permission an app sees only what its own Google project made. Portfolio and Spend Analyser share a project, but Page Turner and Cadence each have their own. They probably can't see a `MUZ-APPS` folder another project made, so each would make a second one. Google's documentation doesn't settle it.
3. Muz Core uses the Google project of Portfolio and Spend Analyser, with their client ID (Muz, 31 December 2026). Google accepted its address the same day.
4. Existing apps move only when Muz asks, one at a time.
5. **How often to check for other devices' changes is a setting, 30 seconds unless changed** (Muz, 31 December 2026). Muz Core shows it, and a new app may offer it as an option. The choices are 3 seconds, 10 seconds, 30 seconds, 5 minutes and 1 hour, with a line of advice under 30 seconds ([syncing.md](syncing.md), section 4). It never delays the user's own changes, which go about a second after they are made. The app also checks when it opens or comes back, and has **Sync now**.
6. **Never use `navigator.onLine` to decide whether to sync or update.** It can wrongly say offline, and then nothing is tried. Spend Analyser's sync had this fault, and Portfolio's `driveSync.ts` has the same check, so don't copy it. Try, and treat no answer as offline. After reconnecting, a first try that fails is tried again soon, not a minute later. Stage one doesn't use it anywhere.
7. **Start the reconnecting code from Spend Analyser 0.19.1 and 0.19.2,** not from Portfolio:
   - **Try again soon** (`js/sync.js`): after a failed sync it tries at 5 seconds, then doubles the wait up to 60. The sign stays offline until a sync gets through.
   - **A sign-in renewal counts as a try only once Google can be reached** (`js/drive.js`, `renew`). Counting one made with no connection blocked the rest for 10 minutes.
   - **An app with a lock screen renews Google's sign-in before that screen shows,** when it has under 30 minutes left (`lockedRenewal`). Unlocking quickly could otherwise cut the renewal off. What can be read while locked is only two times, never the sign-in or an email address.
   - Its automatic Drive backup still asks `navigator.onLine` first, so leave that check out (rule 6).

## 13. Tried on real devices

By Muz on 31 December 2026 and 1 January 2027, from the Home Screen, with versions 0.3.0 to 0.6.0.

| | iPad | iPhone |
| --- | --- | --- |
| An update arrives by itself, and the data stays | Yes | Yes |
| The first update of a new copy | Not tried | Yes, from 0.3.6 to 0.3.6-t6. In 0.3.5 it went black |
| A copy that opens black is repaired, with its data | Never happened | Yes, by 0.3.6, after closing and reopening once |
| "Update ready" says what is holding an update up | Yes | Not tried |
| A data change that fails puts the data back, and the next version fixes it | Yes | Yes, with 0.3.6-t7 and -t8 |
| A slow data change closed part way, then **Try again** | Yes | Yes, with 0.3.6-t9 |
| Works in aeroplane mode | Yes | Yes |
| Undo, redo, and an unsaved item kept after closing | Yes | Not tried |
| Backup to a file | Yes, and the light went green | Yes |
| Restore | Yes, its own backup, and the iPhone's | Yes, the iPad's backup with its passphrase |
| A backup locked with a passphrase changed on the other device opens with the new one | Yes | Not tried |
| A wrong passphrase is refused | Not tried | Yes |
| Signing in to Google, a backup and a rollback copy in real Google Drive | Yes | Yes |
| An 80 MB backup to real Google Drive, left part way, carries on and ends green | Yes, 32 files with 0.6.0 | Not tried |
| Restoring that backup on the other device, also left part way, carries on and ends green | Not tried | Yes, with 0.6.0 |
| Restore from real Google Drive | Not tried | Yes, the iPad's backup and then its own |

**The black screen.** The likely cause is that GitHub gave out the old page with the new files just after a release, and the iPhone stored the mix. It was reproduced in test browsers and the repair worked on the iPhone, but nobody saw GitHub send the old page.

**No passphrase asked for.** The iPad restored the iPhone's backup without asking. By the code that is right: the iPhone had been set up from the iPad's backup and most likely kept its lock, so the iPad already had the passphrase.

**Still open**
1. Neither device seems to have saved the passphrase in the Passwords app by itself, and the cause isn't known. Once Muz had added it by hand, the iPad's passphrase box offered it.
2. The two messages for an app that can't start or is slow to arrive, which only test browsers have shown.
3. **Solved: a blurred top edge.** On the iPad, the top edge of the bar looked blurred under the clock. iOS 26 and later does that to an app on the Home Screen, unless the page has something solid and fixed at its top edge and doesn't use the `black-translucent` status bar. 0.4.4 changes both. A copy keeps the status bar it was added with. On the iPad the update alone wasn't enough, and the top was sharp once Muz had removed the app and added it again. The iPhone was sharp after the update alone, and nobody had looked at it before. Muz found the top and the bottom right on both, upright and sideways.
4. On the iPhone, the window for choosing a backup file opened in another app's folder, and showed more places only after Recently Deleted was tapped. iOS decides that, not the app.
5. **An update that sometimes didn't switch: the cause isn't proven.** The test "every kind of test version" failed twice on 31 December 2026 in Safari's engine, once on GitHub and once in a cloud session, both on 0.4.0 before its release. The app stayed on the old version for 25 seconds, which is as long as the test waits.
   - **What GitHub's log shows:** the data and the page were fine, and the app didn't say that a new version was ready. So it either hadn't found one or was still getting it.
   - **Tried again on the code that failed,** in Safari's engine, six at a time: 1,200 quick updates between two builds, and this test itself 360 times with the machine overloaded. It never got stuck.
   - **Three things in that code give the same picture.** A new version takes over just as a page opens (fixed in 0.4.0). The look for a new version gets no answer, and nothing looks again for half an hour (fixed in 0.6.2, which looks again after 10 seconds, 1 minute and 5 minutes). Or a download is cut off, and the next try comes later than the test waits, in which case the app would probably have updated by itself.
   - **If it fails again,** the output shows each step the app took, what the browser held, and every request.

## 14. Google Drive backups

Built in 0.4.0. The rules are in the skill, section 6. This is how the core keeps them.

1. **Own files only.** Google lets an app reach what any app in the same Google project made. So every file carries its app's `repoName`, and `googleDrive.ts` checks that before it reads or bins one. It never bins a folder.
2. **Folders:** `MUZ-APPS`, marked as shared, and one for the app inside it. If two devices each make one at the same moment, all of them use the older.
3. **When:** about 20 seconds after the last change, while the app is open and signed in. Drive has to hold everything, even what is already safe in a file. The first backup is made soon after connecting.
4. **Counted only when whole.** Google's checksum of what arrived must match what was sent, and the file is read back if Google gives none. Only then does the light turn green and an old backup go to the bin. A damaged upload is binned.
5. **Seven are kept for each device, and the last one of each month for a year** (Muz, 1 January 2027). Each device has its own, because without syncing two can hold different data. On top of the seven, too, are those from just before a restore: the first three of a day, for a week. The seven places go in this order: the newest, the biggest of the newest day, the last of each earlier day, then the newest of the rest. So a day of small changes or mistakes can't push out the days before it. `retention.ts` has the rule, and Restore uses the same rule to say how long each one stays.
6. **Never sent:** data from a window that another has overtaken, and an empty list standing in for data that can't be read.
7. **Rollback copies** go up when the app next has a connection and a sign-in. An update never waits for them. One that keeps failing sends its copy once, and a copy that Google refuses never stops the backups. The last two for each device are kept.
8. **After a failure:** with no connection it tries again at 5 seconds, then doubles the wait up to 60. After anything else it waits 5 minutes. Coming back to the app tries at once. Each upload has an ID from Google that is saved first, so if the answer is lost, the next try finds that file instead of leaving a second copy.
9. **Renewing the sign-in** happens only when there is something to send, nothing is half done, nobody has touched the screen for 10 seconds, and no new version is waiting. If only the user can sign in, a pop-up asks. It can be put off for a day. A screen that needs Google renews it at once, but never while something is half done, and not again within 10 minutes. A short message shows for 2 seconds before the page leaves.
10. **Binned in Drive by the user:** the app notices when Restore lists the backups, and otherwise about once a day while it is signed in. It then makes a new backup.
11. **Two windows** share one saved sign-in and one record. A disconnect in one ends it in the other.
12. **Attached files and big backups** have their own design, in [big-backups.md](big-backups.md). Built in 0.5.0.
13. **An app's own part:** its address must be on the Google project's list, and `connect-src` in `vite.config.ts` lets it reach Google only when `drive` is on.

14. **No second copy of the same data.** The device remembers a checksum of what each of its backups holds. If a restore brings back what one of them has, that one counts as the backup, once Google says it is still there.
15. **What Restore shows** comes from a short note beside each file: how many records of each kind. It is locked like the file, because Google can read what is beside a file.

16. **Room:** the app asks Google how much is free after a backup, at most once an hour, and when Restore opens. The permission it has covers that. It warns under 500 MB, or a twentieth of a small account. Google counts Gmail, Photos and the bin too. Binned backups take up room until Google clears them after 30 days.
17. **Simple first** (Muz, 1 January 2027, with pictures). The Backup screen says whether the data is safe, has one button, and shows this device's newest backup, always, and up to two to go back to (`backupsToOffer.ts`). The rest is under More options, on the same screen. Warnings, and what a restore would change, always show. Help works the same way, and its words about the core are in the core (`helpTopics.ts`).
18. **Another device's newer backup** (Muz, 1 January 2027). Only while syncing is off here. The app looks when it opens, when the user comes back to it, at most once a minute, and after its own backups. If that takes a trip to Google's sign-in page, it goes at most every 4 hours, and only once another device has backed up there. It tells the user about the newest backup of another device until they open it or tap Ignore. It goes by what the user has seen, not by the last change here, or a change made before the first look would hide the other device's work. A word beside each file, locked like the note, says whether the two hold the same. Only devices with the same passphrase and key can read it, so the message may also show when nothing differs. Looking shows that, and it restores nothing by itself.

The tests use a pretend Google (`pretendGoogle.ts`). Section 13 has what passed with the real one. Still to try: the quiet renewal after an hour, closing the app part way through an upload, and everything about attached files. `e2e/files.spec.ts` runs the pretend Google as a real server, because only that can give the 308 answer that sending in parts depends on.
19. **Setup** (Muz, 2 January 2027) is in the core (`SetupScreen.tsx`), and asks for nothing that the app can't use. It asks first whether the user has the app already. Then a second device, or one where the app was added again, takes the passphrase the others use, and never makes up its own. Each screen asks one question, each answer says what it does and why, and **Why?** holds the rest (Muz, 2 January 2027). New words for a passphrase have no password box, because an iPad offers what it has saved for the address in any such box. One that the device filled in needs no second typing and no tick. Each step is in the address, because signing in to Google opens the app afresh. Connect Google Drive is at the top of the Backup screen until it is done, because Muz didn't find it under More options. Where `encrypt` is off and `drive` is on there is nothing to ask, so setup is one screen before Google and one after, with pictures of the steps (Muz, 2 January 2027). What is in Drive says whether the user is new.
