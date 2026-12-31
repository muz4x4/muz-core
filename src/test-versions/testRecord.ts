import { FormatChangeError, type FormatChange, type RecordKind, type SavedRecord } from '../core/domain';
import type { TestBuild } from './kinds';

/**
 * A small record beside the real data, for test versions to change. Each data change adds one to its count. Only the
 * newest change can fail or be slow, so whatever comes next works again.
 */
export function testRecord({ testDataChanges, testKind, slowSeconds }: TestBuild): RecordKind {
  const steps = Array.from({ length: testDataChanges }, (_, place): FormatChange => {
    const isNewest = place + 1 === testDataChanges;
    return {
      what: `Test change ${place + 1}`,
      async change(record) {
        if (isNewest && testKind === 'fails') throw new FormatChangeError('This test version is meant to fail, and it did.');
        if (isNewest && testKind === 'slow') await new Promise((resolve) => setTimeout(resolve, slowSeconds * 1_000));
        return { ...record, changes: place + 1 };
      },
    };
  });
  const madeBy = (changes: number): SavedRecord => ({ name: 'Test record', changes });
  return {
    one: 'Test record',
    many: 'Test records',
    isHidden: true,
    problem: ({ changes }) => (changes === testDataChanges ? null : 'has the wrong number of changes'),
    changes: steps,
    samples: steps.map((_, place) => madeBy(place)),
    first: () => ({ only: madeBy(testDataChanges) }),
  };
}
