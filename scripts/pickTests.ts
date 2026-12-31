/** Changes that can't touch saved data, backup, updating or security. Anything not listed gets the full tests. */
const SMALL = [/^src\/app\/.*(?:\.css|Screen\.tsx|Welcome\.tsx)$/, /^docs\//, /^e2e\/[^/]+$/, /^[^/]+\.md$/, /\.test\.tsx?$/, /^package(?:-lock)?\.json$/];
const VERSION_LINE = /^[+-]\s*"version": "\d+\.\d+\.\d+",?$/;

/** `packageChanges` is the difference in package.json and its lock file. A new version number alone is small. */
export function needsFullTests(files: readonly string[], packageChanges: string): boolean {
  const changedLines = packageChanges.split('\n').filter((line) => /^[+-](?![+-]{2} )/.test(line));
  // The app's own number is the only version in package.json, and comes twice in the lock file, each time as one line out and one in.
  const isOnlyVersion = changedLines.every((line) => VERSION_LINE.test(line)) && changedLines.length <= 6;
  return files.some((file) => !SMALL.some((pattern) => pattern.test(file))) || !isOnlyVersion;
}
