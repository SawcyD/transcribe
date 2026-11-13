import { getCurrentWindow } from "@tauri-apps/api/window";
import { Check, ExternalLink, X } from "lucide-react";
import { useEffect, useState } from "react";
import { FlowLab } from "./FlowLab";
import { events, isTauri, native, type LabRun, type LearningAttempt, type LearningQuiz, type LearningStep, type LearningStore, type ScenarioKind } from "../lib/native";

/** Same rubric and pass mark as learning.rs. */
const RUBRIC: Record<ScenarioKind, string[]> = {
  troubleshooting: ["Asked clarifying questions", "Worked in a logical order", "Reached a fix or sensible escalation", "Communicated clearly"],
  applying: ["Understood the problem", "Chose a fitting approach", "Explained trade-offs", "Walked through it correctly"],
};
const PASS_PERCENT = 75;

/** Rounded like learning.rs's `percent`. */
function percent(attempt: LearningAttempt): number {
  const points = attempt.scores.reduce((sum, score) => sum + Math.min(score.points, 3), 0);
  return Math.floor((points * 100 + 6) / 12);
}

function best(step: LearningStep): number | null {
  return step.attempts.length ? Math.max(...step.attempts.map(percent)) : null;
}

/** Like labs.rs's `percent`. */
function runPercent(run: LabRun): number {
  return run.total ? Math.floor((Math.min(run.passed, run.total) * 100 + Math.floor(run.total / 2)) / run.total) : 0;
}

function labBest(step: LearningStep): number | null {
  const graded = (step.labs ?? []).flatMap((lab) => lab.runs).filter((run) => run.graded);
  return graded.length ? Math.max(...graded.map(runPercent)) : null;
}

/** A step passes with a good scenario or a good lab grade, as in learning.rs. */
function status(step: LearningStep): "not started" | "practising" | "passed" {
  const scores = [best(step), labBest(step)].filter((score): score is number => score !== null);
  const score = scores.length ? Math.max(...scores) : null;
  return score === null ? "not started" : score >= PASS_PERCENT ? "passed" : "practising";
}

const LETTERS = ["A", "B", "C", "D"];

function rightCount(quiz: LearningQuiz): number {
  return quiz.questions.filter((question) => question.chosen !== null && question.chosen === question.answer).length;
}

/** What the window does when the user answers; the real app calls the backend. */
export interface LearningActions {
  answer: (topic: string, step: number, question: number, choice: number) => Promise<void>;
  /** Resolves true when Flow heard it in a live call. */
  explain: (topic: string, step: number, answer: string) => Promise<boolean>;
  image: (url: string) => Promise<string>;
  openLab: (topic: string, step: number) => Promise<void>;
}

const nativeActions: LearningActions = {
  answer: native.learningAnswer,
  explain: native.learningExplain,
  image: native.learningImage,
  openLab: native.learningOpenLab,
};

/** A lesson picture, fetched as a data URL (the window can't load web images). */
function LessonImage({ url, load }: { url: string; load: LearningActions["image"] }) {
  const [data, setData] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    load(url)
      .then((value) => live && setData(value))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [url, load]);
  let host = url;
  try {
    host = new URL(url).hostname;
  } catch {
    // keep the raw address
  }
  return (
    <figure className="learning__figure">
      {data ? <img src={data} alt="" /> : <div className="learning__figure-wait" aria-hidden />}
      <figcaption>{host}</figcaption>
    </figure>
  );
}

const OWN_KNOWLEDGE = "From Flow's own knowledge: the source page couldn't be read.";

function QuizPanel({ topic, step, quiz, actions }: { topic: string; step: number; quiz: LearningQuiz; actions: LearningActions }) {
  const [draft, setDraft] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const answered = quiz.questions.filter((question) => question.chosen !== null).length;
  const send = () => {
    const text = draft.trim();
    if (!text) return;
    actions
      .explain(topic, step, text)
      .then((heard) => setSent(heard ? "Sent to Flow." : "Saved. Flow grades this when you're in a call."))
      .catch((cause: unknown) => setSent(String(cause instanceof Error ? cause.message : cause)));
  };
  return (
    <section className="learning__card" aria-label="Quiz">
      <h2>
        Quiz · {answered}/{quiz.questions.length} answered · {rightCount(quiz)} right
      </h2>
      {!quiz.fromSource && <p className="learning__rubric">{OWN_KNOWLEDGE}</p>}
      <ol className="learning__questions">
        {quiz.questions.map((question, index) => {
          const done = question.chosen !== null;
          return (
            <li key={index}>
              <div role="group" aria-label={`Question ${index + 1}`} className="learning__question">
                <p>{question.prompt}</p>
                <div className="learning__options">
                  {question.options.map((option, choice) => {
                    const result = !done ? undefined : choice === question.chosen ? (choice === question.answer ? "right" : "wrong") : choice === question.answer ? "key" : undefined;
                    return (
                      <button
                        key={choice}
                        type="button"
                        className="learning__option"
                        data-result={result}
                        disabled={done}
                        onClick={() => void actions.answer(topic, step, index + 1, choice).catch(() => undefined)}
                      >
                        {LETTERS[choice]}. {option}
                      </button>
                    );
                  })}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="learning__explain">
        <label htmlFor="learning-explain">{quiz.explain.prompt}</label>
        {quiz.explain.points !== null ? (
          <>
            <p className="learning__brief">{quiz.explain.answer}</p>
            <p className="learning__feedback">
              <span className="learning__points">Explain {quiz.explain.points}/3</span> {quiz.explain.note}
            </p>
          </>
        ) : (
          <>
            {quiz.explain.answer && <p className="learning__rubric">Your answer: {quiz.explain.answer} (waiting for Flow's grade)</p>}
            <textarea id="learning-explain" className="learning__answer" rows={3} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Type it, or just say it to Flow." />
            <button type="button" className="learning__send" onClick={send} disabled={!draft.trim()}>
              Send
            </button>
            {sent && <p className="learning__rubric">{sent}</p>}
          </>
        )}
      </div>
    </section>
  );
}

function LabCard({ topic, step, lab, actions }: { topic: string; step: number; lab: NonNullable<LearningStep["labs"]>[number]; actions: LearningActions }) {
  const last = lab.runs[lab.runs.length - 1];
  const failing = last?.failing ?? [];
  return (
    <section className="learning__card" aria-label="Lab">
      <h2>Lab · step {step}</h2>
      <p className="learning__brief">
        <strong>{lab.title}</strong>
      </p>
      <p className="learning__rubric">{lab.story}</p>
      <p className="learning__rubric">Task: {lab.task}</p>
      <div className="learning__lab-actions">
        <button type="button" className="learning__send" onClick={() => void actions.openLab(topic, step).catch(() => undefined)}>
          Open in VS Code
        </button>
        <span className="learning__path" title={lab.folder}>
          {lab.folder.split(/[\\/]/).pop()}
        </span>
      </div>
      {last && (
        <p className="learning__feedback">
          {last.timedOut
            ? "Last run stopped: a loop never ended."
            : last.graded
              ? `Graded ${last.passed}/${last.total} (${runPercent(last)}%)`
              : `Visible tests ${last.passed}/${last.total}`}
          {failing.length > 0 && ` · failing: ${failing.join(", ")}`}
        </p>
      )}
    </section>
  );
}

/** The learning store, kept live as Flow changes it. */
function useLearning(): LearningStore | null {
  const [store, setStore] = useState<LearningStore | null>(null);
  useEffect(() => {
    const load = () => void native.learningRead().then(setStore);
    load();
    const subscription = events.learningChanged(load);
    return () => void subscription.then((unlisten) => unlisten());
  }, []);
  return store;
}

/** The topic's roadmap, the open scenario and the latest grade. Flow drives it by voice. */
export function LearningView({ store, actions = nativeActions }: { store: LearningStore; actions?: LearningActions }) {
  const [open, setOpen] = useState<number | null>(null);
  const topic = store.topics.find((saved) => saved.id === store.active) ?? null;
  const passed = topic?.steps.filter((step) => status(step) === "passed").length ?? 0;
  const latest = topic?.steps
    .flatMap((step, index) => step.attempts.map((attempt) => ({ attempt, step: index + 1 })))
    .sort((a, b) => b.attempt.at.localeCompare(a.attempt.at))[0];
  const focus = topic?.focus ? topic.steps[topic.focus - 1] : undefined;

  return (
    <div className="notes learning">
      <header className="notes__header" data-tauri-drag-region>
        <h1 data-tauri-drag-region>Learning</h1>
        <span className="notes__status" data-tauri-drag-region>
          {topic?.steps.length ? `${passed}/${topic.steps.length} passed` : ""}
        </span>
        {store.topics.length > 0 && (
          <select className="learning__topic" aria-label="Topic" value={topic?.id ?? ""} onChange={(event) => void native.learningSelect(event.target.value)}>
            {!topic && <option value="">Choose a topic</option>}
            {store.topics.map((saved) => (
              <option key={saved.id} value={saved.id}>
                {saved.title}
              </option>
            ))}
          </select>
        )}
        <button type="button" className="notes__close" aria-label="Close learning" onClick={() => isTauri() && void getCurrentWindow().hide()}>
          <X size={15} />
        </button>
      </header>
      <div className="learning__body">
        {store.topics.length === 0 && <p className="jobs__empty">Say “Hey Flow, activate learning mode” and name something to learn, like help desk or data structures.</p>}
        <button type="button" className="flowlab__button flowlab__start" onClick={() => void native.flowlabStart().catch(() => undefined)}>
          Start the binary search lab
        </button>
        {store.topics.length > 0 && !topic && <p className="jobs__empty">Pick a topic, or ask Flow to open one.</p>}
        {topic && (
          <>
            {topic.goal && <p className="learning__goal">{topic.goal}</p>}
            <ol className="jobs__list learning__steps" aria-label="Roadmap">
              {topic.steps.map((step, index) => {
                const score = best(step);
                const state = status(step);
                return (
                  <li key={`${index}-${step.title}`} className={`learning__step learning__step--${state.replace(" ", "-")}`} data-status={state}>
                    <button type="button" className="learning__row" aria-expanded={open === index} onClick={() => setOpen(open === index ? null : index)}>
                      <span className="jobs__tick" aria-hidden>
                        {state === "passed" ? <Check size={13} /> : index + 1}
                      </span>
                      <span className="learning__title">{step.title}</span>
                      {step.lesson?.points.length ? <span className="learning__badge">Lesson ✓</span> : null}
                      {step.quiz && (
                        <span className="learning__badge">
                          Quiz {rightCount(step.quiz)}/{step.quiz.questions.length}
                        </span>
                      )}
                      {labBest(step) !== null && <span className="learning__badge">Lab {labBest(step)}%</span>}
                      {score !== null && <span className="learning__score">{score}%</span>}
                    </button>
                    {open === index && <p className="learning__summary">{step.summary}</p>}
                    <button type="button" className="learning__source" aria-label={`Open source: ${step.sourceTitle}`} title={step.sourceUrl} onClick={() => void native.openLearningSource(step.sourceUrl)}>
                      <ExternalLink size={11} /> {step.sourceTitle}
                    </button>
                  </li>
                );
              })}
            </ol>
            {focus?.lesson && (
              <section className="learning__card" aria-label="Lesson">
                <h2>
                  Lesson · step {topic.focus}: {focus.title}
                </h2>
                {focus.lesson.fromSource ? (
                  <button type="button" className="learning__source learning__based" title={focus.sourceUrl} onClick={() => void native.openLearningSource(focus.sourceUrl)}>
                    <ExternalLink size={11} /> Based on: {focus.sourceTitle}
                  </button>
                ) : (
                  <p className="learning__rubric">{OWN_KNOWLEDGE}</p>
                )}
                {focus.lesson.points.length > 0 ? (
                  <ul className="learning__points-list">
                    {focus.lesson.points.map((point) => (
                      <li key={point}>{point}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="learning__rubric">Flow is reading the page…</p>
                )}
                {focus.lesson.images.map((url) => (
                  <LessonImage key={url} url={url} load={actions.image} />
                ))}
              </section>
            )}
            {focus?.quiz && <QuizPanel key={`${topic.id}-${topic.focus}-${focus.quiz.created}`} topic={topic.id} step={topic.focus ?? 0} quiz={focus.quiz} actions={actions} />}
            {focus?.labs?.length ? (
              focus.labs[focus.labs.length - 1].builtin === "binary-search" ? (
                <FlowLab id={focus.labs[focus.labs.length - 1].id} topic={topic.id} step={topic.focus ?? 0} />
              ) : (
                <LabCard topic={topic.id} step={topic.focus ?? 0} lab={focus.labs[focus.labs.length - 1]} actions={actions} />
              )
            ) : null}
            {topic.scenario && (
              <section className="learning__card" aria-label="Scenario">
                <h2>Scenario · step {topic.scenario.step}</h2>
                <p className="learning__brief">{topic.scenario.brief}</p>
                <p className="learning__rubric">Graded on: {RUBRIC[topic.scenario.kind].join(" · ")}</p>
              </section>
            )}
            {latest && (
              <section className="learning__card" aria-label="Last grade">
                <h2>
                  Last grade · step {latest.step} · {percent(latest.attempt)}%
                </h2>
                <dl className="learning__scores">
                  {latest.attempt.scores.map((score) => (
                    <div key={score.criterion}>
                      <dt>
                        {score.criterion} <span className="learning__points">{score.points}/3</span>
                      </dt>
                      <dd>{score.note}</dd>
                    </div>
                  ))}
                </dl>
                {latest.attempt.feedback && <p className="learning__feedback">{latest.attempt.feedback}</p>}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function Learning() {
  const store = useLearning();
  return store ? <LearningView store={store} /> : null;
}
