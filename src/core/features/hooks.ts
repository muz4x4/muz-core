import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import type { Core, DataStore, Store, Workspace } from '../services';
import type { DataState, RollbackCopy } from '../storage';

export const CoreContext = createContext<Core | null>(null);

export function useCore(): Core {
  const core = useContext(CoreContext);
  if (!core) throw new Error('useCore must be used inside CoreContext');
  return core;
}

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get);
}

export const useWorkspace = (): Workspace => useStore(useCore().workspace);

/** What is on screen now: the user's own data, or the demo's. */
export function useData(): DataState & { store: DataStore } {
  const { data } = useWorkspace();
  return { ...useStore(data), store: data };
}

/** False while an app shows what can only be looked at. Its screens then leave out every way to change something. */
export const useMayEdit = (): boolean => !useWorkspace().data.isViewOnly;

/** The time now, updated every `gap` milliseconds. */
export function useNow(gap: number): number {
  const subscribe = useCallback((listener: () => void) => {
    const timer = setInterval(listener, gap);
    return () => clearInterval(timer);
  }, [gap]);
  return useSyncExternalStore(subscribe, () => Math.floor(Date.now() / gap) * gap);
}

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((listener: () => void) => {
    const media = window.matchMedia(query);
    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);
  }, [query]);
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}

/** The one on this device, from before its last change of format. */
export function useRollbackCopy(): RollbackCopy | null {
  const { rollbackCopy } = useCore();
  const [copy, setCopy] = useState<RollbackCopy | null>(null);
  useEffect(() => void rollbackCopy().then(setCopy, () => undefined), [rollbackCopy]);
  return copy;
}
