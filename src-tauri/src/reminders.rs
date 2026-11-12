//! Quiet pop-ups by Flow's dock: planner reminders when a task's time comes,
//! and a way for anything else to show one. No sound, no focus stealing;
//! the pop-up window fades itself out (see `src/toast/Toast.tsx`).

use std::{collections::HashSet, time::Duration};

use chrono::{Local, NaiveTime};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, Position};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Toast {
    pub title: String,
    pub body: String,
    /// What clicking it opens: "planner" or "notes".
    pub action: Option<&'static str>,
}

/// The visible pill at the bottom of the agent window, in logical pixels.
const DOCK_PILL: f64 = 76.0;

/// Shows a pop-up just above Flow's dock: where the user dragged it, or the
/// dock's default spot if it has never been shown.
pub fn show(app: &AppHandle, toast: Toast) {
    let Some(window) = app.get_webview_window("toast") else { return };
    if let (Ok(size), Some(agent)) = (window.outer_size(), app.get_webview_window("agent")) {
        let anchor = if crate::voice_agent::dock_was_placed() {
            agent.outer_position().ok().zip(agent.outer_size().ok()).zip(agent.scale_factor().ok())
        } else {
            None
        };
        let (x, y) = match anchor {
            Some(((position, agent_size), scale)) => {
                let dock_visible = agent.is_visible().unwrap_or(false);
                // Above the pill while the dock is up; on the pill's spot when it isn't.
                let lift = if dock_visible { ((DOCK_PILL + 10.0) * scale) as i32 } else { 0 };
                (
                    position.x + agent_size.width as i32 / 2 - size.width as i32 / 2,
                    position.y + agent_size.height as i32 - size.height as i32 - lift,
                )
            }
            None => match agent.primary_monitor().ok().flatten() {
                Some(monitor) => {
                    let area = crate::dock_layout::MonitorArea::of(&monitor);
                    let position = tauri::async_runtime::block_on(app.state::<crate::app_state::AppState>().settings.read())
                        .overlay_position
                        .clone();
                    let (x, y, _) = crate::dock_layout::beside_dock(area, &position, (size.width, size.height), true);
                    (x, y)
                }
                None => (0, 0),
            },
        };
        let _ = window.set_position(Position::Physical(PhysicalPosition::new(x, y)));
    }
    let _ = app.emit_to("toast", "toast-show", toast);
    let _ = window.set_always_on_top(true);
    let _ = window.show();
}

/// Checks the plan every 20 seconds and pops up each timed task once, when
/// its time comes (or within two minutes after, so a sleeping PC catching up
/// doesn't replay the whole morning).
pub fn spawn(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut shown: HashSet<String> = HashSet::new();
        let mut tick = tokio::time::interval(Duration::from_secs(20));
        loop {
            tick.tick().await;
            let Ok(tasks) = crate::planner::all(&app) else { continue };
            let now = Local::now().naive_local();
            for task in due(&tasks, now) {
                if shown.insert(format!("{}@{}{}", task.id, task.day, task.time.as_deref().unwrap_or_default())) {
                    let at = task.time.as_deref().and_then(|time| NaiveTime::parse_from_str(time, "%H:%M").ok());
                    show(
                        &app,
                        Toast {
                            title: task.title.clone(),
                            body: at.map_or_else(|| "Now".to_owned(), |time| format!("Now · {}", time.format("%-I:%M %p"))),
                            action: Some("planner"),
                        },
                    );
                }
            }
        }
    });
}

fn due(tasks: &[crate::planner::Task], now: chrono::NaiveDateTime) -> Vec<&crate::planner::Task> {
    let today = now.date().format("%Y-%m-%d").to_string();
    tasks
        .iter()
        .filter(|task| !task.done && task.day == today)
        .filter(|task| {
            let Some(at) = task.time.as_deref().and_then(|time| NaiveTime::parse_from_str(time, "%H:%M").ok()) else {
                return false;
            };
            let late = now.time().signed_duration_since(at);
            late >= chrono::Duration::zero() && late < chrono::Duration::minutes(2)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::due;
    use crate::planner::Task;

    fn task(id: &str, time: Option<&str>, done: bool) -> Task {
        Task { id: id.into(), title: id.into(), day: "2026-11-12".into(), time: time.map(Into::into), done, after: None }
    }

    #[test]
    fn reminds_only_undone_tasks_whose_time_just_came() {
        let tasks = [task("now", Some("15:00"), false), task("done", Some("15:00"), true), task("later", Some("15:30"), false), task("old", Some("09:00"), false), task("anytime", None, false)];
        let at = |time: &str| chrono::NaiveDateTime::parse_from_str(&format!("2026-11-12 {time}"), "%Y-%m-%d %H:%M:%S").unwrap();
        let ids = |time: &str| due(&tasks, at(time)).iter().map(|task| task.id.clone()).collect::<Vec<_>>();
        assert_eq!(ids("15:00:10"), ["now"]);
        assert_eq!(ids("15:01:50"), ["now"]);
        assert!(ids("15:02:01").is_empty());
        assert!(ids("14:59:59").is_empty());
    }
}
