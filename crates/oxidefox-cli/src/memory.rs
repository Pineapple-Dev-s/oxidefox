//! How much memory the running browser uses (`oxidefox memory`, the
//! settings page's About row).
//!
//! Linux counts the engine process that holds the profile lock and all its
//! descendants, by proportional set size (shared pages split between the
//! processes, so the total is not inflated). Windows sums the working set of
//! the engine's processes as `tasklist` reports them (no PowerShell needed).

use std::fs;
use std::path::Path;
use std::process::{Command, Stdio};

/// Memory used by the browser's processes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Usage {
    /// Number of engine processes counted.
    pub processes: usize,
    /// Total bytes.
    pub bytes: u64,
    /// What was measured: `"PSS"`, `"RSS"` or `"working set"`.
    pub measure: &'static str,
}

/// The memory of the browser running on `profile_dir`, whose engine binary
/// is `engine_exe`; `None` when it is not running or cannot be measured.
pub fn browser_usage(profile_dir: &Path, engine_exe: Option<&Path>) -> Option<Usage> {
    if cfg!(windows) {
        let name = engine_exe?.file_name()?.to_string_lossy().into_owned();
        let output = Command::new("tasklist")
            .args(["/fo", "csv", "/nh", "/fi"])
            .arg(format!("imagename eq {name}"))
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()?;
        let usage = parse_tasklist(&String::from_utf8_lossy(&output.stdout));
        return (usage.processes > 0).then_some(usage);
    }
    let pid = lock_pid(profile_dir)?;
    if !Path::new("/proc").join(pid.to_string()).is_dir() {
        return None;
    }
    let mut family = vec![pid];
    let parents: Vec<(u32, u32)> = fs::read_dir("/proc")
        .ok()?
        .flatten()
        .filter_map(|e| e.file_name().to_str()?.parse::<u32>().ok())
        .filter_map(|p| {
            let stat = fs::read_to_string(format!("/proc/{p}/stat")).ok()?;
            Some((p, parent_from_stat(&stat)?))
        })
        .collect();
    // Children may have children (the GPU and socket processes do not, but
    // a forkserver does): grow the family until it stops changing.
    loop {
        let before = family.len();
        for (p, parent) in &parents {
            if family.contains(parent) && !family.contains(p) {
                family.push(*p);
            }
        }
        if family.len() == before {
            break;
        }
    }
    let mut measure = "PSS";
    let bytes = family
        .iter()
        .map(
            |p| match fs::read_to_string(format!("/proc/{p}/smaps_rollup")) {
                Ok(text) => kib_field(&text, "Pss:") * 1024,
                Err(_) => {
                    measure = "RSS";
                    fs::read_to_string(format!("/proc/{p}/statm"))
                        .ok()
                        .and_then(|s| s.split_whitespace().nth(1)?.parse::<u64>().ok())
                        .unwrap_or(0)
                        * 4096
                }
            },
        )
        .sum();
    Some(Usage {
        processes: family.len(),
        bytes,
        measure,
    })
}

/// The engine's process id from the profile's `lock` symlink
/// (`<ip>:+<pid>`, Linux and macOS).
fn lock_pid(profile_dir: &Path) -> Option<u32> {
    let target = fs::read_link(profile_dir.join("lock")).ok()?;
    target.to_string_lossy().rsplit_once('+')?.1.parse().ok()
}

/// The parent id in a `/proc/<pid>/stat` line (the field after the
/// parenthesised name, which may itself contain spaces or parentheses).
fn parent_from_stat(stat: &str) -> Option<u32> {
    let rest = &stat[stat.rfind(')')? + 1..];
    rest.split_whitespace().nth(1)?.parse().ok()
}

/// The value in KiB of `field` in a `smaps_rollup`-style text.
fn kib_field(text: &str, field: &str) -> u64 {
    text.lines()
        .find_map(|l| l.strip_prefix(field))
        .and_then(|v| v.split_whitespace().next()?.parse().ok())
        .unwrap_or(0)
}

/// Sum the `tasklist /fo csv /nh` output: the last column is the working
/// set, written with the locale's digit grouping (`"123,456 K"`,
/// `"123 456 Ko"`).
pub fn parse_tasklist(csv: &str) -> Usage {
    let mut usage = Usage {
        processes: 0,
        bytes: 0,
        measure: "working set",
    };
    for line in csv.lines().filter(|l| l.starts_with('"')) {
        let Some(last) = line.trim_end().rsplit("\",\"").next() else {
            continue;
        };
        let digits: String = last.chars().filter(char::is_ascii_digit).collect();
        if let Ok(kib) = digits.parse::<u64>() {
            usage.processes += 1;
            usage.bytes += kib * 1024;
        }
    }
    usage
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tasklist_output_in_any_locale() {
        let csv = "\"firefox.exe\",\"4120\",\"Console\",\"1\",\"312,480 K\"\r\n\
                   \"firefox.exe\",\"5188\",\"Console\",\"1\",\"98\u{a0}304 Ko\"\r\n\
                   INFO: No tasks are running which match the specified criteria.\r\n";
        let usage = parse_tasklist(csv);
        assert_eq!(usage.processes, 2);
        assert_eq!(usage.bytes, (312_480 + 98_304) * 1024);
    }

    #[test]
    fn proc_fields_are_read_safely() {
        assert_eq!(parent_from_stat("42 (Web Content) S 7 42 42 0"), Some(7));
        assert_eq!(parent_from_stat("9 (a) b) R 1 9"), Some(1));
        assert_eq!(parent_from_stat("garbage"), None);
        assert_eq!(kib_field("Rss: 900 kB\nPss:   512 kB\n", "Pss:"), 512);
        assert_eq!(kib_field("", "Pss:"), 0);
    }

    #[test]
    fn this_process_tree_can_be_measured() {
        if !Path::new("/proc/self/smaps_rollup").exists() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("oxidefox-mem-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(
            format!("127.0.0.1:+{}", std::process::id()),
            dir.join("lock"),
        )
        .unwrap();
        let usage = browser_usage(&dir, None).unwrap();
        assert!(usage.processes >= 1 && usage.bytes > 0, "{usage:?}");
        let _ = fs::remove_dir_all(&dir);
    }
}
