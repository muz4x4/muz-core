import { useState, type ReactNode } from 'react';
import { Button } from '../ui';
import styles from './bar.module.css';
import { useCore, useNow, useStore, useWorkspace } from './hooks';
import { go, useRoute } from './router';
import { UpdateDialog } from './TopBar';

const LOOK_EVERY = 1_000;
const REASONS = {
  undo: 'you can still undo a change',
  typing: 'you’re typing',
  screen: 'the open screen may be part way through something',
  unsaved: 'your last change couldn’t be saved',
};

/** Messages go in one place, under the bar. If there are several, the most serious shows. */
export function Strip() {
  return (
    <>
      {useWorkspace().mode === 'demo' && <DemoBar />}
      <Messages />
    </>
  );
}

function Messages() {
  const { failure, tryAgain, updates, hold } = useCore();
  const { screen } = useRoute();
  const update = useStore(updates.state);
  const [isAsking, setIsAsking] = useState(false);
  // What holds an update can change without anything telling this.
  useNow(LOOK_EVERY);

  const ask = <Button look="dark" onClick={() => setIsAsking(true)}>Update now</Button>;
  const dialog = isAsking && <UpdateDialog onClose={() => setIsAsking(false)} />;
  if (update.stage === 'ready') {
    const held = hold();
    const reason = held === null || held === 'moment' ? null : REASONS[held];
    const title = update.version ? `Version ${update.version} is ready` : 'A new version is ready';
    if (failure || reason || update.isOverdue) {
      return (
        <>
          <Bar tone="warning" title={title} buttons={ask}>
            {reason ? `Waiting because ${reason}.` : update.isOverdue ? 'It hasn’t taken over by itself, and the cause isn’t known. If Update now doesn’t help, close the app fully and open it again. Your data stays.' : 'It may fix the update that failed.'}
          </Bar>
          {dialog}
        </>
      );
    }
  }
  if (failure) {
    return (
      <Bar tone="problem" title="The update didn’t work. Your data is back as it was." buttons={<><Button look="dark" onClick={tryAgain}>Try again</Button>{screen !== 'backup' && <Button look="dark" onClick={() => go('backup')}>Back up</Button>}</>}>
        {failure.reason} You can look and back up, but not edit, until a fixed version arrives.
      </Bar>
    );
  }
  if (update.stage === 'downloading' && update.isSlow) {
    return (
      <Bar tone="warning" title="A new version is slow to arrive" buttons={<Button look="dark" onClick={updates.reopen}>Try again now</Button>}>
        {update.hasReopened ? 'Close the app fully, by swiping it away in the app switcher, then open it again.' : 'The app will try again by itself.'} Your data stays.
      </Bar>
    );
  }
  return dialog;
}

function DemoBar() {
  const { leaveDemo, enterDemo } = useCore();
  return (
    <Bar tone="demo" title="Demo" buttons={<><Button look="dark" onClick={() => { enterDemo(); go(''); }}>Reset</Button><Button look="dark" onClick={() => { leaveDemo(); go(''); }}>Leave demo</Button></>}>
      Nothing here is real
    </Bar>
  );
}

function Bar({ tone, title, buttons, children }: { tone: 'problem' | 'warning' | 'demo'; title: string; buttons: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.strip} data-tone={tone} role={tone === 'problem' ? 'alert' : 'status'}>
      <div><strong>{title}</strong>{children}</div>
      <div className={styles.buttons}>{buttons}</div>
    </div>
  );
}
