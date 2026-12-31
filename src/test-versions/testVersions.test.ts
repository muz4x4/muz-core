import { describe, expect, it } from 'vitest';
import { changeFormat, FormatChangeError } from '../core/domain';
import { readTestBuild } from './kinds';
import { planTestBuild } from './plan';
import { testRecord } from './testRecord';
import { checksFor } from './TestVersionScreen';

describe('what a build is called and carries', () => {
  it('counts data changes from what is live, and a release carries on', () => {
    expect(planTestBuild(null, '', '0.2.0', 1)).toEqual({ version: '0.2.0', extra: { testDataChanges: 0 } });
    expect(planTestBuild({ testDataChanges: 2 }, 'Data change that works', '0.2.0', 7)).toEqual({ version: '0.2.0-t7', extra: { testDataChanges: 3, testKind: 'works' } });
    expect(planTestBuild({ testDataChanges: 3 }, 'Plain update', '0.2.0', 8)).toEqual({ version: '0.2.0-t8', extra: { testDataChanges: 3, testKind: 'plain' } });
    expect(planTestBuild({ testDataChanges: 3 }, '', '0.2.1', 9)).toEqual({ version: '0.2.1', extra: { testDataChanges: 3 } });
  });
  it('stops when it can’t tell', () => {
    expect(() => planTestBuild({ version: '0.2.0' }, '', '0.2.1', 1)).toThrow('data changes');
    expect(() => planTestBuild(null, 'Something else', '0.2.0', 1)).toThrow('no kind');
  });
});

describe('the test record', () => {
  const at = (count: number) => ({ formats: { testRecord: count + 1 }, records: { testRecord: { only: { name: 'Test record', changes: count } } } });
  const change = (from: number, to: number, testKind: 'plain' | 'works' | 'fails') => changeFormat(at(from), { testRecord: testRecord({ testDataChanges: to, testKind, slowSeconds: 0 }) });

  it('catches up on every change a device missed', async () => expect(await change(0, 4, 'works')).toEqual(at(4)));
  it('brings its sample of each older format up to date', async () => {
    const kind = testRecord({ testDataChanges: 3, testKind: 'works', slowSeconds: 0 });
    expect(kind.samples).toHaveLength(3);
    for (const [place, sample] of kind.samples.entries()) {
      expect(await changeFormat({ formats: { testRecord: place + 1 }, records: { testRecord: { only: sample } } }, { testRecord: kind })).toEqual(at(3));
    }
  });
  it('fails when it is meant to, and works in the build after', async () => {
    await expect(change(1, 2, 'fails')).rejects.toThrow(FormatChangeError);
    expect(await change(1, 2, 'plain')).toEqual(at(2));
  });
  it('reads what the build put in, and nothing from a normal build', () => {
    expect(readTestBuild({ testDataChanges: 2, testKind: 'slow' })).toEqual({ testDataChanges: 2, testKind: 'slow', slowSeconds: 30 });
    expect(readTestBuild({})).toEqual({ testDataChanges: 0, testKind: null, slowSeconds: 30 });
  });
});

it('says no when a data change didn’t do what it should', () => {
  const lastUpdate = { from: '0.2.0', to: '0.2.0-t1', at: 1, countBefore: 7, countNow: 6, copiedAt: null };
  expect(checksFor({ lastUpdate, failure: null }, 'works').map(({ isRight }) => isRight)).toEqual([null, false, false]);
  expect(checksFor({ lastUpdate, failure: null }, 'fails')[1]?.isRight).toBe(false);
});
