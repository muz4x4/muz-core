/** `0.2.0` or, for a test version, `0.2.0-t7`, which is newer than `0.2.0` and older than `0.2.1`. */
const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-t(\d+))?$/;

/** Above zero if the first is newer. A number it can't read counts as the oldest. */
export function compareVersions(one: string, other: string): number {
  const [left, right] = [partsOf(one), partsOf(other)];
  return left.map((part, place) => part - (right[place] ?? 0)).find((difference) => difference !== 0) ?? 0;
}

export const isNewer = (one: string, other: string): boolean => compareVersions(one, other) > 0;

function partsOf(version: string): number[] {
  const parts = VERSION.exec(version)?.slice(1);
  return parts ? parts.map((part) => Number(part ?? 0)) : [-1, -1, -1, -1];
}
