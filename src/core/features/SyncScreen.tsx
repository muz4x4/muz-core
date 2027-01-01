import { useState, type FormEvent, type ReactNode } from 'react';
import { countsIn, sayCounts } from '../domain';
import type { Drive, DriveSync, StartAnswer, StartAnswers } from '../services';
import { Button, Card, Dialog, formatMoment, Icon, Message, More, Note, Page, plural, Row, Rows, ScreenHeader, SectionTitle } from '../ui';
import { InDemo } from './BackupScreen';
import { DriveConnect, DrivePassNeeded, useDrivePass } from './DrivePanel';
import { useCore, useStore, useWorkspace } from './hooks';
import { PassphraseField } from './PassphraseField';
import { go, goBack } from './router';
import { ReplacedList, SyncQuestion, useSyncing, type Syncing } from './SyncParts';
import { UpdateDialog } from './TopBar';

/** Keeps this device the same as the user's others. Nothing is sent until they turn it on here. */
export function SyncScreen() {
  const { drive, failure } = useCore();
  const isDemo = useWorkspace().mode === 'demo';
  return (
    <>
      <ScreenHeader title="Syncing" onBack={goBack} />
      <Page>
        {isDemo ? <InDemo what="Syncing" />
          : failure ? <Note>Syncing waits until a fixed version arrives.</Note>
            : drive?.sync ? <WithDrive drive={drive} /> : <Note>This app doesn’t sync.</Note>}
      </Page>
    </>
  );
}

function WithDrive({ drive }: { drive: Drive }) {
  const syncing = useSyncing(drive);
  const pass = useDrivePass(drive);
  if (!syncing) return <><WhatItDoes /><DriveConnect drive={drive} /></>;
  if (pass !== 'ready') return <>{!syncing.isOn && <WhatItDoes />}{syncing.isOn && pass === 'ask' && <Message tone="problem"><strong>This device isn’t syncing.</strong> Your data is safe here.</Message>}<DrivePassNeeded drive={drive} pass={pass} why="Reconnect, and syncing goes on." /></>;
  return !syncing.isOn || ['lost', 'account'].includes(syncing.status.stage) ? <TurnOn syncing={syncing} /> : <IsOn syncing={syncing} />;
}

const WhatItDoes = () => (
  <Card>
    <h2 style={{ fontSize: 19 }}>The same on all your devices</h2>
    <p style={{ marginTop: 8, color: 'var(--muted)' }}>A change on one device shows on the others while the app is open there. It goes through your own Google Drive. Everything still works offline, and catches up later.</p>
  </Card>
);

/** One question at a time, and only those that this device needs an answer to. */
function TurnOn({ syncing: { sync, status } }: { syncing: Syncing }) {
  const { backups, config, real, kinds } = useCore();
  const hasPassphrase = useStore(backups.hasPassphrase) || !backups.isEncrypted;
  const here = useStore(real).data;
  const [given, setGiven] = useState<StartAnswers>({});
  const [asked, setAsked] = useState<Extract<StartAnswer, { needs: string }> | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [problem, setProblem] = useState<string>();
  const [isWorking, setIsWorking] = useState(false);

  async function start(more: StartAnswers = {}): Promise<void> {
    const answers = { ...given, ...more };
    setIsWorking(true);
    setProblem(undefined);
    const answer = await sync.start(answers);
    setIsWorking(false);
    if ('problem' in answer) return setProblem(answer.problem);
    // A passphrase is kept only once it has opened something, so that a wrong one can be typed again.
    setGiven(answers);
    setAsked('needs' in answer ? answer : null);
  }
  const cancel = <Button look="link" disabled={isWorking} onClick={() => { setAsked(null); setGiven({}); setPassphrase(''); setProblem(undefined); }}>Cancel</Button>;
  const said = problem && <Message tone="problem">{problem}</Message>;

  if (!hasPassphrase) return <><WhatItDoes /><Note>{config.appName} locks everything it sends. If another device syncs already, use the same passphrase here.</Note><Button onClick={() => go('passphrase')}>Choose a passphrase</Button></>;
  if (asked?.needs === 'passphrase') {
    const whose = asked.device ? `your ${asked.device}` : 'your other device';
    return <Unlock label={`The passphrase ${whose} uses`} passphrase={passphrase} problem={problem} isWorking={isWorking} onChange={(next) => { setPassphrase(next); setProblem(undefined); }} onDone={() => void start({ passphrase })}>{cancel}</Unlock>;
  }
  if (asked?.needs === 'choice') {
    return (
      <div data-holds aria-busy={isWorking} style={{ display: 'grid', gap: 14 }}>
        <Card>
          <h2 style={{ fontSize: 19 }}>Both have data</h2>
          <p style={{ marginTop: 8, color: 'var(--muted)' }}>This device has {sayCounts(countsIn(here, kinds), kinds)}. Your other devices have {sayCounts(asked.counts, kinds)}. A backup of this device is made first, whichever you choose.</p>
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
      <div data-holds aria-busy={isWorking} style={{ display: 'grid', gap: 14 }}>
        <Message tone="warning"><strong>This is another Google account.</strong> This device synced through {asked.was} before.</Message>
        {said}
        <Button look="raised" disabled={isWorking} onClick={() => void start({ isNewAccount: true })}>{isWorking ? 'Working…' : 'Sync through this account instead'}</Button>
        <Note>Your data here stays. Devices that still use the old account no longer share with this one. To go back to it, disconnect Google Drive under Backup, then connect with the old account.</Note>
        {cancel}
      </div>
    );
  }
  return (
    <>
      <WhatItDoes />
      {status.stage === 'lost' && <Message tone="problem"><strong>Syncing has to be turned on again here.</strong> What this device knew about your others can’t be read. Your data is safe.</Message>}
      {status.stage === 'account' && <Message tone="warning"><strong>You’re signed in to another Google account.</strong> Nothing syncs until you choose what to do.</Message>}
      {said}
      <Button disabled={isWorking} onClick={() => void start()}>{isWorking ? 'Looking at your other devices…' : status.stage === 'off' ? 'Turn syncing on again' : status.stage === 'account' ? 'See the choices' : 'Turn on syncing'}</Button>
      <Note>Do this on each device, signed in to the same Google account{backups.isEncrypted && ' and with the same passphrase'}. Syncing isn’t a backup, because it copies mistakes too, so backups go on as before.</Note>
    </>
  );
}

function Unlock({ label, passphrase, problem, isWorking, onChange, onDone, children }: { label: string; passphrase: string; problem: string | undefined; isWorking: boolean; onChange(passphrase: string): void; onDone(): void; children?: ReactNode }) {
  return (
    <form aria-busy={isWorking} onSubmit={(event: FormEvent) => { event.preventDefault(); onDone(); }} style={{ display: 'grid', gap: 14 }}>
      <PassphraseField label={label} value={passphrase} problem={problem} onChange={(event) => onChange(event.target.value)} />
      <Button type="submit" disabled={isWorking || passphrase === ''}>{isWorking ? 'Unlocking…' : 'Unlock and sync'}</Button>
      <Note>This device then uses it too, also for new backups. Backups made before still need the old one.</Note>
      {children}
    </form>
  );
}

function IsOn({ syncing }: { syncing: Syncing }) {
  const { sync, status, questions, replaced } = syncing;
  const { stage, device, deviceId, syncedAt, waiting, repairedAt } = status;
  const [isWorking, setIsWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [asking, setAsking] = useState<'off' | 'forget' | 'again' | 'update' | null>(null);
  const whose = device ? `your ${device}` : 'another device';

  async function work(job: () => Promise<string | null>): Promise<string | null> {
    setIsWorking(true);
    setProblem(null);
    const said = await job().finally(() => setIsWorking(false));
    setProblem(said);
    return said;
  }
  const last = syncedAt === null ? 'It hasn’t synced yet.' : `Last synced ${formatMoment(syncedAt)}.`;
  const title = stage === 'synced' ? 'Everything is synced' : stage === 'offline' ? 'Offline' : stage === 'waiting' ? 'Syncing…' : 'Syncing needs you';
  const detail = waiting > 0 ? `${plural(waiting, 'change')} still to go to your other devices. ${last}` : last;
  return (
    <>
      <Card>
        <h2 style={{ fontSize: 19 }}>{title}</h2>
        <p role="status" style={{ marginTop: 8, color: 'var(--muted)' }}>{detail}</p>
      </Card>
      {stage === 'passphrase' && (
        <>
          <Message tone="warning"><strong>{device ? `Your ${device}` : 'Another device'} has a new passphrase.</strong> Type it here to go on syncing.</Message>
          <Unlock label={`The new passphrase from ${whose}`} passphrase={passphrase} problem={problem ?? undefined} isWorking={isWorking} onChange={(next) => { setPassphrase(next); setProblem(null); }} onDone={() => void work(() => sync.unlock(passphrase)).then((said) => { if (said === null) setPassphrase(''); })} />
        </>
      )}
      {stage === 'update' && <><Message tone="warning"><strong>Another device has a newer version of the app.</strong> Update this one to keep syncing. Its own changes still go to the others.</Message><Button onClick={() => setAsking('update')}>Update</Button></>}
      {stage === 'problem' && status.problem && <Message tone="problem">{status.problem}</Message>}
      {stage === 'problem' && deviceId && <Button look="raised" onClick={() => setAsking('forget')}>I don’t use that device any more</Button>}
      {stage === 'problem' && !deviceId && <Button look="raised" disabled={isWorking} onClick={() => setAsking('again')}>Start syncing again</Button>}
      {problem && stage !== 'passphrase' && <Message tone="problem">{problem}</Message>}
      {questions.length > 0 && (
        <>
          <SectionTitle>{questions.length === 1 ? 'One question' : `${questions.length} questions`}</SectionTitle>
          <Note>Two devices changed these before they had seen each other’s change. Your answer goes to all of them.</Note>
          {questions.map((question) => <SyncQuestion key={`${question.kind} ${question.id} ${question.fields.join()}`} question={question} onProblem={setProblem} />)}
        </>
      )}
      {stage !== 'passphrase' && <Button look="raised" disabled={isWorking} onClick={() => void work(sync.now)}>{isWorking ? 'Syncing…' : 'Sync now'}</Button>}
      {repairedAt !== null && <Message tone="plain"><strong>Your devices didn’t match, and the app put that right.</strong> That was {formatMoment(repairedAt)}. A backup from just before is under Backup.</Message>}
      <More isCentred name="options" label="More options" openLabel="Fewer options">
        <SectionTitle>How often to check</SectionTitle>
        <HowOften sync={sync} onProblem={setProblem} />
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
