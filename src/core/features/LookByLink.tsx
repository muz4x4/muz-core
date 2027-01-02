import { useCallback, useEffect, useState } from 'react';
import { besideTheAppHere, installStepsHere } from '../domain';
import type { DriveLooking, LookedPerson } from '../services';
import { Button, Card, Message, Note } from '../ui';
import { useCore } from './hooks';
import { goBack } from './router';

/** In the address after `look/`: how to have somebody's data behind an icon. */
export const ON_ICON = 'icon';
export const linkFor = (code: string): string => `${location.origin}${location.pathname.replace(/index\.html$/, '')}#/look/${code}`;

/** A tap on a private link leads here. It needs no sign-in and asks nothing, so the data opens as soon as it has arrived. */
export function OpenLink({ looking, code, known, onOpen, onCancel }: { looking: DriveLooking; code: string; known: LookedPerson | undefined; onOpen(): void; onCancel(): void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  // As it was at first, because it changes while the data arrives.
  const [here] = useState(known?.isHere ? known.id : null);
  const attempt = useCallback(() => {
    // What is on the device opens offline too, and is then checked.
    const opening = here === null ? Promise.resolve(false) : looking.choose(here).then((refused) => refused === null);
    return opening.then((isOpen) => (isOpen ? { isDone: true as const } : looking.add(code))).then((answer) => {
      if ('isDone' in answer) onOpen();
      else setProblem('problem' in answer ? answer.problem : 'That link doesn’t open anything.');
    });
  }, [looking, code, here, onOpen]);
  useEffect(() => void attempt(), [attempt]);
  if (problem === null) return <Message tone="plain">Opening…</Message>;
  return (
    <>
      <Message tone="problem">{problem}</Message>
      {refusal && <Message tone="problem">{refusal}</Message>}
      <Button onClick={() => { setProblem(null); void attempt(); }}>Try again</Button>
      <Button look="link" onClick={onCancel}>{known ? 'Back to the list' : 'Use another link'}</Button>
      {known && <Button look="link" onClick={() => void looking.end(known.id).then((said) => (said === null ? onCancel() : setRefusal(said)))}>Take {known.owner} off the list</Button>}
    </>
  );
}

/** An iPhone or iPad opens links in its browser, never in the icon, and the two share nothing. So the link goes along once. */
export function PutOnIcon({ person }: { person: LookedPerson }) {
  const { config } = useCore();
  const [isCopied, setIsCopied] = useState<boolean | null>(null);
  const link = linkFor(person.code);
  return (
    <>
      <h2 style={{ fontSize: 24, overflowWrap: 'anywhere' }}>Put {person.owner}’s data on your Home Screen</h2>
      <p>First copy the link. The new icon asks for the link once.</p>
      <Button onClick={() => void navigator.clipboard.writeText(link).then(() => setIsCopied(true), () => setIsCopied(false))}>{isCopied ? 'Copied' : 'Copy the link'}</Button>
      {isCopied === false && <Message tone="problem">The link couldn’t be copied. Copy the link in the message they sent you instead.</Message>}
      <Card>
        <ol style={{ margin: 0, paddingLeft: 24, display: 'grid', gap: 10, fontSize: 17 }}>
          {installStepsHere().map((step) => <li key={step}>{step}</li>)}
          <li>In the new icon, tap <strong>Look at someone’s data</strong>, then <strong>Paste the link</strong>.</li>
        </ol>
      </Card>
      <Note>If you have the {config.appName} icon already, skip to the last step.</Note>
      <Button look="link" onClick={goBack}>Not now</Button>
    </>
  );
}

/** Whether the data is open in a phone's or tablet's browser, and the user hasn't put this off. */
export function useIconOffer(): { isOffered: boolean; close(): void } {
  const note = `${useCore().config.repoName}:no-icon`;
  const [isOffered, setIsOffered] = useState(() => localStorage.getItem(note) === null && besideTheAppHere() === 'browser');
  return { isOffered, close: () => { localStorage.setItem(note, 'yes'); setIsOffered(false); } };
}
