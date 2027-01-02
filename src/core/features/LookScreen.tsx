import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { besideTheAppHere, installReasonHere, installStepsHere } from '../domain';
import type { Drive, DriveLooking, LookedPerson } from '../services';
import { Button, Card, Dialog, Field, formatMoment, Icon, Message, Note, Page, Row, Rows, ScreenHeader, SectionTitle } from '../ui';
import { DriveProblem, DriveSignIn, useDrivePass } from './DrivePanel';
import { useCore, useStore } from './hooks';
import { goBack, goInstead, nameInstead, useRoute } from './router';

export function LookScreen() {
  return <><ScreenHeader title="Look at someone’s data" onBack={goBack} /><Page><LookSteps /></Page></>;
}

/** In the address after `look/`, so that Google sends the user back to where they add somebody. */
const ADD = 'add';

/**
 * Sign in, choose the file once, and look. An app that shows data `locked` needs the owner's link first. What was pasted
 * is in the address, so that Google sends the user back to it.
 */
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
  const isOpen = config.showing === 'open';
  const [isAdding, setIsAdding] = useState(id === ADD);
  const [hasLink, setHasLink] = useState(!isOpen);
  // Noted for this window, because going to Google and back opens the app afresh.
  const note = `${config.repoName}:look-here`;
  const [isHere, setIsHere] = useState(() => sessionStorage.getItem(note) !== null || besideTheAppHere() === null);
  const stay = () => { sessionStorage.setItem(note, 'yes'); setIsHere(true); };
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
  const close = () => { nameInstead('look'); setCode(null); setPicked(null); setIsAdding(false); };
  // Somebody who looks at one already is where they want to be.
  if (!isHere && lists.length === 0) return <IconFirst code={code} onStay={stay} />;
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
      <Note>Somebody who uses {config.appName} can let you see theirs. {isOpen ? 'If they sent you a link, paste it here.' : 'They send you a link.'} You can look, but not change anything.</Note>
      {'readText' in (navigator.clipboard ?? {}) && <Button look="raised" onClick={() => void navigator.clipboard.readText().then(read, () => setProblem('The browser didn’t let the app paste. Hold your finger on the box, then tap Paste.'))}>Paste the invitation</Button>}
      <Field label="Or paste their link or message here" autoComplete="off" autoCapitalize="none" value={pasted} problem={problem ?? undefined} onChange={(event) => { setPasted(event.target.value); setProblem(null); }} />
      <Button type="submit" disabled={pasted.trim() === ''}>Next</Button>
    </form>
  );
  const back = <Button look="link" onClick={() => { setHasLink(false); setProblem(null); }}>I have no link</Button>;
  const add = hasLink ? <>{form}{isOpen && back}</> : <Find drive={drive} looking={looking} onOpen={open} onLink={() => setHasLink(true)} />;
  if (lists.length === 0) return add;
  if (isOpen && isAdding) return <>{add}<Button look="link" onClick={close}>Back to the list</Button></>;
  return (
    <>
      <SectionTitle>They let you look</SectionTitle>
      <Rows>{lists.map((one) => <Row key={one.id} title={<span style={{ overflowWrap: 'anywhere' }}>{one.owner}</span>} detail={sayPerson(one)} onClick={() => tap(one)} />)}</Rows>
      {isOpen ? <Button look="raised" onClick={() => { nameInstead('look', ADD); setIsAdding(true); }}>Add someone else’s</Button> : <><SectionTitle>Add someone else’s</SectionTitle>{form}</>}
    </>
  );
}

/** Their address as well, because two people can have the same name. */
export const sayPerson = ({ email, isHere, isGone, changedAt }: LookedPerson): string =>
  [email, isGone ? 'No longer shown to you' : !isHere ? 'Not on this device yet' : changedAt === null ? 'Nothing in it yet' : `Changed ${formatMoment(changedAt)}`].filter(Boolean).join(' · ');

/** An iPhone's or iPad's browser shares nothing with the icon, so whoever starts there would have to do it all again. */
function IconFirst({ code, onStay }: { code: string | null; onStay(): void }) {
  const { config } = useCore();
  const [isCopied, setIsCopied] = useState<boolean | null>(null);
  const { why } = installReasonHere();
  const [first = '', ...rest] = installStepsHere();
  const link = `${location.origin}${location.pathname.replace(/index\.html$/, '')}#/look/${code}`;
  return (
    <>
      <Card>
        <h2 style={{ fontSize: 19 }}>First, give {config.appName} its own icon</h2>
        <p style={{ marginTop: 8, color: 'var(--muted)' }}>{why} If you have the icon already, open the app from there.</p>
      </Card>
      {code && <><Button onClick={() => void navigator.clipboard.writeText(link).then(() => setIsCopied(true), () => setIsCopied(false))}>{isCopied ? 'Copied' : 'Copy the invitation'}</Button>
        {isCopied === false && <Message tone="problem">It couldn’t be copied. Copy the message they sent you instead.</Message>}</>}
      <ol style={{ margin: 0, paddingLeft: 24, display: 'grid', gap: 10, fontSize: 17 }}>
        <li>{first.startsWith('Tap Share') ? <>Tap Share <span style={{ display: 'inline-block', verticalAlign: 'middle', color: 'var(--link)' }}><Icon name="share" size={24} /></span>{first.slice('Tap Share'.length)}</> : first}</li>
        {rest.map((step) => <li key={step}>{step}</li>)}
        <li>Tap <strong>Look at someone’s data</strong>{code ? <>{config.showing === 'open' && <>, then <strong>They sent me a link</strong></>}, then <strong>Paste the invitation</strong></> : ' there, and sign in'}</li>
      </ol>
      {besideTheAppHere() === 'inside' ? <Note>This page is open inside another app, where Google doesn’t let anyone sign in. To carry on without the icon, open it in your browser.</Note>
        : <Button look="link" onClick={onStay}>Carry on in this browser</Button>}
    </>
  );
}

/** What is inside is there only once Google can be asked. */
function SignedIn({ drive, children }: { drive: Drive; children: ReactNode }) {
  const { config } = useCore();
  const { isOn } = useStore(drive.state);
  const pass = useDrivePass(drive, true);
  if (!isOn || pass === 'ask') {
    return (
      <>
        <Card>
          <h2 style={{ fontSize: 19 }}>Sign in to Google</h2>
          <p style={{ marginTop: 8, color: 'var(--muted)' }}>Use the Google account that they let in. {config.appName} sees only the files that Muz’s apps made, and the one you choose.</p>
        </Card>
        <DriveSignIn look="primary" drive={drive} label="Sign in with Google" />
      </>
    );
  }
  return pass === 'ready' ? children : <Note>{pass === 'offline' ? 'There’s no connection to Google Drive. This tries again by itself.' : 'Reconnecting to Google Drive…'}</Note>;
}

/** Another account is the likeliest reason why nothing opens. */
function WhoIsSignedIn({ drive, isLeaving }: { drive: Drive; isLeaving: boolean }) {
  const { config, setup } = useCore();
  const { email } = useStore(drive.state);
  const onlyLooks = useStore(setup) === 'new';
  return (
    <>
      <Note>
        You’re signed in{email ? ` as ${email}` : ''}. {onlyLooks ? 'If that isn’t the account they let in, sign in with the other one.' : `If that isn’t the account they let in, ask them to let this one in. ${config.appName} uses one Google account here, also for your own backups.`}
      </Note>
      {onlyLooks && <Button look="raised" disabled={isLeaving} onClick={() => void drive.disconnect()}>Use another Google account</Button>}
    </>
  );
}

/** Without a link. What was chosen on another device needn't be chosen again, if Google says so. */
function Find({ drive, looking, onOpen, onLink }: { drive: Drive; looking: DriveLooking; onOpen(): void; onLink(): void }) {
  return <><SignedIn drive={drive}><Found drive={drive} looking={looking} onOpen={onOpen} /></SignedIn><Button look="link" onClick={onLink}>They sent me a link</Button></>;
}

function Found({ drive, looking, onOpen }: { drive: Drive; looking: DriveLooking; onOpen(): void }) {
  const { config } = useCore();
  const [answer, setAnswer] = useState<Awaited<ReturnType<DriveLooking['find']>> | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const take = useCallback(async (id: string) => {
    setIsBusy(true);
    const next = await looking.addFound(id);
    if ('isDone' in next) return onOpen();
    setIsBusy(false);
    setAnswer({ problem: 'problem' in next ? next.problem : 'Google doesn’t open it just now. Try again.' });
  }, [looking, onOpen]);
  const ask = useCallback(() => looking.find().then((next) => {
    const [only, ...others] = 'found' in next && next.isAgain ? next.found : [];
    if (only && others.length === 0) void take(only.id);
    else setAnswer(next);
  }), [looking, take]);
  useEffect(() => void ask(), [ask]);

  async function pick(isOtherWay: boolean): Promise<void> {
    setIsBusy(true);
    nameInstead('look', ADD);
    const refusal = await looking.pickAny(ADD, isOtherWay);
    if (refusal === null) return;
    setIsBusy(false);
    setAnswer({ problem: refusal });
  }
  if (answer === null) return <Message tone="plain">Looking for what’s shown to you…</Message>;
  if ('problem' in answer) return <><DriveProblem drive={drive} /><Message tone="problem">{answer.problem}</Message><Button onClick={() => { setAnswer(null); void ask(); }}>Try again</Button><WhoIsSignedIn drive={drive} isLeaving={isBusy} /></>;
  const { found, isAgain } = answer;
  return (
    <>
      <DriveProblem drive={drive} />
      {found.length > 0 && <><SectionTitle>Shown to you</SectionTitle><Rows>{found.map(({ id, owner, email }) => <Row key={id} title={<span style={{ overflowWrap: 'anywhere' }}>{owner}</span>} detail={email} onClick={() => { if (!isBusy) void take(id); }} />)}</Rows></>}
      {isAgain && found.length === 0 && <Message tone="problem">That didn’t give the app anyone’s data. Choose the file with their name. If it isn’t there, ask them to check that they let in this Google account.</Message>}
      <Card>
        <h2 style={{ fontSize: 19 }}>Choose their data, once</h2>
        <p style={{ marginTop: 8, color: 'var(--muted)' }}>Google asks which file the app may open. Tap the one with their name, such as “Kim’s data ({config.appName})”, then tap Select.</p>
      </Card>
      <Button disabled={isBusy} onClick={() => void pick(false)}>{isBusy ? 'Opening…' : 'Choose their data'}</Button>
      <Button look="link" disabled={isBusy} onClick={() => void pick(true)}>It’s not there, so show every file</Button>
      <WhoIsSignedIn drive={drive} isLeaving={isBusy} />
    </>
  );
}

/** With a link, or for somebody on the list. One thing at a time: sign in, then choose the file if Google asks for that. */
function Open({ drive, looking, code, known, onOpen, onCancel }: { drive: Drive; looking: DriveLooking; code: string; known: LookedPerson | undefined; onOpen(): void; onCancel(): void }) {
  const [refusal, setRefusal] = useState<string | null>(null);
  return (
    <>
      <SignedIn drive={drive}><OpenOne drive={drive} looking={looking} code={code} known={known} onOpen={onOpen} /></SignedIn>
      {refusal && <Message tone="problem">{refusal}</Message>}
      <Button look="link" onClick={onCancel}>{known ? 'Back to the list' : 'Use another link'}</Button>
      {known && <Button look="link" onClick={() => void looking.end(known.id).then((said) => (said === null ? onCancel() : setRefusal(said)))}>Take {known.owner} off the list</Button>}
    </>
  );
}

function OpenOne({ drive, looking, code, known, onOpen }: { drive: Drive; looking: DriveLooking; code: string; known: LookedPerson | undefined; onOpen(): void }) {
  const { config } = useCore();
  const [answer, setAnswer] = useState<{ isAgain: boolean } | { problem: string } | null>(null);
  const [isLeaving, setIsLeaving] = useState(false);
  const attempt = useCallback(() => looking.add(code).then((next) => {
    if ('isDone' in next) onOpen();
    else setAnswer(next);
  }), [looking, code, onOpen]);
  useEffect(() => void attempt(), [attempt]);

  async function pick(isOtherWay: boolean): Promise<void> {
    setIsLeaving(true);
    const refusal = await looking.pick(code, isOtherWay);
    if (refusal === null) return;
    setIsLeaving(false);
    setAnswer({ problem: refusal });
  }
  if (answer === null) return <Message tone="plain">Looking for it…</Message>;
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
      <WhoIsSignedIn drive={drive} isLeaving={isLeaving} />
    </>
  );
}

function Looking({ looking, person: { id, owner, email, changedAt, checkedAt }, onOpen, onClose }: { looking: DriveLooking; person: LookedPerson; onOpen(): void; onClose(): void }) {
  const isOpen = useCore().config.showing === 'open';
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
          <p>It goes from this device. To see it again, {isOpen ? 'add it here' : 'you need their link'}.</p>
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
