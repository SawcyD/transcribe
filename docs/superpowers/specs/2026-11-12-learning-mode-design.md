# Learning mode (v1: practice first)

## Why

The user wants to get a part-time help desk job soon, and is still choosing a
longer path (AI engineer, backend, DevOps, full stack, security). What they
care about is **proving they can do it, not reciting facts**: "you can know
what a binary search tree is, but if you can't apply it there's nothing you
can do with it." Help desk interviews and work are about talking through a
problem like a tech, so practice should look like that.

Success for v1: the user says "Hey Flow, activate learning mode" (or "let's go
back to help desk"), a window opens on a saved topic with a sourced roadmap,
Flow runs a realistic scenario, grades it against a visible rubric, and the
score is still there next time.

## Goals

- Saved **topics** (e.g. "Help desk", "Data structures and algorithms"), many
  at once, each resumable later.
- Each topic has a **roadmap** of steps built from **trusted sources only**,
  with the source link shown on every step.
- The main action is a **scenario**: Flow plays a caller with a problem (help
  desk) or a fictional company with a task (coding concepts). The user talks
  it through out loud.
- Flow **grades** with a fixed rubric shown in the window, gives short
  feedback, and the attempt is saved on that step.
- When the user is stuck, Flow explains the concept out loud and can put a
  picture on the whiteboard (existing `add_image_to_whiteboard`). A quick
  check question after an explanation is spoken, not a separate quiz screen.

## Interactive learning whiteboard

Build interactive visualizations into Flow's existing Excalidraw-based whiteboard for lessons and coding labs. Learners can explore a worked example or replay a trace from their own lab code on the same canvas they use to sketch and take notes.

Start with binary search. Let the learner change the sorted array and target, then step forward or backward, play, pause, and reset. At each step, highlight `low`, `mid`, and `high`, show the comparison, and indicate which half the search discards. Show the final index or that the target was absent.

When replaying the learner's code, use its actual trace from the lab runner so the board can show where a wrong update or stopping condition changes the result. Label worked examples and code replays so the learner knows whose behavior they are seeing. Run learner code within the lab's execution boundary and render the resulting trace in the whiteboard.

## Non-goals (later versions, agreed order)

- v2 (B): course-style stages per step: lesson, then a multiple-choice and
  "explain it in your own words" quiz pop-up, then practice.
- v3 (C): code labs: a lab folder with tests, opened in VS Code, graded by
  tests passing; "what's this error about?" help during labs.
- Multiple notepads linked to the whiteboard: a separate project.

## Anti-goals

- A roadmap whose steps Flow made up. Every step must link to a page that a
  search on a trusted site actually returned.
- A second job roadmap. The job cards session (branch
  `claude/priceless-benz-02a4b3`) owns the one-role checklist in `jobs.json`;
  learning mode doesn't touch it. Linking the two ("learn this step") is later.
- Grades that drift between attempts. The rubric criteria and scale are fixed
  in code; Flow only fills in scores and notes.
- Pasted or fetched text steering Flow, or résumé text in searches (reuse the
  job coach guards).

## Constraints

- Tauri 2 + React. Voice agent is Deepgram's agent API with gpt-4.1 thinking;
  tools are declared in `agent_settings` and run in `run_tool`
  (`src-tauri/src/voice_agent.rs`).
- Web search is Tavily (`launcher::search_web`; the job cards branch adds
  `launcher::tavily(body)` with `include_domains`). Needs the user's Tavily
  key; without it, learning mode still opens and practises saved topics, but
  can't build a new roadmap and says so.
- The job cards branch edits the same files (`voice_agent.rs`, `lib.rs`,
  `tauri.conf.json`, `capabilities/default.json`). To keep merges small, all
  learning logic, tool definitions and prompt text live in a new
  `src-tauri/src/learning.rs`; `voice_agent.rs` gets two small hooks.

## Approaches considered

- **A. Practice first (picked).** Topics + sourced roadmap + graded voice
  scenarios. Fastest path to "prove it"; works for help desk and coding.
- B. Course-style stages (lesson, quiz, lab per step). Thorough but most work,
  and practice comes last. Becomes v2.
- C. Code labs first (folder + tests + VS Code). Great for DSA, no help for
  help desk now. Becomes v3.

## Design

### Data: `learning.json` in the app data folder

Same pattern as `notes.rs` / `jobs.rs`: a file lock, atomic write via
`.part` + rename, a `learning-changed` event after each save.

```
Learning {
  active: String,                 // id of the topic shown in the window
  topics: Vec<Topic>,
  sources: Vec<Source>,           // pages the last source search returned
}
Topic { id, title, goal, updated: String /* RFC 3339 */, steps: Vec<Step>, scenario: Option<Scenario> }
Step  { title, summary, source_title, source_url, attempts: Vec<Attempt> }
Scenario { step: usize /* 1-based */, kind: Kind, brief: String, started: String }
Attempt { at: String, kind: Kind, scores: Vec<Score>, feedback: String }
Score { criterion: String, points: u8 /* 0..=3 */, note: String }
Source { title, url }
Kind = Troubleshooting | Applying
```

A step's status is derived, not stored: "not started" (no attempts),
"practising" (best attempt under 75%), "passed" (any attempt at 75% or more).

### Trusted sources

Searches use Tavily with `include_domains` set to an allowlist in
`learning.rs`:

roadmap.sh, developer.mozilla.org, learn.microsoft.com, support.microsoft.com,
comptia.org, cisco.com, support.apple.com, docs.python.org,
docs.oracle.com, kubernetes.io, docs.docker.com, docs.aws.amazon.com,
cloud.google.com, owasp.org, nist.gov, cs50.harvard.edu, ocw.mit.edu,
khanacademy.org, git-scm.com, pytorch.org.

`save_roadmap` rejects a step whose `source_url` is not one of the URLs that
`find_sources` returned (kept in `Learning.sources`). That is what
"verified, not guessed" means in v1: every step links to a real page from a
trusted site that the search actually found.

Builder's calls (from the review):
- **Sources build up** across `find_sources` calls (deduplicated by URL,
  newest kept, capped at 40), so Flow can run a few narrower searches before
  saving a roadmap. Each search asks Tavily for 8 results. Several steps may
  share a source.
- **Subdomains count**: a host is trusted when it equals an allowlisted
  domain or ends with `.` plus it (`csrc.nist.gov`, `www.cisco.com`).
  Tavily's `include_domains` already matches subdomains.
- **Tavily call**: the job cards branch's `launcher::tavily` is not committed
  yet, so `learning.rs` makes its own small request (same key, same
  endpoint). Swap it for `launcher::tavily` once both branches are merged.

### Rubrics (fixed in code, each criterion 0 to 3)

- **Troubleshooting** (help desk): Asked clarifying questions; Worked in a
  logical order (simplest checks first, isolate the cause); Reached a correct
  fix or a sensible escalation; Communicated clearly and summarised the ticket.
- **Applying** (concepts, coding): Understood the problem; Chose a fitting
  approach; Explained trade-offs (time, space, edge cases); Walked through it
  correctly.

Score = points / 12, shown as a percentage and per criterion with Flow's note.

### Voice tools (defined and run in `learning.rs`)

1. `open_learning { topic? }`: opens the window. With a topic, picks the
   saved topic whose title best matches (case-insensitive word overlap), makes
   it active, and returns its roadmap with each step's status and best score,
   plus the next step to practise. With no match or no topic, returns the
   saved topic titles (or says there are none) so Flow can ask or offer to
   build one.
2. `find_sources { topic }` (only when search is set up): Tavily search on
   the allowlist; saves the results to `Learning.sources` and returns them
   fenced with `resume::as_reference`. The query is refused if
   `resume::search_leaks_resume` flags it.
3. `save_roadmap { topic, goal, steps: [{title, summary, source_url}] }`:
   creates the topic (or replaces the steps of a same-titled topic, keeping
   attempts on steps whose title is unchanged), makes it active, opens the
   window. 3 to 10 steps.
4. `start_scenario { step, kind, brief }`: saves the scenario on the active
   topic and shows its card (brief + the rubric's criteria) in the window.
   Returns the rubric so Flow knows what it will grade, then Flow stays in
   character.
5. `grade_scenario { scores: [{criterion, points, note}], feedback }`: must
   match the active scenario's rubric criteria exactly (all four, points
   0 to 3). Saves the attempt on that step, clears the scenario, and returns
   the total, the percentage and whether the step is now passed.

**A scenario left ungraded when a call ends** (builder's call): it stays on
the topic with its start time. `open_learning` reports it as unfinished, and
the prompt tells Flow to offer to restart it from the brief rather than grade
it, since the earlier conversation is gone. `start_scenario` replaces any
open scenario. The window shows it as "Unfinished".

`voice_agent.rs` changes: `agent_settings` appends `learning::PROMPT` and
`learning::tools(can_search)`; `run_tool` gets one arm that calls
`learning::run(app, name, &arguments)` for learning tool names.

### Prompt (summary of `learning::PROMPT`)

Learning mode starts when the user says so or names a topic to learn or get
back to: call `open_learning`. For a new topic, call `find_sources`, then
`save_roadmap` with 3 to 10 steps from the results, basic to advanced, each
citing its source; never invent a step or a link. Teach by doing: offer a
scenario on the next unpassed step. In a scenario, stay in character (a
caller who isn't technical, or a manager at a fictional company), reveal
details only when asked, and don't hint unless the user asks or is stuck.
When they're done or give up, call `grade_scenario`, then give two sentences
of feedback: what was strong and one thing to practise. When they're stuck
on a concept, explain it simply, optionally add a picture with
`add_image_to_whiteboard`, then ask one quick check question out loud.

### Window: `learning` pop-up (`#/learning`)

Same chrome as Notes/Planner (frameless, transparent, always on top, hides
on close, draggable header). Roughly 420 x 600.

```
┌ Learning ─────────────── [Help desk ▾] ✕ ┐
│ Goal: part-time help desk role           │
│ ── Roadmap ──────────────────────────────│
│ ✓ 1 Troubleshooting method   92%  ↗ src  │
│ ◐ 2 TCP/IP and DHCP basics   58%  ↗ src  │
│ ○ 3 Active Directory users        ↗ src  │
│ ── Scenario (step 2) ────────────────────│
│ "Caller: my laptop shows Wi-Fi but…"     │
│ Rubric: Questions · Order · Fix · Comms   │
│ ── Last grade: 58% ──────────────────────│
│ Questions 2/3  "asked about other devices"│
│ …                                        │
└──────────────────────────────────────────┘
```

The topic dropdown switches the active topic (command `learning_select`).
Source links open in the browser only if the URL is on that topic's steps
(command `open_learning_source`, same guard as `open_job`). Clicking a step
expands its summary. The window is read-mostly; everything else is by voice.

Registration: `tauri.conf.json` window, `capabilities/default.json`
window list, hide-on-close list in `lib.rs`, route in `src/app/router.tsx`,
`native.ts` calls (`learningRead`, `learningSelect`, `openLearningSource`)
and `learningChanged` event.

### Tests

- Rust (`learning.rs`): topic matching; `save_roadmap` rejects unknown or
  off-allowlist source URLs and bad step counts, and keeps attempts on
  unchanged steps; `grade_scenario` rejects wrong criteria and points over 3,
  computes the percentage and pass threshold; step status derivation; tool
  list depends on `can_search`. Update the tool count assertion in
  `voice_agent.rs`.
- Frontend (vitest): the window renders a topic's steps with status and score,
  the scenario card and the last grade, and an empty state.

### Needs a live voice test

Saying "activate learning mode" triggers `open_learning`; Flow builds a
roadmap only from `find_sources` results; Flow stays in character in a
scenario and grades with sensible scores; resuming a topic in a new call.

## Left to the builder

Exact styling (match Notes/Planner), window placement (beside the notes
window is fine), fuzzy-match details, wording of tool replies.
