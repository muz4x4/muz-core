import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Changing, CoreContext, CrashScreen, StartProblem } from './features';
import { startCore, switchBeforeStart, type CoreParts } from './services';
import './ui/theme.css';

/** A quick start never flashes a message. */
const SHOW_AFTER = 250;

/** Opens the data, then shows the app. */
export async function openApp(parts: CoreParts, app: ReactNode): Promise<void> {
  const holder = document.getElementById('root');
  if (!holder) throw new Error('The page has no #root element');
  const root = createRoot(holder);
  let showing: ReturnType<typeof setTimeout> | undefined;
  if (await switchBeforeStart()) return;
  try {
    const onChanging = () => { showing = setTimeout(() => root.render(<Changing />), SHOW_AFTER); };
    const core = await startCore({ ...parts, onChanging });
    clearTimeout(showing);
    root.render(<StrictMode><CrashScreen><CoreContext value={core}>{app}</CoreContext></CrashScreen></StrictMode>);
  } catch (error) {
    clearTimeout(showing);
    root.render(<StartProblem error={error} />);
  }
}
