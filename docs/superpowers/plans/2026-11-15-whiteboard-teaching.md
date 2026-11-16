# Whiteboard Teaching Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Flow teaches on the whiteboard from a lesson plan the whiteboard draws, steps through and remembers, and Flow gains board control (new/switch/list boards, highlight, edit, focus).

**Architecture:** The lesson engine is pure TypeScript in the whiteboard window (`lesson.ts`: check, layout, state per step; `lessonRunner.ts`: moving through steps). `Whiteboard.tsx` applies its output to Excalidraw and saves `{ plan, at, paused }` in the board file. Rust only declares voice tools and forwards them through the existing `commands::ask_whiteboard(app, action, json)` request/reply path.

**Tech Stack:** Tauri 2, React 19, `@excalidraw/excalidraw`, vitest + Testing Library, Rust (serde_json, tokio).

**Spec:** `docs/superpowers/specs/2026-11-15-whiteboard-teaching-design.md`

## Global Constraints

- No fork of Excalidraw; no new dependencies.
- Limits from the spec: 1 to 6 blocks, 3 to 12 steps per lesson. Block types: `array`, `tree`, `chain`, `table`, `note`.
- A lesson always gets its own board named `Lesson - <title>`; board names must match `VALID_NAME` in `Whiteboard.tsx` (`/^[\p{L}\p{N} _-]{1,60}$/u`).
- Lesson shape ids start `lesson-`. Highlight/tag overlay ids start `flowmark-` and carry `customData.flowMark = true`; overlays are never saved, never returned by `read_whiteboard`, and are added with `CaptureUpdateAction.NEVER`.
- The user's own shapes on a lesson board are never changed or removed by stepping.
- Flow cannot delete or rename boards.
- The binary search visualizer (`BinarySearchPanel`, `vizScene.ts`) is not changed.
- Problems are returned as plain sentences Flow can say and act on; nothing a model sends may throw past `handle`.
- Colours follow `vizScene.ts`: ink `#1e1e1e`, accent `#6741d9`, highlight fill `#d0bfff`, dim fill `#e9ecef`, dim text `#868e96`.
- The working tree has uncommitted Flow Learn changes. Ask the user to commit them before Task 1; commit steps below need the user's go-ahead.

## Review Focus

1. **A plan naming a part that doesn't exist, or with wrong types** (a model wrote it): `checkPlan` returns a sentence naming the bad part; nothing throws. Test in Task 1.
2. **Lopsided or deep trees** (only left children, 5 levels): no two node boxes overlap. Test in Task 2.
3. **Lesson tools at the edges**: no lesson on the open board, `next` on the last step, `goto` 0 or past the end, `next` while paused: each returns a sentence and leaves `at` valid. Test in Task 3.
4. **A title that isn't a legal board name** (`C++: pointers/refs`, 90 characters, a name already taken): `boardName` still returns a valid, unused name. Test in Task 3.
5. **The user draws on a lesson board, then steps**: their shapes survive every step and overlays are absent from the saved file. Test in Task 4.

---

### Task 1: Lesson plan types and checking

**Files:**
- Create: `src/whiteboard/lesson.ts`
- Test: `src/whiteboard/lesson.test.ts`

**Interfaces:**
- Produces:
```ts
export const MAX_BLOCKS = 6, MIN_STEPS = 3, MAX_STEPS = 12;
export interface TreeNode { id: string; label: string; left?: TreeNode; right?: TreeNode; children?: TreeNode[] }
export type Block =
  | { id: string; type: "array"; values: (string | number)[]; title?: string }
  | { id: string; type: "tree"; root: TreeNode; title?: string }
  | { id: string; type: "chain"; items: string[]; arrows?: boolean; title?: string }
  | { id: string; type: "table"; columns: string[]; rows: string[][]; title?: string }
  | { id: string; type: "note"; text: string };
export interface LessonStep { say: string; show?: string[]; highlight?: string[]; dim?: string[]; tags?: { part: string; text: string }[]; check?: string }
export interface LessonPlan { title: string; blocks: Block[]; steps: LessonStep[] }
export function checkPlan(raw: unknown): { ok: true; plan: LessonPlan } | { ok: false; problem: string };
/** Leaf part ids a part stands for, or null if it names nothing. */
export function expand(plan: LessonPlan, part: string): string[] | null;
```
- Leaf ids: array cell `"<block>.<index>"`; tree node: the node's own `id`; chain item `"<block>.<index>"`; table cell `"<block>.<row>.<column>"`; note: the block id. `expand` accepts a leaf, a block id (all its leaves), and an array run `"<block>.<from>-<to>"` (inclusive, from ≤ to, in range).

- [ ] **Step 1: Write the failing tests** in `lesson.test.ts`

```ts
const plan = {
  title: "Sliding window",
  blocks: [
    { id: "nums", type: "array", values: [2, 5, 8, 12] },
    { id: "bst", type: "tree", root: { id: "n8", label: "8", left: { id: "n3", label: "3" }, right: { id: "n10", label: "10" } } },
    { id: "t", type: "table", columns: ["key", "count"], rows: [["a", "1"]] },
  ],
  steps: [{ say: "Start" }, { say: "Grow", highlight: ["nums.0-1"], tags: [{ part: "nums.0", text: "left" }] }, { say: "Insert", show: ["n10"], dim: ["t.0.1"] }],
};
it("accepts a good plan and expands parts", () => {
  const checked = checkPlan(plan);
  expect(checked.ok).toBe(true);
  expect(expand(plan as LessonPlan, "nums.1-2")).toEqual(["nums.1", "nums.2"]);
  expect(expand(plan as LessonPlan, "nums")).toEqual(["nums.0", "nums.1", "nums.2", "nums.3"]);
  expect(expand(plan as LessonPlan, "bst")).toEqual(["n8", "n3", "n10"]);
  expect(expand(plan as LessonPlan, "t.0.1")).toEqual(["t.0.1"]);
  expect(expand(plan as LessonPlan, "nums.9")).toBeNull();
  expect(expand(plan as LessonPlan, "nums.3-1")).toBeNull();
});
it("explains what is wrong instead of throwing", () => {
  const bad = (change: (p: any) => void) => { const p = structuredClone(plan); change(p); const r = checkPlan(p); return r.ok ? "" : r.problem; };
  expect(bad((p) => (p.steps[1].highlight = ["nums.7"]))).toContain("nums.7");
  expect(bad((p) => (p.steps = p.steps.slice(0, 2)))).toContain("3 to 12 steps");
  expect(bad((p) => (p.blocks = Array(7).fill(p.blocks[0])))).toContain("1 to 6");
  expect(bad((p) => (p.blocks[1].id = "nums"))).toContain("nums");           // duplicate id
  expect(bad((p) => (p.blocks[1].root.left.id = "n8"))).toContain("n8");      // duplicate node id
  expect(bad((p) => (p.blocks[0].type = "graph"))).toContain("graph");
  expect(bad((p) => (p.steps[0].say = " "))).toContain("say");
  expect(checkPlan(null).ok).toBe(false);
  expect(checkPlan("{").ok).toBe(false);
  expect(checkPlan({ title: "x", blocks: "no", steps: 3 }).ok).toBe(false);
});
```

- [ ] **Step 2: Run** `pnpm exec vitest run src/whiteboard/lesson.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement the types, `expand` and `checkPlan`.** `checkPlan` also rejects: empty title; arrays with 0 or more than 16 values; chains with 0 or more than 10 items; tables over 6 columns or 8 rows, or a row whose length differs from `columns`; trees over 31 nodes; a node with both `left`/`right` and `children`; any id containing `.` or whitespace; `tags[].text` over 24 characters. Strings are trimmed; `say` is cut to 300 characters, `check` to 200.
- [ ] **Step 4: Run the tests** — Expected: PASS.
- [ ] **Step 5: Commit** `git add src/whiteboard/lesson.ts src/whiteboard/lesson.test.ts && git commit -m "Whiteboard lessons: plan types and checking"`

### Task 2: Layout and the board at each step

**Files:**
- Modify: `src/whiteboard/lesson.ts`
- Test: `src/whiteboard/lesson.test.ts`

**Interfaces:**
- Consumes: `LessonPlan`, `expand` (Task 1); the `Skeleton` type as declared in `vizScene.ts`.
- Produces:
```ts
export const LESSON_PREFIX = "lesson-", MARK_PREFIX = "flowmark-";
export interface Box { x: number; y: number; width: number; height: number }
/** Where every leaf part sits. Blocks stack top to bottom, 80 px apart. */
export function layout(plan: LessonPlan): Map<string, Box>;
export interface StepState { visible: Set<string>; highlighted: string[][]; dimmed: Set<string>; tags: { part: string; text: string }[] }
/** n from 1. `highlighted` has one group of leaf ids per entry in the step's `highlight`. */
export function stateAt(plan: LessonPlan, n: number): StepState;
/** Saved lesson shapes (ids `lesson-<leaf>`, `lesson-<leaf>-arrow`, `lesson-<block>-title`) and overlay marks for step n. */
export function sceneAt(plan: LessonPlan, n: number): { shapes: Skeleton[]; marks: Skeleton[] };
```

- [ ] **Step 1: Write the failing tests**

```ts
it("keeps what earlier steps showed and dimmed; highlights and tags are for one step", () => {
  const p = checkedPlan(); // the Task 1 plan
  expect(stateAt(p, 1).visible.has("n10")).toBe(false);
  expect(stateAt(p, 3).visible.has("n10")).toBe(true);
  expect(stateAt(p, 2).highlighted).toEqual([["nums.0", "nums.1"]]);
  expect(stateAt(p, 3).highlighted).toEqual([]);
  expect(stateAt(p, 2).tags).toEqual([{ part: "nums.0", text: "left" }]);
  expect(stateAt(p, 3).dimmed.has("t.0.1")).toBe(true);
  expect(stateAt(p, 99)).toEqual(stateAt(p, 3)); // clamped
});
it("lays blocks out without overlap, even lopsided trees", () => {
  const chainOfLefts = (depth: number): TreeNode => ({ id: `d${depth}`, label: String(depth), ...(depth < 5 ? { left: chainOfLefts(depth + 1) } : {}) });
  const p = { title: "t", blocks: [{ id: "a", type: "array", values: [1, 2, 3] }, { id: "tr", type: "tree", root: chainOfLefts(1) }], steps: [{ say: "a" }, { say: "b" }, { say: "c" }] } as LessonPlan;
  const boxes = [...layout(p).values()];
  const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(false)));
});
it("draws one outline per highlight group and no hidden parts", () => {
  const p = checkedPlan();
  const two = sceneAt(p, 2);
  expect(two.marks.filter((m) => m.type === "rectangle")).toHaveLength(1);        // the window nums.0-1
  expect(two.marks.every((m) => String(m.id).startsWith(MARK_PREFIX) && (m as any).customData?.flowMark === true)).toBe(true);
  expect(two.shapes.some((s) => s.id === "lesson-n10")).toBe(false);
  expect(sceneAt(p, 3).shapes.some((s) => s.id === "lesson-n10")).toBe(true);
  expect(two.shapes.every((s) => String(s.id).startsWith(LESSON_PREFIX))).toBe(true);
});
```

- [ ] **Step 2: Run** the file — Expected: FAIL.
- [ ] **Step 3: Implement.** Sizes: array and table cells 120×72 (as `vizScene.ts`), chain boxes 160×64 with 60 px gaps and an arrow between items unless `arrows === false`, tree nodes 64×64 ellipses on levels 110 px apart. Tree x positions: in-order numbering of leaves, a parent centred over its children, an only-`left` or only-`right` child offset half a slot to that side. A highlight group's outline is a rounded rectangle 10 px outside the group's bounding box, stroke accent, width 4, transparent fill. A tag is a 68×30 accent tag under its part with an arrow, like `vizScene.ts`'s `tag-`/`arrow-` shapes; several tags on one part stack downwards. Dimmed parts use the dim fill and dim text colour. Tree edges are drawn only when both ends are visible.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `git commit -am "Whiteboard lessons: layout and per-step scene"`

### Task 3: Moving through a lesson

**Files:**
- Create: `src/whiteboard/lessonRunner.ts`
- Test: `src/whiteboard/lessonRunner.test.ts`

**Interfaces:**
- Consumes: `LessonPlan` (Task 1).
- Produces:
```ts
export interface SavedLesson { plan: LessonPlan; at: number; paused: boolean }   // at from 1
export type LessonMove = { type: "next" } | { type: "previous" } | { type: "resume" } | { type: "goto"; step: number } | { type: "pause" } | { type: "unpause" };
export function move(lesson: SavedLesson, action: LessonMove): { lesson: SavedLesson; reply: string };
export const NO_LESSON = "There's no lesson on this board. Start one with start_whiteboard_lesson.";
export function stepReply(lesson: SavedLesson): string;
/** "Lesson - <title>", made legal for VALID_NAME and unused. */
export function boardName(title: string, taken: string[]): string;
```
- Reply wording (exact, Flow's prompt depends on it):
  - `stepReply`: `Step {at} of {N}: {say}` + (check ? ` Then ask this and wait for the answer: {check}` : ``) + (at === N ? ` This is the last step: after it, say the lesson is done and offer the quiz.` : ` When you've said it, call lesson_next.`)
  - `resume`: `You were on ` + stepReply with a lowercase `step`.
  - `next` on the last step: `The lesson is finished ({N} of {N}). Offer the quiz.` (`at` unchanged)
  - `next` while paused: `The lesson is paused on step {at} of {N}. Wait until the user says to go on.` (`at` unchanged)
  - `goto` out of range: `There is no step {step}; this lesson has {N}.`
  - `pause`: `Paused on step {at} of {N}.`; `unpause` clears `paused` and replies like `resume`.

- [ ] **Step 1: Write the failing tests**

```ts
const lesson = (at = 1, paused = false): SavedLesson => ({ plan: threeSteps /* says "A","B","C"; step 2 has check "Why?" */, at, paused });
it("goes on, stops at the end, and never loses its place", () => {
  const second = move(lesson(), { type: "next" });
  expect(second.lesson.at).toBe(2);
  expect(second.reply).toBe("Step 2 of 3: B Then ask this and wait for the answer: Why? When you've said it, call lesson_next.");
  expect(move(lesson(3), { type: "next" })).toEqual({ lesson: lesson(3), reply: "The lesson is finished (3 of 3). Offer the quiz." });
  expect(move(lesson(2), { type: "resume" }).reply.startsWith("You were on step 2 of 3: B")).toBe(true);
  expect(move(lesson(2), { type: "resume" }).lesson.at).toBe(2);
  expect(move(lesson(1), { type: "previous" }).lesson.at).toBe(1);
  expect(move(lesson(2), { type: "goto", step: 0 }).reply).toBe("There is no step 0; this lesson has 3.");
  expect(move(lesson(2), { type: "goto", step: 9 }).lesson.at).toBe(2);
  expect(move(lesson(2), { type: "goto", step: 3 }).reply).toContain("This is the last step");
});
it("waits while paused", () => {
  const paused = move(lesson(2), { type: "pause" }).lesson;
  expect(move(paused, { type: "next" }).lesson.at).toBe(2);
  expect(move(paused, { type: "next" }).reply).toBe("The lesson is paused on step 2 of 3. Wait until the user says to go on.");
  expect(move(paused, { type: "unpause" }).lesson.paused).toBe(false);
});
it("always makes a legal, unused board name", () => {
  const VALID = /^[\p{L}\p{N} _-]{1,60}$/u;
  expect(boardName("Binary search trees", [])).toBe("Lesson - Binary search trees");
  expect(boardName("C++: pointers/refs", [])).toMatch(VALID);
  expect(boardName("x".repeat(90), [])).toMatch(VALID);
  expect(boardName("  ", [])).toBe("Lesson");
  expect(boardName("Trees", ["Lesson - Trees", "Lesson - Trees 2"])).toBe("Lesson - Trees 3");
});
```

- [ ] **Step 2: Run** `pnpm exec vitest run src/whiteboard/lessonRunner.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `move`, `stepReply`, `boardName` (illegal characters become spaces, runs of spaces collapse, cut so the name with any number suffix stays within 60).
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `git add src/whiteboard/lessonRunner.* && git commit -m "Whiteboard lessons: stepping, resume and board names"`

### Task 4: The whiteboard runs lessons and Flow's new abilities

**Files:**
- Create: `src/whiteboard/boardScene.ts`, `src/whiteboard/LessonBar.tsx`
- Modify: `src/whiteboard/Whiteboard.tsx` (the `handle` switch, `save`, the load effect, `describe`, the render), `src/lib/native.ts`, `src/styles/refresh.css`
- Test: `src/whiteboard/boardScene.test.ts`, `src/whiteboard/LessonBar.test.tsx`

**Interfaces:**
- Consumes: `sceneAt`, `LESSON_PREFIX`, `MARK_PREFIX` (Task 2); `SavedLesson`, `move`, `stepReply`, `boardName`, `NO_LESSON` (Task 3); `checkPlan` (Task 1).
- Produces (pure, in `boardScene.ts`, generic over `{ id: string; customData?: Record<string, unknown> }`):
```ts
export const isMark: (element) => boolean;      // flowMark or MARK_PREFIX id
export const isLessonShape: (element) => boolean; // LESSON_PREFIX id
/** The board with step n applied: the user's shapes kept in place, lesson shapes and marks replaced. */
export function applyLesson<E>(current: E[], shapes: E[], marks: E[]): E[];
/** What gets saved or read back: no marks (and no visualizer shapes; the caller filters those as today). */
export function withoutMarks<E>(elements: E[]): E[];
/** An outline (and optional label) around the given boxes, as mark skeletons. */
export function outline(boxes: Box[], label?: string): Skeleton[];
```
- New `ask_whiteboard` actions handled in `Whiteboard.tsx` (argument JSON → reply text):
  - `boards` `{}` → `Open: <name>. Saved: a, b, c.`
  - `open_board` `{ name }` → validates with `VALID_NAME`, saves the current board, switches (creating if new) → `Opened "<name>".` or `Board names can use letters, numbers, spaces, - and _ (60 at most).`
  - `highlight` `{ ids: string[], label?: string }` → ids are element ids; on a lesson board they may also be lesson parts (resolved with `expand` to `lesson-<leaf>`). Replaces earlier ad-hoc marks, scrolls to them. Empty `ids` clears. Unknown ids → `Nothing on the board has the id <id>. Call read_whiteboard for ids.`
  - `update` `{ elements: [{ id, text?, x?, y?, backgroundColor?, strokeColor? }] }` → changes only those fields; `text` on a shape changes its bound label → `Changed n elements.`
  - `focus` `{ ids }` → `scrollToContent` on them.
  - `lesson_start` `{ title, blocks, steps }` → `checkPlan`; on a problem, reply `That lesson plan can't be drawn: <problem> Fix it and send it again.`; else open board `boardName(title, boards)`, save `{ plan, at: 1, paused: false }`, draw step 1 → `Opened the board "<name>". ` + `stepReply`.
  - `lesson_next` / `lesson_resume` / `lesson_goto { step }` → `move` on the board's lesson, redraw, save; `NO_LESSON` when the board has none.
- The saved board file becomes `{ elements, files, lesson? }`. `lesson` is read back in the load effect; an unreadable `lesson` is dropped (re-`checkPlan` it), not fatal.
- `native.ts`: `lessonBar: (event: "moved" | "paused" | "resumed", step: number, total: number) => call<boolean>("lesson_bar", { event, step, total })` and `learningLessonBoard: (name: string) => call<void>("learning_lesson_board", { name })` (Rust in Tasks 5 and 6; in the browser both fall back to `false` / no-op).
- `LessonBar` props: `{ lesson: SavedLesson; onMove: (action: LessonMove) => void }`. Renders a `region` named "Lesson" with the title, `Step {at} of {N}`, the step's `say`, and buttons "Previous" (disabled on step 1), "Next" (disabled on the last step), and "Pause"/"Resume".

- [ ] **Step 1: Write the failing tests**

```ts
// boardScene.test.ts
it("stepping keeps the user's shapes and swaps lesson shapes and marks", () => {
  const mine = { id: "abc" }, oldShape = { id: "lesson-nums.0" }, oldMark = { id: "flowmark-1", customData: { flowMark: true } };
  const next = applyLesson([mine, oldShape, oldMark], [{ id: "lesson-nums.1" }], [{ id: "flowmark-2", customData: { flowMark: true } }]);
  expect(next.map((e) => e.id)).toEqual(["abc", "lesson-nums.1", "flowmark-2"]);
});
it("never saves marks", () => {
  expect(withoutMarks([{ id: "abc" }, { id: "flowmark-9" }, { id: "x", customData: { flowMark: true } }]).map((e) => e.id)).toEqual(["abc"]);
});
it("outlines a group of boxes with an optional label", () => {
  const marks = outline([{ x: 0, y: 0, width: 100, height: 50 }, { x: 120, y: 0, width: 100, height: 50 }], "window");
  const frame = marks.find((m) => m.type === "rectangle")!;
  expect([frame.x, frame.y, frame.width, frame.height]).toEqual([-10, -10, 240, 70]);
  expect(marks.some((m) => m.type === "text" && (m as any).text === "window")).toBe(true);
});
```
```tsx
// LessonBar.test.tsx
it("shows the step and moves through the lesson", () => {
  const onMove = vi.fn();
  render(<LessonBar lesson={{ plan: threeSteps, at: 2, paused: false }} onMove={onMove} />);
  const bar = screen.getByRole("region", { name: "Lesson" });
  expect(bar).toHaveTextContent("Step 2 of 3");
  expect(bar).toHaveTextContent("B");
  fireEvent.click(within(bar).getByRole("button", { name: "Next" }));
  expect(onMove).toHaveBeenCalledWith({ type: "next" });
  fireEvent.click(within(bar).getByRole("button", { name: "Pause" }));
  expect(onMove).toHaveBeenCalledWith({ type: "pause" });
});
it("disables Previous on the first step and Next on the last, and offers Resume when paused", () => { /* at: 1 → Previous disabled; at: 3 → Next disabled; paused: true → button named "Resume" sends { type: "unpause" } */ });
```

- [ ] **Step 2: Run** both files — Expected: FAIL.
- [ ] **Step 3: Implement `boardScene.ts` and `LessonBar.tsx`**, then wire `Whiteboard.tsx`: add the actions above to `handle` (it needs the current board, the board list, the lesson and their setters, so move `handle` inside the component or pass a small context object); convert `sceneAt` output with `convertToExcalidrawElements(..., { regenerateIds: false })`, apply with `applyLesson` and `captureUpdate: CaptureUpdateAction.NEVER`; filter `withoutMarks` in `save` and in `describe`; render `<LessonBar>` under the canvas when the board has a lesson. The bar's `onMove` runs `move`, redraws, saves, then calls `native.lessonBar(...)` (`"moved"` for next/previous/goto with the new step). On `lesson_start`, also call `native.learningLessonBoard(name)`.
- [ ] **Step 4: Style the bar** in `refresh.css` as `.lessonbar`: bottom-centre over the canvas, the same surface, radius and type sizes as `.learning__card`; buttons reuse `.flowlab__button`.
- [ ] **Step 5: Run** `pnpm exec vitest run src/whiteboard` and `pnpm exec tsc -p tsconfig.app.json --noEmit` — Expected: PASS, no type errors.
- [ ] **Step 6: Check in the browser.** With the dev server on port 1420, open `/#/`, stub `window.__TAURI_INTERNALS__` (as done for the learning window check), go to `#/whiteboard`, and emit a `whiteboard-request` with action `lesson_start` and the Task 1 plan. Expected: a board titled "Lesson - Sliding window" with the array, tree and table, the bar reading "Step 1 of 3"; Next outlines cells 0 to 1 as one window with a "left" tag.
- [ ] **Step 7: Commit** `git commit -am "Whiteboard: lessons with a lesson bar, highlight, edit, focus and board switching for Flow"`

### Task 5: Flow's voice tools

**Files:**
- Create: `src-tauri/src/whiteboard_lessons.rs`
- Modify: `src-tauri/src/lib.rs` (module, command), `src-tauri/src/voice_agent.rs` (`run_tool`, the tool list near `open_whiteboard`, the prompt assembly near `crate::flowlab::PROMPT`, the count test), `src-tauri/src/commands.rs`
- Test: in `whiteboard_lessons.rs` and the existing `voice_agent.rs` tests

**Interfaces:**
- Consumes: `crate::commands::ask_whiteboard(app, action, raw_json) -> String`; `crate::commands::agent_send_message`; `crate::voice_agent::is_running`.
- Produces:
```rust
// whiteboard_lessons.rs
pub const PROMPT: &str;                       // see Step 3
pub fn tools() -> Vec<serde_json::Value>;     // start_whiteboard_lesson, lesson_next, lesson_resume, lesson_goto, list_whiteboards, highlight_on_whiteboard, update_whiteboard, focus_whiteboard
pub async fn run(app: &tauri::AppHandle, name: &str, raw: &str) -> Option<String>;
pub fn bar_message(event: &str, step: usize, total: usize) -> Option<String>;
// commands.rs
#[tauri::command] pub async fn lesson_bar(app, state, event: String, step: usize, total: usize) -> Result<bool, AppError>; // true when a call is live and Flow heard it
```
- Tool → action: `start_whiteboard_lesson`→`lesson_start`, `lesson_next`→`lesson_next`, `lesson_resume`→`lesson_resume`, `lesson_goto`→`lesson_goto`, `list_whiteboards`→`boards`, `highlight_on_whiteboard`→`highlight`, `update_whiteboard`→`update`, `focus_whiteboard`→`focus`. The existing `open_whiteboard` tool gains an optional `name` string: with a name it calls `ask_whiteboard(app, "open_board", raw)`, without one it behaves as now.
- `bar_message`: `"moved"` → `From the whiteboard: I moved the lesson to step {step} of {total}. Call lesson_resume and carry on from there.`; `"paused"` → `From the whiteboard: pause the lesson. Stop after this sentence and wait.`; `"resumed"` → `From the whiteboard: carry on with the lesson. Call lesson_resume.`; anything else → `None`.

- [ ] **Step 1: Write the failing tests**

```rust
#[test]
fn lesson_tools_prompt_and_bar_messages() {
    let names: Vec<String> = tools().iter().map(|tool| tool["name"].as_str().unwrap().to_owned()).collect();
    assert_eq!(names, ["start_whiteboard_lesson", "lesson_next", "lesson_resume", "lesson_goto", "list_whiteboards", "highlight_on_whiteboard", "update_whiteboard", "focus_whiteboard"]);
    let plan = &tools()[0]["parameters"];
    assert_eq!(plan["required"], serde_json::json!(["title", "blocks", "steps"]));
    for word in ["start_whiteboard_lesson", "lesson_next", "lesson_resume", "never from memory", "From the whiteboard:"] {
        assert!(PROMPT.contains(word), "{word}");
    }
    assert_eq!(bar_message("moved", 4, 9).unwrap(), "From the whiteboard: I moved the lesson to step 4 of 9. Call lesson_resume and carry on from there.");
    assert!(bar_message("paused", 1, 3).unwrap().contains("pause the lesson"));
    assert!(bar_message("delete everything", 1, 3).is_none());
}
```
In `voice_agent.rs`, change the count assertion from `Some(37)` to `Some(45)` and add `assert!(functions.to_string().contains("\"name\":\"lesson_resume\""));`.

- [ ] **Step 2: Run** `cargo test --lib whiteboard_lessons` in `src-tauri` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement.** The `start_whiteboard_lesson` schema describes blocks and steps exactly as the spec's "Lesson plan" section (types, part naming including `nums.2-4`, the limits). `PROMPT` (exact copy):

> "You can teach on the whiteboard. When the user asks to be taught or shown a concept that has a shape (arrays, pointers, windows, trees, lists, stacks, tables, a process), call start_whiteboard_lesson once with the whole lesson: 1 to 6 blocks and 3 to 12 steps, each step one clear point with what to show, highlight, dim or tag. Use small concrete values. It opens its own board; you never send positions. Then teach like a teacher at a board: say the step in your own words in two or three sentences, and call lesson_next straight away; never ask whether to continue. When a step comes with a question, ask it and wait for the answer before lesson_next. When the user interrupts, answer them, using highlight_on_whiteboard to point at a part if it helps, then call lesson_resume and continue from the step it returns, never from memory. A message that starts \"From the whiteboard:\" is the user pressing the lesson bar: do what it says. If the plan comes back with a problem, fix it and send it again. For a topic with no shape, teach it in words instead. Outside lessons: list_whiteboards shows saved boards, open_whiteboard with a name opens or creates one, update_whiteboard changes or moves things you drew, focus_whiteboard moves the view. You cannot delete or rename boards."

In `voice_agent.rs`: `tools.extend(crate::whiteboard_lessons::tools())` beside the other whiteboard tools, `prompt.push_str(crate::whiteboard_lessons::PROMPT)` beside the lab prompts, and in `run_tool` try `crate::whiteboard_lessons::run(app, name, raw)` before the fallthrough. Register `commands::lesson_bar` in `lib.rs`.
- [ ] **Step 4: Run** `cargo test --lib` — Expected: PASS (all tests).
- [ ] **Step 5: Commit** `git commit -am "Flow: whiteboard lesson and board tools"`

### Task 6: Link lessons to the learning window

**Files:**
- Modify: `src-tauri/src/lessons.rs` (`Lesson`, new `set_board`), `src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`, `src/lib/native.ts`, `src/learning/Learning.tsx`, `src/whiteboard/Whiteboard.tsx`
- Test: `src-tauri/src/lessons.rs` tests, `src/learning/Learning.test.tsx`

**Interfaces:**
- Produces:
```rust
// lessons.rs: Lesson gains `pub board: Option<String>` (serde default).
/// Saves the whiteboard lesson's board on the active topic's focused step, when that step has a lesson. Ok(false) when there is nowhere to put it.
pub fn set_board(learning: &mut Learning, name: &str) -> Result<bool, String>;
// commands.rs
#[tauri::command] pub fn learning_lesson_board(app, name: String) -> Result<(), AppError>;
#[tauri::command] pub fn show_whiteboard_board(app, name: String) -> Result<(), AppError>; // show_whiteboard, then emit_to("whiteboard", "board-open", name)
```
```ts
// native.ts: LearningLesson gains `board?: string | null`;
openWhiteboardBoard: (name: string) => call<void>("show_whiteboard_board", { name });
events.boardOpen: (handler: (name: string) => void) => Promise<UnlistenFn>;   // "board-open"
// Learning.tsx: LearningActions gains `openBoard: (name: string) => Promise<void>` (native: openWhiteboardBoard).
```
- `Whiteboard.tsx` listens for `board-open` and switches to that board if `VALID_NAME` accepts it.

- [ ] **Step 1: Write the failing tests**

```rust
#[test]
fn a_whiteboard_lesson_is_saved_on_the_focused_steps_lesson() {
    let mut learning = /* a topic with two steps, active, focus 2, step 2 has a Lesson */;
    assert_eq!(set_board(&mut learning, "Lesson - Trees"), Ok(true));
    assert_eq!(learning.topics[0].steps[1].lesson.as_ref().unwrap().board.as_deref(), Some("Lesson - Trees"));
    learning.topics[0].focus = 1; // step 1 has no lesson
    assert_eq!(set_board(&mut learning, "Lesson - Other"), Ok(false));
    assert_eq!(set_board(&mut Learning::default(), "x"), Ok(false));
}
```
```tsx
it("opens a lesson's whiteboard from the Lesson tab", () => {
  const spy = actions();                       // add openBoard: vi.fn(() => Promise.resolve()) to the helper
  const store = quizStore();
  store.topics[0].steps[1].lesson!.board = "Lesson - DHCP";
  render(<LearningView store={store} actions={spy} />);
  fireEvent.click(screen.getByRole("tab", { name: /Lesson/ }));
  fireEvent.click(screen.getByRole("button", { name: "Open on whiteboard" }));
  expect(spy.openBoard).toHaveBeenCalledWith("Lesson - DHCP");
});
```
Also assert the button is absent when `board` is unset.

- [ ] **Step 2: Run** `cargo test --lib lessons` and `pnpm exec vitest run src/learning` — Expected: FAIL.
- [ ] **Step 3: Implement** the Rust pieces and register both commands; add the button to the Lesson card in `Learning.tsx` (class `flowlab__button`, shown only when `step.lesson.board` is set); add the `board-open` listener in `Whiteboard.tsx`.
- [ ] **Step 4: Update `lessons::PROMPT`** by appending: `" When the step's idea has a shape, also teach it on the whiteboard with start_whiteboard_lesson, drawn from the same page."`
- [ ] **Step 5: Run** `cargo test --lib`, `pnpm exec vitest run`, `pnpm exec tsc -p tsconfig.app.json --noEmit` — Expected: all PASS.
- [ ] **Step 6: Commit** `git commit -am "Learning: a step's lesson opens its whiteboard lesson"`

### Task 7: Live voice check (with the user)

Not automatable; do it in the running app and report each line as seen or not seen.

- [ ] The agent connects with 45 tools (no settings error from the voice service).
- [ ] "Teach me two pointers" → a new "Lesson - …" board, an array, tags that move, Flow keeps going without asking.
- [ ] Interrupt with a question mid-step → Flow answers, then continues from the step the bar shows.
- [ ] A step with a check question waits for the answer.
- [ ] Pause and Next on the bar are obeyed; with no call, Next steps silently.
- [ ] Close and reopen the whiteboard → the lesson is on its board at the same step; the outline is not saved as a shape.
- [ ] From a roadmap step, Start lesson → the Lesson tab shows "Open on whiteboard".
