import type { LessonPlan } from "./lesson";

/** A lesson as it is saved in its board's file: the plan and where it's at. */
export interface SavedLesson {
  plan: LessonPlan;
  /** The current step, from 1. */
  at: number;
  paused: boolean;
}

export type LessonMove = { type: "next" } | { type: "previous" } | { type: "resume" } | { type: "goto"; step: number } | { type: "pause" } | { type: "unpause" };

export const NO_LESSON = "There's no lesson on this board. Start one with start_whiteboard_lesson.";

/** What Flow is told about the current step. Its prompt relies on this wording. */
export function stepReply(lesson: SavedLesson): string {
  const total = lesson.plan.steps.length;
  const step = lesson.plan.steps[lesson.at - 1];
  const check = step.check ? ` Then ask this and wait for the answer: ${step.check}` : "";
  const then = lesson.at === total ? " This is the last step: after it, say the lesson is done and offer the quiz." : " When you've said it, call lesson_next.";
  return `Step ${lesson.at} of ${total}: ${step.say}${check}${then}`;
}

const resumeReply = (lesson: SavedLesson) => `You were on s${stepReply(lesson).slice(1)}`;

/** Moves through a lesson. The place only changes when the reply says so. */
export function move(lesson: SavedLesson, action: LessonMove): { lesson: SavedLesson; reply: string } {
  const total = lesson.plan.steps.length;
  const at = (step: number) => {
    const moved = { ...lesson, at: step };
    return { lesson: moved, reply: stepReply(moved) };
  };
  switch (action.type) {
    case "next":
      if (lesson.paused) return { lesson, reply: `The lesson is paused on step ${lesson.at} of ${total}. Wait until the user says to go on.` };
      if (lesson.at >= total) return { lesson, reply: `The lesson is finished (${total} of ${total}). Offer the quiz.` };
      return at(lesson.at + 1);
    case "previous":
      return at(Math.max(1, lesson.at - 1));
    case "goto":
      if (!Number.isInteger(action.step) || action.step < 1 || action.step > total) return { lesson, reply: `There is no step ${action.step}; this lesson has ${total}.` };
      return at(action.step);
    case "resume":
      return { lesson, reply: resumeReply(lesson) };
    case "pause":
      return { lesson: { ...lesson, paused: true }, reply: `Paused on step ${lesson.at} of ${total}.` };
    case "unpause": {
      const going = { ...lesson, paused: false };
      return { lesson: going, reply: resumeReply(going) };
    }
  }
}

const NAME_LENGTH = 60;

/** "Lesson - <title>", made legal for a board name (see VALID_NAME) and unused. */
export function boardName(title: string, taken: string[]): string {
  const words = title
    .replace(/[^\p{L}\p{N} _-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const base = (words ? `Lesson - ${words}` : "Lesson").slice(0, NAME_LENGTH).trim();
  const used = new Set(taken.map((name) => name.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; ; n += 1) {
    const suffix = ` ${n}`;
    const name = `${base.slice(0, NAME_LENGTH - suffix.length).trim()}${suffix}`;
    if (!used.has(name.toLowerCase())) return name;
  }
}
