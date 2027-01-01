import { useEffect, useState, type FormEvent } from 'react';
import type { Drive, DriveShowing, ShownTo, Viewer } from '../services';
import { Button, Card, Dialog, Field, Message, Note, Page, Row, Rows, ScreenHeader, SectionTitle } from '../ui';
import { NotYours } from './BackupScreen';
import { DriveConnect, DrivePassNeeded, useDrivePass } from './DrivePanel';
import { useCore, useStore, useWorkspace } from './hooks';
import { go, goBack } from './router';

/** Who may look at the user's data, each with a Google account of their own. They can't change anything. */
export function PeopleScreen() {
  const { drive, failure } = useCore();
  const isReal = useWorkspace().mode === 'real';
  return (
    <>
      <ScreenHeader title="People who can look" onBack={goBack} />
      <Page>
        {!isReal ? <NotYours what="Showing it to others" />
          : failure ? <Note>This waits until a fixed version arrives.</Note>
            : drive?.showing ? <WithDrive drive={drive} showing={drive.showing} /> : <Note>This app can’t show your data to others.</Note>}
      </Page>
    </>
  );
}

const WhatItDoes = () => (
  <Card>
    <h2 style={{ fontSize: 19 }}>Let others look</h2>
    <p style={{ marginTop: 8, color: 'var(--muted)' }}>They see everything you have here, in this app, and can’t change any of it. Each person uses their own Google account. You can let in as many as you like.</p>
  </Card>
);

function WithDrive({ drive, showing }: { drive: Drive; showing: DriveShowing }) {
  const { backups } = useCore();
  const { isOn } = useStore(drive.state);
  const canLock = useStore(backups.hasPassphrase) || !backups.isEncrypted;
  const pass = useDrivePass(drive);
  if (!isOn) return <><WhatItDoes /><DriveConnect drive={drive} /></>;
  if (!canLock) return <><WhatItDoes /><Button onClick={() => go('passphrase')}>Choose a passphrase</Button></>;
  if (pass !== 'ready') return <><WhatItDoes /><DrivePassNeeded drive={drive} pass={pass} why="Reconnect to see who can look." /></>;
  return <People showing={showing} />;
}

const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : 'Something went wrong. Try again.');

function People({ showing }: { showing: DriveShowing }) {
  const { config } = useCore();
  const [shown, setShown] = useState<ShownTo | null>(null);
  const [email, setEmail] = useState('');
  const [invited, setInvited] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Viewer | null>(null);
  const [isWorking, setIsWorking] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [isCopied, setIsCopied] = useState(false);

  async function work(job: () => Promise<ShownTo>): Promise<boolean> {
    setIsWorking(true);
    setProblem(null);
    try {
      setShown(await job());
      return true;
    } catch (error) {
      setProblem(wordsOf(error));
      return false;
    } finally {
      setIsWorking(false);
    }
  }
  useEffect(() => void showing.shownTo().then(setShown, (error: unknown) => setProblem(wordsOf(error))).finally(() => setIsWorking(false)), [showing]);

  async function invite(event: FormEvent): Promise<void> {
    event.preventDefault();
    const who = email.trim();
    if (!(await work(() => showing.invite(who)))) return;
    setEmail('');
    setIsCopied(false);
    setInvited(who);
  }
  const link = shown?.link ?? '';
  const words = `You can look at my data in ${config.appName}. Open ${config.appName}, tap “Look at someone’s data”, and paste this whole message. Sign in with the Google account I invited.\n\n${link}`;
  async function copy(): Promise<void> {
    setIsCopied(await navigator.clipboard.writeText(words).then(() => true, () => false));
  }
  const sendLink = () => (navigator.share ? navigator.share({ text: words }).catch(() => undefined) : copy());

  return (
    <div aria-busy={isWorking} style={{ display: 'grid', gap: 14 }}>
      <WhatItDoes />
      {problem && <Message tone="problem">{problem}</Message>}
      {!shown && !problem && <Note>Asking Google who can look…</Note>}
      {!shown && problem && <Button look="raised" disabled={isWorking} onClick={() => void work(showing.shownTo)}>Try again</Button>}
      {shown && !shown.isFromHere && <Message tone="warning"><strong>Changes made here don’t reach them.</strong> Another of your devices made the copy they see. Turn on syncing on both, and they see changes from either.</Message>}
      {link && (
        <Card>
          <div style={{ display: 'grid', gap: 12 }}>
            <h2 style={{ fontSize: 19 }}>{invited ? `Now send the link to ${invited}` : 'The link they need'}</h2>
            <p style={{ color: 'var(--muted)' }}>It’s the same for everyone. It opens nothing without a Google account that you let in.</p>
            <Button look={invited ? 'primary' : 'raised'} onClick={() => void sendLink()}>Send the link</Button>
            <Button look="link" onClick={() => void copy()}>{isCopied ? 'Copied' : 'Copy it'}</Button>
          </div>
        </Card>
      )}
      {shown && (
        <form onSubmit={(event) => void invite(event)} style={{ display: 'grid', gap: 14 }}>
          <Field label="Their Google account’s email" type="email" autoComplete="off" autoCapitalize="none" value={email} onChange={(event) => setEmail(event.target.value)} />
          <Button type="submit" look={link ? 'raised' : 'primary'} disabled={isWorking || email.trim() === ''}>{isWorking ? 'Working…' : 'Let them look'}</Button>
        </form>
      )}
      {shown && shown.viewers.length > 0 && (
        <>
          <SectionTitle>They can look</SectionTitle>
          <Rows>{shown.viewers.map((viewer) => <Row key={viewer.id} title={<span style={{ overflowWrap: 'anywhere' }}>{viewer.email}</span>} detail="Tap to remove" onClick={() => setRemoving(viewer)} />)}</Rows>
        </>
      )}
      <Note>Your changes reach them while the app is open here and online, usually within 30 seconds. They don’t get attached files. Your passphrase stays yours.</Note>
      {removing && (
        <Dialog label={`Stop ${removing.email} looking?`}>
          <p>They get no more changes, and the app takes your data off their device when it’s next online. It can’t undo what they’ve already seen or saved.</p>
          <Button look="danger" disabled={isWorking} onClick={() => void work(() => showing.remove(removing)).then(() => { setRemoving(null); setInvited(null); })}>{isWorking ? 'Working…' : 'Remove'}</Button>
          <Button look="link" disabled={isWorking} onClick={() => setRemoving(null)}>Cancel</Button>
        </Dialog>
      )}
    </div>
  );
}
