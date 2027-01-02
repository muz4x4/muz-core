import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { isSamePassphrase, passphraseProblem } from '../backup';
import { Button, Card, Choice, Message, More, Note, TickBox } from '../ui';
import { useCore } from './hooks';
import { PassphraseField } from './PassphraseField';

/** So many letters at once were filled in by the device or pasted, and not typed. */
const AT_ONCE = 8;
type Way = 'words' | 'own';

/** Chooses the words that lock every backup made on this device: four new ones, or the user's own. */
export function PassphraseForm({ onDone }: { onDone(): void }) {
  const [way, setWay] = useState<Way | null>(null);
  if (way === null) return <><p>It locks your backups before they leave this device. Which would you like?</p><PassphraseChoice onChoose={setWay} /></>;
  return (
    <>
      {way === 'words' ? <NewWords onDone={onDone} /> : <OwnPassphrase onDone={onDone} />}
      <Button look="link" onClick={() => setWay(way === 'words' ? 'own' : 'words')}>{way === 'words' ? 'Use one I already have' : 'Make me a new one'}</Button>
    </>
  );
}

/** A question of its own, because a device that has one saved offers it in any password box, also where new words belong. */
export function PassphraseChoice({ onChoose }: { onChoose(way: Way): void }) {
  const { config } = useCore();
  return (
    <>
      <Choice title="Make me a new one" onClick={() => onChoose('words')}>Four random words. They’re hard to guess and easy to write down.</Choice>
      <Choice title="Use one I already have" onClick={() => onChoose('own')}>Choose this if your device has one saved for {config.appName}. It can fill it in for you.</Choice>
    </>
  );
}

/** `missing` is what still has to be done, and `show` takes the user there. */
function Form({ passphrase, missing, show, onDone, children }: { passphrase: string; missing: string | null; show(form: HTMLFormElement | null): void; onDone(): void; children: ReactNode }) {
  const { backups } = useCore();
  const [problem, setProblem] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (missing) return show(form.current);
    setIsSaving(true);
    try {
      await backups.setPassphrase(passphrase);
      onDone();
    } catch {
      // One that was only slow can still go in later, so neither passphrase is safe to forget yet.
      setProblem(`It could not be saved. Close the app fully and open it again, then set it once more.${backups.hasPassphrase.get() ? ' Until that works, keep the old passphrase as well as this one.' : ''}`);
      setIsSaving(false);
    }
  }
  return (
    <form ref={form} onSubmit={(event) => void save(event)} style={{ display: 'grid', gap: 14 }}>
      {children}
      {problem && <Message tone="problem">{problem}</Message>}
      {/* Not switched off while something is missing, so its words stay easy to read. */}
      <Button type="submit" look={missing ? 'raised' : 'primary'} disabled={isSaving}>{isSaving ? 'Setting it…' : (missing ?? 'Use this passphrase')}</Button>
    </form>
  );
}
const showTick = (form: HTMLFormElement | null) => form?.querySelector<HTMLInputElement>('[type=checkbox]')?.focus();

/**
 * Four new words, in plain view. There is no box to put them in again: pasting them proves nothing, and an iPad or iPhone
 * offers whatever it has saved for this address as soon as a password box is tapped, also if that is for another app.
 */
export function NewWords({ onDone }: { onDone(): void }) {
  const { backups, config } = useCore();
  const [words, setWords] = useState('');
  const [hasFailed, setHasFailed] = useState(false);
  const [isKept, setIsKept] = useState(false);
  const [copied, setCopied] = useState<'no' | 'yes' | 'refused'>('no');

  const suggest = useCallback(() => {
    backups.suggestPassphrase().then((next) => {
      setHasFailed(false);
      setWords(next);
      setIsKept(false);
      setCopied('no');
    }, () => setHasFailed(true));
  }, [backups]);
  useEffect(suggest, [suggest]);

  if (hasFailed) return <><Message tone="problem">The list of words couldn’t be loaded. Try again, or go back and use one of your own.</Message><Button onClick={suggest}>Try again</Button></>;
  return (
    <Form passphrase={words} missing={isKept && words !== '' ? null : 'Tick the box above to go on'} show={showTick} onDone={onDone}>
      <Card>
        <div style={{ color: 'var(--muted)' }}>Your new passphrase, made on this device</div>
        <p aria-live="polite" data-testid="words" style={{ font: '700 30px/1.25 var(--heading)', margin: '6px 0 14px', minHeight: 38, userSelect: 'text', WebkitUserSelect: 'text' }}>{words}</p>
        <div style={{ display: 'flex', gap: 8 }}>
          <Button look="raised" onClick={suggest}>Other words</Button>
          <Button look="raised" onClick={() => void navigator.clipboard.writeText(words).then(() => setCopied('yes'), () => setCopied('refused'))}>{copied === 'yes' ? 'Copied' : 'Copy'}</Button>
        </div>
        {copied === 'refused' && <Note>Copying was refused. Press and hold the words to select them.</Note>}
      </Card>
      {/* Only for the device's offer to save them, which comes as the form is sent. Nobody taps it, so nothing is offered here. Whether every device takes notice isn't known. */}
      <div className="off-screen" aria-hidden="true">
        <input type="text" name="username" autoComplete="username" value={config.appName} readOnly tabIndex={-1} />
        <input type="password" name="password" autoComplete="new-password" value={words} readOnly tabIndex={-1} />
      </div>
      <p>Write them down, or copy them into your passwords app. Do it now, before you go on. If your device then asks to save or update the password, say yes.</p>
      <More name="passwords" label="How to save them in a passwords app" openLabel="Hide how to save them">
        <ol style={{ margin: 0, paddingLeft: 24, display: 'grid', gap: 8 }}>
          <li>Tap Copy above, then open your passwords app, such as Passwords on an iPhone or iPad.</li>
          <li>Add a password. For the website type {location.hostname}, and for the user name {config.appName}. If there’s one for {config.appName} already, change its password.</li>
          <li>Paste the four words as the password, and save.</li>
        </ol>
        <Note>Your device can then fill it in, here and on your other devices.</Note>
      </More>
      <Message tone="warning"><strong>Nobody can recover it.</strong> Without these words, your backups can’t be opened.</Message>
      <TickBox isTicked={isKept} onChange={setIsKept}>I’ve saved these words somewhere safe</TickBox>
    </Form>
  );
}

/** One that the device filled in, or that was pasted, is a saved copy already. Only one typed by hand is asked for twice. */
export function OwnPassphrase({ onDone }: { onDone(): void }) {
  const { config } = useCore();
  const [typed, setTyped] = useState('');
  const [isFilled, setIsFilled] = useState(false);
  const [repeated, setRepeated] = useState('');
  const [isKept, setIsKept] = useState(false);

  const isByHand = typed !== '' && !isFilled;
  const isRepeated = isSamePassphrase(typed, repeated);
  const missing = passphraseProblem(typed) ?? (!isByHand ? null : !isRepeated ? 'Type it again in the box above' : isKept ? null : 'Tick the box above to go on');
  function type(next: string): void {
    setTyped(next);
    setIsFilled(next.length - typed.length >= AT_ONCE);
    setRepeated('');
    setIsKept(false);
  }
  return (
    <Form passphrase={typed} missing={missing} onDone={onDone} show={(form) => (passphraseProblem(typed) ? form?.querySelector<HTMLInputElement>('[name=password]') : isRepeated ? null : form?.querySelector<HTMLInputElement>('[data-repeat]'))?.focus() ?? showTick(form)}>
      <PassphraseField
        label="Your own passphrase" value={typed} onChange={(event) => type(event.target.value)}
        hint={`Tap the box. If your device has one saved, it offers to fill it in. Check that the offer says ${config.appName}, because Muz’s apps share one web address. Or type one of at least 12 letters.`}
      />
      {isFilled && passphraseProblem(typed) === null && <Message tone="good"><strong>It’s in.</strong> Tap Show to check it. If your device asks to save or update the password, say yes.</Message>}
      {isByHand && (
        <>
          <PassphraseField data-repeat label="Type it again" value={repeated} problem={repeated !== '' && !isRepeated && repeated.length >= typed.length ? 'That doesn’t match the one above.' : undefined} onChange={(event) => setRepeated(event.target.value)} />
          <Message tone="warning"><strong>Nobody can recover it.</strong> Without it, your backups can’t be opened.</Message>
          <TickBox isTicked={isKept} onChange={setIsKept}>I’ve saved this passphrase somewhere safe</TickBox>
        </>
      )}
    </Form>
  );
}
