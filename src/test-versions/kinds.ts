/** The kinds of test version, by the name that the workflow on GitHub offers. Used by the build too, so nothing here may need a browser. */
export const TEST_KINDS = {
  'Plain update': 'plain',
  'Data change that works': 'works',
  'Data change that fails': 'fails',
  'Slow data change': 'slow',
} as const;
export type TestKind = (typeof TEST_KINDS)[keyof typeof TEST_KINDS];

/** What a build publishes in `version.json` and carries inside it. */
export interface TestBuild {
  /** How many test data changes there have been. Every build after one must know them all, or it couldn't open the data. */
  testDataChanges: number;
  /** Null in a normal release. */
  testKind: TestKind | null;
  slowSeconds: number;
}

export const kindName = (kind: TestKind): string => Object.entries(TEST_KINDS).find(([, value]) => value === kind)?.[0] ?? kind;

export function readTestBuild(value: Record<string, unknown>): TestBuild {
  const { testDataChanges, testKind, slowSeconds } = value;
  return {
    testDataChanges: isCount(testDataChanges) ? testDataChanges : 0,
    testKind: Object.values(TEST_KINDS).find((kind) => kind === testKind) ?? null,
    slowSeconds: isCount(slowSeconds) ? slowSeconds : 30,
  };
}

export const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;
