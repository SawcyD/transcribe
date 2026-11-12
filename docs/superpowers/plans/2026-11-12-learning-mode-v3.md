# Learning Mode v3 (Python Code Labs) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Flow builds a checked Python lab for a roadmap step, opens it in VS Code, explains test failures and grades with visible plus hidden tests.

**Architecture:** New `src-tauri/src/labs.rs`: pure checks (names, text filter, unittest output parsing, folder naming), an embedded Python `ast` checker, a time-limited `unittest` runner, the lab build/verify/write flow, and the tools. `Step.labs` in `learning.rs`; step status counts the best lab grade. A Lab card in `Learning.tsx`.

**Tech Stack:** Rust (Tauri 2, std::process), Python 3 stdlib (`ast`, `unittest`), React 19 + vitest.

**Spec:** `docs/superpowers/specs/2026-11-12-learning-mode-v3-code-labs-design.md`

## Global Constraints

- Starter/solution names match `[a-z0-9_]+\.py`, not starting `test_`; ≤ 6 starter files; solution names == starter names; ≤ 40 KB total.
- Test files are named `test_visible.py` (lab folder plus private copy) and `test_hidden.py` (private only).
- Allowed imports and dunder/call lists are copied verbatim from the spec.
- Runs: `-I -m unittest discover`, 20 s limit, env cleared except PATH/SYSTEMROOT/TEMP/TMP, scratch copy only, output tail 4,000 chars.
- Build check: solution passes all (≥ 3 tests); starter fails ≥ 1.
- Folders: `Documents/VoiceFlow Labs/<topic slug>/<NN>-<lab slug>[-k]`, never overwrite.
- A step passes at ≥ 75% best scenario OR best graded lab.

## Review Focus

1. User edits `test_visible.py` to cheat: grading uses the private copy (test).
2. User deleted a starter file: the run reports failures, not a crash (covered by the runner: missing module = errors).
3. Python missing: clear message, no panic (test `find_python` fallback message path).
4. Infinite loop in user code: killed at 20 s, recorded as timed out (integration test with a 2 s limit).
5. A dunder escape in Flow's code: refused by the ast checker (integration test).

---

### Task 1: Pure checks and data
- [ ] Tests: `file_names_and_sizes`, `text_filter_catches_obvious_calls`, `parses_unittest_output`, `lab_folders_never_overwrite`, `a_graded_lab_can_pass_a_step`. Watch fail; implement; pass.

### Task 2: Python checker and runner
- [ ] Integration tests (skip without Python): `ast_checker_refuses_escapes_and_allows_plain_code`, `runner_counts_and_times_out`, `a_lab_is_verified_before_it_is_written` (good lab passes; wrong-test lab refused; hidden tests not in folder; grading uses private visible tests).

### Task 3: Tools, commands, window
- [ ] Tools `create_lab`, `run_lab_tests`, `grade_lab`, `open_lab`; prompt; tool count 29 -> 33; `learning_open_lab`; Lab card + badge with frontend test. All four checks pass. Commit.
