//! Integrity of the bundled engine.
//!
//! The release script lists the engine's executables and libraries with
//! their size and SHA-256 in `gecko/oxidefox-engine.sha256` (lines
//! `<sha256>  <bytes>  <path relative to gecko/>`). At each start the
//! launcher compares sizes only (a few stat calls, no reading); `oxidefox
//! doctor` also compares the SHA-256 of every listed file. A missing or
//! changed file usually means an interrupted extraction, a disk error or an
//! antivirus that quarantined part of the engine; `oxidefox repair`
//! downloads the release again.
//!
//! This detects damage, not a deliberate attacker: someone who can rewrite
//! the engine can rewrite the list too.

use std::fs;
use std::path::Path;

/// The list's file name, inside the engine folder.
pub const SUMS: &str = "oxidefox-engine.sha256";

/// One listed file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    /// Lowercase hex SHA-256.
    pub sha256: String,
    /// Size in bytes.
    pub size: u64,
    /// Path relative to the engine folder, with `/` separators.
    pub path: String,
}

/// The entries of a list; malformed lines and unsafe paths (absolute, or
/// with `..`) are skipped.
pub fn parse(text: &str) -> Vec<Entry> {
    text.lines()
        .filter_map(|line| {
            let mut parts = line.splitn(3, "  ");
            let sha256 = parts.next()?.trim().to_ascii_lowercase();
            let size = parts.next()?.trim().parse().ok()?;
            let path = parts.next()?.trim().to_string();
            let safe = !path.is_empty()
                && !path.starts_with('/')
                && !path.contains('\\')
                && !path.contains(':')
                && path.split('/').all(|p| p != ".." && !p.is_empty());
            (sha256.len() == 64 && sha256.chars().all(|c| c.is_ascii_hexdigit()) && safe)
                .then_some(Entry { sha256, size, path })
        })
        .collect()
}

/// The listed files of `gecko_dir` that are missing or changed (`path:
/// missing`, `path: size`, `path: content`), or `None` when the engine has
/// no list (an installed Firefox, a developer build). `hashes` also compares
/// contents, which reads every listed file.
pub fn check(gecko_dir: &Path, hashes: bool) -> Option<Vec<String>> {
    let text = fs::read_to_string(gecko_dir.join(SUMS)).ok()?;
    let entries = parse(&text);
    let mut problems = Vec::new();
    for entry in &entries {
        let file = gecko_dir.join(&entry.path);
        let Ok(meta) = fs::metadata(&file) else {
            problems.push(format!("{}: missing", entry.path));
            continue;
        };
        if meta.len() != entry.size {
            problems.push(format!("{}: size", entry.path));
        } else if hashes && crate::update::sha256_file(&file).map_or(true, |h| h != entry.sha256) {
            problems.push(format!("{}: content", entry.path));
        }
    }
    if entries.is_empty() {
        problems.push(format!("{SUMS}: empty or unreadable"));
    }
    Some(problems)
}

/// One line for `launch.log` or `doctor` about `problems` (at most three
/// files named).
pub fn summary(problems: &[String]) -> String {
    let shown: Vec<&str> = problems.iter().take(3).map(String::as_str).collect();
    let more = problems.len().saturating_sub(shown.len());
    format!(
        "{} engine file(s) missing or changed ({}{}): an interrupted extraction, a disk error or an antivirus quarantine; run `oxidefox repair` (or extract the release archive again)",
        problems.len(),
        shown.join(", "),
        if more > 0 {
            format!(", and {more} more")
        } else {
            String::new()
        }
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "oxidefox-engine-check-{name}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("lib")).unwrap();
        dir
    }

    #[test]
    fn unsafe_and_malformed_lines_are_skipped() {
        let good = "a".repeat(64);
        let text = format!(
            "{good}  3  lib/xul.dll\n{good}  3  ../evil\n{good}  3  /etc/passwd\n{good}  x  a\nshort  3  a\n{good}  3  C:/x\n"
        );
        let entries = parse(&text);
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].path, "lib/xul.dll");
    }

    #[test]
    fn sizes_are_checked_at_start_and_contents_by_doctor() {
        let dir = temp("check");
        assert_eq!(check(&dir, true), None, "no list: nothing to say");
        fs::write(dir.join("lib/xul.dll"), b"abc").unwrap();
        fs::write(dir.join("firefox.exe"), b"exe").unwrap();
        let abc = crate::update::sha256(b"abc");
        let exe = crate::update::sha256(b"exe");
        fs::write(
            dir.join(SUMS),
            format!("{abc}  3  lib/xul.dll\n{exe}  3  firefox.exe\n{abc}  3  gone.dll\n"),
        )
        .unwrap();
        assert_eq!(check(&dir, false).unwrap(), vec!["gone.dll: missing"]);
        fs::write(dir.join("firefox.exe"), b"EXE").unwrap();
        assert_eq!(
            check(&dir, false).unwrap(),
            vec!["gone.dll: missing"],
            "same size: only the hash sees it"
        );
        assert_eq!(
            check(&dir, true).unwrap(),
            vec!["firefox.exe: content", "gone.dll: missing"]
        );
        fs::write(dir.join("lib/xul.dll"), b"abcd").unwrap();
        let problems = check(&dir, false).unwrap();
        assert_eq!(problems, vec!["lib/xul.dll: size", "gone.dll: missing"]);
        let line = summary(&problems);
        assert!(line.starts_with("2 engine file(s)"), "{line}");
        assert!(line.contains("oxidefox repair") && line.contains("antivirus"));
        fs::write(dir.join(SUMS), "").unwrap();
        assert_eq!(check(&dir, false).unwrap().len(), 1);
        let _ = fs::remove_dir_all(&dir);
    }
}
