import type { ReactNode } from 'react';
import styles from './frame.module.css';

/**
 * A screen shown without the bar. It scrolls, and keeps clear of the clock and the edges of a phone, as every screen in
 * `Frame` does. Anything drawn outside both ends up under the clock.
 */
export const BareScreen = ({ children }: { children: ReactNode }) => <div className={styles.shell}><main className={styles.screen}>{children}</main></div>;
