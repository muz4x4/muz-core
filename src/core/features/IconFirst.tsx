import { useState, type ReactNode } from 'react';
import { besideTheAppHere, installReasonHere, installStepsHere, isIconApartHere } from '../domain';
import { Button, Card, Icon, Message, Note } from '../ui';
import { useCore } from './hooks';

/**
 * Whether to show `IconFirst`. What the user chose is noted for this window, because going to Google and back opens the
 * app afresh.
 */
export function useIconFirst(): { isNeeded: boolean; stay(): void } {
  const note = `${useCore().config.repoName}:in-browser`;
  const [isNeeded, setIsNeeded] = useState(() => sessionStorage.getItem(note) === null && besideTheAppHere() !== null);
  return { isNeeded, stay: () => { sessionStorage.setItem(note, 'yes'); setIsNeeded(false); } };
}

/** The steps, with the Share button as it looks, and what goes wrong without them. `last` is what to do in the app then. */
export function IconSteps({ last }: { last?: ReactNode }) {
  const [first = '', ...rest] = installStepsHere();
  const share = 'Tap Share';
  return (
    <>
      <ol style={{ margin: 0, paddingLeft: 24, display: 'grid', gap: 10, fontSize: 17 }}>
        <li>{first.startsWith(share) ? <>{share} <span style={{ display: 'inline-block', verticalAlign: 'middle', color: 'var(--link)' }}><Icon name="share" size={24} /></span>{first.slice(share.length)}</> : first}</li>
        {rest.map((step) => <li key={step}>{step}</li>)}
        {last && <li>{last}</li>}
      </ol>
      {isIconApartHere() && <Message tone="warning"><strong>Don’t start here and then add the icon.</strong> What you do in this browser stays in it, so the icon would open empty.</Message>}
      {besideTheAppHere() === 'inside' && <Note>This page is open inside another app, where Google doesn’t let anyone sign in. To carry on without the icon, open it in your browser.</Note>}
    </>
  );
}

/** Before anything that signs in or brings data here, where the app isn't open from its own icon. */
export function IconFirst({ last, children, onStay }: { last: ReactNode; /** What to take along. */ children?: ReactNode; onStay(): void }) {
  const { config } = useCore();
  return (
    <>
      <Card>
        <h2 style={{ fontSize: 19 }}>First, give {config.appName} its own icon</h2>
        <p style={{ marginTop: 8, color: 'var(--muted)' }}>{installReasonHere().why} If you have the icon already, open the app from there.</p>
      </Card>
      {children}
      <IconSteps last={last} />
      {besideTheAppHere() !== 'inside' && <Button look="link" onClick={onStay}>Carry on in this browser</Button>}
    </>
  );
}
