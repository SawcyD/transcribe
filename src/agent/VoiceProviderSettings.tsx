import { Play, RefreshCw, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../components/common/Button";
import { SettingsRow } from "../components/fluent/SettingsRow";
import { ToggleSwitch } from "../components/fluent/ToggleSwitch";
import { native, type ElevenAccount, type ElevenModel, type ElevenVoice } from "../lib/native";
import { VOICE_AGENT_VOICES } from "../lib/speech";
import type { AppSettings, CredentialStatus } from "../types/models";

interface Props {
  settings: AppSettings;
  credentials: CredentialStatus;
  update: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => Promise<void>;
  /** Saves several settings at once (switching voice sets id and name together). */
  updateMany: (changes: Partial<AppSettings>) => Promise<void>;
  onAddKey: (kind: "elevenlabs" | "openrouter") => void;
  onRemoveKey: (kind: "elevenlabs" | "openrouter") => void;
}

/** Grok's built-in voices (grok_tts.rs) and the speeds it accepts (0.7 to 1.5). */
const GROK_VOICES = ["eve", "ara", "rex", "sal", "leo"];
const GROK_SPEEDS = [0.8, 0.9, 1, 1.1, 1.2, 1.3];

/** Native commands reject with { message } objects, not Errors. */
const message = (cause: unknown) =>
  cause instanceof Error ? cause.message : typeof cause === "object" && cause && "message" in cause ? String(cause.message) : String(cause);

/**
 * Who speaks Flow's replies. Deepgram's, ElevenLabs' and Grok's settings are kept
 * separately, so switching back and forth loses nothing. Listening is
 * always Deepgram.
 */
export function VoiceProviderSettings({ settings, credentials, update, updateMany, onAddKey, onRemoveKey }: Props) {
  const eleven = settings.ttsProvider === "elevenlabs";
  const grok = settings.ttsProvider === "grok";
  const [models, setModels] = useState<ElevenModel[]>([]);
  const [voices, setVoices] = useState<ElevenVoice[] | null>(null);
  const [loadingVoices, setLoadingVoices] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [account, setAccount] = useState<ElevenAccount | null>(null);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const preview = useRef<HTMLAudioElement | null>(null);

  useEffect(() => void native.elevenlabsModels().then(setModels), []);

  const loadVoices = useCallback(async () => {
    setLoadingVoices(true);
    setVoiceError(null);
    try {
      setVoices(await native.elevenlabsVoices());
    } catch (cause) {
      setVoiceError(message(cause));
    } finally {
      setLoadingVoices(false);
    }
  }, []);

  useEffect(() => {
    if (eleven && credentials.elevenlabs && voices === null) void loadVoices();
  }, [eleven, credentials.elevenlabs, voices, loadVoices]);

  useEffect(() => {
    if (!credentials.elevenlabs) {
      setVoices(null);
      setAccount(null);
    }
  }, [credentials.elevenlabs]);

  useEffect(() => () => preview.current?.pause(), []);

  const testConnection = async () => {
    setTesting(true);
    setAccountError(null);
    try {
      setAccount(await native.elevenlabsAccount());
    } catch (cause) {
      setAccount(null);
      setAccountError(message(cause));
    } finally {
      setTesting(false);
    }
  };

  const model = models.find((item) => item.id === settings.elevenModel);
  const fallbackModel = models[0];
  const selectedVoice = voices?.find((voice) => voice.voiceId === settings.elevenVoiceId);
  const voiceMissing = voices !== null && settings.elevenVoiceId !== null && !selectedVoice;

  const togglePreview = () => {
    if (previewing) {
      preview.current?.pause();
      setPreviewing(false);
      return;
    }
    if (!selectedVoice?.previewUrl) return;
    preview.current?.pause();
    const audio = new Audio(selectedVoice.previewUrl);
    audio.onended = () => setPreviewing(false);
    audio.onerror = () => {
      setPreviewing(false);
      setVoiceError("Couldn't play the preview for this voice.");
    };
    preview.current = audio;
    setPreviewing(true);
    void audio.play().catch(() => setPreviewing(false));
  };

  const expressiveRows = (
    <>
      <SettingsRow
        label="Expressive speech"
        description={`Flow adds cues like ${grok ? "[laugh], [sigh] or whispers" : "[laughs] or [sighs]"} where they fit, and the voice performs them. They never show in the transcript.`}
        action={<ToggleSwitch label="Expressive speech" checked={settings.elevenExpressive} onChange={(value) => void update("elevenExpressive", value)} />}
      />
      {settings.elevenExpressive && (
        <SettingsRow
          label="Expression intensity"
          description="How often Flow uses them."
          action={
            <select className="settings-combo" aria-label="Expression intensity" value={settings.elevenIntensity} onChange={(event) => void update("elevenIntensity", event.target.value as AppSettings["elevenIntensity"])}>
              <option value="subtle">Subtle</option>
              <option value="balanced">Balanced</option>
              <option value="expressive">Expressive</option>
            </select>
          }
        />
      )}
    </>
  );

  return (
    <>
      <SettingsRow
        label="Speaking voice provider"
        description="Who speaks Flow's replies. Listening always uses Deepgram, whichever you pick."
        action={
          <select className="settings-combo" aria-label="Speaking voice provider" value={settings.ttsProvider} onChange={(event) => void update("ttsProvider", event.target.value as AppSettings["ttsProvider"])}>
            <option value="deepgram">Deepgram (included)</option>
            <option value="grok">Grok via OpenRouter (your account)</option>
            <option value="elevenlabs">ElevenLabs (your account)</option>
          </select>
        }
      />

      {settings.ttsProvider === "deepgram" && (
        <>
          <SettingsRow
            label="Voice agent voice"
            description="Who you hear in a live conversation. Takes effect on the next conversation."
            action={
              <select className="settings-combo" aria-label="Voice agent voice" value={settings.voiceAgentVoice} onChange={(event) => void update("voiceAgentVoice", event.target.value)}>
                {VOICE_AGENT_VOICES.map((voice) => (
                  <option key={voice.id} value={voice.id}>
                    {voice.label}
                  </option>
                ))}
              </select>
            }
          />
          <SettingsRow
            label="Expressivity"
            description="How animated the voice agent sounds."
            action={
              <select className="settings-combo" aria-label="Expressivity" value={settings.voiceAgentExpressivity} onChange={(event) => void update("voiceAgentExpressivity", Number(event.target.value))}>
                <option value={2}>2 (more animated)</option>
                <option value={1}>1</option>
                <option value={0}>0 (default)</option>
                <option value={-1}>-1</option>
                <option value={-2}>-2 (calmer)</option>
              </select>
            }
          />
        </>
      )}

      {eleven && (
        <>
          <SettingsRow
            label="ElevenLabs API key"
            description={
              accountError ??
              (account
                ? `Connected, ${account.tier} plan: ${account.used.toLocaleString()} of ${account.limit.toLocaleString()} credits used this period (from ElevenLabs). VoiceFlow sent about ${account.sessionCharacters.toLocaleString()} characters in ${account.sessionRequests} requests since it started (estimate).`
                : "From elevenlabs.io, under Developers, API keys. It needs Text to Speech, Voices read and User read. Stored in Windows Credential Manager and only ever sent to ElevenLabs.")
            }
            action={
              <span className="voice-picker">
                <span className="settings-row__value">{credentials.elevenlabs ? "Configured" : "Not set"}</span>
                {credentials.elevenlabs && (
                  <Button variant="secondary" disabled={testing} onClick={() => void testConnection()}>
                    {testing ? "Testing…" : "Test connection"}
                  </Button>
                )}
                <Button variant="secondary" onClick={() => onAddKey("elevenlabs")}>
                  {credentials.elevenlabs ? "Replace" : "Add key"}
                </Button>
                {credentials.elevenlabs && (
                  <Button variant="secondary" onClick={() => onRemoveKey("elevenlabs")}>
                    Remove
                  </Button>
                )}
              </span>
            }
          />
          <SettingsRow
            label="Model"
            description={
              model
                ? model.audioTags
                  ? "Performs audio tags like [laughs] for more natural delivery."
                  : "Fastest, but speaks plain text only."
                : `Your saved model isn't available any more, so ${fallbackModel?.label ?? "the default"} is used.`
            }
            action={
              <select className="settings-combo" aria-label="ElevenLabs model" value={model ? settings.elevenModel : (fallbackModel?.id ?? "")} onChange={(event) => void update("elevenModel", event.target.value)}>
                {models.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            }
          />
          <SettingsRow
            label="Voice"
            description={
              !credentials.elevenlabs
                ? "Add your API key to see your voices."
                : (voiceError ??
                  (loadingVoices
                    ? "Loading your voices…"
                    : voiceMissing
                      ? `“${settings.elevenVoiceName ?? "Your saved voice"}” isn't on this account any more. Pick another one.`
                      : voices?.length === 0
                        ? "This account has no voices yet. Add one in ElevenLabs, then refresh."
                        : "Voices your ElevenLabs account can use."))
            }
            action={
              <span className="voice-picker">
                <select
                  className="settings-combo"
                  aria-label="ElevenLabs voice"
                  disabled={!voices?.length}
                  value={selectedVoice ? selectedVoice.voiceId : ""}
                  onChange={(event) => {
                    const voice = voices?.find((item) => item.voiceId === event.target.value);
                    if (voice) void updateMany({ elevenVoiceId: voice.voiceId, elevenVoiceName: voice.name });
                  }}
                >
                  <option value="" disabled>
                    {voiceMissing ? `${settings.elevenVoiceName ?? "Saved voice"} (unavailable)` : "Choose a voice"}
                  </option>
                  {voices?.map((voice) => (
                    <option key={voice.voiceId} value={voice.voiceId}>
                      {voice.name}
                      {voice.category && voice.category !== "premade" ? ` (${voice.category})` : ""}
                    </option>
                  ))}
                </select>
                <Button variant="secondary" aria-label={previewing ? "Stop preview" : "Preview voice"} title={previewing ? "Stop preview" : "Preview voice"} disabled={!selectedVoice?.previewUrl} onClick={togglePreview}>
                  {previewing ? <Square size={13} /> : <Play size={13} />}
                </Button>
                <Button variant="secondary" aria-label="Refresh voices" title="Refresh voices" disabled={!credentials.elevenlabs || loadingVoices} onClick={() => void loadVoices()}>
                  <RefreshCw size={13} />
                </Button>
              </span>
            }
          />
          {(model ?? fallbackModel)?.audioTags ? expressiveRows : null}
        </>
      )}

      {grok && (
        <>
          <SettingsRow
            label="OpenRouter API key"
            description="From openrouter.ai/keys. Grok's voice costs about $15 per million characters, billed by OpenRouter. Stored in Windows Credential Manager and only ever sent to OpenRouter."
            action={
              <span className="voice-picker">
                <span className="settings-row__value">{credentials.openrouter ? "Configured" : "Not set"}</span>
                <Button variant="secondary" onClick={() => onAddKey("openrouter")}>
                  {credentials.openrouter ? "Replace" : "Add key"}
                </Button>
                {credentials.openrouter && (
                  <Button variant="secondary" onClick={() => onRemoveKey("openrouter")}>
                    Remove
                  </Button>
                )}
              </span>
            }
          />
          <SettingsRow
            label="Voice"
            description="Grok's built-in voices. Takes effect on the next conversation."
            action={
              <select className="settings-combo" aria-label="Grok voice" value={settings.grokVoice} onChange={(event) => void update("grokVoice", event.target.value)}>
                {GROK_VOICES.map((voice) => (
                  <option key={voice} value={voice}>
                    {voice[0].toUpperCase() + voice.slice(1)}
                  </option>
                ))}
              </select>
            }
          />
          <SettingsRow
            label="Speed"
            description="How fast Grok talks."
            action={
              <select className="settings-combo" aria-label="Grok speed" value={settings.grokSpeed} onChange={(event) => void update("grokSpeed", Number(event.target.value))}>
                {GROK_SPEEDS.map((speed) => (
                  <option key={speed} value={speed}>
                    {speed === 1 ? "1.0× (normal)" : `${speed}×`}
                  </option>
                ))}
              </select>
            }
          />
          {expressiveRows}
        </>
      )}
    </>
  );
}
