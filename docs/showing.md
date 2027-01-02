# Letting others look

One person changes things, on any of their own devices. Anyone they let in can look, in the same app, with a Google account of their own. Nobody else can change anything. Built in 0.10.0. Muz asked for it on 1 January 2027, in place of several people changing one list. It hasn't been tried with two real Google accounts yet.

`showing: true` in `config.ts` turns it on. It needs `drive`, and works with syncing on or off. New apps start without it.

## 1. Words
1. **Showing** is the owner's side: `src/core/drive/showing.ts`, and the screen People who can look.
2. **Looking** is the other side: `src/core/drive/looking.ts`, and the screen Look at someone's data.
3. **The shown copy** is the one file that the owner's devices write and the others read.

## 2. The shown copy
1. It is one file, of role `view`, in the app's folder in the owner's Drive. It holds every record, but no attached files and no settings.
2. It is always locked, with a random key of its own. The owner's passphrase never leaves their devices.
3. The key is in the link that the owner sends, after the `#`, so it never goes to a web server. The link alone opens nothing: Google gives the file only to accounts the owner let in.
4. The owner's other devices need the key too, so it is also in the file's note, locked with the owner's passphrase.
5. Google is asked to add each person as a reader, and to send no email. One file can be shared with up to 600 addresses, which is [Google's limit](https://support.google.com/docs/answer/2494822). The app adds none.
6. It is made from the data here and never read back by the owner's devices. So nothing that happens to it can lose the owner's data.

## 3. Writing it
1. It goes 3 seconds after the last change. With syncing on, syncing goes first. A copy over 200 KB goes at most once a minute, because all of it goes each time.
2. A print of the data, made with the key, is in the file's details. If the print is the same, nothing is sent.
3. Any of the owner's devices that sync may write it. One that doesn't sync writes it only if it wrote last, because its data may differ. The screen says so when changes made there don't reach anyone.
4. Two devices may write at the same moment, and an older copy may win. Each looks again when the app comes back, and the newest data is put there.

## 4. Looking
1. The app opens the link, signs in, and asks Google for the file. Under the `drive.file` permission an app sees a file only once its user has picked it, so the first time, each person picks it in Google's own list. There are two ways:
   - **Google's file list** on a page of its own, `pick-file.html`. It needs `googlePickerKey` in `config.ts`. Google's script runs there and nowhere else in the app.
   - **Google's sign-in pages** with `trigger_onepick`. It is the way used without a key, and the second way with one.
2. It then asks only for what the file adds up to, and fetches the file only when that has changed. It asks as often as syncing does, every 30 seconds unless changed, and when the app opens or comes back. So a change shows within about 40 seconds while both are open and online.
3. What was fetched is kept on the device, apart from the user's own data, so it opens offline. A bar on every screen says whose it is, when it last changed and when it was last checked.
4. If Google says twice, at least 15 seconds apart, that the file isn't there, the person was removed, and it goes from the device. It can't undo what they saw or saved.
5. If the owner has a newer version of the app, it says to update and shows nothing until then. An older one is brought up to date as it is read.
6. One list at a time. Opening another link replaces it.

## 5. In the app's screens
1. While somebody looks, `useWorkspace().mode` is `looking`, and the data is `isViewOnly`. Every edit is refused.
2. Each screen leaves out what changes something, with `useMayEdit()`. `ItemsScreen.tsx` and `ItemEditor.tsx` show how.
3. Backup, Restore, Syncing and People who can look work only with the user's own data.

## 6. Still to do
1. A trial with two real Google accounts, on a real iPhone and iPad. The picking can't be tested without them.
2. Attached files. They are shown by name only. Sharing them must change the clean-up in `clearing.ts` first ([big-backups.md](big-backups.md), section 4).
3. Choosing what each person sees. Everyone sees everything.

## 7. The sharing test
Stage two would let a few people change the list too. It rests on something Google's pages don't say: whether a second account can change a file it picked but doesn't own. **Settings › Sharing test** finds out, with two files of made-up words.
1. The first account makes both files, of role `test`. It lets the second account change one, and only read the other.
2. The second opens the link, picks both files once, and runs the test. Google should take the first change and refuse the second.
3. The first account can then let it change the other file too, which should work without picking again.
4. It touches no other file: `shareTest` and `changeTest` in `googleDrive.ts` refuse anything else.
5. It is there only for this question. Once it has been run on two real accounts, take it out: `sharingTest.ts`, those two functions, `SharingTest` in `driveTypes.ts` and `SharingTestScreen.tsx`.
