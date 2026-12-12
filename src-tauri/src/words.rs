//! The user's own words: Dictionary (what was heard → what to write) and
//! Snippets (a short phrase → the whole action). Both are edited in the Lilo
//! window, which keeps them in `lilo.json`.

use serde_json::Value;
use tauri::AppHandle;
use tauri_plugin_store::StoreExt;

const STORE: &str = "lilo.json";

fn read(app: &AppHandle, key: &str) -> Option<Value> {
    app.store(STORE).ok()?.get(key)
}

fn pairs(app: &AppHandle, key: &str) -> Vec<(String, String)> {
    read(app, key)
        .and_then(|value| serde_json::from_value(value).ok())
        .unwrap_or_default()
}

/// Applies Snippets and the Dictionary to a transcript. The flag says a
/// snippet was expanded, so the result must be used exactly as written; the
/// list holds what the Dictionary wrote.
pub fn apply(app: &AppHandle, text: String, asked: bool) -> (String, bool, Vec<String>) {
    let dictionary = pairs(app, "dictionary");
    let fixes = dictionary
        .iter()
        .filter(|pair| replace_words(&text, std::slice::from_ref(*pair)) != text)
        .map(|pair| pair.1.clone())
        .collect::<Vec<_>>();
    let text = replace_words(&text, &dictionary);
    match expand_snippet(&text, &pairs(app, "snippets"), asked) {
        Some(expanded) => (expanded, true, fixes),
        None => (text, false, fixes),
    }
}

/// JSON list of the commands switched off, for the assistant script.
pub fn disabled_commands(app: &AppHandle) -> String {
    read(app, "disabled").map_or_else(|| "[]".into(), |value| value.to_string())
}

/// Whether the island stays on screen as a thin line between uses.
pub fn idle_island_wanted(app: &AppHandle) -> bool {
    read(app, "idle").and_then(|value| value.as_bool()) != Some(false)
}

/// Tidies what was typed for a new command, or names what is wrong with it.
/// `is_dir` is passed in so the rules can be tested without a disk.
pub fn check_target(
    kind: &str,
    target: &str,
    is_dir: impl Fn(&str) -> bool,
) -> Result<String, &'static str> {
    // Explorer's "Copy as path" adds quotes.
    let target = target.trim().trim_matches('"').trim();
    let has = |prefix: &str| target.to_lowercase().starts_with(prefix);
    match kind {
        "shortcuts" if target.is_empty() || target.contains(char::is_whitespace) => Err("url"),
        "shortcuts" if has("https://") || has("http://") => Ok(target.to_string()),
        "shortcuts" if target.contains('.') && !target.contains(':') => {
            Ok(format!("https://{target}"))
        }
        "shortcuts" => Err("url"),
        // Folders only, so the list can never be used to run a file.
        "folders" if has("shell:") || is_dir(target) => Ok(target.to_string()),
        "folders" => Err("folder"),
        "playlists" if has("spotify:") || has("https://open.spotify.com/") => {
            Ok(target.to_string())
        }
        "playlists" => Err("spotify"),
        _ => Err("kind"),
    }
}

/// Lowercase letters and digits only, one space between words.
fn normalize(text: &str) -> String {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_lowercase)
        .collect::<Vec<_>>()
        .join(" ")
}

/// Words people put around a request: "Lilo, coba study mode dong".
const FILLERS: &[&str] = &[
    "buka", "bukain", "coba", "tolong", "dong", "ya", "deh", "aktifin", "nyalain", "jalanin",
    "mulai", "masuk",
];

fn without_fillers(said: &str) -> String {
    let mut words: Vec<&str> = said.split(' ').collect();
    while words.first().is_some_and(|word| FILLERS.contains(word)) {
        words.remove(0);
    }
    while words.last().is_some_and(|word| FILLERS.contains(word)) {
        words.pop();
    }
    words.join(" ")
}

/// A snippet replaces the whole utterance, keeping a leading call to Lilo.
/// `asked` is set by the shortcut that always goes to Lilo. A request to Lilo
/// may have small words around the phrase; dictation must match exactly.
fn expand_snippet(text: &str, snippets: &[(String, String)], asked: bool) -> Option<String> {
    let said = normalize(text);
    let (name, rest) = match said.find("lilo ") {
        Some(at) if at == 0 || said[..at].split_whitespace().count() == 1 => {
            ("Lilo, ", &said[at + "lilo ".len()..])
        }
        _ => ("", said.as_str()),
    };
    let find = |said: &str| {
        snippets
            .iter()
            .find(|(phrase, _)| !phrase.trim().is_empty() && normalize(phrase) == said)
    };
    find(rest)
        .or_else(|| {
            (asked || !name.is_empty())
                .then(|| without_fillers(rest))
                .and_then(|bare| find(&bare))
        })
        .map(|(_, action)| format!("{name}{action}"))
}

/// Replaces whole words or phrases, ignoring case.
fn replace_words(text: &str, dictionary: &[(String, String)]) -> String {
    let mut chars: Vec<char> = text.chars().collect();
    let lower = |c: char| c.to_lowercase().next().unwrap_or(c);
    for (heard, correct) in dictionary {
        let needle: Vec<char> = heard.trim().chars().map(lower).collect();
        if needle.is_empty() {
            continue;
        }
        let mut at = 0;
        while at + needle.len() <= chars.len() {
            let end = at + needle.len();
            let whole = (at == 0 || !chars[at - 1].is_alphanumeric())
                && chars.get(end).is_none_or(|c| !c.is_alphanumeric());
            if whole
                && chars[at..end]
                    .iter()
                    .map(|&c| lower(c))
                    .eq(needle.iter().copied())
            {
                let correct: Vec<char> = correct.chars().collect();
                let length = correct.len();
                chars.splice(at..end, correct);
                at += length.max(1);
            } else {
                at += 1;
            }
        }
    }
    chars.into_iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(items: &[(&str, &str)]) -> Vec<(String, String)> {
        items
            .iter()
            .map(|(a, b)| (a.to_string(), b.to_string()))
            .collect()
    }

    #[test]
    fn new_commands_are_checked() {
        let none = |_: &str| false;
        assert_eq!(
            check_target("shortcuts", "github.com/x", none),
            Ok("https://github.com/x".to_string())
        );
        assert_eq!(
            check_target("shortcuts", "file:///c:/x.exe", none),
            Err("url")
        );
        assert_eq!(check_target("folders", "C:\\x.exe", none), Err("folder"));
        assert_eq!(
            check_target("folders", "\"D:\\Kuliah\"", |p| p == "D:\\Kuliah"),
            Ok("D:\\Kuliah".to_string())
        );
        assert_eq!(
            check_target("playlists", "youtube.com", none),
            Err("spotify")
        );
    }

    #[test]
    fn dictionary_replaces_whole_words_only() {
        let words = list(&[("spot a fly", "Spotify"), ("i p b", "IPB")]);
        assert_eq!(
            replace_words("Open Spot a Fly, kelas i p b.", &words),
            "Open Spotify, kelas IPB."
        );
        assert_eq!(replace_words("spot a flyer", &words), "spot a flyer");
    }

    #[test]
    fn snippet_replaces_the_whole_utterance() {
        let snippets = list(&[("mode belajar", "buka kelas IPB dan Spotify")]);
        assert_eq!(
            expand_snippet("Lilo, mode belajar.", &snippets, false).as_deref(),
            Some("Lilo, buka kelas IPB dan Spotify")
        );
        assert_eq!(
            expand_snippet("Mode belajar", &snippets, false).as_deref(),
            Some("buka kelas IPB dan Spotify")
        );
        assert_eq!(
            expand_snippet("gimana mode belajar", &snippets, false),
            None
        );
        assert_eq!(
            expand_snippet("Lilo, coba mode belajar dong.", &snippets, false).as_deref(),
            Some("Lilo, buka kelas IPB dan Spotify")
        );
        assert_eq!(
            expand_snippet("coba mode belajar", &snippets, true).as_deref(),
            Some("buka kelas IPB dan Spotify")
        );
        // Dictation is left alone.
        assert_eq!(expand_snippet("coba mode belajar", &snippets, false), None);
    }
}
