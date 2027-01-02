import { useEffect, useRef, useState, type FormEvent } from 'react';
import { countRecords, describeCounts } from '../domain';
import type { Drive, DriveShowing, Person, ShownTo } from '../services';
import { Button, Card, Dialog, Field, formatMoment, Message, Note, Page, ScreenHeader, SectionTitle } from '../ui';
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

/** Each step is what the person sees next, in order. Google's own were seen on a real iPad (2 January 2027). */
function invitationFor(appName: string, link: string, email: string, isOpen: boolean, withLink: boolean): string {
  const inGoogle = 'In Google, tap Approve, then the “Shared with me” tab, then the file with my name, then Insert.';
  const steps = [
    `Open ${link.split('#')[0]}\nOn an iPhone or iPad, tap Share, then Add to Home Screen, and open it from the new icon.`,
    `Tap “Look at someone’s data”.${withLink ? `${isOpen ? ' Tap “They sent me a link”.' : ''} Copy this whole message and paste it there.` : ''}`,
    `Sign in to Google as ${email}. It has to be that one.`,
    `Tap “${withLink ? 'Choose the file' : 'Choose their data'}”. ${inGoogle}`,
  ];
  return `You can look at my data in ${appName}.\n\n${steps.map((step, place) => `${place + 1}. ${step}`).join('\n\n')}${withLink ? `\n\nThe link to paste: ${link}` : ''}`;
}

/**
 * In view, so that the user sees what they send. On a real iPad, Messages opened from the share sheet without the text
 * (2 January 2027), and no page of Apple's says why. So it is copied first whichever button is tapped.
 */
function Invitation({ text }: { text: string }) {
  const [done, setDone] = useState<'copied' | 'refused' | 'sent' | null>(null);
  const answer = useRef<HTMLDivElement>(null);
  // On a phone it is below the buttons, so out of view.
  useEffect(() => { if (done) answer.current?.scrollIntoView({ block: 'nearest' }); }, [done]);
  const copy = () => navigator.clipboard.writeText(text).then(() => true, () => false);
  function send(): void {
    // Both start in the same tap, or the browser refuses the second.
    const copying = copy();
    void navigator.share({ text }).catch(() => undefined);
    void copying.then((isCopied) => setDone(isCopied ? 'sent' : null));
  }
  return (
    <>
      <div role="group" aria-label="The message" style={{ padding: 14, borderRadius: 12, background: 'var(--ground)', fontSize: 15, lineHeight: 1.4, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{text}</div>
      <Button onClick={() => void copy().then((isCopied) => setDone(isCopied ? 'copied' : 'refused'))}>{done === 'copied' ? 'Copied' : 'Copy the message'}</Button>
      {'share' in navigator && <Button look="raised" onClick={send}>Choose an app to send it</Button>}
      <div ref={answer} hidden={done === null}>
        {done === 'copied' && <Message tone="good">Now open Messages, Mail or any other app, press and hold where you type, and tap Paste.</Message>}
        {done === 'sent' && <Message tone="plain">It’s copied too. If the message opens empty, press and hold where you type, and tap Paste.</Message>}
        {done === 'refused' && <Message tone="problem">It couldn’t be copied. Press and hold the message above to select it.</Message>}
      </div>
    </>
  );
}

/** What the card with the message is about. */
type Sent = { email: string; why: 'new' | 'back' | 'again' } | null;

function People({ showing }: { showing: DriveShowing }) {
  const { config, real, kinds } = useCore();
  const { data } = useStore(real);
  const [isTaking, setIsTaking] = useState(false);
  const [hasNewLink, setHasNewLink] = useState(false);
  const [shown, setShown] = useState<ShownTo | null>(null);
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState<Sent>(null);
  const [removing, setRemoving] = useState<Person | null>(null);
  const [isWorking, setIsWorking] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const card = useRef<HTMLDivElement>(null);
  // The button that opened it can be far down the list.
  useEffect(() => { if (sending) card.current?.scrollIntoView({ block: 'center' }); }, [sending]);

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

  const send = (next: Sent) => { setWithLink(!isOpen); setSending(next); };
  async function letIn(who: string, why: 'new' | 'back'): Promise<void> {
    if (!(await work(() => showing.invite(who)))) return;
    setEmail('');
    send({ email: who, why });
  }
  function invite(event: FormEvent): void {
    event.preventDefault();
    const who = email.trim();
    void letIn(who, shown?.people.some((one) => one.viewerId === null && one.email.toLowerCase() === who.toLowerCase()) ? 'back' : 'new');
  }
  const block = (person: Person) => work(() => showing.block(person)).then(() => setSending(null));
  const link = shown?.link ?? '';
  const isOpen = config.showing === 'open';
  const [withLink, setWithLink] = useState(!isOpen);
  return (
    <div aria-busy={isWorking} style={{ display: 'grid', gap: 14 }}>
      <WhatItDoes />
      {problem && <Message tone="problem">{problem}</Message>}
      {!shown && !problem && <Note>Asking Google who can look…</Note>}
      {!shown && problem && <Button look="raised" disabled={isWorking} onClick={() => void work(showing.shownTo)}>Try again</Button>}
      {shown && !shown.isFromHere && shown.people.some(({ viewerId }) => viewerId !== null) && (
        <>
          <Message tone="warning"><strong>Changes made here don’t reach them.</strong> {shown.canOpen ? 'They see what another of your devices showed them, or the app before you added it again. If you still use that device, turn on syncing on both, and they see changes from either.' : 'They see what was shown with another passphrase, on another of your devices or before you added the app again.'} If not, show them what’s here instead.</Message>
          <Button look="raised" disabled={isWorking} onClick={() => setIsTaking(true)}>Show what’s on this device</Button>
        </>
      )}
      {hasNewLink && <Message tone="warning"><strong>Everyone needs the new link.</strong> The one they had doesn’t open your data any more. Tap Show invitation beside each person, and send it again.</Message>}
      {sending && link && (
        <div ref={card}>
          <Card>
            <div style={{ display: 'grid', gap: 12 }}>
              <h2 style={{ fontSize: 19, overflowWrap: 'anywhere' }}>{sending.why === 'back' ? `${sending.email} can look again` : `${sending.email} can look now`}</h2>
              <p style={{ color: 'var(--muted)' }}>{sending.why === 'back' ? 'Their app finds it again when they open it. If it doesn’t, send them this message.' : 'They don’t know yet, so send them this message. It has every step.'} Only that Google account gets in, whoever reads it.</p>
              <Invitation key={`${sending.email} ${withLink}`} text={invitationFor(config.appName, link, sending.email, isOpen, withLink)} />
              {!withLink && <Button look="link" onClick={() => { setWithLink(true); }}>They can’t find my file. Put a link in the message</Button>}
            </div>
          </Card>
        </div>
      )}
      {isOpen && <Note><strong>The copy they see isn’t locked with your passphrase.</strong> Google’s sharing protects it, as with any file you share in Google Drive. So Google could read it, and so could anyone who gets into their Google account. Your own data, syncing and backups stay locked.</Note>}
      {shown && (shown.canOpen || shown.people.length === 0) && (
        <form onSubmit={invite} style={{ display: 'grid', gap: 14 }}>
          <Field label="Their Google account’s email" type="email" autoComplete="off" autoCapitalize="none" value={email} onChange={(event) => setEmail(event.target.value)} />
          <Button type="submit" look={sending ? 'raised' : 'primary'} disabled={isWorking || email.trim() === ''}>{isWorking ? 'Working…' : 'Invite'}</Button>
        </form>
      )}
      {shown && shown.people.length > 0 && (
        <>
          <SectionTitle>People</SectionTitle>
          {shown.people.map((person) => (
            <section key={person.email} aria-label={person.email} style={{ display: 'grid', gap: 12, padding: 16, borderRadius: 16, background: 'var(--card)' }}>
              <div style={{ overflowWrap: 'anywhere' }}>
                <strong>{person.name ?? person.email}</strong>
                {person.name !== null && person.name !== person.email && <div style={{ color: 'var(--muted)', fontSize: 15 }}>{person.email}</div>}
                <div style={{ color: person.viewerId === null ? 'var(--warn)' : 'var(--up)', fontSize: 15 }}>{person.viewerId === null ? 'Blocked' : 'Can look'}{person.since !== null && ` since ${formatMoment(person.since)}`}</div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {person.viewerId === null
                  ? <Button look="raised" disabled={isWorking} onClick={() => void letIn(person.email, 'back')}>Let back in</Button>
                  : <><Button look="raised" disabled={isWorking} onClick={() => send({ email: person.email, why: 'again' })}>Show invitation</Button><Button look="raised" disabled={isWorking} onClick={() => void block(person)}>Block</Button></>}
                <Button look="raised" disabled={isWorking} onClick={() => setRemoving(person)}>Remove</Button>
              </div>
            </section>
          ))}
          <Note>Blocking and removing both make Google refuse them, and the app takes your data off their device when it’s next online. Neither can undo what they’ve already seen or saved. The app can’t tell you whether somebody has started looking, or when they last did.</Note>
        </>
      )}
      <Note>Your changes reach them while the app is open here and online, usually within 30 seconds. They don’t get attached files. Your passphrase stays yours.</Note>
      {isTaking && (
        <Dialog label="Show what’s on this device?">
          {countRecords(data, kinds) === 0 ? <p><strong>There’s nothing here yet,</strong> so they’d see an empty list. To get your own data back first, turn on syncing or restore a backup.</p>
            : <p>They’ll see {describeCounts(data, kinds)}, and each change you make here, in place of what they see now.{shown?.canOpen === false && !isOpen && ' You send each of them a new link.'}</p>}
          <p>Changes on a device that doesn’t sync with this one stop reaching them.</p>
          <Button disabled={isWorking} onClick={() => { const isNewKey = shown?.canOpen === false && !isOpen; void work(showing.takeOver).then((isDone) => { setIsTaking(false); if (isDone) setHasNewLink(isNewKey); }); }}>{isWorking ? 'Working…' : 'Show what’s here'}</Button>
          <Button look="link" disabled={isWorking} onClick={() => setIsTaking(false)}>Cancel</Button>
        </Dialog>
      )}
      {removing && (
        <Dialog label={`Remove ${removing.email}?`}>
          <p>{removing.viewerId === null ? 'They leave this list. They can’t look now, and that stays so.' : 'They can’t look any more, and they leave this list. To stop them for a while, use Block instead.'}</p>
          <Button look="danger" disabled={isWorking} onClick={() => void work(() => showing.remove(removing)).then(() => { setRemoving(null); setSending(null); })}>{isWorking ? 'Working…' : 'Remove'}</Button>
          <Button look="link" disabled={isWorking} onClick={() => setRemoving(null)}>Cancel</Button>
        </Dialog>
      )}
    </div>
  );
}
