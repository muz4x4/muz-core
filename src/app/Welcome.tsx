import { BareScreen, Choice, DriveProblem, go, goBack, HeldUpdate, LookSteps, NoLonger, OwnRiskLine, Page, ScreenHeader, SwapBar, useCore, useRoute, VersionButton } from '../core';

/** The first thing anyone sees. The line about risk shows only here and in Help. */
export function Welcome() {
  const { config, backups, drive, enterDemo, setSetup } = useCore();
  // In the address, so that Google sends the user back to it after signing in.
  const { screen } = useRoute();
  // There is no bar before setup. An update arrives by itself here too, and this says what it waits for.
  const version = <><span style={{ marginLeft: 'auto' }}><VersionButton /></span><HeldUpdate /></>;
  if (screen === 'look') {
    return <BareScreen><ScreenHeader title="Look at someone’s data" onBack={goBack}>{version}</ScreenHeader><Page><LookSteps /></Page></BareScreen>;
  }
  return (
    <main style={{ height: '100%', overflowY: 'auto', display: 'grid', alignItems: 'center', padding: 'env(safe-area-inset-top) 4px env(safe-area-inset-bottom)' }}>
      <div style={{ width: '100%', padding: '20px 0' }}>
        <Page>
          <div style={{ display: 'flex', alignItems: 'start' }}><img src={`${import.meta.env.BASE_URL}${config.logo}`} alt="" width={76} height={76} style={{ borderRadius: 18 }} />{version}</div>
          <h1 style={{ fontSize: 30 }}>Welcome to {config.appName}</h1>
          <p style={{ color: 'var(--muted)', fontSize: 16, lineHeight: 1.45 }}>A simple list that stays on your device, works offline and can back up by itself.</p>
          <TestNotice />
          {drive && <DriveProblem drive={drive} />}
          {drive?.looking && <><SwapBar drive={drive} looking={drive.looking} /><NoLonger looking={drive.looking} /></>}
          <h2 style={{ fontSize: 22 }}>What would you like to do?</h2>
          <Choice isMain title="Set up my own data" onClick={() => { setSetup('started'); go('setup'); }}>Start your own list, or get back the one you had. {backups.isEncrypted ? 'It asks a few short questions, so that your data is kept safe.' : 'It works on all your devices.'}</Choice>
          {drive?.looking && <Choice title="Look at someone’s data" onClick={() => go('look')}>Somebody invited you to see theirs. You can’t change it, and you need no setup of your own.</Choice>}
          <Choice title="Try the demo" onClick={enterDemo}>Look around with made-up data, to see if it suits you. You can set up later.</Choice>
          <p style={{ color: 'var(--muted)', fontSize: 14 }}><OwnRiskLine /></p>
        </Page>
      </div>
    </main>
  );
}

/** Stays for good, because every copy gets the test versions. */
export const TestNotice = () => <p style={{ color: 'var(--warn)', fontSize: 16, lineHeight: 1.4 }}>This is a test app. Don’t keep real data in it.</p>;
