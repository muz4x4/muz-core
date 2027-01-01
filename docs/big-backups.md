# Big backups: the design

Written before building (1 January 2027), and brought up to date with 0.5.0 as built. Muz asked for it because new apps start from this core and may hold a lot: "Also backups that big should run in the background or done in steps." Then: compression for backups in Google Drive and in files, progress that names the item it is on, and a choice for the developer to leave attached files unlocked, "because I may want to just access PDF directly from google".

## 1. The parts

1. **An attached file is kept apart from the records.** A record holds only `{ file, name, type, size }`. `file` is the SHA-256 of its contents, so a file never changes: another version is another file. The same file attached twice is kept once.
2. **On the device** files are in a database of their own, `<repoName>-files`, in pieces of 4 MB. Nothing ever holds a whole big file in memory. Pieces are plain bytes, not `Blob`s, because Safari's engine can't store those everywhere.
3. **In Drive** each file is sent once. A backup is the records, plus a list of where each file is in Drive and the key that opens it. So the next backup sends only what is new.
4. **Each device keeps its own files in Drive.** Sharing one copy between devices would save room, but then one device could clear out what another's backup still needs. Two devices with the same library take twice the room.

## 2. Locked or open

`files` in `config.ts`, for each app: `'locked'`, `'open'`, or left out for an app with no attached files.

| | `locked` | `open` |
| --- | --- | --- |
| In Drive | Opens only in the app | An ordinary PDF or photo, with its own name, that opens in Google Drive |
| Compressed | If that saves a tenth or more | Never |
| Needs | `encrypt` on | Nothing |

1. The records follow `encrypt`, whatever `files` says. In a backup file on the device, so do the attached files.
2. **Every locked file has a random key of its own,** kept in the locked backup. So a new passphrase doesn't mean sending every file again, and an old passphrase never opens a newer file.
3. **Changing the setting later:** the files go up again in the new form. The old ones stay, so older backups still restore. **The catch: after `open` becomes `locked`, the open copies stay in Drive until the user deletes them there** (section 4).
4. **Someone can edit, rename or bin an open file in Drive.** The app goes by Google's ID, so a new name does no harm. Google gives a checksum of what is there now. If it isn't what was sent, the app sends a good copy again and leaves the edited one alone, because that is somebody's work. Restore checks every file against its SHA-256, and never brings back an altered one as if it were the original.

## 3. Sending

1. **The records go first.** On a phone that is open for a few minutes a day, a large library could take days. If the records waited for it, a change to them would be in no Drive backup all that time. So a backup goes up at once and says how many files are still to come. The light stays yellow. When the last file is there, a full backup takes its place. Only when little is waiting do the files go first, to save making two.
2. **In steps.** A file over 4 MB goes up by Google's resumable upload, in pieces of 4 MB. The place is kept on the device. After an app switch, a closed app or a lost connection, Google is asked how much arrived, and it carries on from there. Google keeps an unfinished one for a week. After that the file starts again, and the ones already there don't.
3. **While it sends** the app can be used. An edit, an update or a tap on Restore cuts in at once, and sending carries on afterwards. The backup that finishes it is made from the data as it is then, so an edit part way through is never missed or mixed in.
4. **Several at a time.** Files up to 2 MB go five at a time, because most of the time each takes is spent waiting for Google.
5. **Not in the background.** Safari has no way to go on sending once the app is left, so it pauses, and carries on when the app is open again.
6. **Counted only when whole.** What arrived must have the checksum of what was sent, as before.
7. **Progress** names the file: "Sending receipt.pdf, 12 of 40".
8. **One bad file holds up nothing else.** If a file can't be read or Google refuses it, the others still go, a backup names those, and the app says which one is stuck. It is tried again every 5 minutes. Backups that still wait for a file have the same rights to a place as full ones, so it can't cost the history.
9. **While a long run goes on, a backup is made each hour** that says where the new files are and what opens them. Without that, a device lost part way would leave locked files that nothing can open.
10. **A forgotten upload.** For an address Google no longer knows, the browser reports no connection at all. So the app checks that Google can be reached, asks once more, and then starts that file again.
11. **A file missing from the device** (a browser can lose one database and keep another) is looked for in this device's own backups. If Drive has it, new backups go on naming it, and its item says **Not on this device yet**, and a tap on the file gets it. If not, the light stays yellow and the app names it.

## 4. Clearing out

**Once nothing needs an attached file, the app moves it to Google Drive's bin** (Muz, 1 January 2027), where Google keeps it for 30 days. Before 0.9.0 it never did, because most of the serious faults found in the three reviews of this design came from clearing too early. So whatever isn't certain counts as needed (`clearing.ts`):

1. **Only what this device sent,** that is known here, and that still has the checksum it was sent with. One that somebody has edited is their work. Files of a device that is gone stay.
2. **Nothing on the device has used it for a week:** not an item, a draft, the rollback copy, what syncing keeps, or data that can't be read.
3. **Then no backup or rollback copy in Drive, from any device, has named it for another week.** Both the files a backup lists and those its records mention count, so a device that never got the file is counted too.
4. **A backup that can't be read,** such as one under an old passphrase, may need anything, so nothing goes while it is there. Its date proves nothing, because a file that had to be sent again is newer than the first backup that needs it.
5. **It looks once a day,** only while everything here is backed up, there is a pass, and syncing is either off for good or has taken in everything the others sent.
6. **Just before it bins,** it asks Google again. If any backup has come in meanwhile, it waits for another day.
7. **Not counted:** a device that got an item by syncing, was closed before its next backup, and then stayed away for over six weeks. If it brings back an item that was deleted elsewhere meanwhile, the file may be gone.
8. **The device keeps the key of what it has binned.** If an item uses the file again, such as after a deletion that another device's change undid, the app takes it back out of the bin. If it is gone from there too, it is sent again from the device, if it is still there.

**One Google account only.** An app can't see the backups in another person's Drive. So before attached files are ever shared with somebody else, this must be changed to leave shared ones alone. The search in `googleDrive.ts` goes only by the app's own marks, so it may also find a file that another person shared and this one picked: it then needs `'me' in owners`, and a look at the owner before binning. Not tried with two accounts.

**So it can take a year, or longer.** The last backup of each month is kept for a year, and one that has the file keeps it in Drive. The newest backup of a device that is gone stays for good, and so does what it needs. A big file deleted by mistake can be had back for as long.

To save data, the device notes which backup still needs a file, and reads no backups again until that one is gone.

The app also bins an upload that arrived damaged, but not an open file, because somebody may have edited that since.

A locked file can be opened only with the key in a backup that names it. So while a backup still waits for files, the one that names the most files is kept as well as the usual ones. While one of today's files is lost, no backup that names any files goes, because an older one may be the only one with its key.

On the device, a file that nothing uses goes after 7 days, looked at only when the app opens. The rollback copy, a draft and data that couldn't be read all count as using it.

## 5. Restoring

1. The list and the details come first, as now: how many files, how big, how many must be downloaded, and by name any that Drive no longer has.
2. The files are fetched piece by piece, each checked, and put beside what is there. **Nothing is replaced until every file that can be had is on the device.** If it is cut off, the next try fetches only the rest.
3. Then the records are replaced in one step, as now.

## 6. Compression

1. The records are compressed, then locked: locked data doesn't shrink. This is for Drive and files alike.
2. Backups from older versions still open. An older version refuses a compressed one, and says to update.
3. Any backup with attached files is marked version 2, even a small one, so an older app refuses it instead of leaving the files out without a word. The size of the pieces is written in it too.
4. A browser that can't compress (Safari before 16.4) writes them as before.

## 7. A backup to a file

It holds everything, attached files too: the records on the first line, then the files' pieces. The share sheet needs the whole file at once, so it stops at 100 MB of attached files, and says that Google Drive holds more. That limit is a cautious guess. An iPhone's real limit has to be tried. So an app with many big files should have `drive` on. If a file isn't on the device, the app says that it isn't in the backup, and the light doesn't change.

## 8. Not in this version

1. Copying files between two devices' folders inside Google, so a new phone needn't send again what it has just downloaded.
2. Clearing out the files of a device that is gone for good.
3. **Records alone that come to more than 4 MB once compressed** go in parts too, but start again if the app closes part way. An app with that much text would be better off with files.

## 9. How fast

Measured on 1 January 2027 with 32 made-up files that come to 80 MB, which can't be compressed. The pretend Google was on the same machine, so this is the app's own work and not a connection. Real speed depends mostly on the upload speed: 80 MB at 20 megabits a second takes at least 32 seconds.

| | Safari's engine | Chromium |
| --- | --- | --- |
| First backup | 12 s | 16 s |
| A later one, with one item changed | 0.4 s | 0.9 s |
| Restore on a new device | 4.6 s | 3.6 s |
| Longest the screen was held up during the first backup | 0.08 s | 0.14 s |
