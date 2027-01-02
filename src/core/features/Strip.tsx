import { useState, type ReactNode } from 'react';
import { createStore, type Drive, type UnfinishedLink, type UnfinishedPerson } from '../services';
import { sayClockError } from '../domain';
import { Button, formatMoment } from '../ui';
import styles from './bar.module.css';
import { useClock } from './ClockWarning';
import { useCore, useStore, useWorkspace } from './hooks';
import { HeldUpdate, useReadyUpdate } from './HeldUpdate';
import { NoLonger, SwapBar } from './Swap';
import { go, useRoute, whenFree } from './router';
import { useSyncing } from './SyncParts';
import { UpdateDialog } from './TopBar';

/** Messages go in one place, under the bar. If there are several, the most serious shows. */
export function Strip() {
  const { mode } = useWorkspace();
  const { drive } = useCore();
  return (
    <>

      {mode === 'demo' && <DemoBar />}
      {drive?.looking && <><SwapBar drive={drive} looking={drive.looking} /><NoLonger looking={drive.looking} /></>}
      <Messages />
      <HeldUpdate />
      <Reconnecting />
    </>
  );
}

/** A pop-up that needs no tap. The screen is about to change by itself, or can't get what it needs just now. */
function Reconnecting() {
  const { drive } = useCore();
  return drive && <ReconnectingTo drive={drive} />;
}
function ReconnectingTo({ drive }: { drive: Drive }) {
  const { notice } = useStore(drive.state);
  if (!notice) return null;
  return (
    <div className={styles.notice} role="status">
      <strong>{notice === 'expired' ? 'Reconnecting to Google Drive…' : 'No connection to Google Drive'}</strong>
      <span>{notice === 'expired' ? 'Your Google sign-in has run out. The screen may change for a moment, then you’ll be back here.' : 'Your data is safe on this device. It tries again by itself.'}</span>
    </div>
  );
}

function Messages() {
  const { failure, tryAgain, updates, kinds, drive } = useCore();
  const { screen } = useRoute();
  const update = useStore(updates.state);
  const [isAsking, setIsAsking] = useState(false);
  const ready = useReadyUpdate();

  const ask = <Button look="dark" onClick={() => setIsAsking(true)}>Update now</Button>;
  // In every answer below, or it would vanish and forget what was tapped once a newer version starts to arrive.
  const dialog = isAsking && <UpdateDialog onClose={() => setIsAsking(false)} />;
  if (ready && (failure || ready.ask || ready.isOverdue)) {
    return (
      <>
        <Bar tone="warning" title={ready.ask ? 'Update ready' : ready.version ? `Version ${ready.version} is ready` : 'A new version is ready'} buttons={ask}>
          {ready.ask ? ready.ask : ready.isOverdue && ready.isJustTouched ? 'It switches by itself once you haven’t touched the screen for 10 seconds.' : ready.isOverdue ? 'It hasn’t taken over by itself, and the cause isn’t known. If Update now doesn’t help, close the app fully and open it again. Your data stays.' : 'It may fix the update that failed.'}
        </Bar>
        {dialog}
      </>
    );
  }
  if (failure) {
    const shown = Object.values(kinds).filter((kind) => !kind.isHidden);
    /** Such as `items`. */
    const what = shown.length === 1 && shown[0] ? shown[0].many.toLowerCase() : 'data';
    return (
      <>
        <Bar tone="problem" title="The update didn’t work" buttons={<><Button look="dark" onClick={tryAgain}>Try again</Button>{screen !== 'backup' && <Button look="dark" onClick={() => go('backup')}>Back up</Button>}</>}>
          Your data is safe, and is back as it was. You don’t need to do anything. You can look at your {what} and back up, and editing will return when a fixed version arrives.
          <span style={{ display: 'block', marginTop: 6 }}>Why: {failure.reason}</span>
        </Bar>
        {dialog}
      </>
    );
  }
  if (update.stage === 'downloading' && update.isSlow) {
    return (
      <>
        <Bar tone="warning" title="A new version is slow to arrive" buttons={<Button look="dark" onClick={updates.reopen}>Try again now</Button>}>
          {update.hasReopened ? 'Close the app fully, by swiping it away in the app switcher, then open it again.' : 'The app will try again by itself.'} Your data stays.
        </Bar>
        {dialog}
      </>
    );
  }
  return <>{drive && <DriveMessages drive={drive} />}{dialog}</>;
}

const NOBODY = createStore<UnfinishedPerson[]>([]);
const NO_LINKS = createStore<UnfinishedLink[]>([]);
/** Somebody the user blocked or removed, if Google hasn't done it yet. */
function useShutOut(drive: Drive): { who: string; want: 'blocked' | 'gone' } | null {
  const all = [...useStore(drive.showing?.unfinished ?? NOBODY).map(({ email, want }) => ({ who: email, want })), ...useStore(drive.links?.unfinished ?? NO_LINKS).map(({ name, want }) => ({ who: name, want }))];
  for (const { who, want } of all) if (want !== 'look') return { who, want };
  return null;
}

function DriveMessages({ drive }: { drive: Drive }) {
  const { wasInterrupted, needsUser, problem, isFull, isNearlyFull, step, newer } = useStore(drive.state);
  const { real, clock } = useCore();
  const { backup } = useStore(real);
  const { by, isHidden } = useClock();
  const isReal = useWorkspace().mode === 'real';
  const { screen } = useRoute();
  const syncing = useSyncing(drive);
  const shutOut = useShutOut(drive);
  if (isReal && shutOut && screen !== 'people') {
    return <Bar tone="warning" title={`${shutOut.who} may still be able to look`} buttons={<Button look="dark" onClick={() => go('people')}>See more</Button>}>{shutOut.want === 'blocked' ? 'Blocking' : 'Removing'} them isn’t finished. It carries on by itself once Google can be reached.</Bar>;
  }
  // The Backup screen says so itself.
  if ((isFull || isNearlyFull) && screen !== 'backup') {
    return (
      <Bar tone={isFull ? 'problem' : 'warning'} title={isFull ? 'Your Google Drive is full' : 'Your Google Drive is nearly full'} buttons={<Button look="dark" onClick={() => go('backup')}>See more</Button>}>
        {isFull ? 'New backups can’t be saved there. Your data is safe on this device.' : 'Once it’s full, backups there stop.'}
      </Bar>
    );
  }
  // It can take a while, and it goes on only while the app is open.
  if (step?.mayLeave && screen !== 'backup') return <Bar tone="plain" title="Backing up" buttons={null}>{step.text}</Bar>;
  if (syncing?.isOn && screen !== 'sync') {
    const { status: { stage, device }, questions } = syncing;
    const see = <Button look="dark" onClick={() => go('sync')}>{questions.length > 0 ? 'Choose' : 'See more'}</Button>;
    // A lapsed sign-in has its own pop-up, and the sign at the top says the rest.
    const why = stage === 'passphrase' ? `${device ? `Your ${device}` : 'Another device'} has a new passphrase. Type it here to go on.` : stage === 'update' ? 'Another device has a newer version of the app. Update this one.'
      : stage === 'account' ? 'You’re signed in to another Google account.' : stage === 'lost' ? 'It has to be turned on again here.' : stage === 'problem' ? 'Your data is safe on this device.' : null;
    if (why) return <Bar tone="warning" title="Syncing needs you" buttons={see}>{why}</Bar>;
    if (questions.length > 0) return <Bar tone="warning" title="Two devices don’t agree" buttons={see}>{questions.length === 1 ? 'Something was changed on both. Choose which is right.' : `${questions.length} things were changed on both. Choose which is right.`}</Bar>;
  }
  // Setup and the Syncing screen say so themselves, with how to fix it.
  if (isReal && syncing?.isOn && by !== 0 && !isHidden && !['sync', 'setup'].includes(screen)) {
    return (
      <Bar tone="warning" title={`This device’s clock is ${sayClockError(by)}`} buttons={<><Button look="dark" onClick={() => go('sync')}>How to fix it</Button><Button look="dark" onClick={() => clock?.hide()}>Not now</Button></>}>
        When devices change the same thing, the wrong change could win.
      </Bar>
    );
  }
  if (wasInterrupted && !needsUser && !problem) return <Bar tone="warning" title="Your backup was interrupted" buttons={null}>The app is making it again in Google Drive by itself. The last good one is still there.</Bar>;
  if (newer && isReal && !['restore', 'sync', 'setup', 'passphrase'].includes(screen)) {
    const isChangedSince = (backup.lastChangeAt ?? 0) > newer.madeAt;
    const whose = newer.device ? `Your ${newer.device}` : 'Another device';
    return (
      <Bar tone="warning" title={isChangedSince ? `${whose} has a backup you haven’t seen` : `${whose} has a newer backup`} buttons={<><Button look="dark" onClick={() => go('restore', newer.id)}>Look at it</Button><Button look="dark" onClick={() => void drive.hideNewer(newer.madeAt)}>Ignore</Button></>}>
        From {formatMoment(newer.madeAt)}. {isChangedSince ? 'You’ve changed something here since, and using the backup would lose that.' : 'Using it replaces what’s here.'} You see what would change first.{syncing && ' To join the two instead, turn on syncing.'}
      </Bar>
    );
  }
  if (isReal && syncing?.status.isOffered && !syncing.status.isStarting && !['sync', 'backup', 'setup', 'passphrase'].includes(screen)) {
    return (
      <Bar tone="plain" title="Syncing is off on this device" buttons={<><Button look="dark" onClick={() => go('sync')}>Turn on</Button><Button look="dark" onClick={() => void drive.hideSyncOffer()}>Not now</Button></>}>
        What you change here stays here. To share it with your other devices, turn syncing on here and on each of them.
      </Bar>
    );
  }
  return null;
}

function DemoBar() {
  const { leaveDemo, enterDemo } = useCore();
  return (
    <Bar tone="demo" title="Demo" buttons={<><Button look="dark" onClick={() => whenFree(() => { enterDemo(); go(''); })}>Reset</Button><Button look="dark" onClick={() => whenFree(() => { leaveDemo(); go(''); })}>Leave demo</Button></>}>
      Nothing here is real
    </Bar>
  );
}

function Bar({ tone, title, buttons, children }: { tone: 'problem' | 'warning' | 'demo' | 'plain'; title: string; buttons: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.strip} data-tone={tone} role={tone === 'problem' ? 'alert' : 'status'}>
      <div><strong>{title}</strong>{children}</div>
      <div className={styles.buttons}>{buttons}</div>
    </div>
  );
}
