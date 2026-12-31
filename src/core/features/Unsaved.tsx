import { useEffect, useRef, useState } from 'react';
import { Button, Dialog } from '../ui';
import { useStore, useWorkspace } from './hooks';
import { guardLeaving } from './router';

/** Asks before the user leaves a record with something unsaved in it. `save` gives false if it couldn't, and the screen says why. */
export function AskToSave({ save }: { save(): Promise<boolean> }) {
  const { draft } = useWorkspace();
  const typed = useStore(draft);
  const [leave, setLeave] = useState<{ go(): void } | null>(null);
  const latest = useRef(save);
  useEffect(() => { latest.current = save; });
  useEffect(() => guardLeaving({ isNeeded: () => draft.get() !== null, ask: (go) => setLeave({ go }), save: () => latest.current() }), [draft]);

  if (!leave || !typed) return null;
  const close = () => setLeave(null);
  return (
    <Dialog label={typed.canSave ? `Save “${typed.name}”?` : `Discard what you typed in “${typed.name}”?`}>
      <p>{typed.canSave ? 'You’ve changed it and haven’t saved it.' : 'It can’t be saved yet, because something in it needs fixing.'}</p>
      {typed.canSave && <Button onClick={() => { close(); void save().then((isSaved) => { if (isSaved) leave.go(); }); }}>Save</Button>}
      <Button look="warn" onClick={() => { close(); draft.keep(null); leave.go(); }}>Discard</Button>
      <Button look="link" onClick={close}>Keep editing</Button>
    </Dialog>
  );
}
