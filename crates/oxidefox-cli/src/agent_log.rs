//! # Agent action log
//!
//! Every action an AI agent asks for through the daemon can be recorded in
//! `agent-log.jsonl`, next to `config.json`: one JSON object per line, on
//! this PC only. The file is bounded: past [`MAX_BYTES`] it becomes
//! `agent-log.1.jsonl` (the previous one is dropped), so the log never holds
//! more than about twice that size.
//!
//! What is kept: the time, the action (`click`, `type`…), the tab, the
//! target, the status (`applied`, `confirm_secret`…), the origin and the
//! agent's name. What is never kept: typed text (only its length), which
//! could hold a password or a key.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use oxidefox_protocol::json::Json;

/// The current log file.
pub const FILE: &str = "agent-log.jsonl";
/// The previous log file, after a rotation.
pub const PREVIOUS: &str = "agent-log.1.jsonl";
/// Size at which the log rotates.
pub const MAX_BYTES: u64 = 512 * 1024;
/// Entries returned by [`read`] when no limit is given, and the most.
pub const DEFAULT_LIMIT: usize = 100;
pub const MAX_LIMIT: usize = 2_000;
/// Longest kept string field, in characters.
const MAX_FIELD_CHARS: usize = 200;

/// String fields copied from an entry, when present.
const STRING_FIELDS: [&str; 6] = ["action", "target", "status", "reason", "origin", "agent"];

fn clip(text: &str) -> String {
    text.chars().take(MAX_FIELD_CHARS).collect()
}

/// The entry as stored: known fields only, strings clipped, the typed text
/// replaced by its length, and the time added. Errors when `action` is
/// missing.
pub fn sanitize(entry: &Json, now_ms: u64) -> Result<Json, String> {
    let mut pairs = vec![("time", Json::Number(now_ms as f64))];
    for key in STRING_FIELDS {
        match entry.get(key) {
            None | Some(Json::Null) => {}
            Some(Json::String(s)) => pairs.push((key, Json::String(clip(s)))),
            Some(_) => return Err(format!("{key} must be a string")),
        }
    }
    if !pairs.iter().any(|(k, _)| *k == "action") {
        return Err("action must be a string".into());
    }
    match entry.get("tab") {
        None | Some(Json::Null) => {}
        Some(Json::Number(n)) if n.is_finite() && *n >= 0.0 => {
            pairs.push(("tab", Json::Number(n.trunc())))
        }
        Some(_) => return Err("tab must be a non-negative number".into()),
    }
    if let Some(Json::String(text)) = entry.get("text") {
        pairs.push(("textLength", Json::Number(text.chars().count() as f64)));
    }
    Ok(Json::obj(pairs))
}

/// Milliseconds since the Unix epoch.
pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Append one sanitized entry to the log in `dir`, rotating it first when
/// it reached [`MAX_BYTES`]. Returns the stored entry.
pub fn append(dir: &Path, entry: &Json, now_ms: u64) -> Result<Json, String> {
    let stored = sanitize(entry, now_ms)?;
    fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let path = dir.join(FILE);
    if fs::metadata(&path).map(|m| m.len()).unwrap_or(0) >= MAX_BYTES {
        fs::rename(&path, dir.join(PREVIOUS)).map_err(|e| format!("{}: {e}", path.display()))?;
    }
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .map_err(|e| format!("{}: {e}", path.display()))?;
    writeln!(file, "{stored}").map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(stored)
}

fn lines_of(path: PathBuf) -> Vec<Json> {
    fs::read_to_string(path)
        .unwrap_or_default()
        .lines()
        .filter_map(|line| Json::parse(line).ok())
        .collect()
}

/// The newest `limit` entries of the log in `dir`, newest first.
pub fn read(dir: &Path, limit: usize) -> Vec<Json> {
    let mut entries = lines_of(dir.join(PREVIOUS));
    entries.extend(lines_of(dir.join(FILE)));
    entries
        .into_iter()
        .rev()
        .take(limit.min(MAX_LIMIT))
        .collect()
}

/// Delete the log in `dir`. Returns how many entries were removed.
pub fn clear(dir: &Path) -> usize {
    let count = read(dir, usize::MAX).len();
    let _ = fs::remove_file(dir.join(FILE));
    let _ = fs::remove_file(dir.join(PREVIOUS));
    count
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("oxidefox-agentlog-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    fn entry(json: &str) -> Json {
        Json::parse(json).unwrap()
    }

    #[test]
    fn typed_text_is_never_stored() {
        let stored = sanitize(
            &entry(r#"{"action":"type","target":"n3","text":"hunter2","tab":4,"secret":"x"}"#),
            7,
        )
        .unwrap();
        let text = stored.to_string();
        assert!(!text.contains("hunter2") && !text.contains("secret"));
        assert_eq!(stored["textLength"], Json::Number(7.0));
        assert_eq!(stored["tab"], Json::Number(4.0));
        assert_eq!(stored["time"], Json::Number(7.0));
        assert!(sanitize(&entry(r#"{"target":"n1"}"#), 0).is_err());
        assert!(sanitize(&entry(r#"{"action":3}"#), 0).is_err());
        assert!(sanitize(&entry(r#"{"action":"click","tab":-1}"#), 0).is_err());
    }

    #[test]
    fn entries_come_back_newest_first_and_clear_empties_the_log() {
        let dir = temp("order");
        for i in 0..5 {
            append(
                &dir,
                &entry(&format!(r#"{{"action":"click","target":"n{i}"}}"#)),
                i,
            )
            .unwrap();
        }
        let got = read(&dir, 3);
        assert_eq!(got.len(), 3);
        assert_eq!(got[0]["target"], Json::String("n4".into()));
        assert_eq!(clear(&dir), 5);
        assert!(read(&dir, 10).is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_log_rotates_and_stays_bounded() {
        let dir = temp("rotate");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(FILE), "x".repeat(MAX_BYTES as usize)).unwrap();
        append(&dir, &entry(r#"{"action":"read"}"#), 1).unwrap();
        assert!(fs::metadata(dir.join(PREVIOUS)).unwrap().len() >= MAX_BYTES);
        assert!(fs::metadata(dir.join(FILE)).unwrap().len() < 200);
        // Unparsable lines (the filler) are skipped.
        assert_eq!(read(&dir, 10).len(), 1);
        let _ = fs::remove_dir_all(&dir);
    }
}
