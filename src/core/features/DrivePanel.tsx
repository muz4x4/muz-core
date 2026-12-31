import { useEffect, useState } from 'react';
import type { Drive } from '../services';
import { Button, Card, Dialog, formatMoment, formatSize, Message, Note, plural, Row } from '../ui';
import { useCore, useStore } from './hooks';
import { whenFree } from './router';

/** Shows how far a job has got, in the place of the button that started it. */
export function DriveProgress({ drive }: { drive: Drive }) {
  const { step } = useStore(drive.state);
  if (!step) return null;
  return (
    <Card>
      <div aria-busy="true" role="status" style={{ display: 'grid', gap: 8 }}>
        <strong>{step.text}…</strong>
        <progress aria-label={step.text} value={step.fraction} max={1} style={{ width: '100%', accentColor: 'var(--up)' }} />
        <Note>{step.mayLeave ? 'You can go on using the app. If you leave it, this carries on when you come back.' : 'Don’t leave the app.'}</Note>
      </div>
    </Card>
  );
}

/** For a screen where a failed sign-in could otherwise pass without a word. */
export function DriveProblem({ drive }: { drive: Drive }) {
  const { problem } = useStore(drive.state);
  return problem && <Message tone="problem">{problem}</Message>;
}

export type DrivePass = 'ready' | 'trying' | 'offline' | 'ask';
/** How often it looks for a connection. */
const TRY_AGAIN = 20_000;
/**
 * For a screen that can't do without Google. A pass that has run out is renewed by itself, and without a connection it
 * tries again. `isScreenFree` is as for `reconnect`. `DrivePassNeeded` shows what it gives back.
 */
export function useDrivePass(drive: Drive, isScreenFree = false): DrivePass {
  const { isOn, hasPass, needsUser } = useStore(drive.state);
  const [end, setEnd] = useState<DrivePass>('trying');
  const isMissing = isOn && !hasPass;
  useEffect(() => {
    if (!isMissing) return;
    let isCurrent = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = async (isAgain: boolean) => {
      const next = await drive.reconnect({ isAgain, isScreenFree }).catch(() => 'ask' as const);
      if (!isCurrent) return;
      setEnd(next === 'leaving' ? 'trying' : next);
      // The page is about to go. If it never does, only the user can help.
      if (next === 'leaving') timer = setTimeout(() => setEnd('ask'), TRY_AGAIN);
      if (next === 'offline') timer = setTimeout(() => void attempt(true), TRY_AGAIN);
    };
    void attempt(false);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [drive, isMissing, isScreenFree]);
  if (hasPass) return 'ready';
  if (!isOn || needsUser) return 'ask';
  return end === 'ready' ? 'trying' : end;
}

/** In place of what needs Google. `why` says what a tap brings back. */
export function DrivePassNeeded({ drive, pass, why }: { drive: Drive; pass: DrivePass; why: string }) {
  if (pass === 'ready') return null;
  if (pass === 'trying') return <Message tone="plain">Reconnecting to Google Drive…</Message>;
  return (
    <>
      <Note>{pass === 'offline' ? 'There’s no connection to Google Drive. This tries again by itself.' : `Your Google sign-in has run out. ${why}`}</Note>
      <DriveSignIn drive={drive} />
    </>
  );
}

/** On every screen that needs Google, so the user never has to look for it. Google sends them back to the same screen. */
export function DriveSignIn({ drive, label = 'Reconnect Google Drive' }: { drive: Drive; label?: string }) {
  const { problem } = useStore(drive.state);
  const [isLeaving, setIsLeaving] = useState(false);
  async function signIn(): Promise<void> {
    setIsLeaving(true);
    if ((await drive.signIn()) !== null) setIsLeaving(false);
  }
  return (
    <>
      {problem && <Message tone="problem">{problem}</Message>}
      <Button look="raised" disabled={isLeaving} onClick={() => whenFree(() => void signIn())}>{isLeaving ? 'Opening Google…' : label}</Button>
    </>
  );
}

/** Google Drive on the Backup screen: connecting it, how it is going, and a backup now. */
export function DrivePanel({ drive }: { drive: Drive }) {
  const { backups, config } = useCore();
  const { isOn, email, step, problem, needsUser, isBackedUp, lastBackupAt, space, isNearlyFull, waiting } = useStore(drive.state);
  const hasPassphrase = useStore(backups.hasPassphrase);
  const canLock = hasPassphrase || !backups.isEncrypted;
  const [isStarting, setIsStarting] = useState(false);

  if (!isOn) {
    return (
      <Card>
        <div style={{ display: 'grid', gap: 12 }}>
          <h2 style={{ fontSize: 19 }}>Back up by itself to Google Drive</h2>
          <p>About 20 seconds after you change something, the app puts a locked copy in your own Google Drive. It can see only the files that Muz’s apps made there.</p>
          {canLock ? <DriveSignIn drive={drive} label="Connect Google Drive" /> : <Note>Choose a passphrase below first.</Note>}
        </div>
      </Card>
    );
  }

  async function backUp(): Promise<void> {
    setIsStarting(true);
    try {
      await drive.backUpNow();
    } finally {
      setIsStarting(false);
    }
  }
  return (
    <>
      <Card>
        <h2 style={{ fontSize: 19 }}>Google Drive</h2>
        <p style={{ marginTop: 8, color: 'var(--muted)', overflowWrap: 'anywhere' }}>
          {email ? `Connected as ${email}. ` : ''}{lastBackupAt === null ? 'No backup there from this device yet.' : `Last backup from this device: ${formatMoment(lastBackupAt)}.`} {isBackedUp ? 'Everything here is in it.' : needsUser ? '' : 'It backs up by itself.'}
        </p>
        {waiting > 0 && !step && (
          <p style={{ marginTop: 8, color: 'var(--muted)' }}>{plural(waiting, 'attached file')} still to go there. The rest of your data is there already.</p>
        )}
        {space && (
          <p style={{ marginTop: 8, color: 'var(--muted)' }}>
            {config.appName} takes up {formatSize(space.own)} there. {space.left === null || space.limit === null ? 'Your Google Drive has no limit of its own.' : `Your Google Drive has ${formatSize(space.left)} free of ${formatSize(space.limit)}.`}
          </p>
        )}
      </Card>
      {isNearlyFull && <NearlyFull drive={drive} />}
      {step ? <DriveProgress drive={drive} /> : needsUser ? <DriveSignIn drive={drive} /> : (
        <>
          {problem && <Message tone="problem">{problem}</Message>}
          {canLock && <Button disabled={isStarting} onClick={() => whenFree(() => void backUp())}>{isStarting ? 'Starting…' : 'Back up to Google Drive'}</Button>}
        </>
      )}
    </>
  );
}

/** A full Drive stops the backups, so this comes while there is still time. */
function NearlyFull({ drive }: { drive: Drive }) {
  const { space } = useStore(drive.state);
  return (
    <Message tone="warning">
      <strong>Your Google Drive is nearly full.</strong> It has {formatSize(space?.left ?? 0)} free. Once it’s full, backups there stop. Free some space in Google Drive, Gmail or Google Photos, which share it.
      <Button look="link" onClick={() => void drive.hideSpaceWarning()}>Hide this for 30 days</Button>
    </Message>
  );
}

/** A row at the end of the screen, away from the buttons that back up. Nothing shows until Drive is connected. */
export function DriveDisconnect({ drive }: { drive: Drive }) {
  const { isOn, step } = useStore(drive.state);
  const [isAsking, setIsAsking] = useState(false);
  if (!isOn) return null;
  return (
    <>
      <Row title="Disconnect Google Drive" detail="What is in your Drive stays there" onClick={() => { if (!step) setIsAsking(true); }} />
      {isAsking && (
        <Dialog label="Disconnect Google Drive?">
          <p>This device stops backing up there. The backups already in your Drive stay.</p>
          <Button look="danger" onClick={() => void drive.disconnect().then(() => setIsAsking(false))}>Disconnect</Button>
          <Button look="link" onClick={() => setIsAsking(false)}>Cancel</Button>
        </Dialog>
      )}
    </>
  );
}
