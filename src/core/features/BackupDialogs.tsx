import { shouldRemind } from '../domain';
import type { Drive } from '../services';
import { Button, Dialog, formatMoment, plural } from '../ui';
import { DriveSignIn } from './DrivePanel';
import { useCore, useNow, useStore, useWorkspace } from './hooks';
import { go, useRoute } from './router';
import { useSyncing } from './SyncParts';
import { useFileBackup } from './useFileBackup';

/** The questions about backups that can come up on any screen. Only one shows at a time. */
export function BackupDialogs() {
  const { backups, damage, drive } = useCore();
  const unfinished = useStore(backups.unfinished);
  const wasInterrupted = useStore(backups.wasInterrupted);
  const isDamaged = useStore(damage) !== null;
  if (useWorkspace().mode !== 'real' || isDamaged) return null;
  if (unfinished) return wasInterrupted ? <Interrupted /> : <DidItSave fileName={unfinished.fileName} missing={unfinished.missing ?? 0} />;
  return drive ? <SignInAgain drive={drive} /> : <Overdue />;
}

/** The app can't see the user's files, so only their yes turns the light green. */
function DidItSave({ fileName, missing }: { fileName: string; missing: number }) {
  const { backups, real } = useCore();
  const { isReady, share } = useFileBackup();
  return (
    <Dialog label="Did it save?">
      <p>The app can’t see whether the file was saved, so check that you chose a place for it.</p>
      <p style={{ color: 'var(--muted)', overflowWrap: 'anywhere' }}>{fileName}</p>
      {missing > 0 && <p>{plural(missing, 'attached file')} {missing === 1 ? 'isn’t' : 'aren’t'} in it, because this device doesn’t have {missing === 1 ? 'it' : 'them'}. So it doesn’t count as a full backup, and the light stays as it is.</p>}
      <Button onClick={() => void backups.confirm(real)}>Yes, it saved</Button>
      <Button look="raised" disabled={!isReady} onClick={() => void share()}>No, try again</Button>
      <Button look="link" onClick={() => void backups.drop()}>Leave it for now</Button>
    </Dialog>
  );
}

/** Makes the whole backup again, because a new one is safer than guessing what became of the old one. */
function Interrupted() {
  const { backups, real } = useCore();
  const { isReady, share } = useFileBackup();
  return (
    <Dialog label="Your backup was interrupted">
      <p>The app closed before you said whether the file saved, so it isn’t counted. A new one is {isReady ? 'ready' : 'being made'}.</p>
      <Button disabled={!isReady} onClick={() => void share()}>Finish backup</Button>
      <Button look="raised" onClick={() => void backups.confirm(real)}>The first one did save</Button>
      <Button look="link" onClick={() => void backups.drop()}>Leave it for now</Button>
    </Dialog>
  );
}

/** Google's sign-in lapses. A sign on another screen is easy to miss, so this asks, and never holds up a new version. */
function SignInAgain({ drive }: { drive: Drive }) {
  const { updates } = useCore();
  const { shouldRemind: isWanted } = useStore(drive.state);
  const isSynced = useSyncing(drive)?.isOn;
  const draft = useStore(useWorkspace().draft);
  const isUpdating = useStore(updates.state).stage === 'ready';
  const { screen } = useRoute();
  if (!isWanted) return <Overdue />;
  // These have their own button, or something half done.
  if (draft || isUpdating || ['backup', 'restore', 'passphrase', 'setup', 'sync'].includes(screen)) return null;
  return (
    <Dialog label="Sign in to Google" mayClose>
      <p>This device isn’t backing up to Google Drive{isSynced && ' or syncing'}, because Google wants you to sign in again. Your data is safe on this device.</p>
      <DriveSignIn drive={drive} />
      <Button look="link" onClick={() => void drive.snooze()}>Remind me tomorrow</Button>
    </Dialog>
  );
}

/** Once a day while a backup is overdue. It must be answered, so it can't be missed. */
function Overdue() {
  const { real } = useCore();
  const { backup } = useStore(real);
  const { screen } = useRoute();
  const now = useNow(60_000);
  if (!shouldRemind(backup, now) || screen === 'backup' || screen === 'passphrase') return null;
  return (
    <Dialog label="Your backup is overdue" mayClose>
      <p>{plural(backup.unsavedChanges, 'change')} since {formatMoment(backup.firstUnsavedChangeAt ?? now)} {backup.unsavedChanges === 1 ? 'isn’t' : 'aren’t'} backed up. If you lose this device, you lose {backup.unsavedChanges === 1 ? 'it' : 'them'}.</p>
      <Button onClick={() => go('backup')}>Back up now</Button>
      <Button look="link" onClick={() => void real.snoozeBackupReminder()}>Remind me tomorrow</Button>
    </Dialog>
  );
}
