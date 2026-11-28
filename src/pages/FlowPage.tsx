import { ArrowUp, AudioLines, Plus, Settings2, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { shrink } from "../agent/AgentComposer";
import { defaultSettings, events, native, type AgentState } from "../lib/native";
import type { AppSettings } from "../types/models";
import "./flow.css";

type Turn = { id: number; role: string; content: string };

const STATUS: Record<AgentState, string> = {
  connecting: "Connecting…",
  listening: "Listening",
  thinking: "Thinking…",
  speaking: "Speaking",
  ended: "",
  error: "",
};
const MAX_IMAGES = 4;

/**
 * The main window's front door, laid out like a chat but voice-first: you
 * talk, the conversation appears as messages, and the box below is for
 * handing Flow things to look at (notes, code, screenshots).
 */
export function FlowPage() {
  const navigate = useNavigate();
  const [settings, setSettings] = useState<AppSettings>(defaultSettings);
  const [state, setState] = useState<AgentState | "idle">("idle");
  const [problem, setProblem] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const nextId = useRef(0);
  // A paste made before a call is running waits here until Flow is listening.
  const queued = useRef<{ text: string; images: string[] } | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void native.settings().then(setSettings);
    const subscriptions = Promise.all([
      events.agentState(({ state: next, message }) => {
        setState(next);
        setProblem(next === "error" ? message : null);
        if (next === "connecting") setTurns([]);
        if (next === "listening" && queued.current) {
          const { text, images: pictures } = queued.current;
          queued.current = null;
          void native.agentSendMessage(text, pictures).catch((cause) => setProblem(String(cause?.message ?? cause)));
        }
        if (next === "ended" || next === "error") queued.current = null;
      }),
      events.agentTranscript(({ role, content }) => setTurns((current) => [...current, { id: nextId.current++, role, content }])),
    ]);
    return () => void subscriptions.then((items) => items.forEach((unlisten) => unlisten()));
  }, []);

  useEffect(() => bottom.current?.scrollIntoView({ block: "end", behavior: "smooth" }), [turns]);

  // Grow with the text, up to eight lines, then scroll.
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 168)}px`;
  }, [draft]);

  const live = state === "connecting" || state === "listening" || state === "thinking" || state === "speaking";
  const canSend = draft.trim().length > 0 || images.length > 0;
  const shortcut = settings.shortcuts.voiceAgent;
  const keys = [...shortcut.modifiers.map((key) => key[0].toUpperCase() + key.slice(1)), shortcut.key].join(" + ");

  const addImages = async (files: Blob[]) => {
    const room = MAX_IMAGES - images.length;
    try {
      const added = await Promise.all(files.slice(0, Math.max(0, room)).map(shrink));
      setImages((current) => [...current, ...added]);
    } catch {
      setProblem("That image couldn't be read.");
    }
  };

  const send = async () => {
    if (!canSend) return;
    const message = { text: draft, images };
    setDraft("");
    setImages([]);
    setProblem(null);
    if (state === "listening" || state === "thinking" || state === "speaking") {
      await native.agentSendMessage(message.text, message.images).catch((cause) => setProblem(String(cause?.message ?? cause)));
      return;
    }
    // No call yet: start one, and hand this over once Flow is listening.
    queued.current = message;
    if (state !== "connecting") await native.startVoiceAgent().catch((cause) => setProblem(String(cause?.message ?? cause)));
  };

  const composer = (
    <form
      className="flow-composer"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      {images.length > 0 && (
        <div className="flow-composer__images">
          {images.map((image, index) => (
            <span key={index} className="flow-composer__thumb">
              <img src={image} alt={`Image ${index + 1}`} />
              <button type="button" aria-label={`Remove image ${index + 1}`} onClick={() => setImages((current) => current.filter((_, at) => at !== index))}>
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="flow-composer__row">
        <button type="button" className="flow-icon-button" aria-label="Add images" title="Add images (or paste them)" disabled={images.length >= MAX_IMAGES} onClick={() => picker.current?.click()}>
          <Plus size={18} />
        </button>
        <input
          ref={picker}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(event) => {
            void addImages(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
        <textarea
          ref={field}
          rows={1}
          className="flow-composer__field"
          aria-label="Paste something for Flow"
          placeholder="Paste notes, code or a screenshot for Flow…"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onPaste={(event) => {
            const files = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith("image/"));
            if (files.length) {
              event.preventDefault();
              void addImages(files);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
        />
        {canSend && (
          <button type="submit" className="flow-icon-button flow-icon-button--send" aria-label="Send to Flow" title="Send to Flow">
            <ArrowUp size={17} />
          </button>
        )}
        <button
          type="button"
          className={`flow-voice-button${live ? " flow-voice-button--live" : ""}`}
          aria-label={live ? "End conversation" : "Talk to Flow"}
          title={live ? "End conversation" : `Talk to Flow · ${keys}`}
          onClick={() => void (live ? native.stopVoiceAgent() : native.startVoiceAgent())}
        >
          {live ? <Square size={15} /> : <AudioLines size={18} />}
        </button>
      </div>
    </form>
  );

  const status = problem ?? (live ? STATUS[state as AgentState] : `Press ${keys}${settings.wakeWordEnabled ? ' or say "Hey Flow"' : ""} from any app, or click the voice button.`);

  return (
    <div className={`flow-chat${turns.length ? "" : " flow-chat--empty"}`}>
      <header className="flow-chat__bar">
        <span className="flow-chat__title">Flow</span>
        <button type="button" className="flow-icon-button" aria-label="Flow settings" title="Flow settings" onClick={() => navigate("/assistant-settings?tab=flow")}>
          <Settings2 size={16} />
        </button>
      </header>

      {turns.length > 0 ? (
        <div className="flow-chat__log" aria-live="polite">
          {turns.map((turn) =>
            turn.role === "notice" ? (
              <p key={turn.id} className="flow-turn flow-turn--notice">{turn.content}</p>
            ) : (
              <div key={turn.id} className={`flow-turn flow-turn--${turn.role === "user" ? "user" : "flow"}`}>
                {turn.content}
              </div>
            ),
          )}
          <div ref={bottom} />
        </div>
      ) : (
        <h1 className="flow-chat__greeting">What's on your mind?</h1>
      )}

      <div className="flow-chat__dock">
        {composer}
        <p className={`flow-chat__status${problem ? " flow-chat__status--error" : ""}`} role="status">
          {live && <span className={`flow-dot flow-dot--${state}`} aria-hidden="true" />}
          {status}
        </p>
      </div>
    </div>
  );
}
