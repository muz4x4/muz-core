import type { ComponentType } from 'react';
import type { RecordKinds } from '../core/domain';

/** Parts that only some copies have. Muz Core has test versions, and an app started from it has none. */
export interface Extra {
  kinds: RecordKinds;
  /** The name in the address, and in Settings. */
  screen: string;
  title: string;
  Screen: ComponentType;
}

const found = import.meta.glob<{ extra: Extra }>('../test-versions/index.ts', { eager: true });
export const extras: Extra[] = Object.values(found).map(({ extra }) => extra);
