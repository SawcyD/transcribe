# Lab Sandbox Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** All learner-code runs happen in an AppContainer + Job object, using an app-owned copy of Python.

**Architecture:** New `src-tauri/src/sandbox.rs`. `Sandbox::prepare(root, python)` copies the runtime into `root/runtime`, creates the container profile and grants RX on `root/runtime` and `root/scratch`. `Sandbox::run_python(files, entry, limit) -> Ran` writes the files plus an entry script into `root/scratch/run-<uuid>`, launches the copied python in the container inside a Job, waits, reads stdout/stderr and deletes the folder. `labs.rs` runs unittest through it (entry = the existing guarded runner) and keeps `run_limited` for the ast checker only.

**Tech Stack:** Rust, `windows` 0.62 (Security, Isolation, Authorization, JobObjects, FileSystem, Threading).

**Spec:** `docs/superpowers/specs/2026-11-13-lab-sandbox-design.md`

## Global Constraints

- Grants only on app-owned `runtime` and `scratch` (RX, inherited), made before files are copied in. Never on private lab folders or the user's Python.
- Job: KILL_ON_JOB_CLOSE, ACTIVE_PROCESS=1, PROCESS_MEMORY=512 MB; timeout via TerminateJobObject.
- Environment block: PYTHONHOME=runtime, PYTHONDONTWRITEBYTECODE=1, SYSTEMROOT, TEMP/TMP=run folder.
- Handles inherited only via HANDLE_LIST: NUL stdin, stdout file, stderr file.
- No sandbox → learner code doesn't run, with a reason.
- Entry script is named `flow-run.py` (a dash: never a lab module name).

## Review Focus

1. A second app start with the profile already created: reuses the SID (test: prepare twice).
2. The user's Python changes version: the runtime is recopied (test on the version marker).
3. A run's scratch folder is always deleted, even on timeout (test).
4. Paths with spaces (Documents, AppData): quoting in the command line (test with a spaced root).
5. Private lab folders are never granted (test: sandbox can't read a sibling `labs/<id>` folder).

---

### Task 1: Sandbox module with OS-boundary tests
- [ ] Tests (Windows + Python, skip otherwise): `plain_unittest_runs`, `cannot_read_outside`, `cannot_list_profile`, `no_network`, `cannot_start_programs`, `timeout_kills_and_cleans`, `memory_cap`, `prepare_twice_reuses_profile`, `runtime_recopies_on_version_change`, `private_sibling_folders_stay_private`. Watch fail, implement, pass.

### Task 2: Route labs through it
- [ ] `labs::run_unittest`, `verify`, `lab_run` take the sandbox; existing v3 tests pass through it; tools report a clear reason when the sandbox is unavailable. All four checks pass. Commit.
