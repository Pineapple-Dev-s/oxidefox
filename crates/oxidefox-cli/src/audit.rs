//! Audit log of sensitive launcher calls.
//!
//! Every call to a method that changes protection, keys, agents, profiles,
//! backups or the installed version is appended to `audit.log` in the data
//! folder, as `<local time>  <method>  ok|error <code>`. Parameters are never
//! written (they can hold an API key or a page), so the log says *what* was
//! asked and whether it worked, not with what. The file is kept under
//! [`MAX_BYTES`]: when it grows past that, it becomes `audit.1.log` and a new
//! one starts. `oxidefox audit` prints it.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

/// The log's file name, in the data folder.
pub const FILE: &str = "audit.log";
/// The previous log, after a rotation.
pub const PREVIOUS: &str = "audit.1.log";
/// Size at which the log rotates.
pub const MAX_BYTES: u64 = 256 * 1024;

/// Methods worth a line: they change protection, secrets, agents, profiles,
/// backups or the installed version.
pub const SENSITIVE: &[&str] = &[
    "browser.config.set",
    "browser.config.reset",
    "browser.default.set",
    "browser.agent.unblock",
    "browser.agent.log.clear",
    "browser.ai.key.set",
    "browser.ai.key.clear",
    "browser.ai.allow",
    "browser.backup.request",
    "browser.update.start",
    "browser.update.cancel",
    "browser.users.create",
    "browser.users.remove",
    "browser.users.duplicate",
    "browser.tor.open",
];

/// Whether `method` is audited.
pub fn is_sensitive(method: &str) -> bool {
    SENSITIVE.contains(&method)
}

/// The line for one call.
pub fn line(stamp: &str, method: &str, error: Option<i64>) -> String {
    match error {
        None => format!("{stamp}  {method}  ok\n"),
        Some(code) => format!("{stamp}  {method}  error {code}\n"),
    }
}

/// Append one call to `dir/audit.log`, rotating it when too large. Failures
/// are ignored: auditing never breaks the call itself.
pub fn record(dir: &Path, method: &str, error: Option<i64>) {
    let path = dir.join(FILE);
    if fs::metadata(&path).map_or(false, |m| m.len() >= MAX_BYTES) {
        let _ = fs::rename(&path, dir.join(PREVIOUS));
    }
    let stamp = crate::resilience::now_stamp();
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = file.write_all(line(&stamp, method, error).as_bytes());
    }
}

/// The last `limit` lines, oldest first (the previous file included when the
/// current one is shorter).
pub fn read(dir: &Path, limit: usize) -> Vec<String> {
    let lines_of = |path: PathBuf| -> Vec<String> {
        fs::read_to_string(path)
            .unwrap_or_default()
            .lines()
            .filter(|l| !l.trim().is_empty())
            .map(str::to_string)
            .collect()
    };
    let mut all = lines_of(dir.join(PREVIOUS));
    all.extend(lines_of(dir.join(FILE)));
    let skip = all.len().saturating_sub(limit);
    all.into_iter().skip(skip).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sensitive_calls_are_written_without_their_parameters_and_rotate() {
        let dir = std::env::temp_dir().join(format!("oxidefox-audit-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        assert!(is_sensitive("browser.ai.key.set"));
        assert!(!is_sensitive("browser.config.get"));
        assert_eq!(line("t", "m", Some(-32012)), "t  m  error -32012\n");
        record(&dir, "browser.ai.key.set", None);
        record(&dir, "browser.config.set", Some(-32010));
        let lines = read(&dir, 10);
        assert_eq!(lines.len(), 2);
        assert!(
            lines[0].ends_with("  browser.ai.key.set  ok"),
            "{}",
            lines[0]
        );
        assert!(lines[1].ends_with("  browser.config.set  error -32010"));
        assert_eq!(read(&dir, 1).len(), 1);
        fs::write(dir.join(FILE), "x".repeat(MAX_BYTES as usize)).unwrap();
        record(&dir, "browser.update.start", None);
        assert!(dir.join(PREVIOUS).is_file());
        assert_eq!(
            fs::read_to_string(dir.join(FILE)).unwrap().lines().count(),
            1
        );
        let _ = fs::remove_dir_all(&dir);
    }
}
