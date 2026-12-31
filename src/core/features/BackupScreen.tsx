import { useState } from 'react';
import { Button, Card, formatMoment, Light, Message, Note, Page, plural, Row, Rows, ScreenHeader } from '../ui';
import { DriveDisconnect, DrivePanel } from './DrivePanel';
import { useCore, useStore, useWorkspace } from './hooks';
import { go, goBack } from './router';
import { useBackupStatus } from './TopBar';
import { useFileBackup } from './useFileBackup';

export function BackupScreen() {
  const { backups, drive, failure } = useCore();
  const isDemo = useWorkspace().mode === 'demo';
  const hasPassphrase = useStore(backups.hasPassphrase);
  return (
    <>
      <ScreenHeader title="Backup" onBack={goBack} />
      <Page>
        {isDemo ? <Note>The demo is never backed up. Leave the demo to back up your own data.</Note> : (
          <>
            <BackupState />
            {drive && <DrivePanel drive={drive} />}
            <BackupButton look={drive ? 'raised' : 'primary'} />
            <Rows>
              {!failure && <Row title="Restore" detail={drive ? 'From Google Drive, a file or a rollback copy' : 'From a file or a rollback copy'} onClick={() => go('restore')} />}
              {backups.isEncrypted && <Row title="Passphrase" detail={`${hasPassphrase ? 'Set' : 'Not set yet'}. A lost passphrase can’t be recovered`} onClick={() => go('passphrase')} />}
              {drive && <DriveDisconnect drive={drive} />}
            </Rows>
            <Note>A backup holds all your data. Keep a file somewhere other than this device, such as iCloud Drive.</Note>
          </>
        )}
      </Page>
    </>
  );
}

function BackupState() {
  const { backup, colour } = useBackupStatus();
  const title = backup.firstUnsavedChangeAt !== null ? `${plural(backup.unsavedChanges, 'change')} not backed up` : backup.lastBackupAt === null ? 'Nothing to back up yet' : 'Everything is backed up';
  return (
    <Card>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}><Light colour={colour} /><h2 style={{ fontSize: 19 }}>{title}</h2></div>
      <p style={{ marginTop: 8, color: 'var(--muted)' }}>{backup.lastBackupAt === null ? 'No backup has been made.' : `Last backup: ${formatMoment(backup.lastBackupAt)}`}</p>
    </Card>
  );
}

/** The one button that makes a backup. Without a passphrase it asks for that first. */
export function BackupButton({ look = 'primary' }: { look?: 'primary' | 'raised' }) {
  const { canPrepare, isReady, problem, share } = useFileBackup();
  const [isSharing, setIsSharing] = useState(false);
  if (!canPrepare) return <Button look={look} onClick={() => go('passphrase')}>Choose a passphrase first</Button>;

  async function backUp(): Promise<void> {
    setIsSharing(true);
    try {
      await share();
    } finally {
      setIsSharing(false);
    }
  }
  return (
    <>
      <Button look={look} disabled={!isReady || isSharing} onClick={() => void backUp()}>{isSharing ? 'Backing up…' : isReady || problem ? 'Back up to a file' : 'Getting it ready…'}</Button>
      {problem && <Message tone="problem">{problem}</Message>}
    </>
  );
}
