# Lab sandbox: AppContainer isolation for learner code

The first of four parts of the "Flow Learn coding lab" request. The other
three are the lab view and its local API, the VS Code extension, and the
binary search whiteboard visualizer. Each comes after this one.

## Why

The request requires "an execution boundary for learner code that prevents
access outside the lab. A working directory and timeout alone do not provide
isolation." Today's runner (v3, `labs.rs`) runs Python in a scratch copy with
a timeout and an audit hook. The hook blocks writes, programs and network,
but **code can still read any file the user can**, and Python's docs say
audit hooks are not a sandbox. Check Step, Submit Lab and My Code Replay all
run learner code, so they need a real boundary. The user chose to build it.

## Goals

- **Learner code runs inside a Windows AppContainer,** the OS sandbox used for
  Store apps and browser renderers. It has:
  - no network, because it gets no capabilities;
  - no access to the user's files except what is explicitly granted:
    - **read and execute** on the Python install;
    - **read, write and execute** on that run's own scratch folder only.
- **Every sandboxed run sits in a Job object** with:
  - kill-on-close, so a timeout or a crash takes the whole process tree down;
  - a limit of one active process, so it can't start programs;
  - a memory cap (512 MB).
- **All learner-code runs go through it:**
  - v3's `run_lab_tests` / `grade_lab`, and the build-time `verify` (which
    runs Flow's code);
  - later, Check Step, Submit Lab and the trace for My Code Replay.
- **No sandbox, no run.** If the sandbox can't be set up, learner code isn't
  run at all, and the user is told why. There is no unsandboxed fallback.
- **The v3 audit-hook guard stays inside the sandbox** as a second layer.

## Non-goals

- macOS and Linux. The app is Windows-only today. Other platforms get "labs
  need Windows" until a platform sandbox exists.
- Sandboxing the `ast` safety checker. It only parses Flow's code and never
  runs it.
- Limiting CPU beyond the existing 20-second timeout.

## Anti-goals

- Weakening the user's system to make the sandbox work. Granting the sandbox
  access to a folder adds one entry for our sandbox to that folder's
  permissions. Nothing is removed or loosened for anyone else.
- Silent fallback to unsandboxed execution.

## Constraints found on this machine

- `py -3` resolves to `C:\Python313\python.exe`, which has **no `Lib`**. Its
  standard library is in `C:\Users\…\AppData\Local\Programs\Python\Python313`,
  found today through the Python registry key. An AppContainer can't read the
  user's registry hive, so inside the sandbox Python wouldn't find its
  library. The design must set `PYTHONHOME` explicitly.
- A Store Python (3.12, `WindowsApps`) is also installed. Store app aliases
  can't be launched from inside an AppContainer, so it isn't used.
- The `windows` crate 0.62 is already a dependency. It needs these extra
  features: `Win32_Security`, `Win32_Security_Isolation`,
  `Win32_Security_Authorization`, `Win32_System_JobObjects` and
  `Win32_Storage_FileSystem`.

## Approaches considered

- **A. AppContainer + Job object (picked).** This is a real OS boundary and
  needs no admin rights or extra installs. The cost is Windows-specific code
  and granting the sandbox read access to the Python folders.
- B. Restricted token / low integrity level. It blocks writes, but low
  integrity can still read most user files, so it fails the "no access
  outside the lab" goal.
- C. Windows Sandbox / WSL / containers. These are strong, but need optional
  Windows features or installs and take seconds to start per run, which is
  too heavy for "check this step".

## Design

### Finding Python for the sandbox (once, unsandboxed, cached)

Run the found interpreter (the existing `find_python`) in an empty temporary
folder, with `-s -c` printing two paths:
- `sys._base_executable` or `sys.executable`, giving **exe**;
- the folder that holds `os.py`, giving **stdlib**. Its parent is **home**.

The result is a `SandboxPython { exe, home }`. It's invalid unless:
- `exe` exists;
- `home\Lib\os.py` exists;
- the exe isn't under `WindowsApps`.

### Preparing the AppContainer (once per app start)

1. `CreateAppContainerProfile("VoiceFlow.Labs", …)`. If it already exists,
   use `DeriveAppContainerSidFromAppContainerName`.
2. Grant the container's SID read and execute, inherited by subfolders and
   files, on:
   - the exe's folder;
   - `home`;
   - the scratch root (`%APPDATA%\…\labs\scratch`). The scratch root gets
     **modify** as well, so the container can write its own output there.

   The grants go through `GetNamedSecurityInfoW`, `SetEntriesInAclW` and
   `SetNamedSecurityInfoW`. Granting when the entry already exists changes
   nothing.

### Running (`sandbox::run`)

`run(python, args, workdir, limit) -> Result<Ran, String>`, with the same
`Ran` as today:
- **The work folder** is a fresh `scratch\run-<uuid>`, created by the app
  before the run.
- **Output files:** stdout and stderr go to files in that folder, opened by
  the app as inheritable handles and passed through
  `PROC_THREAD_ATTRIBUTE_HANDLE_LIST`, so only those handles are inherited.
- **Starting the process:** `CreateProcessW` uses a `STARTUPINFOEXW` with
  `PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES` (the container SID and no
  capabilities), and the flags `EXTENDED_STARTUPINFO_PRESENT`,
  `CREATE_SUSPENDED`, `CREATE_NO_WINDOW` and
  `CREATE_UNICODE_ENVIRONMENT`.
- **Environment:** `PYTHONHOME=home`, `PYTHONDONTWRITEBYTECODE=1`,
  `SYSTEMROOT`, and `TEMP`/`TMP` pointing at the run folder. Nothing else.
- **Job object:** before the process resumes, it's assigned to a Job with
  `KILL_ON_JOB_CLOSE`, `ACTIVE_PROCESS = 1` and
  `JOB_OBJECT_LIMIT_PROCESS_MEMORY = 512 MB`. Then `ResumeThread`.
- **Waiting:** `WaitForSingleObject` until `limit`. On timeout,
  `TerminateJobObject`. Closing the job handle kills anything left.
- **Clean-up:** after the run, read the two output files and delete the run
  folder.

`labs::run_unittest` and `labs::verify` call `sandbox::run` in place of
`run_limited`. `run_limited` stays only for the `ast` checker.

### When the sandbox isn't available

Learner-code tools return a clear reason, for example: "Labs need Python
installed for everyone or in your user folder with its Lib folder; this
Python can't run in the sandbox: <why>." Nothing runs.

### Tests

These are integration tests. They run only on Windows with Python, and
otherwise skip.
- **Normal code works:** a sandboxed unittest in the run folder works, with
  counts as today.
- **Reading outside is blocked:** a test that reads a file in another temp
  folder, created by the test harness and not granted, gets
  `PermissionError`.
- **Reading the profile is blocked:** a test that reads
  `%USERPROFILE%\NTUSER.DAT`'s folder listing (`os.listdir(home)`) is
  refused.
- **Network is blocked:** `socket.create_connection(("1.1.1.1", 80),
  timeout=2)` fails. This runs with the audit hook *disabled*, to prove the OS
  boundary alone holds.
- **Process limit:** a test that starts `cmd` is refused by the job's process
  limit, also with the hook disabled.
- **Timeout:** an endless loop is killed at the limit, and no process stays
  in the job.
- **Memory cap:** a test that allocates 1 GB fails.
- **Existing behaviour:** the existing v3 tests still pass through the
  sandbox.

## Calls made after the builder check (these replace the earlier parts they contradict)

The builder found that granting the sandbox access to the user's Python
needs admin rights here:
- **Admin needed:** `C:\Python313` is owned by Administrators, and the user
  lacks WRITE_DAC.
- **DLLs would fail to load:** `python313.dll` and the vcruntime DLLs load
  under the sandbox token, so they'd be denied.
- **Thousands of changes:** an inherited grant would rewrite thousands of
  ACLs, and those changes would outlive the app.

So:

- **The sandbox runs the app's own copy of Python.** The first time a lab
  runs, the app copies the user's interpreter into
  `%APPDATA%\…\labs\runtime\`:
  - `python.exe`, `python3*.dll` and `vcruntime*.dll` from the exe folder;
  - every `.pyd` and `.dll` from both the exe folder's and home's `DLLs`;
  - home's `Lib`, without `site-packages`, `test`, `idlelib`, `tkinter`,
    `turtledemo`, `ensurepip`, `lib2to3` and `__pycache__`.

  This is roughly 40 to 60 MB, done once. A `version.txt` holding
  `sys.version` and the source exe's size and modified time triggers a fresh
  copy when the user's Python changes. `PYTHONHOME` is the runtime folder.
  The mixed layout here is handled because both `DLLs` folders are merged.
  Discovery checks `home\Lib\os.py` and copies whatever DLL folders exist.
- **Only app-owned folders get grants:** `labs\runtime` and
  `labs\scratch`, read and execute for the sandbox SID. The app owns both, so
  no admin is needed, and the user's Python and system are never touched.
  Uninstalling removes app data with the grants. The container profile is
  left in place, since it's harmless and the next run reuses it.
- **Learner code writes nothing.** The scratch folder is **read and execute
  only**, with no write access and no low-integrity label work. The audit hook
  also blocks writes. The app opens stdout and stderr itself and passes them
  in through `HANDLE_LIST` along with a NUL handle for stdin. The access
  check happens when the app opens them, so the sandbox can write to those two
  handles but nothing else.
- **`sandbox::run` takes the files to run, not a folder.** Its form is
  `run_tests(files: &[(name, bytes)], limit) -> Ran`. It writes them into a
  fresh `scratch\run-<uuid>` (under the granted root), runs them and deletes
  the folder. `verify` and `lab_run` pass their files in. Tests get a
  `Sandbox::prepare(root)` so they use a temporary root that's granted the
  same way.

## Left to the builder

The exact Win32 call sequence and error wording, where the container and Job
handles live, and how the unsandboxed discovery is cached.

## Changed after the security review

- **One container per run.** A shared container could list the scratch
  folder and read a concurrent run's files, such as hidden tests and a
  solution being verified. Each run now creates its own AppContainer profile
  (`VoiceFlow.Labs.Run.<id>`), gets read and execute on its own run folder
  only, and deletes the profile afterwards, along with its writable profile
  folder and registry space.
  - The scratch root has no grant; the run folder is reachable through the
    bypass-traverse privilege.
  - The runtime copy is granted to ALL APPLICATION PACKAGES. It's public
    Python, nothing private.
- **Output capped.** A run printing more than 8 MB is stopped, and only the
  last 64 KB of each stream is read.
- **Job UI limits.** No clipboard, desktop, global atom or UI-handle access.
- **Failures not cached.** A failed sandbox setup isn't kept, so labs recover
  once Python is fixed, without a restart.
- **Counts from the runner's result line.** Counts come from a
  `FLOW-RESULT {json}` line the runner writes from unittest's result object,
  after which it exits immediately with `os._exit`, so no exit-time hook can
  print a fake one. Grades store only counts and failing test names, never
  printed output.
- **Known limit.** Learner code runs in the same Python process as the tests,
  so a determined learner can still tamper with *their own* score (for
  example by monkeypatching unittest). Nothing outside the run is reachable
  through that, and in a single-user local app it only cheats themselves.
