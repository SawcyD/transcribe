import { getCurrentWindow } from "@tauri-apps/api/window";
import { Check, ExternalLink, X } from "lucide-react";
import { useEffect, useState } from "react";
import { events, isTauri, native, type LearningAttempt, type LearningStep, type LearningStore, type ScenarioKind } from "../lib/native";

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

function status(step: LearningStep): "not started" | "practising" | "passed" {
  const score = best(step);
  return score === null ? "not started" : score >= PASS_PERCENT ? "passed" : "practising";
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
export function LearningView({ store }: { store: LearningStore }) {
  const [open, setOpen] = useState<number | null>(null);
  const topic = store.topics.find((saved) => saved.id === store.active) ?? null;
  const passed = topic?.steps.filter((step) => status(step) === "passed").length ?? 0;
  const latest = topic?.steps
    .flatMap((step, index) => step.attempts.map((attempt) => ({ attempt, step: index + 1 })))
    .sort((a, b) => b.attempt.at.localeCompare(a.attempt.at))[0];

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
