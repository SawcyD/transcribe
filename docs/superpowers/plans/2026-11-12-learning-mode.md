# Learning Mode v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Saved learning topics with a sourced roadmap and graded voice scenarios, opened by voice into a `learning` pop-up.

**Architecture:** All logic in a new `src-tauri/src/learning.rs` (store, pure validation/grading, Tavily search, tool definitions, prompt, tool runner). `voice_agent.rs` gets two hooks. A read-mostly React window at `#/learning`.

**Tech Stack:** Rust (Tauri 2, serde, reqwest, chrono), React 19 + vitest.

**Spec:** `docs/superpowers/specs/2026-11-12-learning-mode-design.md`

## Global Constraints

- Store: `learning.json` in app data dir; file lock; write `.part` then rename; emit `learning-changed`.
- Rubric criteria fixed in code, 4 per kind, points 0..=3; pass at >= 75% (9/12).
- Roadmap: 3 to 10 steps; each `source_url` must be in `Learning.sources`.
- Sources: deduplicated by URL, newest first, capped at 40; Tavily `max_results` 8 with `include_domains` = allowlist.
- Trusted host: equals an allowlisted domain or ends with `.` + domain.
- Search query refused when `resume::search_leaks_resume` flags it; results fenced with `resume::as_reference`.
- Tool names: `open_learning`, `find_sources` (only when search is set up), `save_roadmap`, `start_scenario`, `grade_scenario`.

## Review Focus

1. Source URL with different trailing slash / `http` vs `https` than search result: compare exactly; reject `http://` (test: rejects non-https).
2. `grade_scenario` with no open scenario: clear error, nothing saved (test).
3. Re-saving a roadmap with the same title: attempts kept on steps with unchanged titles (test).
4. `open_learning` with an empty store: says there are no topics yet (test).
5. Malformed/empty `learning.json`: treated as empty, not an error (follows notes/jobs pattern; `unwrap_or_default`).

---

### Task 1: Store and pure logic (`learning.rs`)

**Files:** Create `src-tauri/src/learning.rs`; modify `src-tauri/src/lib.rs` (`mod learning;`).

**Produces:** types `Learning, Topic, Step, Scenario, Attempt, Score, Source, Kind` (serde camelCase, `Kind` lowercase); `fn criteria(kind) -> [&str; 4]`; `fn percent(&Attempt) -> u8`; `fn status(&Step) -> &'static str` ("not started" | "practising" | "passed"); `fn trusted(url) -> bool`; `fn add_sources(&mut Learning, Vec<Source>)`; `fn find_topic(&Learning, &str) -> Option<usize>`; `fn save_roadmap(&mut Learning, title, goal, steps) -> Result<usize, String>`; `fn start_scenario(&mut Learning, step, kind, brief, now) -> Result<(), String>`; `fn grade(&mut Learning, scores, feedback, now) -> Result<Attempt, String>`; `fn describe(&Topic) -> String`; `read/update(app, ..)` like `jobs.rs`.

- [ ] Tests: `trusted_hosts_include_subdomains_only_on_the_allowlist`, `sources_dedupe_and_cap_at_40`, `roadmap_needs_found_https_sources_and_3_to_10_steps`, `resaving_a_roadmap_keeps_attempts_on_unchanged_steps`, `topics_match_by_words`, `grading_needs_an_open_scenario_and_the_exact_rubric`, `grade_percent_and_pass_threshold`.
- [ ] Implement; `cargo test learning` passes.

### Task 2: Voice tools

**Files:** `learning.rs` (`PROMPT`, `tools(can_search) -> Vec<Value>`, `async fn run(app, name, &Value) -> Option<String>`, `async fn search(topic) -> Result<Vec<Source>, String>`, `show(app)`); `voice_agent.rs` hooks; update tool-count assertion (16 -> 20 without search).

- [ ] Tests: `tools_offer_find_sources_only_with_search`, prompt contains `open_learning`.
- [ ] Implement; `cargo test` passes.

### Task 3: Window

**Files:** `tauri.conf.json` (`learning` window 420x600 like notes), `capabilities/default.json`, `lib.rs` hide-on-close + commands `learning_read`, `learning_select`, `open_learning_source`; `src/lib/native.ts`; `src/learning/Learning.tsx` + `Learning.test.tsx`; `src/app/router.tsx`; styles next to notes styles.

- [ ] Test: renders steps with status/score/source, scenario card, last grade; empty state.
- [ ] Implement; `pnpm test`, `pnpm lint`, `pnpm build`, `cargo test` pass. Commit.
