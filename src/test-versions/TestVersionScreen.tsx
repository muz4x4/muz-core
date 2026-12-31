import { formatMoment, goBack, Icon, Light, LinkButton, Message, Note, Page, Row, Rows, ScreenHeader, SectionTitle, useCore, type Core } from '../core';
import { MadeUpFiles } from './library';
import { kindName, readTestBuild, type TestKind } from './kinds';

const ACTIONS = 'https://github.com/muz4x4/muz-core/actions/workflows/test-version.yml';

/** To the second, because that is what tells one cause from another. */
const TIME = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', second: '2-digit' });

interface Check {
  title: string;
  detail: string;
  /** Null for what only the user can judge. */
  isRight: boolean | null;
}

/** Says which build this is, what it should have done, and whether it did. */
export function TestVersionScreen() {
  const core = useCore();
  const { testKind } = readTestBuild(__BUILD_EXTRA__);
  const { version, lastUpdate, failure, updates } = core;
  const arrivedAt = failure?.at ?? lastUpdate?.at;
  return (
    <>
      <ScreenHeader title="Test version" onBack={goBack} />
      <Page>
        <Message tone="plain">
          <span style={{ color: 'var(--muted)' }}>Running now</span>
          <strong style={{ display: 'block', fontSize: 19, margin: '4px 0' }}>{version}: {testKind ? kindName(testKind).toLowerCase() : 'a normal release'}</strong>
          {arrivedAt === undefined ? 'It didn’t replace an earlier version here.' : `Arrived ${formatMoment(arrivedAt)}`}
        </Message>
        {arrivedAt !== undefined && (
          <>
            <SectionTitle>What should have happened</SectionTitle>
            <Rows>{checksFor(core, testKind).map(({ title, detail, isRight }) => <Row key={title} title={title} detail={detail} end={isRight === null ? <span /> : isRight ? <Light colour="green" /> : <span style={{ color: 'var(--problem)', fontWeight: 700 }}><Icon name="mark" /> No</span>} />)}</Rows>
          </>
        )}
        <MadeUpFiles />
        <SectionTitle>Update history</SectionTitle>
        <Note>What updating did on this device, newest first. It holds nothing you typed.</Note>
        <Rows>{updates.history().reverse().map(({ at, what }, place) => <Row key={place} title={what} detail={TIME.format(at)} />)}</Rows>
        <Note>To make another, open Muz Core on GitHub, then Actions, Test version, Run workflow.</Note>
        <LinkButton href={ACTIONS}>Open GitHub</LinkButton>
      </Page>
    </>
  );
}

export function checksFor({ lastUpdate, failure }: Pick<Core, 'lastUpdate' | 'failure'>, kind: TestKind | null): Check[] {
  const arrived: Check = { title: 'The app updated by itself', detail: 'You didn’t have to tap anything', isRight: null };
  if (kind === 'fails') {
    return [
      arrived,
      { title: 'The data change failed', detail: failure?.reason ?? 'It didn’t fail', isRight: failure !== null },
      { title: 'Your items are all still here', detail: 'Check them on the main screen, which is view only', isRight: null },
      { title: 'The next plain update fixes it', detail: 'Make one, and you can edit again', isRight: null },
    ];
  }
  const { countBefore = 0, countNow = 0, copiedAt = null } = lastUpdate ?? {};
  const kept: Check = { title: 'Your items are all still here', detail: `${countBefore} before, ${countNow} now`, isRight: countBefore === countNow };
  const copied: Check = { title: 'A rollback copy was made', detail: copiedAt === null ? 'There is no new one' : `In Restore, from ${formatMoment(copiedAt)}`, isRight: copiedAt !== null };
  if (kind === 'works') return [arrived, kept, copied];
  if (kind !== 'slow') return [arrived, kept];
  if (failure) return [{ title: 'Your data went back as it was', detail: failure.reason, isRight: true }];
  return [arrived, { title: 'It took a while', detail: 'If you closed the app part way, your data came back whole', isRight: null }, kept, copied];
}
