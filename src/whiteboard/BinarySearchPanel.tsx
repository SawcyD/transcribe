import { Check, ChevronLeft, ChevronRight, Pause, Play, RotateCcw, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { FlowLabTrace } from "../lib/native";
import { diverge, parseArray, parseTarget, tracedSteps, workedSteps, type SearchStep } from "./binarySearch";

const DEFAULT_NUMS = [2, 5, 8, 12, 16, 23, 38];
const PLAY_MS = 1200;

export type Mode = "worked" | "replay";

/** What the board should show now; Whiteboard.tsx turns it into shapes. */
export interface Frame {
  nums: number[];
  target: number;
  mode: Mode;
  step: SearchStep | null;
  /** In a replay, the first step that differs from the worked example. */
  divergence: number | null;
  error: string | null;
}

interface Props {
  initial?: { mode?: Mode; nums?: number[]; target?: number };
  draw: (frame: Frame) => void;
  trace: (nums: number[], target: number) => Promise<FlowLabTrace>;
  onClose: () => void;
}

/**
 * The binary search visualizer from the Flow Learn mockup: worked example or
 * a replay of the learner's own code, stepped, played and reset. The board
 * itself stays Excalidraw, so the learner can still sketch around it.
 */
export function BinarySearchPanel({ initial = {}, draw, trace, onClose }: Props) {
  const [mode, setMode] = useState<Mode>(initial.mode ?? "worked");
  const [arrayText, setArrayText] = useState(`[${(initial.nums ?? DEFAULT_NUMS).join(", ")}]`);
  const [targetText, setTargetText] = useState(String(initial.target ?? 23));
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [replay, setReplay] = useState<FlowLabTrace | null>(null);
  const [loading, setLoading] = useState(false);

  const parsedArray = parseArray(arrayText);
  const parsedTarget = parseTarget(targetText);
  const problem = !parsedArray.ok ? parsedArray.problem : !parsedTarget.ok ? parsedTarget.problem : null;
  const nums = useMemo(() => {
    const parsed = parseArray(arrayText);
    return parsed.ok ? parsed.nums : [];
  }, [arrayText]);
  const target = parsedTarget.ok ? parsedTarget.target : 0;

  const worked = useMemo(() => (problem ? [] : workedSteps(nums, target)), [nums, target, problem]);
  const steps = mode === "worked" || !replay ? (mode === "worked" ? worked : []) : tracedSteps(nums, target, replay.states, replay.result);
  const divergence = mode === "replay" && replay?.states.length ? diverge(worked, replay.states) : null;
  const error = mode === "replay" ? (replay?.error ?? null) : null;
  const step = steps[Math.min(index, steps.length - 1)] ?? null;

  // A new array, target or mode starts again from step 1.
  useEffect(() => {
    setIndex(0);
    setPlaying(false);
  }, [arrayText, targetText, mode]);

  // My code replay: run the learner's search.py on these inputs.
  useEffect(() => {
    if (mode !== "replay" || problem) return;
    let live = true;
    setLoading(true);
    setReplay(null);
    trace(nums, target)
      .then((result) => live && setReplay(result))
      .catch((cause: unknown) => live && setReplay({ states: [], result: null, error: String(cause instanceof Error ? cause.message : cause) }))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [mode, nums, target, problem, trace]);

  useEffect(() => {
    draw({ nums, target, mode, step, divergence, error });
  }, [draw, nums, target, mode, step, divergence, error]);

  useEffect(() => {
    if (!playing) return;
    if (index >= steps.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => setIndex((current) => current + 1), PLAY_MS);
    return () => window.clearTimeout(timer);
  }, [playing, index, steps.length]);

  const differs = divergence !== null && replay ? describeDivergence(worked, replay.states, divergence) : null;

  return (
    <div className="bsviz" role="dialog" aria-label="Binary search visualizer">
      <header className="bsviz__top">
        <strong className="bsviz__title">Binary search</strong>
        <div role="tablist" className="bsviz__tabs">
          <button type="button" role="tab" aria-selected={mode === "worked"} onClick={() => setMode("worked")}>
            {mode === "worked" && <Check size={13} />} Worked example
          </button>
          <button type="button" role="tab" aria-selected={mode === "replay"} onClick={() => setMode("replay")}>
            {mode === "replay" ? <Check size={13} /> : <Play size={13} />} My code replay
          </button>
        </div>
        <label className="bsviz__field">
          Array
          <input type="text" aria-label="Array" value={arrayText} onChange={(event) => setArrayText(event.target.value)} />
        </label>
        <label className="bsviz__field bsviz__field--small">
          Target
          <input type="text" aria-label="Target" value={targetText} onChange={(event) => setTargetText(event.target.value)} />
        </label>
        <button type="button" className="bsviz__close" aria-label="Close visualizer" onClick={onClose}>
          <X size={15} />
        </button>
      </header>

      {problem && <p role="alert" className="bsviz__problem">{problem}</p>}
      {!problem && error && <p role="alert" className="bsviz__problem">{error}</p>}
      {!problem && loading && <p className="bsviz__note">Running your search.py in the sandbox…</p>}
      {differs && <p role="status" className="bsviz__differs">{differs}</p>}

      <aside className="bsviz__trace">
        <h3>Trace</h3>
        <ol aria-label="Trace">
          {steps.map((item, position) => (
            <li key={position} className={`${position === index ? "bsviz__current" : ""} ${position === divergence ? "bsviz__diverged" : ""}`}>
              <button type="button" onClick={() => setIndex(position)}>
                <span className="bsviz__badge">{position + 1}</span>
                {item.note}
              </button>
            </li>
          ))}
        </ol>
      </aside>

      <footer className="bsviz__bar">
        <span className="bsviz__badge bsviz__badge--wide">{steps.length ? `Step ${Math.min(index, steps.length - 1) + 1} of ${steps.length}` : "No steps"}</span>
        <input type="range" aria-label="Step" min={0} max={Math.max(steps.length - 1, 0)} value={Math.min(index, Math.max(steps.length - 1, 0))} onChange={(event) => setIndex(Number(event.target.value))} disabled={steps.length < 2} />
        <button type="button" onClick={() => setIndex((current) => Math.max(0, current - 1))} disabled={index === 0}>
          <ChevronLeft size={14} /> Previous
        </button>
        <button type="button" className="bsviz__play" onClick={() => setPlaying((value) => !value)} disabled={steps.length < 2}>
          {playing ? <Pause size={14} /> : <Play size={14} />} {playing ? "Pause" : "Play"}
        </button>
        <button type="button" onClick={() => setIndex((current) => Math.min(steps.length - 1, current + 1))} disabled={index >= steps.length - 1}>
          Next <ChevronRight size={14} />
        </button>
        <button
          type="button"
          onClick={() => {
            setPlaying(false);
            setIndex(0);
          }}
        >
          <RotateCcw size={14} /> Reset
        </button>
      </footer>
    </div>
  );
}

function describeDivergence(worked: SearchStep[], traced: { low: number; high: number; mid: number }[], at: number): string {
  const mine = traced[at];
  const expected = worked[at];
  if (!mine) return `Your code stopped after step ${at}; the worked example goes on to step ${at + 1}.`;
  if (!expected) return `Your code kept going at step ${at + 1}; the worked example had already finished.`;
  const parts = (state: { low: number; high: number; mid: number }) =>
    (["low", "high", "mid"] as const)
      .filter((key) => mine[key] !== expected[key])
      .map((key) => `${key} = ${state[key]}`)
      .join(", ");
  return `Differs at step ${at + 1}: your code has ${parts(mine)} · worked example has ${parts(expected)}`;
}
