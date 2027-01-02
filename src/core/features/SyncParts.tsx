import { useMemo } from 'react';
import { questionsIn, type Question, type RecordKind, type ReplacedValue, type SyncSaved } from '../domain';
import type { Drive, DriveState, DriveSync, SyncStatus } from '../services';
import { Button, Card, capitalise, formatDate, formatMoment, plural } from '../ui';
import { useCore, useStore } from './hooks';

export interface Syncing {
  sync: DriveSync;
  status: SyncStatus;
  /** Whether the user has turned it on here and not off again, whatever may stop it just now. */
  isOn: boolean;
  /** Only the user can put it right. */
  needsUser: boolean;
  /** No other device has shared anything with this one yet, so nothing can arrive. */
  isAlone: boolean;
  questions: Question[];
  replaced: ReplacedValue[];
}

/** Everything about syncing on this device. Null in an app that doesn't sync, or while Google Drive isn't connected. */
export function useSyncing(drive: Drive): Syncing | null {
  const { real, kinds } = useCore();
  const { isOn: isConnected, sync: status } = useStore(drive.state);
  const place = useStore(real).sync ?? null;
  const kept: SyncSaved | null = place === 'lost' ? null : place;
  const state = kept?.state ?? null;
  const questions = useMemo(() => (state ? questionsIn(state, kinds) : []), [state, kinds]);
  if (!drive.sync || !status || !isConnected) return null;
  const isOn = !['ready', 'off'].includes(status.stage);
  const needsUser = ['lost', 'sign-in', 'account', 'passphrase', 'update', 'problem'].includes(status.stage);
  return { sync: drive.sync, status, isOn, needsUser, isAlone: kept !== null && Object.keys(kept.read).every((id) => kept.former.includes(id)), questions, replaced: state?.replaced ?? [] };
}

const NO_DRIVE = { get: () => null, subscribe: () => () => undefined };
/** For a screen that only has to say so. Also in an app without Google Drive. */
export function useIsSyncOn(): boolean {
  const state = useStore<DriveState | null>(useCore().drive?.state ?? NO_DRIVE);
  return Boolean(state?.isOn && state.sync && !['ready', 'off', 'lost', 'account'].includes(state.sync.stage));
}

/** In a few words, for the sign at the top. */
export function saySync({ status, isOn, needsUser, isAlone, questions }: Syncing): { look: 'good' | 'busy' | 'problem' | 'off'; words: string } {
  // Connecting Google Drive doesn't turn it on, so somebody could wait for changes that never come.
  if (status.isStarting) return { look: 'busy', words: 'Turning on…' };
  if (!isOn) return { look: 'off', words: 'Sync off' };
  if (needsUser) return { look: 'problem', words: 'Needs you' };
  if (questions.length > 0) return { look: 'problem', words: plural(questions.length, 'question') };
  const waiting = status.waiting > 0 ? `, ${plural(status.waiting, 'change')} waiting` : '';
  if (status.stage === 'offline') return { look: 'busy', words: `Offline${waiting}` };
  // Or it would say that everything is synced while the other device was never turned on.
  if (isAlone && status.stage === 'synced') return { look: 'busy', words: 'No other device yet' };
  return status.stage === 'synced' ? { look: 'good', words: 'Synced' } : { look: 'busy', words: `Syncing${waiting}` };
}

const fieldName = (kind: RecordKind | undefined, field: string): string => kind?.fields?.[field]?.name ?? capitalise(field);
function sayValue(kind: RecordKind | undefined, field: string, value: unknown): string {
  const say = kind?.fields?.[field]?.say;
  if (value === undefined || value === null || value === '') return 'nothing';
  if (say) return say(value);
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return formatDate(value);
  return typeof value === 'string' || typeof value === 'number' ? String(value) : 'something else';
}

/** What the user calls it. A deleted one has no name to be found. */
function useNames(): (kind: string, id: string) => string {
  const { real, kinds } = useCore();
  const { records } = useStore(real).data;
  return (kind, id) => {
    const record = records[kind]?.[id];
    return record ? kinds[kind]?.nameOf?.(record) ?? kinds[kind]?.one ?? kind : `A deleted ${(kinds[kind]?.one ?? kind).toLowerCase()}`;
  };
}

/** Two devices gave it different values, and neither had seen the other's. Nothing is lost whichever the user taps. */
export function SyncQuestion({ question, onProblem }: { question: Question; onProblem(problem: string | null): void }) {
  const { kinds, real } = useCore();
  const nameOf = useNames();
  const kind = kinds[question.kind];
  const fields = question.fields.filter((field) => !kind?.fields || Object.hasOwn(kind.fields, field));
  return (
    <Card>
      <div style={{ display: 'grid', gap: 10, overflowWrap: 'anywhere' }}>
        <h3 style={{ fontSize: 17 }}>{nameOf(question.kind, question.id)}</h3>
        <p style={{ color: 'var(--muted)' }}>{fields.map((field) => fieldName(kind, field)).join(', ')}: which is right?</p>
        {question.choices.map((choice, place) => (
          <Button key={`${choice.device} ${choice.at} ${place}`} look="raised" onClick={() => void real.settle(question, choice.values).then(onProblem)}>
            <span>
              {fields.map((field) => sayValue(kind, field, choice.values[field])).join(', ')}
              <span style={{ display: 'block', fontSize: 13, fontWeight: 400, color: 'var(--muted)' }}>{choice.device || 'Another device'}{choice.at > 0 && `, ${formatMoment(choice.at)}`}{place === 0 && '. In use now'}</span>
            </span>
          </Button>
        ))}
      </div>
    </Card>
  );
}

const MOST_SHOWN = 30;
/** Where a later change on another device took the place of an earlier one. */
export function ReplacedList({ replaced }: { replaced: readonly ReplacedValue[] }) {
  const { kinds } = useCore();
  const nameOf = useNames();
  const shown = replaced.filter(({ kind, field }) => field === null || !kinds[kind]?.fields || Object.hasOwn(kinds[kind]?.fields ?? {}, field.split('/')[0] ?? field));
  if (shown.length === 0) return <p style={{ color: 'var(--muted)' }}>Nothing so far.</p>;
  return (
    <ul style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 8, overflowWrap: 'anywhere' }}>
      {shown.slice(0, MOST_SHOWN).map(({ kind, id, field, lost, at, change }) => (
        <li key={`${change} ${kind} ${id} ${field ?? ''}`}>
          <strong>{nameOf(kind, id)}</strong>: {field === null ? 'was deleted on one device, and came back because another had changed it' : `${fieldName(kinds[kind], field).toLowerCase()} was ${sayValue(kinds[kind], field, lost)}`}{at > 0 && `, ${formatMoment(at)}`}
        </li>
      ))}
    </ul>
  );
}
