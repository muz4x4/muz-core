import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { appFormat, countRecords, describeCounts, differencesIn, filesIn, totalSize, type FileRef, UnreadableDataError, type SavedData } from '../domain';
import { AttachError, bringFiles, makeRoom, splitBackup, type Drive, type DriveCopy, type OpenedBackup } from '../services';
import type { RollbackCopy } from '../storage';
import { Button, Card, capitalise, formatMoment, formatSize, Message, More, Note, Page, plural, Row, Rows, ScreenHeader, SectionTitle } from '../ui';
import { NotYours } from './BackupScreen';
import { DriveProgress, DriveSignIn } from './DrivePanel';
import { DriveCopies, sayHowLong, saySize, sayWhatIsIn } from './DriveCopies';
import { useCore, useRollbackCopy, useStore, useWorkspace } from './hooks';
import { PassphraseField } from './PassphraseField';
import { go, goBack, goInstead, nameInstead, useRoute } from './router';
import { useIsSyncOn } from './SyncParts';

export function RestoreScreen() {
  const { failure } = useCore();
  const isReal = useWorkspace().mode === 'real';
  const { id } = useRoute();
  // Kept, because the address changes to the backup that is tapped.
  const [part] = useState<Part>(() => (id !== null && Object.hasOwn(PARTS, id) ? id as Part : 'everything'));
  const base = part === 'everything' ? undefined : part;
  return (
    <>
      <ScreenHeader title={PARTS[part]} onBack={goBack} />
      <Page>
        {!isReal ? <NotYours what="Restore" />
          : failure ? <Note>Your data can’t be replaced until a fixed version arrives.</Note>
            : <RestoreSteps part={part} wanted={id === base ? null : id} onTapped={(next) => nameInstead('restore', next ?? base)} onRestored={() => goInstead('')} />}
      </Page>
    </>
  );
}

/** What the user came for, as `restore/<part>`. Anything else after `restore/` is a backup in Google Drive. */
const PARTS = { everything: 'Restore', all: 'All backups', file: 'A file you saved', rollbacks: 'Rollback copies' } as const;
type Part = keyof typeof PARTS;

type Chosen = { from: 'file'; opened: OpenedBackup; isRollback: boolean; size: number; /** Where it is in Google Drive. */ copy?: DriveCopy | undefined; /** The attached files in a backup file. */ rest?: Blob | undefined } | { from: 'rollback'; copy: RollbackCopy };

/** Choose a copy, look at what is in it, and only then replace what is here. `wanted` is one in Google Drive to open at once. */
export function RestoreSteps({ part = 'everything', wanted = null, onTapped, onRestored }: { part?: Part; wanted?: string | null; onTapped?(id: string | undefined): void; onRestored(): void }) {
  const { backups, drive, kinds } = useCore();
  const copy = useRollbackCopy();
  const [locked, setLocked] = useState<{ name: string; text: string; isRollback: boolean; copy?: DriveCopy | undefined; rest?: Blob | undefined } | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [problem, setProblem] = useState<string>();
  const [isWorking, setIsWorking] = useState(false);
  /** The backup in Google Drive that was tapped last. Its row says what happened, because the top may be out of sight. */
  const [tapped, setTapped] = useState<string | null>(null);
  /** One in Google Drive to open as soon as its list is there. */
  const [toOpen, setToOpen] = useState(wanted);
  /** Tapped on the Backup screen, so that is where Cancel goes. */
  const [isDirect] = useState(wanted !== null);
  const picker = useRef<HTMLInputElement>(null);

  async function look(name: string, text: string, isRollback = false, typed?: string, copy?: DriveCopy, rest?: Blob): Promise<void> {
    setProblem(undefined);
    setIsWorking(true);
    try {
      const opened = await backups.open(text, typed);
      if (opened && copy && !copy.isFromHere && !isRollback) void drive?.hideNewer(copy.madeAt);
      if (opened) setChosen({ from: 'file', opened, isRollback, size: new Blob([text]).size + (rest?.size ?? 0), copy, rest });
      else setLocked({ name, text, isRollback, copy, rest });
    } catch (error) {
      setProblem(error instanceof UnreadableDataError || (error instanceof Error && error.name === 'FormatChangeError') ? `${error.message} Nothing was changed.` : 'That file could not be opened. Nothing was changed.');
    } finally {
      setIsWorking(false);
    }
  }

  async function pick(file: File | undefined): Promise<void> {
    if (!file) return;
    setTapped(null);
    setPassphrase('');
    const { text, rest } = await splitBackup(file);
    await look(file.name, text, false, undefined, undefined, rest);
  }

  async function fetchCopy(copy: DriveCopy | null, isRollback: boolean): Promise<void> {
    if (!drive) return;
    setToOpen(null);
    if (!copy) {
      onTapped?.(undefined);
      setProblem('The backup you chose isn’t in Google Drive now. Please choose another.');
      return;
    }
    setTapped(copy.id);
    // In the address, so it opens again if the page has to go to Google first.
    onTapped?.(copy.id);
    setPassphrase('');
    setProblem(undefined);
    setIsWorking(true);
    if ((await drive.reconnect({ isScreenFree: true })) !== 'ready') {
      // The list gives way to what is needed first, and then this one opens.
      setIsWorking(false);
      setTapped(null);
      return setToOpen(copy.id);
    }
    try {
      await look(copy.name, await drive.read(copy), isRollback, undefined, copy);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'That backup could not be read. Nothing was changed.');
      setIsWorking(false);
    }
  }

  if (chosen) return <Confirm chosen={chosen} onCancel={() => { if (isDirect) return goBack(); setChosen(null); setLocked(null); setPassphrase(''); onTapped?.(undefined); }} onRestored={onRestored} />;
  if (locked) {
    const from = locked.copy;
    return (
      <form onSubmit={(event: FormEvent) => { event.preventDefault(); void look(locked.name, locked.text, locked.isRollback, passphrase, from, locked.rest); }} style={{ display: 'grid', gap: 14 }}>
        <ShowTop />
        <Card>
          <h2 style={{ fontSize: 19, overflowWrap: 'anywhere' }}>{from ? `${locked.isRollback ? 'Rollback copy' : 'Backup'} from ${formatMoment(from.madeAt)}` : locked.name}</h2>
          <p style={{ marginTop: 8, color: 'var(--muted)' }}>{(from ? [madeOn(from), ...sayWhatIsIn(from, kinds), saySize(from)] : [formatSize(new Blob([locked.text]).size)]).filter(Boolean).join(' · ')}</p>
        </Card>
        <PassphraseField label={!from ? 'Passphrase for this backup' : from.isFromHere ? 'The passphrase this device used then' : `The passphrase ${from.device ? `your ${from.device}` : 'that device'} used then`} value={passphrase} problem={problem} onChange={(event) => { setPassphrase(event.target.value); setProblem(undefined); }} />
        <Button type="submit" disabled={isWorking || passphrase === ''}>{isWorking ? 'Unlocking…' : 'Unlock and check'}</Button>
        <Button look="link" disabled={isWorking} onClick={() => { if (isDirect) return goBack(); setLocked(null); setPassphrase(''); setProblem(undefined); setTapped(null); onTapped?.(undefined); }}>Cancel</Button>
        <Message tone="plain">
          <strong>Why it asks:</strong> {from?.isFromHere ? 'this device has changed its passphrase since, and the backup needs the old one.' : `this backup was locked with the passphrase ${from ? 'that device' : 'the app'} used at the time. This device doesn’t know that one, so please type it.`} Nobody can open the backup without it, not even Google.
        </Message>
      </form>
    );
  }
  const fromFile = () => (
    <>
      {part === 'everything' && <SectionTitle>A file you saved</SectionTitle>}
      <Button look="raised" disabled={isWorking} onClick={() => picker.current?.click()}>{isWorking && tapped === null ? 'Getting it and checking it…' : 'Choose a saved file'}</Button>
      {/* No file types are listed, because an iPhone would then grey out backup files. */}
      <input ref={picker} type="file" hidden aria-label="Backup file" onChange={(event) => { void pick(event.target.files?.[0]); event.target.value = ''; }} />
      {problem && tapped === null && <Message tone="problem">{problem}</Message>}
      <Note>Only for a backup you saved to a file.{drive && (part === 'file' ? ' Backups in Google Drive aren’t here. Go back to find them.' : ' Backups in Google Drive are listed below, so don’t look for them here.')}</Note>
    </>
  );
  const said = tapped === null ? null : { id: tapped, isWorking, problem };
  const choose = (chosenCopy: DriveCopy | null, isRollback: boolean) => void fetchCopy(chosenCopy, isRollback);
  if (isDirect && drive && problem === undefined) return <DriveCopies drive={drive} show="none" wanted={toOpen} isWorking={isWorking} said={said} onChoose={choose} />;
  const hasFile = part === 'everything' || part === 'file';
  return (
    <>
      <Note>Nothing changes until you’ve seen what’s in the backup and said yes.</Note>
      {problem && tapped === null && !hasFile && <Message tone="problem">{problem}</Message>}
      {hasFile && fromFile()}
      {drive && part !== 'file' && <DriveCopies drive={drive} show={part === 'all' ? 'backups' : part === 'rollbacks' ? 'rollbacks' : 'both'} wanted={toOpen} isWorking={isWorking} said={said} onChoose={choose} />}
      {copy && (part === 'everything' || part === 'rollbacks') && (
        <>
          <SectionTitle>Rollback copy on this device</SectionTitle>
          <Note>Made before an update changed how data is saved. Going back loses anything newer.</Note>
          <Rows><Row title={capitalise(formatMoment(copy.madeAt))} detail={`App ${copy.document.savedBy}, ${describeCounts(copy.document, kinds)}`} onClick={() => setChosen({ from: 'rollback', copy })} /></Rows>
        </>
      )}
    </>
  );
}

/** Never by itself here, because a passphrase may have been typed to get this far. */
function NeedsGoogle({ drive }: { drive: Drive }) {
  const { hasPass } = useStore(drive.state);
  return !hasPass && <><Note>Your Google sign-in has run out, and the attached files are still to be downloaded. Reconnect, and you’ll be back at this backup.</Note><DriveSignIn drive={drive} /></>;
}

function Confirm({ chosen, onCancel, onRestored }: { chosen: Chosen; onCancel(): void; onRestored(): void }) {
  const { backups, real, kinds, restoreRollback, fileStore, drive } = useCore();
  const { data: current, backup } = useStore(real);
  const [isWorking, setIsWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const isRollback = chosen.from === 'rollback' || chosen.isRollback;
  const [data, madeAt, appVersion] = chosen.from === 'rollback' ? [chosen.copy.document, chosen.copy.madeAt, chosen.copy.document.savedBy] : [chosen.opened.data, chosen.opened.createdAt, chosen.opened.appVersion];
  const lastChangeAt = chosen.from === 'file' ? chosen.opened.lastChangeAt : chosen.copy.document.backup.lastChangeAt;
  const copy = chosen.from === 'file' ? chosen.copy : undefined;
  const isEmpty = countRecords(current, kinds) === 0;
  const isSynced = useIsSyncOn();
  // So that what it shows is as new as it can be.
  useEffect(() => { if (isSynced) void drive?.sync?.now(); }, [isSynced, drive]);
  const isNewerHere = backup.lastChangeAt !== null && backup.lastChangeAt > madeAt;
  const hasUnsaved = backup.firstUnsavedChangeAt !== null;

  const files = useMemo(() => [...filesIn(data.records).values()], [data]);
  const notThere = chosen.from === 'file' ? files.filter(({ file }) => !chosen.opened.files?.[file]).length : 0;
  /** Not on this device. Null until that is known. */
  const [absent, setAbsent] = useState<FileRef[] | null>(files.length === 0 ? [] : null);
  /** Not to be had at all. */
  const [gone, setGone] = useState<FileRef[] | null>(files.length === 0 ? [] : null);
  const [step, setStep] = useState<string | null>(null);
  const toBring = (absent ?? []).filter((file) => !gone?.includes(file));
  useEffect(() => {
    if (files.length === 0) return;
    let isCurrent = true;
    void (async () => {
      const missing = await fileStore.claim(files.map(({ file }) => file));
      const next = files.filter(({ file }) => missing.has(file));
      const kept = chosen.from === 'file' ? chosen.opened.files ?? {} : {};
      const lost = copy && drive ? await drive.gone(next, kept) : next.filter(({ file }) => !kept[file]);
      if (isCurrent) { setAbsent(next); setGone(lost); }
    })().catch(() => { if (isCurrent) setProblem('The attached files couldn’t be checked. Go back and try again.'); });
    return () => { isCurrent = false; };
  }, [files, chosen, copy, drive, fileStore]);

  const checked = notThere === 0 ? 'It opens, and it’s complete' : `It opens. ${plural(notThere, 'attached file')} ${notThere === 1 ? 'wasn’t' : 'weren’t'} in it when it was made`;

  /** The ones that can't be had are left out, once the user has been told. True if there is something to tell. */
  async function bring(): Promise<boolean> {
    if (toBring.length === 0) return false;
    await makeRoom(totalSize(toBring));
    const { files = {} } = chosen.from === 'file' ? chosen.opened : {};
    const rest = chosen.from === 'file' ? chosen.rest : undefined;
    const broken = copy && drive ? await drive.bring(toBring, files)
      : await bringFiles(fileStore, toBring, files, async ({ from = 0 }, start, end) => new Uint8Array(await (rest ?? new Blob()).slice(from + start, from + end).arrayBuffer()), (ref) => setStep(`Getting ${ref.name}, ${toBring.indexOf(ref) + 1} of ${toBring.length}`));
    setStep(null);
    if (broken.length === 0) return false;
    setGone([...(gone ?? []), ...broken]);
    setIsWorking(false);
    return true;
  }

  async function replace(): Promise<void> {
    // Getting the attached files can take minutes, and others can change something meanwhile.
    const shown = real.get().data.records;
    setIsWorking(true);
    setProblem(null);
    try {
      if (await bring()) return;
    } catch (error) {
      setStep(null);
      setProblem(`${error instanceof AttachError || copy ? (error as Error).message : 'The attached files couldn’t be read.'} Nothing was replaced. What has arrived is kept, so trying again carries on from there.`);
      setIsWorking(false);
      return;
    }
    // So that the restore knows of every change so far, and isn't mixed with them afterwards. Offline it is joined later.
    if (isSynced) await drive?.sync?.now();
    if (real.get().data.records !== shown) {
      setProblem('Something new just came from another device, so nothing was replaced. Look at what would change, then choose again.');
      setIsWorking(false);
      return;
    }
    const refusal = chosen.from === 'rollback' ? await restoreRollback(chosen.copy) : await backups.restore(real, chosen.opened, chosen.isRollback);
    if (refusal === null) return onRestored();
    real.dismissSaveProblem();
    setProblem(refusal);
    setIsWorking(false);
  }

  return (
    <div data-holds aria-busy={isWorking} style={{ display: 'grid', gap: 14 }}>
      <ShowTop />
      <Card>
        <h2 style={{ fontSize: 19 }}>{isRollback ? 'Rollback copy' : 'Backup'} from {formatMoment(madeAt)}</h2>
        <p style={{ margin: '8px 0 0', color: 'var(--muted)' }}>{[describeCounts(data, kinds), copy && madeOn(copy)].filter(Boolean).join(' · ')}. {checked}.{toBring.length > 0 && ` ${plural(toBring.length, 'attached file')}, ${formatSize(totalSize(toBring))}, to ${copy ? 'download' : 'copy to this device'}.`}</p>
        <More name="about" label="More about this backup" openLabel="Less about this backup">
          <Facts facts={[
            ['Holds', describeCounts(data, kinds)],
            ['Made on', copy && `${copy.device || 'Another device'}${copy.isFromHere ? ', this device' : ''}`],
            ['Last change', lastChangeAt ? capitalise(formatMoment(lastChangeAt)) : undefined],
            ['Size', chosen.from === 'file' && formatSize(chosen.size + (copy ? totalSize(files) : 0))],
            ['Made by', `Version ${appVersion}, data format ${appFormat(data.formats)}`],
            ['Kept', copy && (isRollback ? 'One of the last two rollback copies from its device' : sayHowLong(copy))],
            ['Attached files', files.length > 0 && `${files.length}, ${formatSize(totalSize(files))}${toBring.length > 0 ? `. ${toBring.length === files.length ? 'All' : toBring.length} to ${copy ? 'download' : 'copy to this device'}` : absent && gone?.length === 0 ? '. All on this device' : ''}`],
            ['Checked', checked],
          ]} />
        </More>
      </Card>
      {!isEmpty && <Changes here={current} backup={data} />}
      {!isEmpty && isNewerHere && <Message tone="problem"><strong>There are newer changes here.</strong> The last was {formatMoment(backup.lastChangeAt ?? 0)}. You’d lose everything since the copy was made.</Message>}
      {!isEmpty && <Message tone="warning"><strong>This replaces everything here now:</strong> {describeCounts(current, kinds)}. {hasUnsaved ? 'Some of it isn’t in any backup.' : 'What’s here is already backed up.'}</Message>}
      {isSynced && <Message tone="warning"><strong>Your other devices change too.</strong> They sync with this one, so they get what’s in this backup.</Message>}
      {gone && gone.length > 0 && <Message tone="warning"><strong>{plural(gone.length, 'attached file')} can’t be brought back:</strong> {nameSome(gone.map(({ name }) => name))}. {gone.length === 1 ? 'It isn’t' : 'They aren’t'} whole in this backup. Everything else in it is.</Message>}
      {problem && <Message tone="problem">{problem}</Message>}
      {copy && drive && toBring.length > 0 && !isWorking && <NeedsGoogle drive={drive} />}
      {isWorking && copy && drive ? <DriveProgress drive={drive} /> : step && <Message tone="plain">{step}</Message>}
      {!isEmpty && hasUnsaved && <Button onClick={() => go('backup')}>Back up what’s here first</Button>}
      <Button look={isEmpty ? 'primary' : 'danger'} disabled={isWorking || gone === null} onClick={() => void replace()}>{isWorking ? 'Restoring…' : gone === null ? 'Checking the files…' : `${isEmpty ? 'Restore' : 'Replace everything'}${gone.length > 0 ? ' without them' : ''}`}</Button>
      <Button look="link" disabled={isWorking} onClick={onCancel}>Cancel</Button>
    </div>
  );
}

const madeOn = ({ device, isFromHere }: DriveCopy) => (isFromHere ? 'This device' : device || 'Another device');

/** For a step that takes the place of a long list, which may have been scrolled a long way down. */
function ShowTop() {
  const top = useRef<HTMLSpanElement>(null);
  useEffect(() => { top.current?.scrollIntoView?.(); }, []);
  // Leaves room for the title of the screen, and takes none itself. Not `absolute`, or the page moves instead of what is in it.
  return <span ref={top} style={{ marginBottom: -14, scrollMarginTop: 90 }} />;
}

function Facts({ facts }: { facts: [string, string | false | undefined][] }) {
  return (
    <dl style={{ margin: '10px 0 0', display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 14px' }}>
      {facts.filter(([, value]) => value).map(([name, value]) => [<dt key={name} style={{ color: 'var(--muted)' }}>{name}</dt>, <dd key={`${name} value`} style={{ margin: 0, overflowWrap: 'anywhere' }}>{value}</dd>])}
    </dl>
  );
}

const MOST_NAMES = 5;
const nameSome = (names: string[]) => [...names.slice(0, MOST_NAMES), ...(names.length > MOST_NAMES ? [`${names.length - MOST_NAMES} more`] : [])].join(', ');
/** What the restore would do, by name, because a time and a count can't tell two backups apart. */
function Changes({ here, backup }: { here: SavedData; backup: SavedData }) {
  const { kinds } = useCore();
  const { comesBack, goes, changes } = differencesIn(here, backup, kinds);
  if (comesBack.length + goes.length + changes.length === 0) return <Message tone="good">It’s the same as what’s on this device now.</Message>;
  return (
    <Card>
      <h2 style={{ fontSize: 17 }}>If you restore this</h2>
      <Facts facts={[
        ['Brings back', comesBack.length > 0 && nameSome(comesBack)],
        ['Removes', goes.length > 0 && nameSome(goes)],
        ['Changes', changes.length > 0 && nameSome(changes)],
      ]} />
    </Card>
  );
}
