import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { countRecords, describeCounts } from '../domain';
import type { DriveLinks, DriveShowing, LinkedPerson, Person, UnfinishedLink } from '../services';
import { Button, Card, Dialog, Field, formatMoment, Message, Note, Row, Rows, SectionTitle, StepPictures } from '../ui';
import { useCore, useStore } from './hooks';
import { go, goBack, goInstead, useRoute } from './router';

/** In the address after `people/`, where anything else is somebody's ID. */
const NEW = 'new';
/** After their ID, once their link has just been made. */
const MADE = '.made';
const STEPS = [{ icon: 'user', name: 'Name' }, { icon: 'share', name: 'Send' }, { icon: 'flag', name: 'Done' }] as const;
const STILL: Record<UnfinishedLink['want'], string> = {
  look: 'Still letting them in. They can’t look yet.', blocked: 'Still blocking. They may be able to look until this is done.', gone: 'Still removing. They may be able to look until this is done.',
};
const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : 'Something went wrong. Try again.');

/** Each person has a private link of their own, and needs no Google account. One question or one person at a time. */
export function LinkedPeople({ links, showing }: { links: DriveLinks; showing: DriveShowing | null }) {
  const { id } = useRoute();
  const unfinished = useStore(links.unfinished);
  const [people, setPeople] = useState<LinkedPerson[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [isWorking, setIsWorking] = useState(false);
  const load = useCallback(() => links.list().then((next) => { setPeople(next); setProblem(null); }, (error: unknown) => setProblem(wordsOf(error))), [links]);
  // Also when something has ended by itself.
  useEffect(() => void load(), [load, unfinished]);

  async function work(job: () => Promise<void>): Promise<boolean> {
    setIsWorking(true);
    setProblem(null);
    const wrong = await job().then(() => null, wordsOf);
    await load();
    setIsWorking(false);
    if (wrong !== null) setProblem(wrong);
    return wrong === null;
  }
  const failed = problem && <Message tone="problem">{problem}</Message>;
  if (people === null) return <>{failed || <Note>Asking Google who can look…</Note>}{problem && <Button look="raised" onClick={() => void load()}>Try again</Button>}</>;

  const waiting = unfinished.length > 0 && !isWorking && (
    <Message tone="warning">
      <strong>Not finished yet</strong>
      {unfinished.map((one) => <div key={one.id} style={{ marginTop: 6, overflowWrap: 'anywhere' }}>{one.name}: {STILL[one.want]}</div>)}
      <div style={{ marginTop: 6 }}>It carries on by itself while the app is open and online.</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
        <Button look="raised" onClick={() => void work(links.finish)}>Try again now</Button>
        {unfinished.filter(({ want }) => want === 'look').map(({ id: of, name }) => <Button key={of} look="raised" onClick={() => void work(() => links.remove({ id: of, name, link: '', isBlocked: false, since: null, isFromHere: true }))}>Don’t let in {name}</Button>)}
      </div>
    </Message>
  );
  const isMade = id?.endsWith(MADE) ?? false;
  const person = people.find((one) => one.id === (isMade ? id?.slice(0, -MADE.length) : id));
  if (person && isMade) return <Send key={person.id} person={person} />;
  if (person) {
    return (
      <>
        {failed}
        {waiting}
        <OnePerson person={person} isWorking={isWorking} onBlock={() => void work(() => links.block(person))} onLetBackIn={() => void work(() => links.letBackIn(person))} onRemove={async () => { if (await work(() => links.remove(person))) goBack(); }} />
      </>
    );
  }
  if (id === NEW || (people.length === 0 && (unfinished.length === 0 || isWorking))) {
    return (
      <>
        {failed}
        {waiting}
        <Invite isWorking={isWorking} onInvite={(name) => void work(async () => {
          const made = await links.invite(name);
          // The list is asked for again before this screen changes.
          await load();
          if (id === NEW) goInstead('people', `${made}${MADE}`);
          else go('people', `${made}${MADE}`);
        })} />
        {showing && <WithAccounts showing={showing} />}
      </>
    );
  }
  return (
    <>
      {failed}
      {waiting}
      {people.some(({ isFromHere, isBlocked }) => !isFromHere && !isBlocked) && <NotFromHere isWorking={isWorking} onTake={() => work(links.takeOver)} />}
      <Rows>{people.map((one) => <Row key={one.id} title={<span style={{ overflowWrap: 'anywhere' }}>{one.name}</span>} detail={<Standing person={one} />} onClick={() => go('people', one.id)} />)}</Rows>
      <Button onClick={() => go('people', NEW)}>Invite someone</Button>
      <Note>Your changes reach them while the app is open here and online, usually within a minute. They see the names of attached files only. The app can’t tell whether somebody has opened their link.</Note>
      {showing && <WithAccounts showing={showing} />}
    </>
  );
}

const Standing = ({ person: { isBlocked, since } }: { person: LinkedPerson }) =>
  <span style={{ color: isBlocked ? 'var(--warn)' : 'var(--up)' }}>{isBlocked ? 'Blocked' : 'Can look'}{since !== null && ` since ${formatMoment(since)}`}</span>;

const Part = ({ title, children }: { title: string; children: ReactNode }) => <div><h3 style={{ marginBottom: 3, fontSize: 15, color: 'var(--accent)' }}>{title}</h3><p>{children}</p></div>;

function Invite({ isWorking, onInvite }: { isWorking: boolean; onInvite(name: string): void }) {
  const [name, setName] = useState('');
  return (
    <>
      <StepPictures steps={STEPS} now={0} />
      <h2 style={{ fontSize: 24 }}>Let someone look at your data</h2>
      <form onSubmit={(event: FormEvent) => { event.preventDefault(); onInvite(name); }} style={{ display: 'grid', gap: 14 }}>
        <Field label="Their name" autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} />
        <Button type="submit" disabled={isWorking || name.trim() === ''}>{isWorking ? 'Making their link…' : 'Make their link'}</Button>
      </form>
      <Card>
        <div style={{ display: 'grid', gap: 12 }}>
          <Part title="After this">You send them the link. They tap the link and see your data, with no sign-in. They can look, and only you can change things.</Part>
          <Part title="Good to know">Anyone who gets the link can look too, until you block that link. They could also find out your Google name and email.</Part>
        </div>
      </Card>
    </>
  );
}

/** Only the link is shared. On a real iPad, Messages opened from the share sheet without any words (2 January 2027). So it is copied too. */
function SendLink({ person: { name, link }, look, label, onSent }: { person: LinkedPerson; look: 'primary' | 'raised'; label: string; onSent?(): void }) {
  const [done, setDone] = useState<'copied' | 'refused' | 'sent' | null>(null);
  const answer = useRef<HTMLDivElement>(null);
  useEffect(() => { if (done) answer.current?.scrollIntoView({ block: 'nearest' }); }, [done]);
  const copy = () => navigator.clipboard.writeText(link).then(() => true, () => false);
  function send(): void {
    // Both start in the same tap, or the browser refuses the second.
    const copying = copy();
    void navigator.share({ url: link }).then(() => {
      onSent?.();
      return copying;
    }).then((isCopied) => setDone(isCopied ? 'sent' : null), () => undefined);
  }
  const canShare = 'share' in navigator;
  return (
    <>
      {canShare && <Button look={look} onClick={send}>{label}</Button>}
      <Button look={canShare ? 'link' : look} onClick={() => void copy().then((isCopied) => { setDone(isCopied ? 'copied' : 'refused'); if (isCopied) onSent?.(); })}>{done === 'copied' ? 'Copied' : `Copy ${name}’s link`}</Button>
      <div ref={answer} hidden={done === null}>
        {done === 'copied' && <Message tone="good">Now open Messages, Mail or any other app, press and hold where you type, and tap Paste.</Message>}
        {done === 'sent' && <Message tone="plain">The link is copied too. If the message opened empty, press and hold where you type, and tap Paste.</Message>}
        {done === 'refused' && <Message tone="problem">The link couldn’t be copied. Press and hold the link to select it: <span style={{ overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{link}</span></Message>}
      </div>
    </>
  );
}

function Send({ person }: { person: LinkedPerson }) {
  const [isSent, setIsSent] = useState(false);
  return (
    <>
      <StepPictures steps={STEPS} now={isSent ? 2 : 1} />
      <h2 style={{ fontSize: 24, overflowWrap: 'anywhere' }}>{isSent ? `${person.name} can look now` : `Send ${person.name} their link`}</h2>
      <p>{isSent ? `When ${person.name} taps the link, your data opens. The app can’t tell whether they have.` : `The link is ready. Choose Messages, Mail or another app, then choose ${person.name}.`}</p>
      <SendLink person={person} look={isSent ? 'raised' : 'primary'} label={isSent ? `Send ${person.name}’s link again` : `Send ${person.name}’s link`} onSent={() => setIsSent(true)} />
      <Button look={isSent ? 'primary' : 'link'} onClick={() => goInstead('people')}>{isSent ? 'Done' : 'Send the link later'}</Button>
    </>
  );
}

function OnePerson({ person, isWorking, onBlock, onLetBackIn, onRemove }: { person: LinkedPerson; isWorking: boolean; onBlock(): void; onLetBackIn(): void; onRemove(): Promise<void> }) {
  const [isRemoving, setIsRemoving] = useState(false);
  const { name, isBlocked } = person;
  const choice = (words: string, button: ReactNode) => <Card><div style={{ display: 'grid', gap: 10 }}>{button}<p style={{ color: 'var(--muted)' }}>{words}</p></div></Card>;
  return (
    <div aria-busy={isWorking} style={{ display: 'grid', gap: 14 }}>
      <div><h2 style={{ fontSize: 24, overflowWrap: 'anywhere' }}>{name}</h2><p style={{ marginTop: 4 }}><Standing person={person} /></p></div>
      {isBlocked ? choice(`The link ${name} has works again. There’s nothing to send.`, <Button disabled={isWorking} onClick={onLetBackIn}>{isWorking ? 'Working…' : 'Let back in'}</Button>)
        : (
          <>
            {choice(`${name}’s link stops, and your data goes from their device when it’s next online. Nobody else’s link changes. You can let ${name} back in.`, <Button look="raised" disabled={isWorking} onClick={onBlock}>{isWorking ? 'Working…' : 'Block'}</Button>)}
            {choice(`If ${name} lost the link, or has a new device.`, <SendLink person={person} look="raised" label={`Send ${name}’s link again`} />)}
          </>
        )}
      {choice(`${name}’s link stops for good, and ${name} leaves this list.`, <Button look="danger" disabled={isWorking} onClick={() => setIsRemoving(true)}>Remove</Button>)}
      <Note>Neither can undo what they’ve already seen or saved.</Note>
      {isRemoving && (
        <Dialog label={`Remove ${name}?`}>
          <p>{name}’s link never works again. To stop {name} for a while, use Block instead.</p>
          <Button look="danger" disabled={isWorking} onClick={() => void onRemove().then(() => setIsRemoving(false))}>{isWorking ? 'Working…' : 'Remove'}</Button>
          <Button look="link" disabled={isWorking} onClick={() => setIsRemoving(false)}>Cancel</Button>
        </Dialog>
      )}
    </div>
  );
}

function NotFromHere({ isWorking, onTake }: { isWorking: boolean; onTake(): Promise<boolean> }) {
  const { real, kinds } = useCore();
  const { data } = useStore(real);
  const [isAsking, setIsAsking] = useState(false);
  return (
    <>
      <Message tone="warning"><strong>Changes made here don’t reach everyone.</strong> Some see what another of your devices showed them, or the app before you added it again. If you still use that device, turn on syncing on both. If not, show them what’s here instead.</Message>
      <Button look="raised" disabled={isWorking} onClick={() => setIsAsking(true)}>Show what’s on this device</Button>
      {isAsking && (
        <Dialog label="Show what’s on this device?">
          {countRecords(data, kinds) === 0 ? <p><strong>There’s nothing here yet,</strong> so they’d see an empty list. To get your own data back first, turn on syncing or restore a backup.</p>
            : <p>They’ll see {describeCounts(data, kinds)}, and each change you make here, in place of what they see now.</p>}
          <Button disabled={isWorking} onClick={() => void onTake().then(() => setIsAsking(false))}>{isWorking ? 'Working…' : 'Show what’s here'}</Button>
          <Button look="link" disabled={isWorking} onClick={() => setIsAsking(false)}>Cancel</Button>
        </Dialog>
      )}
    </>
  );
}

/** Those let in before there were links, each with a Google account. They go on seeing changes until they are removed. */
function WithAccounts({ showing }: { showing: DriveShowing }) {
  const [people, setPeople] = useState<Person[]>([]);
  const [isWorking, setIsWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const unfinished = useStore(showing.unfinished);
  useEffect(() => void showing.shownTo().then((shown) => setPeople(shown.people), () => undefined), [showing, unfinished]);
  if (people.length === 0) return null;
  async function remove(person: Person): Promise<void> {
    setIsWorking(true);
    setProblem(await showing.remove(person).then((shown) => { setPeople(shown.people); return null; }, wordsOf));
    setIsWorking(false);
  }
  return (
    <>
      <SectionTitle>Invited with a Google account</SectionTitle>
      <Note>This is the older way. They can go on looking. To move someone to a link, invite them above, then remove them here.</Note>
      {problem && <Message tone="problem">{problem}</Message>}
      {people.map((person) => (
        <section key={person.email} aria-label={person.email} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: 16, borderRadius: 16, background: 'var(--card)' }}>
          <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}><strong>{person.name ?? person.email}</strong><div style={{ color: 'var(--muted)', fontSize: 15 }}>{person.viewerId === null ? 'Blocked' : 'Can look'}</div></div>
          <Button look="raised" disabled={isWorking} onClick={() => void remove(person)}>Remove</Button>
        </section>
      ))}
    </>
  );
}
