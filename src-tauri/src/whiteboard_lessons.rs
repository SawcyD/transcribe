//! Flow teaching on the whiteboard: lessons it sends once and the whiteboard
//! runs (see src/whiteboard/lesson.ts), plus the board abilities a teacher
//! needs: list and open boards, highlight, change and focus. Every tool is
//! forwarded through `commands::ask_whiteboard`; the window does the work.

pub const PROMPT: &str = "You can teach on the whiteboard. When the user asks to be taught or shown a concept that has a shape (arrays, pointers, windows, trees, graphs, lists, stacks, tables, a process), call start_whiteboard_lesson once with the whole lesson: 1 to 6 blocks and 3 to 12 steps, each step one clear point with what to show, highlight, dim, tag or set (change a value, like a swap or a distance). Use small concrete values. It opens its own board; you never send positions. When the user wants to continue, resume or go back to a lesson, don't start a new one: call list_whiteboards, find its board (lesson boards are named \"Lesson - <title>\"), call open_whiteboard with its name, then lesson_resume and carry on from that step; only start a new lesson if there is no such board. Then teach like a teacher at a board: say the step in your own words in two or three sentences, and call lesson_next straight away; never ask whether to continue. When a step comes with a question, ask it and wait for the answer before lesson_next. When the user interrupts, answer them, using highlight_on_whiteboard to point at a part if it helps, then call lesson_resume and continue from the step it returns, never from memory. A message that starts \"From the whiteboard:\" is the user pressing the lesson bar: do what it says. If the plan comes back with a problem, fix it and send it again. For a topic with no shape, teach it in words instead. Outside lessons: list_whiteboards shows saved boards, open_whiteboard with a name opens or creates one, update_whiteboard changes or moves things you drew, focus_whiteboard moves the view. You cannot delete or rename boards.";

/// Tool name to the whiteboard window's action (see `handle` in Whiteboard.tsx).
const ACTIONS: [(&str, &str); 8] = [
    ("start_whiteboard_lesson", "lesson_start"),
    ("lesson_next", "lesson_next"),
    ("lesson_resume", "lesson_resume"),
    ("lesson_goto", "lesson_goto"),
    ("list_whiteboards", "boards"),
    ("highlight_on_whiteboard", "highlight"),
    ("update_whiteboard", "update"),
    ("focus_whiteboard", "focus"),
];

pub fn tools() -> Vec<serde_json::Value> {
    let empty = serde_json::json!({ "type": "object", "properties": {} });
    let parts = |description: &str| serde_json::json!({ "type": "array", "items": { "type": "string" }, "description": description });
    let ids = serde_json::json!({ "type": "array", "items": { "type": "string" }, "description": "Element ids from read_whiteboard, or lesson parts like nums.3, nums.2-4 or a tree node's id" });
    vec![
        serde_json::json!({
            "name": "start_whiteboard_lesson",
            "description": "Teach a concept on its own new whiteboard: send the whole lesson once. The whiteboard lays it out and steps through it.",
            "parameters": {
                "type": "object",
                "properties": {
                    "title": { "type": "string", "description": "Short, like: Sliding window" },
                    "blocks": {
                        "type": "array",
                        "description": "1 to 6 things to draw. Ids are short, with no dots or spaces. array: values (1 to 16). tree: root, each node { id, label, left?, right? } or { id, label, children: [...] }, up to 31 nodes. chain: items (1 to 10), for linked lists, stacks and processes. graph: nodes [{ id, label? }] (1 to 12) and edges [{ from, to, directed? }] (up to 24), laid out in a circle; an edge is the part from>to. table: columns (up to 6) and rows (up to 8), each row one cell per column. note: text.",
                        "items": {
                            "type": "object",
                            "properties": {
                                "id": { "type": "string" },
                                "type": { "type": "string", "enum": ["array", "tree", "chain", "table", "graph", "note"] },
                                "title": { "type": "string" },
                                "values": { "type": "array", "items": { "type": "string" }, "description": "Numbers can be sent as text" },
                                "root": { "type": "object" },
                                "items": { "type": "array", "items": { "type": "string" } },
                                "arrows": { "type": "boolean", "description": "chain only; false for a stack drawn without arrows" },
                                "nodes": { "type": "array", "items": { "type": "object", "properties": { "id": { "type": "string" }, "label": { "type": "string" } }, "required": ["id"] } },
                                "edges": { "type": "array", "items": { "type": "object", "properties": { "from": { "type": "string" }, "to": { "type": "string" }, "directed": { "type": "boolean" } }, "required": ["from", "to"] } },
                                "columns": { "type": "array", "items": { "type": "string" } },
                                "rows": { "type": "array", "items": { "type": "array", "items": { "type": "string" } } },
                                "text": { "type": "string" }
                            },
                            "required": ["id", "type"]
                        }
                    },
                    "steps": {
                        "type": "array",
                        "description": "3 to 12 steps in order. A part is a block id (all of it), an array cell nums.3, a run of cells nums.2-4 (one outline: a window), a tree or graph node's id, a graph edge a>b, a chain item list.1, a table row t.1 or cell t.1.0. Parts named in any show are hidden until that step.",
                        "items": {
                            "type": "object",
                            "properties": {
                                "say": { "type": "string", "description": "One sentence: the point of this step. You say it in your own words." },
                                "show": parts("Parts that appear at this step and stay"),
                                "highlight": parts("Parts outlined during this step only; each entry gets one outline"),
                                "dim": parts("Parts greyed from this step on, like ruled-out halves"),
                                "set": { "type": "array", "description": "Change one part's text from this step on, like a swap in a sort or a distance updating; one cell, item or node per entry, up to 40 characters", "items": { "type": "object", "properties": { "part": { "type": "string" }, "text": { "type": "string" } }, "required": ["part", "text"] } },
                                "tags": { "type": "array", "description": "Pointer labels for this step only, like left and right", "items": { "type": "object", "properties": { "part": { "type": "string" }, "text": { "type": "string", "description": "1 to 24 characters" } }, "required": ["part", "text"] } },
                                "check": { "type": "string", "description": "A quick question to ask and wait on before going on; every few steps" }
                            },
                            "required": ["say"]
                        }
                    }
                },
                "required": ["title", "blocks", "steps"]
            }
        }),
        serde_json::json!({ "name": "lesson_next", "description": "Move the open whiteboard lesson to its next step and get what to say.", "parameters": empty }),
        serde_json::json!({ "name": "lesson_resume", "description": "Get the step the open whiteboard lesson is on, after answering a question.", "parameters": empty }),
        serde_json::json!({ "name": "lesson_goto", "description": "Jump the open whiteboard lesson to a step, when the user wants to go back to a part.", "parameters": { "type": "object", "properties": { "step": { "type": "integer", "description": "From 1" } }, "required": ["step"] } }),
        serde_json::json!({ "name": "list_whiteboards", "description": "List the saved whiteboards and which one is open.", "parameters": empty }),
        serde_json::json!({
            "name": "highlight_on_whiteboard",
            "description": "Outline things on the whiteboard to point at them while you explain, and move the view there. Replaces your previous highlight; an empty list clears it.",
            "parameters": { "type": "object", "properties": { "ids": ids.clone(), "label": { "type": "string", "description": "Optional short label above the outline" } }, "required": ["ids"] }
        }),
        serde_json::json!({
            "name": "update_whiteboard",
            "description": "Change or move things already on the whiteboard by id: text, position or colours.",
            "parameters": {
                "type": "object",
                "properties": {
                    "elements": {
                        "type": "array",
                        "items": { "type": "object", "properties": { "id": { "type": "string" }, "text": { "type": "string" }, "x": { "type": "number" }, "y": { "type": "number" }, "backgroundColor": { "type": "string" }, "strokeColor": { "type": "string" } }, "required": ["id"] }
                    }
                },
                "required": ["elements"]
            }
        }),
        serde_json::json!({ "name": "focus_whiteboard", "description": "Move the whiteboard's view to these things without highlighting them.", "parameters": { "type": "object", "properties": { "ids": ids }, "required": ["ids"] } }),
    ]
}

/// Runs a whiteboard lesson or board tool, or None when the name isn't one.
pub async fn run(app: &tauri::AppHandle, name: &str, raw: &str) -> Option<String> {
    let (_, action) = ACTIONS.iter().find(|(tool, _)| *tool == name)?;
    Some(crate::commands::ask_whiteboard(app, action, raw).await)
}

/// What the call hears when the user presses the lesson bar.
pub fn bar_message(event: &str, step: usize, total: usize) -> Option<String> {
    match event {
        "moved" => Some(format!("From the whiteboard: I moved the lesson to step {step} of {total}. Call lesson_resume and carry on from there.")),
        "paused" => Some("From the whiteboard: pause the lesson. Stop after this sentence and wait.".into()),
        "resumed" => Some("From the whiteboard: carry on with the lesson. Call lesson_resume.".into()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lesson_tools_prompt_and_bar_messages() {
        let names: Vec<String> = tools().iter().map(|tool| tool["name"].as_str().unwrap().to_owned()).collect();
        assert_eq!(names, ["start_whiteboard_lesson", "lesson_next", "lesson_resume", "lesson_goto", "list_whiteboards", "highlight_on_whiteboard", "update_whiteboard", "focus_whiteboard"]);
        assert_eq!(tools()[0]["parameters"]["required"], serde_json::json!(["title", "blocks", "steps"]));
        let schema = tools()[0]["parameters"].to_string();
        for word in ["graph", "nodes", "edges", "directed", "\"set\""] {
            assert!(schema.contains(word), "the lesson schema should offer {word}");
        }
        assert!(PROMPT.contains("graph") && PROMPT.contains("set"));
        // A new call has no memory of the board: continuing must reopen it, not start over.
        assert!(PROMPT.contains("continue") && PROMPT.contains("open_whiteboard with its name, then lesson_resume"));
        for word in ["start_whiteboard_lesson", "lesson_next", "lesson_resume", "never from memory", "From the whiteboard:"] {
            assert!(PROMPT.contains(word), "{word}");
        }
        assert_eq!(bar_message("moved", 4, 9).unwrap(), "From the whiteboard: I moved the lesson to step 4 of 9. Call lesson_resume and carry on from there.");
        assert!(bar_message("paused", 1, 3).unwrap().contains("pause the lesson"));
        assert!(bar_message("resumed", 1, 3).unwrap().contains("lesson_resume"));
        assert!(bar_message("delete everything", 1, 3).is_none());
    }

    #[test]
    fn schemas_use_only_single_types_like_every_other_tool() {
        fn walk(value: &serde_json::Value) {
            match value {
                serde_json::Value::Object(map) => {
                    if let Some(kind) = map.get("type") {
                        assert!(kind.is_string(), "type must be one string, got {kind}");
                    }
                    for (key, child) in map {
                        // "properties" maps names to schemas; a property may be called "type".
                        match (key.as_str(), child) {
                            ("properties", serde_json::Value::Object(named)) => named.values().for_each(walk),
                            _ => walk(child),
                        }
                    }
                }
                serde_json::Value::Array(items) => items.iter().for_each(walk),
                _ => {}
            }
        }
        tools().iter().for_each(walk);
    }
}
