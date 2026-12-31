# Syncing: the design

One way of syncing for every Muz app, through the user's own Google Drive. The rules for users are in the skill `version-sync-backup-muz-app`, section 3. This says how the core keeps them, and why it was chosen.

**Built so far:** the joining rules (`src/core/domain/sync*.ts`), with their tests. Nothing uses them yet, and `sync` must still be off. Section 9 lists what is left.

## 1. What the four apps do now

Read on 1 January 2027, from each app's code.

| | Portfolio | Cadence | Spend Analyser | Page Turner |
| --- | --- | --- | --- | --- |
| Joins by | Whole record | Field, and each label by itself | Every small value by itself | Nothing. It offers another device's newer backup, which replaces everything |
| Which change wins | The one that had seen the other, then the clock | The clock alone | The one that had seen the other, then the clock | |
| Both changed the same thing | Asks | Later wins, with no note | Later wins, with no note | |
| Files in Drive | One for each device | One that all devices write | Two for each device | Backups only |
| Locked | Yes | No | Yes | No |
| Weak spot | Changes to two different fields of one record still need a question | A wrong clock can bring back old data | A lost amount is never mentioned | Work on the older device is lost |

**None is best at everything, so the core takes the best part of each:** Cadence's joining by field, Portfolio's questions and one file for each device, and Spend Analyser's rule that a change is always later than anything it had seen.

**Not used: a ready-made library** (Automerge or Yjs). They join text well, but they don't ask about amounts, they add a large dependency to every app, and their files can't be brought through our format changes.

## 2. The method

1. **Each change has a name:** the device that made it, and that device's running number. Each copy says how many of each device's changes it has taken in. So a device can always tell whether a change is news or was already replaced, and no clock is needed for that.
2. **Joined part by part.** A part is a field, a set of fields, or one name in a list. The app says how, in `records.ts`:

| Rule | When neither device had seen the other's change | For |
| --- | --- | --- |
| `later` | The later one wins, with a note of what was replaced | Names, dates, notes |
| `ask` | Both are kept, and the user is asked | Amounts, and anything serious |
| `each` | The list is joined name by name | Labels, and other lists in no order |

3. **`together`** names fields that only make sense as a set, such as a price and its currency, or a start and an end. A change to one counts as a change to all. Without it, joining by field could make a record that nobody entered.
4. **An edit beats a deletion** that hadn't seen it, with a note. A deletion made after seeing the edit stands.
5. **The clock decides only** which of two unseen changes to a `later` field wins. Even then every device picks the same one. The notes of what was replaced are shared, so the device whose change lost shows them too. The newest 200 are kept.
6. **Any order, any number of times.** Reading a copy twice, late or in another order ends the same. So a sync that is cut off needs no repair: it is simply done again.

**What an app must do**
1. Give every field a rule. Fields whose check depends on each other go in `together`.
2. Give an imported record an ID made from its own reference, such as the broker's number, never a random one. Then a file loaded on two devices comes in once.
3. Work out totals, and checks across several records, after joining. Never save them.
4. Add a format step for every new field, and for every change to a joining rule, even if it changes no data.
5. A step that gives a field a new name must say so in `renamed`, or changes made to it on other devices are lost. The app's tests check that.
6. A step may work a field out only from itself and the fields in its `together` set. Otherwise two devices can work out different values from one change. For an `ask` field the user is then asked. For the others one is picked.

## 3. What is in Drive

1. **One file for each device,** `<repo>-SYNC-<device>.sync`, in the app's folder. Only that device writes it, so two devices saving at once can't overwrite each other. Any one file is enough to bring a new device up to date.
2. It is compressed, then locked like a backup when `encrypt` is on.
3. **Size:** with 20,000 made-up records of 8 fields, a compressed file is about 470 KB, against 420 KB for the records alone. Joining one takes about 0.4 seconds on a fast computer. A phone will be slower, and that isn't measured.
4. Syncing isn't a backup. Dated backups go on as before.

## 4. A sync, step by step

1. Check this device's own file first (below).
2. Read every other device's file that has changed. Check each one whole before using any of it.
3. Join it. The records and the syncing details are saved in one step, so they can't disagree. Undo ends here, or it would take back the other device's work.
4. Send this device's file if it has something new. Google replaces a file only once all of the new one has arrived, and its checksum must match.
5. Only then show Synced.

| Cut off | What happens |
| --- | --- |
| While reading | Nothing was changed. It reads again |
| Just after joining | The same file is joined again, which changes nothing |
| While sending | Drive still has the last whole file. It sends again |
| After sending, before Google's answer | The app compares the checksum in Drive with what it tried to send |

**If this device's own file isn't the one it sent,** or another device knows of changes by this one that it never sent, its data went back in time or was copied to a second device. It takes a new name before it joins anything. Otherwise two different changes would have the same name, and one would be lost.

**If the syncing details on this device can't be read,** it joins again under a new name, as a device that already has data (section 5).

## 5. A device that already has data

1. **Drive is empty:** it sends what it has.
2. **This device is empty, or holds the same:** it takes in Drive's copy without asking.
3. **Both have different data:** the app shows how many records each has, and asks:
   - **Use Drive's copy.** Makes a backup of this device first, then replaces what is here.
   - **Put both together.** Records with the same ID are joined, and different amounts are asked about.
4. **The catch with putting both together:** a record typed in by hand on both devices shows twice, because nothing says that it is one. One deleted on the other device before can come back. The screen says so before the user chooses.

## 6. Moving an app from its own syncing

Each app does this once, in its update to the core. The aim is that nothing is lost, doubled or brought back.

1. **Back up** to Drive, and answer any open questions.
2. **Sync one last time the old way.** The first device to update reads every other device's old file, and saves the joined result in Drive as the **last old copy**. If two devices do this at once, both use the older one.
3. **Stop the old versions.** It marks the old files as coming from a newer version, so devices not yet updated stop and ask to be updated. Each old app already has that message, or stops because it can't read the file.
4. **Start from the last old copy** (`moveToSync`). Every device starts from the same one, so what they share is the same record, not two.
5. **What a device has beyond that** counts as its own new change. So an edit made offline before the update, and never sent, is joined or asked about.
6. **A device that updates months later** joins its data with the last old copy by the old rules, then does steps 4 and 5.
7. **The old files are kept** until Muz says that every device has moved. Cut off part way, the update puts the data back as for any format change, and starts again.

What each app needs besides:

| App | Needs |
| --- | --- |
| Cadence | `together` for its dates and times, `each` for labels and projects. **The core can't yet show a plan that someone else shares, which Cadence does** |
| Spend Analyser | Rows with IDs from the statement. Which of two overlapping statements counts is worked out after joining |
| Portfolio | `ask` and `together` for a whole trade. Sales that don't fit are worked out after joining. **A step after joining, for a trade that was both typed in and imported, which the core doesn't have yet** |
| Page Turner | It has no syncing to move from. Its songs are attached files (section 8) |
| Pickle | Nothing, unless Muz wants its lists on more than one device |

Each app stays in its own Google project while it moves. With the permission the apps use, another project most likely can't see the old files.

## 7. An old and a new version at once

1. Every file says the core's syncing format, the format of each kind of data, and the joining rules it was made by.
2. **The newer device** brings the older one's file up to date and joins it.
3. **The older device** stops taking changes in, and asks to be updated. It still sends its own, so nothing made on it is lost.
4. **Same data format, different joining rules:** both stop and ask for an update, because an amount could otherwise be dropped without a question. The rule about format steps (section 2) avoids this.
5. After an update, a device reads every file again.
6. An update that fails leaves the data view-only, and it doesn't sync until that is fixed.

## 8. Attached files

They are stored as in the design for big backups. A record holds only a checksum of the contents, the name, type and size. So a record syncs like any other, and a file never changes.

1. Each device's sync file lists the files it sent itself, with where they are in Drive and the key.
2. **A record can arrive before its file.** It then says that the file is still on its way, and tapping it fetches that one first.
3. **Clearing out** isn't built, so nothing is cleared yet ([why](big-backups.md)). When it is: a device bins only files it sent, and only when no backup of its own and no device's sync file uses them. A record deleted in the last 30 days still counts, because an edit elsewhere can bring it back. If any of those can't be read, nothing is cleared.

## 9. Still to build

1. Reading and sending the files, and their tests: three devices, a lost answer, the app closed part way, its own file deleted, the wrong account, a new passphrase, a newer version.
2. The sync sign, the Sync screen, the question about two values, and the list of what was replaced. An answer to a question that has changed since it was shown is refused, so the screen must then show the new one.
3. Undo that ends at a join (section 4). Today's undo puts everything back as it was, other devices' work included.
4. Restore in an app that syncs. It must sync first, and then count as new changes.
5. Attached files, once big backups are in.
6. Moving an app, and the gaps in section 6, before the app that needs them.
7. A separate review before release, then real devices with made-up items.

**Known limits**
1. A web app on an iPhone or iPad can't sync while it is closed.
2. A deleted record's contents stay in the file, so that an edit elsewhere can bring it back whole. They could be cleared once every device has seen the deletion.
3. A device whose clock is far ahead wins every unseen clash on a `later` field. The note says what was replaced.
4. While an update that turns a `later` list into an `each` list is going out, a name that two devices added can go if a third empties the list. Every device still ends the same.

## 10. The tests

1. `syncRandom.test.ts` makes random changes on three devices with wrong clocks, reading files late and out of order. A slow stand-in remembers every change, and exactly who had seen it. After every step, what each device shows, asks and notes must match it. The same changes must also end the same whether the devices change their data format before joining or after.
2. `sync.test.ts` has each rule by itself: sets, lists, moving, format changes, stale answers, and a device whose data went back in time.
3. A new kind of joining rule goes into both.
