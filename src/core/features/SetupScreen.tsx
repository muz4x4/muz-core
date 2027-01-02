import { useEffect, useState, type ReactNode } from 'react';
import { countRecords, describeCounts, installReasonHere, installStepsHere, isIconApartHere } from '../domain';
import type { Drive, DriveShowing } from '../services';
import { Button, Card, Message, Note, Page, Row, Rows, ScreenHeader } from '../ui';
import { BackupButton } from './BackupScreen';
import { ClockWarning } from './ClockWarning';
import { useDriveList } from './DriveCopies';
import { DrivePassNeeded, DriveSignIn, useDrivePass } from './DrivePanel';
import { useCore, useStore } from './hooks';
import { IconSteps } from './IconFirst';
import { PassphraseForm } from './PassphraseForm';
import { RestoreSteps } from './RestoreScreen';
import { go, goBack, goInstead, useRoute } from './router';
import { useSyncing } from './SyncParts';
import { TurnOn } from './SyncScreen';

/**
 * The steps, as `setup/<step>`. They are in the address because signing in to Google opens the app afresh. Somebody new
 * goes from `start` to `passphrase` and `drive`, and somebody who has used the app before to `back` or `file` and `drive`.
 */
const STEPS = { icon: IconStep, start: StartStep, passphrase: PassphraseStep, back: BackStep, backups: BackupsStep, file: FileStep, drive: DriveStep };
type Step = keyof typeof STEPS;
const isStep = (name: string | null): name is Step => name !== null && Object.hasOwn(STEPS, name);
const next = (step: Step) => go('setup', step);

/** Asks only for what the app needs to keep the data safe. Every step can be skipped. */
export function SetupScreen() {
  const { id } = useRoute();
  const afterIcon = useFirstStep();
  const [first] = useState<Step>(() => (installStepsHere().length > 0 ? 'icon' : afterIcon));
  const step = isStep(id) ? id : first;
  const Shown = STEPS[step];
  return (
    <>
      <ScreenHeader title="Setup" onBack={goBack} />
      <Page><ClockWarning /><Shown key={step} /></Page>
    </>
  );
}

/** Nobody who has something here is asked whether they're new. */
function useFirstStep(): Step {
  const { backups, real, kinds } = useCore();
  const hasPassphrase = useStore(backups.hasPassphrase);
  const isEmpty = countRecords(useStore(real).data, kinds) === 0;
  return hasPassphrase ? 'drive' : isEmpty ? 'start' : 'passphrase';
}

function useFinish(): () => void {
  const { setSetup } = useCore();
  return () => {
    setSetup('done');
    goInstead('');
  };
}

const Title = ({ children }: { children: ReactNode }) => <h2 style={{ fontSize: 22 }}>{children}</h2>;

function IconStep() {
  const afterIcon = useFirstStep();
  const steps = installStepsHere();
  const { why, intro } = installReasonHere();
  if (steps.length === 0) return <><Title>The app has its own icon</Title><Message tone="good">You opened it from its icon, so this step is done.</Message><Button onClick={() => next(afterIcon)}>Next</Button></>;
  return (
    <>
      <Title>Give the app its own icon</Title>
      <p>{why} {intro}</p>
      <IconSteps />
      <Note>You still need backups. An icon doesn’t keep your data safe if you lose the device or remove the app.</Note>
      <Button look={isIconApartHere() ? 'link' : 'raised'} onClick={() => next(afterIcon)}>Skip this and carry on here</Button>
    </>
  );
}

/** Or somebody who adds the app again would choose a new passphrase and start with nothing, with their data still in Drive. */
function StartStep() {
  const { config, drive } = useCore();
  return (
    <>
      <Title>Have you used {config.appName} before?</Title>
      <Rows>
        <Row title="No, start new" detail="This is my first time" onClick={() => next('passphrase')} />
        {drive && <Row title="Yes, get my data" detail="It’s on another device, or I removed the app and added it again. From Google Drive" onClick={() => next('back')} />}
        <Row title="Yes, I saved a backup file" detail="Such as in iCloud Drive" onClick={() => next('file')} />
      </Rows>
    </>
  );
}

function PassphraseStep() {
  const { backups, drive } = useCore();
  const finish = useFinish();
  const [hadPassphrase] = useState(() => backups.hasPassphrase.get());
  if (hadPassphrase || !backups.isEncrypted) return <><Title>Your backups</Title><Message tone="good">{backups.isEncrypted ? 'You’ve already chosen a passphrase.' : 'They need no passphrase.'}</Message><Button onClick={() => next('drive')}>Next</Button></>;
  return (
    <>
      <Title>Choose a backup passphrase</Title>
      <PassphraseForm onDone={() => next('drive')} />
      <Button look="link" onClick={finish}>Skip</Button>
      <Note>Nothing is backed up{drive?.sync && ' or synced'} until you choose one. The light at the top reminds you.</Note>
    </>
  );
}

/** What the user's other devices share comes first, because it is the newest. Without any, they choose a backup. */
function BackStep() {
  const { drive } = useCore();
  return drive ? <FromDrive drive={drive} /> : <FileStep />;
}

function FromDrive({ drive }: { drive: Drive }) {
  const { config } = useCore();
  const { isOn } = useStore(drive.state);
  const pass = useDrivePass(drive, true);
  const syncing = useSyncing(drive);
  const mayJoin = syncing?.status.stage === 'ready';
  const isReady = isOn && pass === 'ready';
  useEffect(() => { if (isReady && !mayJoin) goInstead('setup', syncing?.isOn ? 'drive' : 'backups'); }, [isReady, mayJoin, syncing?.isOn]);
  if (!isOn) {
    return (
      <>
        <Title>Get your data from Google Drive</Title>
        <p>Sign in with the Google account that {config.appName} used before. You’ll need the passphrase you used then.</p>
        <DriveSignIn look="primary" drive={drive} label="Sign in to Google" />
      </>
    );
  }
  return (
    <>
      <Title>Your data in Google Drive</Title>
      <DrivePassNeeded drive={drive} pass={pass} why="Reconnect to get your data." />
      {isReady && mayJoin && <TurnOn syncing={syncing} setup={{ onDone: () => goInstead('setup', 'drive'), onNothing: () => goInstead('setup', 'backups'), skip: 'See the backups instead', onSkip: () => next('backups') }} />}
    </>
  );
}

function BackupsStep() {
  const { drive, config } = useCore();
  return drive ? <FromBackups drive={drive} /> : <p>{config.appName} doesn’t use Google Drive.</p>;
}

function FromBackups({ drive }: { drive: Drive }) {
  const { email } = useStore(drive.state);
  const { isOn } = useStore(drive.state);
  /** One is open, so the other ways on would be in the way. */
  const [isChosen, setIsChosen] = useState(false);
  return (
    <>
      <Title>Choose a backup</Title>
      <RestoreSteps part="all" onTapped={(id) => setIsChosen(id !== undefined)} onRestored={() => goInstead('setup', 'drive')} />
      {!isChosen && isOn && (
        <>
          <Title>Not there?</Title>
          <Rows>
            {drive.sync && <Row title="Look again" detail="If it’s on another device, first open the app there, and turn on Syncing in its Settings" onClick={() => goInstead('setup', 'back')} />}
            <Row title="Use another Google account" detail={email ? `You’re signed in as ${email}` : undefined} onClick={() => void drive.disconnect().then(() => goInstead('setup', 'back'))} />
            <Row title="I saved a backup file" onClick={() => next('file')} />
            <Row title="Start new instead" detail="What is in Google Drive stays there" onClick={() => next('passphrase')} />
          </Rows>
        </>
      )}
    </>
  );
}

function FileStep() {
  return <><Title>Open your backup file</Title><RestoreSteps part="file" onRestored={() => goInstead('setup', 'drive')} /></>;
}

/** The last one. It also turns syncing on, unless the user has ever said no to that here. */
function DriveStep() {
  const { backups, drive } = useCore();
  const canLock = useStore(backups.hasPassphrase) || !backups.isEncrypted;
  if (!canLock) return <><Title>A passphrase comes first</Title><p>It locks your backups before they leave this device.</p><Button onClick={() => next('passphrase')}>Choose a passphrase</Button></>;
  return drive ? <WithDrive drive={drive} /> : <AllSet><p>Tap the light at the top to back up to a file. It turns yellow when there is something new to back up.</p></AllSet>;
}

function WithDrive({ drive }: { drive: Drive }) {
  const { config, backups, real } = useCore();
  const { isOn } = useStore(drive.state);
  const hasUnsaved = useStore(real).backup.firstUnsavedChangeAt !== null;
  const pass = useDrivePass(drive, true);
  const syncing = useSyncing(drive);
  const finish = useFinish();
  const [isSkipped, setIsSkipped] = useState(false);
  if (!isOn) {
    return (
      <>
        <Title>Connect Google Drive</Title>
        <p>{config.appName} then backs up by itself{drive.sync && ', and keeps your other devices the same'}. {backups.isEncrypted && 'Everything is locked with your passphrase. '}It can see only the files that Muz’s apps made there.</p>
        <DriveSignIn look="primary" drive={drive} label="Connect Google Drive" />
        {hasUnsaved && <BackupButton look="raised" label="Back up to a file instead" />}
        <Button look="link" onClick={finish}>Not now</Button>
        <Note>You can do it later. Tap the light at the top.</Note>
      </>
    );
  }
  if (pass !== 'ready') return <><Title>Connect Google Drive</Title><DrivePassNeeded drive={drive} pass={pass} why="Reconnect to go on." /><Button look="link" onClick={finish}>Not now</Button></>;
  if (syncing?.status.isOffered && !isSkipped) return <><Title>Google Drive is connected</Title><TurnOn syncing={syncing} setup={{ onDone: () => undefined, onNothing: () => next('passphrase'), skip: 'Carry on without syncing', onSkip: () => setIsSkipped(true) }} /></>;
  return <Connected drive={drive} isSynced={syncing?.isOn ?? false} />;
}

function Connected({ drive, isSynced }: { drive: Drive; isSynced: boolean }) {
  const { real, kinds } = useCore();
  const { data } = useStore(real);
  const { email } = useStore(drive.state);
  const isEmpty = countRecords(data, kinds) === 0;
  return (
    <AllSet>
      <Card>
        <p style={{ overflowWrap: 'anywhere' }}>{!isEmpty && <><strong>{describeCounts(data, kinds)}</strong> on this device. </>}Each change goes to your Google Drive by itself{email && `. You’re signed in as ${email}`}.</p>
        {drive.sync && <p style={{ marginTop: 8, color: 'var(--muted)' }}>{isSynced ? 'Syncing is on. On your other devices, set the app up with the same Google account and passphrase.' : 'Syncing is off on this device. You can turn it on in Settings.'}</p>}
      </Card>
      {isEmpty && <OtherBackups drive={drive} />}
      {drive.showing && <StillLooking showing={drive.showing} />}
    </AllSet>
  );
}

/** For somebody who said that they're new, though their Drive says otherwise. */
function OtherBackups({ drive }: { drive: Drive }) {
  const { config } = useCore();
  const { found } = useDriveList(drive);
  const other = found?.backups.find(({ isFromHere, counts }) => !isFromHere && (counts === null || Object.values(counts).some((count) => count > 0)));
  return other && <><Message tone="warning"><strong>There are {config.appName} backups in this Google Drive already.</strong> The newest from another device{other.device && `, your ${other.device},`} or from before you added the app again can be restored here.</Message><Button look="raised" onClick={() => next('backups')}>See the backups</Button></>;
}

/** After the app is added again, people may go on looking at what the old copy of it sent last. */
function StillLooking({ showing }: { showing: DriveShowing }) {
  const [isStale, setIsStale] = useState(false);
  useEffect(() => {
    let isCurrent = true;
    void showing.shownTo().then(({ people, isFromHere }) => { if (isCurrent) setIsStale(!isFromHere && people.some(({ viewerId }) => viewerId !== null)); }, () => undefined);
    return () => { isCurrent = false; };
  }, [showing]);
  return isStale && <><Message tone="warning"><strong>People you let in don’t see changes from this device yet.</strong> They still see what another device, or the app before you added it again, showed them.</Message><Button look="raised" onClick={() => go('people')}>See who can look</Button></>;
}

function AllSet({ children }: { children: ReactNode }) {
  return <><Title>You’re all set</Title>{children}<Button onClick={useFinish()}>Finish</Button></>;
}
