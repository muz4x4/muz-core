import { TOUCHES } from './quietMoment';
import type { Workspace } from './startCore';

/** A question that wouldn't come back by itself, a running job, a choice being made, or a passphrase being chosen. `data-may-go` marks a box that can be filled in just as well later. */
const HALF_DONE = '[role="alertdialog"]:not([data-may-close]), [aria-busy="true"], [data-holds], input[name="password"]:not([data-may-go])';
const FOCUSED = 'input:not([type="checkbox"]):focus, textarea:focus';

/** What keeps the page from closing and reopening by itself. `moment` passes without the user doing anything about it. */
export type Hold = 'undo' | 'draft' | 'typing' | 'screen' | 'unsaved' | 'moment';

/** Undo lasts until the app closes, so without an end to this nearly every edit would leave the update waiting for a tap. */
export const UNDO_HOLDS_FOR = 5 * 60_000;
let touchedAt = 0;
export const lastTouch = (): number => touchedAt;

/** Null when the page could close and reopen by itself without the user losing anything but a change they left long ago to undo. */
export function whatHolds({ data, draft }: Pick<Workspace, 'data' | 'draft'>, isUnsavedScreen: boolean): Hold | null {
  const { past, undone } = data.steps.get();
  if (data.saveProblem.get() !== null) return 'unsaved';
  if (data.isSaving() || document.querySelector(HALF_DONE) !== null) return 'moment';
  if (draft.get() !== null) return 'draft';
  if (document.querySelector(FOCUSED) !== null || isAnythingTyped()) return 'typing';
  if (isUnsavedScreen) return 'screen';
  return past.length + undone.length > 0 && Date.now() < touchedAt + UNDO_HOLDS_FOR ? 'undo' : null;
}

type Box = HTMLInputElement | HTMLTextAreaElement;
/** What each box held before the user reached it, because many open with something in them already. */
const before = new WeakMap<Element, string>();

/** What is typed in a box marked `data-saves` is kept as it is typed, in a draft or as a change, so it is never lost. */
const isBox = (target: EventTarget | null): target is Box =>
  (target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.type !== 'checkbox')) && target.dataset['saves'] === undefined;

/** Notes when the user last touched the app, and what boxes hold as they are reached. Call it once, before any screen shows. */
export function watchUser(): void {
  const touched = () => { touchedAt = Date.now(); };
  touched();
  for (const event of TOUCHES) window.addEventListener(event, touched, { capture: true, passive: true });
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
