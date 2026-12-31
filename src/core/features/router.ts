import { useSyncExternalStore } from 'react';

/** Screens live in the part of the address after `#`, so the phone's own back gesture works. It is never sent to a server. */
export interface Route {
  screen: string;
  id: string | null;
}

/** The main screen has no name. */
export const HOME: Route = { screen: '', id: null };

export function currentRoute(): Route {
  const [screen = '', id] = location.hash.replace(/^#\/?/, '').split('/').map(decode);
  return { screen, id: id || null };
}

/** An address typed by hand can hold anything. */
function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return '';
  }
}

const addressOf = (screen: string, id?: string) => `#/${screen}${id === undefined ? '' : `/${encodeURIComponent(id)}`}`;

/** What is on screen and would be lost by leaving it. */
interface Guard {
  isNeeded(): boolean;
  /** Asks the user, and calls `leave` if they are happy to go. */
  ask(leave: () => void): void;
  save(): Promise<boolean>;
}
let guard: Guard | null = null;

/** Gives back what ends it. */
export function guardLeaving(next: Guard): () => void {
  guard = next;
  return () => {
    if (guard === next) guard = null;
  };
}
/** False if there was nothing to save, or it couldn't be. */
export const saveUnsaved = async (): Promise<boolean> => (await guard?.save()) ?? false;

/** Safari leaves the user in a box when they tap a button, and the box would go on showing what they had typed. */
function leaveBox(): void {
  if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
}

/** Runs it now, or once the user has saved or discarded what they typed. */
export function whenFree(run: () => void): void {
  leaveBox();
  if (guard?.isNeeded()) guard.ask(run);
  else run();
}

export const go = (screen: string, id?: string): void => whenFree(() => {
  history.pushState({ steps: stepsBack() + 1 }, '', addressOf(screen, id));
  window.dispatchEvent(new HashChangeEvent('hashchange'));
});

/** Moves without adding a step to go back to. */
export const goInstead = (screen: string, id?: string): void => whenFree(() => {
  history.replaceState({ steps: stepsBack() }, '', addressOf(screen, id));
  window.dispatchEvent(new HashChangeEvent('hashchange'));
});

/** Only changes what the address says about the screen that is open, so nothing has to be asked. */
export const nameInstead = (screen: string, id?: string): void => history.replaceState({ steps: stepsBack() }, '', addressOf(screen, id));

/** How many of the app's own screens lie behind this one. */
function stepsBack(): number {
  return (history.state as { steps?: number } | null)?.steps ?? 0;
}

/** Every other screen has a button for this, because an app opened from the Home Screen has no Back button of its own. */
export const goBack = (): void => whenFree(() => {
  if (stepsBack() > 0) history.back();
  else goInstead('');
});

/**
 * The phone's own back gesture can't be stopped, only undone, so this puts the address back and then asks. It is set up
 * before any screen starts to listen, so none of them sees the address change.
 */
if (typeof window !== 'undefined') {
  let shown = location.hash;
  const moved = () => {
    if (location.hash !== shown && guard?.isNeeded()) {
      history.pushState({ steps: stepsBack() + 1 }, '', shown || '#/');
      whenFree(() => history.back());
    }
    shown = location.hash;
  };
  window.addEventListener('popstate', moved);
  window.addEventListener('hashchange', moved);
}

export function useRoute(): Route {
  const hash = useSyncExternalStore((listener) => {
    window.addEventListener('hashchange', listener);
    window.addEventListener('popstate', listener);
    return () => {
      window.removeEventListener('hashchange', listener);
      window.removeEventListener('popstate', listener);
    };
  }, () => location.hash);
  void hash;
  return currentRoute();
}
