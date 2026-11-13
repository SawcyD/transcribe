import { describe, expect, it } from "vitest";
import { diverge, parseArray, parseTarget, workedSteps } from "./binarySearch";

const NUMS = [2, 5, 8, 12, 16, 23, 38];

describe("workedSteps", () => {
  it("finds 23 at index 5 in two steps, as in the mockup", () => {
    const steps = workedSteps(NUMS, 23);
    expect(steps.map(({ low, high, mid }) => [low, high, mid])).toEqual([
      [0, 6, 3],
      [4, 6, 5],
    ]);
    expect(steps[0].note).toBe("12 < 23 → low = 4");
    expect(steps[1].note).toBe("23 = 23 → return 5");
    expect(steps[1].result).toBe(5);
    expect(steps[1].discarded).toEqual([[0, 3]]);
    expect(steps[0].discarded).toEqual([]);
  });

  it("returns -1 for a missing target after the range empties", () => {
    const steps = workedSteps(NUMS, 40);
    expect(steps.map(({ low, high, mid }) => [low, high, mid])).toEqual([
      [0, 6, 3],
      [4, 6, 5],
      [6, 6, 6],
    ]);
    expect(steps[2].note).toBe("38 < 40 → low = 7");
    expect(steps[2].result).toBe(-1);
  });

  it("moves high when the middle is too large, and handles one item and the ends", () => {
    expect(workedSteps(NUMS, 5)[0].note).toBe("12 > 5 → high = 2");
    expect(workedSteps([7], 7).map((step) => step.result)).toEqual([0]);
    expect(workedSteps(NUMS, 2).at(-1)?.result).toBe(0);
    expect(workedSteps(NUMS, 38).at(-1)?.result).toBe(6);
    expect(workedSteps([], 3)).toEqual([]);
  });
});

describe("diverge", () => {
  const worked = workedSteps(NUMS, 23);
  it("finds the first step where the learner's code differs", () => {
    // Bug: low = mid instead of mid + 1, so step 2 starts from low = 3.
    expect(diverge(worked, [{ low: 0, high: 6, mid: 3 }, { low: 3, high: 6, mid: 4 }, { low: 4, high: 6, mid: 5 }])).toBe(1);
    expect(diverge(worked, [{ low: 0, high: 6, mid: 3 }, { low: 4, high: 6, mid: 5 }])).toBeNull();
    expect(diverge(worked, [{ low: 0, high: 6, mid: 3 }])).toBe(1);
    expect(diverge(worked, [{ low: 0, high: 7, mid: 3 }])).toBe(0);
  });
});

describe("inputs", () => {
  it("reads a sorted list of whole numbers, with or without brackets", () => {
    expect(parseArray("[2, 5, 8, 12, 16, 23, 38]")).toEqual({ ok: true, nums: NUMS });
    expect(parseArray(" -4,  0 ,9 ")).toEqual({ ok: true, nums: [-4, 0, 9] });
    expect(parseArray("1, 2, 2, 3")).toEqual({ ok: true, nums: [1, 2, 2, 3] });
  });

  it("explains what's wrong otherwise", () => {
    expect(parseArray("3, 1, 2")).toEqual({ ok: false, problem: "Binary search needs a sorted list: 1 comes after 3." });
    expect(parseArray("1, two, 3")).toEqual({ ok: false, problem: "“two” isn't a whole number." });
    expect(parseArray("")).toEqual({ ok: false, problem: "Enter 1 to 16 numbers, like 2, 5, 8, 12." });
    expect(parseArray(Array.from({ length: 17 }, (_, n) => n).join(","))).toEqual({ ok: false, problem: "Enter 1 to 16 numbers, like 2, 5, 8, 12." });
    expect(parseTarget("23")).toEqual({ ok: true, target: 23 });
    expect(parseTarget("2.5")).toEqual({ ok: false, problem: "The target must be a whole number." });
  });
});
