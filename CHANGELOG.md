# Changes

The number is the version of the app and of the core. An app takes a new core version as a major release of its own.

## 0.17.0
- **Let someone look with a private link,** in Muz Core. Type their name and send them the link. They tap the link and see your data, with no Google sign-in and no file to find.
- **Each person has a link and a copy of their own.** Block empties one person's copy and nobody else's. **Let back in** makes the same link work again, with nothing to send. Their data comes back by itself, and their app tells them.
- **Good to know:** anyone who gets a link can look until you block that link. They could also find out your Google name and email.
- **Anyone you invited before with a Google account can go on looking.** They are at the end of People who can look. To move them, give them a link, then remove them there.
- **An iPhone or iPad opens links in Safari, never in the icon.** The app offers to put the data on the Home Screen, and the icon asks for the link once.
- **On an iPhone or iPad, setup starts only from the icon,** and the app says **Opened from your icon**. In the browser, the setup screen shows how to add the icon. Safari can clear what you start there after a week without a visit, and that limit doesn't apply to an icon. The demo and links still work in the browser, and so does data that is there already.
- It hasn't been tried on a real iPhone or iPad yet.
- For apps: links need `googleLinkKey`, and are refused where `encrypt` is on. Every other app keeps inviting by Google account.

## 0.16.0
- **Setup needs only Google, and no passphrase,** in Muz Core. Tap **Set up my own data**, then **Continue with Google**. If you have used the app before, your data comes back by itself.
- **Each setup screen shows how far you are,** as pictures: Icon, Google, Done. Before Google opens, it says what you'll do, what happens after, and what is good to know.
- **Nothing in Muz Core is locked from now on,** so Google could read it. Attached files are ordinary files in your Google Drive, under their own names. It is a test app, so never keep anything private in it.
- **Devices that are set up already carry on.** Backups from before still need the passphrase you had then. Until your other devices have this version, a new one may ask for it too, and says what to do.
- For apps: `encrypt` stays on for anything private, and a new app starts with it on. Setup with Google only comes with `drive` on and `encrypt` off. An app that turns `encrypt` off can still open what it locked before.

## 0.15.3
- **A page to try on an iPhone:** does a new icon remember the invitation that the page was for? It is at `icon-test.html`, isn't part of the app, and goes once that is known.

## 0.15.2
- **Inviting, blocking, letting back in and removing carry on by themselves** if you leave the app or lose the connection part way. They go on when you come back or open the app again.
- **People who can look says Not finished yet** until Google has done it. If someone you blocked may still be able to look, every screen says so.
- **Letting somebody back in gives you a short message for them.** On a real iPhone their data came back only once they chose your file again, so it says how. On their side, one tap on your name goes there.

## 0.15.1
- **Inviting somebody is clearer.** The whole message shows on the screen, with the steps in Google's own list. Copy it, or choose an app to send it. It is copied either way, because Messages can open without it.
- **Before Google's list opens,** the app shows each step there: say yes, Shared with me, the file, Insert.
- **A sign with an eye** at the top says whether the other person's data is up to date. Tap it to check now.
- **Leaving the demo goes back to the person's data you were looking at.** It went to your own.

## 0.15.0
- **The app warns you if this device's clock is wrong,** by 2 minutes or more. When two devices change the same thing, the later change wins, so a wrong clock could pick the wrong one. Setup and the Syncing screen say how to fix it, and other screens do once syncing is on. Nobody with a right clock sees anything new.
- **Help, under Syncing, explains the clock** and where to set it on an iPhone, iPad or laptop.
- It hasn't been tried on a real iPhone or iPad yet.
- For apps: the core has `clock`, which is null unless `sync` is on.

## 0.14.0
- **Setup asks one question on each screen.** The first is what you'd like to do: try the demo, set up, or look at someone's data. Each choice says what it does, and **Why?** tells you more.
- **Restore is now part of Set up.** Choose **Yes, get my data back**, then Google Drive or a backup file.
- **A new passphrase has no box to paste it into.** On an iPad, tapping that box offered the old saved passphrase, which could never match. Now you save the four words and tick one box.
- **Use one I already have** is a choice of its own. Your device can fill it in, and then there is nothing to type again or to tick. Only one typed by hand is asked for twice.
- **Going back from the first question of setup** finds the first screen again, and not an empty list.
- **On a second device, there is one thing to do:** type the passphrase you chose on the first. It says which one it is, and that it isn't your Google password. The other ways on are folded away under **I can't find it, or it doesn't work**.
- **While syncing is being turned on, the top says Turning on…** It said Sync off, also if you had already gone on. Once it's on, Syncing no longer looks like a warning, and says what to tap on your other device.
- **Finish stays finished.** If you tapped Finish before syncing was fully on, setup could come back by itself.
- It hasn't been tried on a real iPhone or iPad yet, so it isn't known whether they offer to save the four new words.

## 0.13.1
- **The right Google account.** The steps you send somebody name the email you invited. On their side, Look at someone's data shows which account is signed in before they choose the file, with a button to use another.
- **The icon comes first on an iPhone or iPad,** on Restore as well as on Setup and Look at someone's data. Each says not to start in the browser and then add the icon, because the icon would open empty. You can still carry on in the browser.

## 0.13.0
- **Setup no longer asks for a made-up item or a backup file.** It asks whether you've used the app before. If not, you choose a passphrase and connect Google Drive, which then backs up and syncs by itself.
- **On another device, or after removing the app, tap Yes, get my data.** Sign in to Google, type the passphrase you already use, once, and your data is there with syncing on. If nothing synced before, you choose one of the backups in Google Drive.
- **Beside the passphrase box you see whose passphrase it is,** when that device last shared its data, and which Google account it's in. **Use another Google account** is right there.
- **Starting again with a lost passphrase takes one tap.** **I don't have that passphrase** leaves out every old install at once. Their sync files go to Google Drive's bin, and their backups stay.
- **Connect Google Drive is at the top of the Backup screen** until it's connected, and no longer under More options.
- **Your own passphrase is easier to put in.** Your device can fill it in the first box with Face ID, and then you don't have to type it again. The button for your own is above the boxes.
- **After adding the app again, you can show people what's on this device.** People who can look has a button for it. They don't have to choose the file again.
- It hasn't been tried with a real Google account or on a real iPhone yet.
- For apps: `SetupScreen` is now in the core, and `StartAnswer` and `ShownTo` have something new in them.

## 0.12.1
- **The version number is on the first screen too,** before anything is set up, and on Look at someone's data and Restore when they are opened from there. Tap it to check for a new version. Updates already arrived there by themselves, and now a test checks it.

## 0.12.0
- **Nothing to send when you let somebody look.** Type their Google account's email and tell them it's ready. They open the app, tap **Look at someone's data**, sign in, and choose the file with your name, once. On their other devices the app should find it by itself.
- **The copy they look at is now protected by Google's sharing only,** not by a lock of its own, and the screen says so. Your own data, syncing and backups stay locked with your passphrase.
- **A link still works,** and you can send one if they can't find the file.
- **The first screen mentions invitations.** On a phone or tablet, **Look at someone's data** first shows how to give the app its own icon, with a picture of the Share button. You can also carry on in the browser.
- It hasn't been tried with two real Google accounts yet. If Google's list can't be limited to this app's files, **It's not there, so show every file** is the way around it.
- For apps: `showing` in `config.ts` is now `'locked'` or `'open'`, in place of `true`. `locked` keeps the link, for private data.

## 0.11.0
- **Look at several people's data, and swap easily.** Once somebody has let you look, the name of whoever's data is open stands at the top of every screen. Tap it to choose: My data first, then each person. Theirs has its own colour and says **View only**, with a **My data** button to go back. The app reopens on the one you had open last. Each person's data is kept apart, and opens offline too.
- **People who can look is now for managing everyone.** Invite, send the link again, **Block**, **Let back in** with one tap, and **Remove**. It shows since when each person can look or is blocked, the same on all your devices. Block and Remove both make Google refuse them.
- **You're told when it ends.** If somebody stops showing you their data, a message says so until you tap OK, also if it happened while the app was closed.
- **Easier to find the file in Google's list.** It now has the owner's name, such as "Kim's data (Muz Core)". If you choose a different file, the app says so and lets you choose again.
- **Paste the invitation** puts a copied invitation in with one tap.
- The Sharing test is gone, because only you will change your data.
- A list that you already look at is kept.
- It hasn't been tried with two real Google accounts yet. Whether somebody who is let back in has to choose the file again is up to Google.
- For apps: `useWorkspace().whose` says whose data is open. The rules are in `docs/showing.md`.

## 0.10.1
- **A sharing test, for two Google accounts.** Open Settings, then **Sharing test**. It finds out whether Google lets a second account change a file that the first one owns, which has to work before other people can change your list. It uses two small files of its own with made-up words, and never touches your list.

## 0.10.0
- **Let others look, to try out.** Open Settings, then **People who can look**. Type the email of someone's Google account, and send them the link. They see your whole list in this app, and can't change it. You can let in as many people as you like, and remove anyone.
- **Look at someone's data.** Paste the link, sign in, and choose the file once in Google's list. Changes show within about 30 seconds while both apps are open and online. Offline, you see the last copy. A bar at the top always says whose list it is and when it last changed.
- **Your passphrase stays yours.** What others see is locked with a key of its own.
- It hasn't been tried with two real Google accounts yet, and attached files show by name only.
- For apps: `showing: true` in `config.ts` turns it on, and each screen leaves out its buttons for changing things with `useMayEdit`. The rules are in `docs/showing.md`.

## 0.9.0
- **Attached files no longer stay in Google Drive for ever.** Once no item, no device and no backup needs one, the app moves it to Google Drive's bin, where Google keeps it for 30 days. As one backup a month is kept for a year, that can take a year or more. If the file is needed again meanwhile, the app takes it back out.
- **Each sync check uses less data.** While nothing has changed, the app asks Google only for the number of each sync file, which goes up with every change. Everything else about the files is asked for when a number has changed, and every 5 minutes.

## 0.8.0
- **"Your iPad has a newer backup".** With Google Drive backups on and syncing off, the app now says when another device has backed up something you haven't seen. **Look at it** opens that backup and shows what would change. **Ignore** puts the message away until there's a newer one. It changes nothing by itself, and warns if you'd lose changes made here.
- **A question about two values closes sooner.** Once you answered on one device, the other kept asking until its next check, up to 30 seconds or whatever you had chosen. While a question is open it now checks every 5 seconds, for up to 2 minutes.
- **An attached file from another device isn't shown as a fault.** It now says "Not on this device yet", and a tap on it gets it from Google Drive. Before, a tap showed a red message that the file couldn't be found. Red is now only for a download that fails.
- **"Your backup was interrupted" shows only when it matters.** The app makes a cut-off Google Drive backup again at once. It now says so only if that isn't done within 20 seconds.

## 0.7.1
- **The app says when syncing is off.** Connecting Google Drive doesn't turn it on, and nothing said so. A message now offers to turn it on, and arrows with a line through them show at the top while it's off.
- **It says when no other device has joined.** Before, one device by itself said "Everything is synced".
- **A wrong passphrase on the Syncing screen** says whose it should be. It used to talk about a backup.

## 0.7.0
- **Syncing, to try out.** The same list on your iPad and iPhone, through your own Google Drive. It's off until you turn it on: open Settings, then **Syncing**, on each device. A change goes within a few seconds, and the other device picks it up when it next checks, every 30 seconds unless you choose otherwise.
- **A sign at the top** shows once syncing is on. Green arrows mean synced, grey ones offline or still sending, and a yellow button means it needs you.
- **Two different amounts are never guessed at.** If both devices changed one before seeing the other's change, the app keeps both and asks.
- **If your devices stop matching,** the app notices, makes a backup, reads everything again and puts it right.
- **Typing is safe too.** If another device changes or deletes an item while you're typing in it, the app asks which to keep, or offers to bring the item back.
- **A new backup passphrase** always counts as newer than the one before, even if a device's clock is wrong.
- For apps:
  - `sync: true` in `config.ts` now works. Every field needs a joining rule. New apps start with it off.
  - `fields` on a kind of data says what each field is called, and how to write its value, in the questions about two values.
  - Keep `from` in a draft, and ask with `changedMeanwhile` and `AskWhich` before saving over it, as `ItemEditor.tsx` does.
  - List `sync` in `unsavedScreens.ts`, as `safe`.

## 0.6.3
- **Update now goes straight to the newest version.** If a newer one came out while an older one was waiting, the app first switched to the older one. It now looks first, and waits up to 10 seconds for the newer one to arrive. With no connection, or if that takes longer, it switches to the one that was waiting.
- By itself it still never cuts in: if you start something while it looks, the update waits again.

## 0.6.2
- **Updates look again sooner.** If there's no connection when the app looks for a new version, it tries again after 10 seconds, 1 minute and 5 minutes. Before, it waited half an hour, or until you came back to the app.
- After a download that failed, it also keeps trying if the next try gets no answer.

## 0.6.1
- **The Backup screen always shows this device's newest backup.** One that holds just what's here now was left out, so a backup seemed to be missing just after it was made. It now says "Same as this device now".
- **A backup's size now counts its attached files.** It said 8 KB for one with 80 MB of files. Backups made before this version show how many files they have, but no size. One that holds only files no longer says "0 items".
- **Backup and Restore say when you're in the demo,** and that your own data still backs up. A **Leave the demo** button there brings up your own backups.

## 0.6.0
- **A simpler Backup screen.** It says whether everything is backed up, has one button, and offers the two backups you're most likely to want: the newest that differs from what's here, and one from a few days ago. Everything else is under **More options** on the same screen. Warnings always show.
- **Restore says the main things first.** What would change always shows. The rest is under **More about this backup**. If a backup needs another passphrase, it says whose.
- **Someone who saves backups to files** gets the same simple screen, and it doesn't press them to use Google Drive.
- **Help starts with "Something's wrong",** with a short answer to each problem. Each topic has a few points, and the rest is under **More about this**.
- For apps:
  - `Help` holds the words about backups, updates and problems. An app gives it only its own topics, as `HelpTopic`, on a screen called `help`.
  - `More` hides what is seldom wanted. Never put a warning in it.
  - `#/restore/all`, `/file` and `/rollbacks` open one part of Restore.

## 0.5.1
- **Google Drive reconnects by itself** on every screen that needs it once the sign-in has run out. A short message says why the screen changes, and then the app is back at the same screen and the same backup. If Google wants you, or something is half done, there is a **Reconnect Google Drive** button right there.
- Without a connection it says so, stays where it is and tries again.
- **A backup shows in the Restore list as soon as it's made.** The list also updates by itself while it's open.
- An attached file that can't be found on the device now says so at the first tap.
- For apps: `useDrivePass` with `DrivePassNeeded` is for any screen that needs Google, and `useDriveList` holds the backups in Drive. `#/restore/<id>` opens that backup.

## 0.5.0
- **Items can have a file attached,** such as a PDF or a photo. Tap **Attach a file** in an item.
- **Big backups to Google Drive.** Each attached file is sent once, and later backups send only what's new. A big file goes in parts, and carries on from the same place after the app is left, closed or loses its connection.
- **The app can be used while files are sent.** It says which file it's on, such as "Sending receipt.pdf, 12 of 40". A change you make goes to Drive first, and the files carry on after it.
- **The backup light stays yellow until every file is there.** Until then Restore says how many a backup is still missing.
- **Restore downloads the files before it replaces anything.** If it's cut off, trying again fetches only the rest. If some can't be had, it names them first.
- **Backups are compressed,** in Google Drive and in files. Older backups still open. A version before 0.5.0 can't open a new one, and says to update.
- A backup over 5 MB now goes to Google Drive.
- **The app never deletes attached files from Google Drive,** even once their item is gone, so older backups can always bring them back. They take up room there until you delete them yourself.
- **Test version** has a row that adds 80 MB of made-up files, to try all this on a real device.
- The items' data format changes, so the first start makes a rollback copy.
- **A save that never finishes no longer holds up updates and backups for ever.** After 15 seconds the app stops waiting, and says to close it fully, open it again and check the last change. A save that finishes late can't replace anything newer.

- For apps:
  - `files` in `config.ts` is `'locked'`, `'open'` or left out. `open` keeps attached files as ordinary PDFs and photos in Google Drive. It can be changed later, but after `open` becomes `locked` the open copies stay there until the user deletes them.
  - A record keeps what `core.files.add` gives back, and `AttachedFileBox` is a ready-made box for it. The core finds the files in records by itself.
  - A backup file holds up to 100 MB of attached files, so an app with more needs `drive`.

## 0.4.4
- **The top of the app should no longer look blurred on an iPad or iPhone.** iOS adds that blur itself, and the app now gives it what it needs to leave it out. This can't be tested without a real device.
- A copy added to the Home Screen before this version may stay blurred until it is removed and added again. **Removing it deletes its data, so make a backup and check it first.**
- For apps: take the two changes in `index.html`, the `default` status bar and the `top-edge` line. Never ask a user to remove an app that holds real data only for this.

## 0.4.3
- **A locked backup from another device now opens when you tap it.** It did ask for its passphrase before, but at the top of the screen, out of sight above the list, so the tap seemed to do nothing. The question now takes the place of the list. It says which backup it’s for, and why it needs a passphrase. How backups work explains that too.
- **The backup you tap says what is happening to it,** or what went wrong, in its own row.
- **Restore says which button is for a file you saved,** and that backups in Google Drive are in the list below it.
- **Save goes to the box that needs fixing,** if there is one.

## 0.4.2
- **The last backup of each month stays in Google Drive for a year,** on top of the 7 recent ones. Before, a mistake found a month later could be past recovering.
- **A backup from just before a restore stays for a week,** also on top of the 7, so restoring no longer costs earlier days their places.
- **Restore shows each backup's size, why it is kept and how long it stays.** Most have no date, because they go when newer ones need their place.
- **Tapping a backup shows everything about it before you restore:** which device made it, its last change, its size, the app version, how long it's kept, and which items it would bring back, remove or change, by name.
- **Restore explains how backups work,** and which one goes when a new one comes.
- **The Backup screen shows the room in Google Drive:** what this app takes up, and what is free.
- **A warning before Google Drive is full,** and a message on every screen once it is. Backups there stop then, but the data is safe on the device.

- For apps: a kind in `records.ts` can have `nameOf`, so Restore can name its records.

## 0.4.1
- **Restore says what each backup in Google Drive holds,** such as `6 items`. It marks the one that is the same as this device now, and the one from just before a restore. This device's backups are listed apart from other devices', and two made in the same minute show seconds.
- **Restoring no longer adds a backup that is already there.** Before, every restore made another copy about 20 seconds later, so a few tries filled the list with rows that looked alike.
- The name of a backup in Drive ends with the kind of device, such as `iPad`.
- The number of items is locked with your passphrase, so Google can't read it. Backups made before this version don't show one.

## 0.4.0
- **Backs up to your own Google Drive, by itself.** Connect it from the Backup screen. Backups are locked with your passphrase, and go in `MUZ-APPS`, in a folder for the app. Each device keeps 7, spread over the days it was used.
- **Restore lists what is in Google Drive,** also on a new device.
- **Rollback copies go to Drive too,** as a second copy, listed apart from the backups.
- A backup that was cut off is made again. When Google wants a new sign-in, the app asks.
- It is backup only. Syncing isn't built yet. A backup over 5 MB isn't sent, and the app says so.
- **An old page no longer stays when a new version takes over just as it opens.** It switches about a minute later. Before, it could stay on the old version for half an hour, or until it was left and opened again.
- **Fewer false alarms just after a release.** GitHub can give out the new version number before the new files. The app now looks again after 1, 5 and 10 minutes before it says that an update hasn't taken over.
- The passphrase box says how to save the passphrase by hand, if the device doesn't offer to.
- For apps: `drive` in `config.ts` turns it on, with a `googleClientId`. Then run `copy-core.ts` again to get `src/core/drive`, add the app's address to the Google project, and take the new `vite.config.ts`. `DataStore` and `Repository` have `isCurrent`.

## 0.3.6
- **An update can no longer leave the app blank.** Just after a release, GitHub can hand out the page of the version before with the new files. The app stored both, and then opened blank from then on. It now refuses any file that isn't the new version's own, and tries again.
- **A copy that is already blank is repaired** by the next version, which takes over by itself. Saved data stays.
- If the app can't start for any other reason, it gets a fresh copy of itself, or says so and offers to open again.
- Publishing now waits until every file of the new version is out, not only its number.
- For apps: `public/start-help.js` is new, `index.html` loads it, and `vite.config.ts` adds the checksums.

## 0.3.5
- **A new copy of the app gets its first update by itself.** Until it had been closed and opened again, it could reopen before a new version had finished arriving, land back on the old one, and then wait 10 minutes to try again.
- When opening afresh is what brings a new version, the app switches to it without that wait.
- The message about an update that is taking a while says when touching the screen is what holds it. Time the app spent asleep no longer counts.
- The Test version screen has a short update history, kept on the device. It holds nothing the user typed.
- For apps: `Updates` has `history`, and `UpdateState` has `hasTried`.

## 0.3.4
- Help has one button at the bottom right, **↑ Top**. The Menu button went to almost the same place.

## 0.3.3
From the first trial on a real iPhone.
- The first Restore screen no longer sits under the clock, where its back button couldn't be tapped. The three screens for a problem at start-up, a data change and a broken screen had the same fault.
- For apps: `BareScreen` holds a screen shown without the bar.

## 0.3.2
- The message after a failed update says that the data is safe and that nothing needs doing.

## 0.3.1
- Undo holds up an update only until five minutes after the last touch. Before, nearly every edit left it waiting for a tap.

## 0.3.0
From the first trial on a real iPad.
- A record has a **Save** button. What is typed is a draft until then, kept on the device in case the app closes. A draft doesn't count for undo or the backup light. Leaving asks Save or Discard, also for the phone's own back gesture. Settings still save by themselves.
- **Update ready:** a pop-up says when the user is what an update is waiting for, and what to do about it.
- Setup asks for the passphrase before the first item.
- Redo stays on screen after undoing the only item.
- Typing no longer slows down with thousands of items, and a long list opens faster.
- For apps: `Workspace` has a `draft`, `AskToSave` and `whenFree` guard a screen, and `edit` no longer takes a name.

## 0.2.0
The first version: stage one of [the spec](docs/spec.md).
- Saved data with numbered formats, and a rollback copy on the device before a format changes.
- Backup to an encrypted file, passphrase and restore.
- Updates that arrive by themselves, and never while something is being saved or typed.
- The top bar, demo, setup and help.
- Test versions, for trying updates on real devices.
