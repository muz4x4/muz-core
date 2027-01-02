import type { ReactNode } from 'react';
import { BareScreen, Frame, SaveProblem, useCore, useRoute, useStore, useWorkspace } from '../core';
import { extras } from './extras';
import { HelpScreen } from './HelpScreen';
import { ItemsScreen } from './ItemsScreen';
import { SettingsScreen } from './SettingsScreen';
import { SetupScreen } from './SetupScreen';
import type { ScreenName } from './unsavedScreens';
import { Welcome } from './Welcome';

const SCREENS: Partial<Record<ScreenName, () => ReactNode>> = { settings: SettingsScreen, help: HelpScreen, setup: SetupScreen };

export function App() {
  const { setup, damage } = useCore();
  const { mode } = useWorkspace();
  const isNew = useStore(setup) === 'new';
  const isDamaged = useStore(damage) !== null;
  const { screen, id } = useRoute();
  const extra = extras.find((one) => one.screen === screen);
  if (isNew && mode === 'real' && !isDamaged) return <>{extra?.worksWhenNew ? <BareScreen><extra.Screen /></BareScreen> : <Welcome />}<SaveProblem /></>;

  const Screen = SCREENS[screen as ScreenName] ?? extra?.Screen;
  return (
    <Frame about="help" settings="settings" withoutData={extras.map((one) => one.screen)}>
      {Screen ? <Screen /> : <ItemsScreen openId={screen === 'item' || screen === 'add' ? id : null} isAdding={screen === 'add'} />}
    </Frame>
  );
}
