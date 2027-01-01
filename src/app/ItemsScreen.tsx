import { useState, useSyncExternalStore } from 'react';
import { Button, currentRoute, Dialog, formatDate, go, goInstead, Icon, IconButton, Note, Page, plural, Rows, ScreenHeader, useCore, useData, useIsSyncOn, useMayEdit, useMediaQuery, useStore, useWorkspace, whenFree, type DataStore } from '../core';
import { deleteItems, formatAmount, inOrder, itemsIn, saveItem, titleOf, type Item } from './items';
import styles from './items.module.css';
import { ItemEditor } from './ItemEditor';

/** Room for the list and the chosen item side by side, as on an iPad. */
const WIDE = '(min-width: 744px) and (min-height: 500px)';

export function ItemsScreen({ openId, isAdding }: { openId: string | null; isAdding: boolean }) {
  const { data, store } = useData();
  const isWide = useMediaQuery(WIDE);
  const [selected, setSelected] = useState<ReadonlySet<string> | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const { draft } = useWorkspace();
  const isSynced = useIsSyncOn();
  const mayEdit = useMayEdit();
  // Only which item it is for, so typing never draws the whole list again.
  const draftId = useSyncExternalStore(draft.subscribe, () => draft.get()?.id ?? null);
  const items = inOrder(itemsIn(data.records));
  // Something typed but not saved always shows, also when the app has just opened again.
  const id = draftId ?? openId;
  const found = items.find(([one]) => one === id);
  // Beside the list there is always something open: the first item, until another is tapped.
  const open: [string, Item | null] | undefined = found ?? (id !== null && (draftId || isAdding) ? [id, null] : isWide ? items[0] : undefined);
  const chosen = items.filter(([id]) => selected?.has(id));

  /** Moving from item to item, as beside the list, adds no steps to go back through. */
  const show = (screen: 'item' | 'add', id: string) => (['item', 'add'].includes(currentRoute().screen) ? goInstead(screen, id) : go(screen, id));
  const add = () => show('add', crypto.randomUUID());
  async function remove(): Promise<void> {
    if ((await store.edit((records) => deleteItems(records, new Set(chosen.map(([id]) => id))))) === null) setSelected(null);
    setIsAsking(false);
  }
  function toggle(id: string): void {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    setSelected(next);
  }

  if (open && !isWide) return <ItemEditor key={open[0]} id={open[0]} item={open[1]} isAlone />;
  if (items.length === 0 && !open) return <Empty onAdd={add} />;
  const warning = `${listOf(chosen.map(([, item]) => titleOf(item)))} will go from ${isSynced ? 'all your devices. You can undo it for a short while' : 'this device. You can undo it until you close the app'}.`;
  const heading = `Delete ${plural(chosen.length, 'item')}?`;
  return (
    <div className={styles.split} data-holds={selected ? '' : undefined}>
      <section className={styles.list} aria-label="Items">
        {selected
          ? <ScreenHeader title={`${chosen.length} selected`}><button type="button" className={styles.cancel} onClick={() => setSelected(null)}>Cancel</button></ScreenHeader>
          : !mayEdit ? <ScreenHeader title="Items" /> : <ScreenHeader title="Items"><UndoButtons store={store} /><button type="button" className={styles.select} onClick={() => whenFree(() => setSelected(new Set()))}>Select</button></ScreenHeader>}
        <div className={styles.scroll}>
          <Rows>
            {items.map(([id, item]) => (
              <ItemRow
                key={id} item={item} isOpen={!selected && isWide && id === open?.[0]} isSelected={selected ? selected.has(id) : null} mayEdit={mayEdit}
                onTick={() => (selected ? toggle(id) : void store.edit((records) => saveItem(records, id, { isDone: !item.isDone }, Date.now())))}
                onOpen={() => (selected ? toggle(id) : show('item', id))}
              />
            ))}
          </Rows>
        </div>
        {mayEdit && <div className={styles.action}>
          {selected
            ? <Button look="danger" disabled={chosen.length === 0} onClick={() => (isWide ? void remove() : setIsAsking(true))}>Delete {plural(chosen.length, 'item')}</Button>
            : <><FinishSetup /><Button icon="add" onClick={add}>Add item</Button></>}
        </div>}
      </section>
      {isWide && (
        <section className={styles.detail} aria-label={selected ? 'What will be deleted' : 'The chosen item'}>
          {selected ? <><ScreenHeader title={chosen.length > 0 ? heading : 'Choose what to delete'} /><Page>{chosen.length > 0 && <Note>{warning}</Note>}</Page></>
            : open && <ItemEditor key={open[0]} id={open[0]} item={open[1]} isAlone={false} />}
        </section>
      )}
      {isAsking && (
        <Dialog label={heading}>
          <p>{warning}</p>
          <Button look="danger" onClick={() => void remove()}>Delete</Button>
          <Button look="link" onClick={() => setIsAsking(false)}>Cancel</Button>
        </Dialog>
      )}
    </div>
  );
}

/** `A, B and C`, in the device's own language. Long lists end in a count. */
function listOf(titles: string[]): string {
  const shown = titles.length > 4 ? [...titles.slice(0, 3), `${titles.length - 3} more`] : titles;
  return new Intl.ListFormat('en-AU').format(shown);
}

function UndoButtons({ store }: { store: DataStore }) {
  const { past, undone } = useStore(store.steps);
  return (
    <>
      <IconButton isFilled icon="undo" label="Undo" disabled={past.length === 0} onClick={() => whenFree(() => void store.undo())} />
      <IconButton isFilled icon="redo" label="Redo" disabled={undone.length === 0} onClick={() => whenFree(() => void store.redo())} />
    </>
  );
}

/** Stays until setup is done. The demo has nothing to set up. */
function FinishSetup() {
  const isSetUp = useStore(useCore().setup) === 'done';
  if (useWorkspace().mode !== 'real' || isSetUp) return null;
  return <Button look="raised" onClick={() => go('setup')}>Finish setup</Button>;
}

function Empty({ onAdd }: { onAdd(): void }) {
  const { store } = useData();
  const { past, undone } = useStore(store.steps);
  const mayEdit = useMayEdit();
  return (
    <div className={styles.list}>
      <ScreenHeader title="Items">{past.length + undone.length > 0 && <UndoButtons store={store} />}</ScreenHeader>
      <div className={styles.empty}>
        <h2>Nothing here yet</h2>
        {mayEdit && <p style={{ color: 'var(--muted)' }}>Add your first item.</p>}
        {mayEdit && <div><Button icon="add" onClick={onAdd}>Add item</Button><FinishSetup /></div>}
      </div>
    </div>
  );
}

interface RowProps {
  item: Item;
  isOpen: boolean;
  /** Null unless items are being selected. */
  isSelected: boolean | null;
  mayEdit: boolean;
  onTick(): void;
  onOpen(): void;
}

function ItemRow({ item, isOpen, isSelected, mayEdit, onTick, onOpen }: RowProps) {
  const title = titleOf(item);
  const isTicked = isSelected ?? item.isDone;
  return (
    <div className={styles.item} data-open={isOpen} data-done={item.isDone}>
      <button type="button" role="checkbox" aria-checked={isTicked} aria-label={isSelected === null ? `${title} is done` : `Select ${title}`} className={styles.tick} disabled={!mayEdit} data-square={isSelected !== null} onClick={onTick}>
        <span>{isTicked && <Icon name="tick" size={16} weight={3.5} />}</span>
      </button>
      <button type="button" className={styles.text} onClick={onOpen}>
        <span><span className={styles.title}>{title}</span><span className={styles.date}>{formatDate(item.date)}</span></span>
        <span className={styles.amount}>{formatAmount(item.amount)}</span>
      </button>
    </div>
  );
}
