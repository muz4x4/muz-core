import { Message, Page, ScreenHeader } from '../ui';
import { useCore, useStore } from './hooks';
import { PassphraseForm } from './PassphraseForm';
import { goBack } from './router';

export function PassphraseScreen() {
  const { backups } = useCore();
  const isChanging = useStore(backups.hasPassphrase);
  return (
    <>
      <ScreenHeader title={isChanging ? 'Change the passphrase' : 'Choose a passphrase'} onBack={goBack} />
      <Page>
        {isChanging && <Message tone="plain">Backups you’ve already made still need the old passphrase, so keep it too.</Message>}
        <PassphraseForm onDone={goBack} />
      </Page>
    </>
  );
}
