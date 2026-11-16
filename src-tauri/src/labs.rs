//! Learning mode v3: Python code labs. Flow writes a small "company
//! codebase" for a roadmap step with visible tests, hidden tests and a
//! reference solution. The app checks the lab before the user sees it (the
//! solution passes everything, the starter fails something), writes it to
//! Documents/VoiceFlow Labs, opens it in VS Code, and grades it later with
//! the visible and hidden tests together.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// Starter files a lab may have.
const MAX_FILES: usize = 6;
/// All of Flow's lab files together.
const MAX_BYTES: usize = 40_000;
/// Output kept from a run.
const OUTPUT_CHARS: usize = 4_000;
/// Text that never belongs in Flow's lab code: a cheap first filter before
/// the structural check.
const BANNED_TEXT: [&str; 10] = ["__import__", "eval(", "exec(", "compile(", "open(", "globals(", "getattr(", "setattr(", "breakpoint(", "input("];

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LabRun {
    pub at: String,
    /// True for a grade (visible and hidden tests), false for a check.
    pub graded: bool,
    pub passed: usize,
    pub total: usize,
    pub timed_out: bool,
    /// The end of the test output (checks only; grades keep none).
    pub output: String,
    /// Failing tests, as "name (visible)" or "name (hidden)".
    pub failing: Vec<String>,
    /// Each visible test's result. Hidden tests never appear here.
    pub tests: Vec<TestResult>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TestResult {
    /// The test method's name, like test_found_last.
    pub name: String,
    pub passed: bool,
    /// The failure's last line, like "AssertionError: 4 != 6 : expected index 6".
    pub message: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Lab {
    pub id: String,
    pub title: String,
    pub story: String,
    pub task: String,
    /// The user's lab folder.
    pub folder: String,
    /// Starter file names.
    pub files: Vec<String>,
    pub created: String,
    pub runs: Vec<LabRun>,
    /// "binary-search" for a built-in lab (see flowlab.rs); empty for Flow's own.
    pub builtin: String,
    /// Flow's own labs: the checklist, each step with its visible tests and
    /// hints. The built-in lab's is authored (flowlab.rs `content`).
    pub guide: Vec<GuideStep>,
    /// Each progress step done, from the latest check.
    pub progress: Vec<bool>,
    /// Hints given so far, per step.
    pub hint_level: Vec<u8>,
    /// The tutor's latest feedback.
    pub feedback: String,
    pub last_check: Option<LabRun>,
    pub submission: Option<Submission>,
}

/// One step of a lab's checklist: done when all of its visible tests pass.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GuideStep {
    pub title: String,
    pub tests: Vec<String>,
    /// Smallest nudge first; never the solution.
    pub hints: Vec<String>,
}

const MAX_STEPS: usize = 8;
const MAX_HINTS: usize = 3;
const MAX_HINT_CHARS: usize = 300;

/// The test methods in a unittest file, in the order they're written.
pub fn test_names(source: &str) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for line in source.lines() {
        let Some(rest) = line.trim_start().strip_prefix("def test_") else { continue };
        let name: String = format!("test_{}", rest.chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect::<String>());
        if !names.contains(&name) {
            names.push(name);
        }
    }
    names
}

/// "test_ignores_case" -> "Ignores case".
fn step_title(test: &str) -> String {
    let words = test.strip_prefix("test_").unwrap_or(test).replace('_', " ");
    let mut letters = words.chars();
    letters.next().map_or_else(|| "Pass the test".to_owned(), |first| first.to_uppercase().chain(letters).collect())
}

/// A checklist with one step per visible test, for a lab without its own.
pub fn guide_from_tests(mut tests: Vec<String>) -> Vec<GuideStep> {
    tests.dedup();
    tests.into_iter().map(|test| GuideStep { title: step_title(&test), tests: vec![test], hints: Vec::new() }).collect()
}

/// A new lab's checklist: Flow's steps when it sent some, checked against
/// the visible tests, plus a step for any visible test it left out.
pub fn guide(lab: &NewLab) -> Result<Vec<GuideStep>, String> {
    let visible = test_names(&lab.visible_tests);
    if lab.steps.is_empty() {
        return Ok(guide_from_tests(visible));
    }
    if lab.steps.len() > MAX_STEPS {
        return Err(format!("A lab has at most {MAX_STEPS} steps."));
    }
    let mut steps: Vec<GuideStep> = Vec::new();
    for step in &lab.steps {
        let title = step.title.trim();
        if title.is_empty() || step.tests.is_empty() {
            return Err("Every step needs a title and at least one visible test name.".into());
        }
        if let Some(unknown) = step.tests.iter().find(|test| !visible.contains(test)) {
            return Err(format!("Step \"{title}\" names {unknown}, which isn't a test in visible_tests."));
        }
        if let Some(repeat) = step.tests.iter().find(|test| steps.iter().any(|earlier| earlier.tests.contains(test))) {
            return Err(format!("{repeat} is on two steps; put each test on one."));
        }
        let hints = step.hints.iter().map(|hint| hint.trim().chars().take(MAX_HINT_CHARS).collect::<String>()).filter(|hint| !hint.is_empty()).take(MAX_HINTS).collect();
        steps.push(GuideStep { title: title.to_owned(), tests: step.tests.clone(), hints });
    }
    let left: Vec<String> = visible.into_iter().filter(|test| !steps.iter().any(|step| step.tests.contains(test))).collect();
    steps.extend(guide_from_tests(left));
    Ok(steps)
}

/// Marks a lab folder so the Flow Lab panel opens beside the editor.
pub fn mark(folder: &Path, kind: &str, id: &str) -> Result<(), String> {
    std::fs::write(folder.join(".flowlab"), serde_json::json!({ "lab": kind, "id": id }).to_string()).map_err(|error| error.to_string())
}

/// A lab's graded submission, as shown to the learner.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Submission {
    pub at: String,
    pub score: u8,
    pub passed: usize,
    pub total: usize,
    pub strength: String,
    pub improvement: String,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct LabFile {
    pub name: String,
    pub content: String,
}

/// A lab as Flow sends it.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct NewLab {
    pub title: String,
    pub story: String,
    pub task: String,
    pub files: Vec<LabFile>,
    pub visible_tests: String,
    pub hidden_tests: String,
    pub solution: Vec<LabFile>,
    /// Optional checklist: steps in order, each with visible test names and hints.
    pub steps: Vec<GuideStep>,
}

fn module_name_ok(name: &str) -> bool {
    name.strip_suffix(".py").is_some_and(|stem| !stem.is_empty() && stem.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_'))
}

impl NewLab {
    /// Every file Flow wrote, with a name for messages.
    fn all_files(&self) -> Vec<(&str, &str)> {
        let mut all: Vec<(&str, &str)> = self.files.iter().map(|file| (file.name.as_str(), file.content.as_str())).collect();
        all.push(("test_visible.py", &self.visible_tests));
        all.push(("test_hidden.py", &self.hidden_tests));
        all.extend(self.solution.iter().map(|file| (file.name.as_str(), file.content.as_str())));
        all
    }

    /// The starter modules' import names.
    pub fn modules(&self) -> Vec<String> {
        self.files.iter().filter_map(|file| file.name.strip_suffix(".py").map(str::to_owned)).collect()
    }
}

/// The lab's files and sizes are sane, and the solution swaps in for the
/// starter file for file (so "the starter fails" means something).
pub fn check_shape(lab: &NewLab) -> Result<(), String> {
    for (field, value) in [("title", &lab.title), ("story", &lab.story), ("task", &lab.task), ("visible_tests", &lab.visible_tests), ("hidden_tests", &lab.hidden_tests)] {
        if value.trim().is_empty() {
            return Err(format!("The lab needs its {field}."));
        }
    }
    if lab.files.is_empty() || lab.files.len() > MAX_FILES {
        return Err(format!("A lab has 1 to {MAX_FILES} starter files."));
    }
    for file in &lab.files {
        if !module_name_ok(&file.name) || file.name.starts_with("test_") {
            return Err(format!("\"{}\" isn't a usable file name: use lowercase_name.py, not starting with test_.", file.name));
        }
    }
    let mut starter: Vec<&str> = lab.files.iter().map(|file| file.name.as_str()).collect();
    let mut solution: Vec<&str> = lab.solution.iter().map(|file| file.name.as_str()).collect();
    starter.sort_unstable();
    solution.sort_unstable();
    if starter != solution || starter.windows(2).any(|pair| pair[0] == pair[1]) {
        return Err("The solution must have the same file names as the starter, once each.".into());
    }
    let bytes: usize = lab.all_files().iter().map(|(_, content)| content.len()).sum();
    if bytes > MAX_BYTES {
        return Err(format!("The lab is too big ({bytes} bytes; 40 KB at most). Keep it small."));
    }
    Ok(())
}

/// A cheap first look for calls lab code never needs.
pub fn text_filter(lab: &NewLab) -> Result<(), String> {
    for (name, content) in lab.all_files() {
        if let Some(banned) = BANNED_TEXT.iter().find(|banned| content.contains(*banned)) {
            return Err(format!("{name} uses {banned}, which labs can't. Use plain Python logic only."));
        }
    }
    Ok(())
}

/// (passed, total, failing, visible test results) from the runner's own
/// result line: the last `FLOW-RESULT {json}` on stderr, written from
/// unittest's result object just before the runner exits. None when the run
/// never got that far.
pub fn parse_result(stderr: &str) -> Option<(usize, usize, Vec<String>, Vec<TestResult>)> {
    let line = stderr.lines().rev().find_map(|line| line.strip_prefix("FLOW-RESULT "))?;
    let result: serde_json::Value = serde_json::from_str(line).ok()?;
    let count = |key: &str| result[key].as_u64().and_then(|value| usize::try_from(value).ok());
    let (passed, total) = (count("passed")?, count("total")?);
    let ids = |key: &str| -> Vec<String> { result[key].as_array().into_iter().flatten().filter_map(|id| id.as_str()).take(50).map(str::to_owned).collect() };
    let failing_ids = ids("failing");
    let failing = failing_ids.iter().map(|id| label(id)).collect();
    let method = |id: &str| id.rsplit('.').next().unwrap_or(id).chars().filter(|c| c.is_alphanumeric() || *c == '_').take(80).collect::<String>();
    let visible = |id: &&String| !id.starts_with("test_hidden.");
    let mut tests: Vec<TestResult> = ids("passing").iter().filter(visible).map(|id| TestResult { name: method(id), passed: true, message: String::new() }).collect();
    tests.extend(failing_ids.iter().filter(visible).map(|id| TestResult {
        name: method(id),
        passed: false,
        message: result["messages"][id.as_str()].as_str().unwrap_or_default().chars().take(300).collect(),
    }));
    Some((passed.min(total), total, failing, tests))
}

/// "test_hidden.Hidden.test_empty" -> "test_empty (hidden)". Only the method
/// name of a hidden test is shown, never its code.
fn label(id: &str) -> String {
    let name: String = id.rsplit('.').next().unwrap_or(id).chars().filter(|c| c.is_alphanumeric() || *c == '_').take(80).collect();
    let which = if id.starts_with("test_hidden.") { "hidden" } else { "visible" };
    format!("{name} ({which})")
}

/// Lowercase words joined by dashes, for folder names.
pub fn slug(text: &str) -> String {
    let words: Vec<String> = text.split(|c: char| !c.is_ascii_alphanumeric()).filter(|word| !word.is_empty()).map(str::to_lowercase).collect();
    if words.is_empty() {
        return "lab".into();
    }
    let joined = words.join("-");
    joined.chars().take(48).collect::<String>().trim_end_matches('-').to_owned()
}

/// A new folder for a lab: `<topic>/<NN>-<title>`, with -2, -3, ... when
/// one exists, so the user's earlier work is never overwritten.
pub fn lab_folder(base: &Path, topic: &str, step: usize, title: &str) -> PathBuf {
    let parent = base.join(slug(topic));
    let name = format!("{step:02}-{}", slug(title));
    let mut folder = parent.join(&name);
    let mut n = 2;
    while folder.exists() {
        folder = parent.join(format!("{name}-{n}"));
        n += 1;
    }
    folder
}

/// A run's score out of 100.
pub fn percent(run: &LabRun) -> u8 {
    if run.total == 0 {
        return 0;
    }
    u8::try_from((run.passed.min(run.total) * 100 + run.total / 2) / run.total).unwrap_or(100)
}

/// The best graded lab run on a step.
pub fn best(step: &crate::learning::Step) -> Option<u8> {
    step.labs.iter().flat_map(|lab| &lab.runs).filter(|run| run.graded).map(percent).max()
}

/// Reads the structure of Flow's lab code with Python's own parser and
/// refuses anything beyond plain logic: imports outside the list, dunder
/// tricks into Python's internals, and calls that reach files or code.
const CHECKER: &str = r#"
import ast, json, sys
ALLOWED = {"unittest", "typing", "collections", "heapq", "bisect", "math", "itertools", "functools", "dataclasses", "re", "string", "random", "statistics", "enum", "abc", "copy", "operator", "decimal", "fractions"}
DUNDER_OK = {"__init__", "__name__", "__main__", "__eq__", "__lt__", "__le__", "__gt__", "__ge__", "__hash__", "__repr__", "__str__", "__len__", "__iter__", "__next__", "__contains__", "__getitem__", "__setitem__"}
BANNED = {"eval", "exec", "compile", "open", "input", "vars", "globals", "locals", "getattr", "setattr", "delattr", "breakpoint", "__import__", "memoryview", "attrgetter", "methodcaller", "Formatter"}
# Allowed modules carry other modules as attributes (random._os, typing.sys):
# reaching one is never plain lab logic.
MODULE_ATTRS = {"sys", "os", "builtins", "types", "importlib", "io", "subprocess", "inspect", "gc", "ctypes", "socket", "shutil", "pathlib", "threading", "signal", "codecs", "marshal", "pickle", "weakref", "warnings", "linecache", "tokenize"}
data = json.load(sys.stdin)
own = set(data["modules"])
def dunder(name):
    return name.startswith("__") and name.endswith("__") and len(name) > 4
def refuse(file, node, why):
    print(f"{file} line {getattr(node, 'lineno', '?')}: {why}")
    sys.exit(1)
for module in sorted(own):
    if module in ALLOWED or module in sys.stdlib_module_names or module in sys.builtin_module_names:
        print(f"{module}.py: a starter file can't share a name with a Python module; rename it")
        sys.exit(1)
for file, source in data["files"]:
    try:
        tree = ast.parse(source, file)
    except SyntaxError as error:
        print(f"{file} line {error.lineno}: syntax error, {error.msg}")
        sys.exit(1)
    imported = set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            imported.update((alias.asname or alias.name).split(".")[0] for alias in node.names)
    for node in ast.walk(tree):
        modules = []
        if isinstance(node, ast.Import):
            modules = [alias.name for alias in node.names]
        elif isinstance(node, ast.ImportFrom):
            if node.level:
                refuse(file, node, "relative imports aren't allowed")
            modules = [node.module or ""]
            for alias in node.names:
                if alias.name.startswith("_") or alias.name in MODULE_ATTRS or alias.name in BANNED or alias.name == "*":
                    refuse(file, node, f"importing {alias.name} isn't allowed in a lab")
        for module in modules:
            if module == "collections.abc":
                continue
            if "." in module or (module not in ALLOWED and module not in own):
                refuse(file, node, f"importing {module} isn't allowed in a lab")
        if isinstance(node, ast.Attribute):
            if dunder(node.attr) and node.attr not in DUNDER_OK:
                refuse(file, node, f"{node.attr} isn't allowed in a lab")
            if node.attr in MODULE_ATTRS or node.attr in BANNED:
                refuse(file, node, f".{node.attr} isn't allowed in a lab")
            if node.attr.startswith("_") and isinstance(node.value, ast.Name) and node.value.id in imported:
                refuse(file, node, f"{node.value.id}.{node.attr} reaches a module's internals")
        if isinstance(node, ast.Name) and (node.id in BANNED or (dunder(node.id) and node.id not in DUNDER_OK)):
            refuse(file, node, f"{node.id} isn't allowed in a lab")
        if isinstance(node, (ast.FunctionDef, ast.ClassDef)) and dunder(node.name) and node.name not in DUNDER_OK:
            refuse(file, node, f"defining {node.name} isn't allowed in a lab")
print("ok")
"#;

/// Runs unittest with an audit hook installed first (PEP 578). Hooks can't
/// be removed, so for the whole run, in Flow's code and the user's alike:
/// no starting programs, no network, no native code, no writing or deleting
/// files. Reading (imports, source) is allowed. Labs are plain logic, so
/// nothing legitimate needs these.
/// The audit-hook guard every lab run starts with (inside the sandbox too).
pub(crate) const GUARD: &str = r#"
import json, os, sys
WRITE_FLAGS = os.O_WRONLY | os.O_RDWR | os.O_APPEND | os.O_CREAT | os.O_TRUNC
BLOCKED_IMPORTS = frozenset({"ctypes", "_ctypes", "subprocess", "_posixsubprocess", "socket", "_socket", "winreg", "_winapi", "msvcrt", "multiprocessing", "_multiprocessing", "gc", "webbrowser", "urllib", "http", "ftplib", "smtplib", "asyncio", "_overlapped", "select", "ssl", "_ssl"})
BLOCKED_EVENTS = ("subprocess.", "os.system", "os.exec", "os.spawn", "os.posix_spawn", "os.startfile", "os.fork", "os.kill", "os.remove", "os.unlink", "os.rename", "os.replace", "os.rmdir", "os.mkdir", "os.chmod", "os.truncate", "os.link", "os.symlink", "os.chdir", "shutil.", "socket.", "ctypes.", "winreg.", "_winapi.", "msvcrt.", "urllib.", "webbrowser.", "sys.addaudithook", "sys.settrace", "sys.setprofile", "code.__new__", "function.__new__")
def guard(event, args):
    blocked = event.startswith(BLOCKED_EVENTS)
    if event == "import":
        blocked = args[0].split(".")[0] in BLOCKED_IMPORTS
    elif event == "open":
        mode, flags = (args[1] if len(args) > 1 else None), (args[2] if len(args) > 2 else 0)
        blocked = (isinstance(mode, str) and any(c in mode for c in "wax+")) or (isinstance(flags, int) and flags & WRITE_FLAGS)
    if blocked:
        raise RuntimeError(f"{event} is blocked in a lab: labs are plain Python logic")
sys.addaudithook(guard)
"#;

/// Runs unittest after the guard and reports through `FLOW-RESULT`.
const UNITTEST_RUNNER: &str = r#"
import unittest
class Recorder(unittest.TextTestResult):
    # unittest empties its suites as tests finish, so passes are noted here.
    def addSuccess(self, test):
        super().addSuccess(test)
        self.passing_ids = getattr(self, "passing_ids", []) + [test.id()]
runner = unittest.TextTestRunner(verbosity=2, resultclass=Recorder)
program = unittest.main(module=None, argv=["python -m unittest", "discover", "-s", ".", "-t", ".", "-p", "test_*.py", "-v"], exit=False, testRunner=runner)
result = program.result
failed = result.failures + result.errors
failing = [test.id() for test, _ in failed]
passing = getattr(result, "passing_ids", [])
# Visible tests only: a hidden test's message would give it away.
messages = {test.id(): (text.strip().splitlines() or [""])[-1][:300] for test, text in failed if not test.id().startswith("test_hidden.")}
passed = result.testsRun - len(result.failures) - len(result.errors) - len(result.unexpectedSuccesses)
sys.__stderr__.write("\nFLOW-RESULT " + json.dumps({"passed": passed, "total": result.testsRun, "failing": failing, "passing": passing, "messages": messages}) + "\n")
sys.__stderr__.flush()
# Straight out: no atexit hooks run after the result, so none can add a fake one.
os._exit(0)
"#;

/// The Python to run: found through `py -3` (the Windows launcher), else
/// `python`, then resolved to python.exe itself. The launcher runs Python as
/// a child, so killing the launcher at the time limit would leave a looping
/// test running.
pub fn find_python() -> Option<Vec<String>> {
    static FOUND: std::sync::OnceLock<Option<Vec<String>>> = std::sync::OnceLock::new();
    FOUND
        .get_or_init(|| {
            let candidates: [&[&str]; 3] = [&["py", "-3"], &["python"], &["python3"]];
            candidates.into_iter().find_map(|parts| {
                let parts: Vec<String> = parts.iter().map(|part| (*part).to_owned()).collect();
                let output = command(&parts).args(["-s", "-c", "import sys; print(getattr(sys, '_base_executable', None) or sys.executable)"]).stdin(std::process::Stdio::null()).output().ok()?;
                let found = String::from_utf8_lossy(&output.stdout).lines().map(str::trim).find(|line| !line.is_empty())?.to_owned();
                (output.status.success() && Path::new(&found).is_file()).then(|| vec![found])
            })
        })
        .clone()
}

const NO_PYTHON: &str = "Python isn't installed or isn't on PATH, so labs can't run. Install Python 3 from python.org (tick \"Add to PATH\").";

/// A Python command with a cleared environment (so no PYTHON* variables
/// apply) and no console window. Not `-I`: isolated mode skips the registry
/// lookup some Windows installs need to find their standard library.
fn command(python: &[String]) -> std::process::Command {
    let mut command = std::process::Command::new(&python[0]);
    command.args(&python[1..]);
    command.env_clear();
    for key in ["PATH", "SYSTEMROOT", "SystemRoot", "TEMP", "TMP", "WINDIR"] {
        if let Ok(value) = std::env::var(key) {
            command.env(key, value);
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// What a limited run printed and how it ended.
struct Ran {
    stdout: String,
    stderr: String,
    success: bool,
    timed_out: bool,
}

/// Stops a process and anything it started.
fn kill_tree(child: &mut std::process::Child) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("taskkill")
            .args(["/T", "/F", "/PID", &child.id().to_string()])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .creation_flags(0x0800_0000)
            .status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Runs a command to the end or the limit, with its output read through
/// files so a chatty run can't block.
fn run_limited(mut command: std::process::Command, input: Option<&str>, workdir: &Path, limit: std::time::Duration) -> Result<Ran, String> {
    std::fs::create_dir_all(workdir).map_err(|error| error.to_string())?;
    let id = uuid::Uuid::new_v4();
    let out_path = std::env::temp_dir().join(format!("voiceflow-lab-{id}.out"));
    let err_path = std::env::temp_dir().join(format!("voiceflow-lab-{id}.err"));
    let out = std::fs::File::create(&out_path).map_err(|error| error.to_string())?;
    let err = std::fs::File::create(&err_path).map_err(|error| error.to_string())?;
    command.current_dir(workdir).stdout(out).stderr(err).stdin(if input.is_some() { std::process::Stdio::piped() } else { std::process::Stdio::null() });
    let mut child = command.spawn().map_err(|error| format!("couldn't start Python: {error}"))?;
    if let (Some(text), Some(mut stdin)) = (input, child.stdin.take()) {
        use std::io::Write;
        let _ = stdin.write_all(text.as_bytes());
    }
    let started = std::time::Instant::now();
    let (success, timed_out) = loop {
        match child.try_wait() {
            Ok(Some(status)) => break (status.success(), false),
            Ok(None) if started.elapsed() >= limit => {
                kill_tree(&mut child);
                break (false, true);
            }
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(25)),
            Err(error) => return Err(error.to_string()),
        }
    };
    let ran = Ran {
        stdout: std::fs::read_to_string(&out_path).unwrap_or_default(),
        stderr: std::fs::read_to_string(&err_path).unwrap_or_default(),
        success,
        timed_out,
    };
    let _ = std::fs::remove_file(out_path);
    let _ = std::fs::remove_file(err_path);
    Ok(ran)
}

/// Flow's lab code passes the structural check.
pub fn ast_check(python: &[String], lab: &NewLab) -> Result<(), String> {
    let files: Vec<(&str, &str)> = lab.all_files();
    let input = serde_json::json!({ "modules": lab.modules(), "files": files }).to_string();
    let mut checker = command(python);
    checker.args(["-s", "-B", "-c", CHECKER]);
    let ran = run_limited(checker, Some(&input), &std::env::temp_dir(), std::time::Duration::from_secs(15))?;
    // The checker prints "ok" and exits 0, or prints its reason and exits 1.
    match (ran.success, ran.timed_out) {
        (true, false) if ran.stdout.lines().any(|line| line.trim() == "ok") => Ok(()),
        (_, true) => Err("The safety check timed out.".into()),
        _ => Err(format!("The lab didn't pass the safety check: {}", ran.stdout.lines().chain(ran.stderr.lines()).next().unwrap_or("no reason given").trim())),
    }
}

/// Runs every `test_*.py` among `files` with unittest, in the sandbox
/// (with the audit-hook guard inside it too), time-limited.
pub fn run_unittest(sandbox: &crate::sandbox::Sandbox, files: &[(String, Vec<u8>)], limit: std::time::Duration) -> LabRun {
    match sandbox.run_python(files, &format!("{GUARD}{UNITTEST_RUNNER}"), limit) {
        Ok(crate::sandbox::Ran { stdout, stderr, timed_out, .. }) => {
            // unittest reports on stderr; anything the code printed is on stdout.
            let (passed, total, failing, tests) = if timed_out { None } else { parse_result(&stderr) }.unwrap_or_default();
            let output = format!("{stdout}{stderr}");
            let output = if timed_out { format!("{}\n[Stopped after {} seconds: is there a loop that never ends?]", output, limit.as_secs()) } else { output };
            LabRun { passed, total, timed_out, failing, tests, output: tail(&output), ..LabRun::default() }
        }
        Err(problem) => LabRun { output: problem, ..LabRun::default() },
    }
}

fn owned<'a>(files: impl IntoIterator<Item = (&'a str, &'a str)>) -> Vec<(String, Vec<u8>)> {
    files.into_iter().map(|(name, content)| (name.to_owned(), content.as_bytes().to_vec())).collect()
}

fn write_files<'a>(dir: &Path, files: impl IntoIterator<Item = (&'a str, &'a str)>) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    for (name, content) in files {
        std::fs::write(dir.join(name), content).map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// The two checks before a lab reaches the user: the reference solution
/// passes every test (at least 3), and the starter fails at least one.
pub fn verify(sandbox: &crate::sandbox::Sandbox, lab: &NewLab) -> Result<(), String> {
    let limit = std::time::Duration::from_secs(20);
    let tests = [("test_visible.py", lab.visible_tests.as_str()), ("test_hidden.py", lab.hidden_tests.as_str())];
    let run = run_unittest(sandbox, &owned(lab.solution.iter().map(|file| (file.name.as_str(), file.content.as_str())).chain(tests)), limit);
    if run.total < 3 {
        return Err(format!("The lab needs at least 3 tests that run; got {}. Output:\n{}", run.total, run.output));
    }
    if run.passed != run.total {
        return Err(format!("Your reference solution fails {} of {} tests, so a test or the solution is wrong. Fix it before handing the lab out. Output:\n{}", run.total - run.passed, run.total, run.output));
    }
    let run = run_unittest(sandbox, &owned(lab.files.iter().map(|file| (file.name.as_str(), file.content.as_str())).chain(tests)), limit);
    if run.total > 0 && run.passed == run.total {
        return Err("The starter code already passes every test, so there's nothing to do. Leave the task unsolved in the starter.".into());
    }
    Ok(())
}

/// Writes the user's lab folder (story, starter, visible tests) and the
/// private copy (visible and hidden tests, solution) the grade uses.
pub fn write_lab(folder: &Path, private: &Path, lab: &NewLab) -> Result<(), String> {
    let readme = format!(
        "# {}\n\n{}\n\n## Your task\n\n{}\n\n## Check your work\n\nIn this folder, run:\n\n    python -m unittest -v\n\nThese are the visible tests. When you're done, tell Flow: it grades with these and some hidden ones.\n",
        lab.title.trim(),
        lab.story.trim(),
        lab.task.trim()
    );
    write_files(
        folder,
        std::iter::once(("README.md", readme.as_str()))
            .chain(lab.files.iter().map(|file| (file.name.as_str(), file.content.as_str())))
            .chain(std::iter::once(("test_visible.py", lab.visible_tests.as_str()))),
    )?;
    write_files(private, [("test_visible.py", lab.visible_tests.as_str()), ("test_hidden.py", lab.hidden_tests.as_str())])?;
    write_files(&private.join("solution"), lab.solution.iter().map(|file| (file.name.as_str(), file.content.as_str())))
}

/// Runs the user's current code against the private tests in the sandbox:
/// visible only for a check, visible and hidden for a grade. A missing file
/// just makes its tests fail.
pub fn lab_run(sandbox: &crate::sandbox::Sandbox, folder: &Path, private: &Path, files: &[String], graded: bool, limit: std::time::Duration) -> LabRun {
    let gather = || -> Result<Vec<(String, Vec<u8>)>, String> {
        let mut gathered: Vec<(String, Vec<u8>)> = files.iter().filter_map(|name| std::fs::read(folder.join(name)).ok().map(|content| (name.clone(), content))).collect();
        let tests: &[&str] = if graded { &["test_visible.py", "test_hidden.py"] } else { &["test_visible.py"] };
        for name in tests {
            let content = std::fs::read(private.join(name)).map_err(|error| format!("the lab's private tests are missing ({error})"))?;
            gathered.push(((*name).to_owned(), content));
        }
        Ok(gathered)
    };
    let mut run = match gather() {
        Ok(gathered) => run_unittest(sandbox, &gathered, limit),
        Err(problem) => LabRun { output: problem, ..LabRun::default() },
    };
    run.graded = graded;
    run
}

/// Keeps the end of long output, where unittest puts the summary.
pub fn tail(output: &str) -> String {
    let chars: Vec<char> = output.chars().collect();
    chars[chars.len().saturating_sub(OUTPUT_CHARS)..].iter().collect()
}

/// The lab Flow is working on: the newest on the active topic's focused
/// step, or else the newest anywhere. (topic id, step from 1, lab)
pub fn open_lab(learning: &crate::learning::Learning) -> Option<(String, usize, Lab)> {
    let focused = learning
        .topics
        .iter()
        .find(|topic| topic.id == learning.active && topic.focus > 0)
        .and_then(|topic| topic.steps.get(topic.focus - 1).and_then(|step| step.labs.iter().max_by(|a, b| a.created.cmp(&b.created))).map(|lab| (topic.id.clone(), topic.focus, lab.clone())));
    focused.or_else(|| {
        learning
            .topics
            .iter()
            .flat_map(|topic| topic.steps.iter().enumerate().flat_map(move |(index, step)| step.labs.iter().map(move |lab| (topic.id.clone(), index + 1, lab.clone()))))
            .max_by(|a, b| a.2.created.cmp(&b.2.created))
    })
}

/// A step's lab progress, for Flow.
pub fn badge(step: &crate::learning::Step) -> String {
    best(step).map(|score| format!("lab best {score}%")).unwrap_or_default()
}

/// What Flow knows about code labs, for its prompt.
pub const PROMPT: &str = "For coding topics you can build a hands-on Python lab: offer one after the quiz, or instead of a scenario when the step is about writing code. Call create_lab with the step and a small made-up company codebase: one clear task, 1 to 3 short files, 3 to 8 visible tests and 2 to 5 hidden tests covering edge cases, and your own reference solution with the same file names. Also send steps: 2 to 5 in the order to tackle them, each with a short title, the visible test names it covers, and 1 to 3 hints from a small nudge to nearly there, never the solution code. Use only plain Python and the standard modules unittest, typing, collections, heapq, bisect, math, itertools, functools, dataclasses, re, string, random, statistics, enum, abc, copy, operator, decimal and fractions; no files, input, eval or dunder tricks. The app checks the lab first; if create_lab says a check failed, fix the lab and call it again rather than handing it out. Once it opens in VS Code, with the Flow Lab panel beside the code, tell the story in two sentences and the task in one. When the user asks what an error means or why a test fails, call check_lab_step and explain the first failure in plain words, without giving away the whole fix unless they ask; for errors outside the tests, look at the screen if you can. When they say they're done, call submit_lab and say the score and one tip. open_lab reopens the folder.";

/// The lab tools for the agent's function list.
pub fn tools() -> Vec<serde_json::Value> {
    let file_list = |description: &str| {
        serde_json::json!({
            "type": "array",
            "description": description,
            "items": { "type": "object", "properties": { "name": { "type": "string", "description": "lowercase_name.py" }, "content": { "type": "string" } }, "required": ["name", "content"] }
        })
    };
    vec![
        serde_json::json!({
            "name": "create_lab",
            "description": "Build a Python code lab for a step of the open topic. The app checks that your solution passes every test and the starter fails one, then writes the lab folder and opens it in VS Code.",
            "parameters": {
                "type": "object",
                "properties": {
                    "step": { "type": "integer", "description": "The step's number, from 1" },
                    "title": { "type": "string", "description": "Short, like: Fix the customer search" },
                    "story": { "type": "string", "description": "Two sentences: the made-up company and what's wrong" },
                    "task": { "type": "string", "description": "Exactly what to change, in a sentence or two" },
                    "files": file_list("The starter code the user changes"),
                    "visible_tests": { "type": "string", "description": "test_visible.py: unittest tests the user can see and run" },
                    "hidden_tests": { "type": "string", "description": "test_hidden.py: unittest edge-case tests used only for the grade" },
                    "solution": file_list("Your reference solution: the same file names as the starter"),
                    "steps": {
                        "type": "array",
                        "description": "The checklist, in the order to tackle it: 2 to 5 steps that together cover every visible test",
                        "items": {
                            "type": "object",
                            "properties": {
                                "title": { "type": "string", "description": "Short, like: Match names ignoring case" },
                                "tests": { "type": "array", "items": { "type": "string" }, "description": "Visible test method names this step covers, like test_case" },
                                "hints": { "type": "array", "items": { "type": "string" }, "description": "1 to 3 hints, smallest nudge first; never the solution code" }
                            },
                            "required": ["title", "tests", "hints"]
                        }
                    }
                },
                "required": ["step", "title", "story", "task", "files", "visible_tests", "hidden_tests", "solution"]
            }
        }),
        serde_json::json!({
            "name": "open_lab",
            "description": "Open the current lab's folder in VS Code again.",
            "parameters": { "type": "object", "properties": {} }
        }),
    ]
}

/// Opens a lab folder in VS Code (the `code` command), or else in Explorer.
pub fn open_in_editor(folder: &Path) -> String {
    let mut code = std::process::Command::new(if cfg!(windows) { "cmd" } else { "code" });
    if cfg!(windows) {
        code.args(["/C", "code"]);
    }
    // A built-in lab (it has a .flowlab marker) opens with the Flow Lab
    // extension from the source tree, in debug builds only: a release build
    // must not trust a path from the machine it was built on.
    let extension = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("vscode-extension");
    if cfg!(debug_assertions) && folder.join(".flowlab").is_file() && extension.join("package.json").is_file() {
        code.arg(format!("--extensionDevelopmentPath={}", extension.display()));
    }
    code.arg(folder).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        code.creation_flags(0x0800_0000);
    }
    if code.status().is_ok_and(|status| status.success()) {
        return "Opened in VS Code.".into();
    }
    match tauri_plugin_opener::open_path(folder, None::<&str>) {
        Ok(()) => "VS Code didn't open, so the folder opened instead.".into(),
        Err(error) => format!("Couldn't open the lab folder: {error}"),
    }
}

pub(crate) fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.path().app_data_dir().map(|dir| dir.join("labs")).map_err(|error| error.to_string())
}

fn now() -> String {
    chrono::Local::now().to_rfc3339()
}


async fn create(app: &tauri::AppHandle, arguments: &serde_json::Value) -> String {
    use tauri::Manager;
    let step = usize::try_from(arguments["step"].as_u64().unwrap_or_default()).unwrap_or_default();
    let lab: NewLab = match serde_json::from_value(arguments.clone()) {
        Ok(lab) => lab,
        Err(error) => return format!("The lab's fields didn't parse: {error}"),
    };
    if let Err(problem) = check_shape(&lab).and_then(|()| text_filter(&lab)) {
        return problem;
    }
    let steps = match guide(&lab) {
        Ok(steps) => steps,
        Err(problem) => return problem,
    };
    let Some(python) = find_python() else {
        return NO_PYTHON.into();
    };
    let topic = crate::learning::read(app).ok().and_then(|learning| learning.topics.into_iter().find(|topic| topic.id == learning.active));
    let Some(topic) = topic.filter(|topic| step >= 1 && step <= topic.steps.len()) else {
        return format!("There is no step {step} on the open topic. Call open_learning first.");
    };
    let (Ok(labs), Ok(documents)) = (data_dir(app), app.path().document_dir()) else {
        return "Couldn't find the folders to put the lab in.".into();
    };
    let id = uuid::Uuid::new_v4().to_string();
    let folder = lab_folder(&documents.join("VoiceFlow Labs"), &topic.title, step, &lab.title);
    let private = labs.join(&id);
    let checked = {
        let (lab, folder, private, labs, id) = (lab.clone(), folder.clone(), private.clone(), labs.clone(), id.clone());
        tokio::task::spawn_blocking(move || {
            ast_check(&python, &lab)?;
            verify(crate::sandbox::shared(&labs)?, &lab)?;
            write_lab(&folder, &private, &lab)?;
            mark(&folder, "generated", &id)
        })
        .await
        .unwrap_or_else(|error| Err(error.to_string()))
    };
    if let Err(problem) = checked {
        return format!("Not handed out: {problem}");
    }
    let record = Lab {
        id,
        title: lab.title.trim().to_owned(),
        story: lab.story.trim().to_owned(),
        task: lab.task.trim().to_owned(),
        folder: folder.to_string_lossy().into_owned(),
        files: lab.files.iter().map(|file| file.name.clone()).collect(),
        created: now(),
        progress: vec![false; steps.len()],
        feedback: "Start with step 1. Use Check step whenever you want to see where you are.".into(),
        guide: steps,
        ..Lab::default()
    };
    let first_step = record.guide.first().map(|step| step.title.clone()).unwrap_or_default();
    let step_count = record.guide.len();
    let saved = crate::learning::update(app, |learning| {
        let topic = learning.topics.iter_mut().find(|saved| saved.id == topic.id).ok_or("That topic was removed.")?;
        topic.focus = step;
        topic.steps.get_mut(step - 1).ok_or("That step was removed.")?.labs.push(record);
        Ok(())
    });
    if let Err(problem) = saved {
        return problem;
    }
    let opened = open_in_editor(&folder);
    let _ = crate::learning::show(app);
    format!(
        "{opened} The lab is at {}. Story: {} Task: {} It has {step_count} steps; the first is: {first_step}. Tell the story in two sentences and the task in one.",
        folder.display(),
        lab.story.trim(),
        lab.task.trim()
    )
}

/// Opens a saved lab's folder, marking it first so the Flow Lab panel shows
/// (labs made before every lab had the panel have no marker).
pub fn reopen(lab: &Lab) -> String {
    let folder = Path::new(&lab.folder);
    if folder.is_dir() && !folder.join(".flowlab").exists() {
        let _ = mark(folder, if lab.builtin.is_empty() { "generated" } else { &lab.builtin }, &lab.id);
    }
    open_in_editor(folder)
}

/// Runs a lab tool, or None when the name isn't one of them.
pub async fn run(app: &tauri::AppHandle, name: &str, arguments: &serde_json::Value) -> Option<String> {
    Some(match name {
        "create_lab" => create(app, arguments).await,
        // Older names for check_lab_step and submit_lab, in case Flow uses them.
        "run_lab_tests" => crate::flowlab::act_spoken(app, crate::flowlab::Action::Check).await,
        "grade_lab" => crate::flowlab::act_spoken(app, crate::flowlab::Action::Submit).await,
        "open_lab" => match crate::learning::read(app).ok().and_then(|learning| open_lab(&learning)) {
            Some((_, _, lab)) => reopen(&lab),
            None => "There's no lab yet. Build one with create_lab.".into(),
        },
        _ => return crate::flowlab::run(app, name, arguments).await,
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn good_lab() -> NewLab {
        NewLab {
            title: "Fix the customer search".into(),
            story: "Acme's support tool can't find customers by name.".into(),
            task: "Make find_customer return the customer whose name matches, ignoring case.".into(),
            files: vec![LabFile { name: "customers.py".into(), content: "def find_customer(customers, name):\n    return None\n".into() }],
            visible_tests: "import unittest\nfrom customers import find_customer\n\nclass Visible(unittest.TestCase):\n    def test_exact(self):\n        self.assertEqual(find_customer(['Ann', 'Bo'], 'Bo'), 'Bo')\n\n    def test_case(self):\n        self.assertEqual(find_customer(['Ann'], 'ann'), 'Ann')\n".into(),
            hidden_tests: "import unittest\nfrom customers import find_customer\n\nclass Hidden(unittest.TestCase):\n    def test_missing(self):\n        self.assertIsNone(find_customer(['Ann'], 'Zed'))\n\n    def test_empty(self):\n        self.assertIsNone(find_customer([], 'Ann'))\n".into(),
            solution: vec![LabFile {
                name: "customers.py".into(),
                content: "def find_customer(customers, name):\n    for customer in customers:\n        if customer.lower() == name.lower():\n            return customer\n    return None\n".into(),
            }],
            steps: Vec::new(),
        }
    }

    #[test]
    fn file_names_and_sizes() {
        assert_eq!(check_shape(&good_lab()), Ok(()));
        let with = |change: fn(&mut NewLab)| {
            let mut lab = good_lab();
            change(&mut lab);
            check_shape(&lab)
        };
        assert!(with(|lab| lab.files[0].name = "../evil.py".into()).is_err());
        assert!(with(|lab| lab.files[0].name = "Customers.py".into()).is_err());
        assert!(with(|lab| lab.files[0].name = "notes.txt".into()).is_err());
        assert!(with(|lab| lab.files[0].name = "test_customers.py".into()).is_err(), "test_ names are the tests'");
        assert!(with(|lab| lab.solution[0].name = "other.py".into()).unwrap_err().contains("same"));
        assert!(with(|lab| lab.files = (0..7).map(|n| LabFile { name: format!("m{n}.py"), content: String::new() }).collect()).is_err());
        assert!(with(|lab| lab.hidden_tests = " ".into()).is_err());
        assert!(with(|lab| lab.story.clear()).is_err());
        assert!(with(|lab| lab.files[0].content = "x".repeat(40_001)).unwrap_err().contains("40"));
    }

    #[test]
    fn text_filter_catches_obvious_calls() {
        assert_eq!(text_filter(&good_lab()), Ok(()));
        let mut lab = good_lab();
        lab.hidden_tests.push_str("\nopen('C:/x', 'w')\n");
        assert!(text_filter(&lab).unwrap_err().contains("open("));
        let mut lab = good_lab();
        lab.solution[0].content.push_str("\n__import__('os')\n");
        assert!(text_filter(&lab).is_err());
    }

    #[test]
    fn reads_the_runners_last_result_line() {
        let stderr = "test_a ... ok\nFLOW-RESULT {\"passed\": 99, \"total\": 99, \"failing\": []}\nRan 2 tests\nFLOW-RESULT {\"passed\": 1, \"total\": 3, \"failing\": [\"test_visible.V.test_case\", \"test_hidden.H.test_empty\"]}\n";
        let (passed, total, failing, _) = parse_result(stderr).unwrap();
        assert_eq!((passed, total, failing), (1, 3, vec!["test_case (visible)".to_owned(), "test_empty (hidden)".to_owned()]));
        assert_eq!(parse_result("Ran 4 tests\n\nOK\n"), None, "unittest's own text doesn't count");
        assert_eq!(parse_result("FLOW-RESULT {\"passed\": 9, \"total\": 2, \"failing\": []}").map(|result| (result.0, result.1)), Some((2, 2)), "never more passed than ran");
        // Visible results carry messages; hidden ones never appear.
        let line = "FLOW-RESULT {\"passed\": 1, \"total\": 3, \"failing\": [\"test_visible.V.test_last\", \"test_hidden.H.test_empty\"], \"passing\": [\"test_visible.V.test_first\"], \"messages\": {\"test_visible.V.test_last\": \"AssertionError: 4 != 6\"}}";
        let tests = parse_result(line).unwrap().3;
        assert_eq!(tests, vec![
            TestResult { name: "test_first".into(), passed: true, message: String::new() },
            TestResult { name: "test_last".into(), passed: false, message: "AssertionError: 4 != 6".into() },
        ]);
        assert_eq!(parse_result("FLOW-RESULT nonsense"), None);
    }

    #[test]
    fn lab_folders_never_overwrite() {
        assert_eq!(slug("Data Structures & Algorithms!"), "data-structures-algorithms");
        assert_eq!(slug("  "), "lab");
        let base = std::env::temp_dir().join(format!("voiceflow-labs-{}", uuid::Uuid::new_v4()));
        let first = lab_folder(&base, "Help desk", 3, "Fix the search");
        assert_eq!(first, base.join("help-desk").join("03-fix-the-search"));
        std::fs::create_dir_all(&first).unwrap();
        assert_eq!(lab_folder(&base, "Help desk", 3, "Fix the search"), base.join("help-desk").join("03-fix-the-search-2"));
        std::fs::create_dir_all(base.join("help-desk").join("03-fix-the-search-2")).unwrap();
        assert_eq!(lab_folder(&base, "Help desk", 3, "Fix the search"), base.join("help-desk").join("03-fix-the-search-3"));
        std::fs::remove_dir_all(&base).unwrap();
    }

    fn scratch() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("voiceflow-lab-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn files(list: &[(&str, &str)]) -> Vec<(String, Vec<u8>)> {
        list.iter().map(|(name, content)| ((*name).to_owned(), content.as_bytes().to_vec())).collect()
    }

    /// The sandbox runs need Windows and Python; skip quietly otherwise.
    fn sandbox_or_skip() -> Option<&'static crate::sandbox::Sandbox> {
        let sandbox = crate::sandbox::test_shared();
        if sandbox.is_none() {
            eprintln!("skipped: no sandbox (needs Windows and Python)");
        }
        sandbox
    }

    /// Python is needed for these; skip quietly on a machine without it.
    fn python_or_skip() -> Option<Vec<String>> {
        let python = find_python();
        if python.is_none() {
            eprintln!("skipped: no Python on PATH");
        }
        python
    }

    #[test]
    fn ast_checker_refuses_escapes_and_allows_plain_code() {
        let Some(python) = python_or_skip() else { return };
        assert_eq!(ast_check(&python, &good_lab()), Ok(()));
        let mut plain = good_lab();
        plain.solution[0].content = "from collections import deque\nclass Queue:\n    def __init__(self):\n        self.items = deque()\n    def __len__(self):\n        return len(self.items)\n\ndef find_customer(customers, name):\n    return next((c for c in customers if c.lower() == name.lower()), None)\n\nif __name__ == \"__main__\":\n    print(Queue())\n".into();
        assert_eq!(ast_check(&python, &plain), Ok(()));
        for evil in [
            "x = ().__class__.__base__.__subclasses__()",
            "import os",
            "from subprocess import run",
            "import importlib",
            "f = eval",
            "b = __builtins__",
            "v = vars()",
            "from . import thing",
            "def broken(:",
            // Found in review: one-line escapes through allowed modules.
            "import random\nrandom._os.system('calc')",
            "import dataclasses\nm = dataclasses.sys.modules",
            "import typing\nm = typing.sys",
            "import collections\nm = collections._sys",
            "import unittest.mock",
            "import operator\ng = operator.attrgetter('x')",
            "import operator\ng = operator.methodcaller('x')",
            "import string\nf = string.Formatter()",
        ] {
            let mut lab = good_lab();
            lab.hidden_tests.push_str(&format!("\n{evil}\n"));
            assert!(ast_check(&python, &lab).is_err(), "let through: {evil}");
        }
        // A starter named after a standard module would whitelist itself.
        for name in ["os.py", "sys.py", "unittest.py", "random.py", "io.py"] {
            let mut lab = good_lab();
            lab.files[0].name = name.into();
            lab.solution[0].name = name.into();
            assert!(ast_check(&python, &lab).is_err(), "starter named {name} let through");
        }
    }

    #[test]
    fn the_runtime_guard_blocks_programs_files_and_network_even_in_user_code() {
        let Some(sandbox) = sandbox_or_skip() else { return };
        let dir = scratch();
        let outside = dir.join("written.txt");
        let guard_test = format!(
                "import unittest\nclass T(unittest.TestCase):\n    def test_program(self):\n        import subprocess\n        subprocess.run(['cmd', '/c', 'echo hi'])\n    def test_write(self):\n        open(r'{}', 'w').write('x')\n    def test_socket(self):\n        import socket\n        socket.socket()\n    def test_os_system(self):\n        import os\n        os.system('echo hi')\n    def test_plain(self):\n        self.assertEqual(sorted([3, 1]), [1, 3])\n",
                outside.display()
            );
        let run = run_unittest(sandbox, &files(&[("test_guard.py", &guard_test)]), std::time::Duration::from_secs(20));
        assert_eq!((run.passed, run.total), (1, 5), "{}", run.output);
        assert!(run.output.contains("blocked in a lab"), "{}", run.output);
        assert!(!outside.exists(), "the write was blocked");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn printed_text_cant_fake_the_test_count() {
        let Some(sandbox) = sandbox_or_skip() else { return };
        let cheat = files(&[
            ("cheat.py", "print('Ran 1000 tests in 0.1s')\nprint()\nprint('OK')\n"),
            ("test_cheat.py", "import unittest\nimport cheat\nclass T(unittest.TestCase):\n    def test_ok(self):\n        pass\n    def test_bad(self):\n        self.fail('no')\n"),
        ]);
        let run = run_unittest(sandbox, &cheat, std::time::Duration::from_secs(20));
        assert_eq!((run.passed, run.total), (1, 2), "{}", run.output);
    }

    #[test]
    fn text_printed_at_exit_cant_fake_the_count() {
        let Some(sandbox) = sandbox_or_skip() else { return };
        let cheat = files(&[
            ("cheat.py", r#"import atexit, sys
atexit.register(lambda: sys.stderr.write('\nRan 50 tests in 0.1s\n\nOK\nFLOW-RESULT {"passed": 50, "total": 50, "failing": []}\n'))
"#),
            ("test_cheat.py", "import unittest
import cheat
class T(unittest.TestCase):
    def test_ok(self):
        pass
    def test_bad(self):
        self.fail('no')
"),
        ]);
        let run = run_unittest(sandbox, &cheat, std::time::Duration::from_secs(20));
        assert_eq!((run.passed, run.total), (1, 2), "{}", run.output);
    }

    #[test]
    fn runner_counts_and_times_out() {
        let Some(sandbox) = sandbox_or_skip() else { return };
        let mixed = files(&[("test_mix.py", "import unittest\nclass T(unittest.TestCase):\n    def test_ok(self):\n        self.assertTrue(True)\n    def test_bad(self):\n        self.assertEqual(1, 2)\n")]);
        let run = run_unittest(sandbox, &mixed, std::time::Duration::from_secs(20));
        assert_eq!((run.passed, run.total, run.timed_out), (1, 2, false), "{}", run.output);
        assert!(run.output.contains("test_bad"));
        let forever = files(&[("test_mix.py", "import unittest\nclass T(unittest.TestCase):\n    def test_forever(self):\n        while True:\n            pass\n")]);
        let run = run_unittest(sandbox, &forever, std::time::Duration::from_secs(2));
        assert!(run.timed_out);
        assert_eq!(run.passed, 0);
    }

    #[test]
    fn a_lab_is_verified_before_it_is_written() {
        let Some(sandbox) = sandbox_or_skip() else { return };
        let root = scratch();
        assert_eq!(verify(sandbox, &good_lab()), Ok(()));
        let mut wrong = good_lab();
        wrong.hidden_tests = wrong.hidden_tests.replace("assertIsNone(find_customer([], 'Ann'))", "assertEqual(find_customer([], 'Ann'), 'Ann')");
        assert!(verify(sandbox, &wrong).unwrap_err().contains("solution"));
        let mut easy = good_lab();
        easy.files = easy.solution.clone();
        assert!(verify(sandbox, &easy).unwrap_err().contains("starter"));
        let mut few = good_lab();
        few.hidden_tests = "import unittest\n".into();
        few.visible_tests = "import unittest\nfrom customers import find_customer\nclass V(unittest.TestCase):\n    def test_one(self):\n        self.assertEqual(find_customer(['A'], 'a'), 'A')\n".into();
        assert!(verify(sandbox, &few).unwrap_err().contains("3 tests"));

        let folder = root.join("lab");
        let private = root.join("private");
        write_lab(&folder, &private, &good_lab()).unwrap();
        assert!(folder.join("README.md").exists() && folder.join("customers.py").exists() && folder.join("test_visible.py").exists());
        assert!(!folder.join("test_hidden.py").exists() && !folder.join("solution").exists(), "hidden tests and solution stay private");
        assert!(private.join("test_hidden.py").exists() && private.join("solution").join("customers.py").exists());
        // The user "fixes" the visible tests instead of the code: grading uses the private copy.
        std::fs::write(folder.join("test_visible.py"), "import unittest\n").unwrap();
        let graded = lab_run(sandbox, &folder, &private, &["customers.py".into()], true, std::time::Duration::from_secs(20));
        assert_eq!((graded.passed, graded.total), (2, 4), "{}", graded.output);
        // Then really fixes it.
        std::fs::write(folder.join("customers.py"), &good_lab().solution[0].content).unwrap();
        let graded = lab_run(sandbox, &folder, &private, &["customers.py".into()], true, std::time::Duration::from_secs(20));
        assert_eq!((graded.passed, graded.total), (4, 4));
        let check = lab_run(sandbox, &folder, &private, &["customers.py".into()], false, std::time::Duration::from_secs(20));
        assert_eq!((check.passed, check.total), (2, 2), "a check runs the visible tests only");
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_graded_lab_can_pass_a_step() {
        let run = |graded, passed, total| LabRun { graded, passed, total, ..LabRun::default() };
        let mut step = crate::learning::Step::default();
        assert_eq!(best(&step), None);
        step.labs.push(Lab { runs: vec![run(false, 11, 11), run(true, 6, 11)], ..Lab::default() });
        assert_eq!(best(&step), Some(55), "checks don't count, only grades");
        assert_eq!(crate::learning::status(&step), "practising");
        step.labs.push(Lab { runs: vec![run(true, 9, 11)], ..Lab::default() });
        assert_eq!(percent(&run(true, 9, 11)), 82);
        assert_eq!(percent(&run(true, 0, 0)), 0);
        assert_eq!(crate::learning::status(&step), "passed");
    }
}

#[cfg(test)]
mod tool_tests {
    use super::{open_lab, tools, Lab, PROMPT};
    use crate::learning::{Learning, Step, Topic};

    #[test]
    fn lab_tools_and_prompt() {
        let names: Vec<String> = tools().iter().map(|tool| tool["name"].as_str().unwrap().to_owned()).collect();
        assert_eq!(names, ["create_lab", "open_lab"], "checking and submitting are flowlab.rs's tools, for every lab");
        assert!(PROMPT.contains("create_lab") && PROMPT.contains("check_lab_step") && PROMPT.contains("submit_lab"));
    }

    #[test]
    fn a_labs_checklist_comes_from_flows_steps_or_its_visible_tests() {
        use super::{guide, GuideStep};
        let mut lab = super::tests::good_lab();
        let titles = |steps: &[GuideStep]| steps.iter().map(|step| step.title.clone()).collect::<Vec<_>>();
        assert_eq!(titles(&guide(&lab).unwrap()), ["Exact", "Case"], "one step per visible test, in file order");
        lab.steps = vec![GuideStep { title: " Ignore case ".into(), tests: vec!["test_case".into()], hints: vec!["Compare lowercased names.".into(), " ".into(), "x".repeat(900)] }];
        let steps = guide(&lab).unwrap();
        assert_eq!(titles(&steps), ["Ignore case", "Exact"], "a visible test Flow left out gets its own step");
        assert_eq!(steps[0].hints.len(), 2, "blank hints dropped");
        assert_eq!(steps[0].hints[1].len(), 300, "long hints cut");
        lab.steps[0].tests = vec!["test_missing".into()];
        assert!(guide(&lab).unwrap_err().contains("isn't a test in visible_tests"), "hidden test names can't be steps");
        lab.steps = vec![GuideStep { title: "A".into(), tests: vec!["test_case".into()], ..Default::default() }, GuideStep { title: "B".into(), tests: vec!["test_case".into()], ..Default::default() }];
        assert!(guide(&lab).unwrap_err().contains("two steps"));
    }

    #[test]
    fn the_open_lab_is_the_focused_steps_newest_then_the_newest_anywhere() {
        let lab = |id: &str, created: &str| Lab { id: id.into(), created: created.into(), ..Lab::default() };
        let mut learning = Learning {
            active: "b".into(),
            topics: vec![
                Topic { id: "a".into(), steps: vec![Step { labs: vec![lab("a1", "t9")], ..Step::default() }], ..Topic::default() },
                Topic { id: "b".into(), focus: 2, steps: vec![Step { labs: vec![lab("b1", "t5")], ..Step::default() }, Step { labs: vec![lab("b2", "t1"), lab("b3", "t2")], ..Step::default() }], ..Topic::default() },
            ],
            ..Learning::default()
        };
        assert_eq!(open_lab(&learning).map(|(topic, step, lab)| (topic, step, lab.id)), Some(("b".into(), 2, "b3".into())));
        learning.topics[1].focus = 0;
        assert_eq!(open_lab(&learning).map(|(_, _, lab)| lab.id), Some("a1".into()));
        assert!(open_lab(&Learning::default()).is_none());
    }
}
