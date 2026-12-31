import type { RecordKinds } from '../core/domain';
import { itemProblem, titleOf, type Item } from './items';

/**
 * Every kind of data the app keeps. To change a format, add a step to the end of `changes` and a made-up record in the
 * format before it to `samples`. Never edit or remove a step that has been released.
 */
export const records: RecordKinds = {
  items: {
    one: 'Item',
    many: 'Items',
    nameOf: (record) => titleOf(record as unknown as Item),
    problem: itemProblem,
    // Nothing synced before this one.
    changes: [{ what: 'Give every item a place for an attached file', change: (item) => ({ ...item, file: null }), joinedBy: 'nothing' }],
    samples: [{ title: 'Made-up kettle', amount: 59.95, date: '2026-12-28', isDone: false, savedAt: 1_798_000_000_000 }],
    joining: { title: 'later', amount: 'ask', date: 'later', isDone: 'later', file: 'later', savedAt: 'later' },
  },
};
