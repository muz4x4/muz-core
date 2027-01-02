import { useEffect, useRef, useState } from 'react';
import type { Drive, DriveLooking, LookedPerson } from '../services';
import { Button, Dialog, formatMoment } from '../ui';
import styles from './bar.module.css';
import { DriveSignIn } from './DrivePanel';
import { useCore, useStore, useWorkspace } from './hooks';
import { sayWhen } from './LookScreen';
import { go, whenFree } from './router';

/** With the address where two people have the same name. */
function nameOf(lists: readonly LookedPerson[], { id, owner, email }: LookedPerson): string {
  return email && email !== owner && lists.some((one) => one.id !== id && one.owner === owner) ? `${owner} (${email})` : owner;
}

/**
 * On every screen, for somebody who can look at other people's data. The name says whose is open, and opens the list to
 * choose from. What is on the device opens at once, and is then checked.
 */
export function SwapBar({ drive, looking }: { drive: Drive; looking: DriveLooking }) {
  const { enterLooking, leaveLooking, setup } = useCore();
  const isNew = useStore(setup) === 'new';
  const { mode, whose } = useWorkspace();
  const all = useStore(looking.lists);
  const { changedAt, checkedAt, isOffline, problem } = useStore(looking.state);
  const { needsUser } = useStore(drive.state);
  const [isOpen, setIsOpen] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const isLooking = mode === 'looking';
  useEffect(() => {
    if (!isOpen) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !bar.current?.contains(event.target as Node)) setIsOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [isOpen]);
  const person = isLooking ? all.find((one) => one.id === whose) : undefined;
  if (mode === 'demo' || (all.length === 0 && !isLooking)) return null;

  function choose(next: LookedPerson): void {
    setIsOpen(false);
    if (next === person) return;
    // There they can be let in again, or taken off the list.
    if (!next.isHere) return go('look', next.code);
    whenFree(() => void looking.choose(next.id).then((said) => {
      setRefusal(said);
      if (said !== null) return;
      enterLooking();
      go('');
    }));
  }
  function own(): void {
    setIsOpen(false);
    setRefusal(null);
    if (isLooking) whenFree(() => { leaveLooking(); go(''); });
  }
  const option = (key: string, title: string, detail: string, isThis: boolean, onClick: () => void) => (
    <button key={key} type="button" aria-current={isThis || undefined} onClick={onClick}>
      <span><strong>{title}</strong><span>{detail}</span></span>{isThis && <span aria-hidden="true">✓</span>}
    </button>
  );
  return (
    <div ref={bar} className={`${styles.strip} ${styles.swap}`} data-tone={isLooking ? 'demo' : 'plain'} role="region" aria-label="Whose data is open">
      <div>
        <button type="button" className={styles.name} aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}><span>{person ? nameOf(all, person) : 'My data'}</span><svg viewBox="0 0 12 8" width="12" height="8" aria-hidden="true"><path d="M1 1.5l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg></button>
        {isLooking && <div><b>View only.</b> {problem ?? `${isOffline || needsUser ? 'Not connected. ' : ''}${sayWhen(changedAt, checkedAt)}`}</div>}
        {refusal && <div role="alert">{refusal}</div>}
      </div>
      {isLooking && <div className={styles.buttons}>{needsUser && <DriveSignIn drive={drive} label="Reconnect" look="dark" saysWhy={false} />}<Button look="dark" onClick={own}>My data</Button></div>}
      {isOpen && (
        <div className={styles.choices} role="group" aria-label="Choose whose data to look at">
          {option('own', 'My data', isNew ? 'Not set up yet' : 'You can change it', !isLooking, own)}
          {all.map((one) => option(one.id, nameOf(all, one), one.isGone ? 'No longer shown to you. Let in again? Tap here' : !one.isHere ? 'Not on this device yet' : `View only${one.checkedAt === null ? '' : `, updated ${formatMoment(one.checkedAt)}`}`, one === person, () => choose(one)))}
          <button type="button" onClick={() => { setIsOpen(false); go('look'); }}><span>Add or remove someone’s</span></button>
        </div>
      )}
    </div>
  );
}

/** Stays until the user has read it, also if the app is closed meanwhile. The app can't tell why Google refuses. */
export function NoLonger({ looking }: { looking: DriveLooking }) {
  const ended = useStore(looking.lists).find((one) => one.isNews);
  if (!ended) return null;
  return (
    <Dialog key={ended.id} label={`You can no longer look at ${ended.owner}’s data`} mayClose>
      <p>It was taken off this device. Your own data isn’t touched. If they let you in again, tap the bar at the top that says whose data is open, then their name, and choose their file once more.</p>
      <Button onClick={() => void looking.dismiss(ended.id)}>OK</Button>
    </Dialog>
  );
}
