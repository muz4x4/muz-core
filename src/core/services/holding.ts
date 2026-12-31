import type { DataStore } from './dataStore';

/** A question that wouldn't come back by itself, a running job, a choice being made, or a passphrase being typed. */
const HALF_DONE = '[role="alertdialog"]:not([data-may-close]), [aria-busy="true"], [data-holds], input[name="password"]';
const FOCUSED = 'input:not([type="checkbox"]):focus, textarea:focus';

/** What keeps the page from closing and reopening by itself. `moment` passes without the user doing anything about it. */
export type Hold = 'undo' | 'typing' | 'screen' | 'unsaved' | 'moment';

/** Null when the page could close and reopen by itself without the user losing anything, not even Undo. */
export function whatHolds(data: DataStore, isUnsavedScreen: boolean): Hold | null {
  const { past, undone } = data.steps.get();
  if (data.saveProblem.get() !== null) return 'unsaved';
  if (data.isSaving() || document.querySelector(HALF_DONE) !== null) return 'moment';
  if (document.querySelector(FOCUSED) !== null || isAnythingTyped()) return 'typing';
  if (isUnsavedScreen) return 'screen';
  return past.length + undone.length > 0 ? 'undo' : null;
}

type Box = HTMLInputElement | HTMLTextAreaElement;
/** What each box held before the user reached it, because many open with something in them already. */
const before = new WeakMap<Element, string>();

/** A box marked `data-saves` saves every change at once, so what it holds is never lost. */
const isBox = (target: EventTarget | null): target is Box =>
  (target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.type !== 'checkbox')) && target.dataset['saves'] === undefined;

/** Notes what boxes hold as the user reaches them. Call it once, before any screen shows. */
export function watchTyping(): void {
  document.addEventListener('focusin', ({ target }) => {
    if (isBox(target) && !before.has(target)) before.set(target, target.value);
  });
  // A password manager or a date picker can fill a box that was never reached.
  document.addEventListener('input', ({ target }) => {
    if (isBox(target) && !before.has(target)) before.set(target, '');
  }, { capture: true });
}

function isAnythingTyped(): boolean {
  return [...document.querySelectorAll<Box>('input:not([type="checkbox"]), textarea')].some((box) => isBox(box) && before.has(box) && box.value !== before.get(box));
}
