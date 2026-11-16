//! Learning mode v2: a lesson and a quiz for each roadmap step, ahead of its
//! scenario. Both come from the page the step cites: Flow reads it with
//! start_lesson, teaches it, then quizzes. The user answers by clicking in
//! the learning window or by saying the letter; both go through `answer`.

use serde::{Deserialize, Serialize};

use crate::learning::Learning;

/// Page text Flow gets to teach from.
const PAGE_CHARS: usize = 6_000;
/// Pictures on a page Flow may choose from.
const MAX_CANDIDATES: usize = 12;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Lesson {
    /// False when the page couldn't be read and Flow taught from what it knows.
    pub from_source: bool,
    pub based_on: String,
    pub points: Vec<String>,
    pub images: Vec<String>,
    pub candidates: Vec<String>,
    /// The whiteboard board this step was taught on, if any.
    pub board: Option<String>,
}

/// Saves a whiteboard lesson's board on the active topic's focused step, when
/// that step has a lesson. Ok(false) when there is nowhere to put it.
pub fn set_board(learning: &mut Learning, name: &str) -> Result<bool, String> {
    let active = learning.active.clone();
    let lesson = learning
        .topics
        .iter_mut()
        .find(|topic| topic.id == active)
        .and_then(|topic| topic.focus.checked_sub(1).and_then(|step| topic.steps.get_mut(step)))
        .and_then(|step| step.lesson.as_mut());
    Ok(lesson.map(|lesson| lesson.board = Some(name.to_owned())).is_some())
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Question {
    pub prompt: String,
    pub options: Vec<String>,
    /// The key (0 to 3). Hidden from the window until answered.
    pub answer: Option<usize>,
    pub chosen: Option<usize>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Explain {
    pub prompt: String,
    /// The user's own words, exactly as typed or said.
    pub answer: String,
    pub points: Option<u8>,
    pub note: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Quiz {
    pub from_source: bool,
    pub questions: Vec<Question>,
    pub explain: Explain,
    pub created: String,
}

/// A question as Flow sends it.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct NewQuestion {
    pub question: String,
    pub options: Vec<String>,
    /// "A" to "D".
    pub answer: String,
}

/// Which quiz: a topic's id and a step (from 1).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct QuizRef {
    pub topic: String,
    pub step: usize,
}

/// The result of answering one question.
#[derive(Debug, Clone, PartialEq)]
pub struct Answered {
    pub step: usize,
    pub question: usize,
    pub choice: usize,
    pub correct: bool,
    pub right: usize,
    pub right_text: String,
    pub left: usize,
}

const LETTERS: [char; 4] = ['A', 'B', 'C', 'D'];

/// The active topic's step (from 1), which becomes the window's focus.
fn focus_step(learning: &mut Learning, step: usize) -> Result<&mut crate::learning::Step, String> {
    let active = learning.active.clone();
    focus_step_in(learning, &active, step)
}

/// A topic's step (from 1), which becomes that topic's focus.
fn focus_step_in<'a>(learning: &'a mut Learning, topic: &str, step: usize) -> Result<&'a mut crate::learning::Step, String> {
    let topic = learning.topics.iter_mut().find(|saved| saved.id == topic).ok_or("That topic isn't open any more. Call open_learning.")?;
    let count = topic.steps.len();
    if step == 0 || step > count {
        return Err(format!("There is no step {step}; the roadmap has {count}."));
    }
    topic.focus = step;
    Ok(&mut topic.steps[step - 1])
}

/// Starts a step's lesson with what reading its page gave: whether it could
/// be read, and the pictures on it. Replaces any earlier lesson. Names the
/// topic, since the page read is slow and the window may switch meanwhile.
pub fn begin_lesson(learning: &mut Learning, topic: &str, step: usize, from_source: bool, based_on: &str, candidates: Vec<String>) -> Result<(), String> {
    let mut kept: Vec<String> = Vec::new();
    for url in candidates.into_iter().map(|url| url.trim().to_owned()) {
        if url.starts_with("https://") && !kept.contains(&url) && kept.len() < MAX_CANDIDATES {
            kept.push(url);
        }
    }
    focus_step_in(learning, topic, step)?.lesson = Some(Lesson { from_source, based_on: based_on.to_owned(), candidates: kept, ..Lesson::default() });
    Ok(())
}

/// Puts the key points and chosen pictures on a started lesson.
pub fn fill_lesson(learning: &mut Learning, step: usize, points: Vec<String>, images: Vec<String>) -> Result<(), String> {
    let points: Vec<String> = points.iter().map(|point| point.trim().replace('\n', " ")).filter(|point| !point.is_empty()).collect();
    if !(3..=6).contains(&points.len()) {
        return Err(format!("A lesson needs 3 to 6 key points; this has {}.", points.len()));
    }
    if images.len() > 2 {
        return Err("Pick at most 2 pictures.".into());
    }
    let lesson = focus_step(learning, step)?.lesson.as_mut().ok_or("Call start_lesson for this step first.")?;
    if let Some(stray) = images.iter().find(|url| !lesson.candidates.contains(url)) {
        return Err(format!("{stray} isn't one of the pictures on the page. Pick from the list start_lesson gave, or none."));
    }
    lesson.points = points;
    lesson.images = images;
    Ok(())
}

/// Saves a fresh quiz on a step whose lesson was started (so its page was read).
pub fn set_quiz(learning: &mut Learning, step: usize, questions: Vec<NewQuestion>, explain: &str, now: &str) -> Result<(), String> {
    if !(3..=5).contains(&questions.len()) {
        return Err(format!("A quiz needs 3 to 5 questions; this has {}.", questions.len()));
    }
    let explain = explain.trim();
    if explain.is_empty() {
        return Err("Add one explain-in-your-own-words question.".into());
    }
    let mut built = Vec::with_capacity(questions.len());
    for (index, question) in questions.into_iter().enumerate() {
        let options: Vec<String> = question.options.iter().map(|option| option.trim().replace('\n', " ")).collect();
        if question.question.trim().is_empty() || options.len() != 4 || options.iter().any(String::is_empty) {
            return Err(format!("Question {} needs its text and exactly 4 options.", index + 1));
        }
        let key = parse_choice(&question.answer).ok_or_else(|| format!("Question {}'s answer must be A, B, C or D.", index + 1))?;
        built.push(Question { prompt: question.question.trim().to_owned(), options, answer: Some(key), chosen: None });
    }
    let number = step;
    let step = focus_step(learning, step)?;
    let from_source = step.lesson.as_ref().ok_or("Call start_lesson for this step first, so the quiz comes from its page.")?.from_source;
    step.quiz = Some(Quiz { from_source, questions: built, explain: Explain { prompt: explain.to_owned(), ..Explain::default() }, created: now.to_owned() });
    learning.current_quiz = Some(QuizRef { topic: learning.active.clone(), step: number });
    Ok(())
}

/// "B", "b", "2", "option B", "(b)" and "B." all mean the second option.
pub fn parse_choice(text: &str) -> Option<usize> {
    let text = text.trim().to_lowercase();
    let text = text.strip_prefix("option").or_else(|| text.strip_prefix("answer")).unwrap_or(&text);
    let text = text.trim().trim_matches(|c: char| matches!(c, '(' | ')' | '.' | ':')).trim();
    match text {
        "a" | "1" => Some(0),
        "b" | "2" => Some(1),
        "c" | "3" => Some(2),
        "d" | "4" => Some(3),
        _ => None,
    }
}

/// The quiz an answer is for: the one the window names (which becomes the
/// current quiz), or else the current quiz, or else the newest anywhere. So
/// switching topics can't misfile a spoken answer or a grade.
fn quiz_at<'a>(learning: &'a mut Learning, at: Option<(&str, usize)>) -> Result<(usize, &'a mut Quiz), String> {
    let has_quiz = |learning: &Learning, id: &str, step: usize| {
        learning.topics.iter().find(|topic| topic.id == id).and_then(|topic| topic.steps.get(step.wrapping_sub(1))).is_some_and(|step| step.quiz.is_some())
    };
    if let Some((id, step)) = at {
        if has_quiz(learning, id, step) {
            learning.current_quiz = Some(QuizRef { topic: id.to_owned(), step });
        }
    }
    let current = learning.current_quiz.clone().filter(|current| has_quiz(learning, &current.topic, current.step));
    let (topic, step) = match (at, current) {
        (Some((id, step)), _) => (learning.topics.iter().position(|topic| topic.id == id), step),
        (None, Some(current)) => (learning.topics.iter().position(|topic| topic.id == current.topic), current.step),
        (None, None) => learning
            .topics
            .iter()
            .enumerate()
            .flat_map(|(t, topic)| topic.steps.iter().enumerate().filter_map(move |(s, step)| step.quiz.as_ref().map(|quiz| (quiz.created.clone(), t, s + 1))))
            .max()
            .map_or((None, 0), |(_, t, s)| (Some(t), s)),
    };
    let quiz = topic
        .and_then(|t| learning.topics[t].steps.get_mut(step.wrapping_sub(1)))
        .and_then(|step| step.quiz.as_mut())
        .ok_or("There's no quiz to answer. Start one with show_quiz.")?;
    Ok((step, quiz))
}

/// Records and checks one answer (question from 1, choice 0 to 3).
pub fn answer(learning: &mut Learning, at: Option<(&str, usize)>, question: usize, choice: usize) -> Result<Answered, String> {
    let (step, quiz) = quiz_at(learning, at)?;
    let count = quiz.questions.len();
    if choice > 3 {
        return Err("Choose A, B, C or D.".into());
    }
    let asked = question.checked_sub(1).and_then(|index| quiz.questions.get_mut(index)).ok_or_else(|| format!("There is no question {question}; the quiz has {count}."))?;
    if asked.chosen.is_some() {
        return Err(format!("Question {question} is already answered."));
    }
    asked.chosen = Some(choice);
    let right = asked.answer.unwrap_or_default();
    let right_text = asked.options.get(right).cloned().unwrap_or_default();
    let left = quiz.questions.iter().filter(|question| question.chosen.is_none()).count();
    Ok(Answered { step, question, choice, correct: choice == right, right, right_text, left })
}

/// Saves the own-words answer. Without a grade it was typed in the window
/// and waits; with one, Flow grades it. The user's typed words always win.
pub fn explain(learning: &mut Learning, at: Option<(&str, usize)>, text: &str, grade: Option<(u8, &str)>) -> Result<String, String> {
    let (step, quiz) = quiz_at(learning, at)?;
    let text = text.trim();
    match grade {
        None => {
            if text.is_empty() {
                return Err("Write an answer first.".into());
            }
            text.clone_into(&mut quiz.explain.answer);
            quiz.explain.points = None;
        }
        Some((points, note)) => {
            if points > 3 {
                return Err("Points go from 0 to 3.".into());
            }
            if quiz.explain.answer.is_empty() {
                if text.is_empty() {
                    return Err("Give the user's answer to grade.".into());
                }
                text.clone_into(&mut quiz.explain.answer);
            }
            quiz.explain.points = Some(points);
            note.trim().clone_into(&mut quiz.explain.note);
        }
    }
    Ok(format!("Quiz on step {step}: {}.", summary(quiz)))
}

fn summary(quiz: &Quiz) -> String {
    let right = quiz.questions.iter().filter(|question| question.chosen.is_some() && question.chosen == question.answer).count();
    let mut text = format!("{right}/{} right", quiz.questions.len());
    match (quiz.explain.points, quiz.explain.answer.is_empty()) {
        (Some(points), _) => text.push_str(&format!(", explain {points}/3")),
        (None, false) => text.push_str(", own-words answer typed, waiting for a grade"),
        (None, true) => {}
    }
    text
}

/// The store as the window may see it: no key for a question not yet answered.
pub fn for_window(learning: &Learning) -> Learning {
    let mut shown = learning.clone();
    for question in shown.topics.iter_mut().flat_map(|topic| &mut topic.steps).filter_map(|step| step.quiz.as_mut()).flat_map(|quiz| &mut quiz.questions) {
        if question.chosen.is_none() {
            question.answer = None;
        }
    }
    shown
}

/// Only pictures a lesson shows may be fetched for the window.
pub fn lesson_image_allowed(learning: &Learning, url: &str) -> bool {
    learning.topics.iter().flat_map(|topic| &topic.steps).filter_map(|step| step.lesson.as_ref()).any(|lesson| lesson.images.iter().any(|image| image == url))
}

/// What the call hears when the user clicks an answer in the window.
pub fn answered_message(answered: &Answered) -> String {
    let picked = format!("I picked {} for question {} in the window.", LETTERS[answered.choice], answered.question);
    if answered.correct {
        format!("{picked} That's correct.")
    } else {
        format!("{picked} That's not right: the answer was {}, {}.", LETTERS[answered.right], answered.right_text)
    }
}

/// A step's lesson and quiz progress, for Flow.
pub fn badges(step: &crate::learning::Step) -> String {
    let mut parts = Vec::new();
    if step.lesson.as_ref().is_some_and(|lesson| !lesson.points.is_empty()) {
        parts.push("lesson done".to_owned());
    }
    if let Some(quiz) = &step.quiz {
        parts.push(format!("quiz {}", summary(quiz)));
    }
    parts.join(", ")
}

/// What Flow knows about lessons and quizzes, for its prompt.
pub const PROMPT: &str = "Each roadmap step goes lesson, quiz, then scenario, unless the user wants to skip ahead. For the lesson, call start_lesson with the step: it reads the step's source page. Teach from that page in 3 to 6 short spoken points and put them in the window with show_lesson, with up to 2 helpful pictures from the page's list. If the page couldn't be read, say plainly you're teaching from what you know. For the quiz, call show_quiz with 3 to 5 multiple-choice questions drawn from the page (4 options each, answer A to D) and one explain-in-your-own-words question; to skip straight to a quiz, call start_lesson first and skip show_lesson. Read one question at a time with its options, and say they can click or answer out loud. When the user says an answer, call answer_quiz and react briefly; if they got it wrong, explain why in a sentence. A message like \"I picked B for question 2 in the window\" is already recorded: just react, don't call answer_quiz. Ask the explain question last, then call grade_explanation with an honest 0 to 3 and a short note; if they typed it in the window, grade what they typed. When the step's idea has a shape, also teach it on the whiteboard with start_whiteboard_lesson, drawn from the same page. Then offer the scenario.";

/// The lesson and quiz tools for the agent's function list.
pub fn tools() -> Vec<serde_json::Value> {
    vec![
        serde_json::json!({
            "name": "start_lesson",
            "description": "Start the lesson for a step of the open topic: reads the step's source page and returns its text and pictures to teach from.",
            "parameters": { "type": "object", "properties": { "step": { "type": "integer", "description": "The step's number, from 1" } }, "required": ["step"] }
        }),
        serde_json::json!({
            "name": "show_lesson",
            "description": "Show the lesson's key points, and up to 2 pictures from the page, in the learning window.",
            "parameters": {
                "type": "object",
                "properties": {
                    "step": { "type": "integer" },
                    "points": { "type": "array", "items": { "type": "string" }, "description": "3 to 6 short key points" },
                    "images": { "type": "array", "items": { "type": "string" }, "description": "Up to 2 picture addresses from start_lesson's list" }
                },
                "required": ["step", "points"]
            }
        }),
        serde_json::json!({
            "name": "show_quiz",
            "description": "Show a quiz for a step in the learning window. Replaces any earlier quiz on that step.",
            "parameters": {
                "type": "object",
                "properties": {
                    "step": { "type": "integer" },
                    "questions": {
                        "type": "array",
                        "description": "3 to 5 multiple-choice questions from the page",
                        "items": {
                            "type": "object",
                            "properties": {
                                "question": { "type": "string" },
                                "options": { "type": "array", "items": { "type": "string" }, "description": "Exactly 4 options, in A to D order" },
                                "answer": { "type": "string", "enum": ["A", "B", "C", "D"] }
                            },
                            "required": ["question", "options", "answer"]
                        }
                    },
                    "explain": { "type": "string", "description": "One explain-in-your-own-words question" }
                },
                "required": ["step", "questions", "explain"]
            }
        }),
        serde_json::json!({
            "name": "answer_quiz",
            "description": "Record the answer the user said to a quiz question and check it.",
            "parameters": {
                "type": "object",
                "properties": {
                    "question": { "type": "integer", "description": "The question's number, from 1" },
                    "choice": { "type": "string", "description": "A, B, C or D" }
                },
                "required": ["question", "choice"]
            }
        }),
        serde_json::json!({
            "name": "grade_explanation",
            "description": "Grade the user's explain-in-your-own-words answer, 0 to 3. If they typed it in the window, that text is kept.",
            "parameters": {
                "type": "object",
                "properties": {
                    "answer": { "type": "string", "description": "What the user said, if they said it" },
                    "points": { "type": "integer", "description": "0 missing, 1 weak, 2 solid, 3 strong" },
                    "note": { "type": "string", "description": "What was good or missing, in a few words" }
                },
                "required": ["points", "note"]
            }
        }),
    ]
}

/// Reads a page's text and pictures through Tavily extract.
async fn read_page(url: &str) -> Result<(String, Vec<String>), String> {
    let found = crate::launcher::tavily_post("extract", serde_json::json!({ "urls": [url], "include_images": true })).await?;
    let page = &found["results"][0];
    let text: String = page["raw_content"].as_str().unwrap_or_default().split_whitespace().collect::<Vec<_>>().join(" ");
    if text.is_empty() {
        return Err("the page had no readable text".into());
    }
    let images = page["images"].as_array().into_iter().flatten().filter_map(|image| image.as_str().map(str::to_owned)).collect();
    Ok((text.chars().take(PAGE_CHARS).collect(), images))
}

fn step_number(arguments: &serde_json::Value) -> usize {
    usize::try_from(arguments["step"].as_u64().unwrap_or_default()).unwrap_or_default()
}

fn strings(value: &serde_json::Value) -> Vec<String> {
    value.as_array().into_iter().flatten().filter_map(|item| item.as_str().map(str::to_owned)).collect()
}

async fn start_lesson(app: &tauri::AppHandle, step: usize) -> String {
    let source = crate::learning::read(app).ok().and_then(|learning| {
        let topic = learning.topics.into_iter().find(|topic| topic.id == learning.active)?;
        let step = topic.steps.get(step.checked_sub(1)?)?.clone();
        Some((topic.id, step.source_url, step.source_title))
    });
    let Some((topic, url, title)) = source else {
        return format!("There is no step {step} on the open topic. Call open_learning first.");
    };
    let read = read_page(&url).await;
    let (from_source, candidates) = match &read {
        Ok((_, images)) => (true, images.clone()),
        Err(_) => (false, Vec::new()),
    };
    if let Err(problem) = crate::learning::update(app, |learning| begin_lesson(learning, &topic, step, from_source, &url, candidates)) {
        return problem;
    }
    let _ = crate::learning::show(app);
    let saved = crate::learning::read(app).ok();
    let kept = saved
        .as_ref()
        .and_then(|learning| learning.topics.iter().find(|saved| saved.id == topic))
        .and_then(|topic| topic.steps.get(step - 1))
        .and_then(|step| step.lesson.as_ref())
        .map(|lesson| lesson.candidates.clone())
        .unwrap_or_default();
    match read {
        Ok((text, _)) => {
            let pictures = if kept.is_empty() { "none".to_owned() } else { kept.iter().map(|url| format!("- {url}")).collect::<Vec<_>>().join("\n") };
            format!(
                "{}\nPictures on the page:\n{pictures}\nNow teach it in 3 to 6 short points and call show_lesson.",
                crate::resume::as_reference(&format!("the step's source page, {title}"), &text)
            )
        }
        Err(problem) => format!("Couldn't read the source page ({problem}). Teach from what you know, say so, and call show_lesson with no pictures."),
    }
}

/// Runs a lesson or quiz tool, or None when the name isn't one of them.
pub async fn run(app: &tauri::AppHandle, name: &str, arguments: &serde_json::Value) -> Option<String> {
    let step = step_number(arguments);
    let reply = match name {
        "start_lesson" => start_lesson(app, step).await,
        "show_lesson" => match crate::learning::update(app, |learning| fill_lesson(learning, step, strings(&arguments["points"]), strings(&arguments["images"]))) {
            Ok(()) => {
                let _ = crate::learning::show(app);
                "The lesson is in the window. Talk through it, then offer the quiz.".into()
            }
            Err(problem) => problem,
        },
        "show_quiz" => {
            let questions: Vec<NewQuestion> = serde_json::from_value(arguments["questions"].clone()).unwrap_or_default();
            let explain = arguments["explain"].as_str().unwrap_or_default().to_owned();
            let now = chrono::Local::now().to_rfc3339();
            match crate::learning::update(app, |learning| set_quiz(learning, step, questions, &explain, &now)) {
                Ok(()) => {
                    let _ = crate::learning::show(app);
                    "The quiz is in the window. Read question 1 with its options, and say they can click or answer out loud.".into()
                }
                Err(problem) => problem,
            }
        }
        "answer_quiz" => {
            let question = usize::try_from(arguments["question"].as_u64().unwrap_or_default()).unwrap_or_default();
            let choice = arguments["choice"].as_str().map(str::to_owned).unwrap_or_else(|| arguments["choice"].to_string());
            match parse_choice(&choice) {
                None => "Ask them to answer A, B, C or D.".into(),
                Some(choice) => match crate::learning::update(app, |learning| answer(learning, None, question, choice)) {
                    Ok(answered) => {
                        let verdict = if answered.correct { "Correct".to_owned() } else { format!("Not right: it's {}, {}", LETTERS[answered.right], answered.right_text) };
                        format!("{verdict}. {} question{} left.", answered.left, if answered.left == 1 { "" } else { "s" })
                    }
                    Err(problem) => problem,
                },
            }
        }
        "grade_explanation" => {
            let points = u8::try_from(arguments["points"].as_u64().unwrap_or(u64::MAX)).unwrap_or(u8::MAX);
            let said = arguments["answer"].as_str().unwrap_or_default().to_owned();
            let note = arguments["note"].as_str().unwrap_or_default().to_owned();
            match crate::learning::update(app, |learning| explain(learning, None, &said, Some((points, &note)))) {
                Ok(summary) => format!("{summary} Say the result briefly, then offer the scenario."),
                Err(problem) => problem,
            }
        }
        _ => return crate::labs::run(app, name, arguments).await,
    };
    Some(reply)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::learning::{add_sources, save_roadmap, NewStep, Source};

    fn help_desk() -> Learning {
        let mut learning = Learning::default();
        let urls = ["https://roadmap.sh/a", "https://learn.microsoft.com/b", "https://www.comptia.org/c"];
        add_sources(&mut learning, urls.iter().map(|url| Source { title: format!("Page {url}"), url: (*url).into() }).collect());
        let steps = ["Method", "DHCP", "A+"]
            .iter()
            .zip(urls)
            .map(|(title, url)| NewStep { title: (*title).into(), summary: "s".into(), source_url: url.into() })
            .collect();
        save_roadmap(&mut learning, "Help desk", "", steps, "t0").unwrap();
        learning
    }

    fn question(n: usize, key: &str) -> NewQuestion {
        NewQuestion { question: format!("Q{n}?"), options: vec!["w".into(), "x".into(), "y".into(), "z".into()], answer: key.into() }
    }

    /// Help desk with a lesson started and a three-question quiz on step 2.
    fn quizzed() -> Learning {
        let mut learning = help_desk();
        let active = learning.active.clone();
        begin_lesson(&mut learning, &active, 2, true, "https://learn.microsoft.com/b", vec!["https://learn.microsoft.com/b.png".into()]).unwrap();
        set_quiz(&mut learning, 2, vec![question(1, "B"), question(2, "d"), question(3, "A")], "Why can a PC show Wi-Fi but no internet?", "t1").unwrap();
        learning
    }

    #[test]
    fn a_whiteboard_lesson_is_saved_on_the_focused_steps_lesson() {
        let mut learning = quizzed();
        assert_eq!(set_board(&mut learning, "Lesson - DHCP"), Ok(true));
        assert_eq!(learning.topics[0].steps[1].lesson.as_ref().unwrap().board.as_deref(), Some("Lesson - DHCP"));
        learning.topics[0].focus = 1;
        assert_eq!(set_board(&mut learning, "Lesson - Other"), Ok(false), "step 1 has no lesson");
        assert_eq!(set_board(&mut Learning::default(), "x"), Ok(false));
    }

    #[test]
    fn choices_parse_by_letter_or_number() {
        for (text, choice) in [("b", Some(1)), ("B", Some(1)), (" 2 ", Some(1)), ("option B", Some(1)), ("(c)", Some(2)), ("D.", Some(3)), ("E", None), ("5", None), ("", None)] {
            assert_eq!(parse_choice(text), choice, "{text}");
        }
    }

    /// Help desk (quiz on step 2, made at t1) plus a newer DSA topic with
    /// its own quiz (made at t5), which is now the active one.
    fn two_quizzes() -> (Learning, String, String) {
        let mut learning = quizzed();
        let help = learning.topics[0].id.clone();
        add_sources(&mut learning, vec![Source { title: "DSA".into(), url: "https://roadmap.sh/dsa".into() }]);
        let steps = ["Arrays", "Trees", "Graphs"].iter().map(|title| NewStep { title: (*title).into(), summary: "s".into(), source_url: "https://roadmap.sh/dsa".into() }).collect();
        save_roadmap(&mut learning, "DSA", "", steps, "t4").unwrap();
        let dsa = learning.topics[1].id.clone();
        begin_lesson(&mut learning, &dsa, 1, true, "https://roadmap.sh/dsa", vec![]).unwrap();
        set_quiz(&mut learning, 1, vec![question(1, "A"), question(2, "A"), question(3, "A")], "Explain arrays", "t5").unwrap();
        (learning, help, dsa)
    }

    #[test]
    fn flow_grades_the_quiz_the_user_last_worked_on() {
        let (mut learning, help, _) = two_quizzes();
        explain(&mut learning, Some((&help, 2)), "No DHCP lease", None).unwrap();
        let summary = explain(&mut learning, None, "", Some((3, "Spot on"))).unwrap();
        assert!(summary.contains("step 2"), "{summary}");
        assert_eq!(learning.topics[0].steps[1].quiz.as_ref().unwrap().explain.points, Some(3));
        assert_eq!(learning.topics[1].steps[0].quiz.as_ref().unwrap().explain.points, None);
        // A spoken answer follows the same quiz until another one is touched.
        assert_eq!(answer(&mut learning, None, 1, 1).unwrap().step, 2);
    }

    #[test]
    fn a_slow_page_read_saves_the_lesson_on_the_topic_it_started_on() {
        let (mut learning, help, dsa) = two_quizzes();
        assert_eq!(learning.active, dsa);
        begin_lesson(&mut learning, &help, 3, true, "https://www.comptia.org/c", vec![]).unwrap();
        assert!(learning.topics[0].steps[2].lesson.is_some());
        assert_eq!(learning.topics[0].focus, 3);
        assert!(learning.topics[1].steps[2].lesson.is_none());
        assert!(begin_lesson(&mut learning, "gone", 1, true, "", vec![]).is_err());
    }

    #[test]
    fn a_lesson_needs_3_to_6_points_and_pictures_from_its_page() {
        let mut learning = help_desk();
        let points = |n: usize| (0..n).map(|i| format!("Point {i}")).collect::<Vec<_>>();
        assert!(fill_lesson(&mut learning, 2, points(3), vec![]).unwrap_err().contains("start_lesson"));
        let candidates = vec!["https://x.org/1.png".into(), "http://x.org/2.png".into(), "https://x.org/1.png".into()];
        let active = learning.active.clone();
        begin_lesson(&mut learning, &active, 2, true, "https://learn.microsoft.com/b", candidates).unwrap();
        let topic = &learning.topics[0];
        assert_eq!(topic.focus, 2);
        assert_eq!(topic.steps[1].lesson.as_ref().unwrap().candidates, ["https://x.org/1.png"], "https only, no repeats");
        assert!(fill_lesson(&mut learning, 2, points(2), vec![]).is_err());
        assert!(fill_lesson(&mut learning, 2, points(7), vec![]).is_err());
        assert!(fill_lesson(&mut learning, 2, points(3), vec!["https://evil.com/a.png".into()]).is_err());
        assert!(fill_lesson(&mut learning, 4, points(3), vec![]).is_err());
        fill_lesson(&mut learning, 2, points(3), vec!["https://x.org/1.png".into()]).unwrap();
        assert!(lesson_image_allowed(&learning, "https://x.org/1.png"));
        assert!(!lesson_image_allowed(&learning, "https://evil.com/a.png"));
    }

    #[test]
    fn a_quiz_needs_a_started_lesson_and_well_formed_questions() {
        let mut learning = help_desk();
        let three = || vec![question(1, "A"), question(2, "B"), question(3, "C")];
        assert!(set_quiz(&mut learning, 1, three(), "Explain", "t").unwrap_err().contains("start_lesson"));
        let active = learning.active.clone();
        begin_lesson(&mut learning, &active, 1, false, "", vec![]).unwrap();
        assert!(set_quiz(&mut learning, 1, vec![question(1, "A"), question(2, "B")], "Explain", "t").is_err(), "too few");
        assert!(set_quiz(&mut learning, 1, (0..6).map(|n| question(n, "A")).collect(), "Explain", "t").is_err(), "too many");
        assert!(set_quiz(&mut learning, 1, vec![question(1, "E"), question(2, "B"), question(3, "C")], "Explain", "t").is_err(), "bad key");
        let mut short = three();
        short[0].options.pop();
        assert!(set_quiz(&mut learning, 1, short, "Explain", "t").is_err(), "three options");
        assert!(set_quiz(&mut learning, 1, three(), " ", "t").is_err(), "no explain question");
        set_quiz(&mut learning, 1, three(), "Explain", "t").unwrap();
        let quiz = learning.topics[0].steps[0].quiz.as_ref().unwrap();
        assert!(!quiz.from_source, "copied from the lesson");
        assert_eq!(quiz.questions[2].answer, Some(2));
    }

    #[test]
    fn answers_are_checked_once_and_land_on_the_newest_quiz() {
        let mut learning = quizzed();
        assert!(answer(&mut Learning::default(), None, 1, 0).unwrap_err().contains("quiz"));
        let wrong = answer(&mut learning, None, 1, 0).unwrap();
        assert_eq!((wrong.step, wrong.correct, wrong.right, wrong.left), (2, false, 1, 2));
        assert_eq!(wrong.right_text, "x");
        assert!(answer(&mut learning, None, 1, 1).unwrap_err().contains("already"));
        assert!(answer(&mut learning, None, 4, 1).is_err());
        assert!(answer(&mut learning, None, 2, 4).is_err());
        // Switching topics in the window doesn't move a spoken answer.
        learning.active.clear();
        let id = learning.topics[0].id.clone();
        assert!(answer(&mut learning, None, 2, 3).unwrap().correct);
        // The window names its quiz.
        assert!(answer(&mut learning, Some((&id, 1)), 3, 0).unwrap_err().contains("quiz"));
        assert!(answer(&mut learning, Some((&id, 2)), 3, 0).unwrap().correct);
        assert_eq!(answered_message(&wrong), "I picked A for question 1 in the window. That's not right: the answer was B, x.");
        let right = Answered { correct: true, choice: 3, question: 2, ..wrong };
        assert_eq!(answered_message(&right), "I picked D for question 2 in the window. That's correct.");
    }

    #[test]
    fn typed_explanations_are_kept_and_graded_later() {
        let mut learning = quizzed();
        let id = learning.topics[0].id.clone();
        assert!(explain(&mut learning, Some((&id, 2)), "  ", None).is_err());
        explain(&mut learning, Some((&id, 2)), "The DHCP lease failed, so no gateway", None).unwrap();
        assert!(badges(&learning.topics[0].steps[1]).contains("waiting for a grade"));
        assert!(explain(&mut learning, None, "", Some((4, "x"))).is_err(), "0 to 3");
        let summary = explain(&mut learning, None, "Flow's paraphrase", Some((2, "Good, but mention APIPA"))).unwrap();
        let explained = &learning.topics[0].steps[1].quiz.as_ref().unwrap().explain;
        assert_eq!(explained.answer, "The DHCP lease failed, so no gateway", "the user's words win");
        assert_eq!(explained.points, Some(2));
        assert!(summary.contains("0/3 right") && summary.contains("explain 2/3"));
        // A spoken answer with nothing typed is stored as said.
        let mut spoken = quizzed();
        explain(&mut spoken, None, "Because DNS is down", Some((1, "Partly"))).unwrap();
        assert_eq!(spoken.topics[0].steps[1].quiz.as_ref().unwrap().explain.answer, "Because DNS is down");
    }

    #[test]
    fn the_window_never_sees_an_unanswered_key() {
        let mut learning = quizzed();
        answer(&mut learning, None, 1, 1).unwrap();
        let shown = for_window(&learning);
        let questions = &shown.topics[0].steps[1].quiz.as_ref().unwrap().questions;
        assert_eq!(questions[0].answer, Some(1));
        assert_eq!(questions[1].answer, None);
        assert_eq!(questions[2].answer, None);
        assert_eq!(learning.topics[0].steps[1].quiz.as_ref().unwrap().questions[1].answer, Some(3), "kept on disk");
    }

    #[test]
    fn v1_files_load_and_resaves_keep_lessons() {
        let v1 = r#"{"active":"t","topics":[{"id":"t","title":"Help desk","steps":[{"title":"Method","sourceUrl":"https://roadmap.sh/a","attempts":[]}]}],"sources":[]}"#;
        let learning: Learning = serde_json::from_str(v1).unwrap();
        assert!(learning.topics[0].steps[0].lesson.is_none());
        assert_eq!(learning.topics[0].focus, 0);
        let mut learning = quizzed();
        let steps = [("Method", "https://roadmap.sh/a"), ("DHCP", "https://learn.microsoft.com/b"), ("New", "https://www.comptia.org/c")]
            .iter()
            .map(|(title, url)| NewStep { title: (*title).into(), summary: "s".into(), source_url: (*url).into() })
            .collect();
        save_roadmap(&mut learning, "Help desk", "", steps, "t2").unwrap();
        assert!(learning.topics[0].steps[1].quiz.is_some());
        assert!(learning.topics[0].steps[2].lesson.is_none());
        assert!(badges(&learning.topics[0].steps[1]).contains("quiz 0/3"));
    }
}

#[cfg(test)]
mod tool_tests {
    use super::{tools, PROMPT};

    #[test]
    fn lesson_tools_and_prompt() {
        let names: Vec<String> = tools().iter().map(|tool| tool["name"].as_str().unwrap().to_owned()).collect();
        assert_eq!(names, ["start_lesson", "show_lesson", "show_quiz", "answer_quiz", "grade_explanation"]);
        assert!(PROMPT.contains("start_lesson") && PROMPT.contains("already recorded"));
    }
}
