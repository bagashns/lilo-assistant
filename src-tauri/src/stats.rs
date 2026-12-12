//! Numbers for the Insights page: totals per day, and for the voice tab how
//! often words and three-word phrases come up. Sentences are never kept.

use std::collections::BTreeMap;
use std::sync::Mutex;

use chrono::Timelike;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tauri_plugin_store::StoreExt;

const STORE: &str = "lilo-stats.json";
static WRITING: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize, Default, Clone, specta::Type)]
#[serde(default)]
pub struct DayStats {
    /// Local date, "2026-12-12".
    pub date: String,
    pub words: u32,
    pub seconds: f64,
    pub lilo_words: u32,
    pub dictionary_fixes: u32,
    pub manual_fixes: u32,
    /// Words per kind of app, see `category`.
    pub apps: BTreeMap<String, u32>,
}

/// The kind of app, from its file name and window title. Titles are only read,
/// never stored.
pub fn category(process: &str, title: &str) -> &'static str {
    let process = process.to_lowercase();
    let process = process.trim_end_matches(".exe");
    let title = title.to_lowercase();
    let is = |names: &[&str]| names.contains(&process);
    let says = |words: &[&str]| words.iter().any(|word| title.contains(word));
    let browser = is(&["chrome", "msedge", "firefox", "brave", "opera", "arc"]);
    let terminal = is(&["windowsterminal", "powershell", "pwsh", "cmd"]);

    if is(&["claude", "chatgpt", "codex", "copilot"])
        || ((browser || terminal) && says(&["claude", "chatgpt", "gemini", "perplexity"]))
    {
        "ai"
    } else if is(&[
        "whatsapp",
        "whatsapp.root",
        "telegram",
        "discord",
        "slack",
        "line",
    ]) || is(&["teams", "ms-teams"])
        || (browser && says(&["whatsapp", "telegram", "discord", "slack"]))
    {
        "chat"
    } else if is(&["outlook", "olk", "thunderbird"]) || (browser && says(&["gmail", "outlook"])) {
        "email"
    } else if is(&[
        "winword", "excel", "powerpnt", "notion", "obsidian", "notepad",
    ]) || (browser && says(&["google docs", "google dokumen", "notion", "overleaf"]))
    {
        "docs"
    } else if terminal || is(&["code", "cursor", "devenv", "pycharm64", "idea64"]) {
        "code"
    } else {
        "other"
    }
}

/// The program and title of the window being typed into.
#[cfg(target_os = "windows")]
fn foreground() -> (String, String) {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId,
    };

    // SAFETY: the buffers outlive the calls and their lengths are passed along;
    // the process handle is closed before returning.
    unsafe {
        let window = GetForegroundWindow();
        let mut title = [0u16; 256];
        let length = GetWindowTextW(window, &mut title).max(0) as usize;
        let title = String::from_utf16_lossy(&title[..length]);

        let mut id = 0;
        GetWindowThreadProcessId(window, Some(&mut id));
        let mut path = [0u16; 520];
        let mut size = path.len() as u32;
        let mut name = String::new();
        if let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, id) {
            let buffer = PWSTR(path.as_mut_ptr());
            if QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, buffer, &mut size).is_ok() {
                let full = String::from_utf16_lossy(&path[..size as usize]);
                name = full.rsplit('\\').next().unwrap_or_default().to_string();
            }
            let _ = CloseHandle(process);
        }
        (name, title)
    }
}

#[cfg(not(target_os = "windows"))]
fn foreground() -> (String, String) {
    Default::default()
}

fn days(app: &AppHandle) -> Vec<DayStats> {
    app.store(STORE)
        .ok()
        .and_then(|store| store.get("days"))
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default()
}

fn update_today(app: &AppHandle, change: impl FnOnce(&mut DayStats)) {
    let _guard = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    let Ok(store) = app.store(STORE) else {
        log::warn!("Could not open the statistics file");
        return;
    };
    let mut all = days(app);
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    if all.last().map(|day| &day.date) != Some(&today) {
        all.push(DayStats {
            date: today,
            ..Default::default()
        });
    }
    if let Some(day) = all.last_mut() {
        change(day);
    }
    store.set("days", serde_json::json!(all));
    if let Err(e) = store.save() {
        log::warn!("Could not save statistics: {e}");
    }
    let _ = app.emit("lilo-stats-changed", ());
}

/// Counts one thing said. `to_lilo` means it was a command or question;
/// `fixed` holds the words the Dictionary wrote.
pub fn record(app: &AppHandle, text: &str, seconds: f64, to_lilo: bool, fixed: &[String]) {
    let words = text.split_whitespace().count() as u32;
    let dictionary_fixes = fixed.len() as u32;
    if words == 0 {
        return;
    }
    let kind = if to_lilo {
        "lilo"
    } else {
        let (process, title) = foreground();
        category(&process, &title)
    };
    update_today(app, |day| {
        day.words += words;
        day.seconds += seconds;
        day.dictionary_fixes += dictionary_fixes;
        if to_lilo {
            day.lilo_words += words;
        }
        *day.apps.entry(kind.to_string()).or_default() += words;
    });

    let _guard = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    let Ok(store) = app.store(STORE) else {
        return;
    };
    let mut voice = voice(app);
    voice.learn(text, chrono::Local::now().hour() as usize, fixed);
    store.set("voice", serde_json::json!(voice));
    if let Err(e) = store.save() {
        log::warn!("Could not save statistics: {e}");
    }
    let _ = app.emit("lilo-stats-changed", ());
}

/// Counts a transcript the user corrected by hand.
pub fn record_correction(app: &AppHandle) {
    update_today(app, |day| day.manual_fixes += 1);
}

#[tauri::command]
#[specta::specta]
pub fn lilo_stats(app: AppHandle) -> Vec<DayStats> {
    days(&app)
}

// --- voice: pure part, also compiled alone for tests ---
/// Words too ordinary to be anyone's favourite.
const PLAIN_WORDS: &str = "yang di ke dari dan atau itu ini gua gue gw lu lo aku kamu saya dia kita \
    mereka ga gak nggak enggak ya iya yaa dong deh sih kan kok nih tuh aja juga udah sudah belum lagi \
    bisa mau buat pake pakai sama kalo kalau terus jadi tapi karena biar ada apa gimana kenapa mana \
    nya lah kah pun si untuk dengan pada dalam akan masih lebih banget kayak kaya gitu gini begitu \
    begini tolong coba dulu baru cuma hanya the a an and or to of in on for is are was it this that \
    i you we they be do can will my your me so not with at as have just like um uh eh em hmm lilo";

/// Running counts behind the "Your voice" tab. No sentences are kept.
#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(default)]
pub struct Voice {
    pub total: u32,
    pub utterances: u32,
    pub hours: [u32; 24],
    pub words: BTreeMap<String, u32>,
    pub phrases: BTreeMap<String, u32>,
    pub corrected: BTreeMap<String, u32>,
}

/// Keeps a count list from growing without end by dropping the one-offs.
fn trim(counts: &mut BTreeMap<String, u32>) {
    if counts.len() > 4000 {
        counts.retain(|_, count| *count > 1);
    }
}

impl Voice {
    pub fn learn(&mut self, text: &str, hour: usize, corrected: &[String]) {
        let lowered = text.to_lowercase();
        let words: Vec<&str> = lowered
            .split(|c: char| !c.is_alphanumeric() && c != '\'' && c != '-')
            .filter(|word| word.chars().any(char::is_alphanumeric))
            .collect();
        self.total += words.len() as u32;
        self.utterances += 1;
        self.hours[hour % 24] += words.len() as u32;
        for word in &words {
            let plain = PLAIN_WORDS.split_whitespace().any(|plain| plain == *word);
            if !plain && word.chars().count() > 2 && word.chars().any(char::is_alphabetic) {
                *self.words.entry(word.to_string()).or_default() += 1;
            }
        }
        for three in words.windows(3) {
            *self.phrases.entry(three.join(" ")).or_default() += 1;
        }
        for word in corrected {
            *self.corrected.entry(word.clone()).or_default() += 1;
        }
        trim(&mut self.words);
        trim(&mut self.phrases);
    }
}

/// The most counted entry, if it has come up at least `least` times.
pub fn top(counts: &BTreeMap<String, u32>, least: u32) -> Option<(String, u32)> {
    counts
        .iter()
        .filter(|(_, count)| **count >= least)
        .max_by_key(|(_, count)| **count)
        .map(|(word, count)| (word.clone(), *count))
}
// --- end of pure part ---

#[derive(Serialize, specta::Type)]
pub struct Favourite {
    pub text: String,
    pub count: u32,
}

/// What the "Your voice" tab shows.
#[derive(Serialize, specta::Type)]
pub struct VoiceSummary {
    pub total: u32,
    pub utterances: u32,
    /// The hour of the day with the most words.
    pub peak_hour: Option<u32>,
    pub word: Option<Favourite>,
    pub phrase: Option<Favourite>,
    pub corrected: Option<Favourite>,
}

fn voice(app: &AppHandle) -> Voice {
    app.store(STORE)
        .ok()
        .and_then(|store| store.get("voice"))
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default()
}

#[tauri::command]
#[specta::specta]
pub fn lilo_voice(app: AppHandle) -> VoiceSummary {
    let voice = voice(&app);
    let favourite =
        |found: Option<(String, u32)>| found.map(|(text, count)| Favourite { text, count });
    VoiceSummary {
        total: voice.total,
        utterances: voice.utterances,
        peak_hour: (0..24u32)
            .filter(|hour| voice.hours[*hour as usize] > 0)
            .max_by_key(|hour| voice.hours[*hour as usize]),
        word: favourite(top(&voice.words, 2)),
        phrase: favourite(top(&voice.phrases, 3)),
        corrected: favourite(top(&voice.corrected, 1)),
    }
}

/// Forgets the counted words and phrases. The Insights numbers stay.
#[tauri::command]
#[specta::specta]
pub fn clear_lilo_voice(app: AppHandle) -> Result<(), String> {
    let _guard = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    let store = app.store(STORE).map_err(|e| e.to_string())?;
    store.delete("voice");
    store.save().map_err(|e| e.to_string())?;
    let _ = app.emit("lilo-stats-changed", ());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{category, top, Voice};

    #[test]
    fn voice_counts_words_phrases_and_hours() {
        let mut voice = Voice::default();
        for _ in 0..3 {
            voice.learn(
                "Coba rencanain updatenya, rencanain ya",
                9,
                &["Lilo".into()],
            );
        }
        assert_eq!(voice.total, 15);
        assert_eq!(top(&voice.words, 2), Some(("rencanain".into(), 6)));
        assert_eq!(top(&voice.phrases, 3).map(|found| found.1), Some(3));
        assert_eq!(top(&voice.corrected, 1), Some(("Lilo".into(), 3)));
        assert_eq!(voice.hours[9], 15);
        assert!(!voice.words.contains_key("coba"));
    }

    #[test]
    fn apps_are_grouped_by_name_then_title() {
        assert_eq!(category("Claude.exe", ""), "ai");
        assert_eq!(category("chrome.exe", "Inbox - Gmail"), "email");
        assert_eq!(category("chrome.exe", "ChatGPT"), "ai");
        assert_eq!(category("WhatsApp.exe", ""), "chat");
        assert_eq!(category("Code.exe", "claude.rs"), "code");
        assert_eq!(category("WindowsTerminal.exe", "claude"), "ai");
        assert_eq!(category("explorer.exe", ""), "other");
    }
}
