import { useEffect, useRef, type ReactNode } from 'react';
import { BareScreen } from './BareScreen';
import { BackupDialogs } from './BackupDialogs';
import { BackupScreen } from './BackupScreen';
import styles from './frame.module.css';
import { useCore, useStore, useWorkspace } from './hooks';
import { LookScreen } from './LookScreen';
import { PassphraseScreen } from './PassphraseScreen';
import { PeopleScreen } from './PeopleScreen';
import { Recovery, SaveProblem } from './Problems';
import { RestoreScreen } from './RestoreScreen';
import { useRoute } from './router';
import { Strip } from './Strip';
import { SyncScreen } from './SyncScreen';
import { TopBar } from './TopBar';
import { ViewOnly } from './ViewOnly';

/** The core's own screens, by name. */
const CORE_SCREENS: Record<string, () => ReactNode> = { backup: BackupScreen, restore: RestoreScreen, passphrase: PassphraseScreen, sync: SyncScreen, people: PeopleScreen, look: LookScreen };

interface Props {
  /** The names of the app's Help and Settings screens. They stay open to use while the data is view-only. */
  about: string;
  settings: string;
  /** Screens of the app that don't show its data, so they still work while it is view-only. */
  withoutData: readonly string[];
  /** The app's own screens. */
  children: ReactNode;
}

/** Puts the bar, the messages and the core's screens around every screen of the app. */
export function Frame({ about, settings, withoutData, children }: Props) {
  const { damage, failure } = useCore();
  const problem = useStore(damage);
  const { mode, whose } = useWorkspace();
  const { screen, id } = useRoute();
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    // Some browsers give back a promise here, which an effect mustn't.
    void box.current?.scrollTo(0, 0);
  }, [screen, id]);

  const CoreScreen = Object.hasOwn(CORE_SCREENS, screen) ? CORE_SCREENS[screen] : undefined;
  if (problem !== null) return <><BareScreen><Recovery problem={problem} /></BareScreen><SaveProblem /></>;
  const isShowingOldData = failure !== null && mode === 'real' && !CoreScreen && ![about, settings, ...withoutData].includes(screen);
  return (
    <div className={styles.shell}>
      <TopBar about={about} settings={settings} />
      <Strip />
      {/* A new key means every screen starts afresh when switching to or from the demo, or another person's data. */}
      <main key={`${mode} ${whose ?? ''}`} ref={box} className={styles.screen}>{CoreScreen ? <CoreScreen /> : isShowingOldData ? <ViewOnly /> : children}</main>
      <BackupDialogs />
      <SaveProblem />
    </div>
  );
}
