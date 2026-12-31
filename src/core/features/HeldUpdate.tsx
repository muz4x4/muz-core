import { useEffect, useRef, useState } from 'react';
import { QUIET_FOR } from '../services';
import { Button, Dialog } from '../ui';
import { useCore, useNow, useStore, useWorkspace } from './hooks';
import { saveUnsaved } from './router';
import { UpdateDialog } from './TopBar';

/** After Later, only the message under the bar stays for this long. */
const ASK_AGAIN_AFTER = 60 * 60_000;
const LOOK_EVERY = 1_000;
const TOUCHES = ['pointerdown', 'pointermove', 'touchmove', 'keydown', 'wheel'];

/** What the user can do about it. */
const ASKS = {
  undo: 'You can still undo your last change. Updating keeps the change, but you can’t undo it after that.',
  typing: 'Finish what you’re typing to update.',
  screen: 'Finish or leave this screen to update.',
  unsaved: 'Your last change couldn’t be saved.',
};

/** Whether a new version is ready, and what the user is doing that it waits for. */
export function useReadyUpdate() {
  const { updates, hold, kinds } = useCore();
  const update = useStore(updates.state);
  const draft = useStore(useWorkspace().draft);
  // What holds an update can change without anything telling this.
  useNow(LOOK_EVERY);
  if (update.stage !== 'ready') return null;
  const held = hold();
  /** Such as `item`. */
  const what = held === 'draft' && draft ? (kinds[draft.kind]?.one ?? 'Record').toLowerCase() : null;
  return {
    version: update.version,
    isOverdue: update.isOverdue,
    what,
    canSave: draft?.canSave === true,
    /** Null when there is nothing the user can do about it. */
    ask: held === null || held === 'moment' ? null : held !== 'draft' ? ASKS[held] : draft?.canSave ? `Save your ${what} to finish.` : `Finish or discard your ${what} to update.`,
  };
}

/**
 * Tells the user that they are what an update is waiting for. It comes only once they have paused, so never in the
 * middle of a word, and never over another question.
 */
export function HeldUpdate() {
  const ready = useReadyUpdate();
  const [step, setStep] = useState<'waiting' | 'asking' | 'saving' | 'updating'>('waiting');
  /** Kept as it was when the question came up, because the question itself takes the user out of the box. */
  const { draft } = useWorkspace();
  const [asked, setAsked] = useState(ready);
  const quietFrom = useRef(0);
  const laterUntil = useRef(0);

  useEffect(() => {
    const touched = () => { quietFrom.current = Date.now() + QUIET_FOR; };
    touched();
    TOUCHES.forEach((event) => window.addEventListener(event, touched, { passive: true }));
    return () => TOUCHES.forEach((event) => window.removeEventListener(event, touched));
  }, []);
  // Kept to one side, because it is new every second, and a timer that started again with it would never go off.
  const latest = useRef(ready);
  useEffect(() => { latest.current = ready; });
  useEffect(() => {
    if (step !== 'waiting') return;
    const timer = setInterval(() => {
      if (!latest.current?.ask || document.hidden || Date.now() < Math.max(quietFrom.current, laterUntil.current)) return;
      if (document.querySelector('[role="alertdialog"]')) return;
      setAsked(latest.current);
      setStep('asking');
    }, LOOK_EVERY);
    return () => clearInterval(timer);
  }, [step]);

  function later(): void {
    laterUntil.current = Date.now() + ASK_AGAIN_AFTER;
    setStep('waiting');
  }
  async function saveAndUpdate(): Promise<void> {
    setStep('saving');
    // If it can't be saved, the screen under this says why.
    if (await saveUnsaved()) setStep('updating');
    else later();
  }

  if (step === 'updating') return <UpdateDialog isStarted onClose={later} />;
  if (step === 'waiting' || !ready || !asked) return null;
  return (
    <Dialog label="Update ready" mayClose>
      {asked.what && asked.canSave && <><p>Save this {asked.what} to finish updating. It only takes a few seconds.</p><Button disabled={step === 'saving'} onClick={() => void saveAndUpdate()}>{step === 'saving' ? 'Saving…' : 'Save and update'}</Button></>}
      {asked.what && !asked.canSave && <><p>Finish or discard this {asked.what} to update.</p><Button onClick={later}>Go back to it</Button><Button look="warn" onClick={() => { draft.keep(null); setStep('updating'); }}>Discard and update</Button></>}
      {!asked.what && <><p>{asked.ask}</p><Button onClick={() => setStep('updating')}>Update now</Button></>}
      {(!asked.what || asked.canSave) && <Button look="link" onClick={later}>Later</Button>}
    </Dialog>
  );
}
