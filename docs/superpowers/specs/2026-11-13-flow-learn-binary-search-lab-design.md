# Flow Learn: binary search lab, VS Code extension, whiteboard visualizer

Parts 2 to 4 of the user's "Flow Learn coding lab" request. Part 1, the
AppContainer sandbox (`2026-11-13-lab-sandbox-design.md`), is done, so
learner code may run.

## Why

The user is learning to *apply* concepts. They also have school data
structures and algorithms (DSA) labs, and they're aiming for AI, backend and
help desk work. Binary search is the first lab built end to end, everywhere
the user works:
- **in the Flow app,** in the Learning window;
- **in VS Code,** in a Flow Lab panel beside the editor;
- **on the whiteboard,** in an interactive visualizer that can replay *their
  own code* and show where it goes wrong.

## Mockups (received)

1. **Whiteboard, "Flow Learn · Binary search".**
   - Top: tabs **Worked example** and **My code replay**, plus editable
     **Array** and **Target** fields.
   - Middle: indexed cells, with discarded cells greyed and mid highlighted.
     **low**, **mid** and **high** arrows each show their index and value,
     and a result banner says "23 = 23 · Found at index 5".
   - Right: a **Trace** list ("12 < 23 → low = 4").
   - Bottom bar: "Step 2 of 2", a slider, Previous, Play, Next and Reset.
   - Left: Excalidraw's tools, so sketching stays available.
2. **VS Code.**
   - Editor: `search.py` and `test_visible.py`.
   - A **Flow Lab** panel to the right, containing:
     - a Task card;
     - a **Progress** checklist ("3 of 4 steps") with four named steps;
     - a **Feedback** card ("When the middle value is too small, move low past
       mid.");
     - **Hint**, **Check step** and **Submit lab** buttons;
     - an "Ask a question" box with a mic.
   - Bottom panel: test results, for example "3 passed · 1 failed", with the
     failing assertion.

There's no separate mockup for the desktop lab view. It reuses the VS Code
panel's layout in the Learning window's style.

## Goals

- A **built-in binary search lab**, authored rather than Flow-written:
  - starter `search.py`, `test_visible.py`, private hidden tests and a
    reference solution;
  - 4 progress steps, as in the mockup;
  - per-test feedback, 2 or 3 hints per step, and strength and improvement
    text.
- **Three actions, one implementation in Rust:**
  - **Check step:** runs the visible tests in the sandbox, updates progress,
    and returns feedback for the first actionable failure.
  - **Hint:** gives the next hint for the current step, never the solution.
  - **Submit lab:** runs visible plus hidden tests and returns a score, one
    concrete strength and one next improvement.

  The Learning window buttons, the VS Code buttons and voice ("check this
  step", "give me a hint", "I'm done with my lab") all call the same
  functions.
- **Flow owns lab state.** Progress, hint level, the last check and
  submissions are saved in `learning.json` and pushed live to the Learning
  window and to VS Code.
- **A local API for the extension:**
  - **Bound to** 127.0.0.1 only.
  - **Authenticated** with a per-launch bearer token.
  - **Limited to** a handful of endpoints.
  - **Folder rule:** every request names a lab folder, and the server acts
    only if it's a known lab folder. The extension can't name other files.
- **The whiteboard visualizer,** as in the mockup:
  - **Worked example mode:** edit the sorted array and the target; step
    forward and back, play, pause and reset. Shows low, mid, high, the
    comparison, the discarded range and the result.
  - **My Code Replay:** runs the learner's `binary_search` in the sandbox
    with tracing and plays *their* low, mid and high. The first step that
    differs from the worked example is shown clearly, and a run that can't
    produce a usable trace gets a clear error.
  - **Sketching stays available:** the visualizer is ordinary Excalidraw
    shapes, so the user can still draw and annotate around it.

## Non-goals (deferred, per the request)

- Multiplayer, share links, export and version history.
- The VS Code "Ask a question" box. Voice stays in Flow, and the box is shown
  disabled with "Ask Flow by voice".
- VS Code's built-in Test Explorer. Results show in the Flow Lab panel and an
  output channel.
- Other built-in labs. The format allows more later.

## Anti-goals

- **Hidden tests or the solution reaching the extension, logs or the
  window.** Submit reports hidden results as counts plus authored improvement
  text, never hidden test names or code.
- **The extension reading or writing anything** outside its lab folder or
  calling anything but the listed endpoints.
- **Web pages reaching the local API.** Requests with an `Origin` header are
  refused, and so are requests whose `Host` isn't `127.0.0.1:<port>` (DNS
  rebinding).
- **A hint that gives away the solution.** Hints are authored and checked by
  a test: no hint contains the solution's key lines.

## Approaches (my calls, since the user gave the outcome, not the how)

- **Extension link: a localhost HTTP API with a token, plus Server-Sent
  Events (picked).** It's simple to build with tokio, already a dependency,
  and simple to call from VS Code's Node runtime with `fetch`.
  - A shared state file was rejected because it can't be authenticated, and
    the extension would be writing Flow's state.
  - A named pipe was rejected: more Windows-specific code for no gain.
- **Lab content: authored (picked).** The first lab must be reliable:
  progress steps, feedback and hints need to match tests exactly.
  Flow-generated v3 labs keep working as before.
- **Visualizer: Excalidraw shapes driven from React (picked).** A separate
  canvas or an embedded iframe was rejected, because the user couldn't
  annotate around it.

## Design

### The lab content (`src-tauri/labs/binary-search/`)

The files are bundled with `include_str!`.

- **`README.md`:** the task.
- **`search.py` (starter):** the function signature, `low, high` set up, and
  a TODO loop that returns -1.
- **`test_visible.py`**, 4 tests:
  - `test_found_middle`;
  - `test_found_first`;
  - `test_found_last`;
  - `test_target_absent`.
- **`test_hidden.py` (private):** empty list, single element, duplicates
  (any matching index), large list, negative numbers.
- **`solution/search.py` (private).**
- **`lab.json`:**
  - steps `[{id, title, tests: [...], hints: [...]}]`:
    1. Set low and high bounds.
    2. Compute mid and compare to target.
    3. Handle the case when the mid value is too large (move high).
    4. Handle the case when the mid value is too small (move low).
  - `feedback: {test_name: text}`, the plain explanation of each visible
    test's failure;
  - `strengths: {step_id: text}`;
  - `improvements: {step_id or "hidden": text}`.
- **Step completion:** a step is complete when all of its tests passed in the
  latest check. Steps can share tests. The "current step" is the first
  incomplete one.
- **Build-time test:** in the sandbox, the solution passes all visible and
  hidden tests and the starter fails some. Each step's tests exist in
  `test_visible.py`, and no hint contains a solution line.

### State (additions to `labs::Lab`, all `#[serde(default)]`)

`builtin: String` (`"binary-search"` or empty), `progress: Vec<bool>` (per
step), `hint_level: Vec<u8>` (per step), `feedback: String` (the last
message), and `last_check: Option<CheckResult { at, passed, total, tests:
Vec<(name, passed)> }>`. The runner's result line also carries the passing
test ids. Submissions reuse the existing graded `LabRun`.

### Actions (`flowlab.rs`, pure logic plus calls into the sandbox)

All three are serialised per lab, so two clicks can't overlap.
- `start(app)`: writes the lab to `Documents/VoiceFlow Labs/binary-search/…`
  (as v3, never overwritten), adds it as step "Binary search" of a "Data
  structures and algorithms" topic (created if missing) and opens VS Code.
  This is the voice tool `start_binary_search_lab` and a button in the
  Learning window.
- `check(lab)`:
  1. Run the visible tests in the sandbox.
  2. Record per-test results and work out progress.
  3. Set the feedback: the authored feedback for the first failing test of
     the current step, with that test's assertion message appended (it's the
     learner's own visible test). Or "Step N done. Next: …", or "All 4 steps
     pass. Submit when ready."
- `hint(lab)`: the next authored hint for the current step, then "That's all
  the hints for this step; try Check step to see what's failing."
- `submit(lab)`: run visible plus hidden tests in the sandbox and record a
  graded run.
  - **Score:** passed / total, as a percentage.
  - **Strength:** the strength text of the furthest completed step.
  - **Improvement:** the improvement text for the first failing visible
    step, or else, if only hidden tests fail, the `hidden` improvement ("Your
    search misses an edge case: try an empty list and a one-item list.").
    Hidden test names are never returned.

  At 75% or more, the roadmap step is passed (as in v3).

Each action saves the lab and emits `learning-changed` plus a bridge event.

### Local API (`bridge.rs`)

- **Startup:** at app start, a tokio `TcpListener` on `127.0.0.1:0`.
- **`bridge.json`:** `{port, token}` is written to
  `%APPDATA%/<app identifier>/labs/bridge.json`. The token is 32 random
  bytes, hex-encoded, and new each launch. The file is readable only by the
  user, because that's where app data lives.
- **Request rules:**
  - every request carries `Authorization: Bearer <token>`, or gets **401**;
  - a request with an `Origin` header, or whose `Host` isn't
    `127.0.0.1:<port>`, gets **403**;
  - bodies are capped at 16 KB;
  - HTTP/1.1 is handled by hand: request line, headers, Content-Length.
- **Endpoints**, all taking a `folder` (the lab folder path), which is
  canonicalised and must equal a saved lab's folder, else **404**:
  - `GET /v1/lab?folder=…`: task, steps with done flags, current step,
    feedback, last check (visible test names and results), last submission
    (score, strength, improvement) and files (names only).
  - `POST /v1/check`, `POST /v1/hint` and `POST /v1/submit` with
    `{"folder": …}`: run the action and return the new lab state.
  - `GET /v1/events?folder=…`: Server-Sent Events. It sends `lab` with the
    state whenever that lab changes, plus a keep-alive every 20 seconds.
- **Nothing else.** No file reads, writes or opens: VS Code already has the
  folder open.

### VS Code extension (`vscode-extension/`)

- **Activation:** when the workspace contains `.flowlab`, a marker file Flow
  writes holding `{"lab": "binary-search"}` with no secrets, or on the
  command `Flow Lab: Open`.
- **The panel:** a `WebviewPanel` in `ViewColumn.Beside`, titled "Flow
  Learn", laid out as in the mockup:
  - "Flow Lab · Guided, step-by-step coding practice";
  - the Task card;
  - Progress, "n of 4 steps", with check icons;
  - the Feedback card;
  - Hint, Check step and Submit lab;
  - a disabled "Ask Flow by voice" box;
  - the last check's results ("3 passed · 1 failed", with the failing test
    and its message).

  It's plain HTML and CSS with VS Code theme variables and a strict CSP, with
  no framework.
- **Talking to Flow:** the extension reads `bridge.json` from the app data
  path, calls the API with `fetch`, and listens to `/v1/events` to stay in
  sync. If Flow isn't running, it says "Open VoiceFlow to use Flow Lab". It
  saves dirty editors in the lab folder before Check and Submit.
- **Build:** `tsc`, with no bundler. The only dev dependencies are
  `@types/vscode` and `typescript`.
- **Run locally:** `code --extensionDevelopmentPath=<repo>/vscode-extension
  <lab folder>`, or press F5 in that folder.

### Learning window lab view

When the focused step's lab is built in, the Lab card becomes the lab view:
- Task;
- Progress checklist;
- file tree (names, open the folder);
- Feedback;
- Open in VS Code, Hint, Check step, Submit lab and Open whiteboard;
- last check results;
- after Submit: score, strength and improvement.

Hint, Check and Submit are Tauri commands calling the same actions.

### Whiteboard visualizer

`src/whiteboard/binarySearch.ts` holds the pure logic:
- `workedSteps(nums, target) -> Step[]`, where each step is
  `{low, high, mid, compare: "<" | ">" | "=", note, discarded: [from, to][],
  result?}`;
- `diverge(worked, traced) -> index | null`;
- input validation: whole numbers, sorted, 1 to 16 values.

`src/whiteboard/BinarySearchPanel.tsx` is the overlay from the mockup:
- top tabs and the Array and Target fields;
- the right-hand Trace list;
- the bottom step bar.

It opens from a "Binary search" button in the whiteboard toolbar, from the
lab view's "Open whiteboard", and from voice. On each step it replaces only
elements whose `id` starts with `bsviz-`, keeping the user's drawings and the
whiteboard's undo history. That covers the cells, index labels, the
low/mid/high arrows with labels, the result banner and the "discarded" grey.
The elements stay normal Excalidraw shapes, so the user can annotate around
them, though the visualizer redraws its own.

**My Code Replay** calls the Tauri command `lab_trace {nums, target}`:
1. It runs the open built-in lab's current `search.py` in the sandbox with a
   trace runner. The runner calls `sys.settrace` *before* installing the
   audit hook, which blocks later `settrace`. It records `(low, high, mid)`
   at each line of `binary_search` where `mid` was just set, plus the return
   value.
2. It stops after 64 recorded states with "your loop didn't end", and is
   time-limited by the sandbox.
3. It emits `FLOW-TRACE {json}` and exits with `os._exit`.

Usable trace means the function exists, it ran, and `low`, `high` and `mid`
were seen.

Otherwise there's a clear error, for example:
- "search.py has no binary_search function";
- "binary_search raised ZeroDivisionError on line 9";
- "I couldn't find variables named low, high and mid";
- "the loop never ended".

The panel shows the learner's steps with the first differing step marked:
"Your code: low = 3 · Worked example: low = 4".

**Verification cases** (tests):
- a correct implementation finds 23 at index 5 in two steps;
- a missing target returns -1;
- a buggy implementation (`low = mid` instead of `mid + 1`) gets a replay
  that differs at step 2 and then stops with "your loop didn't end".

### Voice

The tools are:
- `start_binary_search_lab`;
- `lab_hint`;
- `check_lab_step`;
- `submit_lab`;
- `show_binary_search` (opens the visualizer, optionally with an array and
  target).

When the open lab is built in, `run_lab_tests` and `grade_lab` route to Check
and Submit. The prompt maps "check this step" and "I'm done with my lab" to
them.

### Tests

- **Rust:**
  - the lab content check above;
  - progress and feedback picking;
  - hint progression and limits;
  - submit text without hidden names;
  - API: 401 without the token, 403 with an `Origin` header or a bad
    `Host`, 404 for an unknown folder, body cap, and a happy path over a
    real socket;
  - the trace runner on correct, missing and buggy code, and an unusable
    trace.
- **Frontend (vitest):**
  - `workedSteps` (found, missing, single, first and last) and `diverge`;
  - input validation;
  - the panel's stepping;
  - the lab view rendering and buttons.
- **Extension:** `tsc` builds; the webview's state-to-HTML function has a
  small `node --test`.

### Smoke test (manual)

1. Start the app and start the lab.
2. It opens in VS Code with the extension loaded via
   `--extensionDevelopmentPath`.
3. Use Hint, Check step and Submit from both VS Code and the Learning window,
   and check that each side updates.
4. Step through the whiteboard in both modes.

What can't be driven from this session is reported as not verified.

## Calls made after the builder check (these replace the earlier parts they contradict)

- **Verification cases use the mockup's array**, `[2, 5, 8, 12, 16, 23, 38]`.
  Steps are compared on `(low, high, mid)` at the moment `mid` is set in each
  pass of the loop.
  - **Correct, target 23:** step 1 is (0, 6, 3), "12 < 23 → low = 4"; step 2
    is (4, 6, 5), "23 = 23 → return 5".
  - **Missing, target 40:** returns -1 after (0,6,3), (4,6,5) and (6,6,6).
  - **Buggy `low = mid`, target 23:** step 2 is (3, 6, 4), not (4, 6, 5), so
    the replay marks step 2 as the first difference. It still finds 23,
    later.
  - **Buggy `low = mid`, target 40:** low gets stuck at 5 and the loop never
    ends. Replay shows the steps it recorded and "your loop didn't end".
- **The extension is dev-only in this first release.** "Open in VS Code"
  runs `code --extensionDevelopmentPath=<repo>/vscode-extension <lab
  folder>` when the extension folder exists (it does in this dev build,
  located from the compile-time crate path), and plain `code <folder>`
  otherwise. Packaging a `.vsix` is deferred. The smoke test covers the dev
  setup.
- **Steps and tests.** The starter is the signature plus a docstring and
  `pass`, which returns `None`, so every visible test fails at first. There
  are 5 visible tests:
  1. "Set low and high bounds": `test_empty_list` (`[]` gives -1).
  2. "Compute mid and compare to target": `test_found_middle`.
  3. "Mid value too large: move high": `test_found_first`.
  4. "Mid value too small: move low": `test_found_last` and
     `test_target_absent`.
- **Starting twice resumes.** If a binary search lab already exists and its
  folder is still there, `start` reopens it. Otherwise it writes a new copy,
  as in v3, at `Documents/VoiceFlow Labs/data-structures-and-algorithms/NN-binary-search[-k]`.
  `.flowlab` holds `{"lab": "binary-search", "id": <lab id>}`, and the API
  maps folder to lab through the store.
- **Visualizer shapes are temporary.** Redraws use
  `CaptureUpdateAction.NEVER`, so they never enter the undo history; the
  user's own undo only affects their own drawings. `bsviz-` shapes are
  removed when the visualizer closes and are left out when the board is
  saved.
- **Assertion messages.** `FLOW-RESULT` gains `passing: [ids]` and
  `messages: {id: text}`. The text is the last line of the failure, capped
  at 300 characters, and is included **only for visible tests**. The runner
  skips messages for ids starting `test_hidden.`, so hidden failures never
  carry text.

## Left to the builder

The exact hint and feedback wording (it must never contain solution lines),
the CSS, the hand-rolled HTTP parsing details, and the event names.
