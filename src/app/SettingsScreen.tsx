import { useState } from 'react';
import { go, goBack, Page, Row, Rows, ScreenHeader, UpdateDialog, useCore, useStore, useWorkspace } from '../core';
import { extras } from './extras';
import { TestNotice } from './Welcome';

export function SettingsScreen() {
  const { version, setup, backups, drive, failure, enterDemo, leaveDemo } = useCore();
  const { mode } = useWorkspace();
  const [isDemo, isReal] = [mode === 'demo', mode === 'real'];
  const isSetUp = useStore(setup) === 'done';
  const [isAskingUpdate, setIsAskingUpdate] = useState(false);
  return (
    <>
      <ScreenHeader title="Settings" onBack={goBack} />
      <Page>
        <TestNotice />
        <Rows>
          {isReal && <Row title="Backup and restore" detail={`To ${drive ? 'Google Drive or ' : ''}a file${backups.isEncrypted ? ', with a passphrase' : ''}`} onClick={() => go('backup')} />}
          {isReal && !failure && drive?.sync && <Row title="Syncing" detail="The same list on your other devices" onClick={() => go('sync')} />}
          {isReal && !failure && drive?.showing && <Row title="People who can look" detail="Show your list to others, view only" onClick={() => go('people')} />}
          {!isDemo && drive?.looking && <Row title="Look at someone’s data" detail="A list that somebody shows you" onClick={() => go('look')} />}
          {isReal && !failure && <Row title={isSetUp ? 'Setup' : 'Finish setup'} detail={['An icon', backups.isEncrypted && 'a passphrase', drive && 'Google Drive'].filter(Boolean).join(', ')} onClick={() => go('setup')} />}
          {!failure && (isDemo
            ? <Row title="Leave the demo" detail="Go back to what was open before" onClick={() => { leaveDemo(); go(''); }} />
            : <Row title="Try the demo" detail="Made-up data, kept apart from yours" onClick={() => { enterDemo(); go(''); }} />)}
          <Row title="Help" detail="How it works, and where your data is" onClick={() => go('help')} />
          <Row title={`Version ${version}`} detail="Check for a new version" onClick={() => setIsAskingUpdate(true)} />
          {extras.map(({ screen, title }) => <Row key={screen} title={title} detail="What this build should have done" onClick={() => go(screen)} />)}
        </Rows>
      </Page>
      {isAskingUpdate && <UpdateDialog onClose={() => setIsAskingUpdate(false)} />}
    </>
  );
}
