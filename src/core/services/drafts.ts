import type { Draft } from '../storage';
import { createStore, type Store } from './store';

/**
 * What the user has typed into a record and not saved. It isn't a change to their data, so it never counts for undo or
 * backup. It is kept on the device as it is typed, because an iPhone can close an app without warning.
 */
export interface DraftStore extends Store<Draft | null> {
  /** Null once it has been saved or discarded. */
  keep(draft: Draft | null): void;
  /** True while it is still as it was when the app opened. */
  isFromBefore(): boolean;
}

/** The boxes that the user typed in and that were saved with something else meanwhile, such as by a change on another device. */
export const changedMeanwhile = ({ values, from }: Draft, saved: Readonly<Record<string, string | boolean>>): string[] =>
  from ? Object.keys(values).filter((field) => saved[field] !== from[field] && saved[field] !== values[field]) : [];

export function createDrafts(found: Draft | null = null, write: (draft: Draft | null) => Promise<void> = async () => undefined): DraftStore {
  const store = createStore(found);
  return {
    get: store.get,
    subscribe: store.subscribe,
    keep(draft) {
      store.set(draft);
      // If it can't be kept it is still on screen, and Save says when the device won't take it.
      void write(draft).catch(() => undefined);
    },
    isFromBefore: () => found !== null && store.get() === found,
  };
}
