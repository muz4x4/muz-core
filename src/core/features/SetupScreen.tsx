import { useEffect, useState, type ReactNode } from 'react';
import { besideTheAppHere, countRecords, describeCounts, installReasonHere, installStepsHere, isIconApartHere } from '../domain';
import type { Drive, DriveShowing } from '../services';
import { Button, Card, Choice, Message, More, Note, Page, Row, Rows, ScreenHeader, StepPictures } from '../ui';
import { BackupButton } from './BackupScreen';
import { ClockWarning } from './ClockWarning';
import { useDriveList } from './DriveCopies';
import { DrivePassNeeded, DriveSignIn, useDrivePass } from './DrivePanel';
import { useCore, useStore } from './hooks';
import { FromIcon, IconSteps, useIsIconOnly } from './IconFirst';
import { NewWords, OwnPassphrase, PassphraseChoice } from './PassphraseForm';
import { RestoreSteps } from './RestoreScreen';
import { go, goBack, goInstead, useRoute } from './router';
import { useSyncing } from './SyncParts';
import { TurnOn } from './SyncScreen';

/**
 * The steps, as `setup/<step>`. They are in the address because signing in to Google opens the app afresh. Somebody new
 * goes from `start` to `passphrase`, `words` or `own`, and `drive`. Somebody who has used the app before goes to `where`, `back`
 * or `file`, and `drive`. Each asks one thing.
 *
 * Without a passphrase, and with Google Drive, there is nothing to ask: `drive` signs in, and what is there says whether the user is new.
 */
const STEPS = { icon: IconStep, start: StartStep, where: WhereStep, passphrase: PassphraseStep, words: WordsStep, own: OwnStep, back: BackStep, backups: BackupsStep, file: FileStep, drive: DriveStep };
type Step = keyof typeof STEPS;
const isStep = (name: string | null): name is Step => name !== null && Object.hasOwn(STEPS, name);
const next = (step: Step) => go('setup', step);

/** Asks only for what the app needs to keep the data safe. Every step can be skipped. */
export function SetupScreen() {
  const { id } = useRoute();
  const afterIcon = useFirstStep();
  const [first] = useState<Step>(() => (besideTheAppHere() !== null || isIconApartHere() ? 'icon' : afterIcon));
  const isIconOnly = useIsIconOnly();
  const step = isIconOnly ? 'icon' : isStep(id) ? id : first;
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
  const isShort = useIsShort();
  return isShort || hasPassphrase ? 'drive' : isEmpty ? 'start' : 'passphrase';
}

function useFinish(): (screen?: string) => void {
  const { setSetup } = useCore();
  return (screen = '') => {
    setSetup('done');
    goInstead(screen);
  };
}

const useIsShort = (): boolean => {
  const { backups, drive } = useCore();
  return !backups.isEncrypted && drive !== null;
};
const PICTURES = [{ icon: 'add', name: 'Icon' }, { icon: 'user', name: 'Google' }, { icon: 'flag', name: 'Done' }] as const;
/** Where the user is in the short setup. The longer one has too many ways through it for a picture. */
function Progress({ now }: { now: (typeof PICTURES)[number]['name'] }) {
  return useIsShort() && <StepPictures steps={PICTURES} now={PICTURES.findIndex(({ name }) => name === now)} />;
}

const Title = ({ children }: { children: ReactNode }) => <h2 style={{ fontSize: 24 }}>{children}</h2>;
/** What only some want to know, so that each screen stays one short question. */
const Why = ({ children }: { children: ReactNode }) => <More name="why" label="Why?" openLabel="Hide why">{children}</More>;

function IconStep() {
  const { config } = useCore();
  const afterIcon = useFirstStep();
  const isIconOnly = useIsIconOnly();
  const steps = installStepsHere();
  const { why, intro } = installReasonHere();
  if (steps.length === 0) return <><Title>The app has its own icon</Title><Message tone="good">You opened it from its icon, so this step is done.</Message><Button onClick={() => next(afterIcon)}>Next</Button></>;
  return (
    <>
      <Progress now="Icon" />
      <Title>First, give the app its own icon</Title>
      {isIconOnly && <p>Add {config.appName} to your Home Screen, then open {config.appName} from the icon to set up. If you have the icon already, open the app from there.</p>}
      <IconSteps />
      {!isIconOnly && <Button look={isIconApartHere() ? 'link' : 'raised'} onClick={() => next(afterIcon)}>Skip this and carry on here</Button>}
      <Why>
        <p>{why} {intro}</p>
        <Note>You still need backups. An icon doesn’t keep your data safe if you lose the device or remove the app.</Note>
      </Why>
    </>
  );
}

/** Or somebody who adds the app again would choose a new passphrase and start with nothing, with their data still in Drive. */
function StartStep() {
  const { config, drive } = useCore();
  return (
    <>
      <FromIcon />
      <Title>Have you used {config.appName} before?</Title>
      <Choice title="No, start new" onClick={() => next('passphrase')}>This is your first time. You start with an empty app.</Choice>
      <Choice title="Yes, get my data back" onClick={() => next(drive ? 'where' : 'file')}>It’s on another device, or you removed the app and added it again. Nothing has to be typed in again.</Choice>
      <Why><p>If you have data already and start new, this device gets an empty copy with its own passphrase, and the two don’t match.</p></Why>
    </>
  );
}

function WhereStep() {
  const { config } = useCore();
  return (
    <>
      <Title>Where is your data?</Title>
      <Choice title="In Google Drive" onClick={() => next('back')}>You connected {config.appName} to Google Drive before. Choose this if you aren’t sure, because it looks there and changes nothing.</Choice>
      <Choice title="In a backup file" onClick={() => next('file')}>You saved a file yourself, such as in iCloud Drive or on a computer.</Choice>
      <Why><p>Google Drive usually has the newest, because the app sends each change there by itself. A file has only what was there on the day you saved it.</p></Why>
    </>
  );
}

function PassphraseStep() {
  const { backups, drive, config } = useCore();
  const finish = useFinish();
  const [hadPassphrase] = useState(() => backups.hasPassphrase.get());
  if (hadPassphrase || !backups.isEncrypted) return <><Title>Your backups</Title><Message tone="good">{backups.isEncrypted ? 'You’ve already chosen a passphrase.' : 'They need no passphrase.'}</Message><Button onClick={() => next('drive')}>Next</Button></>;
  return (
    <>
      <Title>Which passphrase would you like?</Title>
      <p>It locks your backups, so only you can open them.</p>
      <PassphraseChoice onChoose={next} />
      <Button look="link" onClick={() => finish()}>Not now</Button>
      <Note>Nothing is backed up{drive?.sync && ' or synced'} until you choose one.</Note>
      <Why>
        <p>Your backups leave this device. The passphrase locks them first, so nobody else can read them{drive && ', not even Google'}. {config.appName} doesn’t ask for it every day, only on another device or when you bring data back.</p>
        <p>Nobody can look it up or reset it for you, so it has to be saved somewhere.</p>
      </Why>
    </>
  );
}
function WordsStep() {
  return <><Title>Save these four words</Title><NewWords onDone={() => next('drive')} /></>;
}
function OwnStep() {
  return <><Title>Put in your passphrase</Title><OwnPassphrase onDone={() => next('drive')} /></>;
}

/** What the user's other devices share comes first, because it is the newest. Without any, they choose a backup. */
function BackStep() {
  const { drive } = useCore();
  return drive ? <FromDrive drive={drive} /> : <FileStep />;
}

function FromDrive({ drive }: { drive: Drive }) {
  const { config, backups } = useCore();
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
        <p>Sign in with the Google account that {config.appName} used before.{backups.isEncrypted && ' Next it asks for the passphrase you used then.'}</p>
        <DriveSignIn look="primary" drive={drive} label="Sign in to Google" />
        <Why><p>Your data is in your own Google Drive, so only you can let the app in. It can see only the files that Muz’s apps made there. With a different Google account, it finds nothing.</p></Why>
      </>
    );
  }
  return (
    <>
      {!(isReady && mayJoin) && <Title>Your data in Google Drive</Title>}
      <DrivePassNeeded drive={drive} pass={pass} why="Reconnect to get your data." />
      {isReady && mayJoin && <TurnOn syncing={syncing} setup={{ title: 'Your data in Google Drive', onDone: () => goInstead('setup', 'drive'), onNothing: () => goInstead('setup', 'backups'), skip: 'See the backups instead', onSkip: () => next('backups') }} />}
    </>
  );
}

function BackupsStep() {
  const { drive, config } = useCore();
  return drive ? <FromBackups drive={drive} /> : <p>{config.appName} doesn’t use Google Drive.</p>;
}

function FromBackups({ drive }: { drive: Drive }) {
  const { email, isOn } = useStore(drive.state);
  const isShort = useIsShort();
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
            <Row title="Start new instead" detail="What is in Google Drive stays there" onClick={() => next(isShort ? 'drive' : 'passphrase')} />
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
  if (!isOn && !backups.isEncrypted) return <ShortIntro drive={drive} hasUnsaved={hasUnsaved} />;
  if (!isOn) {
    return (
      <>
        <Title>Keep a copy in your Google Drive?</Title>
        <p>{config.appName} then backs up by itself{drive.sync && ', and keeps your other devices the same'}. If you lose this device, you can get everything back.</p>
        <DriveSignIn look="primary" drive={drive} label="Connect Google Drive" />
        {hasUnsaved && <BackupButton look="raised" label="Back up to a file instead" />}
        <Button look="raised" onClick={() => finish()}>Not now</Button>
        <Note>Your data then stays only on this device. To connect later, tap the light at the top.</Note>
        <Why><p>It costs nothing, and uses a little of the space in your own Google Drive. Everything is locked with your passphrase before it goes. The app can see only the files that Muz’s apps made there.</p></Why>
      </>
    );
  }
  if (pass !== 'ready') return <><Progress now="Google" /><Title>Connect Google Drive</Title><DrivePassNeeded drive={drive} pass={pass} why="Reconnect to go on." /><Button look="link" onClick={() => finish()}>Not now</Button></>;
  if (syncing?.status.isOffered && !isSkipped) return <><Progress now="Google" /><TurnOn syncing={syncing} setup={{ title: 'Google Drive is connected', onDone: () => undefined, onNothing: () => next('passphrase'), skip: 'Carry on without syncing', onSkip: () => setIsSkipped(true) }} /></>;
  return <Connected drive={drive} isSynced={syncing?.isOn ?? false} />;
}

/** All there is to read before the one thing to do. */
function ShortIntro({ drive, hasUnsaved }: { drive: Drive; hasUnsaved: boolean }) {
  const { config } = useCore();
  const finish = useFinish();
  const part = (title: string, text: string) => <div><h3 style={{ marginBottom: 3, fontSize: 15, color: 'var(--accent)' }}>{title}</h3><p>{text}</p></div>;
  return (
    <>
      <Progress now="Google" />
      <FromIcon />
      <Title>Set up your own data</Title>
      {part('What you’ll do', 'Choose your Google account. If Google asks, tap Approve, Allow or Continue.')}
      {part('After this', `Your data backs up by itself to your own Google Drive${drive.sync ? ', and stays the same on all your devices. If you’ve used the app before, your data comes back' : ''}.`)}
      {part('Good to know', `There’s no passphrase, so Google could read what you keep in ${config.appName}. Keep only things here that aren’t private.`)}
      <DriveSignIn look="primary" drive={drive} label="Continue with Google" />
      {hasUnsaved && <BackupButton look="raised" label="Back up to a file instead" />}
      <Button look="raised" onClick={() => finish()}>Keep data on this device only</Button>
      <Button look="link" onClick={() => next('file')}>Open a backup file instead</Button>
    </>
  );
}

function Connected({ drive, isSynced }: { drive: Drive; isSynced: boolean }) {
  const { real, kinds } = useCore();
  const { data } = useStore(real);
  const { email } = useStore(drive.state);
  const isEmpty = countRecords(data, kinds) === 0;
  const isShort = useIsShort();
  const finish = useFinish();
  const onOthers = isShort ? 'On your other devices, tap Set up my own data and choose the same Google account. Your data comes by itself.' : 'On your other devices, set the app up with the same Google account and passphrase.';
  return (
    <AllSet next={isShort && drive.showing && <Button look="raised" onClick={() => finish('people')}>Invite someone to look</Button>}>
      <Card>
        <p style={{ overflowWrap: 'anywhere' }}>{!isEmpty && <><strong>{describeCounts(data, kinds)}</strong> on this device. </>}Each change goes to your Google Drive by itself{email && `. You’re signed in as ${email}`}.</p>
        {drive.sync && <p style={{ marginTop: 8, color: 'var(--muted)' }}>{isSynced ? `Syncing is on. ${onOthers}` : 'Syncing is off on this device. You can turn it on in Settings.'}</p>}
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

function AllSet({ children, next: after }: { children: ReactNode; /** What else the user may want now. */ next?: ReactNode }) {
  const finish = useFinish();
  return <><Progress now="Done" /><Title>You’re all set</Title>{children}<Button onClick={() => finish()}>{after ? 'Go to my data' : 'Finish'}</Button>{after}<HandyHere /></>;
}

/** On a computer setup goes on in the browser, so an icon is only for finding the app again. A Mac's Dock was offered first. */
function HandyHere() {
  const { config } = useCore();
  const [step] = installStepsHere();
  if (!step || besideTheAppHere() !== null || isIconApartHere()) return null;
  return <Note><strong>To find {config.appName} again,</strong> come back in this same browser, where your data is. {step}. Chrome and Edge may also offer to install {config.appName}, at the end of the address bar.</Note>;
}
