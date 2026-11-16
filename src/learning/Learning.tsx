import { getCurrentWindow } from "@tauri-apps/api/window";
import { ArrowRight, Check, ExternalLink, PenLine, X } from "lucide-react";
import { useEffect, useState } from "react";
import { FlowLab, type FlowLabActions } from "./FlowLab";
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

export type Stage = "lesson" | "quiz" | "practice";
const STAGES: Stage[] = ["lesson", "quiz", "practice"];
const STAGE_NAMES: Record<Stage, string> = { lesson: "Lesson", quiz: "Quiz", practice: "Practice" };

/** Where a step stands, or null once passed. Same rule as learning.rs `stage`. */
function stageOf(step: LearningStep): Stage | null {
  if (status(step) === "passed") return null;
  if (step.attempts.length || step.labs?.length) return "practice";
  if (step.quiz) return step.quiz.questions.every((question) => question.chosen !== null) && step.quiz.explain.points !== null ? "practice" : "quiz";
  return step.lesson?.points.length ? "quiz" : "lesson";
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
  /** Shows a step in the window. */
  focus: (topic: string, step: number) => Promise<void>;
  /** Asks Flow for a stage of a step. Resolves true when Flow heard it in a live call. */
  next: (topic: string, step: number, stage: Stage) => Promise<boolean>;
  startBinarySearch: () => Promise<unknown>;
  /** Opens a saved whiteboard board. */
  openBoard: (name: string) => Promise<void>;
}

const nativeActions: LearningActions = {
  answer: native.learningAnswer,
  explain: native.learningExplain,
  image: native.learningImage,
  openLab: native.learningOpenLab,
  focus: native.learningFocus,
  next: native.learningContinue,
  startBinarySearch: native.flowlabStart,
  openBoard: native.openWhiteboardBoard,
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

const BINARY_SEARCH = "binary search";

/** What the Next up card says and does for a step. */
function upNext(step: LearningStep, stage: Stage, scenario: boolean): { line: string; button: string; how: "ask" | "show" | "lab" } {
  if (scenario) return { line: "A scenario is open on this step.", button: "Resume with Flow", how: "ask" };
  if (stage === "lesson") return { line: `Lesson: Flow teaches it from ${step.sourceTitle}.`, button: "Start lesson", how: "ask" };
  if (stage === "quiz") {
    if (!step.quiz) return { line: "Quiz: a few questions on the lesson.", button: "Start quiz", how: "ask" };
    const left = step.quiz.questions.filter((question) => question.chosen === null).length;
    return { line: left ? `Quiz: ${left} question${left === 1 ? "" : "s"} left.` : "Quiz: explain it in your own words.", button: "Go to quiz", how: "show" };
  }
  const lab = step.labs?.[step.labs.length - 1];
  if (lab) return { line: `Lab: ${lab.title}`, button: "Open lab", how: "lab" };
  return { line: "Prove it: a scenario with Flow, graded on a rubric.", button: "Practise", how: "ask" };
}

/** A stage with nothing in it yet, and the button that asks Flow for it. */
function Empty({ label, line, button, onClick }: { label: string; line: string; button: string; onClick: () => void }) {
  return (
    <section className="learning__card learning__empty" aria-label={label}>
      <p className="learning__rubric">{line}</p>
      <button type="button" className="flowlab__button" onClick={onClick}>
        {button}
      </button>
    </section>
  );
}

/**
 * One topic as a path: what's next, the roadmap, and the shown step's lesson,
 * quiz and practice one at a time. Flow drives it by voice; the buttons ask
 * Flow for the same things.
 */
export function LearningView({ store, actions = nativeActions, labActions }: { store: LearningStore; actions?: LearningActions; labActions?: FlowLabActions }) {
  const topic = store.topics.find((saved) => saved.id === store.active) ?? null;
  const [picked, setPicked] = useState<number | null>(null);
  const [tab, setTab] = useState<Stage | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const passed = topic?.steps.filter((step) => status(step) === "passed").length ?? 0;

  // The one next thing: an open scenario, else the first step not passed.
  const scenarioStep = topic?.scenario?.step ?? 0;
  const next = topic ? scenarioStep || topic.steps.findIndex((step) => stageOf(step) !== null) + 1 : 0;
  const nextStep = topic?.steps[next - 1];
  const nextStage: Stage = nextStep && !scenarioStep ? (stageOf(nextStep) ?? "practice") : "practice";

  // The step shown: the one clicked, else where Flow is, else what's next.
  const shown = picked ?? (scenarioStep || topic?.focus || next || 0);
  const step = topic?.steps[shown - 1];
  const stage: Stage = step ? (stageOf(step) ?? "practice") : "practice";
  const view = tab ?? (shown === scenarioStep ? "practice" : stage);

  // Follow Flow when it moves on; a click only holds until then.
  useEffect(() => {
    setPicked(null);
    setTab(null);
    setNote(null);
  }, [topic?.id, topic?.focus, scenarioStep]);
  useEffect(() => setTab(null), [shown, stage]);

  const show = (index: number, at: Stage | null = null) => {
    if (!topic) return;
    setPicked(index);
    setTab(at);
    void actions.focus(topic.id, index).catch(() => undefined);
  };
  const ask = (index: number, at: Stage) => {
    if (!topic) return;
    setPicked(index);
    setTab(at);
    actions
      .next(topic.id, index, at)
      .then((heard) => setNote(heard ? "Asked Flow." : "Flow isn't in a call. Say “Hey Flow, let's keep learning” and it picks up here."))
      .catch((cause: unknown) => setNote(String(cause instanceof Error ? cause.message : cause)));
  };

  const up = nextStep ? upNext(nextStep, nextStage, scenarioStep === next) : null;
  const lab = step?.labs?.length ? step.labs[step.labs.length - 1] : null;
  const latest = step?.attempts.slice().sort((a, b) => b.at.localeCompare(a.at))[0];
  const scenario = topic?.scenario && topic.scenario.step === shown ? topic.scenario : null;
  const hasBuiltin = store.topics.some((saved) => saved.steps.some((item) => item.labs?.some((made) => made.builtin === "binary-search")));
  const onBinarySearch = Boolean(step?.title.toLowerCase().includes(BINARY_SEARCH));
  const tabBadge = (item: LearningStep, at: Stage): string => {
    if (at === "lesson") return item.lesson?.points.length ? " ✓" : "";
    if (at === "quiz") return item.quiz ? ` ${rightCount(item.quiz)}/${item.quiz.questions.length}` : "";
    const score = [best(item), labBest(item)].filter((value): value is number => value !== null);
    return score.length ? ` ${Math.max(...score)}%` : "";
  };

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
        {store.topics.length > 0 && !topic && <p className="jobs__empty">Pick a topic, or ask Flow to open one.</p>}
        {topic && (
          <>
            {topic.goal && <p className="learning__goal">{topic.goal}</p>}
            {topic.steps.length > 0 && (
              <section className="learning__card learning__next" aria-label="Next up">
                {up && nextStep ? (
                  <>
                    <h2>
                      Next up · step {next} of {topic.steps.length}
                    </h2>
                    <p className="learning__brief">
                      <strong>{nextStep.title}</strong>
                    </p>
                    <p className="learning__rubric">{up.line}</p>
                    <button
                      type="button"
                      className="learning__send learning__go"
                      onClick={() => {
                        if (up.how === "ask") ask(next, nextStage);
                        else show(next, nextStage);
                        if (up.how === "lab") void actions.openLab(topic.id, next).catch(() => undefined);
                      }}
                    >
                      {up.button} <ArrowRight size={13} aria-hidden />
                    </button>
                  </>
                ) : (
                  <>
                    <h2>Roadmap done</h2>
                    <p className="learning__rubric">Every step is passed. Ask Flow for a harder scenario on any step, or start a new topic.</p>
                  </>
                )}
                {note && (
                  <p className="learning__rubric learning__note" role="status">
                    {note}
                  </p>
                )}
              </section>
            )}
            <ol className="jobs__list learning__steps" aria-label="Roadmap">
              {topic.steps.map((item, index) => {
                const score = best(item);
                const state = status(item);
                const current = shown === index + 1;
                return (
                  <li key={`${index}-${item.title}`} className={`learning__step learning__step--${state.replace(" ", "-")}`} data-status={state} data-shown={current || undefined}>
                    <button type="button" className="learning__row" aria-expanded={current} onClick={() => show(index + 1)}>
                      <span className="jobs__tick" aria-hidden>
                        {state === "passed" ? <Check size={13} /> : index + 1}
                      </span>
                      <span className="learning__title">{item.title}</span>
                      {item.lesson?.points.length ? <span className="learning__badge">Lesson ✓</span> : null}
                      {item.quiz && (
                        <span className="learning__badge">
                          Quiz {rightCount(item.quiz)}/{item.quiz.questions.length}
                        </span>
                      )}
                      {labBest(item) !== null && <span className="learning__badge">Lab {labBest(item)}%</span>}
                      {score !== null && <span className="learning__score">{score}%</span>}
                    </button>
                    {current && <p className="learning__summary">{item.summary}</p>}
                    <button type="button" className="learning__source" aria-label={`Open source: ${item.sourceTitle}`} title={item.sourceUrl} onClick={() => void native.openLearningSource(item.sourceUrl)}>
                      <ExternalLink size={11} /> {item.sourceTitle}
                    </button>
                  </li>
                );
              })}
            </ol>
            {step && (
              <>
                <div className="learning__tabs" role="tablist" aria-label={`Step ${shown}: ${step.title}`}>
                  {STAGES.map((at) => (
                    <button key={at} type="button" role="tab" aria-selected={view === at} data-current={stageOf(step) === at || undefined} onClick={() => setTab(at)}>
                      {STAGE_NAMES[at]}
                      {tabBadge(step, at)}
                    </button>
                  ))}
                </div>
                {view === "lesson" &&
                  (step.lesson ? (
                    <section className="learning__card" aria-label="Lesson">
                      <h2>
                        Lesson · step {shown}: {step.title}
                      </h2>
                      {step.lesson.fromSource ? (
                        <button type="button" className="learning__source learning__based" title={step.sourceUrl} onClick={() => void native.openLearningSource(step.sourceUrl)}>
                          <ExternalLink size={11} /> Based on: {step.sourceTitle}
                        </button>
                      ) : (
                        <p className="learning__rubric">{OWN_KNOWLEDGE}</p>
                      )}
                      {step.lesson.points.length > 0 ? (
                        <ul className="learning__points-list">
                          {step.lesson.points.map((point) => (
                            <li key={point}>{point}</li>
                          ))}
                        </ul>
                      ) : (
                        <p className="learning__rubric">Flow is reading the page…</p>
                      )}
                      {step.lesson.images.map((url) => (
                        <LessonImage key={url} url={url} load={actions.image} />
                      ))}
                      {step.lesson.board && (
                        <button type="button" className="flowlab__button learning__go" onClick={() => void actions.openBoard(step.lesson!.board!).catch(() => undefined)}>
                          <PenLine size={13} aria-hidden /> Open on whiteboard
                        </button>
                      )}
                      {step.lesson.points.length > 0 && !step.quiz && (
                        <button type="button" className="learning__send learning__go" onClick={() => ask(shown, "quiz")}>
                          Start quiz <ArrowRight size={13} aria-hidden />
                        </button>
                      )}
                    </section>
                  ) : (
                    <Empty label="Lesson" line="No lesson on this step yet. Flow teaches it from the step's source page." button="Start lesson" onClick={() => ask(shown, "lesson")} />
                  ))}
                {view === "quiz" &&
                  (step.quiz ? (
                    <QuizPanel key={`${topic.id}-${shown}-${step.quiz.created}`} topic={topic.id} step={shown} quiz={step.quiz} actions={actions} />
                  ) : (
                    <Empty label="Quiz" line="No quiz on this step yet. Flow writes one from the lesson." button="Start quiz" onClick={() => ask(shown, "quiz")} />
                  ))}
                {view === "practice" && (
                  <>
                    {lab && <FlowLab key={lab.id} id={lab.id} topic={topic.id} step={shown} story={lab.story} visualizer={lab.builtin === "binary-search"} actions={labActions} />}
                    {scenario && (
                      <section className="learning__card" aria-label="Scenario">
                        <h2>Scenario · step {scenario.step}</h2>
                        <p className="learning__brief">{scenario.brief}</p>
                        <p className="learning__rubric">Graded on: {RUBRIC[scenario.kind].join(" · ")}</p>
                      </section>
                    )}
                    {latest && (
                      <section className="learning__card" aria-label="Last grade">
                        <h2>
                          Last grade · step {shown} · {percent(latest)}%
                        </h2>
                        <dl className="learning__scores">
                          {latest.scores.map((score) => (
                            <div key={score.criterion}>
                              <dt>
                                {score.criterion} <span className="learning__points">{score.points}/3</span>
                              </dt>
                              <dd>{score.note}</dd>
                            </div>
                          ))}
                        </dl>
                        {latest.feedback && <p className="learning__feedback">{latest.feedback}</p>}
                      </section>
                    )}
                    {!scenario && (
                      <Empty
                        label="Practise"
                        line={latest ? "Go again with a new scenario; your best score counts." : lab ? "Or prove it out loud: Flow plays a scenario and grades it." :"Nothing practised here yet. Flow plays a scenario and grades it on a fixed rubric."}
                        button={latest ? "Try another scenario" : "Practise with Flow"}
                        onClick={() => ask(shown, "practice")}
                      />
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
        {!hasBuiltin && (
          <button type="button" className="learning__link" onClick={() => void actions.startBinarySearch().catch(() => undefined)}>
            {onBinarySearch ? "Start the binary search lab" : "Try the built-in binary search lab"}
          </button>
        )}
      </div>
    </div>
  );
}

export function Learning() {
  const store = useLearning();
  return store ? <LearningView store={store} /> : null;
}
