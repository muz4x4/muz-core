import { useState } from 'react';
import { isFileRef, isIsoDate, type RecordKind, type SavedRecord } from '../domain';
import { formatDate, formatMoment, Icon, Page, Row, Rows, ScreenHeader } from '../ui';
import { useCore, useStore } from './hooks';

/**
 * Shows saved data in any format, because the app's own screens may not understand the old one. It knows nothing
 * about the app, so it goes by what each value looks like.
 */
export function ViewOnly() {
  const { kinds, real } = useCore();
  const { data } = useStore(real);
  return Object.entries(kinds).filter(([, kind]) => !kind.isHidden).map(([name, kind]) => (
    <div key={name}>
      <ScreenHeader title={kind.many}><span style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--muted)' }}><Icon name="eye" />View only</span></ScreenHeader>
      <Page><KindList kind={kind} records={data.records[name] ?? {}} /></Page>
    </div>
  ));
}

export function KindList({ kind, records }: { kind: RecordKind; records: Record<string, SavedRecord> }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const entries = Object.entries(records);
  if (entries.length === 0) return <p>There are none.</p>;
  return (
    <Rows>
      {entries.map(([id, record]) => {
        const { title, details } = describe(record);
        const isOpen = id === openId;
        return (
          <Row
            key={id} title={title ?? kind.one} onClick={() => setOpenId(isOpen ? null : id)} end={<span />}
            detail={isOpen ? details.map(([label, value]) => <span key={label} style={{ display: 'block' }}>{label}: {value}</span>) : details.slice(0, 3).map(([, value]) => value).join(', ')}
          />
        );
      })}
    </Rows>
  );
}

/** The first plain words are taken as the name. */
export function describe(record: SavedRecord): { title: string | null; details: [string, string][] } {
  const isWords = (value: unknown) => typeof value === 'string' && value !== '' && !isIsoDate(value);
  const named = Object.entries(record).find(([, value]) => isWords(value));
  const details = Object.entries(record).filter(([field]) => field !== named?.[0]).map(([field, value]): [string, string] => [labelOf(field), show(field, value)]);
  return { title: named ? String(named[1]) : null, details };
}

/** The last moment a date can hold. Damaged data may have anything. */
const LATEST = 8.64e15;

/** `savedAt` as `Saved at`. */
const labelOf = (field: string) => (field.charAt(0).toUpperCase() + field.slice(1)).replace(/([a-z])([A-Z])/g, (_, before: string, after: string) => `${before} ${after.toLowerCase()}`);

function show(field: string, value: unknown): string {
  if (isIsoDate(value)) return formatDate(value, 'long');
  if (value === null) return 'None';
  if (isFileRef(value)) return value.name;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return /At$/.test(field) && Math.abs(value) <= LATEST ? formatMoment(value) : value.toLocaleString(undefined, { maximumFractionDigits: 8 });
  return typeof value === 'string' ? value : JSON.stringify(value);
}
