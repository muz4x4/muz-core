import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { Drive, DriveLooking, LookedPerson } from '../services';
import { Button, Card, Dialog, Field, formatMoment, Message, Note, Page, Row, Rows, ScreenHeader, SectionTitle } from '../ui';
import { DriveProblem, DriveSignIn, useDrivePass } from './DrivePanel';
import { useCore, useStore } from './hooks';
import { IconFirst, useIconFirst } from './IconFirst';
import { linkFor, ON_ICON, OpenLink, PutOnIcon } from './LookByLink';
import { goBack, goInstead, nameInstead, useRoute } from './router';

export function LookScreen() {
  return <><ScreenHeader title="Look at someone’s data" onBack={goBack} /><Page><LookSteps /></Page></>;
}

/** In the address after `look/`, so that Google sends the user back to where they add somebody. */
const ADD = 'add';

/**
 * Sign in, choose the file once, and look. An app that shows data `locked` needs the owner's link first. What was pasted
 * is in the address, so that Google sends the user back to it. A private link needs none of that (`LookByLink.tsx`).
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
  const byLink = config.googleLinkKey !== undefined;
  const isOpen = config.showing === 'open' && !byLink;
  const [isAdding, setIsAdding] = useState(id === ADD);
  const [hasLink, setHasLink] = useState(!isOpen);
  const icon = useIconFirst();
  const open = useCallback(() => {
    enterLooking();
    goInstead('');
  }, [enterLooking]);

  function read(text: string): void {
    const found = looking.codeIn(text);
    if (!found) return setProblem('There’s no link in that. Copy the whole message they sent you, then paste the message here.');
    setProblem(null);
    setPasted('');
    nameInstead('look', found);
    setCode(found);
  }
  const paste = byLink ? 'Paste the link' : 'Paste the invitation';
  const byCode = lists.find((one) => one.code === code);
  const close = () => { nameInstead('look'); setCode(null); setPicked(null); setIsAdding(false); };
  const first = lists.find((one) => one.byLink && one.isHere);
  if (id === ON_ICON && first) return <PutOnIcon person={lists.find((one) => one.id === looking.state.get().id) ?? first} />;
  if (code && byLink && (byCode?.byLink ?? true)) return <OpenLink key={code} looking={looking} code={code} known={byCode} onOpen={open} onCancel={close} />;
  // Somebody who looks at one already is where they want to be.
  if (icon.isNeeded && lists.length === 0 && !byLink) {
    return (
      <IconFirst onStay={icon.stay} last={<>Tap <strong>Look at someone’s data</strong>{code ? <>{isOpen && <>, then <strong>They sent me a link</strong></>}, then <strong>Paste the invitation</strong></> : ' there, and sign in'}</>}>
        {code && <CopyInvitation code={code} />}
      </IconFirst>
    );
  }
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
      <Note>Somebody who uses {config.appName} can let you see theirs. {byLink ? 'Copy the link they sent you, then paste the link here.' : isOpen ? 'If they sent you a link, paste it here.' : 'They send you a link.'} You can look, but not change anything.</Note>
      {'readText' in (navigator.clipboard ?? {}) && <Button look="raised" onClick={() => void navigator.clipboard.readText().then(read, () => setProblem('The browser didn’t let the app paste. Hold your finger on the box, then tap Paste.'))}>{paste}</Button>}
      <Field label={byLink ? 'Or paste the link here' : 'Or paste their link or message here'} autoComplete="off" autoCapitalize="none" value={pasted} problem={problem ?? undefined} onChange={(event) => { setPasted(event.target.value); setProblem(null); }} />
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
export const sayPerson = ({ email, isHere, isGone, byLink, changedAt }: LookedPerson): string =>
  [email, isGone ? (byLink ? 'Not shown to you just now' : 'No longer shown to you. Let in again? Tap here') : !isHere ? 'Not on this device yet' : changedAt === null ? 'Nothing in it yet' : `Changed ${formatMoment(changedAt)}`].filter(Boolean).join(' · ');

/** The invitation goes along, because an iPhone's or iPad's browser shares nothing with the icon. */
function CopyInvitation({ code }: { code: string }) {
  const [isCopied, setIsCopied] = useState<boolean | null>(null);
  const link = linkFor(code);
  return (
    <>
      <Button onClick={() => void navigator.clipboard.writeText(link).then(() => setIsCopied(true), () => setIsCopied(false))}>{isCopied ? 'Copied' : 'Copy the invitation'}</Button>
      {isCopied === false && <Message tone="problem">It couldn’t be copied. Copy the message they sent you instead.</Message>}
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
          <p style={{ marginTop: 8, color: 'var(--muted)' }}>Use the Google account whose email they invited. Google may offer another one first. {config.appName} sees only the files that Muz’s apps made, and the one you choose.</p>
        </Card>
        <DriveSignIn look="primary" drive={drive} label="Sign in with Google" />
      </>
    );
  }
  return pass === 'ready' ? children : <Note>{pass === 'offline' ? 'There’s no connection to Google Drive. This tries again by itself.' : 'Reconnecting to Google Drive…'}</Note>;
}

/** Another account is the likeliest reason why nothing opens, so it comes before anything is chosen. */
function WhoIsSignedIn({ drive, isLeaving }: { drive: Drive; isLeaving: boolean }) {
  const { config, setup } = useCore();
  const { email } = useStore(drive.state);
  const onlyLooks = useStore(setup) === 'new';
  return (
    <Card>
      <div style={{ display: 'grid', gap: 10, overflowWrap: 'anywhere' }}>
        <p>You’re signed in{email ? <> as <strong>{email}</strong></> : ' to Google'}. Is that the email they invited?</p>
        {!onlyLooks && <p style={{ color: 'var(--muted)' }}>If not, ask them to invite this one. {config.appName} uses one Google account here, also for your own backups.</p>}
        {onlyLooks && <Button look="raised" disabled={isLeaving} onClick={() => void drive.disconnect()}>No, use another Google account</Button>}
      </div>
    </Card>
  );
}

/**
 * In the order that Google shows them (Muz, on a real iPad, 2 January 2027). Google's sign-in pages open the list on the
 * user's own files, and nothing can be asked of them to change that. The list on the app's own page opens on shared ones.
 */
function StepsInGoogle() {
  const { config } = useCore();
  return (
    <>
      <p style={{ marginTop: 8, color: 'var(--muted)' }}>Google opens next, and asks which file the app may open.</p>
      <ol style={{ margin: '10px 0 0', paddingLeft: 24, display: 'grid', gap: 10 }}>
        {!config.googlePickerKey && <li>If Google asks for permission, say yes. The button may say <strong>Approve</strong>, <strong>Continue</strong> or <strong>Allow</strong>.</li>}
        {!config.googlePickerKey && <li>In the list, tap the <strong>Shared with me</strong> tab. Your own files may show first.</li>}
        <li>Tap the file with their name, such as “Kim’s data ({config.appName})”.</li>
        <li>Tap <strong>Insert</strong>. It may say <strong>Select</strong>.</li>
      </ol>
    </>
  );
}

/** Without a link. What was chosen on another device needn't be chosen again, if Google says so. */
function Find({ drive, looking, onOpen, onLink }: { drive: Drive; looking: DriveLooking; onOpen(): void; onLink(): void }) {
  return <><SignedIn drive={drive}><Found drive={drive} looking={looking} onOpen={onOpen} /></SignedIn><Button look="link" onClick={onLink}>They sent me a link</Button></>;
}

function Found({ drive, looking, onOpen }: { drive: Drive; looking: DriveLooking; onOpen(): void }) {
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
      {isAgain && found.length === 0 && <Message tone="problem">That didn’t give the app anyone’s data. Choose the file with their name, under <strong>Shared with me</strong>. If it isn’t there, this may not be the email they invited.</Message>}
      <WhoIsSignedIn drive={drive} isLeaving={isBusy} />
      <Card>
        <h2 style={{ fontSize: 19 }}>Choose their data, once</h2>
        <StepsInGoogle />
      </Card>
      <Button disabled={isBusy} onClick={() => void pick(false)}>{isBusy ? 'Opening…' : 'Choose their data'}</Button>
      <Button look="link" disabled={isBusy} onClick={() => void pick(true)}>It’s not there, so show every file</Button>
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
      <WhoIsSignedIn drive={drive} isLeaving={isLeaving} />
      {'isAgain' in answer ? (
        <>
          {answer.isAgain ? <Message tone="problem">Their data still can’t be opened. Either another file was chosen, or this isn’t the email they invited.</Message>
            : known?.isGone && <Message tone="plain">{known.owner} doesn’t show it to you just now. If they’ve let you in again, choose the file once more.</Message>}
          <Card>
            <h2 style={{ fontSize: 19 }}>Choose the file{known?.isGone ? ' again' : ', once'}</h2>
            <StepsInGoogle />
          </Card>
          <Button disabled={isLeaving} onClick={() => void pick(false)}>{isLeaving ? 'Opening Google…' : 'Choose the file'}</Button>
          <Button look="link" disabled={isLeaving} onClick={() => void pick(true)}>It’s not there, or that didn’t work</Button>
        </>
      ) : <><Message tone="problem">{answer.problem}</Message><Button onClick={() => { setAnswer(null); void attempt(); }}>Try again</Button></>}
    </>
  );
}

function Looking({ looking, person: { id, owner, email, changedAt, checkedAt, byLink }, onOpen, onClose }: { looking: DriveLooking; person: LookedPerson; onOpen(): void; onClose(): void }) {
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
          <p>It goes from this device. To see it again, {isOpen && !byLink ? 'add it here' : 'you need their link'}.</p>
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
