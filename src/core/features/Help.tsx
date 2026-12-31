import { useRef, useState, type ReactNode } from 'react';
import { installReasonHere } from '../domain';
import { Button, More, Page, Row, Rows, ScreenHeader } from '../ui';
import styles from './help.module.css';
import { coreAnswers, coreTopics, type HelpFor, type HelpTopic } from './helpTopics';
import { useCore, useStore } from './hooks';
import { OwnRiskLine } from './OwnRiskLine';
import { go, goBack, useRoute } from './router';

const NEVER_ON = { get: () => null, subscribe: () => () => undefined };
function useHelpFor(): HelpFor {
  const { config, drive } = useCore();
  const isDriveOn = useStore<{ isOn: boolean } | null>(drive?.state ?? NEVER_ON)?.isOn ?? false;
  return { ...config, drive: drive !== null, isDriveOn, whyInstall: installReasonHere().why };
}

/** Problems first, then each topic: what the app adds, then what every app shares. The app's screen for it is called `help`, and `help/<id>` opens one answer. */
export function Help({ intro, topics }: { intro: ReactNode; topics: readonly HelpTopic[] }) {
  const about = useHelpFor();
  const { id } = useRoute();
  const answers = coreAnswers(about);
  const answer = answers.find((one) => one.id === id);
  const all = [...topics, ...coreTopics(about)];
  const top = useRef<HTMLDivElement>(null);
  const headings = useRef(new Map<string, HTMLElement>());

  if (answer) {
    const { title, points, button } = answer;
    return <Answer title={title}><Points points={points} />{button && <Button onClick={() => go(button.screen)}>{button.label}</Button>}</Answer>;
  }
  return (
    <div ref={top} tabIndex={-1} className={styles.help}>
      <ScreenHeader title="Help" onBack={goBack} />
      <div className={styles.intro}>{intro}</div>
      <section>
        <h2>Something’s wrong</h2>
        <Rows>{answers.map((one) => <Row key={one.id} title={one.title} onClick={() => go('help', one.id)} />)}</Rows>
      </section>
      <nav aria-label="Help sections" className={styles.menu}>
        {all.map(({ title }) => <button key={title} type="button" onClick={() => jumpTo(headings.current.get(title))}>{title}</button>)}
      </nav>
      {all.map((topic) => (
        <section key={topic.title}>
          <h2 tabIndex={-1} ref={(heading) => { if (heading) headings.current.set(topic.title, heading); }}>{topic.title}</h2>
          <Points points={topic.simple} />
          {topic.more.length > 0 && <More name={topic.title} label="More about this" openLabel="Less about this"><Details topic={topic} /></More>}
        </section>
      ))}
      <Footer />
      <div className={styles.toTop}><button type="button" onClick={() => jumpTo(top.current)}>↑ Top</button></div>
    </div>
  );
}

/** The same words as in Help, for the screens about backups. */
export function HowBackupsWork() {
  const topic = coreTopics(useHelpFor()).find(({ title }) => title === 'Backups');
  return <div className={styles.details}><Details topic={topic} /></div>;
}

const Points = ({ points }: { points: string[] }) => <ul className={styles.points}>{points.map((point) => <li key={point}>{point}</li>)}</ul>;
const Details = ({ topic }: { topic: HelpTopic | undefined }) => topic?.more.map(({ title, points }) => <div key={title ?? points[0]}>{title && <h3>{title}</h3>}<Points points={points} /></div>);

function Answer({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={styles.help}>
      <ScreenHeader title={title} onBack={goBack} />
      <Page>{children}</Page>
    </div>
  );
}

function Footer() {
  const { version } = useCore();
  const [licences, setLicences] = useState('Loading…');
  return (
    <footer className={styles.footer}>
      <p>Version {version}</p>
      <details onToggle={(event) => event.currentTarget.open && void loadLicences().then(setLicences)}>
        <summary>Licences of the software inside this app</summary>
        <p className={styles.licences}>{licences}</p>
      </details>
      <p><OwnRiskLine /></p>
    </footer>
  );
}

/** Read into this screen, because on a Home Screen the page itself would open with no way back. */
async function loadLicences(): Promise<string> {
  try {
    const file = await fetch(`${import.meta.env.BASE_URL}licences.txt`);
    if (file.ok) return await file.text();
  } catch {
    // Offline before the app was stored on the device.
  }
  return 'The licences couldn’t be loaded. Close this and open it again when you’re online.';
}

/** Moves the keyboard and screen reader along with the page. */
function jumpTo(target: HTMLElement | null | undefined): void {
  target?.scrollIntoView({ block: 'start' });
  target?.focus({ preventScroll: true });
}
