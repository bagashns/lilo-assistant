//! Shows Lilo's progress and answer in the recording overlay.
//!
//! The assistant script prints one JSON object per line:
//! `{"text": "...", "done": false, "answer": false}`.

use crate::overlay;
use log::error;
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Listener};

#[derive(Clone, Default, Deserialize, Serialize)]
struct Update {
    #[serde(default)]
    heard: String,
    text: String,
    done: bool,
    /// Whether `text` holds something to read, not just "done".
    answer: bool,
    /// Shown again because the pointer rested on the idle line.
    #[serde(default)]
    peek: bool,
}

/// Only the newest request may draw on the overlay.
static LATEST: AtomicU64 = AtomicU64::new(0);

/// The last finished exchange, for the peek. Gone when the app closes.
static LAST: Mutex<Option<Update>> = Mutex::new(None);

fn show(app: &AppHandle, update: &Update) {
    if update.done && !update.text.is_empty() {
        if let Ok(mut last) = LAST.lock() {
            *last = Some(update.clone());
        }
    }
    overlay::show_lilo_overlay(app, update.clone());
}

/// Handles what the island asks for: closing Lilo's answer, showing it in
/// full, and drawing the idle line once the page has loaded.
pub fn listen_to_island(app: &AppHandle) {
    watch_timers(app);
    let handle = app.clone();
    app.listen_any("lilo-timer-action", move |event| {
        match serde_json::from_str::<(u64, String)>(event.payload()) {
            Ok((id, action)) => change_timers(|timers| apply_action(timers, id, &action, now())),
            Err(e) => error!("Unreadable timer action: {}", e),
        }
        send_timers(&handle);
    });
    let handle = app.clone();
    app.listen_any(
        "island-idle-size",
        move |event| match serde_json::from_str::<(f64, f64)>(event.payload()) {
            Ok((width, height)) => overlay::set_idle_size(&handle, width, height),
            Err(e) => error!("Unreadable island size: {}", e),
        },
    );
    let handle = app.clone();
    app.listen_any("island-ready", move |_| {
        send_timers(&handle);
        if !overlay::is_session_showing() {
            overlay::show_idle_island(&handle);
        }
    });
    // The Lilo window changed a setting the island follows.
    let handle = app.clone();
    app.listen_any("lilo-config-changed", move |_| {
        if !overlay::is_session_showing() {
            overlay::show_idle_island(&handle);
        }
    });
    let handle = app.clone();
    app.listen_any("lilo-dismiss", move |_| {
        // Later output of a dismissed request must not bring it back.
        LATEST.fetch_add(1, Ordering::SeqCst);
        if !overlay::is_session_showing() {
            overlay::hide_recording_overlay(&handle);
        }
    });
    let handle = app.clone();
    app.listen_any("island-peek", move |_| {
        let last = LAST.lock().ok().and_then(|last| last.clone());
        if let Some(mut last) = last {
            if !overlay::is_session_showing() {
                last.peek = true;
                overlay::show_lilo_overlay(&handle, last);
            }
        }
    });
    let handle = app.clone();
    app.listen_any("island-size", move |event| {
        match serde_json::from_str::<(f64, f64)>(event.payload()) {
            Ok((width, height)) => overlay::set_lilo_size(&handle, width, height),
            Err(e) => error!("Unreadable island size: {}", e),
        }
    });
}

/// One entry of `assistant/timers.json`, written by `assistant/timer.py`.
type Timer = serde_json::Map<String, serde_json::Value>;

fn timers_path() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("assistant")
        .join("timers.json")
}

fn read_timers() -> Option<Vec<Timer>> {
    match std::fs::read_to_string(timers_path()) {
        Ok(text) => serde_json::from_str(&text).ok(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Some(Vec::new()),
        Err(_) => None,
    }
}

fn change_timers(change: impl FnOnce(&mut Vec<Timer>)) {
    // A half-written or unreadable file is left alone.
    let Some(mut timers) = read_timers() else {
        return;
    };
    let before = timers.clone();
    change(&mut timers);
    if timers == before {
        return;
    }
    let path = timers_path();
    let temporary = path.with_extension("json.tmp");
    let written = serde_json::to_string(&timers)
        .map_err(std::io::Error::other)
        .and_then(|text| std::fs::write(&temporary, text))
        .and_then(|()| std::fs::rename(&temporary, &path));
    if let Err(e) = written {
        error!("Could not save the timers: {}", e);
    }
}

fn now() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0.0, |time| time.as_secs_f64())
}

/// What a button on the island's timer does.
fn apply_action(timers: &mut Vec<Timer>, id: u64, action: &str, now: f64) {
    let is_it = |timer: &Timer| timer.get("id").and_then(|v| v.as_u64()) == Some(id);
    match action {
        "cancel" => timers.retain(|timer| !is_it(timer)),
        "add" | "snooze" => {
            for timer in timers.iter_mut().filter(|timer| is_it(timer)) {
                let due = timer.get("due").and_then(|v| v.as_f64()).unwrap_or(now);
                let total = timer.get("total").and_then(|v| v.as_f64()).unwrap_or(0.0);
                let (due, total) = if action == "add" {
                    (due + 60.0, total + 60.0)
                } else {
                    (now + 300.0, 300.0)
                };
                timer.insert("due".into(), due.into());
                timer.insert("total".into(), total.into());
                timer.remove("ringing");
                timer.remove("shown");
            }
        }
        _ => {}
    }
}

fn send_timers(app: &AppHandle) -> bool {
    let Some(timers) = read_timers() else {
        return false;
    };
    overlay::set_timer_showing(!timers.is_empty());
    let _ = app.emit_to("recording_overlay", "lilo-timers", timers);
    true
}

/// Follows the timer file, which the assistant and its timer process write.
fn watch_timers(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let mut last = Vec::new();
        loop {
            std::thread::sleep(Duration::from_millis(500));
            // Telling the timer process the reminder is on screen, so it
            // doesn't open a message box as well.
            if overlay::is_enabled() {
                change_timers(|timers| {
                    for timer in timers.iter_mut() {
                        if timer.get("ringing").and_then(|v| v.as_bool()) == Some(true) {
                            timer.insert("shown".into(), true.into());
                        }
                    }
                });
            }
            let Some(timers) = read_timers() else {
                continue;
            };
            if timers == last || !send_timers(&app) {
                continue;
            }
            // The idle island appears or goes with the first and last timer.
            if timers.is_empty() != last.is_empty() && !overlay::is_session_showing() {
                overlay::refresh_idle_island(&app);
            }
            last = timers;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timer_buttons_change_only_their_own_timer() {
        let mut timers: Vec<Timer> = serde_json::from_str(
            r#"[{"id":1,"due":100.0,"total":60},
                {"id":2,"due":50.0,"total":60,"ringing":true,"shown":true}]"#,
        )
        .unwrap();
        apply_action(&mut timers, 1, "add", 10.0);
        apply_action(&mut timers, 2, "snooze", 10.0);
        assert_eq!(timers[0]["due"], 160.0);
        assert_eq!(timers[1]["due"], 310.0);
        assert!(!timers[1].contains_key("ringing"));
        apply_action(&mut timers, 1, "cancel", 10.0);
        assert_eq!(timers.len(), 1);
    }
}

/// One entry of the user's lists that Lilo can open.
#[derive(Serialize, specta::Type)]
pub struct LiloCommand {
    /// "shortcuts", "folders" or "playlists".
    kind: String,
    name: String,
    target: String,
}

/// The entries in the assistant's lists, for the Commands page.
#[tauri::command]
#[specta::specta]
pub fn lilo_commands() -> Vec<LiloCommand> {
    let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("assistant");
    let mut found = Vec::new();
    for kind in ["shortcuts", "folders", "playlists"] {
        let list = std::fs::read_to_string(folder.join(format!("{kind}.json")))
            .ok()
            .and_then(|text| {
                serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(
                    text.trim_start_matches('\u{feff}'),
                )
                .ok()
            });
        for (name, target) in list.into_iter().flatten() {
            if let Some(target) = target.as_str().filter(|t| !t.is_empty()) {
                found.push(LiloCommand {
                    kind: kind.to_string(),
                    name,
                    target: target.to_string(),
                });
            }
        }
    }
    found
}

/// Adds an entry to one of the assistant's lists. The error is a short code
/// the Commands page turns into a message.
#[tauri::command]
#[specta::specta]
pub fn add_lilo_command(kind: String, name: String, target: String) -> Result<(), String> {
    let name = name.trim().to_lowercase();
    if name.is_empty() || name.chars().count() > 60 {
        return Err("name".into());
    }
    let target =
        crate::words::check_target(&kind, &target, |path| std::path::Path::new(path).is_dir())?;
    // `kind` is one of the three checked above, so it is safe in a path.
    let mut list = read_list(&kind)?;
    if list.keys().any(|key| key.to_lowercase() == name) {
        return Err("exists".into());
    }
    list.insert(name, target.into());
    write_list(&kind, &list)
}

/// Renames or repoints an entry, keeping it in the same list.
#[tauri::command]
#[specta::specta]
pub fn update_lilo_command(
    kind: String,
    old_name: String,
    name: String,
    target: String,
) -> Result<(), String> {
    let name = name.trim().to_lowercase();
    if name.is_empty() || name.chars().count() > 60 {
        return Err("name".into());
    }
    let target =
        crate::words::check_target(&kind, &target, |path| std::path::Path::new(path).is_dir())?;
    let mut list = read_list(&kind)?;
    if list.remove(&old_name).is_none() {
        return Err("file".into());
    }
    // Nothing is written on an error, so the old entry stays.
    if list.keys().any(|key| key.to_lowercase() == name) {
        return Err("exists".into());
    }
    list.insert(name, target.into());
    write_list(&kind, &list)
}

/// Deletes an entry from one of the assistant's lists.
#[tauri::command]
#[specta::specta]
pub fn remove_lilo_command(kind: String, name: String) -> Result<(), String> {
    if !["shortcuts", "folders", "playlists"].contains(&kind.as_str()) {
        return Err("kind".into());
    }
    let mut list = read_list(&kind)?;
    list.remove(&name);
    write_list(&kind, &list)
}

type List = serde_json::Map<String, serde_json::Value>;

fn list_path(kind: &str) -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("assistant")
        .join(format!("{kind}.json"))
}

/// A file that can't be read is an error, so it is never overwritten.
fn read_list(kind: &str) -> Result<List, String> {
    match std::fs::read_to_string(list_path(kind)) {
        Ok(text) => serde_json::from_str(text.trim_start_matches('\u{feff}'))
            .map_err(|_| "file".to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(List::new()),
        Err(_) => Err("file".into()),
    }
}

fn write_list(kind: &str, list: &List) -> Result<(), String> {
    let path = list_path(kind);
    let temporary = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(list).map_err(|_| "file".to_string())?;
    std::fs::write(&temporary, text + "\n")
        .and_then(|()| std::fs::rename(&temporary, &path))
        .map_err(|_| "file".to_string())
}

/// Sends `heard` to the assistant and follows its output on the overlay.
/// Returns as soon as the assistant has started.
pub fn ask(app: &AppHandle, heard: &str) -> std::io::Result<()> {
    let disabled = crate::words::disabled_commands(app);
    let mut child = crate::voice_commands::ask_assistant(heard, &disabled)?;
    let request = LATEST.fetch_add(1, Ordering::SeqCst) + 1;
    let mut update = Update {
        heard: heard.to_string(),
        ..Update::default()
    };
    show(app, &update);

    let app = app.clone();
    std::thread::spawn(move || {
        let lines = child
            .stdout
            .take()
            .map(|out| BufReader::new(out).lines().map_while(Result::ok));
        for line in lines.into_iter().flatten() {
            match serde_json::from_str::<Update>(&line) {
                Ok(next) => {
                    update = Update {
                        heard: update.heard,
                        ..next
                    };
                }
                Err(e) => {
                    error!("Unreadable assistant output: {}", e);
                    continue;
                }
            }
            // A recording owns the overlay until it is over.
            while overlay::is_session_showing() {
                std::thread::sleep(Duration::from_millis(200));
            }
            if LATEST.load(Ordering::SeqCst) != request {
                break;
            }
            show(&app, &update);
        }
        let _ = child.wait();
        if !update.done && LATEST.load(Ordering::SeqCst) == request {
            update.text = "Lilo berhenti tanpa jawaban. Cek assistant/assistant.log.".into();
            update.done = true;
            update.answer = true;
            show(&app, &update);
        }
    });
    Ok(())
}
