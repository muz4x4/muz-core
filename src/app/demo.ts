import type { Records } from '../core/domain';
import type { Items } from './items';

/** Made-up items that fill every screen. The dates stay the same, so pictures of the demo do too. */
export function demo(): Records {
  const savedAt = Date.UTC(2026, 11, 30, 23, 12);
  const items: Items = {
    bike: { title: 'Bike service', amount: 180, date: '2027-01-04', isDone: false, file: null, savedAt },
    stove: { title: 'Camping stove', amount: 89.95, date: '2027-01-09', isDone: false, file: null, savedAt },
    books: { title: 'Library books', amount: 0, date: '2027-01-12', isDone: false, file: null, savedAt },
    hose: { title: 'Garden hose', amount: 42.5, date: '2027-01-15', isDone: false, file: null, savedAt },
    rug: { title: 'Picnic rug', amount: 35, date: '2027-01-23', isDone: false, file: null, savedAt },
    lamp: { title: 'Desk lamp', amount: 64, date: '2026-12-20', isDone: true, file: null, savedAt },
    paint: { title: 'Paint and brushes', amount: 118.4, date: '2026-12-18', isDone: true, file: null, savedAt },
  };
  return { items: items as unknown as Records[string] };
}
