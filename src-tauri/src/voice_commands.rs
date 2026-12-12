//! Lilo: speech that starts with the assistant's name goes to the assistant
//! instead of being pasted. Everything else is ordinary dictation.

/// "Lilo" and how speech models tend to mishear it.
const NAMES: &[&str] = &["lilo", "lilu", "lillo", "lilow", "lylo"];

/// Words allowed before the name, e.g. "halo Lilo" or "oke Lilo".
const GREETINGS: &[&str] = &["halo", "hallo", "hai", "hei", "hey", "hi", "oke", "ok"];

/// Whether `text` addresses Lilo. The name has to come first, so a sentence
/// that only mentions Lilo is still dictated.
pub fn calls_lilo(text: &str) -> bool {
    let lowered = text.to_lowercase();
    let mut words = lowered
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .skip_while(|w| GREETINGS.contains(w));
    match words.next() {
        // Sometimes heard as two words.
        Some("li") => words.next() == Some("lo"),
        Some(word) => NAMES.contains(&word),
        None => false,
    }
}

/// Hands `text` to the AI assistant script on stdin and doesn't wait for it.
/// The caller reads the child's stdout for progress (see `lilo.rs`). The script lives in this checkout, so this only works for a local build.
/// `disabled` is a JSON list of the commands the user switched off.
pub fn ask_assistant(text: &str, disabled: &str) -> std::io::Result<std::process::Child> {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let script = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("assistant")
        .join("assistant.py");
    let mut command = Command::new("python");
    command
        .arg(script)
        .arg("--overlay")
        .env("LILO_DISABLED", disabled)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = command.spawn()?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(text.as_bytes())?;
    }
    Ok(child)
}

/// Sends dictated `text` through `assistant/cleanup.py`, which fixes typos and
/// punctuation using an online model. Blocks until the script exits (it gives up
/// on the network after a few seconds). `None` means: paste the original.
pub fn tidy(text: &str) -> Option<String> {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let script = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("assistant")
        .join("cleanup.py");
    let mut command = Command::new("python");
    command
        .arg(script)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = command.spawn().ok()?;
    child.stdin.take()?.write_all(text.as_bytes()).ok()?;
    let output = child.wait_with_output().ok()?;
    if !output.status.success() {
        return None;
    }
    let fixed = String::from_utf8(output.stdout).ok()?;
    let fixed = fixed.trim();
    (!fixed.is_empty()).then(|| fixed.to_string())
}

#[cfg(test)]
mod tests {
    use super::calls_lilo;

    #[test]
    fn hears_its_name() {
        for said in [
            "Lilo, tolong buka YouTube.",
            "lilo buka chat gpt",
            "Halo Lilo, apa kabar?",
            "Oke, Lilu putar lagu",
            "Li lo buka spotify",
            "Lilo.",
        ] {
            assert!(calls_lilo(said), "{said}");
        }
    }

    #[test]
    fn leaves_dictation_alone() {
        for said in [
            "halo nama gue Bagas",
            "kemarin gue cerita soal Lilo",
            "buka chrome",
            "liburan ke mana",
            "li ini apa",
            "halo",
            "",
        ] {
            assert!(!calls_lilo(said), "{said}");
        }
    }
}
