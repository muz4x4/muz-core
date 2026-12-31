import { Component, type ReactNode } from 'react';
import { ConfigError, NewerVersionError, UnreadableDataError } from '../domain';
import { Button, Dialog, Message, Note, Page, ScreenHeader, SectionTitle } from '../ui';
import { useCore, useStore, useWorkspace } from './hooks';
import { RestoreSteps } from './RestoreScreen';

/** A change that wasn't saved must never pass unnoticed, whichever screen made it. */
export function SaveProblem() {
  const { data } = useWorkspace();
  const problem = useStore(data.saveProblem);
  if (!problem) return null;
  return <Dialog label="That wasn’t saved"><p>{problem}</p><Button onClick={data.dismissSaveProblem}>OK</Button></Dialog>;
}

/** Shown instead of the app when the saved data is damaged. The damaged copy is kept, even after a good one takes its place. */
export function Recovery({ problem }: { problem: string }) {
  const { endRecovery } = useCore();
  return (
    <>
      <ScreenHeader title="Get your data back" />
      <Page>
        <Message tone="problem">{problem}</Message>
        <p>Nothing has been deleted. Bring back a good copy below, and the app keeps the damaged one on this device too. Please don’t clear your browser data.</p>
        <SectionTitle>From a copy</SectionTitle>
        <RestoreSteps onRestored={endRecovery} />
        <Button look="link" onClick={() => location.reload()}>Try opening it again</Button>
      </Page>
    </>
  );
}

/** Shown instead of the app when it can't start. The data is left exactly as it is. */
export function StartProblem({ error }: { error: unknown }) {
  const isKnown = error instanceof UnreadableDataError || error instanceof ConfigError;
  return (
    <>
      <ScreenHeader title={error instanceof NewerVersionError ? 'Update the app' : 'The app couldn’t start'} />
      <Page>
        <Message tone="problem">{isKnown ? error.message : 'The browser would not open this app’s storage.'}</Message>
        <p>Nothing has been changed or deleted. Please don’t clear your browser data.</p>
        <p>Close the app fully and open it again while you’re online.</p>
        <Button onClick={() => void navigator.serviceWorker?.getRegistration().then((found) => found?.update()).catch(() => undefined).finally(() => location.reload())}>Try again</Button>
      </Page>
    </>
  );
}

/** Shown while the format is changing, before the app itself can open. */
export function Changing() {
  return (
    <>
      <ScreenHeader title="Updating your data" />
      <Page>
        <Message tone="plain">Saving a safety copy, then changing how your data is saved. This can take a while.</Message>
        <Note>Please don’t close the app. If it does close, your data goes back to how it was.</Note>
      </Page>
    </>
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
      <>
        <ScreenHeader title="Something went wrong" />
        <Page>
          <Message tone="problem">This screen stopped working. Your saved data hasn’t been changed.</Message>
          <Button onClick={() => this.reopen(location.hash)}>Try again</Button>
          <Button look="raised" onClick={() => this.reopen('#/')}>Go to the main screen</Button>
          <p>If it keeps happening, please don’t clear your browser data. Pass on these details:</p>
          <Note>Version {__APP_VERSION__}: {error instanceof Error ? error.message : String(error)}</Note>
        </Page>
      </>
    );
  }
}
