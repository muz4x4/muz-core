import { useEffect, useRef, useState } from 'react';
import { shareOrDownload } from '../backup';
import type { FileRef } from '../domain';
import type { Drive } from '../services';
import { Button, formatSize, Message, Row, Rows } from '../ui';
import { DrivePassNeeded, type DrivePass } from './DrivePanel';
import { useCore } from './hooks';

/** Attaches one file to a record, opens it and takes it off again. The record is saved by its own screen. */
export function AttachedFileBox({ file, onChange }: { file: FileRef | null; onChange(file: FileRef | null): void }) {
  const { files, drive } = useCore();
  const [tries, setTries] = useState(0);
  const [isWorking, setIsWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  async function attach(chosen: File | undefined): Promise<void> {
    if (!chosen) return;
    setIsWorking(true);
    setProblem(null);
    try {
      onChange(await files.add(chosen));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'That file couldn’t be attached.');
    } finally {
      setIsWorking(false);
    }
  }
  // Ready ahead of time, because an iPhone opens the share sheet only straight after a tap.
  const [contents, setContents] = useState<{ of: string; blob: Blob | null } | null>(null);
  useEffect(() => {
    if (!file) return;
    let isCurrent = true;
    void files.read(file).then((blob) => { if (isCurrent) setContents({ of: file.file, blob }); });
    return () => { isCurrent = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the same file is a new object each time a key is pressed
  }, [files, file?.file, tries]);

  /** What Google said when it was asked for a pass. */
  const [pass, setPass] = useState<DrivePass>('ready');
  const [isGetting, setIsGetting] = useState(false);
  /** Its own device hasn't sent it yet. */
  const [waiting, setWaiting] = useState<{ of: string; words: string } | null>(null);
  /** Most often it was attached on another device and hasn't been fetched yet, so it isn't a fault. */
  const isLost = file !== null && contents?.of === file.file && contents.blob === null;
  /** Tapped before it was ready. It isn't opened by itself then, because an iPhone wants a new tap. */
  const [early, setEarly] = useState<string | null>(null);

  function open(): void {
    if (!file || isWorking) return;
    if (isLost && drive) return void bringBack(drive, file);
    const isReady = contents?.of === file.file;
    setEarly(isReady ? null : file.file);
    if (!isReady) return;
    if (contents.blob) void shareOrDownload(file.name, [contents.blob], file.type);
    else setProblem('This file couldn’t be found or read on this device. A backup may still have it.');
  }
  async function bringBack(from: Drive, ref: FileRef): Promise<void> {
    setProblem(null);
    const next = await from.reconnect();
    setPass(next === 'leaving' ? 'trying' : next);
    if (next !== 'ready') return;
    setIsWorking(true);
    setIsGetting(true);
    const refusal = await from.bringBack(ref);
    if (refusal?.isFault) setProblem(refusal.words);
    setWaiting(refusal && !refusal.isFault ? { of: ref.file, words: refusal.words } : null);
    // So that it says to tap again. An iPhone shares nothing without a tap of its own.
    if (!refusal) setEarly(ref.file);
    setTries(tries + 1);
    setIsGetting(false);
    setIsWorking(false);
  }
  return (
    // Leaving now would lose the file.
    <div data-holds={isWorking || undefined} aria-busy={isWorking} style={{ display: 'grid', gap: 10 }}>
      {file && <Rows><Row title={<span style={{ overflowWrap: 'anywhere' }}>{file.name}</span>} detail={`${!isLost ? 'Attached file' : drive?.state.get().isOn ? 'Not on this device yet' : 'Not on this device'}, ${formatSize(file.size)}`} onClick={open} /></Rows>}
      {file && early === file.file && !(isLost && drive) && <Message tone="plain">{contents?.of !== file.file ? 'Getting it ready…' : isLost ? 'This file couldn’t be found or read on this device. A backup may still have it.' : 'It’s ready. Tap it again to open it.'}</Message>}
      {isLost && drive && pass === 'ask' && <DrivePassNeeded drive={drive} pass={pass} why="Reconnect, and then you can get the file." />}
      {isLost && drive && pass !== 'ask' && <Button look="raised" disabled={isWorking} onClick={() => void bringBack(drive, file)}>{isGetting ? 'Getting it…' : 'Get it from Google Drive'}</Button>}
      <Button look="raised" disabled={isWorking} onClick={() => picker.current?.click()}>{isWorking && !isGetting ? 'Attaching it…' : file ? 'Attach another in its place' : 'Attach a file'}</Button>
      <input ref={picker} type="file" hidden aria-label="File to attach" onChange={(event) => { void attach(event.target.files?.[0]); event.target.value = ''; }} />
      {file && <Button look="link" disabled={isWorking} onClick={() => onChange(null)}>Take the file off</Button>}
      {isLost && waiting?.of === file.file && <Message tone="plain">{waiting.words}</Message>}
      {problem && <Message tone="problem">{problem}</Message>}
    </div>
  );
}
