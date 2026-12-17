//! The settings history: what changed, when, kept to a few hundred lines.

#[allow(unused_imports)]
use super::*;

/// Lines kept in the settings history ([`history`]).
pub(crate) const HISTORY_LINES: usize = 60;

/// Longest value shown in a history line, in characters.
pub(crate) const HISTORY_VALUE_CHARS: usize = 40;

/// Where [`save`] notes what changed: `config-history.txt` beside the file.
pub fn history_path(path: &Path) -> PathBuf {
    path.with_file_name("config-history.txt")
}

/// The documented keys whose value differs, as `key: old -> new`; a change
/// that lowers a protection ends with ` (less protection)`.
pub fn changes(before: &Config, after: &Config) -> Vec<String> {
    let lowered: Vec<&str> = newly_weakened(before, after)
        .into_iter()
        .map(|(k, _)| k)
        .collect();
    let show = |v: Option<Json>| {
        let text = v.map(|v| v.to_string()).unwrap_or_else(|| "-".into());
        if text.chars().count() > HISTORY_VALUE_CHARS {
            let cut: String = text.chars().take(HISTORY_VALUE_CHARS - 1).collect();
            format!("{cut}…")
        } else {
            text
        }
    };
    KEYS.iter()
        .filter_map(|doc| {
            let (old, new) = (get(before, doc.key), get(after, doc.key));
            (old != new).then(|| {
                let mark = if lowered.contains(&doc.key) {
                    " (less protection)"
                } else {
                    ""
                };
                format!("{}: {} -> {}{mark}", doc.key, show(old), show(new))
            })
        })
        .collect()
}

/// Append `lines`, with the time, to the settings history of the config
/// file at `path`; the oldest lines go beyond [`HISTORY_LINES`]. Best effort.
pub fn record_changes(path: &Path, lines: &[String]) {
    if lines.is_empty() {
        return;
    }
    let file = history_path(path);
    let mut kept: Vec<String> = fs::read_to_string(&file)
        .unwrap_or_default()
        .lines()
        .map(str::to_string)
        .collect();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    let stamp = crate::resilience::timestamp(now);
    kept.extend(
        lines
            .iter()
            .map(|l| format!("{stamp} {}", l.replace(['\r', '\n'], " "))),
    );
    let skip = kept.len().saturating_sub(HISTORY_LINES);
    let _ = fs::write(&file, kept[skip..].join("\n") + "\n");
}

/// The settings history of the config file at `path`, newest first.
pub fn history(path: &Path) -> Vec<String> {
    let text = fs::read_to_string(history_path(path)).unwrap_or_default();
    text.lines().rev().map(str::to_string).collect()
}
