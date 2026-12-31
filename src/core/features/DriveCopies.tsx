import { useCallback, useEffect, useState } from 'react';
import type { Drive, DriveCopy } from '../services';
import { Button, capitalise, formatMoment, Message, Note, Row, Rows, SectionTitle } from '../ui';
import { DriveSignIn } from './DrivePanel';
import { useStore } from './hooks';

type Found = Awaited<ReturnType<Drive['list']>>;

/** The backups in Google Drive, to choose one to restore. */
export function DriveCopies({ drive, isWorking, onChoose }: { drive: Drive; isWorking: boolean; onChoose(copy: DriveCopy, isRollback: boolean): void }) {
  const { isOn, needsUser } = useStore(drive.state);
  const [found, setFound] = useState<Found | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const canLook = isOn && !needsUser;

  const load = useCallback(() => drive.list().then(
    (next) => { setFound(next); setProblem(null); },
    (error: unknown) => setProblem(error instanceof Error ? error.message : 'Google Drive couldn’t be read.'),
  ), [drive]);
  // Straight away, so the list is there when Google sends the user back.
  useEffect(() => { if (canLook) void load(); }, [canLook, load]);

  return (
    <>
      <SectionTitle>Google Drive</SectionTitle>
      {!canLook && <DriveSignIn drive={drive} label={isOn ? 'Sign in to Google' : 'Look in Google Drive'} />}
      {!isOn && <Note>You sign in to Google first. After that, this device also backs up there by itself.</Note>}
      {canLook && !found && !problem && <Message tone="plain">Looking in Google Drive…</Message>}
      {canLook && problem && <><Message tone="problem">{problem}</Message><Button look="raised" onClick={() => { setProblem(null); void load(); }}>Look again</Button></>}
      {canLook && found && found.backups.length === 0 && <Note>There are no backups from this app in Google Drive.</Note>}
      {canLook && found && <CopyRows copies={found.backups} isWorking={isWorking} onChoose={(copy) => onChoose(copy, false)} />}
      {canLook && found && found.rollbacks.length > 0 && (
        <>
          <SectionTitle>Rollback copies in Google Drive</SectionTitle>
          <Note>Made before an update changed how data is saved. Going back loses anything newer.</Note>
          <CopyRows copies={found.rollbacks} isWorking={isWorking} onChoose={(copy) => onChoose(copy, true)} />
        </>
      )}
    </>
  );
}

function CopyRows({ copies, isWorking, onChoose }: { copies: DriveCopy[]; isWorking: boolean; onChoose(copy: DriveCopy): void }) {
  if (copies.length === 0) return null;
  return <Rows>{copies.map((copy) => <Row key={copy.id} title={capitalise(formatMoment(copy.madeAt))} detail={`${copy.device || 'Another device'}${copy.isFromHere ? ', this device' : ''}`} onClick={() => { if (!isWorking) onChoose(copy); }} />)}</Rows>;
}
