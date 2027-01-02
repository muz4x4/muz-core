import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';
import styles from './controls.module.css';
import { Icon, type IconName } from './Icon';

export const classes = (...names: (string | false | undefined)[]): string => names.filter(Boolean).join(' ');

type ButtonLook = 'primary' | 'raised' | 'link' | 'danger' | 'warn' | 'dark';

export function Button({ look = 'primary', icon, children, ...rest }: { look?: ButtonLook; icon?: IconName } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...rest} className={classes(styles.button, styles[look])}>{icon && <Icon name={icon} />}{children}</button>;
}

/** Opens another website, which learns nothing about where the user came from. */
export function LinkButton({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer" className={classes(styles.button, styles.raised, styles.linkButton)}>{children}</a>;
}

export function IconButton({ icon, label, isFilled = false, ...rest }: { icon: IconName; label: string; isFilled?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" aria-label={label} {...rest} className={classes(styles.iconButton, isFilled && styles.filled)}><Icon name={icon} size={24} /></button>;
}

export function ScreenHeader({ title, onBack, children }: { title: string; onBack?: (() => void) | undefined; children?: ReactNode }) {
  return (
    <header className={styles.header}>
      {onBack && <IconButton icon="back" label="Back" onClick={onBack} />}
      <h1>{title}</h1>
      {children}
    </header>
  );
}

/** One column that stays easy to read on a wide screen. */
export const Page = ({ children }: { children: ReactNode }) => <div className={styles.page}>{children}</div>;
export const Card = ({ children }: { children: ReactNode }) => <section className={styles.card}>{children}</section>;
/** Rows joined into one block. */
export const Rows = ({ children }: { children: ReactNode }) => <div className={styles.rows}>{children}</div>;
export const Note = ({ children }: { children: ReactNode }) => <p className={styles.note}>{children}</p>;
export const SectionTitle = ({ children }: { children: ReactNode }) => <h2 className={styles.sectionTitle}>{children}</h2>;

export function Row({ title, detail, end, onClick }: { title: ReactNode; detail?: ReactNode; end?: ReactNode; onClick?: (() => void) | undefined }) {
  const content = (
    <>
      <span className={styles.rowText}><span className={styles.rowTitle}>{title}</span>{detail && <span className={styles.rowDetail}>{detail}</span>}</span>
      {end ?? (onClick && <Icon name="next" />)}
    </>
  );
  return onClick ? <button type="button" className={styles.row} onClick={onClick}>{content}</button> : <div className={styles.row}>{content}</div>;
}

/**
 * What a box shows. `value` may be a saved value that follows a moment behind the typing. Shown as it is, it would put
 * old text back under the user's fingers, and the next letter would build on that. So the box shows what was typed
 * until `value` has caught up. Any other new value, such as from Undo, shows at once.
 */
function useTyped(value: string) {
  const [{ seen, ahead }, setTyped] = useState<{ seen: string; ahead: readonly string[] }>({ seen: value, ahead: [] });
  if (value !== seen) {
    const place = ahead.indexOf(value);
    setTyped({ seen: value, ahead: place < 0 ? [] : ahead.slice(place + 1) });
  }
  return {
    shown: ahead.at(-1) ?? value,
    typed: (text: string) => setTyped((now) => ({ ...now, ahead: [...now.ahead, text] })),
    /** Whatever couldn't be saved is dropped, so the box never shows it as if it had been. */
    left: () => setTyped((now) => ({ ...now, ahead: [] })),
  };
}

type FieldProps = { label: string; value: string; hint?: ReactNode; problem?: string | undefined; action?: ReactNode } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value'>;

export function Field({ label, value, hint, problem, action, onChange, onBlur, ...input }: FieldProps) {
  const id = useId();
  const { shown, typed, left } = useTyped(value);
  return (
    <div className={styles.field}>
      <label htmlFor={id}>{label}</label>
      <div className={styles.inputRow}>
        <input id={id} type="text" autoComplete="off" autoCorrect="off" spellCheck={false} {...input} value={shown} onChange={(event) => { typed(event.target.value); onChange?.(event); }} onBlur={(event) => { left(); onBlur?.(event); }} className={styles.input} aria-invalid={problem !== undefined} aria-describedby={`${id}-note`} />
        {action}
      </div>
      <span id={`${id}-note`} className={problem ? styles.problem : styles.hint}>{problem ?? hint}</span>
    </div>
  );
}

export function Switch({ label, isOn, onChange }: { label: string; isOn: boolean; onChange(isOn: boolean): void }) {
  return (
    <label className={styles.switch}>
      <span>{label}</span>
      <input type="checkbox" role="switch" checked={isOn} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}

/** One answer to a question that has the screen to itself. `children` says what it does, and why anyone would choose it. */
export function Choice({ title, isMain = false, onClick, children }: { title: string; isMain?: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button type="button" className={classes(styles.choice, isMain && styles.mainChoice)} onClick={onClick}>
      <span className={styles.choiceTitle}>{title}</span>
      <span className={styles.choiceWhy}>{children}</span>
    </button>
  );
}

/** A promise the user must tick before going on. The whole box can be tapped. */
export function TickBox({ isTicked, onChange, ref, children }: { isTicked: boolean; onChange(isTicked: boolean): void; ref?: Ref<HTMLInputElement>; children: ReactNode }) {
  return (
    <label className={styles.tickBox}>
      <input ref={ref} type="checkbox" checked={isTicked} onChange={(event) => onChange(event.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

export function Message({ tone, children }: { tone: 'problem' | 'good' | 'warning' | 'plain'; children: ReactNode }) {
  return <div className={styles.message} data-tone={tone} role={tone === 'problem' ? 'alert' : 'status'}>{children}</div>;
}

/** A question that must be answered before anything else. `mayClose` is for one that comes back, so the app may still update itself under it. */
export function Dialog({ label, mayClose = false, children }: { label: string; mayClose?: boolean; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    box.current?.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);
  return (
    <div className={styles.backdrop}>
      <section ref={box} tabIndex={-1} role="alertdialog" data-may-close={mayClose || undefined} aria-modal="true" aria-label={label} className={styles.dialog}>
        <h2>{label}</h2>
        {children}
      </section>
    </div>
  );
}

/** Green, yellow or red, with a shape as well for people who can't tell the colours apart. */
export function Light({ colour }: { colour: 'green' | 'yellow' | 'red' }) {
  return <span className={styles.light} data-colour={colour}><Icon name={colour === 'green' ? 'tick' : 'mark'} size={14} weight={4} /></span>;
}
