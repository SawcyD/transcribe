# Learning mode v3: Python code labs

Builds on v1 (topics, roadmaps, scenarios) and v2 (lessons, quizzes).

## Why

The user wants to *apply* what they learn ("knowing what a binary search tree
is isn't enough"), for school DSA and their longer goal (AI, backend, DevOps).
A code lab is the hands-on version of a scenario. A fictional company hands
over a small Python codebase with a task, the user changes it in VS Code, and
tests grade the result. While working, the user can ask "what's this error
about?"

## Goals

- **Flow writes the lab for a roadmap step.** A short company story, starter
  code, visible tests, hidden tests and a reference solution.
- **The app checks every lab before the user sees it.**
  - The reference solution must pass every visible and hidden test.
  - The unchanged starter code must fail at least one test.
  - A broken lab goes back to Flow with the test output to fix (approach A).
- **Opening the lab:** the lab folder opens in VS Code. A plain folder
  window is the fallback.
- **"What's this error?"** Flow runs the visible tests on the user's current
  code, reads the failures and explains them. It can also use
  `look_at_screen`.
- **Grading:** the share of visible plus hidden tests that pass, saved on the
  roadmap step. A step counts as passed with a scenario *or* a lab at 75% or
  more.
- **Python only.** The runner is the built-in `unittest`, with nothing to
  install.

## Non-goals

- Other languages, pytest, packages and virtualenvs.
- A preferred-editor setting. VS Code, or open the folder.
- Code review of style. The grade is tests only; Flow can comment out loud.
- Help desk labs on a real or virtual machine. The v1 scenarios cover help
  desk.

## Anti-goals

- **A wrong test grading the user.** No lab reaches the user until its
  reference solution passes everything.
- **Hidden tests or the solution in the lab folder.** Passing must mean
  solving it.
- **Flow-written code doing anything beyond pure Python logic on the user's
  machine.** Lab code comes from a model that has read web pages, so a prompt
  injection could try to slip in harmful code.
- **Runaway runs.** Every run has a time limit.

## Approaches considered

- **A. Flow writes labs, and the app checks them against a reference solution
  (picked).** Labs follow whatever step the user is on, and the check catches
  wrong tests. It costs some model time per lab.
- B. Labs written into the app ahead of time. These are reliable, but few and
  fixed.
- C. Exercism's Python track. The tests are reliable, but they're puzzles
  rather than codebases, and the app would need to download them.

## Design

### Where things live

- **Lab folder (the user's):** `Documents/VoiceFlow Labs/<topic>/<NN>-<slug>/`.
  It holds `README.md` (the story, the task, how to run the tests), the
  starter `.py` files and `test_visible.py`.
- **Private (app data):** `labs/<lab id>/`. It holds `test_hidden.py`, the
  `solution/` files and the scratch run folders. The user never sees it, and
  Flow never reads it back out loud.
- **Store (`learning.json`):** each `Step` gets
  `labs: Vec<Lab>` (all `#[serde(default)]`):

```
Lab { id, title, story, folder: String /* absolute path */, files: Vec<String> /* starter file names */,
      created: String, runs: Vec<LabRun> }
LabRun { at, graded: bool, passed: usize, total: usize, output: String /* last 4,000 chars */ }
```

  A lab's best grade is its best `graded` run, as passed / total. Step status
  becomes "passed" when the best scenario or the best lab grade is 75% or more.
  There's at most one open lab per topic: the newest lab on the focused step,
  or else the newest anywhere.

### Lab safety check (pure, before anything is written or run)

This applies to every file Flow sends: starter, tests, hidden tests and
solution. The user's own edits are never checked, because their code is
theirs.

- **File names:** `[a-z0-9_]+\.py`. No folders and no `..`. At most 6 starter
  files and 40 KB in all.
- **Imports:** allowed only from `unittest, typing, collections, heapq,
  bisect, math, itertools, functools, dataclasses, re, string, random,
  statistics, enum, abc, copy, operator, decimal, fractions` and the lab's own
  module names.
- **Forbidden text:** `__import__`, `eval(`, `exec(`, `compile(`, `open(`,
  `globals(`, `getattr(`, `setattr(`, `breakpoint(`, `input(`.

A failed check returns the reason to Flow, which rewrites the lab.

### Running Python

`run_unittest(dir, pattern) -> RunResult { passed, total, output }`:

- **Command:** `python -m unittest discover -s <dir> -p <pattern> -v`. On
  Windows it tries `py -3` first, then `python`. Python's own startup flags
  disable user site-packages (`-s`), and the environment is cleared except for
  `PATH`, `SYSTEMROOT` and `TEMP`.
- **Limits:** a 20-second timeout, after which the run is killed and the
  result is "timed out". Output is capped at 4,000 characters (the tail).
- **Counting:** from `Ran N tests` and `FAILED (failures=x, errors=y)` or
  `OK`. If the run can't be parsed, nothing counts as passed.
- **No Python:** returns a clear message ("Python isn't installed or isn't on
  PATH").

### Building a lab (`create_lab` tool)

The arguments are
`{ step, title, story, task, files: [{name, content}], visible_tests, hidden_tests, solution: [{name, content}] }`.

1. Run the safety check on everything.
2. **Check run 1:** a scratch folder with the solution files (in place of the
   starter files) plus both test files. Every test must pass, and at least 3
   tests must exist.
3. **Check run 2:** a scratch folder with the starter files plus both test
   files. At least one test must fail.
4. If either check fails, return to Flow which check failed, with the output,
   and save nothing.
5. On success:
   - Write the lab folder and the private folder, and save the `Lab`.
   - Set the topic's focus to the step.
   - Open the folder in VS Code: `code <folder>` through the launcher, falling
     back to opening the folder.
   - Show the learning window.
   - Return the story to tell, without the tests or the solution.

Only one lab per step is kept open. A new lab replaces the old one's place in
the window, but the old folder stays on disk.

### Tools

- `create_lab` (above).
- `run_lab_tests {}`: runs `test_visible.py` on the user's current files in
  the open lab folder. It saves a `LabRun { graded: false }` and returns the
  output, fenced with `resume::as_reference`, because it is the user's code
  and output, not instructions. This is "what's this error about?".
- `grade_lab {}`: copies the user's current starter files, `test_visible.py`
  and the private `test_hidden.py` into a scratch folder and runs all of them.
  It saves a `LabRun { graded: true }` and returns passed/total, the percent,
  whether the step is now passed, and the names of failing tests. Hidden test
  names are shown but their code is not.
- `open_lab {}`: reopens the open lab's folder in VS Code.

### Prompt additions

- Offer a lab for coding topics after the quiz, or instead of a scenario when
  the step is about writing code.
- Build labs small: one task, 2 or 3 short files, 3 to 8 visible tests and 2 to
  5 hidden ones covering edge cases. Use only the allowed imports.
- If `create_lab` reports a failed check, fix the lab and try again; don't
  hand it out.
- After it opens, tell the story in two sentences.
- **When the user asks about an error:** call `run_lab_tests` and explain the
  first failure in plain words, without giving away the full fix unless asked.
  `look_at_screen` is there for errors that aren't from the tests.
- **When they say they're done:** call `grade_lab` and give the result and one
  tip.

### Window

The learning window gets a **Lab** card for the focused step's newest lab:

- Its title and story, with an **Open in VS Code** button (`learning_open_lab`)
  and the folder path.
- The last run: "Visible tests 4/6" or "Graded 9/11 (82%)", with failing test
  names.
- A step badge: "Lab 82%".

### Commands

- `learning_open_lab {topic, step}`: opens that step's lab folder.

### Tests

- **Rust:**
  - The safety check: allowed and forbidden imports, banned calls, bad file
    names and the size limit.
  - Parsing `unittest` output: OK, FAILED with failures and errors, and
    garbage.
  - Lab folder naming (slug and numbering).
  - Lab status counting toward a passed step.
  - An integration test that runs real Python when it is available (skipped
    otherwise). It builds a tiny lab whose reference solution passes and whose
    starter fails, then a broken lab that is refused.
  - Hidden tests never written to the lab folder.
- **Tool list:** the count goes from 29 to 33.
- **Frontend:** the lab card shows the story, the last run and the open
  button.

### Needs a live voice test

Flow builds a sensible lab from a step, and it opens in VS Code; "what's this
error?" gets a useful plain explanation; grading feels fair.

## Calls made after the builder check

- **The safety check reads the code's structure with Python's own `ast`, not
  text matching.** Text bans are easy to get around, for example with
  `().__class__.__base__.__subclasses__()`. The app runs a small checker
  script, kept in the app, with the same Python. The checker:
  - allows imports only from the list above, plus the lab's own modules;
  - refuses any attribute or name that starts and ends with `__`, except
    `__init__`, `__name__`, `__main__`, `__eq__`, `__lt__`, `__le__`,
    `__gt__`, `__ge__`, `__hash__`, `__repr__`, `__str__`, `__len__`,
    `__iter__`, `__next__`, `__contains__`, `__getitem__`, `__setitem__` (as
    method definitions, `super().__init__` and the `__name__ == "__main__"`
    guard);
  - refuses calls to `eval`, `exec`, `compile`, `open`, `input`, `vars`,
    `globals`, `locals`, `getattr`, `setattr`, `delattr`, `breakpoint`,
    `__import__` and `memoryview`.

  The text check stays as a first, cheap filter. There's no OS sandbox in v3:
  each run gets its time limit, a cleared environment and a scratch folder.
  **Leftover risk:** a determined escape through Python internals isn't
  impossible, but it would have to get past structural checks on code Flow
  wrote. The user's own code is never checked, because it's theirs. An OS
  sandbox (a Windows Job Object or restricted token) is a possible later
  hardening.
- **Folder names:** `Documents/VoiceFlow Labs/<topic title slug>/<step NN>-<lab title slug>/`,
  with NN the step number padded to 2 digits. If that folder exists, `-2`,
  `-3`, … is added. **An existing folder is never overwritten,** because it
  holds the user's work.
- **The solution must have exactly the same file names as the starter.** Run
  1 swaps each starter file for the solution file of the same name, so "the
  starter fails" means something. Tests may import only the starter modules
  and the allowed list.
- **VS Code is launched with the `code` command on PATH** (from the VS Code
  install). If that fails, the folder opens in File Explorer through the
  opener.
- **Tests always run in a scratch copy** under app data, never in the user's
  folder, so no stray `__pycache__` or hidden test lands there.

## Changed after the final review

The review found one-line ways around the structural check, such as
`random._os.system(...)`, `typing.sys.modules`, `operator.attrgetter`, and a
starter named `os.py` or `unittest.py`. So:

- **A runtime guard.** Every test run starts with a Python audit hook
  (PEP 578), which can't be removed once installed. For the whole run it
  blocks starting programs, network, native code (`ctypes`), registry access,
  and writing, deleting or renaming files. Reading is allowed. This applies to
  the user's code too during runs. Labs are plain logic, so nothing legitimate
  is lost, and it means even a bad lab can't do harm while it runs. (This
  replaces "the user's own code is never checked" for run time.)
- **The structural check now also refuses:**
  - a starter file named like any Python module;
  - dotted imports (except `collections.abc`);
  - importing private names or modules from an allowed module;
  - module-valued attributes (`.sys`, `.os`, `._os`, and others);
  - `_private` attributes of imported modules;
  - `attrgetter`, `methodcaller` and `Formatter`.
- **The count comes from unittest's own report** (stderr, last `Ran` line),
  so printed text can't fake a grade.
- **A timeout kills the whole process tree** (`taskkill /T`), and the
  interpreter is resolved to the base Python, not a venv redirector.

An OS-level sandbox (a Job Object or restricted token) stays a possible later
hardening.

## Left to the builder

Exact README wording, scratch-folder cleanup timing, styling (match v1/v2),
the reply wording.
