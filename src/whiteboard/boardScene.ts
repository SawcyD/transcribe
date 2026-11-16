import { LESSON_PREFIX, MARK_PREFIX } from "./lesson";

type Element = { id: string; customData?: Record<string, unknown> };

/** An outline or tag drawn over the board: never saved, never read back. */
export const isMark = (element: Element) => element.customData?.flowMark === true || element.id.startsWith(MARK_PREFIX);
/** A lesson shape or its label (labels get random ids, so they carry customData.lesson). */
export const isLessonShape = (element: Element) => element.customData?.lesson === true || element.id.startsWith(LESSON_PREFIX);

/** The board with a step applied: the user's own shapes kept, lesson shapes and marks replaced. */
export function applyLesson<E extends Element>(current: readonly E[], shapes: readonly E[], marks: readonly E[]): E[] {
  return [...current.filter((element) => !isMark(element) && !isLessonShape(element)), ...shapes, ...marks];
}

export function withoutMarks<E extends Element>(elements: readonly E[]): E[] {
  return elements.filter((element) => !isMark(element));
}
