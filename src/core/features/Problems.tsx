import { Component, useEffect, useState, type ReactNode } from 'react';
import { shareOrDownload } from '../backup';
import { ConfigError, NewerVersionError, readableRecords, UnreadableDataError } from '../domain';
import type { Updates } from '../services';
import { Button, Dialog, Message, Note, Page, ScreenHeader, SectionTitle } from '../ui';
import { BareScreen } from './BareScreen';
import { useCore, useStore, useWorkspace } from './hooks';
import { PassphraseForm } from './PassphraseForm';
import { RestoreSteps } from './RestoreScreen';
import { KindList } from './ViewOnly';

/** A change that wasn't saved must never pass unnoticed, whichever screen made it. */
export function SaveProblem() {
  const { data } = useWorkspace();
  const problem = useStore(data.saveProblem);
  if (!problem) return null;
  return <Dialog label="That wasn’t saved"><p>{problem}</p><Button onClick={data.dismissSaveProblem}>OK</Button></Dialog>;
}

/** Shown instead of the app when the saved data is damaged. The damaged copy is kept, even after a good one takes its place. */
export function Recovery({ problem }: { problem: string }) {
  const { damagedDocument, endRecovery, kinds, updates, version } = useCore();
  const records = readableRecords(damagedDocument, kinds);
  return (
    <>
      <ScreenHeader title="Get your data back" />
      <Page>
        <Message tone="problem">{problem}</Message>
        <p>Nothing has been deleted. Bring back a good copy below, and the app keeps the damaged one on this device too. Please don’t clear your browser data.</p>
        <SectionTitle>From a copy</SectionTitle>
        <RestoreSteps onRestored={endRecovery} />
        <SectionTitle>What’s here now</SectionTitle>
        <Note>You can look at what can still be read. A file of all of it may open in a fixed version of the app.</Note>
        <DamagedFile />
        {Object.entries(kinds).filter(([, kind]) => !kind.isHidden).map(([name, kind]) => <KindList key={name} kind={kind} records={records[name] ?? {}} />)}
        <SectionTitle>A newer version may fix it</SectionTitle>
        <UpdateHelp version={version} updates={updates} />
      </Page>
    </>
  );
}

/** Made ahead of time, as an iPhone opens the share sheet only straight after a tap. */
function DamagedFile() {
  const { backups, damagedDocument } = useCore();
  const hasPassphrase = useStore(backups.hasPassphrase);
  const canPrepare = hasPassphrase || !backups.isEncrypted;
  const [isChoosing, setIsChoosing] = useState(false);
  const [file, setFile] = useState<{ fileName: string; text: string } | null>(null);
  const [step, setStep] = useState<'ready' | 'sharing' | 'shared' | 'failed'>('ready');
  useEffect(() => {
    if (canPrepare) backups.prepareDamaged(damagedDocument).then(setFile, () => setStep('failed'));
  }, [backups, damagedDocument, canPrepare]);

  if (!canPrepare) return isChoosing ? <PassphraseForm onDone={() => setIsChoosing(false)} /> : <Button look="raised" onClick={() => setIsChoosing(true)}>Choose a passphrase to save it to a file</Button>;
  async function share(): Promise<void> {
    if (!file) return;
    setStep('sharing');
    setStep((await shareOrDownload(file.fileName, [file.text])) === 'cancelled' ? 'ready' : 'shared');
  }
  return (
    <>
      <Button look="raised" disabled={!file || step === 'sharing'} onClick={() => void share()}>{step === 'sharing' ? 'Saving…' : 'Save it to a file'}</Button>
      {step === 'shared' && <Note>Check that {file?.fileName} is where you saved it. It isn’t a good backup, so keep your others.</Note>}
      {step === 'failed' && <Message tone="problem">The file couldn’t be made.</Message>}
    </>
  );
}

/** What the app says when opening its data has had no answer for a while. */
export class SlowStartError extends UnreadableDataError {
  override name = 'SlowStartError';
}

/** Shown instead of the app when it can't start. The data is left exactly as it is. */
export function StartProblem({ error, version, updates }: { error: unknown; version: string; updates: Updates }) {
  const isKnown = error instanceof UnreadableDataError || error instanceof ConfigError;
  const isFull = error instanceof Error && error.name === 'QuotaExceededError';
  return (
    <BareScreen>
      <ScreenHeader title={error instanceof NewerVersionError ? 'Update the app' : 'The app couldn’t start'} />
      <Page>
        <Message tone="problem">{isKnown ? error.message : isFull ? 'This device is full. Free up some space, then open the app again.' : 'The browser would not open this app’s storage.'}</Message>
        <p>Nothing has been deleted. Please don’t clear your browser data.</p>
        <p>Close the app fully and open it again while you’re online.</p>
        <UpdateHelp version={version} updates={updates} />
      </Page>
    </BareScreen>
  );
}

/** The version, and a way to a fixed one. It needs nothing but the updater, so it works when the data can't be opened. */
function UpdateHelp({ version, updates }: { version: string; updates: Updates }) {
  const update = useStore(updates.state);
  const [isBusy, setIsBusy] = useState(false);
  async function tryAgain(): Promise<void> {
    setIsBusy(true);
    if (update.stage === 'ready') return updates.switchNow();
    if (update.stage === 'downloading') return updates.reopen();
    // A new version that was found shows its own progress. With none, opening again is all there is to try.
    if ((await updates.check()) !== 'found') return location.reload();
    setIsBusy(false);
  }
  const isArriving = update.stage === 'downloading' && !update.isSlow;
  return (
    <>
      <p role="status">Version {version}. {update.stage === 'ready' ? 'A new version is ready.' : update.stage === 'downloading' ? 'Getting the new version…' : ''}</p>
      <Button disabled={isBusy || isArriving} onClick={() => void tryAgain()}>{update.stage === 'ready' ? (isBusy ? 'Updating…' : 'Update now') : isBusy ? 'Checking…' : 'Try again'}</Button>
    </>
  );
}

/** Shown while the format is changing, before the app itself can open. */
export function Changing() {
  return (
    <BareScreen>
      <ScreenHeader title="Updating your data" />
      <Page>
        <Message tone="plain">Saving a safety copy, then changing how your data is saved. This can take a while.</Message>
        <Note>Please don’t close the app. If it does close, your data goes back to how it was.</Note>
      </Page>
    </BareScreen>
  );
}

/** Shows a way out when a screen breaks, where React would otherwise leave the page blank. Saved data is never touched here. */
export class CrashScreen extends Component<{ children: ReactNode }, { error: unknown }> {
  override state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    // Anything can be thrown, even nothing.
    return { error: error ?? new Error('Unknown') };
  }

  private reopen(address: string): void {
    location.hash = address;
    location.reload();
  }

  override render() {
    const { error } = this.state;
    if (error === null) return this.props.children;
    return (
      <BareScreen>
        <ScreenHeader title="Something went wrong" />
        <Page>
          <Message tone="problem">This screen stopped working. Your saved data hasn’t been changed.</Message>
          <Button onClick={() => this.reopen(location.hash)}>Try again</Button>
          <Button look="raised" onClick={() => this.reopen('#/')}>Go to the main screen</Button>
          <p>If it keeps happening, please don’t clear your browser data. Pass on these details:</p>
          <Note>Version {__APP_VERSION__}: {error instanceof Error ? error.message : String(error)}</Note>
        </Page>
      </BareScreen>
    );
  }
}
