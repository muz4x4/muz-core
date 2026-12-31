import { useCallback, useEffect, useRef, useState } from 'react';
import { sayCounts } from '../domain';
import type { Drive, DriveCopy } from '../services';
import { Button, capitalise, formatDay, formatMoment, formatSize, Message, Note, plural, Row, Rows, SectionTitle } from '../ui';
import { DrivePassNeeded, DriveSignIn, useDrivePass } from './DrivePanel';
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

/** The backups in Google Drive, to choose one to restore. `wanted` is opened as soon as it's found. */
export function DriveCopies({ drive, isWorking, said, wanted = null, onChoose }: { drive: Drive; isWorking: boolean; said: Said; wanted?: string | null; onChoose(copy: DriveCopy | null, isRollback: boolean): void }) {
  const { isOn } = useStore(drive.state);
  const { pass, found, problem, isLooking, lookAgain } = useDriveList(drive, isWorking);
  const canLook = pass === 'ready';
  useEffect(() => {
    if (!canLook || !wanted || !found) return;
    const [copy, rollback] = [found.backups, found.rollbacks].map((copies) => copies.find(({ id }) => id === wanted));
    onChoose(copy ?? rollback ?? null, copy === undefined);
  }, [canLook, wanted, found, onChoose]);

  return (
    <>
      <SectionTitle>Google Drive</SectionTitle>
      {isOn ? <DrivePassNeeded drive={drive} pass={pass} why={wanted ? 'Reconnect to open the backup you tapped.' : 'Reconnect to see your backups there.'} /> : <DriveSignIn drive={drive} label="Look in Google Drive" />}
      {!isOn && <Note>You sign in to Google first. After that, this device also backs up there by itself.</Note>}
      {canLook && !found && !problem && <Message tone="plain">Looking in Google Drive…</Message>}
      {canLook && problem && <><Message tone="problem">{problem}</Message><Button look="raised" onClick={lookAgain}>Look again</Button></>}
      {canLook && found && found.backups.length === 0 && <Note>There are no backups from this app in Google Drive.</Note>}
      {canLook && found && found.backups.length > 0 && <HowItWorks />}
      {canLook && found && !problem && <Note>{isLooking ? 'Checking for newer backups…' : 'This list updates by itself. One from another device can take a minute to show.'}</Note>}
      {canLook && found && <CopyGroups hasDates copies={found.backups} isWorking={isWorking} said={said} onChoose={(copy) => onChoose(copy, false)} />}
      {canLook && found && found.rollbacks.length > 0 && (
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
  const detailOf = ({ device, isFromHere, counts, isSameAsHere, restoredAt, size, files, waiting }: DriveCopy) => [
    !isFromHere && (device || 'Another device'), counts && sayCounts(counts, kinds), formatSize(size),
    files > 0 && plural(files, 'attached file'), waiting > 0 && `${plural(waiting, 'file')} not sent yet`,
    isSameAsHere ? 'Same as this device now' : restoredAt !== null && `You restored ${formatMoment(restoredAt)}, after this`,
  ].filter(Boolean).join(' · ');
  return <Rows>{copies.map((copy) => <Row key={copy.id} title={nameOf(copy)} detail={<>{detailOf(copy)}<span style={{ display: 'block' }}>{hasDates && sayHowLong(copy)}</span><RowSays said={said?.id === copy.id ? said : null} /></>} onClick={() => { if (!isWorking) onChoose(copy); }} />)}</Rows>;
}

/** Most have no date, because they go when newer ones need their place. */
export const sayHowLong = ({ keptUntil, keptAs }: DriveCopy): string => {
  const why = { newest: 'The newest', month: 'Monthly', restore: 'Before a restore' };
  const how = keptUntil === null ? 'kept until a newer one replaces it' : `kept until ${formatDay(keptUntil)}`;
  return keptAs ? `${why[keptAs]}, ${how}` : capitalise(how);
};

/** Closed until it is wanted, so the list stays in view. */
function HowItWorks() {
  const { backups, config } = useCore();
  return (
    <details style={{ fontSize: 14, lineHeight: 1.45, color: 'var(--muted)' }}>
      <summary style={{ minHeight: 44, display: 'flex', alignItems: 'center', fontSize: 15, fontWeight: 600, color: 'var(--accent)', cursor: 'pointer' }}>How backups work</summary>
      <ol style={{ margin: '4px 0 0', paddingLeft: 22, display: 'grid', gap: 8 }}>
        <li><strong>When one is made:</strong> about 20 seconds after your last change, while the app is open. If nothing changed, there’s no new one.</li>
        <li><strong>Recent ones:</strong> each device keeps up to 7. A new one replaces one that’s needed least.</li>
        <li><strong>Which go last:</strong> the newest, the biggest one of the latest day, and the last one of each day before that.</li>
        <li><strong>Extra ones, on top of the 7:</strong> the last one of each month is kept for a year. One from just before a restore is kept for a week, so you can go back.</li>
        {config.files && <li><strong>Attached files:</strong> each one is sent once. It stays in Google Drive even after you delete its item, so older backups can bring it back. {config.files === 'open' ? 'They’re ordinary files in your Google Drive, so don’t delete them there.' : 'They’re locked, like the backup.'}</li>}
        {backups.isEncrypted && <li><strong>Why some ask for a passphrase:</strong> each one is locked, so nobody else can read it, not even Google. This device knows only the passphrase it uses now. A backup from another device, or from before you changed it, asks for the one it was locked with.</li>}
        <li><strong>After that:</strong> the backup goes to the bin in your Google Drive, and Google deletes it 30 days later.</li>
      </ol>
    </details>
  );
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
