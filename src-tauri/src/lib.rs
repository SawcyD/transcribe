mod app_state;
mod assistant;
mod assistant_memory;
mod audio;
mod brand;
mod cleanup;
mod commands;
mod context;
mod database;
mod dictation;
mod dock_layout;
mod errors;
mod sound;
mod tts;
mod voice_agent;
mod elevenlabs;
mod grok_tts;
mod launcher;
mod jobs;
mod learning;
mod lessons;
mod labs;
mod sandbox;
mod flowlab;
mod whiteboard_lessons;
mod bridge;
mod notes;
mod resume;
mod personality;
mod planner;
mod reminders;
mod profile;
mod wake_word;
mod insertion;
mod models;
mod security;
mod shortcuts;
mod state_machine;
mod transcription;
mod transforms;

use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Listener, Manager,
};

use app_state::AppState;
use brand::{DATABASE_FILE, PRODUCT_NAME};
use models::{DictationMode, DictationSnapshot, DictationState};
use shortcuts::ShortcutAction;

const TRAY_ID: &str = "voiceflow-tray";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
/// Every window except main. VoiceFlow places and shows them itself, so
/// window-state must never restore them: a pop-up opens only when asked.
const FLOATING_WINDOWS: [&str; 10] = ["overlay", "assistant", "agent", "whiteboard", "planner", "notes", "jobs", "roadmap", "learning", "toast"];
/// Pop-ups that hide instead of closing, so Flow can reopen them and nothing is lost.
const HIDE_ON_CLOSE: [&str; 6] = ["whiteboard", "planner", "notes", "jobs", "roadmap", "learning"];

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app)
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        // Only the main window has a user-chosen size and position. The overlay,
        // and assistant windows are positioned programmatically.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                // Floating windows are positioned by VoiceFlow and start hidden;
                // restoring them would reopen pop-ups at launch.
                .with_denylist(&FLOATING_WINDOWS)
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .app_name(PRODUCT_NAME)
                .build(),
        )
        .plugin(
            tauri_plugin_log::Builder::default()
                // The stored preference is read before the plugin starts, since
                // the log level is fixed at build time for the process.
                .level(if cfg!(debug_assertions) || debug_logging_enabled() {
                    log::LevelFilter::Debug
                } else {
                    log::LevelFilter::Info
                })
                .max_file_size(2_000_000)
                .build(),
        )
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let database = database::Database::open(&data_dir.join(DATABASE_FILE))?;
            let settings = database.load_settings()?;
            app.manage(AppState::new(database, settings));
            wake_word::spawn(app.handle().clone());
            reminders::spawn(app.handle().clone());
            bridge::start(app.handle());
            tauri::async_runtime::spawn(dictation::warm_up_transcription(app.handle().clone()));
            setup_tray(app)?;
            watch_tray_state(app);
            let mut receiver = {
                let state = app.state::<AppState>();
                let bindings = tauri::async_runtime::block_on(state.settings.read())
                    .shortcuts
                    .clone();
                shortcuts::start_modifier_hook(&bindings)?
            };
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                log::debug!("shortcut dispatcher started");
                while let Some(signal) = receiver.recv().await {
                    log::debug!("shortcut dispatcher received: {signal:?}");
                    let app = handle.clone();
                    let state = app.state::<AppState>();
                    // A dictation hotkey while an error is still on the dock
                    // dismisses it and starts fresh instead of being ignored.
                    if signal.pressed
                        && signal.action != ShortcutAction::Cancel
                        && state.dictation.lock().await.machine.snapshot().state
                            == DictationState::Error
                    {
                        let _ = dictation::cancel(&app, &state).await;
                    }
                    match (signal.action, signal.pressed) {
                        (ShortcutAction::PushToTalk, true) => {
                            let current = state.dictation.lock().await.machine.snapshot().state;
                            if current == DictationState::Idle {
                                shortcuts::clear_hold_interrupted();
                                if let Err(error) =
                                    dictation::start(&app, &state, DictationMode::PushToTalk).await
                                {
                                    log::warn!(
                                        "push-to-talk start failed; category={}",
                                        error.payload().category
                                    );
                                }
                            }
                        }
                        (ShortcutAction::PushToTalk, false) => {
                            if state.dictation.lock().await.machine.snapshot().state
                                == DictationState::ListeningPushToTalk
                            {
                                // Ctrl+Win was part of a Windows shortcut
                                // (e.g. Ctrl+Win+→), not a dictation.
                                if shortcuts::take_hold_interrupted() {
                                    log::debug!("push-to-talk hold was a Windows shortcut; discarding");
                                    let _ = dictation::cancel(&app, &state).await;
                                } else if let Err(error) = dictation::finish(&app, &state).await {
                                    log::warn!(
                                        "push-to-talk finish failed; category={}",
                                        error.payload().category
                                    );
                                }
                            }
                        }
                        // Hands-free is a toggle: only the press edge is meaningful.
                        (ShortcutAction::HandsFree, true) => {
                            let current = state.dictation.lock().await.machine.snapshot().state;
                            match current {
                                DictationState::Idle => {
                                    if let Err(error) =
                                        dictation::start(&app, &state, DictationMode::HandsFree)
                                            .await
                                    {
                                        log::warn!(
                                            "hands-free start failed; category={}",
                                            error.payload().category
                                        );
                                    }
                                }
                                DictationState::ListeningPushToTalk => {
                                    if let Err(error) =
                                        dictation::promote_to_hands_free(&app, &state).await
                                    {
                                        log::warn!(
                                            "hands-free promotion failed; category={}",
                                            error.payload().category
                                        );
                                    }
                                }
                                DictationState::ListeningHandsFree => {
                                    if let Err(error) = dictation::finish(&app, &state).await {
                                        log::warn!(
                                            "hands-free finish failed; category={}",
                                            error.payload().category
                                        );
                                    }
                                }
                                _ => {}
                            }
                        }
                        (ShortcutAction::CommandMode, true) => {
                            let snapshot = state.dictation.lock().await.machine.snapshot();
                            match snapshot.state {
                                DictationState::Idle => {
                                    if let Err(error) =
                                        dictation::start(&app, &state, DictationMode::Command).await
                                    {
                                        log::warn!(
                                            "command mode start failed; category={}",
                                            error.payload().category
                                        );
                                    }
                                }
                                DictationState::Starting | DictationState::ListeningPushToTalk
                                    if snapshot.mode == Some(DictationMode::PushToTalk) =>
                                {
                                    if let Err(error) =
                                        dictation::promote_to_command(&app, &state).await
                                    {
                                        log::warn!(
                                            "command mode promotion failed; category={}",
                                            error.payload().category
                                        );
                                    }
                                }
                                _ => {}
                            }
                        }
                        (ShortcutAction::CommandMode, false) => {
                            let snapshot = state.dictation.lock().await.machine.snapshot();
                            if snapshot.state == DictationState::ListeningPushToTalk
                                && snapshot.mode == Some(DictationMode::Command)
                            {
                                if let Err(error) = dictation::finish(&app, &state).await {
                                    log::warn!(
                                        "command mode finish failed; category={}",
                                        error.payload().category
                                    );
                                }
                            }
                        }
                        (ShortcutAction::Cancel, true) => {
                            let current = state.dictation.lock().await.machine.snapshot().state;
                            if current != DictationState::Idle {
                                let _ = dictation::cancel(&app, &state).await;
                            }
                        }
                        // Press to start a spoken conversation, press again to end it.
                        (ShortcutAction::VoiceAgent, true) => {
                            if let Err(error) = voice_agent::toggle(&app, &state).await {
                                log::warn!(
                                    "voice agent failed; category={}",
                                    error.payload().category
                                );
                            }
                        }
                        // Release edges for toggle-style actions carry no meaning.
                        (ShortcutAction::HandsFree, false)
                        | (ShortcutAction::Cancel, false)
                        | (ShortcutAction::VoiceAgent, false) => {}
                    }
                }
                log::error!("shortcut dispatcher stopped");
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if HIDE_ON_CLOSE.contains(&window.label()) {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
                return;
            }
            if window.label() != "main" {
                return;
            }
            let state = window.app_handle().state::<AppState>();
            match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    if state.close_to_tray() {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                    // Otherwise fall through: closing the window exits the app.
                }
                tauri::WindowEvent::Resized(_) if state.minimize_to_tray() => {
                    if window.is_minimized().unwrap_or(false) {
                        let _ = window.hide();
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_dictation_snapshot,
            commands::start_dictation,
            commands::finish_dictation,
            commands::cancel_dictation,
            commands::list_transcripts,
            commands::get_transcript,
            commands::delete_transcript,
            commands::set_transcript_favorite,
            commands::speak_text,
            commands::stop_speaking,
            commands::play_tone,
            commands::list_output_devices,
            commands::test_output_device,
            commands::list_assistant_chats,
            commands::get_assistant_chat,
            commands::delete_assistant_chat,
            commands::start_voice_agent,
            commands::stop_voice_agent,
            commands::agent_send_message,
            commands::list_dictionary_entries,
            commands::dashboard_stats,
            commands::get_settings,
            commands::save_settings,
            commands::set_provider_credential,
            commands::delete_provider_credential,
            commands::credential_status,
            commands::elevenlabs_models,
            commands::elevenlabs_voices,
            commands::elevenlabs_account,
            commands::list_microphones,
            commands::copy_text,
            commands::paste_transcript,
            commands::paste_latest_transcript,
            commands::transform_text,
            commands::save_dictionary_entry,
            commands::delete_dictionary_entry,
            commands::capture_screen_context,
            commands::show_history,
            commands::show_whiteboard,
            commands::list_whiteboards,
            commands::load_whiteboard,
            commands::save_whiteboard,
            commands::open_flow_profile,
            commands::planner_tasks,
            commands::planner_save_task,
            commands::planner_remove_task,
            commands::show_planner,
            commands::resume_read,
            commands::resume_save,
            commands::resume_remove,
            commands::notes_read,
            commands::notes_save,
            commands::show_notes,
            commands::jobs_read,
            commands::open_job,
            commands::roadmap_mark,
            commands::learning_read,
            commands::learning_select,
            commands::open_learning_source,
            commands::learning_answer,
            commands::learning_explain,
            commands::learning_image,
            commands::learning_open_lab,
            commands::learning_focus,
            commands::learning_continue,
            commands::lesson_bar,
            commands::learning_lesson_board,
            commands::show_whiteboard_board,
            commands::flowlab_start,
            commands::flowlab_view,
            commands::flowlab_act,
            commands::flowlab_trace,
            commands::open_data_folder,
            commands::diagnostic_report,
            commands::clear_history,
            commands::open_assistant_drawer,
            commands::get_pending_assistant_context,
            commands::get_pending_assistant_voice_prompt,
            commands::ask_assistant,
        ])
        .run(tauri::generate_context!())
        .expect("VoiceFlow failed to start");
}

/// Reads the debug-logging preference before Tauri is built.
///
/// The log plugin fixes its level at registration time, which happens before
/// `AppState` exists, so the database is opened directly at the well-known
/// Windows location. Any failure simply means the default level is used.
fn debug_logging_enabled() -> bool {
    let Ok(app_data) = std::env::var("APPDATA") else {
        return false;
    };
    let path = std::path::Path::new(&app_data)
        .join("dev.voiceflow.desktop")
        .join(DATABASE_FILE);
    if !path.exists() {
        return false;
    }
    database::Database::open(&path)
        .and_then(|database| database.load_settings())
        .map(|settings| settings.debug_logging)
        .unwrap_or(false)
}

fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Open VoiceFlow", true, None::<&str>)?;
    let hands_free = MenuItem::with_id(
        app,
        "hands_free",
        "Start hands-free dictation",
        true,
        None::<&str>,
    )?;
    let command_mode =
        MenuItem::with_id(app, "command_mode", "Open Command Mode", true, None::<&str>)?;
    let call_mode = MenuItem::with_id(app, "call_mode", "Call Mode", true, None::<&str>)?;
    let paste_latest = MenuItem::with_id(
        app,
        "paste_latest",
        "Paste latest transcript",
        true,
        None::<&str>,
    )?;
    let settings = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Exit VoiceFlow", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &show,
            &PredefinedMenuItem::separator(app)?,
            &hands_free,
            &command_mode,
            &call_mode,
            &PredefinedMenuItem::separator(app)?,
            &paste_latest,
            &PredefinedMenuItem::separator(app)?,
            &settings,
            &quit,
        ],
    )?;

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(tray_icon(TrayVisual::Idle))
        .tooltip(format!("{PRODUCT_NAME} — Ready\nHold Ctrl + Win to dictate"))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main_window(app),
            "hands_free" => spawn_dictation(app, DictationMode::HandsFree),
            "command_mode" => spawn_dictation(app, DictationMode::Command),
            "call_mode" => spawn_dictation(app, DictationMode::Call),
            "paste_latest" => spawn_paste_latest(app),
            "settings" => {
                show_main_window(app);
                let _ = app.emit("navigate", "/settings");
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            let app = tray.app_handle();
            let TrayIconEvent::Click {
                button,
                button_state: MouseButtonState::Up,
                ..
            } = event
            else {
                return;
            };
            match button {
                MouseButton::Left => show_main_window(app),
                MouseButton::Middle => spawn_paste_latest(app),
                MouseButton::Right => {}
            }
        })
        .build(app)?;
    Ok(())
}

/// Mirrors dictation state onto the tray icon and tooltip so the app stays
/// legible while the main window is hidden.
fn watch_tray_state(app: &tauri::App) {
    let handle = app.handle().clone();
    app.listen("dictation-state", move |event| {
        let Ok(snapshot) = serde_json::from_str::<DictationSnapshot>(event.payload()) else {
            return;
        };
        let (visual, tooltip) = match snapshot.state {
            DictationState::Idle => (
                TrayVisual::Idle,
                format!("{PRODUCT_NAME} — Ready\nHold Ctrl + Win to dictate"),
            ),
            DictationState::Starting
            | DictationState::ListeningPushToTalk
            | DictationState::ListeningHandsFree => {
                (TrayVisual::Listening, format!("{PRODUCT_NAME} — Listening"))
            }
            DictationState::Error => (
                TrayVisual::Error,
                snapshot
                    .error
                    .as_ref()
                    .map(|error| format!("{PRODUCT_NAME} — {}", error.message))
                    .unwrap_or_else(|| format!("{PRODUCT_NAME} — Error")),
            ),
            _ => (
                TrayVisual::Processing,
                format!("{PRODUCT_NAME} — Processing transcript"),
            ),
        };
        if let Some(tray) = handle.tray_by_id(TRAY_ID) {
            let _ = tray.set_icon(Some(tray_icon(visual)));
            let _ = tray.set_tooltip(Some(&tooltip));
        }
    });
}

fn spawn_dictation(app: &tauri::AppHandle, mode: DictationMode) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        if state.dictation.lock().await.machine.snapshot().state != DictationState::Idle {
            return;
        }
        if let Err(error) = dictation::start(&app, &state, mode).await {
            log::warn!(
                "tray dictation start failed; category={}",
                error.payload().category
            );
        }
    });
}

fn spawn_paste_latest(app: &tauri::AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        let record = match state.database.list_transcripts("") {
            Ok(records) => records.into_iter().next(),
            Err(error) => {
                log::warn!("tray paste lookup failed; category={}", error.payload().category);
                return;
            }
        };
        let Some(record) = record else {
            log::info!("tray paste requested with no stored transcripts");
            return;
        };
        if let Err(error) = commands::paste_record_text(&state, record.final_transcript).await {
            log::warn!("tray paste failed; category={}", error.payload().category);
        }
    });
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[derive(Clone, Copy)]
enum TrayVisual {
    Idle,
    Listening,
    Processing,
    Error,
}

impl TrayVisual {
    /// Windows tray icons are tiny, so state reads as a colour shift on the
    /// waveform rather than a different glyph.
    fn waveform(self) -> [u8; 4] {
        match self {
            TrayVisual::Idle => [212, 218, 226, 255],
            TrayVisual::Listening => [96, 205, 255, 255],
            TrayVisual::Processing => [255, 200, 120, 255],
            TrayVisual::Error => [255, 141, 141, 255],
        }
    }
}

fn tray_icon(visual: TrayVisual) -> Image<'static> {
    let size = 32usize;
    let mut rgba = vec![0u8; size * size * 4];
    for y in 0..size {
        for x in 0..size {
            let index = (y * size + x) * 4;
            let dx = x as f32 - 15.5;
            let dy = y as f32 - 15.5;
            if dx * dx + dy * dy <= 14.5 * 14.5 {
                rgba[index..index + 4].copy_from_slice(&[17, 21, 27, 255]);
            }
        }
    }
    let waveform = visual.waveform();
    for (x, half_height) in [(8usize, 3usize), (12, 7), (16, 11), (20, 7), (24, 3)] {
        for y in 16 - half_height..=16 + half_height {
            let index = (y * size + x) * 4;
            rgba[index..index + 4].copy_from_slice(&waveform);
        }
    }
    Image::new_owned(rgba, size as u32, size as u32)
}

#[cfg(test)]
mod window_tests {
    use super::{FLOATING_WINDOWS, HIDE_ON_CLOSE};

    #[test]
    fn every_pop_up_stays_hidden_until_asked_for() {
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let labels: Vec<&str> = config["app"]["windows"].as_array().unwrap().iter().filter_map(|window| window["label"].as_str()).collect();
        for label in labels.iter().filter(|label| **label != "main") {
            assert!(FLOATING_WINDOWS.contains(label), "{label} would be reopened at launch by window-state");
        }
        for window in config["app"]["windows"].as_array().unwrap().iter().filter(|window| window["label"] != "main") {
            assert_eq!(window["visible"], false, "{} starts visible", window["label"]);
        }
        assert!(HIDE_ON_CLOSE.iter().all(|label| FLOATING_WINDOWS.contains(label)));
    }
}
