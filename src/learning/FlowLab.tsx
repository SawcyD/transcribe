import { Check, Circle, ExternalLink, FileCode, Lightbulb, PenLine, Play, Send } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { events, native, type FlowLabView } from "../lib/native";

type LabAction = "check" | "hint" | "submit";

/** What the lab view does; the real app calls the backend, tests pass fakes. */
export interface FlowLabActions {
  view: (id: string) => Promise<FlowLabView>;
  act: (id: string, action: LabAction) => Promise<FlowLabView>;
  openLab: (topic: string, step: number) => Promise<void>;
  openWhiteboard: () => Promise<void>;
}

const nativeActions: FlowLabActions = {
  view: native.flowlabView,
  act: native.flowlabAct,
  openLab: native.learningOpenLab,
  openWhiteboard: () => native.showBinarySearch(),
};

const LABELS: Record<LabAction, string> = { check: "Checking…", hint: "Thinking…", submit: "Grading…" };

/**
 * A lab, built-in or one Flow wrote: task, progress checklist, files, tutor
 * feedback and the same Hint / Check step / Submit lab actions VS Code and
 * voice use. Flow owns the state; this view re-reads it whenever it changes.
 * Only the binary search lab has a whiteboard visualizer.
 */
export function FlowLab({ id, topic, step, story, visualizer = false, actions = nativeActions }: { id: string; topic: string; step: number; story?: string; visualizer?: boolean; actions?: FlowLabActions }) {
  const [lab, setLab] = useState<FlowLabView | null>(null);
  const [busy, setBusy] = useState<LabAction | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(() => void actions.view(id).then((view) => {
    setLab(view);
    setProblem(null);
  }).catch((cause: unknown) => setProblem(String(cause instanceof Error ? cause.message : cause))), [actions, id]);
  useEffect(() => {
    load();
    const subscription = events.learningChanged(load);
    return () => void subscription.then((unlisten) => unlisten());
  }, [load]);

  const run = (action: LabAction) => {
    setBusy(action);
    setProblem(null);
    actions
      .act(id, action)
      .then(setLab)
      .catch((cause: unknown) => setProblem(String(cause instanceof Error ? cause.message : cause)))
      .finally(() => setBusy(null));
  };

  if (!lab) return problem ? <p className="learning__rubric">{problem}</p> : null;
  const done = lab.steps.filter((item) => item.done).length;
  const failed = lab.lastCheck ? lab.lastCheck.total - lab.lastCheck.passed : 0;

  return (
    <section className="learning__card flowlab" aria-label="Lab">
      <h2>Flow Lab · {lab.title}</h2>
      {story && <p className="learning__rubric">{story}</p>}
      <p className="learning__brief">{lab.task}</p>

      {lab.steps.length > 0 && (
        <div className="flowlab__row">
          <h3>Progress</h3>
          <span className="learning__points">
            {done} of {lab.steps.length} steps
          </span>
        </div>
      )}
      <ol className="flowlab__steps" aria-label="Progress">
        {lab.steps.map((item, index) => (
          <li key={item.title} className={item.done ? "flowlab__step--done" : undefined} aria-current={lab.current === index + 1 ? "step" : undefined}>
            {item.done ? <Check size={14} aria-label="done" /> : <Circle size={14} aria-label="not done" />}
            <span>{item.title}</span>
          </li>
        ))}
      </ol>

      <ul className="flowlab__files" aria-label="Lab files">
        {lab.files.map((file) => (
          <li key={file}>
            <FileCode size={12} aria-hidden /> {file}
          </li>
        ))}
      </ul>

      {lab.feedback && (
        <section className="flowlab__feedback" aria-label="Feedback">
          <h3>Feedback</h3>
          <p>{lab.feedback}</p>
        </section>
      )}

      {lab.lastCheck && (
        <section className="flowlab__results" aria-label="Test results">
          <p className="learning__rubric">
            {lab.lastCheck.timedOut ? "Stopped: the loop never ended" : `${lab.lastCheck.passed} passed · ${failed} failed`}
          </p>
          <ul>
            {lab.lastCheck.tests.map((test) => (
              <li key={test.name} data-passed={test.passed}>
                {test.passed ? <Check size={12} aria-label="passed" /> : <Circle size={12} aria-label="failed" />} {test.name}
                {!test.passed && test.message && <code>{test.message}</code>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {lab.submission && (
        <section className="flowlab__feedback" aria-label="Submission">
          <h3>
            Submitted · {lab.submission.score}% ({lab.submission.passed}/{lab.submission.total} tests)
          </h3>
          <p>Strength: {lab.submission.strength}</p>
          <p>Next: {lab.submission.improvement}</p>
        </section>
      )}

      {problem && <p className="learning__rubric">{problem}</p>}
      {busy && <p className="learning__rubric" aria-live="polite">{LABELS[busy]}</p>}

      <div className="flowlab__actions">
        <button type="button" className="flowlab__button" onClick={() => void actions.openLab(topic, step).catch(() => undefined)}>
          <ExternalLink size={13} /> Open in VS Code
        </button>
        {visualizer && (
          <button type="button" className="flowlab__button" onClick={() => void actions.openWhiteboard().catch(() => undefined)}>
            <PenLine size={13} /> Open whiteboard
          </button>
        )}
        <button type="button" className="flowlab__button" disabled={busy !== null} onClick={() => run("hint")}>
          <Lightbulb size={13} /> Hint
        </button>
        <button type="button" className="flowlab__button" disabled={busy !== null} onClick={() => run("check")}>
          <Play size={13} /> Check step
        </button>
        <button type="button" className="learning__send" disabled={busy !== null} onClick={() => run("submit")}>
          <Send size={13} /> Submit lab
        </button>
      </div>
    </section>
  );
}
