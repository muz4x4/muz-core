import { isRecord } from './savedData';
import { fieldsWith, isNames, plainText } from './syncParts';
import type { FormatChange, JoiningRules, RecordKind, SavedRecord } from './types';

/**
 * Which format changes are safe in an app that syncs. Two devices can each make the same change by themselves, while both
 * hold changes that the other hasn't seen. Every fault found in joining came from steps that regroup fields, or make one
 * field from another that is joined apart from it. So an app's tests refuse those, and what is left is simple.
 */

type Problem = [what: string | undefined, why: string];

/** What is wrong with one of a kind's steps, or null. Uses the kind's made-up sample, which has to have every field. */
export async function stepProblem(kind: RecordKind, place: number): Promise<string | null> {
  const [step, sample] = [kind.changes[place], kind.samples[place]];
  if (!step || !sample) return `${kind.many} has no sample for format ${place + 1}.`;
  const { joinedBy } = step;
  // From before the app synced, so no device holds changes made in that format.
  if (joinedBy === 'nothing') return null;
  if (!joinedBy) return `“${step.what}” must have the joining rules from before it in \`joinedBy\`.`;
  const next = kind.changes[place + 1]?.joinedBy ?? kind;
  const after = next === 'nothing' ? {} : next;
  const make = async (record: SavedRecord) => withoutNothing(await step.change(structuredClone(record)));
  const made = await make(sample);
  // Long enough for a clock to move on.
  await new Promise((resolve) => setTimeout(resolve, 3));
  const again = await make(sample);
  const changing: Problem = [Object.keys(made).find((field) => plainText(made[field]) !== plainText(again[field])), 'makes this field differently each time, so two devices would disagree'];
  const problems = [...fieldProblems(step, sample, made, joinedBy), ...ruleProblems(step, sample, made, joinedBy, after)];
  const [problem] = [...problems, changing, ...(await sourceProblems(step, sample, make, joinedBy, after))].filter(([what]) => what !== undefined);
  return problem ? `“${step.what}” ${problem[1]}: ${problem[0]}.` : null;
}

/** A field with no value is one the record hasn't got. */
const withoutNothing = (record: SavedRecord): SavedRecord => Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined));

/** The old field that one comes from, by its new name or because it kept its name. */
const sourceOf = ({ renamed = {} }: FormatChange, sample: SavedRecord, field: string): string | undefined =>
  Object.hasOwn(renamed, field) ? renamed[field] : Object.hasOwn(sample, field) && !Object.values(renamed).includes(field) ? field : undefined;

/** Whether the step says what became of every field. */
function fieldProblems({ renamed = {}, dropped = [] }: FormatChange, sample: SavedRecord, made: SavedRecord, { joining = {} }: JoiningRules): Problem[] {
  const [has, had] = [(field: string) => Object.hasOwn(made, field), (field: string) => Object.hasOwn(sample, field)];
  const from = Object.values(renamed);
  return [
    [Object.keys(joining).find((field) => !had(field)), 'needs this field in its sample, though it may be optional'],
    [Object.keys(sample).find((field) => !Object.hasOwn(joining, field)), 'has no rule for this field in `joinedBy`'],
    [Object.keys(sample).find((field) => !has(field) && !from.includes(field) && !dropped.includes(field)), 'takes this field away, so it must be in `renamed` or `dropped`'],
    [from.find((old) => !had(old)), 'has this old name in `renamed`, but the sample hasn’t got it'],
    [Object.keys(renamed).find((field) => !has(field)), 'has this new name in `renamed`, but doesn’t make it'],
    [from.find((old) => has(old) && !Object.hasOwn(renamed, old)), 'uses this field in `renamed` and still has one of that name. If it is the same field, put it there under its own name too. If it is a new one, add it in a step of its own'],
    [dropped.find((field) => !had(field) || (has(field) && !Object.hasOwn(renamed, field))), 'has this field in `dropped` and still has one of that name. If it is a new one, add it in a step of its own'],
  ];
}

/** A field keeps its rule for good, and fields that weren't a set never become one. */
function ruleProblems(step: FormatChange, sample: SavedRecord, made: SavedRecord, before: JoiningRules, after: JoiningRules): Problem[] {
  const from = (field: string) => sourceOf(step, sample, field);
  const isApart = (field: string, other: string): boolean => {
    const [one, two] = [from(field), from(other)];
    return one !== undefined && two !== undefined && !fieldsWith(before, one).includes(two);
  };
  const fields = Object.keys(made);
  return [
    [fields.find((field) => from(field) !== undefined && before.joining?.[from(field) ?? ''] !== after.joining?.[field]), 'changes how this field is joined'],
    [fields.find((field) => fieldsWith(after, field).some((other) => isApart(field, other))), 'puts this field in a set with one that it wasn’t with before'],
  ];
}

/**
 * Tries the step with each field changed in turn, to see what is made from what. Each is tried with the other fields as
 * in the sample, and with each of them missing or empty, because a step may use one field only when another isn't there.
 */
async function sourceProblems(step: FormatChange, sample: SavedRecord, make: (record: SavedRecord) => Promise<SavedRecord>, before: JoiningRules, after: JoiningRules): Promise<Problem[]> {
  const tryWith = async (record: SavedRecord): Promise<SavedRecord | null> => {
    try {
      return await make(record);
    } catch {
      return null;
    }
  };
  /** Everything that a field may be made from: what it was, and what belongs with that. */
  const allowed = (field: string): readonly string[] => fieldsWith(after, field).flatMap((one) => fieldsWith(before, sourceOf(step, sample, one) ?? ''));
  const without = (record: SavedRecord, field: string) => Object.fromEntries(Object.entries(record).filter(([other]) => other !== field));
  const fields = Object.keys(sample);
  const problems: Problem[] = [];

  for (const old of fields) {
    const others = fields.filter((field) => field !== old);
    const bases = [sample, { [old]: sample[old] }, ...others.flatMap((field) => [without(sample, field), ...[null, '', 0, ...(step.alsoTry?.[field] ?? [])].map((value) => ({ ...sample, [field]: value }))])];
    // Each group must have one value that the step takes, or nothing was learnt from it.
    const groups = [...othersLike(sample[old]), ...(step.alsoTry?.[old] ? [step.alsoTry[old]] : [])];
    const taken = new Set<number>();
    for (const base of bases) {
      const made = await tryWith(base);
      if (!made) continue;
      const compareWith = (changed: SavedRecord) => {
        const wrong = Object.keys({ ...made, ...changed }).find((field) => plainText(made[field]) !== plainText(changed[field]) && !allowed(field).includes(old));
        problems.push([wrong && `${wrong}, from ${old}`, 'makes this field from one that it isn’t joined with']);
      };
      const gone = await tryWith(without(base, old));
      if (gone) compareWith(gone);
      for (const [place, group] of groups.entries()) for (const value of group) {
        const changed = await tryWith({ ...base, [old]: value });
        if (!changed) continue;
        taken.add(place);
        compareWith(changed);
      }
    }
    const isUntried = step.alsoTry?.[old] ? taken.size === 0 : taken.size < groups.length;
    problems.push([isUntried ? old : undefined, 'fails with every made-up value tried in this field, so give some that work in `alsoTry`']);
  }

  for (const field of Object.keys(after.joining ?? {}).filter((one) => after.joining?.[one] === 'each')) {
    const old = sourceOf(step, sample, field);
    if (old === undefined) continue;
    const names = sample[old];
    problems.push([isNames(names) && names.length > 1 ? undefined : old, 'needs a list of at least two names or ids in its sample']);
    if (!isNames(names)) continue;
    const listFrom = async (list: readonly string[]) => (await tryWith({ ...sample, [old]: list }))?.[field] ?? [];
    const whole = await listFrom(names);
    problems.push([isNames(whole) ? undefined : field, 'has to leave this field a list of names or ids']);
    const oneByOne = (await Promise.all(names.map((name) => listFrom([name])))).flat();
    const isSame = isNames(whole) && plainText([...new Set(oneByOne)].sort()) === plainText([...new Set(whole)].sort()) && plainText(await listFrom([])) === '[]';
    problems.push([isSame ? undefined : field, 'has to change each name in this list by itself']);
  }
  return problems;
}

/** Values near this one, in groups: one for each thing inside it that could be used by itself. */
function othersLike(value: unknown): unknown[][] {
  if (typeof value === 'number') return [[value + 1, 0, -1, -value, value * 1000 + 1].filter((other) => other !== value)];
  if (typeof value === 'boolean') return [[!value]];
  // Another last digit makes another date or time.
  if (typeof value === 'string') return [[`${value}x`, '', value.replace(/\d(?=\D*$)/, (digit) => (digit === '1' ? '2' : '1')), value.replace(/\d\d(?=\D*$)/, '01')].filter((other) => other !== value)];
  if (Array.isArray(value)) return [[value.slice(1), [], [...(value as unknown[]), ...othersLike(value[0]).flat().slice(0, 1)]]];
  if (!isRecord(value)) return [['x', 1]];
  return Object.entries(value).flatMap(([key, inside]) => othersLike(inside).map((group) => group.map((other) => ({ ...value, [key]: other }))));
}
