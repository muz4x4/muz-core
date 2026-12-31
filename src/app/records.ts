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
    changes: [],
    samples: [],
    joining: { title: 'later', amount: 'ask', date: 'later', isDone: 'later', savedAt: 'later' },
  },
};
