/** One pass of the loop, at the moment mid is set. */
export interface SearchStep {
  low: number;
  high: number;
  mid: number;
  value: number;
  compare: "<" | ">" | "=";
  /** What happens next, like "12 < 23 → low = 4". */
  note: string;
  /** Index ranges already ruled out before this comparison (inclusive). */
  discarded: [number, number][];
  /** On the last step: the index returned, or -1. */
  result?: number;
}

/** Where low, high and mid were in a learner's own run. */
export interface TracedStep {
  low: number;
  high: number;
  mid: number;
}

/** Binary search, recorded a comparison at a time. */
export function workedSteps(nums: number[], target: number): SearchStep[] {
  const steps: SearchStep[] = [];
  let low = 0;
  let high = nums.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const value = nums[mid];
    const discarded: [number, number][] = [];
    if (low > 0) discarded.push([0, low - 1]);
    if (high < nums.length - 1) discarded.push([high + 1, nums.length - 1]);
    if (value === target) {
      steps.push({ low, high, mid, value, compare: "=", note: `${value} = ${target} → return ${mid}`, discarded, result: mid });
      return steps;
    }
    if (value < target) {
      steps.push({ low, high, mid, value, compare: "<", note: `${value} < ${target} → low = ${mid + 1}`, discarded });
      low = mid + 1;
    } else {
      steps.push({ low, high, mid, value, compare: ">", note: `${value} > ${target} → high = ${mid - 1}`, discarded });
      high = mid - 1;
    }
  }
  const last = steps.at(-1);
  if (last) last.result = -1;
  return steps;
}

/** The learner's own run as steps: what each comparison saw and where low/high went next. */
export function tracedSteps(nums: number[], target: number, states: TracedStep[], result: number | null): SearchStep[] {
  return states.map((state, index) => {
    const value = nums[state.mid];
    const compare: SearchStep["compare"] = value === target ? "=" : value < target ? "<" : ">";
    const next = states[index + 1];
    const discarded: [number, number][] = [];
    if (state.low > 0) discarded.push([0, Math.min(state.low, nums.length) - 1]);
    if (state.high < nums.length - 1) discarded.push([Math.max(state.high, -1) + 1, nums.length - 1]);
    const shown = value === undefined ? "?" : String(value);
    let note = `${shown} ${compare} ${target}`;
    if (next) note += compare === "<" ? ` → low = ${next.low}` : compare === ">" ? ` → high = ${next.high}` : "";
    else if (result !== null) note += ` → return ${result}`;
    return { ...state, value, compare, note, discarded, ...(next ? {} : { result: result ?? undefined }) };
  });
}

/** The first step (from 0) where the learner's run differs, or null if it matches. */
export function diverge(worked: TracedStep[], traced: TracedStep[]): number | null {
  const shared = Math.min(worked.length, traced.length);
  for (let index = 0; index < shared; index++) {
    const [a, b] = [worked[index], traced[index]];
    if (a.low !== b.low || a.high !== b.high || a.mid !== b.mid) return index;
  }
  return worked.length === traced.length ? null : shared;
}

export type Parsed<T> = ({ ok: true } & T) | { ok: false; problem: string };

const SIZE_PROBLEM = "Enter 1 to 16 numbers, like 2, 5, 8, 12.";

/** "[2, 5, 8]" or "2 5 8" -> sorted whole numbers, or why not. */
export function parseArray(text: string): Parsed<{ nums: number[] }> {
  const parts = text.replace(/[[\]]/g, " ").split(/[\s,]+/).filter(Boolean);
  if (parts.length === 0 || parts.length > 16) return { ok: false, problem: SIZE_PROBLEM };
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^-?\d{1,9}$/.test(part)) return { ok: false, problem: `“${part}” isn't a whole number.` };
    const value = Number(part);
    if (nums.length > 0 && value < nums[nums.length - 1]) return { ok: false, problem: `Binary search needs a sorted list: ${value} comes after ${nums[nums.length - 1]}.` };
    nums.push(value);
  }
  return { ok: true, nums };
}

export function parseTarget(text: string): Parsed<{ target: number }> {
  return /^\s*-?\d{1,9}\s*$/.test(text) ? { ok: true, target: Number(text) } : { ok: false, problem: "The target must be a whole number." };
}
