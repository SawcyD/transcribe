# Whiteboard teaching

Flow teaches a concept on the whiteboard like a teacher at a board: it draws
an example, highlights the part it is talking about, keeps going by itself,
takes questions, and goes back to exactly where it was.

## Why

Flow Learn can now walk a step from lesson to quiz to practice, but the
lesson itself is a list of spoken points. The user wants to be *taught*, not
only tested: "like a basic teacher... it would highlight certain things... you
can interrupt and ask questions, and it would remember where it's at, then go
right back." Today Flow can barely use the whiteboard: it can add shapes,
read, erase and clear, but it cannot make or switch boards, highlight, point,
change something it drew, or move the view. The only stepped, highlighted
teaching is the hand-built binary search visualizer.

Success: the user says "teach me binary search trees" (or clicks Start lesson
on a roadmap step). A new board opens, Flow draws a tree, and walks it step by
step with the current part outlined. The user interrupts with "wait, why does
7 go left?", Flow answers and points at the node, then carries on from the
same step. Next day the lesson is still on that board and can be replayed.

## Goals

1. **Flow can run the whiteboard**: make, switch and list boards; highlight
   and point; change and move what is there; move the view.
2. **Guided lessons**: Flow sends a lesson plan once; the whiteboard draws it
   neatly and steps through it, with the current step shown on a lesson bar.
3. **Reliable resume**: the whiteboard, not Flow's memory, holds which step
   the lesson is on.
4. **Flow keeps going** from step to step, stops for a check question every
   few steps, and can be interrupted at any time (decided by the user).
5. A step's Lesson stage in the learning window opens its whiteboard lesson.

## Non-goals (this version)

- Restyling the whiteboard and a better board manager: the next project.
- Forking Excalidraw. We stay on the package and extend it through its
  options, our own overlays and CSS.
- A different or cheaper model. The user checked usage (a few cents a week)
  and chose to stay.
- Flow deleting or renaming boards, freehand drawing, grouping, libraries.
- New hand-built visualizers. The binary search one stays as it is.

## Anti-goals

- A lesson that loses its place. After any interruption the next step must be
  the one the bar shows.
- Highlights that damage the board: they are never saved, never in undo
  history, and never change the user's own shapes.
- Flow drawing over the user's work. A lesson gets its own board.
- Page text steering Flow. Lesson content from a source page is reference
  material, as in lessons.rs.

## Constraints

- The whiteboard is Excalidraw inside the `whiteboard` window
  (`src/whiteboard/Whiteboard.tsx`). Flow reaches it through
  `commands::ask_whiteboard(app, action, json)`: an event to the window, which
  answers with text. Every new ability uses this path.
- Boards are files saved by name (`save_whiteboard` / `load_whiteboard`,
  names limited by `whiteboard_path`). The board JSON is `{ elements, files }`.
- Voice tools are declared in `voice_agent.rs` and its helper modules; a tool
  count test must be updated.
- The binary search visualizer already shows the pattern for shapes that are
  redrawn freely and never saved (`customData.bsviz`, `CaptureUpdateAction.NEVER`).

## Approaches considered

- A. Flow improvises each step with drawing calls. Any topic, but slow, uneven
  layouts, and the place in the lesson lives only in Flow's memory.
- **B. Lesson plan up front, run by the app (picked).** Flow sends blocks and
  ordered steps once. Neat layouts, reliable resume, replayable without a
  call. Flow keeps A's loose tools for answering questions.
- C. Hand-built visualizers per topic. Most accurate, far too slow to cover a
  roadmap.

The user handed over the how; B is the builder's pick.

## Design

### 1. Board abilities

New `ask_whiteboard` actions, each a voice tool:

| Tool | What it does |
|---|---|
| `list_whiteboards` | Names of saved boards and which is open. |
| `open_whiteboard { name? }` | Existing tool gains `name`: opens that board, creating it if new. The current board is saved first. |
| `highlight_on_whiteboard { ids, label? }` | Outlines those elements (or lesson parts) and moves the view to them. Replaces the previous highlight. Empty `ids` clears it. |
| `update_whiteboard { elements: [{ id, text?, x?, y?, backgroundColor?, strokeColor? }] }` | Changes or moves existing elements by id. |
| `focus_whiteboard { ids }` | Moves the view to those elements without highlighting. |

A highlight is a rounded outline drawn around the target's bounds in the
accent colour, with the optional label above it. It is an overlay element
marked `customData.flowMark`, filtered out of saves and `read_whiteboard`, and
added with `CaptureUpdateAction.NEVER`, the same way the visualizer's shapes are.

Board names from Flow go through the same `VALID_NAME` rule as typed ones; a
bad name comes back as words Flow can say.

### 2. Lesson plan

`start_whiteboard_lesson` takes the whole lesson:

```
{
  title: "Binary search trees",
  blocks: [ Block ],        // 1 to 6
  steps:  [ Step ]          // 3 to 12
}
Block =
  | { id, type: "array",  values: [string|number], title? }
  | { id, type: "tree",   root: Node, title? }        // Node = { id, label, left?, right?, children? }
  | { id, type: "chain",  items: [string], arrows?: bool, title? }   // linked list, pipeline, steps of a process
  | { id, type: "table",  columns: [string], rows: [[string]], title? }
  | { id, type: "note",   text }
Step = {
  say: string,              // one sentence: the point of this step. Flow says it in its own words.
  show?: [part],            // parts that appear at this step (and stay)
  highlight?: [part],       // outlined during this step only
  dim?: [part],             // greyed from this step on (ruled out, done with)
  tags?: [{ part, text }],  // small pointer labels during this step, like "low", "mid"
  check?: string            // a question to ask and wait on before going on
}
```

A `part` is a block id (`nums`), or a piece of one: `nums.3` (array index),
a tree node's own id (`n7`), `flow.2` (chain item), `t.1.0` (table row.column).
A run of array cells is one part, `nums.2-4`, highlighted with a single
outline: that is the window in a sliding window lesson.
Parts not named in any `show` are visible from the start; a part named in a
`show` is hidden until that step.

The whiteboard lays blocks out itself (top to bottom, trees with a tidy
layered layout), so Flow never sends coordinates. Layout and "what the board
looks like at step n" are pure functions in a new `src/whiteboard/lesson.ts`:

- `checkPlan(plan)`: sizes, unique ids, every part exists; problems come back
  as a sentence so Flow can fix the plan and resend.
- `layout(plan)`: Excalidraw skeletons with stable ids per part.
- `stateAt(plan, n)`: which parts are visible, highlighted, dimmed, tagged.

Starting a lesson opens a board named after the title (`Lesson - <title>`,
numbered if taken), draws step 1, and saves the plan and the current step in
that board's file as a new `lesson` field: `{ plan, at }`. Lesson shapes are
ordinary saved elements; only highlights and tags are overlays.

Details a builder would otherwise ask about:

- Lesson shapes have ids starting `lesson-`, so stepping adds, removes and
  recolours only them. Anything the user draws on the board is left alone and
  saved as usual. A part that is not shown yet is simply not on the board;
  Previous removes it again.
- Value changes (added after the first build): a step may carry
  `set: [{ part, text }]`, changing one cell, chain item, table cell, tree or
  graph node label, or note from that step on (a later `set` on the same part
  wins; going back a step undoes it). `part` must be a single part, text is at
  most 40 characters. This is how a swap in a sort or a distance updating in
  shortest path is shown.
- Graph block (added after the first build): `{ id, type: "graph", nodes:
  [{ id, label? }], edges: [{ from, to, directed? }], title? }`, 1 to 12
  nodes, 0 to 24 edges, laid out on a circle by the app. A node is a part by
  its id; an edge is the part `from>to` (node ids can't contain `>`). Edges
  show when both ends do, unless a `show` lists them; a highlighted edge is
  drawn as a thick accent line over it, a highlighted node gets the usual
  outline. Undirected by default.
- The lesson tools act on the open board. If it has no lesson they say so.
  Starting another lesson makes another board; the earlier one stays saved.

### 3. Running a lesson

| Tool | Returns |
|---|---|
| `start_whiteboard_lesson { title, blocks, steps }` | "Step 1 of N" and its `say`. |
| `lesson_next` | Moves on one step: "Step n of N", its `say`, and its `check` if any. On the last step, says the lesson is done. |
| `lesson_resume` | The current step again, without moving: "You were on step n of N: ...". |
| `lesson_goto { step }` | Jumps to a step (for "go back to the part about..."). |

Prompt rules (new `whiteboard_lessons::PROMPT`, summary): teach concepts that
have a shape on the whiteboard with `start_whiteboard_lesson`. After saying a
step, call `lesson_next` straight away and keep going; do not ask "shall I
continue". When a step has a `check`, ask it and wait for the answer. When the
user interrupts, answer the question (using `highlight_on_whiteboard` to point
if it helps), then call `lesson_resume` and continue from what it returns,
never from memory. Barge-in already stops Flow's speech when the user talks.

**Lesson bar.** While a board has a lesson, the whiteboard shows a bar along
the bottom: title, "Step n of N", the step's `say` as a caption, and
Previous, Next, Pause/Resume. In a live call, Previous and Next also tell Flow
("From the whiteboard: the user moved to step n"), the same pattern the
learning window uses. Without a call they just step the drawing and caption,
so a saved lesson replays silently. Pause tells Flow to stop advancing until
Resume.

### 4. Link to the learning window

`lessons::Lesson` gains `board: Option<String>`. When a whiteboard lesson
starts while a roadmap step's lesson is open, the board name is saved there.
The Lesson tab then shows "Open on whiteboard". The existing lesson flow is
unchanged: `start_lesson` still reads the step's source page first, and the
spoken points still go in the window; the whiteboard lesson is drawn from the
same page. For topics with no shape (customer service wording, say), Flow
keeps to the points list.

### Files

- New `src/whiteboard/lesson.ts` (plan check, layout, state per step) and
  `LessonBar.tsx`; `Whiteboard.tsx` gains the new actions, the highlight
  overlay and the `lesson` field in the saved board.
- New `src-tauri/src/whiteboard_lessons.rs` for the lesson tools and prompt;
  the board ability tools sit with the existing whiteboard tools in
  `voice_agent.rs`. `lessons.rs` gets `board`.
- `native.ts`: a call for the bar's Previous/Next to reach Flow.

### Tests

- `lesson.ts`: plan checks (bad part, too many steps, duplicate ids); layout
  gives every part a stable id and trees don't overlap; `stateAt` for show,
  highlight, dim and tags across steps.
- `Whiteboard`/`LessonBar` (vitest): the bar shows step and caption; Next and
  Previous move it; highlights are left out of the saved board.
- Rust: tool list and count; `open_whiteboard` name rule; the lesson's board
  name is saved on the step.

### Needs a live voice test

Flow writes a valid plan for a real topic; it keeps going without asking;
after an interruption it calls `lesson_resume` and continues from the right
step; check questions wait for an answer.

## Builder's calls (not decided with the user)

- A lesson always gets its own new board.
- The plan and place are saved in the board file, not in learning.json, so a
  board is self-contained.
- Five block types to start: array, tree, chain, table, note.
- Limits: 6 blocks, 12 steps.
- Flow cannot delete or rename boards.
- Pause/Resume on the bar.

## Left to the builder

Exact layout spacing and colours (follow the visualizer's palette), wording of
tool replies, the bar's styling (match the learning window).
