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
| `each` | The list is joined name by name. If one device put a name in while another took it out, it stays | Labels, and other lists in no order |

3. **`together`** names fields that only make sense as a set, such as a price and its currency, or a start and an end. A change to one counts as a change to all. Without it, joining by field could make a record that nobody entered.
4. **An edit beats a deletion** that hadn't seen it, with a note. A deletion made after seeing the edit stands.
5. **The clock decides only** which of two unseen changes to a `later` field wins. Even then every device picks the same one. The notes of what was replaced are shared, so the device whose change lost shows them too. The newest 200 are kept.
6. **Any order, any number of times.** Reading a copy twice, late or in another order ends the same. So a sync that is cut off needs no repair: it is simply done again.

**What an app must do**
1. Give every field a rule. Fields whose check depends on each other go in `together`.
2. Give an imported record an ID made from its own reference, such as the broker's number, never a random one. Then a file loaded on two devices comes in once.
3. Work out totals, and checks across several records, after joining. Never save them.
4. Add a format step for every new field, even if it changes no data.
5. Changing what a new copy of the app starts with needs a format step too, or an old and a new copy ask about a value nobody changed.
6. Keep to the steps that syncing can follow (below). The app's tests refuse any other.

**What a format step may do.** Two devices can each make the same step by themselves, while both hold changes the other hasn't seen. Separate reviews kept finding lost changes there, in steps that regroup fields. So those aren't allowed. Random allowed steps, up to three in a row with devices skipping versions, then passed 12,000 runs with nothing lost or mixed.

| Allowed | Not allowed |
| --- | --- |
| Add a field that starts the same for every item | Make a new field from one it isn't joined with |
| Rename a field, or drop one | Change a field's joining rule |
| Change a value, using its own field and its `together` set | Put fields in a set that weren't in one before |
| Split a field, make one field of a set, or take a set apart | Put two lists together, or a field into a list |
| Change the names in a list, each by itself | |

- **So choose the rules and sets with care before the first release.** If an app must regroup fields later, the core needs a safe way built for it first.
- A step says what became of every field it takes away: `renamed`, or `dropped`. A field that is split and keeps its name is in `renamed` under both, as in `{ start: 'start', time: 'start' }`.
- It also carries `joinedBy`, the joining rules as they were before it, or `nothing` if the app didn't sync yet.
- **A field dropped or renamed, and a new one of the same name, need two steps.**
- The check (`stepProblem`) tries the step on the sample with each field changed in turn, and the others missing or empty. So the sample must have every field, optional ones too, and two names in each list. `alsoTry` gives it more values, for a step that treats some apart, such as yen. **Always use it then, because the check can't know of a special value that it isn't told about.**
- A step never uses the clock, a random number or the device's settings. The check finds most of those, but not a date without a time.

## 3. What is in Drive

1. **Two files for each device,** in the app's folder. Only that device writes them, so two devices saving at once can't overwrite each other:
   - **The whole copy,** `<repo>-SYNC-<device>.sync`. Any one of them is enough to bring a new device up to date.
   - **The changes,** `<repo>-CHANGES-<device>.sync`: everything that changed since the whole copy. Usually a few KB or less.
2. Both are compressed, then locked like a backup when `encrypt` is on.
3. **Only changes are fetched** (Muz, 31 December 2026). The whole copy is fetched only by a device that is new, that missed the changes it goes with, or that puts itself right (below).
4. **A missed file misses nothing.** The changes always go back to the whole copy, so the newest one has them all. It says which whole copy it goes with, and a number. A device that hasn't joined that whole copy fetches it first (`canJoinChanges`).
5. **When the changes sent have cost as much as a whole copy,** the device sends its changes once more, and straight after that a new whole copy made from the same data. The new one says so, so a device that is up to date needn't fetch it.
6. It also sends a new whole copy after an update or a new name, and if something changed that the changes wouldn't show (`followChanges`).
7. **Measured** with 20,000 made-up items of 8 fields, one changed every 3 seconds for an hour: 5.7 MB fetched, against about 990 MB for whole copies. The device being used sent 10.7 MB. With one change every 30 seconds it was 0.4 MB each way. Locking and Google's own part of each message aren't counted.
8. Syncing isn't a backup. Dated backups go on as before.

## 4. A sync, step by step

1. Check this device's own file first (below).
2. Read every other device's changes, if they are new, and its whole copy only if needed. Check each file whole before using any of it.
3. Join it. The records and the syncing details are saved in one step, so they can't disagree. Undo ends here, or it would take back the other device's work.
4. Send this device's changes if it has something new. Google replaces a file only once all of the new one has arrived, and its checksum must match.
5. Only then show Synced.

| Cut off | What happens |
| --- | --- |
| While reading | Nothing was changed. It reads again |
| Just after joining | The same file is joined again, which changes nothing |
| While sending | Drive still has the last whole file. It sends again |
| After sending, before Google's answer | The app compares the checksum in Drive with what it tried to send |

**If this device's own file isn't the one it sent,** or another device knows of changes by this one that it never sent, its data went back in time or was copied to a second device. It takes a new name before it joins anything. Otherwise two different changes would have the same name, and one would be lost.

**If the syncing details on this device can't be read,** it joins again under a new name, as a device that already has data (section 5).

### Rules for the two files

The Drive code has to keep these. Each was found by a review that broke syncing without it.

1. **Both files carry a note** (`noteFor`): which whole copy, the number, the fingerprint and the data formats. If a device needs both files and their notes name different whole copies (`wholeWith`), it fetches both again. If they still don't, it joins the whole copy alone, as number 0. That is complete by itself.
2. **Every new whole copy comes with a new, empty small file,** number 0: the whole copy first, then the small one. Cut off between the two, the device sends the small one next time. If the small one arrives damaged, the others still read the whole copy.
3. **A second try sends the very same bytes,** or takes a new number (`markChanges`), or a new name for a whole copy. The first may have arrived though the answer didn't.
4. **The marks of what was sent and read are saved in the same step as the records.** The read marks are cleared whenever this device's records are replaced or all files are read again: after an update, **Use Drive's copy**, another account, or details that can't be read.
5. **A change counts as sent only once Drive has confirmed the file** (`markConfirmed`). Each file also says which ones its writer had sent before it. So if Drive's file under this device's name isn't its own, the last one that both know is where they parted, and everything after that is sent again under the new name (`sharedWith`). If both know none, whatever isn't in that file to the letter is.
6. **After taking a new name, a device reads its own old files** as if they were another device's.

7. **Each file says in Google's list which whole copy it goes with.** So a whole copy whose small file never came is noticed without fetching it. It is then read alone, after a minute.
8. **What another device sent isn't passed on at once,** because that device's own file has it. A device that has been quiet for 10 minutes sends its small file once more, to say how far it has read. Devices that don't match are noticed then at the latest, if they are open.
9. **A file that can't be used is fetched again only once it or the passphrase has changed,** or after 10 minutes if it is damaged. Until then the sign doesn't say Synced, because that device's changes aren't here.
10. **A device bins the files under its own old name,** once everything in them that can be read is in its own files. Left there, a later passphrase would lock them for good. It does so once for each old name, because a device whose data was copied may still go by it. That one sends its files again.
    For a device that is gone for good, the user can choose to forget it, which bins its two files. If it is ever opened again, it sends them again.
11. **Syncing runs beside backups,** under a lock of its own, because sending attached files can take an hour.

### If syncing goes wrong, it starts again by itself

Asked for by Muz on 31 December 2026.

**What it notices**
1. **A gap:** changes that go with a whole copy it hasn't joined.
2. **A damaged file:** the lock or the checksum doesn't match, or the contents don't make sense.
3. **Devices that should match and don't.** Every file carries a fingerprint, a short number made from all the records. Two devices that have taken in the same changes, and have the same data formats, must have the same one (`isDifferent`). If they don't, neither joins the other as usual, because that could spread the fault.

**What it does**
1. Saves a safety copy of this device's data: a backup in Drive, listed in Restore and kept for a week. Without that it changes nothing, and tries again later.
2. Fetches the other devices' whole copies and small files, and uses a pair only if its fingerprint is right. For a gap it joins them as usual. Changes on this device that were never sent are kept, because joining never replaces what it hasn't seen.
3. For devices that don't match it uses `repairWith`: where they differ, amounts that are asked about keep both values, other fields the later one, with a note, and an item that either still has stays. What both have is left alone. So a deleted item or label can come back.
4. Sends a new whole copy, and checks again.
5. If that worked, a short message says that syncing repaired itself. If the same trouble comes back within a day, syncing stops on this device until the user starts it again, and says so. The app and its backups go on working.
6. **Start syncing again,** under More options, does steps 1 to 4 by hand.

**What it can't do**
- **A damaged file can only be written again by its own device.** That happens by itself when the app is next open there. Until then the others say which device it is, and go on syncing with the rest.
- After a repair, a question about two amounts can name the device that did the repair for both.
- If the syncing details on this device can't be read, it has no memory of what was deleted. It then joins as a device that already has data, and asks first (section 5).
- **A fault can go unnoticed.** Devices can be compared only when neither has anything new. If a device wrongly believes it has seen an amount, and its user then changes that same amount, the lost one looks properly replaced. The same goes if two devices both wrongly believe they have a third's amount, and also differ from each other on it. Nothing in the files can tell the two apart. The rules above are there so that the first fault doesn't happen.
- The fingerprint finds that something differs, not why. If a fault had already spread to every device, all would match. Dated backups are for that.

### How often it checks

1. **A choice: every 3, 10 or 30 seconds, 5 minutes or 1 hour,** and 30 seconds unless changed (Muz, 31 December 2026). It also checks when the app opens or comes back, and has **Sync now**. The user's own changes go about a second after they are made, whatever the choice.
2. **Under 30 seconds the setting says:** "Checking this often uses more battery and data while the app is open."
3. **A check asks one small question:** the version number of each sync file, which Google raises with every change (Muz: "It should only check if something has been updated with a version number"). Only if one has changed, or something here has, does it ask for the whole list, with the checksum of each file. It also does that every 5 minutes, because some things come due by time alone. Nothing but a changed file is ever fetched.
4. **While a question is open,** it checks every 5 seconds for up to 2 minutes, whatever the choice. Otherwise an answer given on one device leaves the other asking until its next check, as Muz saw on 1 January 2027.
5. Checks stop while the app is out of sight. One never starts before the last has ended. If Google says it is busy, or doesn't answer, the wait grows up to a minute.
6. **What it costs.** About 0.8 to 1 KB a check: some 1.1 MB for an hour of nothing new at 3 seconds, and 0.1 MB at 30. Of that, about 0.4 KB is the question with its sign-in and 0.2 to 0.4 KB is Google's headers, counted on an open connection on 1 January 2027 with a made-up sign-in that Google refused. The list of numbers for two devices adds about 0.2 KB, compressed, worked out from made-up names. Not measured with a real sign-in. Asking for the whole list each time would add about 0.6 KB more.
   **Considered and left** on 1 January 2027, for one person's devices on one Google account: one number for all devices instead of one for each file, which would matter from about ten devices, and a small service that tells devices when to look, which would need an account and something to keep running. Sharing between people is a separate design. The check itself doesn't mind whose files it lists.
7. What another device's changes cost is in section 3. Attached files are extra, and each is sent only once.

## 5. A device that already has data

1. **Drive is empty:** it sends what it has.
2. **This device is empty, holds only what the app starts with, or holds the same:** it takes in Drive's copy without asking.
3. **Both have different data:** the app shows how many records each has, and asks:
   - **Use Drive's copy.** Makes a backup of this device first, then replaces what is here.
   - **Put both together.** Records with the same ID are joined, and different amounts are asked about.
4. **The catch with putting both together:** a record typed in by hand on both devices shows twice, because nothing says that it is one. One deleted on the other device before can come back, and so can a label taken out there. This device's older names and dates can also win, with a note, because it doesn't know when each was changed. The screen says so before the user chooses.
5. **To take in Drive's copy, a device starts from that copy alone.** If it began with its own data, even the same data, that would count as new changes.

### Using Drive is the user's choice

An app with `sync` on only offers it. Nothing is sent until the user connects Drive and turns syncing on, and every device keeps all of its data on the device, whatever they choose.

| The user | What happens |
| --- | --- |
| Never connects Drive | The whole app works, with backup files. No syncing details are kept, and there is no sync sign or reminder about Drive |
| Turns syncing off on a device, and keeps Drive backups | It syncs once more if it can, then stops sending and fetching. Backups go on. It keeps its syncing details and goes on noting its own changes, on the device only |
| Disconnects Drive | The same, and Drive backups stop too, so the backup light goes by backup files again. The app says that its files stay in Drive, and offers to bin this device's sync file. It asks first, and warns if this device has changes that were never sent |
| Comes back, same Google account | Both sides' changes since are joined as if it had been offline. Different amounts are asked about |
| Comes back after a year | The same. **A deletion is never forgotten,** so an item deleted elsewhere stays deleted, unless this device changed it meanwhile. Then it comes back, with a note. The app updates itself first |
| Signs in with a different Google account | It stops before reading or sending anything, and says so. The choices are to sign in with the first account, or to use the new one. With the new one this device starts afresh, as a device that already has data (above), under a new name. Other devices still on the first account no longer share with it |
| Later goes back to the first account | Again as a device that already has data. Details are kept for one account at a time |

A device that joins as one that already has data has no memory of what was deleted, so that is the one way deleted items can come back. It happens after installing again, a change of account, or syncing details that can't be read, and never just from being away. The app always asks first.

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
| Portfolio | `ask` and `together` for a whole trade. Sales that don't fit are worked out after joining. So is a trade that was both typed in and imported (below) |
| Page Turner | It has no syncing to move from. Its songs are attached files (section 8) |
| Pickle | Nothing, unless Muz wants its lists on more than one device |

### One thing entered twice: typed on one device, imported on another

Joining can't see that these are one trade, because they have different IDs. **The app works it out from the joined items each time it opens or they change, and saves no result.** The same items give the same answer on every device, so nothing is sent back and forth.

1. **Both items stay saved.** The imported one counts, and the typed one is shown as matched to it. Deleting the typed one instead could lose a trade: two devices, each with half the picture, could match two real trades to one import.
2. **The matching uses the items alone,** never the time, the device or a price from the internet. Each import matches one typed trade at most, and equal candidates go by ID. So two real trades that look the same stay two.
3. **If it isn't sure, it asks.** The answer ("the same" or "keep both") is saved on the imported item as an ordinary field, so every device gets it. An answer comes before anything worked out.
4. **An import never writes over a typed trade.** Portfolio does that now. Here it adds its own item, with the ID made from its reference (section 2). Otherwise the same file loaded on a second device would come in twice.
5. The app tests it with three devices, typing and importing in every order: the same holdings on all, and no trade lost or counted twice.

This needs nothing new from the joining rules. It is a design, not built or tried.

### A check across items, such as selling more than is held

Two devices can each save a sale that fits, and the two together don't. **So such a check can refuse what is being typed, but never a join, an update or a restore.** After a join the app shows the problem and lets the user fix it. The check belongs with saving, not syncing.

Each app stays in its own Google project while it moves. With the permission the apps use, another project most likely can't see the old files.

## 7. An old and a new version at once

1. Every file says the core's syncing format, the format of each kind of data, and the joining rules it was made by.
2. **The newer device** brings the older one's file up to date and joins it.
   Waiting until both have the same format was considered. It wouldn't help: a device still has to change its own unsent changes when it updates, and that is the hard part either way.
3. **The older device** stops taking changes in, and asks to be updated. It still sends its own, so nothing made on it is lost.
4. **Same data format, different joining rules:** both stop and ask for an update, because an amount could otherwise be dropped without a question. A released field keeps its rule for good (section 2), so this shouldn't happen.
5. After an update, a device reads every file again.
6. An update that fails leaves the data view-only, and it doesn't sync until that is fixed.

## 8. Attached files

They are stored as in the design for big backups. A record holds only a checksum of the contents, the name, type and size. So a record syncs like any other, and a file never changes.

1. Each device's sync file lists the files it sent itself, with where they are in Drive and the key.
2. **A record can arrive before its file.** It then says that the file is still on its way, and tapping it fetches that one first.
3. **A device that has been away** keeps its own copy of every file its records use, and sends again any that Drive no longer has.
4. **Clearing out** ([the rules](big-backups.md)): a device bins only files it sent, and only once no backup of any device names them. Backups count the files that their records mention, so a device that hasn't fetched a file, or is offline, still keeps it, once it has backed up the item. While syncing, a device clears nothing until it has taken in everything the others sent.

## 9. What is built, and what isn't

1. **Built, and on in Muz Core only:** reading and sending the files (`src/core/drive/syncing.ts`), and the screens (`SyncScreen.tsx`, `SyncParts.tsx`). Tested with pretend devices and a pretend Google only.
2. Real devices, with made-up items. Until Muz has tried it, a new app starts with `sync` off.
3. Attached files. An item that arrives without its file offers to get it from Google Drive, which works once the other device has made its next backup. Until then the other devices' backups aren't complete either, and they say which device to open. After that they name the same file in Drive and don't send another. Sending where a file is along with the item isn't built.
4. Moving an app, and the gaps in section 6, before the app that needs them.

**On the screens**
- The question about two values uses `fields` in `records.ts` for what each field is called and how its value is written. A field left out there isn't shown.
- An answer to a question that has changed since it was shown is refused, and the new one shows.
- Restore syncs first, so that it knows of every change so far. Offline it goes ahead, and is joined with the others' changes later. It says that the other devices change too.
- Disconnecting Google Drive offers to bin this device's two sync files, after one last sync. Another device that hasn't been opened since never gets the changes in them, and the app says so first. That also turns syncing off here, so it has to be turned on again after connecting.
- What is typed into a record and not saved yet remembers how the record was. If that changes meanwhile, Save asks which to keep. If it was deleted, Save brings it back whole. An app's own editor does this with `from` in the draft, `changedMeanwhile` and `AskWhich`.
- A passphrase that was lost needn't stop syncing: the files under it can be left out, and go to the bin in Drive.

**Known limits**
1. If a second device is turned on within seconds of the first, Google's list may not show the first one's files yet. It then thinks that Drive is empty and doesn't ask. Both sets are put together a little later, as under **Put both together**.
2. If a device's data was copied to another, and the first one sends a change in the very moment that the second bins the files under that name, the change waits until the first one is opened again. It then sends its files again.
3. A web app on an iPhone or iPad can't sync while it is closed.
4. A deleted record's contents stay in the file, so that an edit elsewhere can bring it back whole. They could be cleared once every device has seen the deletion.
5. A device whose clock is far ahead wins every unseen clash on a `later` field. The note says what was replaced. The app warns about such a clock (below).
6. If a format step fails for a deleted item, only the deletion is kept. Should an edit elsewhere bring it back, an amount changed just before the deletion may not be asked about.
7. When a device's data goes back in time, a change it hadn't sent when that copy was made, but sent later, counts twice. An item since deleted can come back, or a settled amount be asked again. Both are shown, and nothing is lost.
8. A note from before a format change shows the value as it was then, such as dollars where the item now has cents. If two devices joined the same change on either side of the update, both values are listed.
9. If a step makes one name of two, such as `Home` and `home`, and two devices each took out a different one, the name stays or goes depending on which came first, the update or the sync. Every device still ends the same.

### A wrong clock

Asked for by Muz on 2 January 2027. `domain/clock.ts` and `services/clock.ts`.

1. **The app compares the device's clock with the server it comes from,** by the `Date` of a small answer that nothing may store: when it opens, when it comes back, and every 30 minutes.
2. **It warns from 2 minutes.** Two devices rarely change the same thing closer together than that, and a clock set by hand is often a minute out.
3. **It never warns on a guess.** No answer says nothing. The time a slow answer took counts in the clock's favour. A wrong clock is asked about twice, 3 seconds apart, and the server's time must have moved on as well, or it was a stored answer. Moments are compared, so the time zone doesn't matter. A zone that is wrong with the time put right by hand does, because the moment is then wrong.
4. **Where it shows:** in Setup and on the Syncing screen with how to fix it, and under the bar on other screens once syncing is on. There it can be put off for a day.
5. **Why it doesn't correct the times itself.** Clashes come from changes made offline, when the difference can't be measured. One measured earlier would be wrong as soon as somebody put the clock right, and would then spoil a good clock without a word.
6. Changes made before the clock was put right keep their times.

### If something ever replaces Drive

The joining rules know nothing of Drive or files: they take in another device's copy, and lint stops them using anything else. So a cloud database could take Drive's place by replacing only the part that sends and fetches. Nothing is built for that now.

## 10. The tests

1. `syncRandom.test.ts` makes random changes on three devices with wrong clocks, reading files late and out of order. A slow stand-in remembers every change, and exactly who had seen it. After every step, what each device shows, asks and notes must match it. The same changes must also end the same whether the devices change their data format before joining or after.
2. `sync.test.ts` has each rule by itself: sets, lists, moving, format changes, stale answers, and a device whose data went back in time.
3. `syncSteps.test.ts` has what a format step may and may not do.
4. `syncChanges.test.ts` has the small files: 300 random runs in which files are missed, late or replaced must end exactly as if whole copies had been read. A run that skips the check has to fail, so the test is known to notice. Another 400 runs make devices believe they have read what they haven't, and they must end the same.
5. A new kind of joining rule goes into all of these.
