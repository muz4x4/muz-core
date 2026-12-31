import { useEffect, useState } from 'react';
import { UnreadableDataError } from '../domain';
import type { PreparedBackup } from '../services';
import { useCore, useStore } from './hooks';

/** Keeps a whole backup file ready, so it can be handed over straight from a tap. Null while it is being made. */
export function useFileBackup() {
  const { backups, real } = useCore();
  const state = useStore(real);
  const hasPassphrase = useStore(backups.hasPassphrase);
  const [prepared, setPrepared] = useState<PreparedBackup | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const canPrepare = hasPassphrase || !backups.isEncrypted;

  useEffect(() => {
    if (!canPrepare) return;
    let isCurrent = true;
    backups.prepare(real).then(
      (next) => { if (isCurrent) setPrepared(next); },
      (error: unknown) => { if (isCurrent) setProblem(`The backup couldn’t be made. ${error instanceof UnreadableDataError ? error.message : 'Close and reopen the app, then try again.'}`); },
    );
    return () => { isCurrent = false; };
  }, [backups, real, state, canPrepare]);

  return { canPrepare, isReady: prepared !== null, problem, share: () => (prepared ? backups.share(prepared) : Promise.resolve('cancelled' as const)) };
}
