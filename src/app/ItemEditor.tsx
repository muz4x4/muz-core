import { useRef, useState } from 'react';
import { AskToSave, AttachedFileBox, Button, Dialog, Field, formatMoment, goBack, goInstead, localDate, Message, Note, Page, ScreenHeader, Switch, useData, useStore, useWorkspace } from '../core';
import styles from './items.module.css';
import { amountProblem, dateProblem, deleteItems, fileOf, formatAmount, formOf, readAmount, readForm, saveItem, titleOf, type Item, type ItemForm } from './items';

const NEW: Omit<ItemForm, 'date'> = { title: '', amount: formatAmount(0), isDone: false, file: '' };

/** What is typed is a draft until it is saved. `item` is null for a new one. `isAlone` is on a phone, where it covers the list. */
export function ItemEditor({ id, item, isAlone }: { id: string; item: Item | null; isAlone: boolean }) {
  const { store } = useData();
  const { draft: drafts } = useWorkspace();
  const draft = useStore(drafts);
  const [today] = useState(() => localDate(Date.now()));
  const [isAsking, setIsAsking] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const hasJustEntered = useRef(false);
  const saved: ItemForm = item ? formOf(item) : { ...NEW, date: today };
  const typed: Partial<ItemForm> = draft?.id === id ? draft.values : {};
  const form = { ...saved, ...typed };

  /** Only what differs is kept, so a box put back as it was has nothing to save. */
  function change(next: Partial<ItemForm>): void {
    const values = Object.fromEntries(Object.entries({ ...typed, ...next }).filter(([field, value]) => value !== saved[field as keyof ItemForm]));
    const name = (next.title ?? form.title).trim() || (item ? titleOf(item) : 'New item');
    drafts.keep(Object.keys(values).length > 0 ? { id, kind: 'items', name, canSave: readForm(values) !== null, values } : null);
  }
  function tidyAmount(): void {
    const amount = readAmount(form.amount);
    if (typed.amount !== undefined && amount !== null) change({ amount: formatAmount(amount) });
  }

  /** False if it can't be saved. The box, or the message about the save that failed, says why. */
  async function save(): Promise<boolean> {
    const fields = readForm(item ? typed : form);
    if (!fields || isSaving) return false;
    setIsSaving(true);
    const problem = await store.edit((records) => saveItem(records, id, fields, Date.now()));
    setIsSaving(false);
    if (problem !== null) return false;
    // Anything typed while it was saving is still to be saved.
    if (drafts.get() === draft) drafts.keep(null);
    return true;
  }
  async function saveAndGo(form: HTMLFormElement): Promise<void> {
    const from = location.hash;
    // What is wrong with it is said beside the box, which may be out of sight.
    if (!(await save())) return form.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
    // The user may have gone somewhere else while it saved.
    if (location.hash !== from) return;
    if (isAlone) goBack();
    else goInstead('item', id);
  }
  async function remove(): Promise<void> {
    setIsAsking(false);
    drafts.keep(null);
    if ((await store.edit((records) => deleteItems(records, new Set([id])))) !== null) return;
    if (isAlone) goBack();
    else goInstead('');
  }

  return (
    <form onSubmit={(event) => { event.preventDefault(); void saveAndGo(event.currentTarget); }}>
      <ScreenHeader title={item ? (isAlone ? 'Edit item' : titleOf(item)) : 'New item'} onBack={isAlone || !item ? goBack : undefined}>
        <button type="submit" className={styles.save} disabled={!draft || isSaving}>{isSaving ? 'Saving…' : 'Save'}</button>
      </ScreenHeader>
      <Page>
        {draft && drafts.isFromBefore() && <Message tone="warning">You typed this before the app closed. It isn’t saved yet.</Message>}
        <Field label="Title" data-saves autoCorrect="on" spellCheck value={form.title} placeholder="What is it?" onChange={(event) => change({ title: event.target.value })} />
        <Field
          label="Amount" data-saves inputMode="decimal" value={form.amount} onBlur={tidyAmount} problem={amountProblem(form)}
          onFocus={(event) => { hasJustEntered.current = true; event.target.select(); }}
          // Safari puts the cursor where the tap was once the tap is over, so the first one selects again after that.
          onClick={({ currentTarget: box }) => {
            const before = box.value;
            if (hasJustEntered.current) setTimeout(() => { if (box.value === before) box.select(); });
            hasJustEntered.current = false;
          }}
          onChange={(event) => change({ amount: event.target.value })}
        />
        <Field label="Date" type="date" data-saves value={form.date} problem={dateProblem(form)} onChange={(event) => change({ date: event.target.value })} />
        <Switch label="Done" isOn={form.isDone} onChange={(isDone) => change({ isDone })} />
        <AttachedFileBox file={fileOf(form)} onChange={(file) => change({ file: file ? JSON.stringify(file) : '' })} />
        <Note>{draft ? 'Not saved yet.' : item ? `Saved ${formatMoment(item.savedAt)}.` : 'Fill it in, then tap Save.'}</Note>
        {item && <Button look="warn" onClick={() => setIsAsking(true)}>Delete item</Button>}
      </Page>
      <AskToSave save={save} />
      {item && isAsking && (
        <Dialog label="Delete this item?">
          <p>{titleOf(item)} will go from this device. You can undo it until you close the app.</p>
          <Button look="danger" onClick={() => void remove()}>Delete</Button>
          <Button look="link" onClick={() => setIsAsking(false)}>Cancel</Button>
        </Dialog>
      )}
    </form>
  );
}
