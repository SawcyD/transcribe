//! Flow Learn: the built-in binary search lab. Its content is authored
//! (src-tauri/labs/binary-search), so progress steps, feedback and hints
//! match the tests exactly. Check step, Hint and Submit lab are one set of
//! functions shared by the Learning window, the VS Code extension (through
//! bridge.rs) and voice. All learner code runs in the sandbox.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::labs::{Lab, LabFile, LabRun, NewLab, Submission, TestResult};

pub const BUILTIN: &str = "binary-search";

const STARTER: &str = include_str!("../labs/binary-search/search.py");
const VISIBLE: &str = include_str!("../labs/binary-search/test_visible.py");
const HIDDEN: &str = include_str!("../labs/binary-search/test_hidden.py");
const SOLUTION: &str = include_str!("../labs/binary-search/solution/search.py");
pub const README: &str = include_str!("../labs/binary-search/README.md");
const CONTENT: &str = include_str!("../labs/binary-search/lab.json");

#[derive(Debug, Clone, Deserialize)]
pub struct Content {
    pub title: String,
    pub task: String,
    pub story: String,
    pub steps: Vec<StepContent>,
    pub feedback: BTreeMap<String, String>,
    pub hidden_improvement: String,
    /// True for a lab Flow wrote: its wording can't assume binary search.
    #[serde(skip)]
    pub generated: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct StepContent {
    pub title: String,
    pub tests: Vec<String>,
    pub hints: Vec<String>,
    pub strength: String,
    pub improvement: String,
}

/// The lab's authored content (checked by a test, so it always parses).
pub fn content() -> &'static Content {
    static PARSED: std::sync::OnceLock<Content> = std::sync::OnceLock::new();
    PARSED.get_or_init(|| serde_json::from_str(CONTENT).expect("lab.json is checked by tests"))
}

/// What guides any lab: the authored content for the built-in one, or the
/// steps and hints saved with a lab Flow wrote (see labs.rs `guide`), so
/// every lab gets the same checklist, Check step, Hint and Submit lab.
pub fn content_for(lab: &Lab) -> Content {
    if lab.builtin == BUILTIN {
        return content().clone();
    }
    let steps = lab
        .guide
        .iter()
        .map(|step| StepContent {
            title: step.title.clone(),
            tests: step.tests.clone(),
            hints: if step.hints.is_empty() {
                vec![format!("Open test_visible.py and read {}: it shows the exact call and the result it expects.", step.tests.first().map_or("the failing test", String::as_str))]
            } else {
                step.hints.clone()
            },
            strength: format!("\"{}\" works.", step.title),
            improvement: format!("Get \"{}\" passing; Check step shows what it expects.", step.title),
        })
        .collect();
    Content {
        title: lab.title.clone(),
        task: lab.task.clone(),
        story: lab.story.clone(),
        steps,
        feedback: BTreeMap::new(),
        hidden_improvement: "Every visible test passes, but a hidden edge case doesn't. Think about empty input, the first and last items, and values that aren't there.".into(),
        generated: true,
    }
}

/// The lab as files, in the shape v3 labs are written and verified.
pub fn new_lab() -> NewLab {
    let content = content();
    NewLab {
        title: content.title.clone(),
        story: content.story.clone(),
        task: content.task.clone(),
        files: vec![LabFile { name: "search.py".into(), content: STARTER.into() }],
        visible_tests: VISIBLE.into(),
        hidden_tests: HIDDEN.into(),
        solution: vec![LabFile { name: "search.py".into(), content: SOLUTION.into() }],
        steps: Vec::new(),
    }
}

/// Each step is done when every one of its tests passed.
pub fn progress(content: &Content, tests: &[TestResult]) -> Vec<bool> {
    let passed = |name: &String| tests.iter().any(|test| &test.name == name && test.passed);
    content.steps.iter().map(|step| step.tests.iter().all(passed)).collect()
}

/// The first step not done yet (from 0), if any.
fn current(progress: &[bool]) -> Option<usize> {
    progress.iter().position(|done| !done)
}

const LOOP_FEEDBACK: &str = "The tests were stopped: your loop never ended. Make sure low or high moves every time round, so the range keeps shrinking.";
const GENERATED_LOOP_FEEDBACK: &str = "The tests were stopped: a loop never ended. Check that every loop gets closer to finishing each time round.";

fn loop_feedback(content: &Content) -> &'static str {
    if content.generated { GENERATED_LOOP_FEEDBACK } else { LOOP_FEEDBACK }
}

/// What the tutor says after Check step: the authored explanation of the
/// current step's first failing test, plus that test's own message.
pub fn check_feedback(content: &Content, run: &LabRun, progress: &[bool]) -> String {
    if run.timed_out {
        return loop_feedback(content).into();
    }
    if run.total == 0 {
        let why = run.output.lines().rev().map(str::trim).find(|line| !line.is_empty()).unwrap_or("it stopped before any test ran");
        return format!("Your code didn't run: {why}");
    }
    // A failure that isn't one of the lab's tests is unittest saying the
    // test module couldn't load: a syntax or import error in search.py.
    let known = |name: &String| content.steps.iter().any(|step| step.tests.contains(name));
    if let Some(broken) = run.tests.iter().find(|test| !test.passed && !known(&test.name)) {
        let why = if broken.message.is_empty() { "the tests couldn't load your code" } else { broken.message.as_str() };
        return format!("Your code didn't run: {why}");
    }
    let Some(step) = current(progress) else {
        return format!("All {} steps pass. Submit the lab when you're ready.", progress.len());
    };
    let failing = content.steps[step].tests.iter().find_map(|name| run.tests.iter().find(|test| &test.name == name && !test.passed));
    match failing {
        Some(test) => {
            let explained = content.feedback.get(&test.name).cloned().unwrap_or_else(|| format!("{} is failing.", test.name));
            if test.message.is_empty() { explained } else { format!("{explained}\n{}: {}", test.name, test.message) }
        }
        None => format!("Next: {}.", content.steps[step].title),
    }
}

/// The next hint for the current step; never the solution.
pub fn next_hint(content: &Content, lab: &mut Lab) -> String {
    lab.progress.resize(content.steps.len(), false);
    lab.hint_level.resize(content.steps.len(), 0);
    if content.steps.is_empty() {
        return "Use Check step first, so I can see where you are.".into();
    }
    let Some(step) = current(&lab.progress) else {
        return "Every step passes. Submit the lab when you're ready.".into();
    };
    let level = usize::from(lab.hint_level[step]);
    match content.steps[step].hints.get(level) {
        Some(hint) => {
            lab.hint_level[step] = lab.hint_level[step].saturating_add(1);
            hint.clone()
        }
        None => "That's all the hints for this step. Try Check step to see exactly what's failing.".into(),
    }
}

/// A graded run as the learner sees it: score, one strength, one next
/// improvement. Hidden tests show up only as "an edge case", never by name.
pub fn submission(content: &Content, run: &LabRun, at: &str) -> Submission {
    let done = progress(content, &run.tests);
    let strength = done
        .iter()
        .rposition(|step| *step)
        .map_or_else(|| "You've made a start: the function runs and the tests can call it.".to_owned(), |step| content.steps[step].strength.clone());
    let improvement = if run.timed_out {
        loop_feedback(content).to_owned()
    } else if let Some(step) = current(&done) {
        content.steps[step].improvement.clone()
    } else if run.passed < run.total {
        content.hidden_improvement.clone()
    } else {
        if content.generated { "Nothing to fix. Next, try explaining out loud how your solution works." } else { "Nothing to fix. Next, try explaining out loud why your loop always ends." }.to_owned()
    };
    Submission { at: at.to_owned(), score: crate::labs::percent(run), passed: run.passed, total: run.total, strength, improvement }
}

/// One step as the lab view shows it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StepView {
    pub title: String,
    pub done: bool,
}

/// The latest check, as shown in VS Code and the window (visible tests only).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckView {
    pub at: String,
    pub passed: usize,
    pub total: usize,
    pub timed_out: bool,
    pub tests: Vec<TestResult>,
}

/// Everything the extension and the lab view show. Hidden tests, the
/// solution and private paths are never in it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LabView {
    pub id: String,
    pub title: String,
    pub task: String,
    pub folder: String,
    pub files: Vec<String>,
    pub steps: Vec<StepView>,
    /// The current step, from 1; None when every step passes.
    pub current: Option<usize>,
    pub feedback: String,
    pub last_check: Option<CheckView>,
    pub submission: Option<Submission>,
}

pub fn view(lab: &Lab) -> LabView {
    let content = &content_for(lab);
    let mut done = lab.progress.clone();
    done.resize(content.steps.len(), false);
    LabView {
        id: lab.id.clone(),
        title: content.title.clone(),
        task: content.task.clone(),
        folder: lab.folder.clone(),
        files: std::iter::once("README.md".to_owned()).chain(lab.files.iter().cloned()).chain(std::iter::once("test_visible.py".to_owned())).collect(),
        steps: content.steps.iter().zip(&done).map(|(step, done)| StepView { title: step.title.clone(), done: *done }).collect(),
        current: current(&done).map(|step| step + 1),
        feedback: lab.feedback.clone(),
        last_check: lab.last_check.as_ref().map(|run| CheckView { at: run.at.clone(), passed: run.passed, total: run.total, timed_out: run.timed_out, tests: run.tests.clone() }),
        submission: lab.submission.clone(),
    }
}

/// Where a lab sits in the store: (topic, step, lab) indexes.
fn locate(learning: &crate::learning::Learning, id: &str) -> Option<(usize, usize, usize)> {
    learning.topics.iter().enumerate().find_map(|(t, topic)| {
        topic.steps.iter().enumerate().find_map(|(s, step)| step.labs.iter().position(|lab| lab.id == id).map(|l| (t, s, l)))
    })
}

/// The saved lab whose folder is `folder`, if any (paths compared after
/// resolving them, so the extension can't name anything else).
pub fn lab_for_folder(learning: &crate::learning::Learning, folder: &std::path::Path) -> Option<Lab> {
    let wanted = folder.canonicalize().ok()?;
    learning
        .topics
        .iter()
        .flat_map(|topic| &topic.steps)
        .flat_map(|step| &step.labs)
        .find(|lab| std::path::Path::new(&lab.folder).canonicalize().is_ok_and(|path| path == wanted))
        .cloned()
}

pub fn find_lab(learning: &crate::learning::Learning, id: &str) -> Option<Lab> {
    locate(learning, id).map(|(t, s, l)| learning.topics[t].steps[s].labs[l].clone())
}

/// Lab ids that changed, for the extension's live updates.
pub fn changes() -> &'static tokio::sync::broadcast::Sender<String> {
    static CHANNEL: std::sync::OnceLock<tokio::sync::broadcast::Sender<String>> = std::sync::OnceLock::new();
    CHANNEL.get_or_init(|| tokio::sync::broadcast::channel(32).0)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Check,
    Hint,
    Submit,
}

// ponytail: one lock for every lab action; per-lab locks if several labs
// ever run at once.
static ACTIONS: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

const TOPIC: &str = "Data structures and algorithms";
const STEP: &str = "Binary search";

/// Opens the binary search lab: the existing one if its folder is still
/// there, else a fresh copy. Opens VS Code and the learning window.
pub async fn start(app: &tauri::AppHandle) -> Result<LabView, String> {
    use tauri::Manager;
    let _guard = ACTIONS.lock().await;
    let learning = crate::learning::read(app).map_err(|error| error.to_string())?;
    let lab = match open_builtin(&learning) {
        Some(lab) => lab,
        None => {
            let labs = crate::labs::data_dir(app)?;
            let documents = app.path().document_dir().map_err(|error| error.to_string())?;
            let topic_title = learning.topics.iter().find(|topic| topic.title.eq_ignore_ascii_case(TOPIC)).map_or(TOPIC.to_owned(), |topic| topic.title.clone());
            let step_number = learning
                .topics
                .iter()
                .find(|topic| topic.title.eq_ignore_ascii_case(TOPIC))
                .map_or(1, |topic| topic.steps.iter().position(|step| step.title.eq_ignore_ascii_case(STEP)).unwrap_or(topic.steps.len()) + 1);
            let id = uuid::Uuid::new_v4().to_string();
            let folder = crate::labs::lab_folder(&documents.join("VoiceFlow Labs"), &topic_title, step_number, STEP);
            let private = labs.join(&id);
            let written = {
                let (folder, private) = (folder.clone(), private.clone());
                let marker = serde_json::json!({ "lab": BUILTIN, "id": id }).to_string();
                tokio::task::spawn_blocking(move || {
                    crate::labs::write_lab(&folder, &private, &new_lab())?;
                    std::fs::write(folder.join("README.md"), README).map_err(|error| error.to_string())?;
                    std::fs::write(folder.join(".flowlab"), marker).map_err(|error| error.to_string())
                })
                .await
                .map_err(|error| error.to_string())?
            };
            written?;
            Lab {
                id,
                title: content().title.clone(),
                story: content().story.clone(),
                task: content().task.clone(),
                folder: folder.to_string_lossy().into_owned(),
                files: vec!["search.py".into()],
                created: chrono::Local::now().to_rfc3339(),
                builtin: BUILTIN.into(),
                progress: vec![false; content().steps.len()],
                feedback: "Start with step 1. Use Check step whenever you want to see where you are.".into(),
                ..Lab::default()
            }
        }
    };
    let record = lab.clone();
    crate::learning::update(app, |learning| {
        let topic = match learning.topics.iter().position(|topic| topic.title.eq_ignore_ascii_case(TOPIC)) {
            Some(index) => index,
            None => {
                learning.topics.push(crate::learning::Topic { id: uuid::Uuid::new_v4().to_string(), title: TOPIC.into(), updated: chrono::Local::now().to_rfc3339(), ..Default::default() });
                learning.topics.len() - 1
            }
        };
        let topic_ref = &mut learning.topics[topic];
        let step = match topic_ref.steps.iter().position(|step| step.title.eq_ignore_ascii_case(STEP)) {
            Some(index) => index,
            None => {
                topic_ref.steps.push(crate::learning::Step {
                    title: STEP.into(),
                    summary: content().task.clone(),
                    source_title: "roadmap.sh: Data Structures and Algorithms".into(),
                    source_url: "https://roadmap.sh/datastructures-and-algorithms".into(),
                    ..Default::default()
                });
                topic_ref.steps.len() - 1
            }
        };
        if !topic_ref.steps[step].labs.iter().any(|saved| saved.id == record.id) {
            topic_ref.steps[step].labs.push(record);
        }
        topic_ref.focus = step + 1;
        learning.active.clone_from(&topic_ref.id);
        Ok(())
    })?;
    let _ = crate::learning::show(app);
    let folder = std::path::PathBuf::from(&lab.folder);
    let _ = tokio::task::spawn_blocking(move || crate::labs::open_in_editor(&folder)).await;
    let _ = changes().send(lab.id.clone());
    Ok(view(&lab))
}

/// Check step, Hint or Submit lab on any saved lab. One at a time.
pub async fn act(app: &tauri::AppHandle, id: &str, action: Action) -> Result<LabView, String> {
    let _guard = ACTIONS.lock().await;
    let lab = crate::learning::read(app).ok().and_then(|learning| find_lab(&learning, id)).ok_or("That lab isn't open in Flow any more.")?;
    let now = chrono::Local::now().to_rfc3339();
    let run = match action {
        Action::Hint => None,
        Action::Check | Action::Submit => {
            let labs = crate::labs::data_dir(app)?;
            let (folder, private, files, graded) = (std::path::PathBuf::from(&lab.folder), labs.join(&lab.id), lab.files.clone(), action == Action::Submit);
            let ran = tokio::task::spawn_blocking(move || crate::sandbox::shared(&labs).map(|sandbox| crate::labs::lab_run(sandbox, &folder, &private, &files, graded, std::time::Duration::from_secs(20))))
                .await
                .map_err(|error| error.to_string())?;
            let mut run = ran?;
            run.at.clone_from(&now);
            Some(run)
        }
    };
    let updated = crate::learning::update(app, |learning| {
        let (t, s, l) = locate(learning, id).ok_or("That lab isn't open in Flow any more.")?;
        let lab = &mut learning.topics[t].steps[s].labs[l];
        // A lab from before labs had guides: one step per visible test.
        if lab.builtin.is_empty() && lab.guide.is_empty() {
            if let Some(run) = &run {
                lab.guide = crate::labs::guide_from_tests(run.tests.iter().map(|test| test.name.clone()).collect());
            }
        }
        let content = &content_for(lab);
        match (action, run) {
            (Action::Hint, _) => lab.feedback = next_hint(content, lab),
            (Action::Check, Some(run)) => {
                lab.progress = progress(content, &run.tests);
                lab.feedback = check_feedback(content, &run, &lab.progress);
                lab.runs.push(run.clone());
                lab.last_check = Some(run);
            }
            (Action::Submit, Some(mut run)) => {
                let submitted = submission(content, &run, &now);
                lab.progress = progress(content, &run.tests);
                lab.feedback = format!("Score {}% ({}/{} tests). Strength: {} Next: {}", submitted.score, submitted.passed, submitted.total, submitted.strength, submitted.improvement);
                strip_graded(&mut run);
                lab.runs.push(run);
                lab.submission = Some(submitted);
            }
            _ => {}
        }
        Ok(lab.clone())
    })?;
    let _ = changes().send(id.to_owned());
    Ok(view(&updated))
}

/// One pass of the learner's loop, at the moment mid was set.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TraceStep {
    pub low: i64,
    pub high: i64,
    pub mid: i64,
}

/// A replay of the learner's own binary_search, or why there isn't one.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Trace {
    pub states: Vec<TraceStep>,
    pub result: Option<i64>,
    pub error: Option<String>,
}

/// Recorded passes before a replay counts as an endless loop.
const TRACE_LIMIT: usize = 64;

/// Starts tracing (before the guard, which then forbids changing it), runs
/// the learner's binary_search once, and reports `FLOW-TRACE {json}`. A pass
/// is recorded on the line after any assignment to `mid`.
const TRACER: &str = r#"
import ast, json, os, sys, traceback
LIMIT = __LIMIT__
NUMS = __NUMS__
TARGET = __TARGET__
report = {"states": [], "result": None, "error": None}
def done():
    sys.__stderr__.write("\nFLOW-TRACE " + json.dumps(report, default=str) + "\n")
    sys.__stderr__.flush()
    os._exit(0)
mid_lines = set()
try:
    with open("search.py", encoding="utf-8") as handle:
        tree = ast.parse(handle.read(), "search.py")
    for node in ast.walk(tree):
        targets = node.targets if isinstance(node, ast.Assign) else [node.target] if isinstance(node, (ast.AnnAssign, ast.AugAssign)) else []
        if any(isinstance(name, ast.Name) and name.id == "mid" for target in targets for name in ast.walk(target)):
            mid_lines.add(node.lineno)
except SyntaxError as error:
    report["error"] = f"search.py has a SyntaxError on line {error.lineno}: {error.msg}"
    done()
LOOP = "your loop never ended: low and high stopped getting closer"
recording = [True]
previous = {}
def local(frame, event, arg):
    if recording[0] and event in ("line", "return") and previous.get(id(frame)) in mid_lines:
        values = frame.f_locals
        if all(name in values for name in ("low", "high", "mid")):
            report["states"].append({"low": values["low"], "high": values["high"], "mid": values["mid"]})
            if len(report["states"]) >= LIMIT:
                # Report from here: an exception in a tracer would make Python
                # switch tracing off, which the guard forbids.
                report["error"] = LOOP
                done()
    previous[id(frame)] = frame.f_lineno
    return local
def tracer(frame, event, arg):
    if event == "call" and frame.f_code.co_name == "binary_search" and frame.f_code.co_filename.endswith("search.py"):
        return local
    return None
sys.settrace(tracer)
"#;

const TRACE_RUN: &str = r#"
try:
    import search
    function = vars(search).get("binary_search")
    if function is None:
        report["error"] = "search.py has no binary_search function"
    else:
        report["result"] = function(list(NUMS), TARGET)
except Exception as error:
    lines = [frame.lineno for frame in traceback.extract_tb(error.__traceback__) if frame.filename.endswith("search.py")]
    where = f" on line {lines[-1]}" if lines else ""
    report["error"] = f"binary_search raised {type(error).__name__}{where}: {error}"
recording[0] = False
if report["error"] is None and not report["states"]:
    report["error"] = "I couldn't find variables named low, high and mid in binary_search, so there's nothing to replay"
done()
"#;

/// Replays the learner's `search.py` on `nums`/`target` in the sandbox.
pub fn trace(sandbox: &crate::sandbox::Sandbox, search_py: &str, nums: &[i64], target: i64) -> Trace {
    let failed = |error: String| Trace { error: Some(error), ..Trace::default() };
    if nums.is_empty() || nums.len() > 16 {
        return failed("Use 1 to 16 numbers.".into());
    }
    if nums.windows(2).any(|pair| pair[0] > pair[1]) {
        return failed("Binary search needs a sorted list.".into());
    }
    let numbers = serde_json::to_string(nums).unwrap_or_default();
    let tracer = TRACER.replace("__LIMIT__", &TRACE_LIMIT.to_string()).replace("__NUMS__", &numbers).replace("__TARGET__", &target.to_string());
    let entry = format!("{tracer}{}{TRACE_RUN}", crate::labs::GUARD);
    let ran = sandbox.run_python(&[("search.py".to_owned(), search_py.as_bytes().to_vec())], &entry, std::time::Duration::from_secs(10));
    match ran {
        Err(problem) => failed(problem),
        Ok(ran) if ran.timed_out => failed("your loop never ended (the replay was stopped after 10 seconds)".into()),
        Ok(ran) => match ran.stderr.lines().rev().find_map(|line| line.strip_prefix("FLOW-TRACE ")).and_then(|line| serde_json::from_str::<serde_json::Value>(line).ok()) {
            None => failed(format!("your code didn't run: {}", ran.stderr.lines().rev().map(str::trim).find(|line| !line.is_empty()).unwrap_or("no output"))),
            Some(report) => {
                // Only whole-number states replay; anything else counts as no usable trace.
                let states: Option<Vec<TraceStep>> = report["states"].as_array().map(|states| states.iter().filter_map(|state| serde_json::from_value(state.clone()).ok()).collect());
                let states = states.unwrap_or_default();
                let mut error = report["error"].as_str().map(|text| text.chars().take(300).collect::<String>());
                if error.is_none() && states.len() != report["states"].as_array().map_or(0, Vec::len) {
                    error = Some("low, high and mid must be whole numbers to replay".into());
                }
                Trace { states, result: report["result"].as_i64(), error }
            }
        },
    }
}

/// The open built-in lab: the newest one whose folder is still there. Start,
/// voice, the window and replay all use this, so they agree.
pub fn open_builtin(learning: &crate::learning::Learning) -> Option<Lab> {
    learning
        .topics
        .iter()
        .flat_map(|topic| &topic.steps)
        .flat_map(|step| &step.labs)
        .filter(|lab| lab.builtin == BUILTIN && std::path::Path::new(&lab.folder).join("search.py").is_file())
        .max_by(|a, b| a.created.cmp(&b.created))
        .cloned()
}

/// A graded run keeps counts and test names only: during Submit the hidden
/// tests sit beside search.py, so a message could carry their text out.
pub fn strip_graded(run: &mut LabRun) {
    run.output.clear();
    run.failing.retain(|name| !name.ends_with("(hidden)"));
    for test in &mut run.tests {
        test.message.clear();
    }
}

/// What Flow knows about the binary search lab, for its prompt.
pub const PROMPT: &str = "Every lab, yours or the built-in one, has a Flow Lab panel in VS Code with a step checklist, and the same three actions by voice. While the user works: \"give me a hint\" calls lab_hint; \"check this step\", \"check my code\", \"what's wrong\" or a question about a failing test calls check_lab_step; \"I'm done with my lab\" or \"submit\" calls submit_lab. Say the result in a sentence or two, explain a failure in plain words, and never give the solution code unless they ask for the whole fix on a lab you wrote. There's also a built-in binary search lab with a visualizer on the whiteboard: when the user wants to practise binary search or start the binary search lab, call start_binary_search_lab; to show how binary search works, or to replay their own code, call show_binary_search.";

/// The binary search lab's tools for the agent's function list.
pub fn tools() -> Vec<serde_json::Value> {
    let empty = serde_json::json!({ "type": "object", "properties": {} });
    vec![
        serde_json::json!({ "name": "start_binary_search_lab", "description": "Open the built-in binary search lab (resuming it if started) in VS Code and the learning window.", "parameters": empty }),
        serde_json::json!({ "name": "lab_hint", "description": "Get the next hint for the current step of the lab the user is working on.", "parameters": empty }),
        serde_json::json!({ "name": "check_lab_step", "description": "Run the current lab's visible tests on the user's code and get the tutor feedback for the current step, to explain an error or a failing test.", "parameters": empty }),
        serde_json::json!({ "name": "submit_lab", "description": "Submit the current lab: visible and hidden tests, a score saved on the step, one strength and one next improvement.", "parameters": empty }),
        serde_json::json!({
            "name": "show_binary_search",
            "description": "Open the binary search visualizer on the whiteboard, as a worked example or replaying the user's own code.",
            "parameters": {
                "type": "object",
                "properties": {
                    "mode": { "type": "string", "enum": ["worked", "replay"], "description": "worked (default) or replay of the user's code" },
                    "nums": { "type": "array", "items": { "type": "integer" }, "description": "A sorted list, default [2, 5, 8, 12, 16, 23, 38]" },
                    "target": { "type": "integer", "description": "Default 23" }
                }
            }
        }),
    ]
}

/// A lab view as a short spoken summary.
fn spoken(view: &LabView, action: Action) -> String {
    let done = view.steps.iter().filter(|step| step.done).count();
    match action {
        Action::Hint => format!("Hint: {}", view.feedback),
        Action::Check => {
            let counts = view.last_check.as_ref().map(|check| format!("{}/{} visible tests pass, ", check.passed, check.total)).unwrap_or_default();
            format!("{counts}{done} of {} steps done.\n{}", view.steps.len(), crate::resume::as_reference("the lab's check feedback, which quotes the user's test output", &view.feedback))
        }
        Action::Submit => {
            let verdict = match &view.submission {
                Some(submitted) if submitted.score >= crate::learning::PASS_PERCENT => "The step is passed. ",
                Some(_) => "Not passed yet (75% needed). ",
                None => "",
            };
            format!("{verdict}{} Don't reveal the hidden tests.", crate::resume::as_reference("the lab's submission result", &view.feedback))
        }
    }
}

/// Check step, Hint or Submit lab on the lab the user is working on, as
/// words for the call.
pub async fn act_spoken(app: &tauri::AppHandle, action: Action) -> String {
    let lab = crate::learning::read(app).ok().and_then(|learning| crate::labs::open_lab(&learning));
    match lab {
        None => "There's no lab yet. Build one with create_lab, or call start_binary_search_lab.".into(),
        Some((_, _, lab)) => match act(app, &lab.id, action).await {
            Ok(view) => spoken(&view, action),
            Err(problem) => problem,
        },
    }
}

/// Runs a binary search lab tool, or None when the name isn't one of them.
pub async fn run(app: &tauri::AppHandle, name: &str, arguments: &serde_json::Value) -> Option<String> {
    use tauri::{Emitter, Manager};
    let action = match name {
        "start_binary_search_lab" => {
            return Some(match start(app).await {
                Ok(view) => format!("The binary search lab is open in VS Code at {}. Task: {} It has {} steps; start with: {}.", view.folder, view.task, view.steps.len(), view.steps.first().map(|step| step.title.as_str()).unwrap_or_default()),
                Err(problem) => problem,
            })
        }
        "show_binary_search" => {
            let _ = app.emit_to("whiteboard", "binary-search-show", arguments.clone());
            if let Some(window) = app.get_webview_window("whiteboard") {
                let _ = window.show();
                let _ = window.set_focus();
            }
            return Some("The binary search visualizer is open on the whiteboard. Walk through low, mid and high as it steps.".into());
        }
        "lab_hint" => Action::Hint,
        "check_lab_step" => Action::Check,
        "submit_lab" => Action::Submit,
        _ => return None,
    };
    Some(act_spoken(app, action).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn result(name: &str, passed: bool) -> TestResult {
        TestResult { name: name.into(), passed, message: if passed { String::new() } else { format!("AssertionError: {name} failed") } }
    }

    fn run(results: &[(&str, bool)]) -> LabRun {
        let tests: Vec<TestResult> = results.iter().map(|(name, passed)| result(name, *passed)).collect();
        let passed = tests.iter().filter(|test| test.passed).count();
        LabRun { passed, total: tests.len(), tests, ..LabRun::default() }
    }

    const ALL: [&str; 5] = ["test_empty_list", "test_found_middle", "test_found_first", "test_found_last", "test_target_absent"];

    #[test]
    fn content_parses_and_every_step_test_exists() {
        let content = content();
        assert_eq!(content.steps.len(), 4);
        for step in &content.steps {
            assert!(!step.hints.is_empty() && !step.strength.is_empty() && !step.improvement.is_empty());
            for test in &step.tests {
                assert!(VISIBLE.contains(&format!("def {test}(")), "{test} isn't in test_visible.py");
                assert!(content.feedback.contains_key(test), "{test} has no feedback");
            }
        }
    }

    #[test]
    fn no_hint_or_feedback_gives_the_solution_away() {
        let content = content();
        let lines: Vec<String> = SOLUTION.lines().map(|line| line.trim().replace(' ', "")).filter(|line| line.len() > 8 && !line.starts_with("def") && !line.starts_with("\"\"\"")).collect();
        let texts = content.steps.iter().flat_map(|step| step.hints.iter().chain([&step.strength, &step.improvement])).chain(content.feedback.values());
        for text in texts {
            let squashed = text.replace(' ', "");
            for line in &lines {
                assert!(!squashed.contains(line.as_str()), "\"{text}\" contains the solution line {line}");
            }
        }
    }

    #[test]
    fn steps_are_done_when_all_their_tests_pass() {
        let content = content();
        assert_eq!(progress(content, &run(&ALL.map(|name| (name, false))).tests), [false; 4]);
        let partial = run(&[("test_empty_list", true), ("test_found_middle", true), ("test_found_first", true), ("test_found_last", true), ("test_target_absent", false)]);
        assert_eq!(progress(content, &partial.tests), [true, true, true, false], "step 4 needs both of its tests");
        assert_eq!(progress(content, &[]), [false; 4], "no results, nothing done");
    }

    #[test]
    fn check_explains_the_first_failure_of_the_current_step() {
        let content = content();
        let checked = run(&[("test_empty_list", true), ("test_found_middle", true), ("test_found_first", true), ("test_found_last", false), ("test_target_absent", false)]);
        let feedback = check_feedback(content, &checked, &progress(content, &checked.tests));
        assert!(feedback.starts_with("When the middle value is too small, move low past mid."), "{feedback}");
        assert!(feedback.contains("AssertionError: test_found_last failed"), "the test's own message is included: {feedback}");
        let done = run(&ALL.map(|name| (name, true)));
        assert!(check_feedback(content, &done, &progress(content, &done.tests)).contains("Submit"));
        let looping = LabRun { timed_out: true, ..LabRun::default() };
        assert!(check_feedback(content, &looping, &[false; 4]).contains("loop"));
        let broken = LabRun { output: "  File \"search.py\", line 3\nSyntaxError: invalid syntax".into(), ..LabRun::default() };
        assert!(check_feedback(content, &broken, &[false; 4]).contains("SyntaxError: invalid syntax"));
    }

    #[test]
    fn check_says_when_the_code_didnt_even_import() {
        // A syntax error shows up as unittest's _FailedTest named after the test module.
        let content = content();
        let broken = LabRun {
            total: 1,
            tests: vec![TestResult { name: "test_visible".into(), passed: false, message: "SyntaxError: invalid syntax (search.py, line 3)".into() }],
            ..LabRun::default()
        };
        let feedback = check_feedback(content, &broken, &progress(content, &broken.tests));
        assert!(feedback.starts_with("Your code didn't run") && feedback.contains("SyntaxError"), "{feedback}");
    }

    #[test]
    fn one_lab_is_the_open_one_everywhere() {
        let folder = std::env::temp_dir().join(format!("voiceflow-open-lab-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("search.py"), "").unwrap();
        let lab = |id: &str, created: &str, folder: &std::path::Path| Lab { id: id.into(), created: created.into(), builtin: BUILTIN.into(), folder: folder.display().to_string(), ..Lab::default() };
        let learning = crate::learning::Learning {
            topics: vec![crate::learning::Topic {
                steps: vec![crate::learning::Step { labs: vec![lab("kept", "t1", &folder), lab("deleted", "t2", &folder.join("gone"))], ..Default::default() }],
                ..Default::default()
            }],
            ..Default::default()
        };
        assert_eq!(open_builtin(&learning).map(|lab| lab.id), Some("kept".into()), "a lab whose folder is gone isn't the open one");
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn a_lab_flow_wrote_gets_the_same_checklist_hints_and_submission() {
        let step = |title: &str, test: &str, hints: &[&str]| crate::labs::GuideStep { title: title.into(), tests: vec![test.into()], hints: hints.iter().map(|hint| (*hint).to_owned()).collect() };
        let mut lab = Lab { id: "g1".into(), title: "Fix the customer search".into(), task: "Ignore case.".into(), guide: vec![step("Exact match", "test_exact", &[]), step("Ignore case", "test_case", &["Compare lowercased names."])], ..Lab::default() };
        let content = content_for(&lab);
        assert!(content.generated && content.steps.len() == 2);
        let checked = run(&[("test_exact", true), ("test_case", false)]);
        lab.progress = progress(&content, &checked.tests);
        assert_eq!(lab.progress, [true, false]);
        let feedback = check_feedback(&content, &checked, &lab.progress);
        assert!(feedback.contains("test_case is failing.") && feedback.contains("AssertionError: test_case failed"), "{feedback}");
        assert_eq!(next_hint(&content, &mut lab), "Compare lowercased names.");
        assert!(next_hint(&content, &mut lab).contains("That's all the hints"));
        // A step Flow gave no hints still has one, pointing at its test.
        let mut fresh = Lab { guide: lab.guide.clone(), progress: vec![false, false], ..Lab::default() };
        assert!(next_hint(&content, &mut fresh).contains("test_exact"));
        let submitted = submission(&content, &checked, "t");
        assert_eq!(submitted.strength, "\"Exact match\" works.");
        assert!(submitted.improvement.contains("Ignore case") && !submitted.improvement.contains("low or high"));
        let looping = LabRun { timed_out: true, ..LabRun::default() };
        assert!(!check_feedback(&content, &looping, &[false, false]).contains("low or high"), "no binary search wording on other labs");
        let shown = view(&lab);
        assert_eq!((shown.title.as_str(), shown.steps.len(), shown.current), ("Fix the customer search", 2, Some(2)));
        // A lab from before guides: nothing to show until the first check.
        let old = Lab { title: "Old".into(), ..Lab::default() };
        assert!(view(&old).steps.is_empty());
        assert!(next_hint(&content_for(&old), &mut old.clone()).contains("Check step first"));
        assert_eq!(crate::labs::guide_from_tests(vec!["test_exact".into()])[0].title, "Exact");
    }

    #[test]
    fn any_saved_labs_folder_is_a_lab_for_the_panel() {
        let folder = std::env::temp_dir().join(format!("voiceflow-any-lab-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        let learning = crate::learning::Learning {
            topics: vec![crate::learning::Topic { steps: vec![crate::learning::Step { labs: vec![Lab { id: "g1".into(), folder: folder.display().to_string(), ..Lab::default() }], ..Default::default() }], ..Default::default() }],
            ..Default::default()
        };
        assert_eq!(lab_for_folder(&learning, &folder).map(|lab| lab.id), Some("g1".into()));
        assert!(lab_for_folder(&learning, &std::env::temp_dir()).is_none(), "only a saved lab's own folder");
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn graded_runs_keep_no_messages() {
        // During Submit the hidden tests sit beside search.py, so learner code
        // could smuggle their text out through a failure message.
        let mut graded = run(&[("test_found_last", false)]);
        strip_graded(&mut graded);
        assert!(graded.tests.iter().all(|test| test.message.is_empty()) && graded.output.is_empty());
    }

    #[test]
    fn hints_go_one_at_a_time_for_the_current_step_then_stop() {
        let content = content();
        let mut lab = Lab { progress: vec![true, false, false, false], ..Lab::default() };
        let hints: Vec<String> = (0..4).map(|_| next_hint(content, &mut lab)).collect();
        assert_eq!(hints[0], content.steps[1].hints[0], "step 1 is done, so hints are for step 2");
        assert_eq!(hints[2], content.steps[1].hints[2]);
        assert!(hints[3].contains("That's all the hints"), "{}", hints[3]);
        let mut finished = Lab { progress: vec![true; 4], ..Lab::default() };
        assert!(next_hint(content, &mut finished).contains("Submit"));
    }

    #[test]
    fn a_submission_names_a_strength_and_one_improvement_but_no_hidden_test() {
        let content = content();
        let mut graded = run(&[("test_empty_list", true), ("test_found_middle", true), ("test_found_first", true), ("test_found_last", false), ("test_target_absent", false)]);
        graded.total = 12; // 5 visible + 7 hidden
        graded.passed = 7;
        graded.failing = vec!["test_found_last (visible)".into(), "test_single_found (hidden)".into()];
        let submitted = submission(content, &graded, "t");
        assert_eq!((submitted.score, submitted.passed, submitted.total), (58, 7, 12));
        assert_eq!(submitted.strength, content.steps[2].strength, "the furthest finished step");
        assert_eq!(submitted.improvement, content.steps[3].improvement, "the first unfinished step");
        let only_hidden = LabRun { passed: 10, total: 12, tests: run(&ALL.map(|name| (name, true))).tests, failing: vec!["test_single_found (hidden)".into()], ..LabRun::default() };
        let submitted = submission(content, &only_hidden, "t");
        assert_eq!(submitted.improvement, content.hidden_improvement);
        assert!(!format!("{submitted:?}").contains("single_found"), "hidden names never come out");
    }

    const NUMS: [i64; 7] = [2, 5, 8, 12, 16, 23, 38];
    const BUGGY: &str = "def binary_search(nums, target):\n    low, high = 0, len(nums) - 1\n    while low <= high:\n        mid = (low + high) // 2\n        if nums[mid] == target:\n            return mid\n        if nums[mid] < target:\n            low = mid\n        else:\n            high = mid - 1\n    return -1\n";

    fn states(trace: &Trace) -> Vec<(i64, i64, i64)> {
        trace.states.iter().map(|step| (step.low, step.high, step.mid)).collect()
    }

    #[test]
    fn replay_traces_the_learners_own_code() {
        let Some(sandbox) = crate::sandbox::test_shared() else {
            eprintln!("skipped: no sandbox");
            return;
        };
        let found = trace(sandbox, SOLUTION, &NUMS, 23);
        assert_eq!((states(&found), found.result, found.error.clone()), (vec![(0, 6, 3), (4, 6, 5)], Some(5), None), "{found:?}");
        let missing = trace(sandbox, SOLUTION, &NUMS, 40);
        assert_eq!((states(&missing), missing.result), (vec![(0, 6, 3), (4, 6, 5), (6, 6, 6)], Some(-1)), "{missing:?}");
        // low = mid instead of mid + 1: step 2 starts from 3, not 4, then still finds 23.
        let buggy = trace(sandbox, BUGGY, &NUMS, 23);
        assert_eq!(states(&buggy)[1], (3, 6, 4), "{buggy:?}");
        assert_eq!(buggy.result, Some(5));
        // ...and searching for 40, low gets stuck and the loop never ends.
        let stuck = trace(sandbox, BUGGY, &NUMS, 40);
        assert!(stuck.error.as_deref().unwrap_or_default().contains("never ended"), "{stuck:?}");
        assert!(stuck.states.len() > 3 && stuck.states.len() <= 64);
    }

    #[test]
    fn replay_says_clearly_when_there_is_no_usable_trace() {
        let Some(sandbox) = crate::sandbox::test_shared() else {
            eprintln!("skipped: no sandbox");
            return;
        };
        let error = |code: &str| trace(sandbox, code, &NUMS, 23).error.unwrap_or_default();
        assert!(error(STARTER).contains("low, high and mid"), "{}", error(STARTER));
        assert!(error("def search(nums, target):\n    return -1\n").contains("no binary_search function"));
        assert!(error("def binary_search(nums, target):\n    low, high = 0, len(nums)\n    mid = nums[99]\n").contains("IndexError"));
        assert!(error("def binary_search(nums, target)\n    pass\n").contains("SyntaxError"));
        assert!(trace(sandbox, SOLUTION, &[3, 1], 1).error.unwrap_or_default().contains("sorted"));
    }

    #[test]
    fn the_content_is_a_real_lab() {
        let Some(sandbox) = crate::sandbox::test_shared() else {
            eprintln!("skipped: no sandbox");
            return;
        };
        assert_eq!(crate::labs::verify(sandbox, &new_lab()), Ok(()), "the solution passes everything, the starter fails something");
        let starter = vec![("search.py".to_owned(), STARTER.as_bytes().to_vec()), ("test_visible.py".to_owned(), VISIBLE.as_bytes().to_vec())];
        let checked = crate::labs::run_unittest(sandbox, &starter, std::time::Duration::from_secs(20));
        assert_eq!((checked.passed, checked.total), (0, 5), "the starter fails every visible test: {}", checked.output);
        assert!(checked.tests.iter().all(|test| !test.passed && !test.message.is_empty()));
    }
}
