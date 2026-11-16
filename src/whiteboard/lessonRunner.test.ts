import { describe, expect, it } from "vitest";
import type { LessonPlan } from "./lesson";
import { boardName, move, stepReply, type SavedLesson } from "./lessonRunner";

export const threeSteps: LessonPlan = {
  title: "Trees",
  blocks: [{ id: "nums", type: "array", values: [1, 2] }],
  steps: [{ say: "A" }, { say: "B", check: "Why?" }, { say: "C" }],
};

const lesson = (at = 1, paused = false): SavedLesson => ({ plan: threeSteps, at, paused });

describe("moving through a lesson", () => {
  it("goes on, stops at the end, and never loses its place", () => {
    const second = move(lesson(), { type: "next" });
    expect(second.lesson.at).toBe(2);
    expect(second.reply).toBe("Step 2 of 3: B Then ask this and wait for the answer: Why? When you've said it, call lesson_next.");
    expect(stepReply(lesson(1))).toBe("Step 1 of 3: A When you've said it, call lesson_next.");
    expect(move(lesson(3), { type: "next" })).toEqual({ lesson: lesson(3), reply: "The lesson is finished (3 of 3). Offer the quiz." });
    const resumed = move(lesson(2), { type: "resume" });
    expect(resumed.reply.startsWith("You were on step 2 of 3: B")).toBe(true);
    expect(resumed.lesson.at).toBe(2);
    expect(move(lesson(1), { type: "previous" }).lesson.at).toBe(1);
    expect(move(lesson(3), { type: "previous" }).lesson.at).toBe(2);
    expect(move(lesson(2), { type: "goto", step: 0 }).reply).toBe("There is no step 0; this lesson has 3.");
    expect(move(lesson(2), { type: "goto", step: 9 }).lesson.at).toBe(2);
    expect(move(lesson(2), { type: "goto", step: 1.5 }).lesson.at).toBe(2);
    const last = move(lesson(2), { type: "goto", step: 3 });
    expect(last.lesson.at).toBe(3);
    expect(last.reply).toBe("Step 3 of 3: C This is the last step: after it, say the lesson is done and offer the quiz.");
  });

  it("waits while paused", () => {
    const paused = move(lesson(2), { type: "pause" });
    expect(paused.reply).toBe("Paused on step 2 of 3.");
    expect(move(paused.lesson, { type: "next" }).lesson.at).toBe(2);
    expect(move(paused.lesson, { type: "next" }).reply).toBe("The lesson is paused on step 2 of 3. Wait until the user says to go on.");
    const back = move(paused.lesson, { type: "unpause" });
    expect(back.lesson.paused).toBe(false);
    expect(back.reply.startsWith("You were on step 2 of 3: B")).toBe(true);
  });

  it("always makes a legal, unused board name", () => {
    const VALID = /^[\p{L}\p{N} _-]{1,60}$/u;
    expect(boardName("Binary search trees", [])).toBe("Lesson - Binary search trees");
    expect(boardName("C++: pointers/refs", [])).toBe("Lesson - C pointers refs");
    expect(boardName("x".repeat(90), [])).toMatch(VALID);
    expect(boardName("  ", [])).toBe("Lesson");
    expect(boardName("Trees", ["Lesson - Trees", "Lesson - Trees 2"])).toBe("Lesson - Trees 3");
    expect(boardName("x".repeat(90), [boardName("x".repeat(90), [])])).toMatch(VALID);
  });
});
