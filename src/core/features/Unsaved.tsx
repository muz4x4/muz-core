import { useEffect, useRef, useState } from 'react';
import { Button, Dialog } from '../ui';
import { useStore, useWorkspace } from './hooks';
import { guardLeaving } from './router';

/** Asks which to keep when something that was typed over has changed meanwhile. Otherwise one of them would go without a word. */
export function AskWhich({ fields, onChoose, onClose }: { fields: readonly { name: string; typed: string; saved: string }[]; onChoose(which: 'typed' | 'saved'): void; onClose(): void }) {
  const list = (which: 'typed' | 'saved') => fields.map((field) => `${field.name}: ${field[which] || 'nothing'}`).join(', ');
  return (
    <Dialog label="This changed while you were typing">
      <p style={{ overflowWrap: 'anywhere' }}>It was saved with something else meanwhile, such as on another device.</p>
      <Button onClick={() => onChoose('typed')}>Keep what I typed<span style={{ display: 'block', fontSize: 14, fontWeight: 400, overflowWrap: 'anywhere' }}>{list('typed')}</span></Button>
      <Button look="raised" onClick={() => onChoose('saved')}>Use the other<span style={{ display: 'block', fontSize: 14, fontWeight: 400, overflowWrap: 'anywhere' }}>{list('saved')}</span></Button>
      <Button look="link" onClick={onClose}>Cancel</Button>
    </Dialog>
  );
}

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
