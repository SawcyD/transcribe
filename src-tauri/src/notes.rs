//! The notepad: one Markdown file (`notes.md` in the app's data folder) that
//! the notes window edits and Flow adds to ("Flow, jot that down").

use std::{path::PathBuf, sync::Mutex};

use tauri::{AppHandle, Emitter, Manager};

use crate::errors::AppError;

/// Plenty for a scratchpad; keeps a runaway paste from bloating the file.
const MAX_BYTES: usize = 1_000_000;

/// One writer at a time, so the window and Flow can't overwrite each other.
static FILE_LOCK: Mutex<()> = Mutex::new(());

fn path(app: &AppHandle) -> Result<PathBuf, AppError> {
    let folder = app
        .path()
        .app_data_dir()
        .map_err(|error| AppError::Configuration(error.to_string()))?;
    std::fs::create_dir_all(&folder).map_err(|error| AppError::Configuration(error.to_string()))?;
    Ok(folder.join("notes.md"))
}

fn read_unlocked(app: &AppHandle) -> Result<String, AppError> {
    match std::fs::read_to_string(path(app)?) {
        Ok(text) => Ok(text),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(error) => Err(AppError::Configuration(error.to_string())),
    }
}

fn write_unlocked(app: &AppHandle, text: &str) -> Result<(), AppError> {
    if text.len() > MAX_BYTES {
        return Err(AppError::Configuration("the notepad is full (1 MB); clear some notes first".into()));
    }
    let file = path(app)?;
    let partial = file.with_extension("md.part");
    std::fs::write(&partial, text)
        .and_then(|()| std::fs::rename(&partial, &file))
        .map_err(|error| AppError::Configuration(error.to_string()))?;
    let _ = app.emit("notes-changed", ());
    Ok(())
}

pub fn read(app: &AppHandle) -> Result<String, AppError> {
    let _guard = FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    read_unlocked(app)
}

pub fn save(app: &AppHandle, text: &str) -> Result<(), AppError> {
    let _guard = FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    write_unlocked(app, text)
}

/// Adds a note at the end, as its own bullet.
pub fn append(app: &AppHandle, note: &str) -> Result<(), AppError> {
    let _guard = FILE_LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let current = read_unlocked(app)?;
    write_unlocked(app, &appended(&current, note)?)
}

fn appended(current: &str, note: &str) -> Result<String, AppError> {
    let note = note.trim();
    if note.is_empty() {
        return Err(AppError::Configuration("there is nothing to note".into()));
    }
    // A multi-line note (code, a list) keeps its lines, indented under the bullet.
    let bullet = format!("- {}", note.lines().collect::<Vec<_>>().join("\n  "));
    let mut text = current.trim_end().to_owned();
    if !text.is_empty() {
        text.push('\n');
    }
    text.push_str(&bullet);
    text.push('\n');
    Ok(text)
}

/// Shows the notes window (bottom-left the first time, clear of the planner).
pub fn show(app: &AppHandle, focus: bool) -> Result<(), AppError> {
    let window = app
        .get_webview_window("notes")
        .ok_or_else(|| AppError::Windows("notes window is unavailable".into()))?;
    static PLACED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if !PLACED.swap(true, std::sync::atomic::Ordering::Relaxed) {
        if let (Ok(Some(monitor)), Ok(size)) = (window.current_monitor(), window.outer_size()) {
            let area = crate::dock_layout::MonitorArea::of(&monitor);
            let x = area.x + (24.0 * area.scale) as i32;
            let y = area.y + area.height as i32 - size.height as i32 - (72.0 * area.scale) as i32;
            let _ = window.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(x, y)));
        }
    }
    window.show().map_err(|error| AppError::Windows(error.to_string()))?;
    let _ = window.unminimize();
    if focus {
        let _ = window.set_focus();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::appended;

    #[test]
    fn notes_are_added_as_bullets_at_the_end() {
        assert_eq!(appended("", "  buy milk ").unwrap(), "- buy milk\n");
        assert_eq!(appended("# Ideas\n- one\n\n", "two").unwrap(), "# Ideas\n- one\n- two\n");
        assert_eq!(appended("", "fn main() {\n}").unwrap(), "- fn main() {\n  }\n");
        assert!(appended("x", "   ").is_err());
    }
}
