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

export function go(screen: string, id?: string): void {
  history.pushState({ steps: stepsBack() + 1 }, '', addressOf(screen, id));
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

/** Moves without adding a step to go back to. */
export function goInstead(screen: string, id?: string): void {
  history.replaceState({ steps: stepsBack() }, '', addressOf(screen, id));
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

/** How many of the app's own screens lie behind this one. */
function stepsBack(): number {
  return (history.state as { steps?: number } | null)?.steps ?? 0;
}

/** Every other screen has a button for this, because an app opened from the Home Screen has no Back button of its own. */
export function goBack(): void {
  if (stepsBack() > 0) history.back();
  else goInstead('');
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
