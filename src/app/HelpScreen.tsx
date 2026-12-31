import { useRef, useState } from 'react';
import { goBack, installReasonHere, OwnRiskLine, ScreenHeader, useCore } from '../core';
import styles from './help.module.css';
import { TestNotice } from './Welcome';

/** Say only what this version really does. */
const SECTIONS: { title: string; points: string[]; isForDrive?: boolean }[] = [
  {
    title: 'Using the list',
    points: [
      'Tap Add item, type, then tap Save. If the app closes before you save, what you typed is there when you open it again.',
      'Tap the circle to mark an item done. Tap the item to change it.',
      'Tap Select to delete several at once.',
      'Undo and Redo work until you close the app.',
      'It all works without an internet connection, once you’ve opened it online.',
    ],
  },
  {
    title: 'Your data',
    points: [
      'Your list is kept on this device only. Nothing leaves it unless you say so.',
      'You lose it if you clear the browser’s data, remove the app from your Home Screen, or lose the device. Only a backup protects you.',
      'To back up, tap Backup at the top, then Back up to a file. The file is locked with your passphrase.',
      'To bring it back, open Backup, then Restore, and choose a backup. A lost passphrase can’t be recovered.',
      'The light is green when everything is backed up, yellow when something has changed, and red after 3 days.',
    ],
  },
  {
    title: 'Attached files',
    points: [
      'An item can have one file, such as a PDF or a photo. Open the item, tap Attach a file, then Save. Tap its name to open it.',
      'The file is copied into the app, so the one you picked can be moved or deleted.',
      'A backup to a file holds up to 100 MB of them. Google Drive has no such limit.',
    ],
  },
  {
    title: 'Google Drive',
    isForDrive: true,
    points: [
      'It’s off until you connect it. Tap Backup at the top, then Connect Google Drive.',
      'The app then backs up by itself, about 20 seconds after you change something, while it’s open and online. It can’t back up while it’s closed.',
      'Your backups are locked with your passphrase before they leave this device. They go in a folder called MUZ-APPS in your own Google Drive. Google can see their names, sizes and times, but not what’s in them.',
      'Attached files are locked too, and each is sent once. Many or big ones take a while. You can go on using the app, but it has to stay open. If you leave it, sending carries on when you come back. The light turns green once every file is there.',
      'It keeps up to 7 recent backups from each device, and the last one of each month for a year. One from just before a restore stays for a week. The rest go to the bin in your Drive, where Google keeps them for 30 days.',
      'The Backup screen shows how much room your Drive has. If it fills up, backups there stop until you free some, and the app tells you.',
      'Google’s sign-in lasts about an hour. The app renews it by going to Google and straight back, so you may see a flicker. Sometimes only you can sign in, and then it asks you.',
      'This is backup, not syncing. Each device still has its own list.',
    ],
  },
  {
    title: 'Updates',
    points: [
      'New versions arrive by themselves. The app switches after 10 seconds without a touch, or when you next open it.',
      'It waits while you’re typing, have an item you haven’t saved, are backing up, or can still undo. Undo holds it for 5 minutes after your last touch. If it’s waiting for you, it says so. Tap the version number to update at once.',
      'Some updates change how your data is saved. The app first keeps a copy on this device, called a rollback copy. If the change fails, it puts the copy back and says why. You can then look and back up, but not edit, until a fixed version arrives.',
      'If an update seems stuck, close the app fully, by swiping it away in the app switcher, and open it again. Never remove the app, because that deletes your data.',
    ],
  },
];

/** Read into this screen, because on a Home Screen the page itself would open with no way back. */
async function loadLicences(): Promise<string> {
  try {
    const file = await fetch(`${import.meta.env.BASE_URL}licences.txt`);
    if (file.ok) return await file.text();
  } catch {
    // Offline before the app was stored on the device.
  }
  return 'The licences couldn’t be loaded. Close this and open it again when you’re online.';
}

/** Moves the keyboard and screen reader along with the page. */
function jumpTo(target: HTMLElement | null | undefined): void {
  target?.scrollIntoView({ block: 'start' });
  target?.focus({ preventScroll: true });
}

export function HelpScreen() {
  const { config, version, drive } = useCore();
  const sections = SECTIONS.filter(({ isForDrive }) => !isForDrive || drive);
  const [licences, setLicences] = useState('Loading…');
  const top = useRef<HTMLDivElement>(null);
  const headings = useRef(new Map<string, HTMLElement>());
  return (
    <div ref={top} tabIndex={-1} className={styles.help}>
      <ScreenHeader title="Help" onBack={goBack} />
      <div className={styles.intro}>
        <p>{config.appName} is a simple list. It’s here to test the parts that all of Muz’s apps share: saving, backup, restore and updates.</p>
        <TestNotice />
      </div>
      <nav aria-label="Help sections" className={styles.menu}>
        {sections.map(({ title }) => <button key={title} type="button" onClick={() => jumpTo(headings.current.get(title))}>{title}</button>)}
      </nav>
      {sections.map(({ title, points }) => (
        <section key={title}>
          <h2 tabIndex={-1} ref={(heading) => { if (heading) headings.current.set(title, heading); }}>{title}</h2>
          <ul>
            {points.map((point) => <li key={point}>{point}</li>)}
            {title === 'Your data' && <li>Why give it an icon of its own? {installReasonHere().why} You still need backups.</li>}
          </ul>
        </section>
      ))}
      <footer>
        <p>Version {version}</p>
        <details onToggle={(event) => event.currentTarget.open && void loadLicences().then(setLicences)}>
          <summary>Licences of the software inside this app</summary>
          <p className={styles.licences}>{licences}</p>
        </details>
        <p><OwnRiskLine /></p>
      </footer>
      <div className={styles.toTop}><button type="button" onClick={() => jumpTo(top.current)}>↑ Top</button></div>
    </div>
  );
}
