import { useState } from 'react';
import { filesIn, isFileRef, Message, Note, plural, Row, Rows, SectionTitle, useCore, useStore, type FileRef, type RecordKind } from '../core';

const MB = 1024 * 1024;
/** 30 like photos and 2 like films, which come to 80 MB. */
const SIZES = [...Array.from({ length: 30 }, () => MB), 25 * MB, 25 * MB];

/** Made-up files, to try big backups on a real device without needing any of one's own. */
export const libraryKind: RecordKind = {
  one: 'Made-up file', many: 'Made-up files', isHidden: true, changes: [], samples: [],
  problem: ({ file }) => (isFileRef(file) ? null : 'has no file'),
};

function madeUp(size: number, name: string): File {
  const parts = Array.from({ length: size / 65_536 }, () => crypto.getRandomValues(new Uint8Array(65_536)));
  return new File(parts, name, { type: 'application/octet-stream' });
}

export function MadeUpFiles() {
  const { files, real, failure, damage } = useCore();
  const { records } = useStore(real).data;
  const count = filesIn({ library: records['library'] ?? {} }).size;
  const isDamaged = useStore(damage) !== null;
  const [made, setMade] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (failure || isDamaged) return null;

  async function add(): Promise<void> {
    setProblem(null);
    setMade(0);
    try {
      const refs: FileRef[] = [];
      for (const [place, size] of SIZES.entries()) {
        refs.push(await files.add(madeUp(size, `Made-up file ${place + 1}.bin`)));
        setMade(place + 1);
      }
      await real.edit((saved) => ({ ...saved, library: Object.fromEntries(refs.map((file) => [file.file, { file }])) }));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'They couldn’t be made.');
    } finally {
      setMade(null);
    }
  }
  return (
    <div aria-busy={made !== null} style={{ display: 'grid', gap: 14 }}>
      <SectionTitle>Try a big backup</SectionTitle>
      <Rows>
        {count === 0
          ? <Row title={made === null ? `Add ${plural(SIZES.length, 'made-up file')}` : `Making ${made + 1 > SIZES.length ? made : made + 1} of ${SIZES.length}…`} detail="80 MB, on this device and in Google Drive" onClick={() => { if (made === null) void add(); }} />
          : <Row title={`Remove the ${plural(count, 'made-up file')}`} detail="They stay in Google Drive until you delete them there" onClick={() => void real.edit((saved) => ({ ...saved, library: {} }))} />}
      </Rows>
      {problem && <Message tone="problem">{problem}</Message>}
      <Note>Then open Backup and watch it go. Leave the app part way, come back, and it should carry on.</Note>
    </div>
  );
}
