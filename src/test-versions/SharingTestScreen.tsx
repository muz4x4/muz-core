import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Card, DriveProblem, DriveSignIn, Field, goBack, Icon, Light, Message, nameInstead, Note, Page, Row, Rows, ScreenHeader, SectionTitle, useCore, useDrivePass, useRoute, useStore, type Drive, type SharingTest, type SharingTestPart } from '../core';

/** Two files of made-up words, one that a second Google account may change and one that it may not. See sharingTest.ts. */
export function SharingTestScreen() {
  const { drive } = useCore();
  return <><ScreenHeader title="Sharing test" onBack={goBack} /><Page>{drive?.sharingTest ? <Steps drive={drive} test={drive.sharingTest} /> : <Note>This needs Google Drive.</Note>}</Page></>;
}

function Steps({ drive, test }: { drive: Drive; test: SharingTest }) {
  const { id } = useRoute();
  const { isOn, email } = useStore(drive.state);
  const pass = useDrivePass(drive, true);
  // In the address, so that Google sends the user back to it.
  const [code, setCode] = useState(() => (id === null ? null : test.codeIn(id)));
  const isReady = isOn && pass === 'ready';
  return (
    <>
      <Note>It finds out whether a second Google account can change a file that the first one owns. It uses two files of its own with made-up words, and never touches your list.</Note>
      {isReady && <Message tone="plain">Signed in{email ? ` as ${email}` : ''}. This is the <strong>{code ? 'second' : 'first'}</strong> account of the test.</Message>}
      {!isOn || pass === 'ask' ? <DriveSignIn look="primary" drive={drive} label="Sign in with Google" />
        : !isReady ? <Note>{pass === 'offline' ? 'There’s no connection to Google Drive. This tries again by itself.' : 'Reconnecting to Google Drive…'}</Note>
          : <><DriveProblem drive={drive} />{code ? <Second key={code} test={test} code={code} /> : <First test={test} />}</>}
      {code
        ? <Button look="link" onClick={() => { nameInstead('sharing-test'); setCode(null); }}>This is the first account</Button>
        : <PasteLink test={test} onFound={(found) => { nameInstead('sharing-test', found); setCode(found); }} />}
    </>
  );
}

/** Runs one thing at a time, and keeps what went wrong in words for the user. */
function useJob() {
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = useCallback(async (work: () => Promise<unknown>): Promise<void> => {
    setIsBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'That didn’t work.');
    } finally {
      setIsBusy(false);
    }
  }, []);
  return { isBusy, problem, run };
}

function First({ test }: { test: SharingTest }) {
  const { isBusy, problem, run } = useJob();
  const [files, setFiles] = useState<Awaited<ReturnType<SharingTest['look']>>>(null);
  const [hasLooked, setHasLooked] = useState(false);
  const [email, setEmail] = useState('');
  const [isCopied, setIsCopied] = useState(false);
  const look = useCallback(async () => {
    setFiles(await test.look());
    setHasLooked(true);
  }, [test]);
  useEffect(() => { void run(look); }, [run, look]);
  const then = (work: () => Promise<unknown>) => void run(async () => { await work(); await look(); });
  const copy = (link: string) => void run(async () => { await navigator.clipboard.writeText(link); setIsCopied(true); });

  const said = problem && <Message tone="problem">{problem}</Message>;
  if (!hasLooked) return <>{said ?? <Message tone="plain">Looking in Google Drive…</Message>}{problem && <Button onClick={() => void run(look)}>Try again</Button>}</>;
  if (!files) {
    return (
      <form onSubmit={(event: FormEvent) => { event.preventDefault(); then(() => test.make(email)); }} style={{ display: 'grid', gap: 14 }}>
        <Field label="The second Google account’s email" type="email" autoComplete="off" autoCapitalize="none" value={email} onChange={(event) => setEmail(event.target.value)} />
        {said}
        <Button type="submit" disabled={isBusy || email.trim() === ''}>{isBusy ? 'Making them…' : 'Make the test files'}</Button>
      </form>
    );
  }
  const { link, parts } = files;
  return (
    <>
      <Card>
        <h2 style={{ fontSize: 19 }}>Open this link on the other device</h2>
        <p style={{ marginTop: 8, color: 'var(--muted)' }}>Sign in there with the second account, and run the test. Then come back here and tap Check.</p>
      </Card>
      <Button onClick={() => (navigator.share ? void navigator.share({ text: link }).catch(() => undefined) : copy(link))}>Send the link</Button>
      <Button look="link" onClick={() => copy(link)}>{isCopied ? 'Copied' : 'Copy it'}</Button>
      <SectionTitle>What is in the two files</SectionTitle>
      <Rows>{parts.map(({ mayChange, words }, place) => <Row key={place} title={`File ${place + 1}: ${words}`} detail={mayChange ? 'The second account may change it' : 'The second account may only read it'} end={<span />} />)}</Rows>
      {said}
      <Button look="raised" disabled={isBusy} onClick={() => void run(look)}>{isBusy ? 'Asking Google…' : 'Check'}</Button>
      {parts[1]?.mayChange === false && <Button look="raised" disabled={isBusy} onClick={() => then(test.allow)}>Let them change file 2 as well</Button>}
      <Button look="link" disabled={isBusy} onClick={() => then(test.end)}>Finish, and put both files in the bin</Button>
    </>
  );
}

function Second({ test, code }: { test: SharingTest; code: string }) {
  const { isBusy, problem, run } = useJob();
  const [result, setResult] = useState<SharingTestPart[] | 'pick' | null>(null);
  const attempt = () => void run(async () => { setResult(null); setResult(await test.tryIt(code)); });
  return (
    <>
      {result === 'pick' ? (
        <>
          <Card>
            <h2 style={{ fontSize: 19 }}>Choose both files, once</h2>
            <p style={{ marginTop: 8, color: 'var(--muted)' }}>Google asks which files the app may open. Tap “Sharing test 1” and “Sharing test 2”, then Select.</p>
          </Card>
          <Button disabled={isBusy} onClick={() => void run(async () => { const refusal = await test.pick(code); if (refusal) throw new Error(refusal); })}>Choose the files</Button>
        </>
      ) : result && (
        <>
          <SectionTitle>{result.every(({ isRight }) => isRight) ? 'All as it should be' : 'Not as it should be'}</SectionTitle>
          <Rows>{result.map((part, place) => <Row key={place} title={`File ${place + 1}: ${sayWhat(part)}`} detail={`${part.mayChange ? 'It should take the change' : 'It should be refused'}${part.refusal ? `. Google said: ${part.refusal}` : ''}`} end={part.isRight ? <Light colour="green" /> : <span style={{ color: 'var(--problem)', fontWeight: 700 }}><Icon name="mark" /> No</span>} />)}</Rows>
          <Note>Now close the app or page, open the link again, and run it once more. It should work without choosing the files again.</Note>
        </>
      )}
      {problem && <Message tone="problem">{problem}</Message>}
      <Button look={result === 'pick' ? 'raised' : 'primary'} disabled={isBusy} onClick={attempt}>{isBusy ? 'Asking Google…' : result ? 'Run it again' : 'Run the test'}</Button>
    </>
  );
}
const sayWhat = ({ refusal, isThere }: SharingTestPart) => (refusal !== null ? 'refused' : isThere ? 'changed' : 'Google took it, but it isn’t there');

function PasteLink({ test, onFound }: { test: SharingTest; onFound(code: string): void }) {
  const [pasted, setPasted] = useState('');
  const [isWrong, setIsWrong] = useState(false);
  return (
    <form onSubmit={(event) => { event.preventDefault(); const found = test.codeIn(pasted); if (found) onFound(found); else setIsWrong(true); }} style={{ display: 'grid', gap: 14 }}>
      <SectionTitle>Is this the second account?</SectionTitle>
      <Field label="Paste the link from the other device" autoComplete="off" autoCapitalize="none" value={pasted} problem={isWrong ? 'There’s no test link in that.' : undefined} onChange={(event) => { setPasted(event.target.value); setIsWrong(false); }} />
      <Button type="submit" look="raised" disabled={pasted.trim() === ''}>Next</Button>
    </form>
  );
}
