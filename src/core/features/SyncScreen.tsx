import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { countsIn, sayCounts } from '../domain';
import type { Drive, DriveSync, StartAnswer, StartAnswers } from '../services';
import { Button, Card, Dialog, formatMoment, Icon, Message, More, Note, Page, plural, Row, Rows, ScreenHeader, SectionTitle } from '../ui';
import { NotYours } from './BackupScreen';
import { ClockWarning } from './ClockWarning';
import { DriveConnect, DrivePassNeeded, HasOne, useDrivePass } from './DrivePanel';
import { useCore, useStore, useWorkspace } from './hooks';
import { PassphraseField } from './PassphraseField';
import { go, goBack } from './router';
import { ReplacedList, SyncQuestion, useSyncing, type Syncing } from './SyncParts';
import { UpdateDialog } from './TopBar';

/** Keeps this device the same as the user's others. Nothing is sent until they turn it on here. */
export function SyncScreen() {
  const { drive, failure } = useCore();
  const isReal = useWorkspace().mode === 'real';
  return (
    <>
      <ScreenHeader title="Syncing" onBack={goBack} />
      <Page>
        {!isReal ? <NotYours what="Syncing" />
          : failure ? <Note>Syncing waits until a fixed version arrives.</Note>
            : drive?.sync ? <><ClockWarning /><WithDrive drive={drive} /></> : <Note>This app doesn’t sync.</Note>}
      </Page>
    </>
  );
}

function WithDrive({ drive }: { drive: Drive }) {
  const syncing = useSyncing(drive);
  const pass = useDrivePass(drive);
  if (!syncing) return <><WhatItDoes /><DriveConnect drive={drive} /></>;
  const needed = <DrivePassNeeded drive={drive} pass={pass} why="Reconnect, and syncing goes on." />;
  const isUsable = syncing.isOn && !['lost', 'account'].includes(syncing.status.stage);
  if (!isUsable) return pass === 'ready' ? <TurnOn syncing={syncing} /> : <><WhatItDoes />{needed}</>;
  // A question can be answered without Google, and syncing can be turned off.
  return <>{pass === 'ask' && <Message tone="problem"><strong>This device isn’t syncing.</strong> Your data is safe here.</Message>}{needed}<IsOn syncing={syncing} hasPass={pass === 'ready'} /></>;
}

const WhatItDoes = () => (
  <Card>
    <h2 style={{ fontSize: 19 }}>The same on all your devices</h2>
    <p style={{ marginTop: 8, color: 'var(--muted)' }}>A change on one device shows on the others while the app is open there. It goes through your own Google Drive. Everything still works offline, and catches up later.</p>
  </Card>
);

/** During setup it starts by itself, and the other steps are its way out. */
interface InSetup {
  /** Above it, until it has a question with a heading of its own. */
  title: string;
  onDone(): void;
  /** Drive has nothing from another device, and this one has no passphrase yet. */
  onNothing(): void;
  skip: string;
  onSkip(): void;
}

/** One question at a time, and only those that this device needs an answer to. */
export function TurnOn({ syncing: { sync, status }, setup }: { syncing: Syncing; setup?: InSetup }) {
  const { backups, config, drive, real, kinds } = useCore();
  const hasPassphrase = useStore(backups.hasPassphrase) || !backups.isEncrypted;
  const here = useStore(real).data;
  const [given, setGiven] = useState<StartAnswers>({});
  const [asked, setAsked] = useState<Extract<StartAnswer, { needs: string }> | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [problem, setProblem] = useState<string>();
  const [isWorking, setIsWorking] = useState(false);

  const isShown = useRef(true);
  useEffect(() => {
    isShown.current = true;
    return () => { isShown.current = false; };
  }, []);

  async function start(more: StartAnswers = {}): Promise<void> {
    const answers = { ...given, ...more };
    setIsWorking(true);
    setProblem(undefined);
    const answer = await sync.start(answers);
    // What it saved can take the user on before it ends, and then it must not bring them back.
    if (!isShown.current) return;
    setIsWorking(false);
    if ('problem' in answer) return setProblem(answer.problem);
    // A passphrase is kept only once it has opened something, so that a wrong one can be typed again.
    const { leaveOutLocked: _done, ...kept } = answers;
    setGiven(kept);
    if ('needs' in answer && answer.needs === 'new-passphrase') return setup?.onNothing();
    setAsked('needs' in answer ? answer : null);
    if ('isDone' in answer) setup?.onDone();
  }
  const hasStarted = useRef(false);
  useEffect(() => {
    if (!setup || hasStarted.current) return;
    hasStarted.current = true;
    void start();
  });
  const cancel = <Button look="link" disabled={isWorking} onClick={() => { if (setup) return setup.onSkip(); setAsked(null); setGiven({}); setPassphrase(''); setProblem(undefined); }}>{setup?.skip ?? 'Cancel'}</Button>;
  const said = problem && <Message tone="problem">{problem}</Message>;

  if (!hasPassphrase && !setup) return <><WhatItDoes /><Note>{config.appName} locks everything it sends. If another device syncs already, use the same passphrase here.</Note><Button onClick={() => go('passphrase')}>Choose a passphrase</Button><HasOne /></>;
  if (asked?.needs === 'passphrase') {
    const whose = asked.device ? `your ${asked.device}` : 'your other device';
    /** Only from before the app stopped locking what it sends. That device unlocks its data once it has this version. */
    const isOld = !backups.isEncrypted && <Message tone="plain"><strong>Or open {config.appName} on {whose} first.</strong> Once it has the newest version and has synced, this device needs no passphrase. Then tap Try again.<Button look="link" disabled={isWorking} onClick={() => void start()}>Try again</Button></Message>;
    const lock = <WhoseLock drive={drive} whose={whose} locked={asked.locked} isWorking={isWorking} />;
    const others = <><NoPassphrase whose={whose} locked={asked.locked} isWorking={isWorking} onLeaveOut={() => start({ leaveOutLocked: true })} />{cancel}</>;
    // One thing to do in setup. Anything beside the box was read as a choice, so the other ways on are folded away.
    return (
      <>
        {setup ? <><h2 style={{ fontSize: 24 }}>Type the passphrase you chose on {whose}</h2><p><strong>Your data is in this Google Drive, and that passphrase unlocks it.</strong> It’s the four words, or your own, that you saved when you set up {config.appName} there. It isn’t your Google password.</p></> : lock}
        <Unlock button={setup && 'Get my data'} label={`The passphrase ${whose} uses`} passphrase={passphrase} problem={problem} isWorking={isWorking} onChange={(next) => { setPassphrase(next); setProblem(undefined); }} onDone={() => void start({ passphrase })}>{!setup && others}</Unlock>
        {isOld}
        {setup && <More name="stuck" label="I can’t find it, or it doesn’t work" openLabel="Hide the other ways">{lock}{others}</More>}
      </>
    );
  }
  const title = setup && <h2 style={{ fontSize: 24 }}>{setup.title}</h2>;
  if (asked?.needs === 'choice') {
    return (
      <div aria-busy={isWorking} style={{ display: 'grid', gap: 14 }}>
        {title}
        <Card>
          <h2 style={{ fontSize: 19 }}>Both have data</h2>
          <p style={{ marginTop: 8, color: 'var(--muted)' }}>This device has {sayCounts(countsIn(here, kinds), kinds)}. Your other devices have {sayCounts(asked.counts, kinds)}. A backup of this device is made first, whichever you choose.{given.passphrase !== undefined && ' It uses your other device’s passphrase from now on.'}</p>
        </Card>
        {said}
        <Button disabled={isWorking} onClick={() => void start({ choice: 'together' })}>{isWorking ? 'Working…' : 'Put both together'}</Button>
        <Note>Nothing is removed. Something typed in on both devices shows twice, and something you deleted on only one can come back.</Note>
        <Button look="danger" disabled={isWorking} onClick={() => void start({ choice: 'drive' })}>Use what the others have</Button>
        <Note>Replaces everything on this device.</Note>
        {cancel}
      </div>
    );
  }
  if (asked?.needs === 'account') {
    return (
      <div aria-busy={isWorking} style={{ display: 'grid', gap: 14 }}>
        {title}
        <Message tone="warning"><strong>This is another Google account.</strong> This device synced through {asked.was} before.</Message>
        {said}
        <Button look="raised" disabled={isWorking} onClick={() => void start({ isNewAccount: true })}>{isWorking ? 'Working…' : 'Sync through this account instead'}</Button>
        <Note>Your data here stays. Devices that still use the old account no longer share with this one. To go back to it, disconnect Google Drive under Backup, then connect with the old account.</Note>
        {cancel}
      </div>
    );
  }
  if (setup) {
    return problem === undefined ? <>{title}<Message tone="plain">Looking for your data in Google Drive…</Message></> : (
      <>
        {title}
        {said}
        <Button disabled={isWorking} onClick={() => void start()}>{isWorking ? 'Looking…' : 'Try again'}</Button>
        {cancel}
      </>
    );
  }
  return (
    <>
      <WhatItDoes />
      {status.stage === 'lost' && <Message tone="problem"><strong>Syncing has to be turned on again here.</strong> What this device knew about your others can’t be read. Your data is safe.</Message>}
      {status.stage === 'account' && <Message tone="warning"><strong>You’re signed in to another Google account.</strong> Nothing syncs until you choose what to do.</Message>}
      {said}
      <Button disabled={isWorking} onClick={() => void start()}>{isWorking ? 'Looking at your other devices…' : status.stage === 'off' ? 'Turn syncing on again' : status.stage === 'account' ? 'See the choices' : 'Turn on syncing'}</Button>
      {['lost', 'account'].includes(status.stage) && <Button look="link" disabled={isWorking} onClick={() => void sync.stop().then((refusal) => setProblem(refusal ?? undefined))}>Leave syncing off</Button>}
      <Note>Do this on each device, signed in to the same Google account{backups.isEncrypted && ' and with the same passphrase'}. Syncing isn’t a backup, because it copies mistakes too, so backups go on as before.</Note>
    </>
  );
}

type Locked = Extract<StartAnswer, { needs: 'passphrase' }>['locked'];
const LockedList = ({ locked }: { locked: Locked }) => (
  <ul style={{ margin: 0, paddingLeft: 20 }}>{locked.map(({ device, sharedAt }, place) => <li key={place}><strong>{device || 'Another device'}</strong>, last shared {formatMoment(sharedAt)}</li>)}</ul>
);

/** Devices sync only within one account, and an old copy of the app can still have its files there. */
function WhoseLock({ drive, whose, locked, isWorking }: { drive: Drive | null; whose: string; locked: Locked; isWorking: boolean }) {
  const email = drive?.state.get().email;
  return (
    <Card>
      <div style={{ display: 'grid', gap: 10, overflowWrap: 'anywhere' }}>
        {email && <p>Signed in as <strong>{email}</strong>, where these have data:</p>}
        <LockedList locked={locked} />
        <p style={{ color: 'var(--muted)' }}>If you’ve removed the app from {whose} since, it needs the passphrase from before. If that’s the wrong account, change it here.</p>
        <Button look="raised" disabled={isWorking} onClick={() => void drive?.disconnect()}>Use another Google account</Button>
      </div>
    </Card>
  );
}

function Unlock({ button, label, passphrase, problem, isWorking, onChange, onDone, children }: { button?: string | undefined; label: string; passphrase: string; problem: string | undefined; isWorking: boolean; onChange(passphrase: string): void; onDone(): void; children?: ReactNode }) {
  return (
    <form aria-busy={isWorking} onSubmit={(event: FormEvent) => { event.preventDefault(); onDone(); }} style={{ display: 'grid', gap: 14 }}>
      <PassphraseField data-may-go label={label} value={passphrase} problem={problem} onChange={(event) => onChange(event.target.value)} />
      <Button type="submit" disabled={isWorking || passphrase === ''}>{isWorking ? 'Unlocking…' : (button ?? 'Unlock and sync')}</Button>
      {button === undefined && <Note>This device then uses it too, also for new backups. Backups made before still need the old one.</Note>}
      {children}
    </form>
  );
}

/** For a passphrase that was lost, or a device that is gone. */
function NoPassphrase({ whose, locked, isWorking, onLeaveOut }: { whose: string; /** All that would go, if it's more than this one. */ locked?: Locked; isWorking: boolean; onLeaveOut(): Promise<unknown> }) {
  const [isAsking, setIsAsking] = useState(false);
  return (
    <>
      <Button look={locked ? 'raised' : 'link'} disabled={isWorking} onClick={() => setIsAsking(true)}>I don’t have that passphrase</Button>
      {isAsking && (
        <Dialog label="Without the passphrase">
          <p><strong>If you still use {whose}:</strong> open the app there, choose a new passphrase under Backup, and type that one here.</p>
          {locked && locked.length > 1 ? (
            <>
              <p><strong>If you don’t:</strong> leave these out.</p>
              <LockedList locked={locked} />
              <p>Their sync files go to the bin in your Google Drive. Their backups stay, and so does any data on them.</p>
            </>
          ) : <p><strong>If you don’t:</strong> leave it out. Its two sync files go to the bin in your Google Drive. Its backups stay, and so does any data on it.</p>}
          <Button look="danger" disabled={isWorking} onClick={() => void onLeaveOut().finally(() => setIsAsking(false))}>{isWorking ? 'Working…' : locked && locked.length > 1 ? 'Leave them out' : 'Leave it out'}</Button>
          <Button look="link" disabled={isWorking} onClick={() => setIsAsking(false)}>Cancel</Button>
        </Dialog>
      )}
    </>
  );
}

function IsOn({ syncing, hasPass }: { syncing: Syncing; hasPass: boolean }) {
  const { sync, status, questions, replaced, isAlone } = syncing;
  const { backups, drive } = useCore();
  const email = drive?.state.get().email;
  const { stage, device, deviceId, syncedAt, waiting, repairedAt } = status;
  const [isWorking, setIsWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** One about syncing itself is over once everything is synced. */
  const [isOfSync, setIsOfSync] = useState(false);
  const say = (words: string | null) => { setIsOfSync(false); setProblem(words); };
  const [passphrase, setPassphrase] = useState('');
  const [asking, setAsking] = useState<'off' | 'forget' | 'again' | 'update' | null>(null);
  const whose = device ? `your ${device}` : 'another device';

  async function work(job: () => Promise<string | null>): Promise<string | null> {
    setIsWorking(true);
    setProblem(null);
    setIsOfSync(true);
    const said = await job().finally(() => setIsWorking(false));
    setProblem(said);
    return said;
  }
  const last = syncedAt === null ? 'It hasn’t synced yet.' : `Last synced ${formatMoment(syncedAt)}.`;
  const title = !hasPass ? 'Not syncing just now' : stage === 'synced' ? (isAlone ? 'On here, but no other device yet' : 'Everything is synced') : stage === 'offline' ? 'Offline' : stage === 'waiting' ? 'Syncing…' : 'Syncing needs you';
  const detail = waiting > 0 ? `${plural(waiting, 'change')} still to go to your other devices. ${last}` : last;
  return (
    <>
      <Card>
        <h2 style={{ fontSize: 19 }}>{title}</h2>
        <p role="status" style={{ marginTop: 8, color: 'var(--muted)' }}>{detail}</p>
      </Card>
      {isAlone && stage === 'synced' && <Message tone="plain"><strong>This device is ready. Next is your other one.</strong> Open the app there and tap Set up{backups.isEncrypted && ', then Yes, get my data back'}. If it’s set up already, open Settings, then Syncing. Use the same Google account{email && `, ${email},`}{backups.isEncrypted && ' and the same passphrase'}.</Message>}
      {stage === 'passphrase' && (
        <>
          <Message tone="warning"><strong>{device ? `Your ${device}` : 'Another device'} has a new passphrase.</strong> Type it here to go on syncing.</Message>
          <Unlock label={`The new passphrase from ${whose}`} passphrase={passphrase} problem={problem ?? undefined} isWorking={isWorking} onChange={(next) => { setPassphrase(next); setProblem(null); }} onDone={() => void work(() => sync.unlock(passphrase)).then((said) => { if (said === null) setPassphrase(''); })}>
            {deviceId && <NoPassphrase whose={whose} isWorking={isWorking} onLeaveOut={() => work(() => sync.forget(deviceId))} />}
          </Unlock>
        </>
      )}
      {stage === 'update' && <><Message tone="warning"><strong>Another device has a newer version of the app.</strong> Update this one to keep syncing. Its own changes still go to the others.</Message><Button onClick={() => setAsking('update')}>Update</Button></>}
      {stage === 'problem' && status.problem && <Message tone="problem">{status.problem}</Message>}
      {stage === 'problem' && deviceId && <Button look="raised" onClick={() => setAsking('forget')}>I don’t use that device any more</Button>}
      {stage === 'problem' && !deviceId && <Button look="raised" disabled={isWorking} onClick={() => setAsking('again')}>Start syncing again</Button>}
      {problem && stage !== 'passphrase' && (stage !== 'synced' || !isOfSync) && <Message tone="problem">{problem}</Message>}
      {questions.length > 0 && (
        <>
          <SectionTitle>{questions.length === 1 ? 'One question' : `${questions.length} questions`}</SectionTitle>
          <Note>Two devices changed these before they had seen each other’s change. Your answer goes to all of them.</Note>
          {questions.map((question) => <SyncQuestion key={`${question.kind} ${question.id} ${question.fields.join()}`} question={question} onProblem={say} />)}
        </>
      )}
      {stage !== 'passphrase' && hasPass && <Button look="raised" disabled={isWorking} onClick={() => void work(sync.now)}>{isWorking ? 'Syncing…' : 'Sync now'}</Button>}
      {repairedAt !== null && <Message tone="plain"><strong>Your devices didn’t match, and the app put that right.</strong> That was {formatMoment(repairedAt)}. A backup from just before is under Backup.</Message>}
      <More isCentred name="options" label="More options" openLabel="Fewer options">
        <SectionTitle>How often to check</SectionTitle>
        <HowOften sync={sync} onProblem={say} />
        <SectionTitle>What was replaced</SectionTitle>
        <Note>When two devices change the same thing, the later change wins. Amounts are asked about instead.</Note>
        <ReplacedList replaced={replaced} />
        <Rows>
          <Row title="Start syncing again" detail="If your devices don’t match. Reads everything afresh" onClick={() => setAsking('again')} />
          <Row title="Turn syncing off" detail="On this device only. Your data stays" onClick={() => setAsking('off')} />
        </Rows>
      </More>
      {asking === 'update' && <UpdateDialog onClose={() => setAsking(null)} />}
      {asking === 'again' && (
        <Ask label="Start syncing again?" yes="Start again" isWorking={isWorking} onYes={() => work(sync.startAgain)} onClose={() => setAsking(null)}>
          A backup is made first. Then the app reads everything from your other devices, and puts right whatever differs.
        </Ask>
      )}
      {asking === 'forget' && deviceId && (
        <Ask label={`Stop syncing with ${whose}?`} yes="Stop syncing with it" isDanger isWorking={isWorking} onYes={() => work(() => sync.forget(deviceId))} onClose={() => setAsking(null)}>
          Its two sync files go to the bin in your Google Drive. Changes made there that never reached this device stay only on it. If you open the app there again, it joins in again.
        </Ask>
      )}
      {asking === 'off' && (
        <Ask label="Turn syncing off?" yes="Turn off" isDanger isWorking={isWorking} onYes={() => work(sync.stop)} onClose={() => setAsking(null)}>
          This device stops sending and getting changes. Your data and your backups stay. When you turn it on again, both sides’ changes are joined.
        </Ask>
      )}
    </>
  );
}

function Ask({ label, yes, isDanger = false, isWorking, onYes, onClose, children }: { label: string; yes: string; isDanger?: boolean; isWorking: boolean; onYes(): Promise<unknown>; onClose(): void; children: ReactNode }) {
  return (
    <Dialog label={label}>
      <p>{children}</p>
      <Button look={isDanger ? 'danger' : 'primary'} disabled={isWorking} onClick={() => void onYes().finally(onClose)}>{isWorking ? 'Working…' : yes}</Button>
      <Button look="link" disabled={isWorking} onClick={onClose}>Cancel</Button>
    </Dialog>
  );
}

const SECOND = 1000;
const TIMES = [[3 * SECOND, '3 seconds'], [10 * SECOND, '10 seconds'], [30 * SECOND, '30 seconds'], [300 * SECOND, '5 minutes'], [3600 * SECOND, '1 hour']] as const;
function HowOften({ sync, onProblem }: { sync: DriveSync; onProblem(problem: string | null): void }) {
  const every = useStore(sync.every);
  return (
    <>
      <Rows>
        {TIMES.map(([time, name]) => (
          <Row key={time} title={`Every ${name === '1 hour' ? 'hour' : name}`} detail={time === 30 * SECOND ? 'Suits most people' : undefined} end={<span>{time === every && <><Icon name="tick" /><span className="off-screen">Chosen</span></>}</span>} onClick={() => void sync.setEvery(time).then(onProblem)} />
        ))}
      </Rows>
      {every < 30 * SECOND && <Message tone="warning"><strong>Checking this often uses a lot of data and battery</strong> if the app is left open. Every 3 seconds is about 2 MB an hour when nothing changes.</Message>}
      <Note>How often this device looks for changes from the others. Your own changes go within seconds, whatever you choose.</Note>
    </>
  );
}
