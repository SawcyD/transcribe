import { describe, expect, it } from "vitest";
import { applyLesson, isMark, withoutMarks } from "./boardScene";
import { outline } from "./lesson";

describe("board scene", () => {
  it("stepping keeps the user's shapes and swaps lesson shapes and marks", () => {
    const mine = { id: "abc" };
    const oldShape = { id: "lesson-nums.0" };
    const oldMark = { id: "flowmark-1", customData: { flowMark: true } };
    const next = applyLesson([mine, oldShape, oldMark], [{ id: "lesson-nums.1" }], [{ id: "flowmark-2", customData: { flowMark: true } }]);
    expect(next.map((element) => element.id)).toEqual(["abc", "lesson-nums.1", "flowmark-2"]);
  });

  it("treats a lesson shape's label (its own element, random id) as part of the lesson", () => {
    const label = { id: "Xy12", customData: { lesson: true } };
    expect(applyLesson([{ id: "mine" }, label], [], []).map((element) => element.id)).toEqual(["mine"]);
  });

  it("never saves marks", () => {
    expect(withoutMarks([{ id: "abc" }, { id: "flowmark-9" }, { id: "x", customData: { flowMark: true } }]).map((element) => element.id)).toEqual(["abc"]);
    expect(isMark({ id: "lesson-a" })).toBe(false);
  });

  it("outlines a group of boxes with an optional label", () => {
    const marks = outline([{ x: 0, y: 0, width: 100, height: 50 }, { x: 120, y: 0, width: 100, height: 50 }], "window");
    const frame = marks.find((element) => element.type === "rectangle")!;
    expect([frame.x, frame.y, frame.width, frame.height]).toEqual([-10, -10, 240, 70]);
    expect(marks.some((element) => element.type === "text" && (element as { text?: string }).text === "window")).toBe(true);
  });
});
