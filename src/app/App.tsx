import type { ReactNode } from 'react';
import { Frame, SaveProblem, SetupScreen, useCore, useRoute, useStore, useWorkspace } from '../core';
import { extras } from './extras';
import { HelpScreen } from './HelpScreen';
import { ItemsScreen } from './ItemsScreen';
import { SettingsScreen } from './SettingsScreen';
import type { ScreenName } from './unsavedScreens';
import { Welcome } from './Welcome';

const SCREENS: Partial<Record<ScreenName, () => ReactNode>> = { settings: SettingsScreen, help: HelpScreen, setup: SetupScreen };

export function App() {
  const { setup, damage, backups, real } = useCore();
  const { mode } = useWorkspace();
  const stage = useStore(setup);
  const hasPassphrase = useStore(backups.hasPassphrase);
  const hasChanged = useStore(real).backup.lastChangeAt !== null;
  const isDamaged = useStore(damage) !== null;
  const { screen, id } = useRoute();
  // Going back from the first questions of setup finds this one again, and not an empty list.
  const isNew = stage === 'new' || (stage === 'started' && screen === '' && !hasPassphrase && !hasChanged);
  if (isNew && mode === 'real' && !isDamaged) return <><Welcome /><SaveProblem /></>;

  const Screen = SCREENS[screen as ScreenName] ?? extras.find((extra) => extra.screen === screen)?.Screen;
  return (
    <Frame about="help" settings="settings" withoutData={extras.map((extra) => extra.screen)}>
      {Screen ? <Screen /> : <ItemsScreen openId={screen === 'item' || screen === 'add' ? id : null} isAdding={screen === 'add'} />}
    </Frame>
  );
}
