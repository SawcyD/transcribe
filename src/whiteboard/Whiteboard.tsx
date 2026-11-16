import { CaptureUpdateAction, convertToExcalidrawElements, Excalidraw } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { parseMermaidToExcalidraw } from "@excalidraw/mermaid-to-excalidraw";
import { emit } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { events, isTauri, native } from "../lib/native";
import { BinarySearchPanel, type Frame, type Mode } from "./BinarySearchPanel";
import { applyLesson, isMark, withoutMarks } from "./boardScene";
import { checkPlan, expand, LESSON_PREFIX, outline, sceneAt, type Box } from "./lesson";
import { LessonBar } from "./LessonBar";
import { boardName, move, NO_LESSON, stepReply, type LessonMove, type SavedLesson } from "./lessonRunner";
import { frameSkeletons, VIZ_PREFIX } from "./vizScene";

const LAST_BOARD_KEY = "voiceflow.whiteboard.last";
/** Where the single unnamed board lived before boards were saved as files. */
const LEGACY_KEY = "voiceflow.whiteboard";
/** Must match `whiteboard_path` in commands.rs. */
const VALID_NAME = /^[\p{L}\p{N} _-]{1,60}$/u;
const BAD_NAME = "Board names can use letters, numbers, spaces, - and _ (60 at most).";

// The handwriting fonts ship with the app (public/excalidraw/fonts). Left
// alone, Excalidraw fetches them from a CDN, which the app's CSP blocks.
(window as unknown as { EXCALIDRAW_ASSET_PATH: string }).EXCALIDRAW_ASSET_PATH = "/excalidraw/";

type Elements = ReturnType<typeof convertToExcalidrawElements>;
type Skeletons = Parameters<typeof convertToExcalidrawElements>[0];

/** The whole reveal takes at most this long, however many shapes there are. */
const REVEAL_MS = 2_400;
const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/**
 * Adds elements, optionally moved to the free space right of what's there,
 * revealing them a shape at a time (each with its label) so the drawing
 * builds up while Flow talks instead of popping in all at once. Returns how many.
 */
async function place(api: ExcalidrawImperativeAPI, fresh: Elements, intoFreeSpace: boolean): Promise<number> {
  if (fresh.length === 0) throw new Error("there was nothing to draw");
  const existing = api.getSceneElements();
  let placed = fresh;
  if (intoFreeSpace && existing.length > 0) {
    const shiftX = Math.max(...existing.map((element) => element.x + element.width)) + 120 - Math.min(...fresh.map((element) => element.x));
    const shiftY = Math.min(...existing.map((element) => element.y)) - Math.min(...fresh.map((element) => element.y));
    placed = fresh.map((element) => ({ ...element, x: element.x + shiftX, y: element.y + shiftY })) as Elements;
  }
  // Frame the finished drawing first, so the view doesn't jump as it grows.
  api.scrollToContent(placed, { fitToContent: true, animate: true });
  // Arrows and lines last, once the shapes they connect are there.
  const isConnector = (element: Elements[number]) => element.type === "arrow" || element.type === "line";
  const labelsOf = (id: string) => placed.filter((element) => element.type === "text" && element.containerId === id);
  const groups = [...placed.filter((element) => !isConnector(element)), ...placed.filter(isConnector)]
    .filter((element) => !(element.type === "text" && element.containerId))
    .map((element) => [element, ...labelsOf(element.id)]);
  const step = Math.min(160, REVEAL_MS / groups.length);
  for (const group of groups) {
    // Read the scene each time, so the user's own edits meanwhile are kept.
    api.updateScene({ elements: [...api.getSceneElements(), ...group] });
    await sleep(step);
  }
  return placed.length;
}

/** Puts an image (fetched by the app) on the board, at most 420 px wide. */
async function addImage(api: ExcalidrawImperativeAPI, args: { dataURL: string; mimeType: string; link?: string; x?: number; y?: number; width?: number }): Promise<string> {
  const size = await new Promise<{ width: number; height: number }>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new Error("the image could not be decoded"));
    image.src = args.dataURL;
  });
  const width = Math.min(Number(args.width) || 420, size.width, 800);
  const fileId = crypto.randomUUID();
  api.addFiles([{ id: fileId as never, dataURL: args.dataURL as never, mimeType: args.mimeType as never, created: Date.now() }]);
  const [element] = convertToExcalidrawElements(
    [{ type: "image", fileId: fileId as never, x: Number(args.x) || 0, y: Number(args.y) || 0, width, height: Math.round((width * size.height) / size.width), ...(args.link ? { link: args.link } : {}) }] as Skeletons,
    { regenerateIds: false },
  );
  await place(api, [{ ...element, status: "saved" }] as Elements, args.x === undefined);
  return `Added the image${args.link ? `, linked to ${args.link}` : ""}.`;
}

/** What Flow gets back from `read_whiteboard`: the board as a compact list. */
function describe(api: ExcalidrawImperativeAPI): string {
  const elements = withoutMarks(api.getSceneElements());
  if (elements.length === 0) return "The whiteboard is empty.";
  const items = elements.slice(0, 200).map((element) => ({
    id: element.id,
    type: element.type,
    x: Math.round(element.x),
    y: Math.round(element.y),
    width: Math.round(element.width),
    height: Math.round(element.height),
    ...(element.type === "text" ? { text: element.text, ...(element.containerId ? { inside: element.containerId } : {}) } : {}),
    ...(element.backgroundColor !== "transparent" ? { backgroundColor: element.backgroundColor } : {}),
    ...(element.link ? { link: element.link } : {}),
  }));
  return `${JSON.stringify(items)}\nFreehand drawings and images are listed but their contents can't be read here.`;
}

/** Converts skeletons, tagging every element (labels included) so it can be found again. */
function convertTagged(skeletons: Skeletons, tag: "lesson" | "flowMark"): Elements {
  return convertToExcalidrawElements(skeletons, { regenerateIds: false }).map((element) => ({ ...element, customData: { ...element.customData, [tag]: true } })) as Elements;
}

/** Draws a lesson step and returns its outlines and tags, so the view can follow them. */
function drawStep(api: ExcalidrawImperativeAPI, lesson: SavedLesson): Elements {
  const { shapes, marks } = sceneAt(lesson.plan, lesson.at);
  const fresh = convertTagged(shapes, "lesson");
  const overlay = convertTagged(marks, "flowMark");
  api.updateScene({ elements: applyLesson(api.getSceneElements() as Elements, fresh, overlay), captureUpdate: CaptureUpdateAction.NEVER });
  return overlay;
}

/** A saved lesson read back from a board file, or null if it isn't usable. */
function readLesson(raw: unknown): SavedLesson | null {
  if (typeof raw !== "object" || raw === null) return null;
  const saved = raw as { plan?: unknown; at?: unknown; paused?: unknown };
  const checked = checkPlan(saved.plan);
  if (!checked.ok) return null;
  const at = Math.min(Math.max(Math.trunc(Number(saved.at)) || 1, 1), checked.plan.steps.length);
  return { plan: checked.plan, at, paused: saved.paused === true };
}

/** What `handle` needs from the window beyond the canvas. */
interface Board {
  name: () => string;
  names: () => Promise<string[]>;
  open: (name: string, lesson?: SavedLesson) => Promise<void>;
  lesson: () => SavedLesson | null;
  step: (action: LessonMove) => Promise<string>;
}

/** Elements Flow means by these ids: element ids, or parts of the open lesson. */
function resolve(api: ExcalidrawImperativeAPI, ids: string[], lesson: SavedLesson | null): { found: Elements; unknown: string[] } {
  const elements = withoutMarks(api.getSceneElements()) as Elements;
  const found: Elements = [];
  const unknown: string[] = [];
  for (const id of ids) {
    const direct = elements.filter((element) => element.id === id);
    const parts = direct.length ? [] : ((lesson && expand(lesson.plan, id)) ?? []);
    const matched = direct.length ? direct : elements.filter((element) => parts.some((leaf) => element.id === `${LESSON_PREFIX}${leaf}`));
    if (matched.length) found.push(...matched);
    else unknown.push(id);
  }
  return { found, unknown };
}

const ADHOC = "adhoc";

/** Carries out one request from Flow (see `ask_whiteboard` in commands.rs). */
async function handle(api: ExcalidrawImperativeAPI, board: Board, action: string, rawArguments: string): Promise<string> {
  const args = rawArguments ? JSON.parse(rawArguments) : {};
  const ids: string[] = Array.isArray(args.ids) ? args.ids.map(String) : [];
  switch (action) {
    case "mermaid": {
      const { elements: skeleton, files } = await parseMermaidToExcalidraw(String(args.mermaid ?? ""));
      if (files) api.addFiles(Object.values(files));
      return `Drew a diagram with ${await place(api, convertToExcalidrawElements(skeleton), true)} elements.`;
    }
    case "add": {
      if (!Array.isArray(args.elements) || args.elements.length === 0) throw new Error("elements must be a non-empty array");
      // Flow's own ids are kept so it can connect arrows and erase things later.
      const fresh = convertToExcalidrawElements(args.elements as Skeletons, { regenerateIds: false });
      return `Added ${await place(api, fresh, args.position !== "as_given")} elements.`;
    }
    case "image":
      return addImage(api, args);
    case "read":
      return describe(api);
    case "erase": {
      const gone = new Set(ids);
      const all = api.getSceneElements();
      // A shape's label is its own element; it goes with the shape.
      const kept = all.filter((element) => !gone.has(element.id) && !(element.type === "text" && element.containerId && gone.has(element.containerId)));
      api.updateScene({ elements: kept });
      return `Erased ${all.length - kept.length} elements.`;
    }
    case "clear":
      api.resetScene();
      return "Cleared the whiteboard.";
    case "boards": {
      const names = await board.names();
      return `Open: ${board.name()}. Saved: ${names.join(", ") || "none"}.`;
    }
    case "open_board": {
      const name = String(args.name ?? "").trim();
      if (!VALID_NAME.test(name)) return BAD_NAME;
      await board.open(name);
      return `Opened "${name}".`;
    }
    case "highlight": {
      const others = api.getSceneElements().filter((element) => !(isMark(element) && element.id.includes(ADHOC)));
      if (ids.length === 0) {
        api.updateScene({ elements: others, captureUpdate: CaptureUpdateAction.NEVER });
        return "Cleared the highlight.";
      }
      const { found, unknown } = resolve(api, ids, board.lesson());
      if (unknown.length) return `Nothing on the board has the id ${unknown.join(", ")}. Call read_whiteboard for ids.`;
      const boxes: Box[] = found.map(({ x, y, width, height }) => ({ x, y, width, height }));
      const marks = convertTagged(outline(boxes, args.label ? String(args.label).slice(0, 40) : undefined, ADHOC), "flowMark");
      api.updateScene({ elements: [...others, ...marks], captureUpdate: CaptureUpdateAction.NEVER });
      api.scrollToContent([...found, ...marks], { fitToContent: false, animate: true });
      return `Highlighted ${ids.join(", ")}.`;
    }
    case "focus": {
      const { found, unknown } = resolve(api, ids, board.lesson());
      if (unknown.length) return `Nothing on the board has the id ${unknown.join(", ")}. Call read_whiteboard for ids.`;
      api.scrollToContent(found, { fitToContent: true, animate: true });
      return "Moved the view.";
    }
    case "update": {
      const changes: { id: string; text?: unknown; x?: unknown; y?: unknown; backgroundColor?: unknown; strokeColor?: unknown }[] = Array.isArray(args.elements) ? args.elements : [];
      const all = api.getSceneElements();
      const missing = changes.filter((change) => !all.some((element) => element.id === change.id)).map((change) => change.id);
      if (missing.length) return `Nothing on the board has the id ${missing.join(", ")}. Call read_whiteboard for ids.`;
      const byId = new Map(changes.map((change) => [change.id, change]));
      let count = 0;
      const updated = all.map((element) => {
        // A shape's new text goes to its label, which is its own element.
        const own = byId.get(element.id);
        const asLabel = element.type === "text" && element.containerId ? byId.get(element.containerId) : undefined;
        if (!own && !asLabel) return element;
        const next: Record<string, unknown> = { ...element, version: element.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31) };
        if (own) {
          count += 1;
          if (typeof own.x === "number") next.x = own.x;
          if (typeof own.y === "number") next.y = own.y;
          if (typeof own.backgroundColor === "string") next.backgroundColor = own.backgroundColor;
          if (typeof own.strokeColor === "string") next.strokeColor = own.strokeColor;
        }
        const text = (own && element.type === "text" ? own.text : asLabel?.text) as unknown;
        if (typeof text === "string" && element.type === "text") Object.assign(next, { text, originalText: text });
        // A moved shape takes its label with it.
        if (asLabel && !own) {
          const shape = all.find((candidate) => candidate.id === (element as { containerId?: string }).containerId);
          if (shape && typeof asLabel.x === "number") next.x = element.x + (asLabel.x - shape.x);
          if (shape && typeof asLabel.y === "number") next.y = element.y + (asLabel.y - shape.y);
        }
        return next as typeof element;
      });
      api.updateScene({ elements: updated });
      return `Changed ${count} elements.`;
    }
    case "lesson_start": {
      const checked = checkPlan(args);
      if (!checked.ok) return `That lesson plan can't be drawn: ${checked.problem} Fix it and send it again.`;
      const name = boardName(checked.plan.title, await board.names());
      const lesson: SavedLesson = { plan: checked.plan, at: 1, paused: false };
      await board.open(name, lesson);
      void native.learningLessonBoard(name).catch(() => undefined);
      return `Opened the board "${name}". ${stepReply(lesson)}`;
    }
    case "lesson_next":
      return board.step({ type: "next" });
    case "lesson_resume":
      return board.step({ type: "resume" });
    case "lesson_goto":
      return board.step({ type: "goto", step: Number(args.step) });
    default:
      throw new Error(`unknown whiteboard action "${action}"`);
  }
}

/** A visualizer shape (or its label): redrawn freely, never saved with the board. */
const isViz = (element: { id: string; customData?: Record<string, unknown> }) => element.customData?.bsviz === true || element.id.startsWith(VIZ_PREFIX);

/** Puts one visualizer frame on the board without touching the learner's own shapes or undo history. */
function drawViz(api: ExcalidrawImperativeAPI, frame: Frame | null) {
  const fresh = frame ? convertToExcalidrawElements(frameSkeletons(frame), { regenerateIds: false }).map((element) => ({ ...element, customData: { ...element.customData, bsviz: true } })) : [];
  const kept = api.getSceneElements().filter((element) => !isViz(element));
  api.updateScene({ elements: [...kept, ...fresh] as Elements, captureUpdate: CaptureUpdateAction.NEVER });
}

/**
 * A shared Excalidraw board: you draw by hand, Flow draws through the tools in
 * voice_agent.rs. Boards are saved by name as files (with their pasted
 * images and any lesson) and reopen where you left off.
 */
export function Whiteboard() {
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [boards, setBoards] = useState<string[]>([]);
  const [board, setBoard] = useState(() => localStorage.getItem(LAST_BOARD_KEY) ?? "Untitled");
  const boardRef = useRef(board);
  // The open board's lesson; the ref is what Flow's requests read.
  const [lesson, setLessonState] = useState<SavedLesson | null>(null);
  const lessonRef = useRef<SavedLesson | null>(null);
  const setLesson = (value: SavedLesson | null) => {
    lessonRef.current = value;
    setLessonState(value);
  };
  // The name being typed for a new board, or null when not naming one.
  const [naming, setNaming] = useState<string | null>(null);
  // False while a board is loading, so the empty canvas isn't saved over it.
  const loaded = useRef(false);
  const saveTimer = useRef<number | undefined>(undefined);
  // The binary search visualizer, when open, and the options it opened with.
  const [viz, setViz] = useState<{ mode?: Mode; nums?: number[]; target?: number; key: number } | null>(null);
  const framed = useRef(false);

  const save = useCallback(
    async (name: string) => {
      window.clearTimeout(saveTimer.current);
      if (!api || !loaded.current) return;
      const elements = withoutMarks(api.getSceneElements().filter((element) => !isViz(element)));
      const used = new Set(elements.flatMap((element) => (element.type === "image" && element.fileId ? [element.fileId as string] : [])));
      const files = Object.fromEntries(Object.entries(api.getFiles()).filter(([id]) => used.has(id)));
      const saved = lessonRef.current;
      await native.saveWhiteboard(name, JSON.stringify({ elements, files, ...(saved ? { lesson: saved } : {}) })).catch(() => undefined);
    },
    [api],
  );

  /** Saves the open board, then opens another (a new one is created empty, or with a lesson). */
  const openNow = async (name: string, start?: SavedLesson) => {
    if (!api) return;
    if (loaded.current) await save(boardRef.current);
    loaded.current = false;
    const [names, content] = await Promise.all([native.listWhiteboards(), native.loadWhiteboard(name)]);
    let scene: { elements?: Elements; files?: Record<string, never>; lesson?: unknown } = {};
    try {
      // The pre-files board only ever comes back as the very first one.
      scene = content ? JSON.parse(content) : names.length === 0 && !start ? { elements: JSON.parse(localStorage.getItem(LEGACY_KEY) ?? "[]") } : {};
    } catch {
      // An unreadable file opens as an empty board instead of breaking the window.
    }
    api.resetScene();
    if (scene.files) api.addFiles(Object.values(scene.files));
    api.updateScene({ elements: scene.elements ?? [] });
    const saved = start ?? readLesson(scene.lesson);
    setLesson(saved);
    if (saved) drawStep(api, saved);
    api.scrollToContent(undefined, { fitToContent: true });
    boardRef.current = name;
    setBoard(name);
    setBoards(names.includes(name) ? names : [...names, name].sort());
    localStorage.setItem(LAST_BOARD_KEY, name);
    loaded.current = true;
    if (start) await save(name);
  };
  // One open at a time: the restore of the last board on load and a lesson
  // from Flow can arrive together, and interleaved they left the canvas
  // showing one board while the app thought another was open.
  const opening = useRef<Promise<void>>(Promise.resolve());
  const open = (name: string, start?: SavedLesson): Promise<void> => {
    const run = opening.current.then(() => openNow(name, start));
    opening.current = run.catch(() => undefined);
    return run;
  };
  const openRef = useRef(open);
  openRef.current = open;

  /** Moves the lesson and redraws it; the reply is for Flow. */
  const step = async (action: LessonMove): Promise<string> => {
    const current = lessonRef.current;
    if (!api || !current) return NO_LESSON;
    const moved = move(current, action);
    setLesson(moved.lesson);
    if (moved.lesson.at !== current.at) {
      // Centre on what the step points at, clear of the lesson bar.
      const marks = drawStep(api, moved.lesson);
      if (marks.length) api.scrollToContent(marks, { fitToContent: false, animate: true });
    }
    await save(boardRef.current);
    return moved.reply;
  };
  const stepRef = useRef(step);
  stepRef.current = step;

  // Open the last board once the canvas is ready.
  useEffect(() => {
    if (api) void openRef.current(boardRef.current);
  }, [api]);

  // "Open on whiteboard" from the learning window.
  useEffect(() => {
    const subscription = events.boardOpen((name) => {
      if (VALID_NAME.test(name)) void openRef.current(name);
    });
    return () => void subscription.then((unlisten) => unlisten());
  }, []);

  // "Show binary search" from Flow or the lab view.
  useEffect(() => {
    const subscription = events.binarySearchShow((options) => {
      framed.current = false;
      // Flow's arguments come from a model: keep only well-formed ones.
      const nums = Array.isArray(options.nums) && options.nums.every((value) => Number.isInteger(value)) ? options.nums : undefined;
      const target = Number.isInteger(options.target) ? options.target : undefined;
      const mode = options.mode === "replay" ? "replay" : "worked";
      setViz({ mode, nums, target, key: Date.now() });
    });
    return () => void subscription.then((unlisten) => unlisten());
  }, []);

  const draw = useCallback(
    (frame: Frame) => {
      if (!api) return;
      drawViz(api, frame);
      if (!framed.current) {
        framed.current = true;
        api.scrollToContent(api.getSceneElements().filter(isViz), { fitToContent: true, animate: true });
      }
    },
    [api],
  );
  const trace = useCallback((nums: number[], target: number) => native.flowlabTrace(nums, target), []);
  const closeViz = useCallback(() => {
    if (api) drawViz(api, null);
    setViz(null);
  }, [api]);

  // Flow's requests.
  useEffect(() => {
    if (!api) return;
    const control: Board = {
      name: () => boardRef.current,
      names: () => native.listWhiteboards(),
      open: (name, start) => openRef.current(name, start),
      lesson: () => lessonRef.current,
      step: (action) => stepRef.current(action),
    };
    const subscription = events.whiteboardRequest(async ({ id, action, arguments: rawArguments }) => {
      let text: string;
      try {
        text = await handle(api, control, action, rawArguments);
      } catch (cause) {
        text = `That could not be drawn (${cause instanceof Error ? cause.message : String(cause)}). Fix it and try again.`;
      }
      if (isTauri()) void emit("whiteboard-result", { id, text });
    });
    return () => void subscription.then((unlisten) => unlisten());
  }, [api]);

  /** The lesson bar: moves the drawing, and tells Flow when a call is live. */
  const barMove = (action: LessonMove) => {
    const before = lessonRef.current?.at;
    void step(action).then(() => {
      const after = lessonRef.current;
      if (!after) return;
      const event = action.type === "pause" ? "paused" : action.type === "unpause" ? "resumed" : after.at !== before ? "moved" : null;
      if (event) void native.lessonBar(event, after.at, after.plan.steps.length).catch(() => undefined);
    });
  };

  return (
    <div className="whiteboard">
      <Excalidraw
        excalidrawAPI={setApi}
        theme={window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark"}
        onChange={() => {
          window.clearTimeout(saveTimer.current);
          saveTimer.current = window.setTimeout(() => void save(boardRef.current), 800);
        }}
        renderTopRightUI={() => (
          <div className="whiteboard-boards">
            {naming === null ? (
              <>
                <button
                  type="button"
                  title="Step through binary search, or replay your lab code"
                  onClick={() => {
                    framed.current = false;
                    setViz({ key: Date.now() });
                  }}
                >
                  Binary search
                </button>
                <select aria-label="Whiteboard" title="Saved whiteboards" value={board} onChange={(event) => void open(event.target.value)}>
                  {boards.map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
                <button type="button" title="Start a new whiteboard" onClick={() => setNaming("")}>
                  New
                </button>
              </>
            ) : (
              <input
                autoFocus
                aria-label="New whiteboard name"
                placeholder="Name it, then press Enter"
                value={naming}
                onChange={(event) => setNaming(event.target.value)}
                onBlur={() => setNaming(null)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setNaming(null);
                  if (event.key === "Enter" && VALID_NAME.test(naming.trim())) {
                    void open(naming.trim());
                    setNaming(null);
                  }
                }}
              />
            )}
          </div>
        )}
      />
      {viz && <BinarySearchPanel key={viz.key} initial={viz} draw={draw} trace={trace} onClose={closeViz} />}
      {lesson && <LessonBar lesson={lesson} onMove={barMove} />}
    </div>
  );
}
