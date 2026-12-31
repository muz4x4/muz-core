import { useState } from 'react';
import { BackupButton, Button, goBack, goInstead, installReasonHere, installStepsHere, isIsoDate, localDate, Message, Note, Page, PassphraseForm, ScreenHeader, useCore, useData, useStore, Field } from '../core';
import { addItem, changeItem, itemsIn } from './items';

const STEPS = [InstallStep, FirstItemStep, BackupStep];

/** One step a screen, and every step can be skipped. */
export function SetupScreen() {
  const { setSetup } = useCore();
  const [place, setPlace] = useState(0);
  const Step = STEPS[place] ?? BackupStep;
  const next = () => {
    if (place + 1 < STEPS.length) return setPlace(place + 1);
    setSetup('done');
    goInstead('');
  };
  return (
    <>
      <ScreenHeader title={`Setup, step ${place + 1} of ${STEPS.length}`} onBack={place === 0 ? goBack : () => setPlace(place - 1)} />
      <Page><Step key={place} onNext={next} /></Page>
    </>
  );
}

const Title = ({ children }: { children: string }) => <h2 style={{ fontSize: 22 }}>{children}</h2>;

function InstallStep({ onNext }: { onNext(): void }) {
  const steps = installStepsHere();
  const { why, intro } = installReasonHere();
  if (steps.length === 0) return <><Title>The app has its own icon</Title><Message tone="good">You opened it from its icon, so this step is done.</Message><Button onClick={onNext}>Next</Button></>;
  return (
    <>
      <Title>Give the app its own icon</Title>
      <p>{why} {intro}</p>
      <ol style={{ margin: 0, paddingLeft: 24, display: 'grid', gap: 10, fontSize: 17 }}>{steps.map((step) => <li key={step}>{step}</li>)}</ol>
      <Note>You still need backups. An icon doesn’t keep your data safe if you lose the device or remove the app.</Note>
      <Button look="raised" onClick={onNext}>Skip this and carry on here</Button>
    </>
  );
}

function FirstItemStep({ onNext }: { onNext(): void }) {
  const { data, store } = useData();
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(() => localDate(Date.now()));
  const [isSaving, setIsSaving] = useState(false);
  const hasItems = Object.keys(itemsIn(data.records)).length > 0;
  if (hasItems) return <><Title>Your list has started</Title><Message tone="good">You already have something in your list.</Message><Button onClick={onNext}>Next</Button></>;

  async function add(): Promise<void> {
    setIsSaving(true);
    const id = crypto.randomUUID();
    const now = Date.now();
    const problem = await store.edit((records) => changeItem(addItem(records, id, now), id, { title: title.trim(), date }, now));
    setIsSaving(false);
    if (problem === null) onNext();
  }
  return (
    <form onSubmit={(event) => { event.preventDefault(); if (title.trim() !== '' && isIsoDate(date)) void add(); }} style={{ display: 'grid', gap: 14 }}>
      <Title>Add your first item</Title>
      <Field label="Title" value={title} placeholder="Something made up" autoCorrect="on" spellCheck onChange={(event) => setTitle(event.target.value)} />
      <Field label="Date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
      <Button type="submit" disabled={isSaving || title.trim() === '' || !isIsoDate(date)}>{isSaving ? 'Adding…' : 'Add and go on'}</Button>
      <Button look="link" onClick={onNext}>Skip</Button>
    </form>
  );
}

function BackupStep({ onNext }: { onNext(): void }) {
  const { backups, real } = useCore();
  const hasPassphrase = useStore(backups.hasPassphrase);
  const { backup } = useStore(real);
  if (!hasPassphrase && backups.isEncrypted) {
    return <><Title>Choose a backup passphrase</Title><PassphraseForm onDone={() => undefined} /><Button look="link" onClick={onNext}>Skip</Button></>;
  }
  if (backup.lastBackupAt !== null) return <><Title>Your first backup is done</Title><Message tone="good">The light at the top turns yellow when there is something new to back up.</Message><Button onClick={onNext}>Finish</Button></>;
  return (
    <>
      <Title>Make your first backup</Title>
      <p>On an iPhone or iPad, tap Save to Files on the share sheet and choose iCloud Drive.</p>
      <BackupButton />
      <Button look="link" onClick={onNext}>Skip</Button>
    </>
  );
}
