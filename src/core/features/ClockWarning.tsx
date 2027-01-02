import { useState } from 'react';
import { clockSteps, deviceKindHere, sayClockError } from '../domain';
import type { Clock, ClockState } from '../services';
import { Button, Card } from '../ui';
import { useCore, useStore } from './hooks';

const RIGHT: ClockState = { by: 0, isHidden: false };
const NO_CLOCK = { get: () => RIGHT, subscribe: () => () => undefined };
/** Always right in an app that doesn't sync, because nothing there depends on it. */
export const useClock = (): ClockState => useStore(useCore().clock?.state ?? NO_CLOCK);

/** Nothing while the clock is right, or can't be checked. It goes by itself once the clock is right. */
export function ClockWarning() {
  const { clock } = useCore();
  const { by } = useClock();
  return clock && by !== 0 && <Wrong clock={clock} by={by} />;
}

function Wrong({ clock, by }: { clock: Clock; by: number }) {
  const [step, setStep] = useState<'waiting' | 'checking' | 'wrong' | 'unknown'>('waiting');
  async function check(): Promise<void> {
    setStep('checking');
    const answer = await clock.check();
    setStep(answer === 'right' ? 'waiting' : answer);
  }
  return (
    <Card>
      <div role="status" style={{ display: 'grid', gap: 10 }}>
        <h2 style={{ fontSize: 19, color: 'var(--warn)' }}>This device’s clock is {sayClockError(by)}</h2>
        <p>If two of your devices change the same thing, the later change wins. With a wrong clock, that can be the wrong one.</p>
        <p><strong>To fix it:</strong> {clockSteps(deviceKindHere())} If the time looks right, it’s the time zone that’s wrong.</p>
        <p style={{ color: 'var(--muted)' }}>{{ waiting: 'Then come back here. This message goes by itself.', checking: 'Checking…', wrong: 'It’s still wrong.', unknown: 'The app couldn’t check. Try again when you’re online.' }[step]}</p>
        <Button look="raised" disabled={step === 'checking'} onClick={() => void check()}>{step === 'checking' ? 'Checking…' : 'Check again'}</Button>
      </div>
    </Card>
  );
}
