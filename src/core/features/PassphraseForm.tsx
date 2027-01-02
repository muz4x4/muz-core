import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { isSamePassphrase, passphraseProblem } from '../backup';
import { Button, Card, Message, Note, TickBox } from '../ui';
import { useCore } from './hooks';
import { PassphraseField } from './PassphraseField';

/** So many letters at once were filled in by the device or pasted, and not typed. */
const AT_ONCE = 8;

/**
 * Chooses the words that lock every backup made on this device: four suggested ones, or the user's own.
 * The suggested ones are in plain view, so they can be checked and saved. Typing them once more proves the user's own
 * copy is right, and gives the device a password box to save them from. Some ignore a box that only the page filled in.
 * The user's own, filled in by the device or pasted, is a saved copy already, so it isn't asked for twice.
 */
export function PassphraseForm({ onDone }: { onDone(): void }) {
  const { backups, config } = useCore();
  const [suggested, setSuggested] = useState('');
  const [typed, setTyped] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [repeated, setRepeated] = useState('');
  const [isKept, setIsKept] = useState(false);
  const [copied, setCopied] = useState<'no' | 'yes' | 'refused'>('no');
  const [problem, setProblem] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const tickBox = useRef<HTMLInputElement>(null);
  /** The same as `isTyping`, for words that arrive after the user has switched. */
  const isOwn = useRef(false);

  const chosen = isTyping ? typed : suggested;
  const tooShort = passphraseProblem(chosen);
  const isRepeated = isSamePassphrase(chosen, repeated);
  const missing = tooShort ?? (!isRepeated ? 'Type or paste it in the box above' : isKept ? null : 'Tick the box above to go on');

  const startAgain = useCallback(() => {
    setRepeated('');
    setIsKept(false);
    setCopied('no');
  }, []);

  const suggest = useCallback(() => {
    // Typing their own still works if the word list can't be loaded.
    backups.suggestPassphrase().then((words) => {
      setSuggested(words);
      // Loading the word list can take a while, and what is typed below may now be about the user's own.
      if (!isOwn.current) startAgain();
    }, () => {
      isOwn.current = true;
      setIsTyping(true);
    });
  }, [backups, startAgain]);
  useEffect(suggest, [suggest]);

  function switchWay(): void {
    isOwn.current = !isTyping;
    setIsTyping(!isTyping);
    startAgain();
  }

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (tooShort) return;
    if (!isRepeated) return form.current?.querySelector<HTMLInputElement>('[data-repeat]')?.focus();
    if (!isKept) return tickBox.current?.focus();
    setIsSaving(true);
    try {
      await backups.setPassphrase(chosen);
      onDone();
    } catch {
      // One that was only slow can still go in later, so neither passphrase is safe to forget yet.
      setProblem(`It could not be saved. Close the app fully and open it again, then set it once more.${backups.hasPassphrase.get() ? ' Until that works, keep the old passphrase as well as this one.' : ''}`);
      setIsSaving(false);
    }
  }

  function typeOwn(next: string): void {
    setTyped(next);
    setIsKept(false);
    setRepeated(next.length - typed.length >= AT_ONCE ? next : '');
  }

  return (
    <form ref={form} onSubmit={(event) => void save(event)} style={{ display: 'grid', gap: 14 }}>
      <Note>It locks your backups before they leave this device.</Note>
      <Button look="link" onClick={switchWay}>{isTyping ? 'Suggest four words instead' : 'Use my own instead'}</Button>
      {isTyping ? (
        <PassphraseField
          label="Your own passphrase" value={typed} hint="At least 12 letters. Four or more random words work well. Your device can fill in a saved one here."
          onChange={(event) => typeOwn(event.target.value)}
        />
      ) : (
        <Card>
          <div style={{ color: 'var(--muted)' }}>Four random words, made on this device</div>
          <p aria-live="polite" data-testid="words" style={{ font: '700 30px/1.25 var(--heading)', margin: '6px 0 14px', minHeight: 75, userSelect: 'text', WebkitUserSelect: 'text' }}>{suggested}</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button look="raised" onClick={suggest}>Different words</Button>
            <Button look="raised" onClick={() => void navigator.clipboard.writeText(suggested).then(() => setCopied('yes'), () => setCopied('refused'))}>{copied === 'yes' ? 'Copied' : 'Copy'}</Button>
          </div>
          {copied === 'refused' && <Note>Copying was refused. Press and hold the words to select them.</Note>}
        </Card>
      )}
      <PassphraseField
        data-repeat label={isTyping ? 'Type it again' : 'Now type or paste the four words here'} value={repeated}
        problem={repeated !== '' && !isRepeated && repeated.length >= chosen.length ? 'That doesn’t match. Check it against the words above.' : undefined}
        hint={`Your device may then offer to save it as “${config.appName}”. Say yes, and Face ID can fill it in next time. If it doesn’t offer, add it to your passwords yourself: website ${location.hostname}, user name ${config.appName}.`}
        onChange={(event) => setRepeated(event.target.value)}
      />
      <Message tone="warning"><strong>Nobody can recover it.</strong> Without it, your backups can’t be opened. Save it in a password manager, or write it down.</Message>
      <TickBox ref={tickBox} isTicked={isKept} onChange={setIsKept}>I’ve saved this passphrase in my password manager, or written it down</TickBox>
      {problem && <Message tone="problem">{problem}</Message>}
      {/* Not switched off while something is missing, so its words stay easy to read. */}
      <Button type="submit" look={missing ? 'raised' : 'primary'} disabled={isSaving}>{isSaving ? 'Setting it…' : (missing ?? 'Use this passphrase')}</Button>
    </form>
  );
}
