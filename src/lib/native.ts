import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AppSettings,
  AudioLevelPayload,
  CredentialStatus,
  DashboardStats,
  DictationMode,
  DictationSnapshot,
  DictionaryEntry,
  DictionaryEntryInput,
  TranscriptRecord,
  TransformResponse,
  ScreenContext,
  AssistantDeltaEvent,
  AssistantStateEvent,
  AssistantConversationTurn,
  AssistantChatSummary,
  AssistantChatTurn,
} from "../types/models";

export type CredentialProvider = "deepgram" | "cleanup" | "assistant" | "search" | "elevenlabs" | "openrouter";

/** An ElevenLabs speech model (see elevenlabs.rs). */
export interface ElevenModel {
  id: string;
  label: string;
  /** Performs inline audio tags like [laughs]. */
  audioTags: boolean;
}

export interface ElevenVoice {
  voiceId: string;
  name: string;
  category: string | null;
  previewUrl: string | null;
}

export interface ElevenAccount {
  tier: string;
  /** Credits used and allowed this billing period, as ElevenLabs reports them. */
  used: number;
  limit: number;
  resetsAt: number | null;
  /** VoiceFlow's own count since it started: an estimate. */
  sessionCharacters: number;
  sessionRequests: number;
}

/** A pop-up beside Flow's dock (see reminders.rs). */
export interface ToastMessage {
  title: string;
  body: string;
  /** What clicking it opens. */
  action: "planner" | "notes" | null;
}

/** A day-planner task (see planner.rs). */
export interface PlannerTask {
  id: string;
  title: string;
  /** YYYY-MM-DD */
  day: string;
  /** HH:MM, or null for any time that day */
  time: string | null;
  done: boolean;
  /** Id of the task this one comes after */
  after: string | null;
}

/** A job posting Flow found (see jobs.rs). */
export interface JobCard {
  title: string;
  company: string;
  location: string;
  /** Full-time, Part-time, Contract, ... or empty. */
  kind: string;
  snippet: string;
  url: string;
}

/** The job cards and the roadmap for the role searched. */
export interface JobBoard {
  search: string;
  cards: JobCard[];
  role: string;
  steps: { text: string; done: boolean }[];
}

/** Learning mode (see learning.rs): saved topics with sourced roadmaps and graded scenarios. */
export type ScenarioKind = "troubleshooting" | "applying";
export interface LearningScore { criterion: string; points: number; note: string }
export interface LearningAttempt { at: string; kind: ScenarioKind; scores: LearningScore[]; feedback: string }
export interface LearningLesson { fromSource: boolean; basedOn: string; points: string[]; images: string[]; candidates: string[]; board?: string | null }
/** answer is null until the question is answered (the key stays hidden). */
export interface LearningQuestion { prompt: string; options: string[]; answer: number | null; chosen: number | null }
export interface LearningQuiz {
  fromSource: boolean;
  questions: LearningQuestion[];
  explain: { prompt: string; answer: string; points: number | null; note: string };
  created: string;
}
/** A run of a lab's tests: a check (visible only) or a grade (visible and hidden). */
export interface LabRun { at: string; graded: boolean; passed: number; total: number; timedOut: boolean; output: string; failing?: string[] }
export interface Lab { id: string; title: string; story: string; task: string; folder: string; files: string[]; created: string; runs: LabRun[]; builtin?: string }

/** My Code Replay: low/high/mid each time the learner's code set mid (flowlab.rs `Trace`). */
export interface FlowLabTrace {
  states: { low: number; high: number; mid: number }[];
  result: number | null;
  error: string | null;
}

/** The built-in binary search lab as the lab view and VS Code show it (see flowlab.rs). */
export interface FlowLabView {
  id: string;
  title: string;
  task: string;
  folder: string;
  files: string[];
  steps: { title: string; done: boolean }[];
  /** The current step, from 1; null when every step passes. */
  current: number | null;
  feedback: string;
  lastCheck: { at: string; passed: number; total: number; timedOut: boolean; tests: { name: string; passed: boolean; message: string }[] } | null;
  submission: { at: string; score: number; passed: number; total: number; strength: string; improvement: string } | null;
}
export interface LearningStep {
  title: string;
  summary: string;
  sourceTitle: string;
  sourceUrl: string;
  attempts: LearningAttempt[];
  lesson?: LearningLesson | null;
  quiz?: LearningQuiz | null;
  labs?: Lab[];
}
export interface LearningScenario { step: number; kind: ScenarioKind; brief: string; started: string }
export interface LearningTopic {
  id: string;
  title: string;
  goal: string;
  updated: string;
  steps: LearningStep[];
  scenario: LearningScenario | null;
  /** Step (from 1) whose lesson and quiz the window shows; 0 for none. */
  focus?: number;
}
export interface LearningStore { active: string; topics: LearningTopic[]; sources: { title: string; url: string }[] }

export type AgentState = "connecting" | "listening" | "thinking" | "speaking" | "ended" | "error";

export const isTauri = (): boolean => "__TAURI_INTERNALS__" in window;

export const defaultSettings: AppSettings = {
  microphoneName: null,
  transcriptionProvider: "deepgram",
  transcriptionModel: "nova-3",
  language: "en-US",
  cleanupEnabled: true,
  cleanupEndpoint: "https://api.openai.com/v1",
  cleanupModel: "gpt-4.1-mini",
  cleanupStyle: "balanced",
  autoApplyTransform: null,
  pasteDelayMs: 140,
  restoreClipboard: true,
  pressEnterEnabled: false,
  saveHistory: true,
  saveAudio: false,
  sessionLimitMinutes: 20,
  noiseFloorDb: -52,
  callModeApplication: "Discord",
  callModeOutputDeviceName: null,
  theme: "system",
  buddySpeakResponses: false,
  assistantEndpoint: "https://api.openai.com/v1",
  assistantModel: "gpt-4.1-mini",
  shortcuts: {
    pushToTalk: { modifiers: ["ctrl", "win"], key: null },
    handsFree: { modifiers: ["ctrl", "win"], key: "Space" },
    commandMode: { modifiers: ["ctrl", "alt"], key: "B" },
    voiceAgent: { modifiers: ["ctrl", "alt"], key: "V" },
    cancel: { modifiers: [], key: "Escape" },
  },
  defaultMode: "push_to_talk",
  autoDetectDeveloperApps: true,
  appCleanupStyles: [
    { processName: "code.exe", style: "developer" },
    { processName: "cursor.exe", style: "developer" },
    { processName: "robloxstudiobeta.exe", style: "developer" },
    { processName: "windowsterminal.exe", style: "code_literal" },
    { processName: "powershell.exe", style: "code_literal" },
    { processName: "pwsh.exe", style: "code_literal" },
    { processName: "cmd.exe", style: "code_literal" },
    { processName: "discord.exe", style: "casual" },
  ],
  removeFillerWords: true,
  removeFalseStarts: true,
  cleanupMinWords: 8,
  keepTranscriptionWarm: true,
  assistantRememberChats: true,
  voiceAgentInterruptible: false,
  outputDeviceName: null,
  backtrackingEnabled: true,
  spokenFormattingEnabled: true,
  voiceActionsEnabled: true,
  showOverlay: true,
  showWaveform: true,
  playTones: true,
  overlayPosition: "bottom_center",
  overlayOpacity: 90,
  assistantAllowScreenContext: true,
  assistantVoice: null,
  voiceAgentVoice: "flux-kit-en",
  voiceAgentExpressivity: 1,
  voiceAgentPersonality: "friendly",
  voiceAgentCanAct: true,
  wakeWordEnabled: false,
  ttsProvider: "deepgram",
  elevenModel: "eleven_v4_turbo",
  elevenVoiceId: null,
  elevenVoiceName: null,
  grokVoice: "eve",
  grokSpeed: 1,
  elevenExpressive: true,
  elevenIntensity: "balanced",
  numerals: false,
  storeRawTranscript: true,
  storeNormalizedTranscript: true,
  storeCleanedTranscript: true,
  includeTranscriptInLogs: false,
  historyRetentionDays: 0,
  maxHistoryEntries: 0,
  confirmPasteAgain: true,
  debugLogging: false,
  closeToTray: true,
  minimizeToTray: false,
  showNotifications: true,
  lastPage: "/",
};

async function call<T>(command: string, args?: Record<string, unknown>, fallback?: T): Promise<T> {
  if (!isTauri()) {
    if (fallback !== undefined) return fallback;
    throw new Error(`${command} requires the VoiceFlow desktop runtime.`);
  }
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    // A WebView can reconnect while the development binary is recompiling or
    // restarting. Read-only calls get a safe in-memory value so a stale native
    // process cannot take down an entire settings page.
    if (fallback !== undefined) return fallback;
    throw error;
  }
}

function normalizeSettings(value: AppSettings | Partial<AppSettings>): AppSettings {
  return {
    ...defaultSettings,
    ...value,
    shortcuts: {
      ...defaultSettings.shortcuts,
      ...(value.shortcuts ?? {}),
    },
    appCleanupStyles: value.appCleanupStyles ?? defaultSettings.appCleanupStyles,
  };
}

export const native = {
  getSnapshot: () => call<DictationSnapshot>("get_dictation_snapshot", undefined, {
    state: "idle",
    interimTranscript: "",
  }),
  start: (mode: DictationMode = "push_to_talk") =>
    call<DictationSnapshot>("start_dictation", { mode }),
  finish: () => call<DictationSnapshot>("finish_dictation"),
  cancel: () => call<DictationSnapshot>("cancel_dictation"),
  history: (query = "") => call<TranscriptRecord[]>("list_transcripts", { query }, []),
  transcript: (id: string) => call<TranscriptRecord>("get_transcript", { id }),
  deleteTranscript: (id: string) => call<void>("delete_transcript", { id }),
  /** Reads text aloud on the chosen output device (plays in the native layer). */
  speakText: (text: string) => call<void>("speak_text", { text }),
  stopSpeaking: () => call<void>("stop_speaking", undefined, undefined),
  playTone: (name: "start" | "stop" | "success" | "error" | "test") => call<void>("play_tone", { name }),
  testOutputDevice: (device: string | null) => call<void>("test_output_device", { device }),
  outputDevices: () => call<string[]>("list_output_devices", undefined, []),
  setTranscriptFavorite: (id: string, favorite: boolean) => call<void>("set_transcript_favorite", { id, favorite }),
  copyText: (text: string) => call<void>("copy_text", { text }),
  pasteTranscript: (id: string) => call<void>("paste_transcript", { id }),
  pasteLatestTranscript: () => call<void>("paste_latest_transcript"),
  showHistory: () => call<void>("show_history"),
  showWhiteboard: () => call<void>("show_whiteboard"),
  openFlowProfile: () => call<void>("open_flow_profile"),
  resumeRead: () => call<string | null>("resume_read", undefined, null),
  resumeSave: (text: string) => call<void>("resume_save", { text }),
  resumeRemove: () => call<void>("resume_remove"),
  plannerTasks: () => call<PlannerTask[]>("planner_tasks", undefined, []),
  plannerSaveTask: (task: PlannerTask) => call<PlannerTask>("planner_save_task", { task }),
  plannerRemoveTask: (id: string) => call<void>("planner_remove_task", { id }),
  showPlanner: () => call<void>("show_planner", { day: null }),
  notesRead: () => call<string>("notes_read", undefined, ""),
  notesSave: (text: string) => call<void>("notes_save", { text }),
  showNotes: () => call<void>("show_notes"),
  jobsRead: () => call<JobBoard>("jobs_read", undefined, { search: "", cards: [], role: "", steps: [] }),
  openJob: (url: string) => call<void>("open_job", { url }),
  roadmapMark: (step: number, done: boolean) => call<void>("roadmap_mark", { step, done }),
  learningRead: () => call<LearningStore>("learning_read", undefined, { active: "", topics: [], sources: [] }),
  learningSelect: (id: string) => call<void>("learning_select", { id }),
  openLearningSource: (url: string) => call<void>("open_learning_source", { url }),
  learningAnswer: (topic: string, step: number, question: number, choice: number) => call<void>("learning_answer", { topic, step, question, choice }),
  /** Resolves true when a call is live and Flow heard it. */
  learningExplain: (topic: string, step: number, answer: string) => call<boolean>("learning_explain", { topic, step, answer }),
  learningImage: (url: string) => call<string>("learning_image", { url }),
  learningOpenLab: (topic: string, step: number) => call<void>("learning_open_lab", { topic, step }),
  /** Shows a step's lesson, quiz and practice in the window. */
  learningFocus: (topic: string, step: number) => call<void>("learning_focus", { topic, step }),
  /** Asks Flow for a stage of a step. Resolves true when a call is live and Flow heard it. */
  learningContinue: (topic: string, step: number, stage: "lesson" | "quiz" | "practice") => call<boolean>("learning_continue", { topic, step, stage }),
  flowlabStart: () => call<FlowLabView>("flowlab_start"),
  flowlabView: (id: string) => call<FlowLabView>("flowlab_view", { id }),
  flowlabAct: (id: string, action: "check" | "hint" | "submit") => call<FlowLabView>("flowlab_act", { id, action }),
  flowlabTrace: (nums: number[], target: number) => call<FlowLabTrace>("flowlab_trace", { nums, target }),
  /** The whiteboard's lesson bar moved, paused or resumed. Resolves true when a call is live and Flow heard it. */
  lessonBar: (event: "moved" | "paused" | "resumed", step: number, total: number) => call<boolean>("lesson_bar", { event, step, total }, false),
  /** Saves a new whiteboard lesson's board on the learning step whose lesson is open. */
  learningLessonBoard: (name: string) => call<void>("learning_lesson_board", { name }),
  /** Opens the whiteboard on a saved board. */
  openWhiteboardBoard: (name: string) => call<void>("show_whiteboard_board", { name }),
  /** Opens the whiteboard on the binary search visualizer. */
  showBinarySearch: async (options: { mode?: "worked" | "replay"; nums?: number[]; target?: number } = {}) => {
    await call<void>("show_whiteboard");
    if (isTauri()) await emitTo("whiteboard", "binary-search-show", options);
  },
  listWhiteboards: () => call<string[]>("list_whiteboards", undefined, []),
  loadWhiteboard: (name: string) => call<string | null>("load_whiteboard", { name }, null),
  saveWhiteboard: (name: string, content: string) => call<void>("save_whiteboard", { name, content }),
  openDataFolder: (target: "logs" | "database") => call<void>("open_data_folder", { target }),
  diagnosticReport: () => call<string>("diagnostic_report"),
  clearHistory: () => call<number>("clear_history"),
  settings: async () => normalizeSettings(await call<AppSettings>("get_settings", undefined, defaultSettings)),
  saveSettings: (settings: AppSettings) => call<AppSettings>("save_settings", { settings }),
  credentialStatus: () => call<CredentialStatus>("credential_status", undefined, {
    deepgram: false,
    cleanup: false,
    assistant: false,
    search: false,
    elevenlabs: false,
    openrouter: false,
  }),
  setCredential: (provider: CredentialProvider, secret: string) => call<void>("set_provider_credential", { provider, secret }),
  deleteCredential: (provider: CredentialProvider) => call<void>("delete_provider_credential", { provider }),
  elevenlabsModels: () => call<ElevenModel[]>("elevenlabs_models", undefined, []),
  elevenlabsVoices: () => call<ElevenVoice[]>("elevenlabs_voices"),
  elevenlabsAccount: () => call<ElevenAccount>("elevenlabs_account"),
  microphones: () => call<string[]>("list_microphones", undefined, ["System default microphone"]),
  dictionary: () => call<DictionaryEntry[]>("list_dictionary_entries", undefined, []),
  saveDictionaryEntry: (id: string | null, entry: DictionaryEntryInput) => call<DictionaryEntry>("save_dictionary_entry", { id, entry }),
  deleteDictionaryEntry: (id: string) => call<void>("delete_dictionary_entry", { id }),
  stats: () => call<DashboardStats>("dashboard_stats", undefined, {
    dailyWords: 0,
    dailySessions: 0,
    estimatedMinutesSaved: 0,
  }),
  transform: (text: string, transformId: string) => call<TransformResponse>("transform_text", {
    request: { text, transformId },
  }),
  captureScreenContext: () => call<ScreenContext>("capture_screen_context"),
  openAssistantDrawer: (screenContext: ScreenContext) => call<void>("open_assistant_drawer", { screenContext }),
  pendingAssistantContext: () => call<ScreenContext | null>("get_pending_assistant_context", undefined, null),
  pendingAssistantVoicePrompt: () => call<string | null>("get_pending_assistant_voice_prompt", undefined, null),
  /** Starts a streamed answer; resolves to the request id (not the answer). */
  askAssistant: (prompt: string, screenContext: ScreenContext | null, history: AssistantConversationTurn[] = [], chatId: string | null = null) =>
    call<string>("ask_assistant", { request: { prompt, screenContext, history, chatId } }),
  startVoiceAgent: () => call<void>("start_voice_agent"),
  stopVoiceAgent: () => call<void>("stop_voice_agent"),
  /** Typed text and pasted images (data: URLs) for the running voice conversation. */
  agentSendMessage: (text: string, images: string[]) => call<void>("agent_send_message", { text, images }),
  assistantChats: () => call<AssistantChatSummary[]>("list_assistant_chats", undefined, []),
  assistantChat: (id: string) => call<AssistantChatTurn[]>("get_assistant_chat", { id }, []),
  deleteAssistantChat: (id: string) => call<void>("delete_assistant_chat", { id }),
};

export const events = {
  state: (handler: (value: DictationSnapshot) => void): Promise<UnlistenFn> =>
    isTauri()
      ? listen<DictationSnapshot>("dictation-state", ({ payload }) => handler(payload))
      : Promise.resolve(() => undefined),
  audio: (handler: (value: AudioLevelPayload) => void): Promise<UnlistenFn> =>
    isTauri()
      ? listen<AudioLevelPayload>("audio-level", ({ payload }) => handler(payload))
      : Promise.resolve(() => undefined),
  assistantState: (handler: (value: AssistantStateEvent) => void): Promise<UnlistenFn> =>
    isTauri() ? listen<AssistantStateEvent>("assistant-state", ({ payload }) => handler(payload)) : Promise.resolve(() => undefined),
  assistantDelta: (handler: (value: AssistantDeltaEvent) => void): Promise<UnlistenFn> =>
    isTauri() ? listen<AssistantDeltaEvent>("assistant-delta", ({ payload }) => handler(payload)) : Promise.resolve(() => undefined),
  assistantScreenContext: (handler: (value: ScreenContext) => void): Promise<UnlistenFn> =>
    isTauri() ? listen<ScreenContext>("assistant-screen-context", ({ payload }) => handler(payload)) : Promise.resolve(() => undefined),
  /** Route changes requested from outside the webview, e.g. the tray's Settings item. */
  navigate: (handler: (route: string) => void): Promise<UnlistenFn> =>
    isTauri() ? listen<string>("navigate", ({ payload }) => handler(payload)) : Promise.resolve(() => undefined),
  assistantVoicePrompt: (handler: (value: { prompt: string; screenContext: ScreenContext | null }) => void): Promise<UnlistenFn> =>
    isTauri()
      ? listen<{ prompt: string; screenContext: ScreenContext | null }>("assistant-voice-prompt", ({ payload }) => handler(payload))
      : Promise.resolve(() => undefined),
  agentState: (handler: (value: { state: AgentState; message: string | null }) => void): Promise<UnlistenFn> =>
    isTauri() ? listen<{ state: AgentState; message: string | null }>("agent-state", ({ payload }) => handler(payload)) : Promise.resolve(() => undefined),
  agentTranscript: (handler: (value: { role: string; content: string }) => void): Promise<UnlistenFn> =>
    isTauri() ? listen<{ role: string; content: string }>("agent-transcript", ({ payload }) => handler(payload)) : Promise.resolve(() => undefined),
  agentLevel: (handler: (value: number) => void): Promise<UnlistenFn> =>
    isTauri() ? listen<number>("agent-level", ({ payload }) => handler(payload)) : Promise.resolve(() => undefined),
  /** Flow asking the whiteboard to draw, read or erase; answered with "whiteboard-result". */
  whiteboardRequest: (handler: (value: { id: string; action: string; arguments: string }) => void): Promise<UnlistenFn> =>
    isTauri()
      ? listen<{ id: string; action: string; arguments: string }>("whiteboard-request", ({ payload }) => handler(payload))
      : Promise.resolve(() => undefined),
  notesChanged: (handler: () => void): Promise<UnlistenFn> =>
    isTauri() ? listen("notes-changed", () => handler()) : Promise.resolve(() => undefined),
  jobsChanged: (handler: () => void): Promise<UnlistenFn> =>
    isTauri() ? listen("jobs-changed", () => handler()) : Promise.resolve(() => undefined),
  /** Open a saved board (from the learning window). */
  boardOpen: (handler: (name: string) => void): Promise<UnlistenFn> =>
    isTauri() ? listen<string>("board-open", ({ payload }) => handler(payload)) : Promise.resolve(() => undefined),
  binarySearchShow: (handler: (options: { mode?: "worked" | "replay"; nums?: number[]; target?: number }) => void): Promise<UnlistenFn> =>
    isTauri() ? listen<{ mode?: "worked" | "replay"; nums?: number[]; target?: number }>("binary-search-show", ({ payload }) => handler(payload ?? {})) : Promise.resolve(() => undefined),
  learningChanged: (handler: () => void): Promise<UnlistenFn> =>
    isTauri() ? listen("learning-changed", () => handler()) : Promise.resolve(() => undefined),
  toastShow: (handler: (toast: ToastMessage) => void): Promise<UnlistenFn> =>
    isTauri() ? listen<ToastMessage>("toast-show", ({ payload }) => handler(payload)) : Promise.resolve(() => undefined),
  plannerChanged: (handler: () => void): Promise<UnlistenFn> =>
    isTauri() ? listen("planner-changed", () => handler()) : Promise.resolve(() => undefined),
  plannerShowDay: (handler: (day: string) => void): Promise<UnlistenFn> =>
    isTauri() ? listen<string>("planner-show-day", ({ payload }) => handler(payload)) : Promise.resolve(() => undefined),
  assistantPlacement: (handler: (value: "above" | "below") => void): Promise<UnlistenFn> =>
    isTauri() ? listen<"above" | "below">("assistant-placement", ({ payload }) => handler(payload)) : Promise.resolve(() => undefined),
};
