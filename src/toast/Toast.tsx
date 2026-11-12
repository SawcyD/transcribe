import { getCurrentWindow } from "@tauri-apps/api/window";
import { Bell, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { events, isTauri, native, type ToastMessage } from "../lib/native";

/** How long a pop-up stays, unless the pointer is on it. */
const SHOW_MS = 9_000;
const FADE_MS = 220;

/**
 * A quiet pop-up beside Flow's dock (placed by reminders.rs): fades in,
 * no sound, gone on its own. Clicking it opens what it's about.
 */
export function Toast() {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [leaving, setLeaving] = useState(false);
  const timer = useRef<number | null>(null);

  const hide = useCallback(() => {
    setLeaving(true);
    window.setTimeout(() => {
      if (isTauri()) void getCurrentWindow().hide();
      setToast(null);
      setLeaving(false);
    }, FADE_MS);
  }, []);

  const schedule = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(hide, SHOW_MS);
  }, [hide]);

  useEffect(() => {
    const subscription = events.toastShow((next) => {
      setLeaving(false);
      setToast(next);
      schedule();
    });
    return () => void subscription.then((unlisten) => unlisten());
  }, [schedule]);

  if (!toast) return null;

  const open = () => {
    if (toast.action === "planner") void native.showPlanner();
    if (toast.action === "notes") void native.showNotes();
    hide();
  };

  return (
    <div
      // A new toast re-runs the entrance animation.
      key={`${toast.title}${toast.body}`}
      className={`toast${leaving ? " toast--leaving" : ""}`}
      role="status"
      aria-live="polite"
      onMouseEnter={() => timer.current !== null && window.clearTimeout(timer.current)}
      onMouseLeave={schedule}
    >
      <button type="button" className="toast__main" onClick={open} disabled={!toast.action}>
        <span className="toast__icon" aria-hidden="true">
          <Bell size={15} />
        </span>
        <span className="toast__text">
          <strong>{toast.title}</strong>
          <span>{toast.body}</span>
        </span>
      </button>
      <button type="button" className="toast__close" aria-label="Dismiss" onClick={hide}>
        <X size={13} />
      </button>
    </div>
  );
}
