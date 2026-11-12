import { getCurrentWindow } from "@tauri-apps/api/window";
import { Check, X } from "lucide-react";
import { useEffect, useState } from "react";
import { events, isTauri, native, type JobBoard } from "../lib/native";

/** The job cards and roadmap, kept live as Flow changes them. */
function useBoard(): JobBoard | null {
  const [board, setBoard] = useState<JobBoard | null>(null);
  useEffect(() => {
    const load = () => void native.jobsRead().then(setBoard);
    load();
    const subscription = events.jobsChanged(load);
    return () => void subscription.then((unlisten) => unlisten());
  }, []);
  return board;
}

function Header({ title, status }: { title: string; status: string }) {
  return (
    <header className="notes__header" data-tauri-drag-region>
      <h1 data-tauri-drag-region>{title}</h1>
      <span className="notes__status" data-tauri-drag-region>
        {status}
      </span>
      <button type="button" className="notes__close" aria-label={`Close ${title.toLowerCase()}`} onClick={() => isTauri() && void getCurrentWindow().hide()}>
        <X size={15} />
      </button>
    </header>
  );
}

/** Postings from Flow's last job search; clicking one opens it in the browser. */
export function JobCards() {
  const board = useBoard();
  const cards = board?.cards ?? [];
  return (
    <div className="notes jobs">
      <Header title="Job cards" status={board?.search ?? ""} />
      <ul className="jobs__list">
        {board && cards.length === 0 && <li className="jobs__empty">Ask Flow: “find me part-time or full-time help desk jobs in Baltimore”.</li>}
        {cards.map((card) => (
          <li key={card.url}>
            <button type="button" className="jobs__card" title={card.url} onClick={() => void native.openJob(card.url)}>
              <strong>{card.title}</strong>
              <span className="jobs__meta">{[card.company, card.location].filter(Boolean).join(" · ")}</span>
              {card.kind && <span className="jobs__kind">{card.kind}</span>}
              {card.snippet && <span className="jobs__snippet">{card.snippet}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The steps to the role searched; Flow ticks the ones the user has done. */
export function Roadmap() {
  const board = useBoard();
  const steps = board?.steps ?? [];
  const done = steps.filter((step) => step.done).length;
  return (
    <div className="notes jobs">
      <Header title={board?.role ? `Roadmap: ${board.role}` : "Roadmap"} status={steps.length ? `${done}/${steps.length}` : ""} />
      <ol className="jobs__list">
        {board && steps.length === 0 && <li className="jobs__empty">Flow lays out the steps to a role after a job search.</li>}
        {steps.map((step, index) => (
          <li key={`${index}-${step.text}`}>
            <label className={`jobs__step${step.done ? " jobs__step--done" : ""}`}>
              <input type="checkbox" checked={step.done} onChange={(event) => void native.roadmapMark(index + 1, event.target.checked)} />
              <span className="jobs__tick" aria-hidden>
                {step.done ? <Check size={13} /> : index + 1}
              </span>
              <span>{step.text}</span>
            </label>
          </li>
        ))}
      </ol>
    </div>
  );
}
