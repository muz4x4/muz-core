import { Icon, type IconName } from './Icon';
import styles from './steps.module.css';

/** How far the user has got, as pictures joined by a line. A step has a tick once it is done, and the last one as soon as it is reached. */
export function StepPictures({ steps, now }: { steps: readonly { icon: IconName; name: string }[]; /** Counted from 0. */ now: number }) {
  const last = steps.length - 1;
  return (
    <ol className={styles.steps} aria-label="Steps">
      {steps.map(({ icon, name }, place) => {
        const isDone = place < now || (place === now && now === last);
        const isNow = place === now;
        return (
          <li key={name} data-state={isDone ? 'done' : isNow ? 'now' : 'next'} aria-current={isNow ? 'step' : undefined}>
            <span className={styles.picture}><Icon name={isDone ? 'tick' : icon} size={isNow ? 24 : 20} weight={2.2} /></span>
            <span className={styles.name}>{name}</span>
          </li>
        );
      })}
    </ol>
  );
}
