import { useCallback, useEffect, useRef, useState } from 'react';
import { sayCounts, type RecordKinds } from '../domain';
import type { Drive, DriveCopy } from '../services';
import { Button, capitalise, formatDay, formatMoment, formatSize, Message, More, Note, plural, Row, Rows, SectionTitle } from '../ui';
import { DrivePassNeeded, DriveSignIn, useDrivePass } from './DrivePanel';
import { HowBackupsWork } from './Help';
import { useCore, useStore } from './hooks';

/** How often an open list is brought up to date. */
const LOOK_AGAIN = 30_000;
/** After something went wrong, because looking again also clears the message about it. */
const LOOK_LATER = 2 * 60_000;
type Found = Awaited<ReturnType<Drive['list']>>;

/** The backups in Google Drive, read again by itself while the screen is open. `isPaused` while one of them is being opened. */
export function useDriveList(drive: Drive, isPaused = false) {
  const { lastBackupAt, step, problem: isFailing } = useStore(drive.state);
  const pass = useDrivePass(drive, true);
  const [found, setFound] = useState<Found | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [isLooking, setIsLooking] = useState(true);
  const canLook = pass === 'ready';

  const load = useCallback(() => drive.list().then(
    (next) => { setFound(next); setProblem(null); },
    (error: unknown) => setProblem(error instanceof Error ? error.message : 'Google Drive couldn’t be read.'),
  ).finally(() => setIsLooking(false)), [drive]);
  const again = useCallback(() => {
    setIsLooking(true);
    void load();
  }, [load]);
  // Straight away, so the list is there when Google sends the user back. And again once this device has made another.
  useEffect(() => { if (canLook) void load(); }, [canLook, load, lastBackupAt]);
  // Another device's can take a while to show. It never cuts in on something that is being sent.
  const isIdle = canLook && !isPaused && step === null;
  const wait = isFailing === null && problem === null ? LOOK_AGAIN : LOOK_LATER;
  useEffect(() => {
    if (!isIdle) return;
    const timer = setInterval(() => { if (!document.hidden) again(); }, wait);
    return () => clearInterval(timer);
  }, [isIdle, again, wait]);
  return { pass, found, problem, isLooking, lookAgain: () => { setProblem(null); again(); } };
}

/**
 * The backups in Google Drive, to choose one to restore. `wanted` is opened as soon as it's found. `show` leaves out what
 * the user didn't ask for: with `none`, only what is in the way of the wanted one shows.
 */
export function DriveCopies({ drive, show = 'both', isWorking, said, wanted = null, onChoose }: { drive: Drive; show?: 'both' | 'backups' | 'rollbacks' | 'none'; isWorking: boolean; said: Said; wanted?: string | null; onChoose(copy: DriveCopy | null, isRollback: boolean): void }) {
  const { isOn } = useStore(drive.state);
  const { pass, found, problem, isLooking, lookAgain } = useDriveList(drive, isWorking);
  const canLook = pass === 'ready';
  const [hasBackups, hasRollbacks] = [show === 'both' || show === 'backups', show === 'both' || show === 'rollbacks'];
  useEffect(() => {
    if (!canLook || !wanted || !found) return;
    const [copy, rollback] = [found.backups, found.rollbacks].map((copies) => copies.find(({ id }) => id === wanted));
    onChoose(copy ?? rollback ?? null, copy === undefined);
  }, [canLook, wanted, found, onChoose]);

  return (
    <>
      {show === 'both' && <SectionTitle>Google Drive</SectionTitle>}
      {isOn ? <DrivePassNeeded drive={drive} pass={pass} why={wanted ? 'Reconnect to open the backup you tapped.' : 'Reconnect to see your backups there.'} /> : <DriveSignIn drive={drive} label="Look in Google Drive" />}
      {!isOn && <Note>You sign in to Google first. After that, this device also backs up there by itself.</Note>}
      {canLook && !problem && (show === 'none' ? <Message tone="plain">Getting it and checking it…</Message> : !found && <Message tone="plain">Looking in Google Drive…</Message>)}
      {canLook && problem && <><Message tone="problem">{problem}</Message><Button look="raised" onClick={lookAgain}>Look again</Button></>}
      {canLook && found && hasBackups && found.backups.length === 0 && <Note>There are no backups from this app in Google Drive.</Note>}
      {canLook && found && hasBackups && found.backups.length > 0 && <More name="how" label="How backups work" openLabel="How backups work"><HowBackupsWork /></More>}
      {canLook && found && !problem && show !== 'none' && <Note>{isLooking ? 'Checking for newer backups…' : 'This list updates by itself. One from another device can take a minute to show.'}</Note>}
      {canLook && found && hasBackups && <CopyGroups hasDates copies={found.backups} isWorking={isWorking} said={said} onChoose={(copy) => onChoose(copy, false)} />}
      {canLook && found && hasRollbacks && found.rollbacks.length > 0 && (
        <>
          <SectionTitle>Rollback copies in Google Drive</SectionTitle>
          <Note>Made before an update changed how data is saved. Going back loses anything newer. Each device keeps its last two.</Note>
          <CopyGroups copies={found.rollbacks} isWorking={isWorking} said={said} onChoose={(copy) => onChoose(copy, true)} />
        </>
      )}
    </>
  );
}

function CopyRows({ copies, isWorking, hasDates = false, said, onChoose }: CopyProps) {
  const { kinds } = useCore();
  if (copies.length === 0) return null;
  const minuteOf = ({ madeAt }: DriveCopy) => Math.floor(madeAt / 60_000);
  /** Two made in one minute would otherwise look the same. */
  const nameOf = (copy: DriveCopy) => capitalise(formatMoment(copy.madeAt, undefined, copies.some((other) => other !== copy && minuteOf(other) === minuteOf(copy))));
  const detailOf = (copy: DriveCopy) => {
    const { device, isFromHere, isSameAsHere, restoredAt, waiting } = copy;
    return [
      !isFromHere && (device || 'Another device'), ...sayWhatIsIn(copy, kinds), saySize(copy), waiting > 0 && `${plural(waiting, 'file')} not sent yet`,
      isSameAsHere ? 'Same as this device now' : restoredAt !== null && `You restored ${formatMoment(restoredAt)}, after this`,
    ].filter(Boolean).join(' · ');
  };
  return <Rows>{copies.map((copy) => <Row key={copy.id} title={nameOf(copy)} detail={<>{detailOf(copy)}<span style={{ display: 'block' }}>{hasDates && sayHowLong(copy)}</span><RowSays said={said?.id === copy.id ? said : null} /></>} onClick={() => { if (!isWorking) onChoose(copy); }} />)}</Rows>;
}

/** Files that belong to no item the user can see would otherwise read as `0 items`, as if it were empty. */
export const sayWhatIsIn = ({ counts, files }: DriveCopy, kinds: RecordKinds): (string | false | null)[] => {
  const isOnlyFiles = files > 0 && counts !== null && Object.values(counts).every((count) => count === 0);
  return [counts && !isOnlyFiles && sayCounts(counts, kinds), files > 0 && plural(files, 'attached file')];
};
/** All of it, or nothing. The data alone can be a few KB beside many MB of files. */
export const saySize = ({ size, files, filesSize }: DriveCopy): string | null =>
  (files === 0 ? formatSize(size) : filesSize === null ? null : formatSize(size + filesSize));

/** Most have no date, because they go when newer ones need their place. */
export const sayHowLong = ({ keptUntil, keptAs }: DriveCopy): string => {
  const why = { newest: 'The newest', month: 'Monthly', restore: 'Before a restore' };
  const how = keptUntil === null ? 'kept until a newer one replaces it' : `kept until ${formatDay(keptUntil)}`;
  return keptAs ? `${why[keptAs]}, ${how}` : capitalise(how);
};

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

/** Said in the row that was tapped, because anywhere else can be out of sight in a long list. */
function RowSays({ said }: { said: Said }) {
  const line = useRef<HTMLSpanElement>(null);
  const problem = said?.problem;
  useEffect(() => { if (problem) line.current?.scrollIntoView?.({ block: 'nearest' }); }, [problem]);
  if (!said || (!said.isWorking && !problem)) return null;
  return <span ref={line} role={said.isWorking ? 'status' : 'alert'} style={{ display: 'block', marginTop: 4, scrollMarginBottom: 24, fontWeight: 700, color: said.isWorking ? 'var(--accent)' : 'var(--problem)' }}>{said.isWorking ? 'Getting it and checking it…' : problem}</span>;
}

/** What happened to the backup that was tapped. */
type Said = { id: string; isWorking: boolean; problem: string | undefined } | null;

interface CopyProps {
  said: Said;
  copies: DriveCopy[];
  isWorking: boolean;
  /** Whether to say how long each one stays. */
  hasDates?: boolean;
  onChoose(copy: DriveCopy): void;
}
const GroupTitle = ({ children }: { children: string }) => <h3 style={{ fontSize: 16 }}>{children}</h3>;
