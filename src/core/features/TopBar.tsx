import { useEffect, useState } from 'react';
import { backupStatus } from '../domain';
import type { Drive, DriveLooking } from '../services';
import { Button, Dialog, Icon, IconButton, Light } from '../ui';
import styles from './bar.module.css';
import { useCore, useNow, useStore, useWorkspace } from './hooks';
import { currentRoute, go, useRoute } from './router';
import { saySync, useSyncing } from './SyncParts';

/** Opens a screen, unless it is open already. */
const open = (screen: string) => {
  if (currentRoute().screen !== screen) go(screen);
};

/** On every screen, always in the same order. The gear is always far right. */
export function TopBar({ about, settings }: { /** The names of the app's screens. */ about: string; settings: string }) {
  const { config, drive } = useCore();
  const { mode, whose } = useWorkspace();
  const isReal = mode === 'real';
  return (
    <div className={styles.bar}>
      <button type="button" className={styles.logo} aria-label={`About ${config.appName}, and Help`} onClick={() => open(about)}>
        <img src={`${import.meta.env.BASE_URL}${config.logo}`} alt="" /><span>{config.appName}</span>
      </button>
      <VersionButton />
      {isReal && <BackupLight />}
      {isReal && drive?.sync && <SyncSign drive={drive} />}
      {mode === 'looking' && whose && drive?.looking && <LookedSign key={whose} id={whose} drive={drive} looking={drive.looking} />}
      <span className={styles.gear}><IconButton icon="settings" label="Settings" onClick={() => open(settings)} /></span>
    </div>
  );
}

const COLOURS = { 'backed-up': 'green', due: 'yellow', overdue: 'red' } as const;
const WORDS = { 'backed-up': 'nothing to back up', due: 'changes not backed up', overdue: 'overdue' };

export function useBackupStatus() {
  const { backup } = useStore(useCore().real);
  const status = backupStatus(backup, useNow(60_000));
  return { backup, status, colour: COLOURS[status] };
}

function BackupLight() {
  const { status, colour } = useBackupStatus();
  return <button type="button" className={styles.pill} aria-label={`Backup: ${WORDS[status]}`} onClick={() => open('backup')}><Light colour={colour} />Backup</button>;
}

/** Nothing until the user has turned syncing on. On a phone only the sign shows, filled with yellow when it needs the user. The words are for a wider screen. */
function SyncSign({ drive }: { drive: Drive }) {
  const syncing = useSyncing(drive);
  const { screen } = useRoute();
  // Setup is about to ask, so it says nothing of being off.
  if (!syncing || (screen === 'setup' && syncing.status.stage === 'ready' && !syncing.status.isStarting)) return null;
  const sign = saySync(syncing);
  return <button type="button" className={`${styles.pill} ${styles.sync}`} data-look={sign.look} aria-label={sign.look === 'off' ? 'Syncing: off' : `Syncing: ${sign.words.toLowerCase()}`} onClick={() => open('sync')}><Icon name={sign.look === 'off' ? 'sync-off' : 'sync'} size={18} weight={2.5} /><span>{sign.words}</span></button>;
}

/** Long enough for a check that is only slow. */
const STALE_AFTER = 90_000;

/**
 * In place of the user's own signs while another person's data is open. An eye and the colour of their bar, so that it
 * isn't taken for the user's own syncing. A tap checks now.
 */
function LookedSign({ id, drive, looking }: { id: string; drive: Drive; looking: DriveLooking }) {
  const { owner, checkedAt, isOffline, problem } = useStore(looking.state);
  const google = useStore(drive.state);
  const byLink = useStore(looking.lists).some((one) => one.id === id && one.byLink);
  const [needsUser, hasPass] = [google.needsUser && !byLink, google.hasPass || byLink];
  const now = useNow(10_000);
  const [isAsking, setIsAsking] = useState(false);
  // What is on the device opens before it has been checked, so that can't say it is up to date.
  const isStale = checkedAt === null || now - checkedAt > Math.max(STALE_AFTER, 2 * (drive.sync?.every.get() ?? 0));
  const [look, words] = isAsking ? ['busy', 'Checking…'] : problem || needsUser ? ['problem', 'Can’t check'] : isOffline || (isStale && !hasPass) ? ['busy', 'Not connected'] : isStale ? ['busy', 'Checking…'] : ['good', 'Up to date'];
  async function ask(): Promise<void> {
    setIsAsking(true);
    await Promise.all([looking.check(id), new Promise((resolve) => setTimeout(resolve, SHOW_FOR))]);
    setIsAsking(false);
  }
  return <button type="button" className={`${styles.pill} ${styles.looked}`} data-look={look} aria-label={`${owner ? `${owner}’s` : 'Their'} data: ${words.toLowerCase()}. Check now`} onClick={() => { if (!isAsking) void ask(); }}><Icon name="eye" size={18} weight={2.5} /><span>{words}</span></button>;
}

/** Always in view, because tapping it is the way out of a stuck update. */
export function VersionButton() {
  const { version, updates } = useCore();
  const [isOpen, setIsOpen] = useState(false);
  const isReady = useStore(updates.state).stage === 'ready';
  return (
    <>
      <button type="button" className={`${styles.pill} ${styles.version}`} data-ready={isReady} aria-label={`Version ${version}${isReady ? '. A new version is ready' : ''}`} onClick={() => setIsOpen(true)}>v{version}</button>
      {isOpen && <UpdateDialog onClose={() => setIsOpen(false)} />}
    </>
  );
}

/** An answer can come at once. Held this long, "Checking…" is seen, so the tap doesn't look ignored. */
const SHOW_FOR = 600;
/** Longer than the app takes to give a second try at opening afresh. */
const STUCK_AFTER = 15_000;

/** `isStarted` is for a user who has already chosen to update. */
export function UpdateDialog({ isStarted = false, onClose }: { isStarted?: boolean; onClose(): void }) {
  const { version, updates, backups } = useCore();
  const update = useStore(updates.state);
  const { status } = useBackupStatus();
  const [step, setStep] = useState<'asking' | 'checking' | 'newest' | 'failed' | 'switching'>(isStarted ? 'switching' : 'asking');
  useEffect(() => { if (isStarted) updates.switchNow(); }, [isStarted, updates]);

  const [isStuck, setIsStuck] = useState(false);
  useEffect(() => {
    if (step !== 'switching') return;
    const timer = setTimeout(() => setIsStuck(true), STUCK_AFTER);
    return () => clearTimeout(timer);
  }, [step]);

  async function check(): Promise<void> {
    setStep('checking');
    const [result] = await Promise.all([updates.check(), new Promise((resolve) => setTimeout(resolve, SHOW_FOR))]);
    setStep(result === 'found' ? 'asking' : result);
  }
  function backUp(): void {
    onClose();
    open('backup');
  }

  const isReady = update.stage === 'ready';
  /** The app is about to reopen, so until then nothing new can be begun. */
  const isBusy = step === 'switching' && !isStuck;
  return (
    <Dialog label={isReady ? `Version ${update.version ?? ''} is ready`.replace('  ', ' ') : `Version ${version}`} mayClose>
      {isReady && status !== 'backed-up' && <p>Some changes aren’t backed up. Updating keeps your data, but a backup first is safer.</p>}
      {isReady && status === 'backed-up' && <p>The app reopens on the new version. Your data stays.</p>}
      {isStuck && <p role="status">This is taking too long. Close the app fully, by swiping it away in the app switcher, then open it again. Your data stays.</p>}
      {update.stage === 'downloading' && <p role="status">Getting the new version…{update.isSlow && ' It’s taking a while. If it doesn’t arrive, close the app fully, by swiping it away in the app switcher, then open it again. Your data stays.'}</p>}
      {update.stage === 'current' && <p role="status">{{ asking: 'New versions arrive by themselves.', checking: 'Checking…', newest: 'This is the newest version.', failed: 'The app couldn’t check. Try again when you’re online.', switching: 'Updating…' }[step]}</p>}
      {isReady && status !== 'backed-up' && !isBusy && <Button onClick={backUp}>{backups.unfinished.get() ? 'Finish the backup' : 'Back up first'}</Button>}
      {isReady && <Button look={status === 'backed-up' ? 'primary' : 'raised'} disabled={step === 'switching'} onClick={() => { setStep('switching'); updates.switchNow(); }}>{step === 'switching' ? 'Updating…' : 'Update now'}</Button>}
      {update.stage === 'current' && <Button disabled={step === 'checking'} onClick={() => void check()}>{step === 'checking' ? 'Checking…' : 'Check for a new version'}</Button>}
      {update.stage === 'downloading' && update.isSlow && <Button onClick={updates.reopen}>Try again now</Button>}
      {!isBusy && <Button look="link" onClick={onClose}>Close</Button>}
    </Dialog>
  );
}
