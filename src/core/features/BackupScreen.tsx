import { useState, type ReactNode } from 'react';
import { backupsToOffer, daysAgo } from '../domain';
import type { Drive, DriveCopy } from '../services';
import { Button, capitalise, Card, formatMoment, Light, Message, More, Note, Page, plural, Row, Rows, ScreenHeader, SectionTitle } from '../ui';
import { sayWhatIsIn, useDriveList } from './DriveCopies';
import { DriveAbout, DriveConnect, DriveDisconnect, DriveNow } from './DrivePanel';
import { HowBackupsWork } from './Help';
import { useCore, useNow, useRollbackCopy, useStore, useWorkspace } from './hooks';
import { go, goBack, whenFree } from './router';
import { useBackupStatus } from './TopBar';
import { useFileBackup } from './useFileBackup';

/**
 * First whether the data is safe, one button, and the backups most likely to be wanted. Everything else is behind More
 * options, on the same screen. A warning never is.
 */
export function BackupScreen() {
  const { drive } = useCore();
  const isReal = useWorkspace().mode === 'real';
  return (
    <>
      <ScreenHeader title="Backup" onBack={goBack} />
      <Page>
        {!isReal ? <NotYours what="Backup" />
          : drive ? <WithOrWithoutDrive drive={drive} /> : <ToFiles drive={null} />}
      </Page>
    </>
  );
}

/** In place of whatever works only with the user's own data, in the demo and while they look at another person's. */
export function NotYours({ what }: { what: 'Backup' | 'Restore' | 'Syncing' | 'Showing it to others' }) {
  const { drive, leaveDemo, leaveLooking } = useCore();
  const isOn = drive?.state.get().isOn;
  if (useWorkspace().mode === 'looking') {
    return (
      <>
        <Message tone="plain"><strong>You’re looking at someone else’s data.</strong> {what} works only with your own.</Message>
        <Button onClick={() => whenFree(leaveLooking)}>Go to your own</Button>
      </>
    );
  }
  return (
    <>
      <Message tone="plain">
        <strong>You’re in the demo.</strong> {what} works only with your own data, so {what === 'Syncing' ? 'nothing here goes to your other devices' : what === 'Showing it to others' ? 'nobody sees what is here' : 'your backups don’t show here'}.{isOn && ' Your own data still backs up to Google Drive by itself.'}
      </Message>
      <Button onClick={() => whenFree(leaveDemo)}>Leave the demo</Button>
    </>
  );
}

const WithOrWithoutDrive = ({ drive }: { drive: Drive }) => (useStore(drive.state).isOn ? <ToDrive drive={drive} /> : <ToFiles drive={drive} />);

function ToDrive({ drive }: { drive: Drive }) {
  const { failure } = useCore();
  const { backup } = useBackupStatus();
  const { isBackedUp, lastBackupAt, waiting, step, problem } = useStore(drive.state);
  const list = useDriveList(drive);
  const isGoing = list.pass === 'ready' && step === null && problem === null;
  const detail = isBackedUp && lastBackupAt !== null ? `${capitalise(formatMoment(lastBackupAt))}, in Google Drive. New changes go there by themselves.`
    : waiting > 0 ? `${plural(waiting, 'attached file')} still to go to Google Drive. The rest of your data is there already.`
      : isGoing && backup.firstUnsavedChangeAt !== null ? 'They go to Google Drive by themselves, about 20 seconds after your last change.' : null;
  const others = list.found?.backups.some(({ isFromHere }) => !isFromHere);
  return (
    <>
      <BackupState detail={detail} />
      <DriveNow drive={drive} pass={list.pass} />
      {!failure && <><SectionTitle>Restore</SectionTitle><Offered {...list} /></>}
      <MoreOptions
        restore={<>
          <Row title="All backups" detail={list.found ? `${list.found.backups.length}, from this device${others ? ' and your others' : ''}` : 'From this device and your others'} onClick={() => go('restore', 'all')} />
          <Row title="A file you saved" detail="Made with Back up to a file" onClick={() => go('restore', 'file')} />
        </>}
        rollbacksInDrive={list.found?.rollbacks.length ?? null}
        backUp={<><BackupButton look="raised" /><Note>To keep somewhere else, such as iCloud Drive.</Note></>}
        drive={<><SectionTitle>Google Drive</SectionTitle><DriveAbout drive={drive} /></>}
        end={<DriveDisconnect drive={drive} />}
      />
    </>
  );
}

/** The few that are most likely to be wanted. Each opens a look at what it would change. */
function Offered({ pass, found, problem, lookAgain }: ReturnType<typeof useDriveList>) {
  const { kinds } = useCore();
  const now = useNow(60_000);
  if (pass !== 'ready') return <Note>Your backups in Google Drive show here once it’s connected again.</Note>;
  const failed = problem && <><Message tone="problem">{problem}</Message><Button look="raised" onClick={lookAgain}>Look again</Button></>;
  if (!found) return failed || <Note>Looking in Google Drive…</Note>;
  const offered = backupsToOffer(found.backups, now);
  if (offered.length === 0) return failed || <Note>There’s no backup to go back to yet.</Note>;
  const agoOf = ({ madeAt }: DriveCopy) => {
    const days = daysAgo(madeAt, now);
    return days > 1 ? `${days} days ago` : null;
  };
  const detailOf = (copy: DriveCopy) => [
    !copy.isFromHere && (copy.device || 'Another device'), ...sayWhatIsIn(copy, kinds), copy.waiting > 0 && `${plural(copy.waiting, 'file')} not sent yet`,
    copy.isSameAsHere ? 'Same as this device now' : copy.restoredAt !== null ? `You restored ${formatMoment(copy.restoredAt)}, after this` : agoOf(copy) ?? (copy.isFromHere && 'Before your last changes'),
  ].filter(Boolean).join(' · ');
  return <>{failed}<Rows>{offered.map((copy) => <Row key={copy.id} title={capitalise(formatMoment(copy.madeAt))} detail={detailOf(copy)} onClick={() => go('restore', copy.id)} />)}</Rows></>;
}

/** For an app without Google Drive, and a user who hasn't connected it. It never presses them to. */
function ToFiles({ drive }: { drive: Drive | null }) {
  const { failure } = useCore();
  const { backup } = useBackupStatus();
  const isFirst = drive !== null && backup.lastBackupAt === null;
  return (
    <>
      <BackupState detail={null} />
      {isFirst ? <DriveConnect drive={drive}><BackupButton look="raised" label="Back up to a file instead" /></DriveConnect> : (
        <>
          <BackupButton look={backup.firstUnsavedChangeAt === null ? 'raised' : 'primary'} label="Back up now" />
          <Note>Saves a file. Keep it somewhere other than this device, such as iCloud Drive.</Note>
        </>
      )}
      {!failure && (
        <>
          <SectionTitle>Restore</SectionTitle>
          <Rows>{isFirst ? <Row title="Restore a backup" detail="From Google Drive or a file you saved" onClick={() => go('restore')} />
            : <Row title="A file you saved" detail="Made with Back up now" onClick={() => go('restore', 'file')} />}</Rows>
        </>
      )}
      <MoreOptions
        restore={drive && !isFirst && <Row title="Backups in Google Drive" detail="You sign in to Google to see them" onClick={() => go('restore', 'all')} />}
        rollbacksInDrive={0}
        drive={drive && !isFirst && <><SectionTitle>Google Drive</SectionTitle><DriveConnect drive={drive} /></>}
      />
    </>
  );
}

function MoreOptions({ restore, rollbacksInDrive, backUp, drive, end }: { restore?: ReactNode; /** Null when that isn't known. */ rollbacksInDrive: number | null; backUp?: ReactNode; drive?: ReactNode; end?: ReactNode }) {
  const { backups, failure } = useCore();
  const hasPassphrase = useStore(backups.hasPassphrase);
  const hasRollback = useRollbackCopy() !== null || rollbacksInDrive !== 0;
  return (
    <More isCentred name="options" label="More options" openLabel="Fewer options">
      {!failure && (restore || hasRollback) && (
        <>
          <SectionTitle>More ways to restore</SectionTitle>
          <Rows>{restore}{hasRollback && <Row title="Rollback copies" detail="Made before an update changed how data is saved" onClick={() => go('restore', 'rollbacks')} />}</Rows>
        </>
      )}
      {backUp && <><SectionTitle>More ways to back up</SectionTitle>{backUp}</>}
      {drive}
      {(backups.isEncrypted || end) && (
        <Rows>
          {backups.isEncrypted && <Row title="Passphrase" detail={`${hasPassphrase ? 'Set' : 'Not set yet'}. A lost passphrase can’t be recovered`} onClick={() => go('passphrase')} />}
          {end}
        </Rows>
      )}
      <More name="how" label="How backups work" openLabel="How backups work"><HowBackupsWork /></More>
    </More>
  );
}

function BackupState({ detail }: { detail: string | null }) {
  const { backup, colour } = useBackupStatus();
  const title = backup.firstUnsavedChangeAt !== null ? `${plural(backup.unsavedChanges, 'change')} not backed up` : backup.lastBackupAt === null ? 'Nothing to back up yet' : 'Everything is backed up';
  return (
    <Card>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}><Light colour={colour} /><h2 style={{ fontSize: 19 }}>{title}</h2></div>
      <p style={{ marginTop: 8, color: 'var(--muted)' }}>{detail ?? (backup.lastBackupAt === null ? 'No backup has been made.' : `Last backup: ${formatMoment(backup.lastBackupAt)}`)}</p>
    </Card>
  );
}

/** The one button that makes a backup file. Without a passphrase it asks for that first. */
export function BackupButton({ look = 'primary', label = 'Back up to a file' }: { look?: 'primary' | 'raised'; label?: string }) {
  const { canPrepare, isReady, problem, share } = useFileBackup();
  const [isSharing, setIsSharing] = useState(false);
  if (!canPrepare) return <Button look={look} onClick={() => go('passphrase')}>{label === 'Back up to a file' ? 'Choose a passphrase first' : label}</Button>;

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
      {/* Marked busy, so the screen never leaves for Google by itself under the share sheet. */}
      <Button look={look} aria-busy={isSharing} disabled={!isReady || isSharing} onClick={() => void backUp()}>{isSharing ? 'Backing up…' : isReady || problem ? label : 'Getting it ready…'}</Button>
      {problem && <Message tone="problem">{problem}</Message>}
    </>
  );
}
