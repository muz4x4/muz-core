import { useId, useRef, useState } from 'react';
import { Button, Dialog, Field, formatMoment, goBack, goInstead, isIsoDate, Note, Page, ScreenHeader, Switch, useData } from '../core';
import { changeItem, deleteItems, formatAmount, readAmount, titleOf, type Item } from './items';
import { UndoButtons } from './ItemsScreen';

/** Every change saves as it is made. `isAlone` is on a phone, where it covers the list. */
export function ItemEditor({ id, item, isAlone }: { id: string; item: Item; isAlone: boolean }) {
  const { store } = useData();
  const [isAsking, setIsAsking] = useState(false);
  /** What is in a box that can't be saved as it stands, such as half an amount. Null shows the saved value. */
  const [amount, setAmount] = useState<string | null>(null);
  const [isDateMissing, setIsDateMissing] = useState(false);
  const [visit, setVisit] = useState(0);
  const hasJustEntered = useRef(false);
  const editor = useId();
  const isAmountWrong = amount !== null && readAmount(amount) === null;

  /** Letters typed in one visit to a box are undone together. */
  const save = (change: Partial<Omit<Item, 'savedAt'>>, field?: string) =>
    void store.edit((records) => changeItem(records, id, change, Date.now()), field && `${editor} ${id} ${field} ${visit}`);
  const leave = () => {
    setVisit(visit + 1);
    if (!isAmountWrong) setAmount(null);
  };

  async function remove(): Promise<void> {
    setIsAsking(false);
    if ((await store.edit((records) => deleteItems(records, new Set([id])))) !== null) return;
    if (isAlone) goBack();
    else goInstead('');
  }

  return (
    <>
      <ScreenHeader title={isAlone ? 'Edit item' : titleOf(item)} onBack={isAlone ? goBack : undefined}>{isAlone && <UndoButtons store={store} />}</ScreenHeader>
      <Page>
        <Field label="Title" data-saves autoCorrect="on" spellCheck value={item.title} placeholder="What is it?" onBlur={leave} onChange={(event) => save({ title: event.target.value }, 'title')} />
        <Field
          label="Amount" data-saves={isAmountWrong ? undefined : true} inputMode="decimal" value={amount ?? formatAmount(item.amount)} onBlur={leave}
          onFocus={(event) => { hasJustEntered.current = true; event.target.select(); }}
          // Safari puts the cursor where the tap was once the tap is over, so the first one selects again after that.
          onClick={({ currentTarget: box }) => {
            const before = box.value;
            if (hasJustEntered.current) setTimeout(() => { if (box.value === before) box.select(); });
            hasJustEntered.current = false;
          }}
          problem={isAmountWrong ? 'That isn’t an amount, so it isn’t saved. Try something like 42.50.' : undefined}
          onChange={(event) => {
            const typed = event.target.value;
            setAmount(typed);
            const next = readAmount(typed);
            if (next !== null) save({ amount: next }, 'amount');
          }}
        />
        <Field
          label="Date" type="date" data-saves value={item.date} onBlur={() => { leave(); setIsDateMissing(false); }} problem={isDateMissing ? 'Every item needs a date, so the last one was kept.' : undefined}
          onChange={(event) => {
            const isDate = isIsoDate(event.target.value);
            setIsDateMissing(!isDate);
            if (isDate) save({ date: event.target.value }, 'date');
          }}
        />
        <Switch label="Done" isOn={item.isDone} onChange={(isDone) => save({ isDone })} />
        <Note>Saved {formatMoment(item.savedAt)}. Every change saves by itself.</Note>
        <Button look="warn" onClick={() => setIsAsking(true)}>Delete item</Button>
      </Page>
      {isAsking && (
        <Dialog label="Delete this item?">
          <p>{titleOf(item)} will go from this device. You can undo it until you close the app.</p>
          <Button look="danger" onClick={() => void remove()}>Delete</Button>
          <Button look="link" onClick={() => setIsAsking(false)}>Cancel</Button>
        </Dialog>
      )}
    </>
  );
}
