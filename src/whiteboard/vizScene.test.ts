import { describe, expect, it } from "vitest";
import { workedSteps } from "./binarySearch";
import type { Frame } from "./BinarySearchPanel";
import { frameSkeletons, VIZ_PREFIX } from "./vizScene";

const NUMS = [2, 5, 8, 12, 16, 23, 38];
const frame = (overrides: Partial<Frame> = {}): Frame => ({ nums: NUMS, target: 23, mode: "worked", step: workedSteps(NUMS, 23)[1], divergence: null, error: null, ...overrides });

describe("frameSkeletons", () => {
  it("draws the mockup: cells, greyed discarded cells, mid highlighted, low/mid/high and the result", () => {
    const shapes = frameSkeletons(frame());
    expect(shapes.every((shape) => String(shape.id).startsWith(VIZ_PREFIX))).toBe(true);
    const cells = shapes.filter((shape) => String(shape.id).startsWith(`${VIZ_PREFIX}cell-`));
    expect(cells).toHaveLength(7);
    expect(cells[0]).toMatchObject({ backgroundColor: "#e9ecef" });
    expect(cells[5]).toMatchObject({ backgroundColor: "#d0bfff" });
    expect(cells[4]).toMatchObject({ backgroundColor: "#ffffff" });
    const text = JSON.stringify(shapes);
    for (const label of ["low", "mid", "high", "index = 4", "value = 16", "index = 5", "value = 23", "index = 6", "value = 38", "23 = 23 · Found at index 5"]) expect(text).toContain(label);
  });

  it("a replay's banner names the value at the index the learner's code returned", () => {
    const step = { low: 4, high: 6, mid: 4, value: 16, compare: "<" as const, note: "", discarded: [], result: 5 };
    expect(JSON.stringify(frameSkeletons(frame({ mode: "replay", step })))).toContain("23 = 23 · Found at index 5");
  });

  it("says when the target isn't there, and shows replay errors on the board", () => {
    const missing = workedSteps(NUMS, 40);
    expect(JSON.stringify(frameSkeletons(frame({ target: 40, step: missing[missing.length - 1] })))).toContain("40 isn't in the list · return -1");
    const failed = frameSkeletons(frame({ mode: "replay", step: null, error: "your loop never ended" }));
    expect(JSON.stringify(failed)).toContain("your loop never ended");
    expect(frameSkeletons(frame({ step: null, nums: [] }))).toEqual([]);
  });
});
