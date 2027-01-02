import type { CoreConfig } from '../domain';

/** The simple part says what it does and what to tap, and holds every warning about losing data. The rest opens from it. */
export interface HelpTopic {
  title: string;
  simple: string[];
  /** Each group of points with its own heading, or none. */
  more: { title?: string; points: string[] }[];
}

/** For when something is wrong. The button goes to the screen that puts it right. */
export interface HelpAnswer {
  /** In the address, as `help/passphrase`. */
  id: string;
  title: string;
  points: string[];
  button?: { label: string; screen: string };
}

/** What this app has, and whether the user has connected Google Drive. */
export type HelpFor = Pick<CoreConfig, 'appName' | 'encrypt' | 'drive' | 'files' | 'sync' | 'showing' | 'googleLinkKey'> & { isDriveOn: boolean; /** Why the app wants an icon of its own. */ whyInstall: string };

const some = (...points: (string | false | undefined)[]): string[] => points.filter((point): point is string => Boolean(point));

/** The words every app shares. Say only what the core really does. */
export function coreTopics({ encrypt, drive, files, sync, showing, googleLinkKey, isDriveOn, whyInstall }: HelpFor): HelpTopic[] {
  return [
    {
      title: 'Backups',
      simple: some(
        'Your data is kept on this device. You lose it if you remove the app, clear the browser’s data or lose the device. Only a backup protects you.',
        isDriveOn ? 'The app backs up by itself to your Google Drive, about 20 seconds after a change, while it’s open and online.'
          : drive ? 'Tap Backup at the top. With Google Drive the app then backs up by itself. Without it, you save a file when you choose to.'
            : 'Tap Backup at the top, then Back up now. Keep the file somewhere other than this device.',
        'Green means everything is backed up. Yellow means something has changed. Red means it has waited 3 days.',
        'To go back, tap Backup, then choose a backup under Restore.',
        encrypt && 'Keep your passphrase safe. Nobody can open your backups without it.',
      ),
      more: [
        ...(drive ? driveHelp(files, encrypt, sync) : []),
        { title: 'Backing up to a file', points: some(`Tap Backup, then ${isDriveOn ? 'More options, then Back up to a file' : 'back up to a file'}. Keep the file somewhere other than this device, such as iCloud Drive.`, files && 'A file holds up to 100 MB of attached files.') },
        ...(encrypt ? [{ title: 'Passphrases', points: [
          'Each backup is locked with your passphrase before it leaves this device. A lost passphrase can’t be recovered.',
          'This device knows only the passphrase it uses now. A backup from another device, or from before you changed it, asks for the one it was locked with.',
        ] }] : []),
        ...(drive ? [{ title: 'After removing the app, or on another device', points: [encrypt ? 'Add the app, tap Set up, then Yes, get my data back, then In Google Drive. Sign in with the same Google account, and type the passphrase you used before.' : 'Add the app, tap Set up, and continue with the same Google account. Your data comes back by itself.'] }] : []),
        ...(!encrypt ? [{ title: 'Who could read it', points: [`Nothing locks your data. Anyone who gets a backup file${drive ? ', or into your Google account,' : ''} can read it, so don’t keep anything private in this app.`] }] : []),
        { title: 'An icon of its own', points: [`${whyInstall} You still need backups.`] },
      ],
    },
    ...(drive && sync ? [syncHelp(encrypt, files)] : []),
    ...(drive && showing ? [googleLinkKey ? linkHelp(files) : showingHelp(files, showing === 'open', encrypt)] : []),
    {
      title: 'Updates',
      simple: [
        'New versions arrive by themselves, and your data stays.',
        'If one seems stuck, close the app fully, by swiping it away in the app switcher, then open it again.',
        'Never remove the app. That deletes your data.',
      ],
      more: [
        { title: 'When it switches', points: [
          'After 10 seconds without a touch, or when you next open the app. Tap the version number at the top to update at once.',
          'It waits while you’re typing, have something you haven’t saved, are backing up, or can still undo. Undo holds it for 5 minutes after your last touch. If it’s waiting for you, it says so.',
        ] },
        { title: 'If an update fails', points: [
          'Some updates change how your data is saved. The app first keeps a copy on this device, called a rollback copy. If the change fails, it puts the copy back and says why.',
          'You can then look and back up, but not edit, until a fixed version arrives.',
        ] },
      ],
    },
  ];
}

const driveHelp = (files: CoreConfig['files'], isLocked: boolean, isSynced: boolean): HelpTopic['more'] => [
  { title: 'When one is made', points: some(
    'About 20 seconds after your last change, while the app is open and online. It can’t back up while it’s closed. If nothing changed, there’s no new one.',
    files && 'Each attached file is sent once. Many or big ones take a while. If you leave the app, sending carries on when you come back. The light turns green once every file is there.',
  ) },
  { title: 'How long they’re kept', points: [
    'Each device keeps up to 7 recent ones. A new one replaces the one that’s needed least. The newest, the biggest one of the latest day, and the last one of each day before that go last.',
    'On top of those, the last one of each month is kept for a year, and one from just before a restore for a week, so you can go back.',
    'The rest go to the bin in your Google Drive, and Google deletes them 30 days later.',
  ] },
  { title: 'In your Google Drive', points: some(
    `Backups go in a folder called MUZ-APPS. The app sees only the files that Muz’s apps made there.${isLocked ? ' Google can see their names, sizes and times, but not what’s in them.' : ''}`,
    files && `Attached files are ${files === 'open' ? 'ordinary files there' : 'locked too'}. After you delete what one belonged to, it stays there while any backup still needs it, which can be a year or more. Then the app moves it to Google Drive’s bin. Don’t delete them there yourself, or no backup can bring them back.`,
    'The Backup screen shows how much room your Drive has. If it fills up, backups there stop until you free some, and the app tells you.',
    'Google’s sign-in lasts about an hour. The app renews it by going to Google and straight back, so you may see a flicker. Sometimes only you can sign in, and then it asks you.',
    `If another of your devices has a newer backup,${isSynced ? ' and syncing is off here,' : ''} the app says so. Look at it shows what would change. Using it replaces what’s here.`,
    isSynced ? 'Backups and syncing are separate. Syncing keeps your devices the same, mistakes too. Only a backup lets you go back.' : 'This is backup, not syncing. Each device still has its own data.',
  ) },
];

const linkHelp = (files: CoreConfig['files']): HelpTopic => ({
  title: 'Letting others look',
  simple: [
    'You can let other people see everything you have here. They can look, and only you can change things.',
    'Open Settings, then People who can look, then Invite someone. Type a name, then send them their link.',
    'They tap the link and see your data. They don’t sign in.',
    'Each person has a link of their own. Anyone who gets a link can look, until you block that link.',
  ],
  more: [
    { title: 'If you show yours', points: some(
      'Your changes go a few seconds after you make them, while the app is open and online. Each person has a copy of their own in your Google Drive.',
      'Block stops one person’s link, and your data goes from their device when it’s next online. Let back in starts the same link again, with nothing to send.',
      'Remove stops the link for good. Neither can undo what somebody has already seen or saved.',
      'Somebody with a link could also find out your Google name and email.',
      'If you leave the app before a block is finished, it carries on when you come back. Until it’s done, every screen says that they may still be able to look.',
      files && 'They see the names of attached files, but can’t open them.',
    ) },
    { title: 'If you look at someone else’s', points: [
      'To see their data again, tap the same link.',
      'An iPhone or iPad opens links in its browser, never in the icon. To have their data behind the icon, copy the link once. Then open the app from its icon, tap Look at someone’s data, then Paste the link.',
      'The app checks for changes every 30 seconds while it’s open, and downloads only when something has changed. Offline, you see the last copy.',
      'If they block you and later let you back in, their data comes back by itself.',
      'The bar at the top says whose data is open. Your own data stays apart: tap My data to go to it.',
    ] },
  ],
});

const showingHelp = (files: CoreConfig['files'], isOpen: boolean, encrypt: boolean): HelpTopic => ({
  title: 'Letting others look',
  simple: [
    'You can let other people see everything you have here. They can’t change any of it.',
    `Open Settings, then People who can look. Type the email of their Google account. Then send them the message it shows, which has every step.`,
    `They open this app, tap Look at someone’s data, ${isOpen ? 'sign in with that account, and choose the file with your name' : 'and paste the message'}.`,
  ],
  more: [
    { title: 'If you show yours', points: some(
      'You can let in as many people as you like, up to Google’s limit of 600 email addresses. They all see the same.',
      'Your changes go a few seconds after you make them, while the app is open and online.',
      isOpen ? `The copy they see isn’t locked${encrypt ? ' with your passphrase' : ''}. Google’s sharing protects it, as with any file you share in Google Drive.${encrypt ? ' Your own data, syncing and backups stay locked.' : ''}`
        : 'It’s locked with a key of its own, which is in the link. Your passphrase stays yours. Google lets in only the accounts you chose, so the link alone opens nothing.',
      'If you block or remove someone, the app takes your data off their device when it’s next online. It can’t undo what they’ve already seen or saved.',
      'Let back in undoes a block. They may have to choose your file once more, so send them the message it shows.',
      'If you leave the app before Google has let someone in, blocked or removed them, it carries on when you come back. Until it’s done, People who can look says Not finished yet.',
      files && 'They see the names of attached files, but can’t open them.',
    ) },
    { title: 'If you look at someone else’s', points: [
      'The first time, Google asks you to choose the file, so that the app may open it. Say yes if it asks for permission. Then tap the Shared with me tab, tap the file with their name, and tap Insert or Select.',
      'If they stop and then let you in again, tap the bar that says whose data is open, then their name, and choose the file once more.',
      'The app checks for changes every 30 seconds while it’s open, and downloads only when something has changed. Offline, you see the last copy.',
      'The sign with an eye at the top says whether their data is up to date. Tap it to check now.',
      'The bar at the top says whose it is, when it last changed and when it was last checked. Your own data stays apart: tap My data to go to it.',
    ] },
  ],
});

const syncHelp = (isLocked: boolean, files: CoreConfig['files']): HelpTopic => ({
  title: 'Syncing',
  simple: some(
    'Syncing keeps the app the same on all your devices. Setup turns it on when you connect Google Drive there. Otherwise open Settings, then Syncing, on each one.',
    `Use the same Google account${isLocked ? ' and passphrase' : ''} on all of them.`,
    'It works while the app is open and online. Changes made offline wait on that device until you open it there again.',
    'If two devices change the same amount, the app keeps both and asks you which is right.',
    'For anything else, the later change wins. “Later” goes by each device’s clock, so let your devices set their own time.',
    'Syncing isn’t a backup. Something you delete on one device goes from the others too.',
  ),
  more: [
    { title: 'The sign at the top', points: [
      'Green arrows mean everything is synced. Grey ones mean it’s offline, or still sending. Arrows with a line through them mean it’s off on this device. A yellow button means it needs you: tap it.',
      'A change reaches another device the next time that one checks, usually within 30 seconds. You can choose how often it checks. Checking more often uses more data and battery.',
    ] },
    { title: 'When two devices change the same thing', points: [
      'Different parts of it are joined. For the same part, the later change wins, except for amounts, which you’re asked about.',
      'Syncing, under More options, lists what was replaced.',
      'If one device deletes something that another has changed, it stays.',
      'If something changes elsewhere while you’re typing in it, the app asks which to keep when you save.',
      'Undo stops at a change that came from another device.',
    ] },
    { title: 'If a device’s clock is wrong', points: [
      'A clock that’s ahead can make an older change win. It matters only when two devices change the same thing before either has seen the other’s change. Syncing, under More options, lists what was replaced.',
      'The app checks the clock when it’s online, and warns you if it’s out by 2 minutes or more. Being in another time zone is fine.',
      'On an iPhone or iPad, open Settings, then General, then Date & Time, and turn on Set Automatically. If it’s greyed out, a Screen Time passcode or a work profile can be why.',
      'On a laptop, open Date & Time in its settings, and have the time set automatically.',
      'Changes you made before fixing it keep the time they were given.',
    ] },
    ...(files ? [{ title: 'Attached files', points: [
      'The item arrives first. Its file goes to Google Drive with the next backup on the device where you attached it, so leave the app open there until the backup light is green.',
      'On your other devices, open the item and tap the file. It comes from Google Drive. Then tap it again to open it.',
    ] }] : []),
    { title: 'If something goes wrong', points: some(
      'The app compares your devices by itself. If they don’t match, it makes a backup, reads everything again and puts it right.',
      'If that doesn’t last, it stops and says so. Open Syncing, then tap Start syncing again.',
      isLocked && 'After you change the passphrase on one device, the others ask for the new one.',
    ) },
  ],
});

export function coreAnswers({ appName, encrypt, drive, isDriveOn }: HelpFor): HelpAnswer[] {
  const backup = { label: 'Open Backup', screen: 'backup' };
  return [
    { id: 'not-backed-up', title: 'It says it isn’t backed up', button: backup, points: some(
      'Your data is still on this device. Don’t remove the app.',
      isDriveOn ? 'Yellow is normal just after a change. It turns green by itself, about 20 seconds after your last one, while the app is open and online.' : 'Tap Backup, then make a backup. The light turns green once you say that it saved.',
      isDriveOn && 'If it stays yellow, open Backup. It says what’s wrong, and shows the button that puts it right. Most often Google wants you to sign in again.',
    ) },
    ...(encrypt ? [{ id: 'passphrase', title: 'I forgot my passphrase', button: { label: 'Choose a new passphrase', screen: 'passphrase' }, points: [
      'Your data is still on this device. Don’t remove the app.',
      `Look in your device’s Passwords app for ${appName}. It may be saved there.`,
      'If it isn’t, choose a new passphrase now. New backups use it straight away.',
      'Older backups still need the old one. Nobody can open them without it, not even Google.',
    ] }] : []),
    { id: 'deleted', title: 'I deleted something by mistake', button: backup, points: [
      'Try Undo first. It works until you close the app.',
      'If that’s too late, open Backup and choose a backup from before it happened. You see what would change before anything does.',
      'A restore replaces everything here, so changes made since that backup are lost.',
    ] },
    { id: 'update', title: 'An update seems stuck', points: [
      'Tap the version number at the top, then Update now.',
      'If that doesn’t help, close the app fully, by swiping it away in the app switcher, then open it again.',
      'Never remove the app. That deletes your data.',
    ] },
    { id: 'new-device', title: 'I have a new device', points: some(
      'On the old device, check that the backup light is green.',
      `On the new one, open ${appName} and tap Set up${encrypt || !drive ? ', then Yes, get my data back' : ''}.`,
      !drive ? 'Choose the file you saved.' : encrypt ? 'Sign in to the same Google account, or choose the file you saved.' : 'Continue with the same Google account. Your data comes by itself, or you choose a backup.',
      encrypt && 'Type the passphrase that the old device used.',
      'Keep the old device as it is until everything is on the new one.',
    ) },
  ];
}
