import { useEffect, useState, type ReactNode } from 'react';
import type { Drive } from '../services';
import { Button, Card, Dialog, formatMoment, formatSize, Message, Note, plural, Row, TickBox } from '../ui';
import { useCore, useStore } from './hooks';
import { go, whenFree } from './router';
import { useSyncing } from './SyncParts';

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
  const { problem } = useStore(drive.state);
  if (pass === 'ready') return null;
  if (pass === 'trying') return <Message tone="plain">Reconnecting to Google Drive…</Message>;
  return (
    <>
      <Note>{pass === 'offline' ? 'There’s no connection to Google Drive. This tries again by itself.' : `${problem ? '' : 'Your Google sign-in has run out. '}${why}`}</Note>
      <DriveSignIn drive={drive} />
    </>
  );
}

/** On every screen that needs Google, so the user never has to look for it. Google sends them back to the same screen. */
export function DriveSignIn({ drive, label = 'Reconnect Google Drive', look = 'raised', saysWhy = true }: { drive: Drive; label?: string; look?: 'primary' | 'raised' | 'dark'; /** False where the screen already says what went wrong. */ saysWhy?: boolean }) {
  const { problem } = useStore(drive.state);
  const [isLeaving, setIsLeaving] = useState(false);
  async function signIn(): Promise<void> {
    setIsLeaving(true);
    if ((await drive.signIn()) !== null) setIsLeaving(false);
  }
  return (
    <>
      {saysWhy && problem && <Message tone="problem">{problem}</Message>}
      <Button look={look} disabled={isLeaving} onClick={() => whenFree(() => void signIn())}>{isLeaving ? 'Opening Google…' : label}</Button>
    </>
  );
}

/** The way in, for a user who hasn't connected Google Drive. The passphrase comes first, because it locks what is sent. */
export function DriveConnect({ drive, children }: { drive: Drive; /** Another way to back up. */ children?: ReactNode }) {
  const { backups } = useCore();
  const canLock = useStore(backups.hasPassphrase) || !backups.isEncrypted;
  return (
    <Card>
      <div style={{ display: 'grid', gap: 12 }}>
        <h2 style={{ fontSize: 19 }}>Connect Google Drive</h2>
        <p>The app backs up by itself. It keeps a {backups.isEncrypted && 'locked '}copy in your own Google Drive, about 20 seconds after each change. It can see only the files that Muz’s apps made there. {canLock ? 'Now sign in to Google.' : 'You choose a passphrase, then sign in to Google.'}</p>
        {canLock ? <DriveSignIn look="primary" drive={drive} label="Connect Google Drive" /> : <><Button onClick={() => go('passphrase')}>Set up Google Drive</Button><HasOne /></>}
        {children}
      </div>
    </Card>
  );
}

/** Or a second device would be given a passphrase of its own first, and then asked for the other one. */
export const HasOne = () => <Button look="link" onClick={() => go('setup', 'back')}>I use this app on another device</Button>;

/** A backup to Google Drive now, or whatever is in the way of one. Every warning about Drive shows here, never behind a tap. */
export function DriveNow({ drive, pass }: { drive: Drive; pass: DrivePass }) {
  const { backups, real } = useCore();
  const { step, problem, isNearlyFull } = useStore(drive.state);
  const { backup } = useStore(real);
  const canLock = useStore(backups.hasPassphrase) || !backups.isEncrypted;
  const [isStarting, setIsStarting] = useState(false);

  async function backUp(): Promise<void> {
    setIsStarting(true);
    try {
      await drive.backUpNow();
    } finally {
      setIsStarting(false);
    }
  }
  const act = () => {
    if (step) return <DriveProgress drive={drive} />;
    if (!canLock) return <><Message tone="problem"><strong>Backups haven’t started.</strong> They need a passphrase first, so that nobody else can read them.</Message><Button onClick={() => go('passphrase')}>Choose a passphrase</Button></>;
    if (pass === 'ask') return <><Message tone="problem"><strong>Backups to Google Drive have stopped.</strong> {problem ?? 'Your Google sign-in has run out.'} Your data is safe on this device.</Message><DriveSignIn look="primary" saysWhy={false} drive={drive} /></>;
    if (pass !== 'ready') return <DrivePassNeeded drive={drive} pass={pass} why="" />;
    return (
      <>
        {problem && <Message tone="problem">{problem}</Message>}
        <Button look={backup.firstUnsavedChangeAt === null ? 'raised' : 'primary'} disabled={isStarting} onClick={() => whenFree(() => void backUp())}>{isStarting ? 'Starting…' : 'Back up now'}</Button>
      </>
    );
  };
  return <>{isNearlyFull && <NearlyFull drive={drive} />}{act()}</>;
}

/** Whose Google Drive it is, and how much room it has. */
export function DriveAbout({ drive }: { drive: Drive }) {
  const { config } = useCore();
  const { email, lastBackupAt, space } = useStore(drive.state);
  return (
    <Card>
      <div style={{ display: 'grid', gap: 8, color: 'var(--muted)', overflowWrap: 'anywhere' }}>
        <p>{email ? `Connected as ${email}. ` : ''}{lastBackupAt === null ? 'No backup there from this device yet.' : `Last backup from this device: ${formatMoment(lastBackupAt)}.`}</p>
        {space && <p>{config.appName} takes up {formatSize(space.own)} there. {space.left === null || space.limit === null ? 'Your Google Drive has no limit of its own.' : `Your Google Drive has ${formatSize(space.left)} free of ${formatSize(space.limit)}.`}</p>}
      </div>
    </Card>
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
  const syncing = useSyncing(drive);
  const [isAsking, setIsAsking] = useState(false);
  const [mayBin, setMayBin] = useState(false);
  const [isWorking, setIsWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!isOn) return null;
  const canBin = syncing?.isOn === true && !['lost', 'account'].includes(syncing.status.stage);

  async function disconnect(): Promise<void> {
    setIsWorking(true);
    const refusal = mayBin && canBin ? await syncing.sync.leave() : null;
    setProblem(refusal && `${refusal} Nothing was disconnected. Untick the box to disconnect anyway.`);
    if (refusal === null) {
      await drive.disconnect();
      setIsAsking(false);
    }
    setIsWorking(false);
  }
  return (
    <>
      <Row title="Disconnect Google Drive" detail="What is in your Drive stays there" onClick={() => { if (step) return; setMayBin(false); setProblem(null); setIsAsking(true); }} />
      {isAsking && (
        <Dialog label="Disconnect Google Drive?">
          <p>This device stops backing up{syncing?.isOn && ' and syncing'} there. The backups already in your Drive stay.</p>
          {syncing?.isOn && syncing.status.waiting > 0 && <Message tone="warning"><strong>{plural(syncing.status.waiting, 'change')} here never reached your other devices.</strong> {syncing.status.waiting === 1 ? 'It stays' : 'They stay'} on this device.</Message>}
          {canBin && <TickBox isTicked={mayBin} onChange={setMayBin}>Also bin what this device shared for syncing</TickBox>}
          {canBin && mayBin && <Message tone="warning"><strong>Open the app on your other devices first.</strong> Changes from here that they haven’t got yet won’t reach them. They keep what they have.</Message>}
          {problem && <Message tone="problem">{problem}</Message>}
          <Button look="danger" disabled={isWorking} onClick={() => void disconnect()}>{isWorking ? 'Disconnecting…' : 'Disconnect'}</Button>
          <Button look="link" disabled={isWorking} onClick={() => setIsAsking(false)}>Cancel</Button>
        </Dialog>
      )}
    </>
  );
}
