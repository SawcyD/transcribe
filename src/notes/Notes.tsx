import { getCurrentWindow } from "@tauri-apps/api/window";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { events, isTauri, native } from "../lib/native";

type Status = "saved" | "saving" | "error";

/**
 * The notepad: one plain-text Markdown page that saves as you type. Flow
 * adds to the same file ("Flow, jot that down"), and its notes appear here live.
 */
export function Notes() {
  const [text, setText] = useState("");
  const [status, setStatus] = useState<Status>("saved");
  const [error, setError] = useState<string | null>(null);
  // What's on disk, so our own save's "changed" event doesn't reload over typing.
  const saved = useRef("");
  const pending = useRef<number | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const load = () =>
      void native.notesRead().then((value) => {
        if (value === saved.current || pending.current !== null) return;
        saved.current = value;
        setText(value);
        // Flow's note lands at the end: show it.
        requestAnimationFrame(() => area.current && (area.current.scrollTop = area.current.scrollHeight));
      });
    load();
    const subscription = events.notesChanged(load);
    return () => void subscription.then((unlisten) => unlisten());
  }, []);

  const change = (value: string) => {
    setText(value);
    setStatus("saving");
    if (pending.current !== null) window.clearTimeout(pending.current);
    pending.current = window.setTimeout(() => {
      pending.current = null;
      saved.current = value;
      native
        .notesSave(value)
        .then(() => {
          setStatus("saved");
          setError(null);
        })
        .catch((cause: unknown) => {
          setStatus("error");
          setError(typeof cause === "object" && cause && "message" in cause ? String(cause.message) : String(cause));
        });
    }, 450);
  };

  const words = text.trim() ? text.trim().split(/\s+/).length : 0;

  return (
    <div className="notes">
      <header className="notes__header" data-tauri-drag-region>
        <h1 data-tauri-drag-region>Notes</h1>
        <span className="notes__status" data-tauri-drag-region>
          {status === "saving" ? "Saving…" : status === "error" ? "Not saved" : words ? `${words} word${words === 1 ? "" : "s"}` : ""}
        </span>
        <button type="button" className="notes__close" aria-label="Close notes" onClick={() => isTauri() && void getCurrentWindow().hide()}>
          <X size={15} />
        </button>
      </header>
      <textarea
        ref={area}
        className="notes__page"
        aria-label="Notes"
        spellCheck
        value={text}
        placeholder={"Type here, or tell Flow: “jot down that the API key goes in Settings”.\n\nSaved as you type."}
        onChange={(event) => change(event.target.value)}
      />
      {error && <p className="notes__error">{error}</p>}
    </div>
  );
}
