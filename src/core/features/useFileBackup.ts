import { useEffect, useState } from 'react';
import { UnreadableDataError } from '../domain';
import { TooManyFilesError, type PreparedBackup } from '../services';
import { useCore, useStore } from './hooks';

/** Keeps a whole backup file ready, so it can be handed over straight from a tap. Null while it is being made. */
export function useFileBackup() {
  const { backups, real, config } = useCore();
  // Only the data itself, because making one with attached files is slow.
  const { records } = useStore(real).data;
  const hasPassphrase = useStore(backups.hasPassphrase);
  const [prepared, setPrepared] = useState<PreparedBackup | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const canPrepare = hasPassphrase || !backups.isEncrypted;

  useEffect(() => {
    if (!canPrepare) return;
    let isCurrent = true;
    backups.prepare(real).then(
      (next) => { if (isCurrent) { setPrepared(next); setProblem(null); } },
      (error: unknown) => { if (!isCurrent) return; setPrepared(null); setProblem(error instanceof TooManyFilesError ? `${error.message}${config.drive ? ' Google Drive can hold them all.' : ''}` : `The backup couldn’t be made. ${error instanceof UnreadableDataError ? error.message : 'Close and reopen the app, then try again.'}`); },
    );
    return () => { isCurrent = false; };
  }, [backups, real, records, canPrepare, config]);

  return { canPrepare, isReady: prepared !== null, problem, share: () => (prepared ? backups.share(prepared) : Promise.resolve('cancelled' as const)) };
}
