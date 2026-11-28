import { AudioLines, Square } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../components/common/Button";
import { defaultSettings, events, native, type AgentState } from "../lib/native";
import type { AppSettings } from "../types/models";

const HEADLINE: Record<AgentState | "idle", string> = {
  idle: "Flow is ready when you are",
  connecting: "Connecting…",
  listening: "Listening",
  thinking: "Thinking…",
  speaking: "Speaking",
  ended: "Flow is ready when you are",
  error: "Flow ran into a problem",
};

/** The main window's front door: talk to Flow first, dictation is one click away. */
export function FlowPage() {
  const navigate = useNavigate();
  const [settings, setSettings] = useState<AppSettings>(defaultSettings);
  const [state, setState] = useState<AgentState | "idle">("idle");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    void native.settings().then(setSettings);
    const pending = events.agentState(({ state: next, message: detail }) => {
      setState(next);
      setMessage(detail);
    });
    return () => void pending.then((unlisten) => unlisten());
  }, []);

  const active = state === "connecting" || state === "listening" || state === "thinking" || state === "speaking";
  const shortcut = settings.shortcuts.voiceAgent;
  const keys = [...shortcut.modifiers.map((key) => key[0].toUpperCase() + key.slice(1)), shortcut.key].join(" + ");

  return (
    <div className="page">
      <header className="page-header">
        <h1>Flow</h1>
        <p className="page-header__meta">
          <span>Your voice assistant</span>
        </p>
      </header>

      <section className="status-panel" aria-label="Flow">
        <div className="status-panel__heading">
          <p className="status-panel__headline">{HEADLINE[state]}</p>
          <Button
            variant={active ? "danger" : "primary"}
            icon={active ? <Square size={16} /> : <AudioLines size={16} />}
            onClick={() => void (active ? native.stopVoiceAgent() : native.startVoiceAgent())}
          >
            {active ? "End conversation" : "Talk to Flow"}
          </Button>
        </div>
        <p className="status-panel__detail">
          {state === "error" && message
            ? message
            : `Press ${keys}${settings.wakeWordEnabled ? ' or say "Hey Flow"' : ""} from any app.`}
        </p>
      </section>

      <p>
        <Button variant="secondary" onClick={() => navigate("/assistant-settings?tab=flow")}>
          Flow settings
        </Button>
      </p>
    </div>
  );
}
