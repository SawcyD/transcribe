# Flow Learn Binary Search Lab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The built-in binary search lab, end to end: Learning-window lab view, token-authenticated local API, VS Code Flow Lab panel, and the whiteboard visualizer with My Code Replay.

**Architecture:** Lab content in `src-tauri/labs/binary-search/` (include_str!). `flowlab.rs`: start/check/hint/submit/trace over the existing sandbox and lab store. `bridge.rs`: hand-rolled HTTP/1.1 on 127.0.0.1 with a bearer token and SSE. `vscode-extension/`: webview panel calling the bridge. `src/whiteboard/binarySearch.ts` + `BinarySearchPanel.tsx`: worked steps, divergence, Excalidraw `bsviz-` shapes.

**Tech Stack:** Rust (tokio, serde), React 19, Excalidraw 0.18, VS Code API (`@types/vscode`), vitest, node --test.

**Spec:** `docs/superpowers/specs/2026-11-13-flow-learn-binary-search-lab-design.md`

## Global Constraints

- All learner code through `sandbox::shared` (no sandbox, no run).
- Hidden test names, messages and code never in API responses, window data, store or logs.
- Bridge: 127.0.0.1 only; 401 without token; 403 with Origin or wrong Host; 404 unless folder is a saved lab folder; 16 KB body cap.
- Visualizer shapes: ids `bsviz-…`, CaptureUpdateAction.NEVER, removed on close, stripped on save.
- Verification array `[2, 5, 8, 12, 16, 23, 38]`.

## Review Focus

1. Check while a check is running (double click): serialised, second waits or is refused cleanly.
2. Lab folder deleted by the user: API 404 / start makes a new copy.
3. Flow not running: extension shows "Open VoiceFlow" instead of erroring.
4. Array input with spaces, negatives, duplicates, unsorted: validated with a clear message.
5. Trace from code with no `mid` variable: clear "unusable trace" error.

---

### Task 1: Lab content, runner result, flowlab logic
- [ ] Content files + `lab.json`; runner FLOW-RESULT adds `passing` and visible-only `messages`.
- [ ] Tests: content verified in sandbox (solution passes all, starter fails all visible), no hint contains a solution line, progress/feedback/hint/submit logic, hidden names absent from submit output.

### Task 2: Bridge API
- [ ] Tests over a real socket: 401, 403 Origin, 403 Host, 404 folder, 413 body, happy GET /v1/lab, SSE event after a change.

### Task 3: Commands, voice tools, Learning lab view
- [ ] Tauri commands + tools + prompt; lab view with buttons; vitest for rendering and actions.

### Task 4: VS Code extension
- [ ] `vscode-extension/` package, panel, bridge client, `tsc` build, `node --test` for the HTML render.

### Task 5: Visualizer and replay
- [ ] `workedSteps`, `diverge`, `parseArray` + vitest; panel + Excalidraw shapes; trace runner in Rust with tests (correct, missing, buggy diverges at step 2, buggy loop, no-mid unusable).

### Task 6: Verify
- [ ] All checks; smoke: start lab, open VS Code with the dev extension, hint/check/submit both sides, whiteboard stepping. Report what was and wasn't verified.
