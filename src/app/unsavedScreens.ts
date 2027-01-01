/**
 * Every screen, and whether an update has to wait while it is open. `holds` is for work a reload would lose that no box
 * shows, such as a choice, a file or a step reached. Boxes being typed in are watched on every screen. A new screen
 * can't be opened until it is listed here.
 */
export const SCREENS = {
  '': 'safe',
  // What is typed here is kept as a draft, which holds an update by itself.
  item: 'safe',
  add: 'safe',
  settings: 'safe',
  help: 'safe',
  setup: 'holds',
  // The core's own.
  backup: 'holds',
  restore: 'holds',
  passphrase: 'holds',
  // Its questions hold an update by themselves while they are open.
  sync: 'safe',
  people: 'safe',
  // What was pasted is in the address.
  look: 'safe',
} as const satisfies Record<string, 'safe' | 'holds'>;

export type ScreenName = keyof typeof SCREENS;

/** An unknown address shows the main screen. */
export const isScreen = (name: string): name is ScreenName => Object.hasOwn(SCREENS, name);
export const holdsWork = (name: string): boolean => isScreen(name) && SCREENS[name] === 'holds';
