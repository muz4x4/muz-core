import { App } from './app/App';
import { config } from './app/config';
import { demo } from './app/demo';
import { extras } from './app/extras';
import { records } from './app/records';
import { holdsWork } from './app/unsavedScreens';
import { currentRoute } from './core';
import { openApp } from './core/start';

void openApp({
  config,
  kinds: Object.assign({}, records, ...extras.map((extra) => extra.kinds)),
  version: __APP_VERSION__,
  demo,
  isUnsavedScreen: () => holdsWork(currentRoute().screen),
}, <App />);
