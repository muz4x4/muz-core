import { Help, useCore, type HelpTopic } from '../core';
import { TestNotice } from './Welcome';

/** Only what is this app's own. The core adds backups, updates and what to do when something is wrong. Say only what this version really does. */
const TOPICS: HelpTopic[] = [
  {
    title: 'Using the list',
    simple: [
      'Tap Add item, type, then tap Save.',
      'Tap the circle to mark an item done. Tap the item to change it.',
      'Undo and Redo work until you close the app.',
    ],
    more: [{ points: [
      'If the app closes before you save, what you typed is there when you open it again.',
      'Tap Select to delete several at once.',
      'It all works without an internet connection, once you’ve opened it online.',
    ] }],
  },
  {
    title: 'Attached files',
    simple: ['An item can have one file, such as a PDF or a photo. Open the item, tap Attach a file, then Save. Tap its name to open it.'],
    more: [{ points: ['The file is copied into the app, so the one you picked can be moved or deleted.'] }],
  },
];

export function HelpScreen() {
  const { config } = useCore();
  return <Help topics={TOPICS} intro={<><p>{config.appName} is a simple list. It’s here to test the parts that all of Muz’s apps share: saving, backup, restore and updates.</p><TestNotice /></>} />;
}
