import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createChecksum } from './checksum';
import { filesIn, possibleFilesIn } from './files';

const sumOf = (parts: Uint8Array[]) => {
  const sum = createChecksum();
  for (const part of parts) sum.add(part);
  return sum.end();
};

describe('a checksum made a piece at a time', () => {
  it('agrees with another maker’s SHA-256 at every length around a block', () => {
    for (let length = 0; length < 200; length += 1) {
      const bytes = randomBytes(length);
      expect(sumOf([bytes])).toBe(createHash('sha256').update(bytes).digest('hex'));
    }
  });
  it('is the same however the pieces are cut', () => {
    const bytes = randomBytes(100_003);
    const cuts = [0, 1, 63, 64, 65, 200, 4096, 70_001, bytes.length];
    expect(sumOf(cuts.slice(1).map((cut, i) => bytes.subarray(cuts[i], cut)))).toBe(createHash('sha256').update(bytes).digest('hex'));
  });
});

describe('finding attached files', () => {
  const ref = { file: 'a1'.repeat(32), name: 'receipt.pdf', type: 'application/pdf', size: 12 };
  it('finds one anywhere in a record, once', () => {
    const records = { items: { one: { title: 'Made up', file: ref }, two: { pages: [{ scan: { ...ref, name: 'the same.pdf' } }] }, three: { file: null } } };
    expect([...filesIn(records).values()]).toEqual([ref]);
  });
  it('takes a draft’s text into account when clearing out', () => {
    expect(possibleFilesIn({ values: { file: JSON.stringify(ref) } })).toEqual(new Set([ref.file]));
    expect(possibleFilesIn(undefined).size).toBe(0);
  });
});
