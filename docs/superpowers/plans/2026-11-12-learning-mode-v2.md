# Learning Mode v2 (Lessons and Quizzes) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each roadmap step gets a lesson (from its source page) and a quiz answered by click or voice, ahead of the v1 scenario.

**Architecture:** Pure logic plus tools in `src-tauri/src/learning.rs`; Tavily extract via `launcher::tavily_post`; window commands in `commands.rs`; lesson/quiz panels in `src/learning/Learning.tsx`.

**Tech Stack:** Rust (Tauri 2, serde), React 19 + vitest.

**Spec:** `docs/superpowers/specs/2026-11-12-learning-mode-v2-lessons-quizzes-design.md`

## Global Constraints

- New fields are `#[serde(default)]`; v1 `learning.json` loads unchanged.
- Lesson: 3 to 6 points, at most 2 images, each from `candidates` (https, max 12). Page text cut to 6,000 chars, fenced with `resume::as_reference`.
- Quiz: 3 to 5 questions, exactly 4 options, key A to D; one explain question; answers can't change once given; explain points 0 to 3.
- `show_quiz` needs a started lesson on that step; `Quiz.from_source` copies the lesson's.
- Voice answers go to the newest quiz (by `created`) across topics; window commands name `topic` and `step`.
- Typed explanation text always wins over Flow's paraphrase.
- `learning_read` masks `answer` to `null` on unanswered questions.
- `learning_image` serves only URLs in some `lesson.images`.

## Review Focus

1. Choice given as "b", "B", "2" or "option B": all accepted as B; "E"/"5" rejected (test).
2. Answer given when no quiz exists: clear error (test).
3. v1 JSON without lesson/quiz fields loads (test).
4. Re-saved roadmap keeps lesson/quiz on unchanged steps (test).
5. Window never receives an unanswered key (test on `for_window`).

---

### Task 1: Data and pure logic

**Produces in `learning.rs`:** `Lesson`, `Quiz`, `Question { prompt, options, answer: Option<usize>, chosen }`, `Explain`, `Step.lesson/quiz`, `Topic.focus`; `begin_lesson(&mut Learning, step, from_source, based_on, candidates) -> Result<(), String>`; `fill_lesson(&mut Learning, step, points, images) -> Result<(), String>`; `set_quiz(&mut Learning, step, Vec<NewQuestion>, explain, now) -> Result<(), String>`; `parse_choice(&str) -> Option<usize>`; `answer(&mut Learning, Option<(&str, usize)>, question, choice) -> Result<Answered, String>`; `explain(&mut Learning, Option<(&str, usize)>, answer, Option<(u8, note)>) -> Result<String, String>`; `for_window(&Learning) -> Learning`; `lesson_image_allowed(&Learning, url) -> bool`; `answered_message(&Answered) -> String`.

- [ ] Tests named in the spec plus Review Focus; watch fail; implement; `cargo test learning::` passes.

### Task 2: Tools and Tavily extract

- [ ] `launcher::tavily_post(endpoint, body)`; `tavily(body)` delegates.
- [ ] Tools `start_lesson`, `show_lesson`, `show_quiz`, `answer_quiz`, `grade_explanation` (always offered; `start_lesson` falls back when search isn't set up). PROMPT updated. Tool-count test 24 -> 29.
- [ ] `cargo test` passes.

### Task 3: Window

- [ ] Commands `learning_answer`, `learning_explain`, `learning_image`; `learning_read` returns `for_window`. native.ts types and calls.
- [ ] Lesson panel, quiz panel, step badges; tests first; `pnpm test`, `pnpm lint`, `pnpm build`, `cargo test` pass. Commit.
