# Letting others look

One person changes things, on any of their own devices. Anyone they let in can look, in the same app, with a Google account of their own. Nobody else can change anything. Built in 0.10.0. Several people's lists on one device, blocking and letting back in came in 0.11.0. Muz asked for it on 1 January 2027, in place of several people changing one list, and chose it again on 2 January. Two real Google accounts have used it since 2 January 2027 (section 8).

`showing` in `config.ts` turns it on. It needs `drive`, and works with syncing on or off. New apps start without it.
1. **`'locked'`**: the shown copy is locked, and the link that the owner sends opens it. Private data, such as money, needs this.
2. **`'open'`**: no link is needed, and only Google's sharing protects the shown copy. Muz Core uses it (Muz, 2 January 2027). Google could read that copy, and so could anyone who gets into the account of somebody who looks, or any app that person lets into all of their Drive. The owner's own data, sync files and backups stay locked either way.

**Private links** came in 0.17.0, and Muz Core now invites with them alone (Muz, 2 January 2027). `googleLinkKey` in `config.ts` turns them on, with `showing`. They are in section 9. Sections 1 to 8 are about inviting Google accounts, which an app with private data keeps.

## 1. Words
1. **Showing** is the owner's side: `src/core/drive/showing.ts`, and the screen People who can look.
2. **Looking** is the other side: `src/core/drive/looking.ts`, and the screen Look at someone's data.
3. **The shown copy** is the one file that the owner's devices write and the others read.

## 2. The shown copy
1. It is one file, of role `view`, in the app's folder in the owner's Drive. It holds every record, but no attached files and no settings.
2. **Its name has the owner's name in it,** such as "Kim's data (Muz Core)", because somebody let in by several people picks it from a list. A file with an older name is renamed the next time the owner's app is open. Its ID stays, so nobody has to pick it again.
3. It is locked with a random key of its own. The owner's passphrase never leaves their devices. With `'open'`, that key is the file's first line, so it protects nothing. It is there so that links work too, and so that an app can change between the two: the copy is sent again after the change.
4. The key is also in the link that the owner sends, after the `#`, so it never goes to a web server. The link alone opens nothing: Google gives the file only to accounts the owner let in.
5. The owner's other devices need the key too, so it is also in the file's note, locked with the owner's passphrase.
6. Google is asked to add each person as a reader, and to send no email. One file can be shared with up to 600 addresses, which is [Google's limit](https://support.google.com/docs/answer/2494822). The app adds none.
7. Its type is `application/vnd.<repoName>.shown`, so that Google's list can be limited to it.
8. It is made from the data here and never read back by the owner's devices. So nothing that happens to it can lose the owner's data.

## 3. Writing it
1. It goes 3 seconds after the last change. With syncing on, syncing goes first. A copy over 200 KB goes at most once a minute, because all of it goes each time.
2. A print of the data, made with the key, is in the file's details. If the print is the same, nothing is sent.
3. Any of the owner's devices that sync may write it. One that doesn't sync writes it only if it wrote last, because its data may differ. The screen says so when changes made there don't reach anyone.
4. **After the app is added again** the device has a new name, so it counts as another device. If it syncs, and the old one did, it goes on by itself. If not, **Show what's on this device** (`takeOver`) writes its data to the same file, so nobody has to pick it again. It asks first, because the list here can be shorter.
   - With a new passphrase, `'open'` still gives the key, which is in the file. With `'locked'` the file gets a new key, so everybody needs the new link, and who was blocked is forgotten.
   - A device that doesn't sync with this one then stops writing it.
5. Two devices may write at the same moment, and an older copy may win. Each looks again when the app comes back, and the newest data is put there.

## 4. Who can look
1. **Google decides, so the screen asks Google each time.** Invite adds somebody there. Block and Remove both take them off there, so Google refuses them whatever app they use.
2. **Block keeps them on the owner's list,** and **Let back in** is one tap. Remove takes them off the list.
3. Who is blocked, and since when anybody could look or was blocked, is in a file of its own, of role `people`. It is locked with the shown copy's key and shared with nobody, and all the owner's devices use it. If it is lost, only those two things are forgotten.
4. **Once nobody can look, the copy is emptied but stays** (`isPaused`). A new file would mean a new link, and everybody picking it again. The data goes back in before anybody is let in.
5. **What was asked for is kept on the device until Google has done it** (`personWishes`, Muz, 2 January 2027). An iPhone stops an app that is left, and a block that never arrived would leave somebody looking.
   - It is saved before Google hears of it, and goes only once Google has answered. Blocks and removals also ask Google afterwards who can look.
   - It carries on when the app comes back, opens again or finds a connection, blocks and removals first. Each job can be done again from its first step, wherever it was cut off.
   - For each person only the last wish counts. One that is older than what the list says now, from any of the owner's devices, is dropped. So somebody removed stays in the list for two days, unseen.
   - An invitation lapses after a day. A block never does. An address that Google refuses isn't tried again by itself.
   - Until then People who can look says **Not finished yet**. For a block or removal, every other screen says that the person may still be able to look.
6. **Telling them** (`Invitation` in `PeopleScreen.tsx`). The screen shows the whole message, with Copy first. On a real iPad, Messages opened from the share sheet without the text (2 January 2027). Why isn't known, so sharing copies it too.
7. **What the owner can't see:** whether somebody has opened the link, or when they last looked. Whoever looks writes nothing to the owner's Drive.

## 5. Looking
**First, the icon.** On a phone or tablet where the app isn't open from its own icon, the steps for that come first, because an iPhone's or iPad's browser shares nothing with the icon (`besideTheApp`). Restore does the same before setup, and all of them warn that the icon would open empty (`IconFirst.tsx`). The user can carry on in the browser. Inside another app's own browser, such as Messenger's, they can't, because Google lets nobody sign in there.

**Then the account.** Before anything is chosen, the screen names the Google account that is signed in and asks whether it is the one that was invited (Muz, 2 January 2027). Google can't say who the owner invited until the file opens. So the steps the owner sends name that email.

**With `'open'`, without a link:** the app asks Google for the files of the shown copy's type that others own and that it may open. One picked on another device should be there already. If there is none, the user picks one in Google's list, limited to that type with `setMimeTypes` or `mimetypes`. Google's pages don't say whether a made-up type works there, so a second button shows every file, and the owner can still send a link. On Google's sign-in pages the list opens on the user's own files, and nothing can be asked of it to change that: Muz had to approve, open **Shared with me**, tap the file and tap **Insert** (a real iPad, 2 January 2027). So the app shows those steps first. With `googlePickerKey`, the app's own page asks for shared files only (`setOwnedByMe(false)`), which should need no tab. That isn't tried with a real key yet. A locked copy found this way asks for the link.

**With a link:**
1. The app signs in, and asks Google for the file. Under the `drive.file` permission an app sees a file only once its user has picked it, so the first time, each person picks it in Google's own list. There are two ways, and both can be told to show only the file that the link is for:
   - **Google's file list** on a page of its own, `pick-file.html`, with [`setFileIds`](https://developers.google.com/workspace/drive/picker/reference/picker.docsview.setfileids). It needs `googlePickerKey` in `config.ts`. Google's script runs there and nowhere else in the app. A second tab has everything shown to the user, in case the first stays empty. If another file is picked, the page says so and offers the list again.
   - **Google's sign-in pages** with `trigger_onepick` and [`file_ids`](https://developers.google.com/workspace/drive/picker/guides/desktop-mobile-picker). It is the way used without a key, and the second way with one. If the file still can't be opened afterwards, the app says that another file was chosen, or another account is signed in.
2. It then asks only for what the file adds up to, and fetches the file only when that has changed. It asks about the one that is open as often as syncing does, every 30 seconds unless changed, and when the app opens or comes back. So a change shows within about 40 seconds while both are open and online.
3. **The others are asked about once each** when the app opens or comes back, at most once a minute, and never with a trip to Google's sign-in page.
4. If Google says twice, at least 15 seconds apart, that the file isn't there, the person's data goes from the device. A message says "You can no longer look at…" until the user taps OK, also if it ended while the app was closed. It gives no reason, because Google says the same whether they were blocked or removed or the file was deleted. No connection, a lapsed sign-in or a busy Google is a different answer, and never counts.
5. **They stay on the list,** so if they are let in again the app finds it at its next look. On a real iPhone it didn't come back after reopening the app and waiting about 30 seconds, and did straight after the file was picked again (2 January 2027). So Google seems to forget, though one try doesn't prove it. The message for somebody let back in therefore says to pick it again, and a tap on the name in the switcher goes there.
6. If the owner has a newer version of the app, it says to update and shows nothing until then. An older one is brought up to date as it is read.

## 6. Several people's data on one device
1. Each person's data is in a place of its own, `lookedData:<id>`, apart from the others' and from the user's own. `lookedLists` says who they are. Only the one that is open is in memory.
2. **The switcher** is under the top bar on every screen once somebody has let the user look, and not before. It has the name of whoever's data is open. A tap opens the list, My data first. Another person's also has its own colour, the words "View only" and a **My data** button (Muz, 2 January 2027).
3. What is on the device opens at once, offline too, and is then checked. In place of the user's own backup and sync signs, one with an eye says **Up to date**, **Checking…**, **Not connected** or **Can't check**, and checks when tapped (Muz, 2 January 2027). It says up to date only if a check got through in the last minute and a half, or within two of the user's own checking times.
4. **The app opens on whatever was open last** (`lookingAt`). Leaving the demo goes back there too, also if the app was closed or updated meanwhile, and to the user's own data if that person has stopped showing it (Muz, 2 January 2027).
5. The one list that 0.10 could keep, `lookedAt`, is moved to the new places when 0.11 first opens. It is taken out only once it is safe there.

## 7. In the app's screens
1. While somebody looks, `useWorkspace().mode` is `looking`, `whose` says which person's, and the data is `isViewOnly`. Every edit is refused.
2. Each screen leaves out what changes something, with `useMayEdit()`. `ItemsScreen.tsx` and `ItemEditor.tsx` show how.
3. Backup, Restore, Syncing and People who can look work only with the user's own data.

## 8. Still to do
1. The rest of the trial with two real Google accounts. On 2 January 2027 a real iPad chose another person's file in Google's list and showed their data. Limiting Google's list to the app's own type, and finding the file on a second device, are still to be seen. Blocking, swapping both ways and letting back in worked, the last once the file was picked again.
2. Attached files. They are shown by name only. Sharing them must change the clean-up in `clearing.ts` first ([big-backups.md](big-backups.md), section 4).
3. Choosing what each person sees. Everyone sees everything.

## 9. Private links
The owner types a name, and gets a link for that person. Whoever opens it sees the owner's data, with no account and no sign-in.

1. **Who can look.** Anyone who has a link, until it is blocked. So `configProblem` refuses links where `encrypt` is on. Google also gives whoever has a link the owner's Google name and email, if they know how to ask.
2. **The owner's side** is `src/core/drive/links.ts` and `LinkedPeople.tsx`. Each person has a file of their own, of role `link`, shared with anyone who has the link. One file for everybody could block nobody without a new link for all the others.
3. **Everything about a person is in their file's details:** the name, the key, whether they are blocked and since when. So the owner's other devices need nothing else. Google doesn't give those details to somebody with only a link ([its page](https://developers.google.com/workspace/drive/api/guides/properties)).
4. **The key in the link** opens the file. Google has it too, in the details, so it isn't protection from Google. It means that a file's ID alone opens nothing.
5. **Block** empties the file, and leaves the sharing. Their app sees the empty file at its next check, takes the data off and says so. **Let back in** fills it again, and the same link works.
6. **Remove** empties the file, ends the sharing and moves the file to the bin, in that order. Google still gives a file in the bin to whoever has its link (tried for real, 2 January 2027). Somebody who may only look can't get at older contents ([Google's page](https://developers.google.com/workspace/drive/api/guides/manage-revisions)).
7. **What was asked for is kept on the device** (`linkWishes`), as in section 4. A plain change never says anything about a block. If the answer to one says that the copy is blocked, it is emptied again at once, and a device that has just blocked somebody looks once more 90 seconds later.
8. **The other side** is `looking.ts` and `LookByLink.tsx`. It asks Google with `googleLinkKey`, and never with a sign-in. Google takes the key only from the app's own address, so those requests, and no others, say which site they come from. Google leaves out the SHA-256 there, so the MD5 says whether anything has changed.
9. **Coming back.** A blocked link is asked about once a minute while the app is open, so the data comes back by itself.
10. **An iPhone or iPad opens links in its browser,** and shares nothing with the icon. So the link has to be pasted in the icon once.
11. **Cost.** Every copy is sent again after a change, so ten people take ten uploads. Google Drive charges nothing for that. Over 200 KB in all, they go at most once a minute.
12. **Still to see on real devices:** opening a link on an iPhone, sharing it through Messages, blocking, letting back in, and whether Google ever refuses many people who share one address.
