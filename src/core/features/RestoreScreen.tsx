import { useEffect, useRef, useState, type FormEvent } from 'react';
import { countRecords, describeCounts, UnreadableDataError } from '../domain';
import type { OpenedBackup } from '../services';
import type { RollbackCopy } from '../storage';
import { Button, Card, capitalise, formatMoment, Message, Note, Page, Row, Rows, ScreenHeader, SectionTitle } from '../ui';
import { useCore, useStore, useWorkspace } from './hooks';
import { PassphraseField } from './PassphraseField';
import { go, goBack, goInstead } from './router';

export function RestoreScreen() {
  const { failure } = useCore();
  const isDemo = useWorkspace().mode === 'demo';
  return (
    <>
      <ScreenHeader title="Restore" onBack={goBack} />
      <Page>
        {isDemo ? <Note>Leave the demo before you restore, so your backup goes into your own data.</Note>
          : failure ? <Note>Your data can’t be replaced until a fixed version arrives.</Note>
            : <RestoreSteps onRestored={() => goInstead('')} />}
      </Page>
    </>
  );
}

type Chosen = { from: 'file'; opened: OpenedBackup } | { from: 'rollback'; copy: RollbackCopy };

/** Choose a copy, look at what is in it, and only then replace what is here. */
export function RestoreSteps({ onRestored }: { onRestored(): void }) {
  const { backups, rollbackCopy, kinds } = useCore();
  const [copy, setCopy] = useState<RollbackCopy | null>(null);
  const [locked, setLocked] = useState<{ name: string; text: string } | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [problem, setProblem] = useState<string>();
  const [isWorking, setIsWorking] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => void rollbackCopy().then(setCopy, () => undefined), [rollbackCopy]);

  async function look(name: string, text: string, typed?: string): Promise<void> {
    setProblem(undefined);
    setIsWorking(true);
    try {
      const opened = await backups.open(text, typed);
      if (opened) setChosen({ from: 'file', opened });
      else setLocked({ name, text });
    } catch (error) {
      setProblem(error instanceof UnreadableDataError || (error instanceof Error && error.name === 'FormatChangeError') ? `${error.message} Nothing was changed.` : 'That file could not be opened. Nothing was changed.');
    } finally {
      setIsWorking(false);
    }
  }

  async function pick(file: File | undefined): Promise<void> {
    if (!file) return;
    setLocked(null);
    setPassphrase('');
    await look(file.name, await file.text());
  }

  if (chosen) return <Confirm chosen={chosen} onCancel={() => setChosen(null)} onRestored={onRestored} />;
  return (
    <>
      <Button look="raised" disabled={isWorking} onClick={() => picker.current?.click()}>{isWorking && !locked ? 'Checking…' : 'Choose a backup file'}</Button>
      {/* No file types are listed, because an iPhone would then grey out backup files. */}
      <input ref={picker} type="file" hidden aria-label="Backup file" onChange={(event) => { void pick(event.target.files?.[0]); event.target.value = ''; }} />
      {locked && (
        <form onSubmit={(event: FormEvent) => { event.preventDefault(); void look(locked.name, locked.text, passphrase); }} style={{ display: 'grid', gap: 14 }}>
          <Message tone="plain">{locked.name}</Message>
          <PassphraseField label="Passphrase for this backup" value={passphrase} problem={problem} onChange={(event) => { setPassphrase(event.target.value); setProblem(undefined); }} />
          <Button type="submit" disabled={isWorking || passphrase === ''}>{isWorking ? 'Unlocking…' : 'Unlock and check'}</Button>
        </form>
      )}
      {problem && !locked && <Message tone="problem">{problem}</Message>}
      <Note>Nothing changes until you’ve seen what’s in the backup and said yes.</Note>
      {copy && (
        <>
          <SectionTitle>Rollback copy</SectionTitle>
          <Note>Made before an update changed how data is saved. Going back loses anything newer.</Note>
          <Rows><Row title="On this device" detail={`${capitalise(formatMoment(copy.madeAt))}, app ${copy.document.savedBy}, ${describeCounts(copy.document, kinds)}`} onClick={() => setChosen({ from: 'rollback', copy })} /></Rows>
        </>
      )}
    </>
  );
}

function Confirm({ chosen, onCancel, onRestored }: { chosen: Chosen; onCancel(): void; onRestored(): void }) {
  const { backups, real, kinds, restoreRollback } = useCore();
  const { data: current, backup } = useStore(real);
  const [isWorking, setIsWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const isRollback = chosen.from === 'rollback';
  const [data, madeAt, appVersion] = isRollback ? [chosen.copy.document, chosen.copy.madeAt, chosen.copy.document.savedBy] : [chosen.opened.data, chosen.opened.createdAt, chosen.opened.appVersion];
  const isEmpty = countRecords(current, kinds) === 0;
  const isNewerHere = backup.lastChangeAt !== null && backup.lastChangeAt > madeAt;
  const hasUnsaved = backup.firstUnsavedChangeAt !== null;

  async function replace(): Promise<void> {
    setIsWorking(true);
    const refusal = isRollback ? await restoreRollback(chosen.copy) : await backups.restore(real, chosen.opened);
    if (refusal === null) return onRestored();
    real.dismissSaveProblem();
    setProblem(refusal);
    setIsWorking(false);
  }

  return (
    <div data-holds aria-busy={isWorking} style={{ display: 'grid', gap: 14 }}>
      <Card>
        <h2 style={{ fontSize: 19 }}>{isRollback ? 'Rollback copy' : 'Backup'} from {formatMoment(madeAt)}</h2>
        <p style={{ marginTop: 6, color: 'var(--muted)' }}>{describeCounts(data, kinds)}, saved by app {appVersion}. Checked.</p>
      </Card>
      {!isEmpty && isNewerHere && <Message tone="problem"><strong>There are newer changes here.</strong> The last was {formatMoment(backup.lastChangeAt ?? 0)}. You’d lose everything since the copy was made.</Message>}
      {!isEmpty && <Message tone="warning"><strong>This replaces everything here now:</strong> {describeCounts(current, kinds)}. {hasUnsaved ? 'Some of it isn’t in any backup.' : 'What’s here is already backed up.'}</Message>}
      {problem && <Message tone="problem">{problem}</Message>}
      {!isEmpty && hasUnsaved && <Button onClick={() => go('backup')}>Back up what’s here first</Button>}
      <Button look={isEmpty ? 'primary' : 'danger'} disabled={isWorking} onClick={() => void replace()}>{isWorking ? 'Restoring…' : isEmpty ? 'Restore' : 'Replace everything'}</Button>
      <Button look="link" disabled={isWorking} onClick={onCancel}>Cancel</Button>
    </div>
  );
}
