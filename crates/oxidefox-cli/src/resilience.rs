//! Keeping OxideFox usable when something goes wrong.
//!
//! - [`CrashGuard`]: counts engine crashes at start-up. After
//!   [`SAFE_MODE_AFTER`] quick crashes in a row, the launcher starts the
//!   engine in *safe mode* (no extra prefs from `config.json`, no
//!   `user-overrides.js`), the usual culprits when a hand-edited setting
//!   breaks Gecko. One healthy normal session resets the count; a healthy
//!   safe-mode session proves nothing about the left-out prefs, so the next
//!   start-up crash goes straight back to safe mode.
//! - [`is_engine_crash`] and [`allow_crash_restart`]: an engine that
//!   crashes mid-session is started again (session restore reopens the
//!   tabs), at most [`CRASH_RESTARTS`] times in [`CRASH_RESTART_WINDOW`].
//! - [`rotate_logs`] and [`timestamp`]: the GUI launcher keeps the last few
//!   `launch.log` files, with a time on every line, for bug reports.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// Quick crashes in a row before the next start uses safe mode.
pub const SAFE_MODE_AFTER: u32 = 2;
/// A non-zero exit sooner than this after start counts as a start-up crash.
pub const QUICK_CRASH: Duration = Duration::from_secs(30);

/// Whether an engine exit looks like a start-up crash.
pub fn is_quick_crash(code: i32, ran_for: Duration) -> bool {
    code != 0 && ran_for < QUICK_CRASH
}

/// Exit codes of an engine that crashed (rather than closed or was ended):
/// Windows exception codes, and 128 + a crash signal elsewhere.
const CRASH_CODES: &[u32] = &[
    0xC000_0005, // access violation
    0xC000_0409, // stack buffer overrun / fail-fast
    0xC000_00FD, // stack overflow
    0xC000_001D, // illegal instruction
    0xC000_0374, // heap corruption
    0x8000_0003, // breakpoint (MOZ_CRASH)
];

/// Crash signals: SIGILL, SIGABRT, SIGBUS, SIGFPE, SIGSEGV.
pub const CRASH_SIGNALS: &[i32] = &[4, 6, 7, 8, 11];

/// Whether an engine exit code means it crashed (worth restarting).
/// Unix signals arrive as `128 + signal` (see `launch.rs`).
pub fn is_engine_crash(code: i32) -> bool {
    CRASH_CODES.contains(&(code as u32)) || CRASH_SIGNALS.iter().any(|s| code == 128 + s)
}

/// At most this many automatic restarts after a crash…
pub const CRASH_RESTARTS: usize = 2;
/// …within this window; beyond, the launcher stops and logs why.
pub const CRASH_RESTART_WINDOW: Duration = Duration::from_secs(600);

/// Whether another automatic restart is allowed at `now`, given the times of
/// the previous ones (kept and updated in `history`).
pub fn allow_crash_restart(history: &mut Vec<std::time::Instant>, now: std::time::Instant) -> bool {
    history.retain(|t| now.duration_since(*t) < CRASH_RESTART_WINDOW);
    if history.len() >= CRASH_RESTARTS {
        return false;
    }
    history.push(now);
    true
}

/// Persistent start-up crash counter (`crash-guard.txt` in the data folder).
#[derive(Clone, Debug)]
pub struct CrashGuard {
    path: PathBuf,
}

impl CrashGuard {
    /// The guard stored in `data_dir`.
    pub fn new(data_dir: &Path) -> CrashGuard {
        CrashGuard {
            path: data_dir.join("crash-guard.txt"),
        }
    }

    /// Quick crashes recorded in a row.
    pub fn failures(&self) -> u32 {
        fs::read_to_string(&self.path)
            .ok()
            .and_then(|text| text.split_whitespace().next()?.parse().ok())
            .unwrap_or(0)
    }

    /// Whether the next start should use safe mode.
    pub fn safe_mode(&self) -> bool {
        self.failures() >= SAFE_MODE_AFTER
    }

    /// Forget the recorded crashes (`oxidefox doctor --fix`).
    pub fn reset(&self) {
        let _ = fs::remove_file(&self.path);
    }

    /// Record how a session ended (`safe_mode`: whether it ran in safe
    /// mode); returns the new count.
    pub fn record(&self, code: i32, ran_for: Duration, safe_mode: bool) -> u32 {
        let failures = if is_quick_crash(code, ran_for) {
            self.failures().saturating_add(1)
        } else if safe_mode {
            SAFE_MODE_AFTER - 1
        } else {
            0
        };
        if failures == 0 {
            let _ = fs::remove_file(&self.path);
        } else {
            if let Some(dir) = self.path.parent() {
                let _ = fs::create_dir_all(dir);
            }
            let _ = fs::write(&self.path, format!("{failures} {}\n", unix_now().as_secs()));
        }
        failures
    }
}

fn unix_now() -> Duration {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
}

/// Shift `launch.log` → `launch.1.log` → … keeping `keep` old files.
pub fn rotate_logs(path: &Path, keep: usize) {
    let numbered = |n: usize| -> PathBuf {
        let stem = path
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        let name = match path.extension() {
            Some(ext) => format!("{stem}.{n}.{}", ext.to_string_lossy()),
            None => format!("{stem}.{n}"),
        };
        path.with_file_name(name)
    };
    if keep == 0 || !path.exists() {
        return;
    }
    let _ = fs::remove_file(numbered(keep));
    for n in (1..keep).rev() {
        let _ = fs::rename(numbered(n), numbered(n + 1));
    }
    let _ = fs::rename(path, numbered(1));
}

/// `YYYY-MM-DD HH:MM:SS` (UTC) for `since_epoch`.
pub fn timestamp(since_epoch: Duration) -> String {
    let secs = since_epoch.as_secs();
    let (days, rem) = (secs / 86_400, secs % 86_400);
    let (y, m, d) = civil_from_days(days as i64);
    format!(
        "{y:04}-{m:02}-{d:02} {:02}:{:02}:{:02}",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}

/// The current UTC time, formatted by [`timestamp`].
pub fn now_stamp() -> String {
    timestamp(unix_now())
}

/// Days since 1970-01-01 → (year, month, day), proleptic Gregorian
/// (Howard Hinnant's algorithm).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = yoe + era * 400 + i64::from(m <= 2);
    (y, m, d)
}

/// Below this much free space `doctor` warns (and below a fifth of it,
/// fails); the start page warns too.
pub const LOW_DISK_BYTES: u64 = 1 << 30;

/// Free bytes on the disk holding `dir`, asked to the system's own tool
/// (`df` on Unix, `dir` on Windows) since std has no such call.
pub fn free_space(dir: &Path) -> Option<u64> {
    let probe = dir.ancestors().find(|a| a.exists())?.to_path_buf();
    let output = if cfg!(windows) {
        let mut command = std::process::Command::new("cmd");
        command.args(["/C", "dir", "/-C"]).arg(&probe);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        command.output().ok()?
    } else {
        std::process::Command::new("df")
            .args(["-Pk"])
            .arg(&probe)
            .output()
            .ok()?
    };
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    if cfg!(windows) {
        parse_dir_free(&text)
    } else {
        parse_df_free(&text)
    }
}

/// Free bytes from `df -Pk` (POSIX format: the fourth column, in KiB).
pub fn parse_df_free(text: &str) -> Option<u64> {
    let line = text.lines().nth(1)?;
    let kib: u64 = line.split_whitespace().nth(3)?.parse().ok()?;
    Some(kib * 1024)
}

/// Free bytes from Windows `dir /-C`: the last number of the last line,
/// whatever the language ("1 Dir(s) 123 bytes free", "1 Rép(s) 123 octets
/// libres").
pub fn parse_dir_free(text: &str) -> Option<u64> {
    let line = text.lines().rev().find(|l| !l.trim().is_empty())?;
    line.split(|c: char| !c.is_ascii_digit())
        .rfind(|t| !t.is_empty())?
        .parse()
        .ok()
}

/// A log line made safe to paste in a public bug report: the home folder
/// becomes `~`, the account name `<user>`, an e-mail address `<email>`, a
/// URL keeps its site but loses its path and query (`https://site/…`), and
/// the value after `token`, `key`, `password`, `secret` or `auth` (with `=`
/// or `:`) becomes `<hidden>`.
pub fn redact_line(line: &str, home: &str, user: &str) -> String {
    let mut text = line.to_string();
    if home.len() > 1 {
        text = text.replace(home, "~");
        // The same folder with the other separator (Windows logs mix them).
        text = text.replace(&home.replace('\\', "/"), "~");
    }
    let words: Vec<String> = text.split(' ').map(|w| redact_word(w, user)).collect();
    words.join(" ")
}

/// [`redact_line`] for one space-separated word.
fn redact_word(word: &str, user: &str) -> String {
    let lower = word.to_ascii_lowercase();
    // URLs: the site only.
    for scheme in ["https://", "http://", "ftp://", "file://"] {
        if let Some(at) = lower.find(scheme) {
            let rest = &word[at + scheme.len()..];
            let host_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
            let host = rest[..host_end].rsplit('@').next().unwrap_or("");
            let tail = if host_end < rest.len() { "/…" } else { "" };
            return format!("{}{scheme}{host}{tail}", &word[..at]);
        }
    }
    // Secrets: `token=…`, `password:…`.
    for secret in ["token", "key", "password", "passwd", "secret", "auth"] {
        if let Some(at) = lower.find(secret) {
            let after = at + secret.len();
            if let Some(sep) = word[after..].find(['=', ':']).map(|i| after + i) {
                if word[after..sep]
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '_')
                    && sep + 1 < word.len()
                {
                    return format!("{}<hidden>", &word[..=sep]);
                }
            }
        }
    }
    // E-mail addresses.
    if let Some(at) = word.find('@') {
        let (name, domain) = (&word[..at], &word[at + 1..]);
        if !name.is_empty() && domain.contains('.') && !domain.starts_with('.') {
            // After the last character that cannot be in an address; its
            // own width, not 1, or a "«" or an emoji before the name cut
            // inside a character and panicked (`doctor --report`).
            let start = name
                .char_indices()
                .rfind(|&(_, c)| !(c.is_alphanumeric() || "._%+-".contains(c)))
                .map_or(0, |(i, c)| i + c.len_utf8());
            if start < at {
                let end = domain
                    .find(|c: char| !(c.is_alphanumeric() || ".-".contains(c)))
                    .unwrap_or(domain.len());
                return format!("{}<email>{}", &word[..start], &domain[end..]);
            }
        }
    }
    // The account name, as a whole word or a path segment.
    if user.len() >= 2 {
        let parts: Vec<&str> = word.split(['/', '\\']).collect();
        if parts.iter().any(|p| p.eq_ignore_ascii_case(user)) {
            let mut out = String::new();
            let mut rest = word;
            for part in parts {
                out.push_str(if part.eq_ignore_ascii_case(user) {
                    "<user>"
                } else {
                    part
                });
                rest = &rest[part.len()..];
                if let Some(sep) = rest.chars().next() {
                    out.push(sep);
                    rest = &rest[sep.len_utf8()..];
                }
            }
            return out;
        }
    }
    word.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redaction_survives_any_character_around_an_address() {
        let r = |line: &str| redact_line(line, "/home/zoé", "zoé");
        assert_eq!(r("mail «bob@example.com»"), "mail «<email>»");
        assert_eq!(r("🦊bob@example.com"), "🦊<email>");
        assert_eq!(r("→@x.fr"), "→@x.fr");
        assert_eq!(r("/home/zoé/a.log"), "~/a.log");
        for line in [
            "@",
            "a@",
            "@.",
            "é@é.é",
            "«@»",
            "https://",
            "https://é@",
            "token=",
            "ftp://🦊/",
            "\\zoé\\",
        ] {
            let _ = r(line);
        }
    }

    #[test]
    fn report_lines_are_redacted_before_they_can_be_pasted() {
        let home = "C:\\Users\\Marie";
        let r = |line: &str| redact_line(line, home, "Marie");
        assert_eq!(
            r("profile C:\\Users\\Marie\\AppData\\Local\\OxideFox\\profile"),
            "profile ~\\AppData\\Local\\OxideFox\\profile"
        );
        assert_eq!(r("log C:/Users/Marie/x.log"), "log ~/x.log");
        assert_eq!(
            r("copy at D:\\Marie\\OxideFox"),
            "copy at D:\\<user>\\OxideFox"
        );
        assert_eq!(
            r("opened https://mail.example.com/inbox?id=42#m and http://user:pw@intranet.local"),
            "opened https://mail.example.com/… and http://intranet.local"
        );
        assert_eq!(r("(https://site.example)"), "(https://site.example)");
        assert_eq!(r("from marie.dupont+news@orange.fr,"), "from <email>,");
        assert_eq!(
            r("api_key=sk-abc123 token:xyz password=hunter2"),
            "api_key=<hidden> token:<hidden> password=<hidden>"
        );
        assert_eq!(
            r("keyboard layout fr"),
            "keyboard layout fr",
            "words that only contain a secret's name"
        );
        assert_eq!(
            r("16:42:07 engine started, 3 processes"),
            "16:42:07 engine started, 3 processes"
        );
        assert_eq!(
            redact_line("as Marie", "", ""),
            "as Marie",
            "nothing known to hide"
        );
    }

    #[test]
    fn crashes_are_told_apart_from_normal_exits_and_restarts_are_capped() {
        assert!(is_engine_crash(0xC000_0005_u32 as i32));
        assert!(is_engine_crash(128 + 11));
        assert!(is_engine_crash(128 + 6));
        // Closed normally, ended from the task manager, or SIGTERM/SIGKILL.
        for code in [0, 1, 128 + 15, 128 + 9] {
            assert!(!is_engine_crash(code), "{code}");
        }
        let start = std::time::Instant::now();
        let mut history = Vec::new();
        assert!(allow_crash_restart(&mut history, start));
        assert!(allow_crash_restart(
            &mut history,
            start + Duration::from_secs(60)
        ));
        assert!(!allow_crash_restart(
            &mut history,
            start + Duration::from_secs(120)
        ));
        // Ten minutes after the first one, a restart is allowed again.
        assert!(allow_crash_restart(
            &mut history,
            start + Duration::from_secs(601)
        ));
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("oxidefox-resilience-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn two_quick_crashes_switch_to_safe_mode_and_a_good_session_resets() {
        let dir = temp_dir("guard");
        let guard = CrashGuard::new(&dir);
        assert!(!guard.safe_mode());
        assert_eq!(guard.record(1, Duration::from_secs(2), false), 1);
        assert!(!guard.safe_mode());
        // A crash after a long session is not a start-up crash.
        assert_eq!(guard.record(3, Duration::from_secs(600), false), 0);
        guard.record(1, Duration::from_secs(1), false);
        guard.record(-1073741819, Duration::from_secs(5), false);
        assert!(guard.safe_mode());
        // A clean safe-mode session: one more crash means safe mode again.
        assert_eq!(
            guard.record(0, Duration::from_secs(1), true),
            SAFE_MODE_AFTER - 1
        );
        guard.record(11, Duration::from_secs(1), false);
        assert!(guard.safe_mode());
        guard.record(0, Duration::from_secs(1), true);
        assert_eq!(guard.record(0, Duration::from_secs(1), false), 0);
        assert!(!guard.safe_mode());
        assert!(!dir.join("crash-guard.txt").exists());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn logs_rotate_and_keep_a_bounded_history() {
        let dir = temp_dir("logs");
        let log = dir.join("launch.log");
        for run in 0..5 {
            rotate_logs(&log, 2);
            fs::write(&log, format!("run {run}")).unwrap();
        }
        assert_eq!(fs::read_to_string(&log).unwrap(), "run 4");
        assert_eq!(
            fs::read_to_string(dir.join("launch.1.log")).unwrap(),
            "run 3"
        );
        assert_eq!(
            fs::read_to_string(dir.join("launch.2.log")).unwrap(),
            "run 2"
        );
        assert!(!dir.join("launch.3.log").exists());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn timestamps_are_utc_calendar_dates() {
        assert_eq!(timestamp(Duration::from_secs(0)), "1970-01-01 00:00:00");
        assert_eq!(
            timestamp(Duration::from_secs(951_782_400)),
            "2000-02-29 00:00:00"
        );
        assert_eq!(
            timestamp(Duration::from_secs(1_796_266_100)),
            "2026-12-03 02:48:20"
        );
    }
}
