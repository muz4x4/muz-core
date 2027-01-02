import { BareScreen, DriveProblem, go, goBack, goInstead, HeldUpdate, IconFirst, LookSteps, nameInstead, NoLonger, OwnRiskLine, Page, RestoreSteps, Row, Rows, ScreenHeader, SwapBar, useCore, useIconFirst, useRoute, VersionButton } from '../core';

/** The first thing anyone sees. The line about risk shows only here and in Help. */
export function Welcome() {
  const { config, drive, enterDemo, setSetup } = useCore();
  // In the address, so that Google sends the user back to it after signing in.
  const { screen, id } = useRoute();
  const icon = useIconFirst();
  // There is no bar before setup. An update arrives by itself here too, and this says what it waits for.
  const version = <><span style={{ marginLeft: 'auto' }}><VersionButton /></span><HeldUpdate /></>;
  if (screen === 'look') {
    return <BareScreen><ScreenHeader title="Look at someone’s data" onBack={goBack}>{version}</ScreenHeader><Page><LookSteps /></Page></BareScreen>;
  }
  if (screen === 'restore' && icon.isNeeded) {
    return <BareScreen><ScreenHeader title="Restore" onBack={goBack}>{version}</ScreenHeader><Page><IconFirst onStay={icon.stay} last={<>Tap <strong>Restore</strong> there</>} /></Page></BareScreen>;
  }
  if (screen === 'restore') {
    return (
      <BareScreen>
        <div data-holds>
          <ScreenHeader title="Restore" onBack={goBack}>{version}</ScreenHeader>
          <Page><RestoreSteps wanted={id} onTapped={(next) => nameInstead('restore', next)} onRestored={() => { setSetup('started'); goInstead(''); }} /></Page>
        </div>
      </BareScreen>
    );
  }
  return (
    <main style={{ height: '100%', overflowY: 'auto', display: 'grid', alignItems: 'center', padding: 'env(safe-area-inset-top) 4px env(safe-area-inset-bottom)' }}>
      <div style={{ width: '100%', padding: '20px 0' }}>
        <Page>
          <div style={{ display: 'flex', alignItems: 'start' }}><img src={`${import.meta.env.BASE_URL}${config.logo}`} alt="" width={76} height={76} style={{ borderRadius: 18 }} />{version}</div>
          <h1 style={{ fontSize: 30 }}>Welcome to {config.appName}</h1>
          <p style={{ color: 'var(--muted)', fontSize: 16, lineHeight: 1.45 }}>A simple list that stays on your device, works offline and backs up when you say so.</p>
          <TestNotice />
          {drive && <DriveProblem drive={drive} />}
          {drive?.looking && <><SwapBar drive={drive} looking={drive.looking} /><NoLonger looking={drive.looking} /></>}
          <Rows><Row title="Try the demo" detail="Look around with made-up data" onClick={enterDemo} end={<span />} /></Rows>
          <div style={{ borderRadius: 20, overflow: 'hidden', background: 'var(--brand)' }}><Row title="Set up" detail={<span style={{ color: '#dfe3ff' }}>Start your own list</span>} onClick={() => { setSetup('started'); go('setup'); }} end={<span />} /></div>
          <Rows><Row title="Restore" detail={drive ? 'From Google Drive or a file' : 'From a backup'} onClick={() => go('restore')} end={<span />} /></Rows>
          {drive?.looking && <Rows><Row title="Look at someone’s data" detail="If somebody invited you to see theirs" onClick={() => go('look')} end={<span />} /></Rows>}
          <p style={{ color: 'var(--muted)', fontSize: 14 }}><OwnRiskLine /></p>
        </Page>
      </div>
    </main>
  );
}

/** Stays for good, because every copy gets the test versions. */
export const TestNotice = () => <p style={{ color: 'var(--warn)', fontSize: 16, lineHeight: 1.4 }}>This is a test app. Don’t keep real data in it.</p>;
