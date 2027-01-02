import { useState, type ReactNode } from 'react';
import { besideTheAppHere, countRecords, installReasonHere, installStepsHere, isIconApartHere } from '../domain';
import { Button, Card, Icon, Message, Note } from '../ui';
import { useCore, useStore } from './hooks';

/**
 * Whether to show `IconFirst`. What the user chose is noted for this window, because going to Google and back opens the
 * app afresh.
 */
export function useIconFirst(): { isNeeded: boolean; stay(): void } {
  const note = `${useCore().config.repoName}:in-browser`;
  const [isNeeded, setIsNeeded] = useState(() => sessionStorage.getItem(note) === null && besideTheAppHere() !== null);
  return { isNeeded, stay: () => { sessionStorage.setItem(note, 'yes'); setIsNeeded(false); } };
}

/**
 * On an iPhone or iPad a new user sets up from the icon and nowhere else (Muz, 2 January 2027), because the browser shares
 * nothing with it and can clear what it keeps. Somebody who has data in the browser already can go on there.
 */
export function useIsIconOnly(): boolean {
  const { setup, real, kinds } = useCore();
  const isNew = useStore(setup) !== 'done';
  const isEmpty = countRecords(useStore(real).data, kinds) === 0;
  return isNew && isEmpty && besideTheAppHere() !== null && isIconApartHere();
}
/** Says that the step before was done, where the device can tell. */
export const FromIcon = () => installStepsHere().length === 0 && <p style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--up)', fontSize: 15 }}><Icon name="tick" size={18} /> Opened from your icon</p>;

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
      {isIconApartHere() && <Message tone="warning"><strong>Start from the new icon.</strong> Add the icon, then open the app from the icon, and your data stays with the icon. Anything you start here stays in this browser, which can clear it after a week without a visit.</Message>}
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
