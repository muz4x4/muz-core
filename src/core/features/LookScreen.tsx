import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Drive, DriveLooking, LookedPerson } from '../services';
import { Button, Card, Dialog, Field, formatMoment, Message, Note, Page, Row, Rows, ScreenHeader, SectionTitle } from '../ui';
import { DriveProblem, DriveSignIn, useDrivePass } from './DrivePanel';
import { useCore, useStore } from './hooks';
import { goBack, goInstead, nameInstead, useRoute } from './router';

export function LookScreen() {
  return <><ScreenHeader title="Look at someone’s data" onBack={goBack} /><Page><LookSteps /></Page></>;
}

/** Paste the link, sign in, choose the file once, and look. What was pasted is in the address, so that Google sends the user back to it. */
export function LookSteps() {
  const { drive } = useCore();
  return drive?.looking ? <Steps drive={drive} looking={drive.looking} /> : <Note>This app can’t show other people’s data.</Note>;
}

function Steps({ drive, looking }: { drive: Drive; looking: DriveLooking }) {
  const { enterLooking, config } = useCore();
  const { id } = useRoute();
  const lists = useStore(looking.lists);
  /** The one whose details are open. */
  const [picked, setPicked] = useState<string | null>(null);
  const [code, setCode] = useState(() => (id === null ? null : looking.codeIn(id)));
  const [pasted, setPasted] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const open = useCallback(() => {
    enterLooking();
    goInstead('');
  }, [enterLooking]);

  function read(text: string): void {
    const found = looking.codeIn(text);
    if (!found) return setProblem('There’s no link in that. Copy the whole message they sent you, then paste it here.');
    setProblem(null);
    setPasted('');
    nameInstead('look', found);
    setCode(found);
  }
  const byCode = lists.find((one) => one.code === code);
  const close = () => { nameInstead('look'); setCode(null); setPicked(null); };
  if (code && !byCode?.isHere) return <Open key={code} drive={drive} looking={looking} code={code} known={byCode} onOpen={open} onCancel={close} />;
  const person = byCode ?? lists.find((one) => one.id === picked);
  if (person?.isHere) return <Looking key={person.id} looking={looking} person={person} onOpen={open} onClose={close} />;
  const tap = ({ id: of, isHere, code: theirs }: LookedPerson) => {
    if (isHere) return setPicked(of);
    nameInstead('look', theirs);
    setCode(theirs);
  };
  const form = (
    <form onSubmit={(event: FormEvent) => { event.preventDefault(); read(pasted); }} style={{ display: 'grid', gap: 14 }}>
      <Note>Somebody who uses {config.appName} can let you see theirs. They send you a link. You can look, but not change anything.</Note>
      {'readText' in (navigator.clipboard ?? {}) && <Button look="raised" onClick={() => void navigator.clipboard.readText().then(read, () => setProblem('The browser didn’t let the app paste. Hold your finger on the box, then tap Paste.'))}>Paste the invitation</Button>}
      <Field label="Or paste their link or message here" autoComplete="off" autoCapitalize="none" value={pasted} problem={problem ?? undefined} onChange={(event) => { setPasted(event.target.value); setProblem(null); }} />
      <Button type="submit" disabled={pasted.trim() === ''}>Next</Button>
    </form>
  );
  if (lists.length === 0) return form;
  return (
    <>
      <SectionTitle>They let you look</SectionTitle>
      <Rows>{lists.map((one) => <Row key={one.id} title={<span style={{ overflowWrap: 'anywhere' }}>{one.owner}</span>} detail={sayPerson(one)} onClick={() => tap(one)} />)}</Rows>
      <SectionTitle>Add someone else’s</SectionTitle>
      {form}
    </>
  );
}

/** Their address as well, because two people can have the same name. */
export const sayPerson = ({ email, isHere, isGone, changedAt }: LookedPerson): string =>
  [email, isGone ? 'No longer shown to you' : !isHere ? 'Not on this device yet' : changedAt === null ? 'Nothing in it yet' : `Changed ${formatMoment(changedAt)}`].filter(Boolean).join(' · ');

/** One thing at a time: sign in, then choose the file if Google asks for that. */
function Open({ drive, looking, code, known, onOpen, onCancel }: { drive: Drive; looking: DriveLooking; code: string; known: LookedPerson | undefined; onOpen(): void; onCancel(): void }) {
  const { config, setup } = useCore();
  const { isOn, email } = useStore(drive.state);
  const onlyLooks = useStore(setup) === 'new';
  const pass = useDrivePass(drive, true);
  const isReady = isOn && pass === 'ready';
  const [answer, setAnswer] = useState<{ isAgain: boolean } | { problem: string } | null>(null);
  const [isLeaving, setIsLeaving] = useState(false);
  const attempt = useCallback(() => looking.add(code).then((next) => {
    if ('isDone' in next) onOpen();
    else setAnswer(next);
  }), [looking, code, onOpen]);
  useEffect(() => { if (isReady) void attempt(); }, [isReady, attempt]);

  async function pick(isOtherWay: boolean): Promise<void> {
    setIsLeaving(true);
    const refusal = await looking.pick(code, isOtherWay);
    if (refusal === null) return;
    setIsLeaving(false);
    setAnswer({ problem: refusal });
  }
  const cancel = <><Button look="link" onClick={onCancel}>{known ? 'Back to the list' : 'Use another link'}</Button>{known && <Button look="link" onClick={() => void looking.end(known.id).then((said) => (said === null ? onCancel() : setAnswer({ problem: said })))}>Take {known.owner} off the list</Button>}</>;
  if (!isOn || pass === 'ask') {
    return (
      <>
        <Card>
          <h2 style={{ fontSize: 19 }}>Sign in to Google</h2>
          <p style={{ marginTop: 8, color: 'var(--muted)' }}>Use the Google account that they let in. {config.appName} sees only the files that Muz’s apps made, and the one you choose.</p>
        </Card>
        <DriveSignIn look="primary" drive={drive} label="Sign in with Google" />
        {cancel}
      </>
    );
  }
  if (pass !== 'ready') return <><Note>{pass === 'offline' ? 'There’s no connection to Google Drive. This tries again by itself.' : 'Reconnecting to Google Drive…'}</Note>{cancel}</>;
  if (answer === null) return <Message tone="plain">Looking for it…</Message>;
  const whose = (
    <Note>
      You’re signed in{email ? ` as ${email}` : ''}. {onlyLooks ? 'If that isn’t the account they let in, sign in with the other one.' : `If that isn’t the account they let in, ask them to let this one in. ${config.appName} uses one Google account here, also for your own backups.`}
    </Note>
  );
  return (
    <>
      <DriveProblem drive={drive} />
      {'isAgain' in answer ? (
        <>
          {answer.isAgain ? <Message tone="problem">Their data still can’t be opened. Either another file was chosen, or this Google account isn’t the one they let in.</Message>
            : known?.isGone && <Message tone="plain">{known.owner} doesn’t show it to you just now. If they’ve let you in again, choose the file once more.</Message>}
          <Card>
            <h2 style={{ fontSize: 19 }}>Choose the file, once</h2>
            <p style={{ marginTop: 8, color: 'var(--muted)' }}>Google asks you which file the app may open. Tap the one with their name, such as “Kim’s data ({config.appName})”, then tap Select.</p>
          </Card>
          <Button disabled={isLeaving} onClick={() => void pick(false)}>{isLeaving ? 'Opening Google…' : 'Choose the file'}</Button>
          <Button look="link" disabled={isLeaving} onClick={() => void pick(true)}>It’s not there, or that didn’t work</Button>
        </>
      ) : <><Message tone="problem">{answer.problem}</Message><Button onClick={() => { setAnswer(null); void attempt(); }}>Try again</Button></>}
      {whose}
      {onlyLooks && <Button look="raised" disabled={isLeaving} onClick={() => void drive.disconnect()}>Use another Google account</Button>}
      {cancel}
    </>
  );
}

function Looking({ looking, person: { id, owner, email, changedAt, checkedAt }, onOpen, onClose }: { looking: DriveLooking; person: LookedPerson; onOpen(): void; onClose(): void }) {
  const [isAsking, setIsAsking] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  return (
    <>
      <Card>
        <h2 style={{ fontSize: 19 }}>{owner} shows you theirs</h2>
        <p style={{ marginTop: 8, color: 'var(--muted)', overflowWrap: 'anywhere' }}>{email && <>{email}<br /></>}{sayWhen(changedAt, checkedAt)}</p>
      </Card>
      {refusal && <Message tone="problem">{refusal}</Message>}
      <Button onClick={() => void looking.choose(id).then((said) => (said === null ? onOpen() : setRefusal(said)))}>Look at it</Button>
      {refusal && <Button look="raised" onClick={() => void looking.check(id).then(setRefusal)}>Look again</Button>}
      <Button look="link" onClick={onClose}>Back to the list</Button>
      <Button look="link" onClick={() => setIsAsking(true)}>Stop looking</Button>
      {isAsking && (
        <Dialog label={`Stop looking at what ${owner} shows?`}>
          <p>It goes from this device. To see it again, you need their link.</p>
          <Button look="danger" onClick={() => void looking.end(id).then((said) => { setIsAsking(false); setRefusal(said); if (said === null) onClose(); })}>Stop looking</Button>
          <Button look="link" onClick={() => setIsAsking(false)}>Cancel</Button>
        </Dialog>
      )}
    </>
  );
}

/** Both, so that an owner who changes nothing doesn't look like a fault. */
export const sayWhen = (changedAt: number | null, checkedAt: number | null): string =>
  `${changedAt === null ? 'Nothing in it yet' : `Last changed ${formatMoment(changedAt)}`}. ${checkedAt === null ? '' : `Checked ${formatMoment(checkedAt)}.`}`.trim();
