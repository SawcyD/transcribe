import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import type { LessonMove, SavedLesson } from "./lessonRunner";

/** The lesson's place along the bottom of the board, with Previous, Next and Pause. */
export function LessonBar({ lesson, onMove }: { lesson: SavedLesson; onMove: (action: LessonMove) => void }) {
  const total = lesson.plan.steps.length;
  const step = lesson.plan.steps[lesson.at - 1];
  return (
    <section className="lessonbar" aria-label="Lesson">
      <div className="lessonbar__text">
        <span className="lessonbar__title">
          {lesson.plan.title} · Step {lesson.at} of {total}
          {lesson.paused && " · Paused"}
        </span>
        <span className="lessonbar__say">{step?.say}</span>
      </div>
      <div className="lessonbar__actions">
        <button type="button" className="flowlab__button" disabled={lesson.at <= 1} onClick={() => onMove({ type: "previous" })}>
          <ChevronLeft size={14} aria-hidden /> Previous
        </button>
        <button type="button" className="flowlab__button" onClick={() => onMove({ type: lesson.paused ? "unpause" : "pause" })}>
          {lesson.paused ? <Play size={14} aria-hidden /> : <Pause size={14} aria-hidden />} {lesson.paused ? "Resume" : "Pause"}
        </button>
        <button type="button" className="flowlab__button" disabled={lesson.at >= total} onClick={() => onMove({ type: "next" })}>
          Next <ChevronRight size={14} aria-hidden />
        </button>
      </div>
    </section>
  );
}
