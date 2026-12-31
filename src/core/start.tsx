import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Changing, CoreContext, CrashScreen, SlowStartError, StartProblem } from './features';
import { drivePlugin } from './plugins';
import { createUpdates, startCore, switchBeforeStart, type Core, type CoreParts } from './services';
import './ui/theme.css';

/** A quick start never flashes a message. */
const SHOW_AFTER = 250;

/** Storage that hasn't answered by now may never. The app still opens if it does. */
const SLOW_AFTER = 10_000;

/** Opens the data, then shows the app. */
export async function openApp(parts: Omit<CoreParts, 'updates' | 'onChanging' | 'drivePlugin'>, app: ReactNode): Promise<void> {
  const holder = document.getElementById('root');
  if (!holder) throw new Error('The page has no #root element');
  const root = createRoot(holder);
  if (await switchBeforeStart()) return;

  let core: Core | null = null;
  /** Reopening while the data is being opened or changed could cut that off. Once opening it has failed, nothing can be lost. */
  let hasFailed = false;
  const updates = createUpdates(parts.config.repoName, parts.version, () => (core ? core.hold() === null : hasFailed));
  const fail = (error: unknown) => {
    hasFailed = true;
    root.render(<StartProblem error={error} version={parts.version} updates={updates} />);
    // A fixed version may be out already, and nothing else would look for it yet.
    void updates.check();
  };

  const slow = setTimeout(() => fail(new SlowStartError('Your data is taking a long time to open. If the app is open in another window, close that one.')), SLOW_AFTER);
  let showing: ReturnType<typeof setTimeout> | undefined;
  const onChanging = () => {
    clearTimeout(slow);
    hasFailed = false;
    showing = setTimeout(() => root.render(<Changing />), SHOW_AFTER);
  };
  try {
    core = await startCore({ ...parts, drivePlugin, updates, onChanging });
    root.render(<StrictMode><CrashScreen><CoreContext value={core}>{app}</CoreContext></CrashScreen></StrictMode>);
  } catch (error) {
    fail(error);
  } finally {
    clearTimeout(slow);
    clearTimeout(showing);
  }
}
