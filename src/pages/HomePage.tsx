import { AudioLines, Headphones, MessageSquare, Mic, Play } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { InfoRow, ProgressBar, SectionHeader } from "@memora/ui";
import { useAppStore } from "../app/useAppStore";
import { Button } from "../components/common/Button";
import { InfoBar } from "../components/fluent/InfoBar";
import { StatusIndicator } from "../components/fluent/StatusIndicator";
import { native } from "../lib/native";
import { useCountUp } from "../app/useCountUp";
import { bindingKeys } from "../lib/shortcutKeys";
import { computeHomeStats, formatMinutes, TYPING_WPM, type HomeStats } from "./homeStats";
import type { AppSettings, CredentialStatus, DictationSnapshot, ShortcutActionId, TranscriptRecord } from "../types/models";

/** What each shortcut does, in plain words. Keys come from your settings. */
const SHORTCUTS: Array<{ id: ShortcutActionId; label: string; description: string }> = [
  { id: "pushToTalk", label: "Dictate", description: "Hold and speak; let go to type it where your cursor is." },
  { id: "handsFree", label: "Dictate hands-free", description: "Press to start talking, press again to type it." },
  { id: "commandMode", label: "Ask about your screen", description: "Hold and ask a question; the answer pops up above the dock." },
  { id: "voiceAgent", label: "Talk to the assistant", description: "Press for a spoken back-and-forth conversation; press again to end." },
  { id: "cancel", label: "Cancel", description: "Throw away the current recording." },
];


/** Human-readable primary status line, derived from the dictation state machine. */
function statusHeadline(snapshot: DictationSnapshot, configured: boolean): string {
  switch (snapshot.state) {
    case "starting":
      return "Starting microphone…";
    case "listening_push_to_talk":
    case "listening_hands_free":
      return "Listening";
    case "finalizing_audio":
      return "Finishing transcription…";
    case "transcribing":
      return "Processing transcription";
    case "cleaning":
      return "Cleaning text…";
    case "inserting":
      return "Inserting…";
    case "completed":
      return "Inserted successfully";
    case "cancelled":
      return "Dictation cancelled";
    case "error":
      return snapshot.error?.message ?? "Something went wrong";
    default:
      return configured ? "Ready" : "Transcription is not configured";
  }
}

function elapsedLabel(startedAt: string | null | undefined): string | null {
  if (!startedAt) return null;
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function CountUp({ value, format = (n) => Math.round(n).toLocaleString() }: { value: number; format?: (n: number) => string }) {
  return <span className="stat-tile__value">{format(useCountUp(value))}</span>;
}

export function HomePage() {
  const navigate = useNavigate();
  const { dictation } = useAppStore();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [credentials, setCredentials] = useState<CredentialStatus>({ deepgram: false, cleanup: false, assistant: false, search: false, elevenlabs: false, openrouter: false });
  const [recent, setRecent] = useState<TranscriptRecord[]>([]);
  const [stats, setStats] = useState<HomeStats | null>(null);
  const [, forceTick] = useState(0);

  useEffect(() => {
    void Promise.all([native.settings(), native.credentialStatus(), native.history()]).then(
      ([nextSettings, nextCredentials, transcripts]) => {
        setSettings(nextSettings);
        setCredentials(nextCredentials);
        setRecent(transcripts.slice(0, 5));
        setStats(computeHomeStats(transcripts));
      },
    );
  }, [dictation.state]);

  const listening = dictation.state === "listening_push_to_talk" || dictation.state === "listening_hands_free";

  // Drive the recording timer without re-rendering the page when idle.
  useEffect(() => {
    if (!listening) return;
    const id = window.setInterval(() => forceTick((tick) => tick + 1), 1000);
    return () => window.clearInterval(id);
  }, [listening]);

  const configured = credentials.deepgram;
  const elapsed = listening ? elapsedLabel(dictation.startedAt) : null;

  return (
    <div className="page">
      <header className="page-header">
        <h1>VoiceFlow</h1>
        <p className="page-header__meta">
          <StatusIndicator state={dictation.state} label={configured ? undefined : "Not configured"} tone={configured ? undefined : "error"} />
          <span>Microphone: {settings?.microphoneName ?? "System default"}</span>
          <span>
            Transcription: {settings?.transcriptionProvider === "deepgram" ? "Deepgram" : settings?.transcriptionProvider}{" "}
            {settings?.transcriptionModel}
          </span>
        </p>
      </header>

      {!configured && (
        <InfoBar
          severity="warning"
          title="Transcription is not configured"
          message="Add your Deepgram credential to begin using dictation. It is stored in Windows Credential Manager."
          action={
            <Button variant="primary" onClick={() => navigate("/settings")}>
              Configure provider
            </Button>
          }
        />
      )}

      <section className="status-panel" aria-label="Dictation status">
        <div className="status-panel__heading">
          <div>
            <SectionHeader>Dictation</SectionHeader>
            <p className="status-panel__headline">{statusHeadline(dictation, configured)}</p>
          </div>
          <Button
            variant={listening ? "danger" : "primary"}
            disabled={!configured && !listening}
            icon={listening ? <Mic size={16} /> : <Play size={16} />}
            onClick={() => void (listening ? native.finish() : native.start("hands_free"))}
          >
            {listening ? "Finish dictation" : "Start dictation"}
          </Button>
        </div>
        {elapsed && <p className="status-panel__timer">{elapsed}</p>}
        <p className="status-panel__detail">
          {dictation.interimTranscript ||
            (listening ? `Input: ${settings?.microphoneName ?? "System default"}` : "Hold Ctrl + Win to dictate")}
        </p>
        {listening && <ProgressBar indeterminate label="Receiving microphone audio" />}
        <div className="voiceflow-status-rows">
          <InfoRow label="Mode" value={dictation.mode?.replaceAll("_", " ") ?? settings?.defaultMode?.replaceAll("_", " ") ?? "Push to talk"} />
          <InfoRow label="Cleanup" value={settings?.cleanupEnabled ? settings.cleanupStyle : "Off"} />
        </div>
      </section>

      {stats && stats.wordsAllTime > 0 && (
        <section className="stat-tiles" aria-label="Today">
          <div className="stat-tile">
            <CountUp value={stats.wordsToday} />
            <span className="stat-tile__label">words today</span>
          </div>
          <div className="stat-tile">
            <CountUp value={stats.dictationsToday} />
            <span className="stat-tile__label">{stats.dictationsToday === 1 ? "dictation" : "dictations"} today</span>
          </div>
          <div className="stat-tile" title={`Compared with typing at ${TYPING_WPM} words per minute`}>
            <CountUp value={stats.minutesSavedToday} format={formatMinutes} />
            <span className="stat-tile__label">saved vs typing</span>
          </div>
          <div className="stat-tile">
            <CountUp value={stats.streakDays} />
            <span className="stat-tile__label">day streak</span>
          </div>
        </section>
      )}

      <section className="settings-group" aria-label="Shortcuts">
        <h2 className="settings-group__title">Shortcuts</h2>
        <div className="settings-group__rows">
          {SHORTCUTS.map((shortcut) => (
            <div className="settings-row" key={shortcut.label}>
              <span className="settings-row__text">
                <strong>{shortcut.label}</strong>
                <small>{shortcut.description}</small>
              </span>
              <span className="settings-row__action">
                <span className="shortcut-chip">
                  {bindingKeys(settings?.shortcuts?.[shortcut.id]).map((key) => (
                    <kbd key={key}>{key}</kbd>
                  ))}
                </span>
              </span>
            </div>
          ))}
        </div>
      </section>

      <div className="command-row command-row--secondary">
        <Button variant="secondary" icon={<MessageSquare size={16} />} onClick={() => navigate("/assistant-settings")}>
          Open assistant
        </Button>
        <Button variant="secondary" disabled={!configured || listening} icon={<AudioLines size={16} />} onClick={() => void native.startVoiceAgent()}>
          Talk to the assistant
        </Button>
        <Button variant="secondary" disabled={!configured || listening} icon={<Headphones size={16} />} onClick={() => void native.start("call")}>
          Call Mode
        </Button>
      </div>

      <section className="settings-group" aria-label="Recent activity">
        <div className="section-heading">
          <h2 className="settings-group__title">Recent activity</h2>
          {recent.length > 0 && (
            <button type="button" className="text-button" onClick={() => navigate("/history")}>
              View all
            </button>
          )}
        </div>
        {recent.length === 0 ? (
          <div className="empty-state">
            <strong>No dictations yet</strong>
            <p>Hold Ctrl + Win and start speaking.</p>
          </div>
        ) : (
          <div className="settings-group__rows">
            {recent.map((record) => (
              <button
                type="button"
                key={record.id}
                className="settings-row settings-row--interactive activity-row"
                onClick={() => navigate("/history", { state: { transcriptId: record.id } })}
              >
                <time>{new Date(record.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time>
                <span className="activity-row__body">
                  <span className="activity-row__app">{record.applicationName ?? "Unknown app"}</span>
                  <span className="activity-row__excerpt">{record.finalTranscript}</span>
                </span>
                <span className="activity-row__words">
                  {record.finalTranscript.trim().split(/\s+/).filter(Boolean).length} words
                </span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
