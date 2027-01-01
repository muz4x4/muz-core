import { useRef, useState } from 'react';
import { AskToSave, AskWhich, AttachedFileBox, Button, capitalise, changedMeanwhile, Dialog, Field, formatDate, formatMoment, goBack, goInstead, localDate, Message, Note, Page, Row, Rows, ScreenHeader, Switch, useData, useIsSyncOn, useMayEdit, useStore, useWorkspace } from '../core';
import styles from './items.module.css';
import { amountProblem, dateProblem, deleteItems, fileOf, formatAmount, formOf, itemsIn, readAmount, readForm, saveItem, titleOf, type Item, type ItemForm } from './items';

const NEW: Omit<ItemForm, 'date'> = { title: '', amount: formatAmount(0), isDone: false, file: '' };

/** What a box holds, in words. */
const sayBox = (field: string, form: ItemForm): string =>
  field === 'file' ? fileOf(form)?.name ?? '' : field === 'date' ? formatDate(form.date) : field === 'isDone' ? (form.isDone ? 'done' : 'not done') : String(form[field as keyof ItemForm]);

/** One item that can only be looked at. */
function ItemView({ item, isAlone }: { item: Item; isAlone: boolean }) {
  const form = formOf(item);
  return (
    <>
      <ScreenHeader title={titleOf(item)} onBack={isAlone ? goBack : undefined} />
      <Page>
        <Rows>{(['amount', 'date', 'isDone'] as const).map((field) => <Row key={field} title={field === 'isDone' ? 'Done' : capitalise(field)} end={<span>{field === 'isDone' ? (item.isDone ? 'Yes' : 'No') : sayBox(field, form)}</span>} />)}</Rows>
        {item.file && <Note>It has an attached file, “{item.file.name}”, which isn’t shown to you.</Note>}
      </Page>
    </>
  );
}

export function ItemEditor(props: { id: string; item: Item | null; isAlone: boolean }) {
  const mayEdit = useMayEdit();
  if (mayEdit) return <Editor {...props} />;
  return props.item && <ItemView item={props.item} isAlone={props.isAlone} />;
}

/** What is typed is a draft until it is saved. `item` is null for a new one. `isAlone` is on a phone, where it covers the list. */
function Editor({ id, item, isAlone }: { id: string; item: Item | null; isAlone: boolean }) {
  const { store } = useData();
  const { draft: drafts } = useWorkspace();
  const draft = useStore(drafts);
  const [today] = useState(() => localDate(Date.now()));
  const [isAsking, setIsAsking] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const hasJustEntered = useRef(false);
  const [clash, setClash] = useState<string[] | null>(null);
  const isSynced = useIsSyncOn();
  const own = draft?.id === id ? draft : null;
  const typed: Partial<ItemForm> = own?.values ?? {};
  /** Deleted on another device while something was typed here. What it held is still in the draft. */
  const isDeleted = !item && own?.from !== undefined;
  const saved: ItemForm = item ? formOf(item) : { ...NEW, date: today, ...own?.from };
  const form = { ...saved, ...typed };

  /** Only what differs is kept, so a box put back as it was has nothing to save. */
  function change(next: Partial<ItemForm>): void {
    const values = Object.fromEntries(Object.entries({ ...typed, ...next }).filter(([field, value]) => value !== saved[field as keyof ItemForm]));
    const name = (next.title ?? form.title).trim() || (item ? titleOf(item) : 'New item');
    const from = own?.from ?? (item ? saved : undefined);
    // One that was deleted elsewhere is nowhere but in the draft.
    drafts.keep(Object.keys(values).length > 0 || isDeleted ? { id, kind: 'items', name, canSave: readForm(values) !== null, values, ...(from && { from }) } : null);
  }
  function tidyAmount(): void {
    const amount = readAmount(form.amount);
    if (typed.amount !== undefined && amount !== null) change({ amount: formatAmount(amount) });
  }

  /** False if it can't be saved. The box, or the message about the save that failed, says why. */
  async function save(): Promise<boolean> {
    const fields = readForm(item ? typed : form);
    if (!fields || isSaving) return false;
    const amount = typed.amount === undefined ? null : readAmount(typed.amount);
    const changed = item && own ? changedMeanwhile({ ...own, values: { ...own.values, ...(amount !== null && { amount: formatAmount(amount) }) } }, saved) : [];
    if (changed.length > 0) {
      setClash(changed);
      return false;
    }
    return write(fields);
  }
  async function write(fields: Partial<Item>): Promise<boolean> {
    setIsSaving(true);
    const problem = await store.edit((records) => saveItem(records, id, fields, Date.now()));
    setIsSaving(false);
    if (problem !== null) return false;
    // Anything typed while it was saving is still to be saved.
    const latest = drafts.get();
    const now = itemsIn(store.get().data.records)[id];
    if (latest === draft) drafts.keep(null);
    // And it was typed over what has just been saved.
    else if (latest?.id === id && now) drafts.keep({ ...latest, from: formOf(now) });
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
  /** The other value wins only in the boxes that it was about. */
  async function choose(which: 'typed' | 'saved'): Promise<void> {
    setClash(null);
    const values = Object.fromEntries(Object.entries(typed).filter(([field]) => which === 'typed' || !clash?.includes(field)));
    const fields = readForm(values);
    // Something else still needs fixing, so it stays open, and this isn't asked about again.
    if (!fields || Object.keys(values).length === 0) return drafts.keep(own && Object.keys(values).length > 0 ? { ...own, values, from: saved } : null);
    if ((await write(fields)) && isAlone) goBack();
  }
  async function remove(): Promise<void> {
    const from = location.hash;
    setIsAsking(false);
    drafts.keep(null);
    if ((await store.edit((records) => deleteItems(records, new Set([id])))) !== null) return;
    // As after a save.
    if (location.hash !== from) return;
    if (isAlone) goBack();
    else goInstead('');
  }

  return (
    <form onSubmit={(event) => { event.preventDefault(); void saveAndGo(event.currentTarget); }}>
      <ScreenHeader title={item ? (isAlone ? 'Edit item' : titleOf(item)) : isDeleted ? 'Deleted item' : 'New item'} onBack={isAlone || !item ? goBack : undefined}>
        <button type="submit" className={styles.save} disabled={!draft || isSaving}>{isSaving ? 'Saving…' : 'Save'}</button>
      </ScreenHeader>
      <Page>
        {draft && drafts.isFromBefore() && <Message tone="warning">You typed this before the app closed. It isn’t saved yet.</Message>}
        {isDeleted && <><Message tone="warning"><strong>This item was deleted on another device.</strong> Save brings it back with what you’ve typed.</Message><Button look="warn" onClick={() => { drafts.keep(null); goBack(); }}>Leave it deleted</Button></>}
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
      {clash && item && <AskWhich fields={clash.map((field) => ({ name: field === 'isDone' ? 'Done' : capitalise(field), typed: sayBox(field, form), saved: sayBox(field, saved) }))} onChoose={(which) => void choose(which)} onClose={() => setClash(null)} />}
      {item && isAsking && (
        <Dialog label="Delete this item?">
          <p>{titleOf(item)} will go from {isSynced ? 'all your devices. You can undo it for a short while' : 'this device. You can undo it until you close the app'}.</p>
          <Button look="danger" onClick={() => void remove()}>Delete</Button>
          <Button look="link" onClick={() => setIsAsking(false)}>Cancel</Button>
        </Dialog>
      )}
    </form>
  );
}
