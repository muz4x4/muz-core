import { expect, it } from 'vitest';
import { needsFullTests } from './pickTests';

const VERSION_ONLY = '--- a/package.json\n+++ b/package.json\n-  "version": "0.2.0",\n+  "version": "0.2.1",';

it.each([
  [['docs/spec.md', 'CLAUDE.md'], '', false],
  [['src/app/HelpScreen.tsx', 'package.json'], VERSION_ONLY, false],
  [['src/core/ui/theme.css'], '', true],
  [['src/app/records.ts'], '', true],
  [['e2e/full/updates.spec.ts'], '', true],
  [['.github/workflows/publish.yml'], '', true],
  [['package.json'], `${VERSION_ONLY}\n+    "left-pad": "1.0.0"`, true],
])('%j needs the full tests: %s %s', (files, packageChanges, expected) => {
  expect(needsFullTests(files, packageChanges)).toBe(expected);
});
