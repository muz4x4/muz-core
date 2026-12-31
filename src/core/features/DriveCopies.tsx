import { useCallback, useEffect, useState } from 'react';
import { sayCounts } from '../domain';
import type { Drive, DriveCopy } from '../services';
import { Button, capitalise, formatDay, formatMoment, formatSize, Message, Note, Row, Rows, SectionTitle } from '../ui';
import { DriveSignIn } from './DrivePanel';
import { useCore, useStore } from './hooks';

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
      {canLook && found && found.backups.length > 0 && <Note>Each device keeps up to 7 recent ones, and the last one of each month for a year. The rest go to the bin in your Google Drive for 30 days.</Note>}
      {canLook && found && <CopyGroups hasDates copies={found.backups} isWorking={isWorking} onChoose={(copy) => onChoose(copy, false)} />}
      {canLook && found && found.rollbacks.length > 0 && (
        <>
          <SectionTitle>Rollback copies in Google Drive</SectionTitle>
          <Note>Made before an update changed how data is saved. Going back loses anything newer. Each device keeps its last two.</Note>
          <CopyGroups copies={found.rollbacks} isWorking={isWorking} onChoose={(copy) => onChoose(copy, true)} />
        </>
      )}
    </>
  );
}

function CopyRows({ copies, isWorking, hasDates = false, onChoose }: CopyProps) {
  const { kinds } = useCore();
  if (copies.length === 0) return null;
  const minuteOf = ({ madeAt }: DriveCopy) => Math.floor(madeAt / 60_000);
  /** Two made in one minute would otherwise look the same. */
  const nameOf = (copy: DriveCopy) => capitalise(formatMoment(copy.madeAt, undefined, copies.some((other) => other !== copy && minuteOf(other) === minuteOf(copy))));
  const detailOf = ({ device, isFromHere, counts, isSameAsHere, restoredAt, size }: DriveCopy) => [
    !isFromHere && (device || 'Another device'), counts && sayCounts(counts, kinds), formatSize(size),
    isSameAsHere ? 'Same as this device now' : restoredAt !== null && `Just before you restored ${formatMoment(restoredAt)}`,
  ].filter(Boolean).join(' · ');
  /** Most have no date, because they go when newer ones need their place. */
  const stayOf = ({ keptUntil, isNewest }: DriveCopy) => (isNewest ? 'The newest, so it stays' : keptUntil !== null ? `Kept until ${formatDay(keptUntil)}` : 'Kept until newer ones need its place');
  return <Rows>{copies.map((copy) => <Row key={copy.id} title={nameOf(copy)} detail={<>{detailOf(copy)}<span style={{ display: 'block' }}>{hasDates && stayOf(copy)}</span></>} onClick={() => { if (!isWorking) onChoose(copy); }} />)}</Rows>;
}

/** This device's own come first, because the others may hold different data. */
function CopyGroups({ copies, ...props }: CopyProps) {
  const [own, others] = [copies.filter(({ isFromHere }) => isFromHere), copies.filter(({ isFromHere }) => !isFromHere)];
  return (
    <>
      {own.length > 0 && <GroupTitle>From this device</GroupTitle>}
      <CopyRows {...props} copies={own} />
      {others.length > 0 && <GroupTitle>From other devices</GroupTitle>}
      <CopyRows {...props} copies={others} />
    </>
  );
}

interface CopyProps {
  copies: DriveCopy[];
  isWorking: boolean;
  /** Whether to say how long each one stays. */
  hasDates?: boolean;
  onChoose(copy: DriveCopy): void;
}
const GroupTitle = ({ children }: { children: string }) => <h3 style={{ fontSize: 16 }}>{children}</h3>;
