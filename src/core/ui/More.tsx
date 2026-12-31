import { useId, useState, type ReactNode } from 'react';
import { classes } from './controls';
import { Icon } from './Icon';
import styles from './more.module.css';

const openHere = (): string[] => (history.state as { open?: string[] } | null)?.open ?? [];

/**
 * Hides what is seldom wanted behind one button. It starts closed, but coming back from another screen finds it as it
 * was left, because that is kept with this step in the browser's history. `name` tells it from others on the screen.
 * Never put a warning in here.
 */
export function More({ name, label, openLabel, isCentred = false, children }: { name: string; isCentred?: boolean; label: string; openLabel: string; children: ReactNode }) {
  const id = useId();
  const [isOpen, setIsOpen] = useState(() => openHere().includes(name));

  function toggle(): void {
    const others = openHere().filter((open) => open !== name);
    history.replaceState({ ...(history.state as object | null), open: isOpen ? others : [...others, name] }, '');
    setIsOpen(!isOpen);
  }
  return (
    <>
      <button type="button" className={classes(styles.more, isCentred && styles.centred)} aria-expanded={isOpen} aria-controls={id} onClick={toggle}>{isOpen ? openLabel : label}<Icon name="next" size={18} /></button>
      <div id={id} hidden={!isOpen} className={styles.rest}>{isOpen && children}</div>
    </>
  );
}
