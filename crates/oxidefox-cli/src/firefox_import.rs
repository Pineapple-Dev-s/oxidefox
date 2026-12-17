//! Import the data of an existing Firefox profile into an OxideFox profile.
//!
//! OxideFox runs Gecko, so a Firefox profile's databases are already in the
//! right format: importing is copying the user-data files (bookmarks and
//! history, passwords and their key, cookies, form history, site
//! permissions, certificates) while both browsers are closed. Caches,
//! extensions, preferences and the session are left behind on purpose: the
//! hardened OxideFox preferences must win, and a foreign session could
//! reopen dozens of tabs.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// Files copied from the Firefox profile, with what they hold.
pub const FILES: &[(&str, &str)] = &[
    ("places.sqlite", "bookmarks and history"),
    ("favicons.sqlite", "site icons"),
    ("logins.json", "saved passwords"),
    ("logins-backup.json", "saved passwords (backup copy)"),
    ("key4.db", "the key that decrypts the passwords"),
    ("cert9.db", "certificate exceptions"),
    ("cookies.sqlite", "cookies (stay signed in)"),
    ("formhistory.sqlite", "form and search-bar history"),
    ("permissions.sqlite", "site permissions"),
    ("content-prefs.sqlite", "per-site zoom"),
    ("handlers.json", "what opens which file type"),
];

/// SQLite journals that belong with a database file.
const JOURNALS: &[&str] = &["-wal", "-shm"];

/// One Firefox profile found in `profiles.ini`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FirefoxProfile {
    /// The profile's name in the Firefox profile manager.
    pub name: String,
    /// Its folder.
    pub path: PathBuf,
    /// Whether Firefox opens it by default.
    pub default: bool,
}

/// Folders that may hold a Firefox `profiles.ini`, most likely first.
pub fn firefox_roots(env_var: &dyn Fn(&str) -> Option<String>) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if cfg!(windows) {
        if let Some(appdata) = env_var("APPDATA") {
            roots.push(PathBuf::from(appdata).join("Mozilla").join("Firefox"));
        }
    } else if let Some(home) = env_var("HOME") {
        let home = PathBuf::from(home);
        if cfg!(target_os = "macos") {
            roots.push(home.join("Library/Application Support/Firefox"));
        } else {
            roots.push(home.join(".mozilla/firefox"));
            roots.push(home.join("snap/firefox/common/.mozilla/firefox"));
            roots.push(home.join(".var/app/org.mozilla.firefox/.mozilla/firefox"));
        }
    }
    roots
}

/// The profiles listed in the `profiles.ini` text of the folder `root`.
/// The default is the one an `[Install…]` section names, else the profile
/// marked `Default=1`.
pub fn parse_profiles_ini(text: &str, root: &Path) -> Vec<FirefoxProfile> {
    let mut sections: Vec<(String, Vec<(String, String)>)> = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.starts_with('[') && line.ends_with(']') {
            sections.push((line[1..line.len() - 1].to_string(), Vec::new()));
        } else if let (Some((key, value)), Some(section)) =
            (line.split_once('='), sections.last_mut())
        {
            section
                .1
                .push((key.trim().to_string(), value.trim().to_string()));
        }
    }
    let get = |entries: &[(String, String)], key: &str| {
        entries
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.clone())
    };
    let install_default = sections
        .iter()
        .filter(|(name, _)| name.starts_with("Install"))
        .find_map(|(_, entries)| get(entries, "Default"));
    let mut profiles: Vec<FirefoxProfile> = sections
        .iter()
        .filter(|(name, _)| name.starts_with("Profile"))
        .filter_map(|(_, entries)| {
            let raw = get(entries, "Path")?;
            let relative = get(entries, "IsRelative").map_or(true, |v| v != "0");
            let path = if relative {
                raw.split('/')
                    .fold(root.to_path_buf(), |p, part| p.join(part))
            } else {
                PathBuf::from(&raw)
            };
            let default = match &install_default {
                Some(chosen) => *chosen == raw,
                None => get(entries, "Default").as_deref() == Some("1"),
            };
            Some(FirefoxProfile {
                name: get(entries, "Name").unwrap_or_else(|| raw.clone()),
                path,
                default,
            })
        })
        .collect();
    // Default first, then by name, so `list` and the automatic choice agree.
    profiles.sort_by(|a, b| b.default.cmp(&a.default).then(a.name.cmp(&b.name)));
    profiles
}

/// Every Firefox profile on this computer that has data to import.
pub fn find_profiles(env_var: &dyn Fn(&str) -> Option<String>) -> Vec<FirefoxProfile> {
    let mut found = Vec::new();
    for root in firefox_roots(env_var) {
        if let Ok(text) = fs::read_to_string(root.join("profiles.ini")) {
            for profile in parse_profiles_ini(&text, &root) {
                if has_data(&profile.path)
                    && !found
                        .iter()
                        .any(|p: &FirefoxProfile| p.path == profile.path)
                {
                    found.push(profile);
                }
            }
        }
    }
    found
}

/// Whether `dir` looks like a Firefox profile with bookmarks or passwords.
pub fn has_data(dir: &Path) -> bool {
    dir.join("places.sqlite").is_file() || dir.join("logins.json").is_file()
}

/// What an import copied.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Imported {
    /// The files copied, with their description.
    pub files: Vec<(String, String)>,
    /// Bytes copied.
    pub bytes: u64,
}

/// Copy the user-data [`FILES`] of the Firefox profile `from` into the
/// OxideFox profile `to`. Both browsers must be closed (the caller checks
/// the locks). Stale journals of the target are removed first so SQLite
/// never pairs a new database with an old journal.
pub fn import(from: &Path, to: &Path) -> io::Result<Imported> {
    if !has_data(from) {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("{} is not a Firefox profile with data", from.display()),
        ));
    }
    fs::create_dir_all(to)?;
    let mut done = Imported::default();
    for (file, what) in FILES {
        let source = from.join(file);
        if !source.is_file() {
            continue;
        }
        for journal in JOURNALS {
            let _ = fs::remove_file(to.join(format!("{file}{journal}")));
        }
        // Copy to a temporary name, then rename: a failed copy never
        // leaves half a database in the profile.
        let partial = to.join(format!("{file}.importing"));
        done.bytes += fs::copy(&source, &partial)?;
        fs::rename(&partial, to.join(file))?;
        for journal in JOURNALS {
            let src = from.join(format!("{file}{journal}"));
            if src.is_file() {
                done.bytes += fs::copy(&src, to.join(format!("{file}{journal}")))?;
            }
        }
        done.files.push((file.to_string(), what.to_string()));
    }
    Ok(done)
}

#[cfg(test)]
// Tests change one setting at a time on top of the defaults, for readability.
#[allow(clippy::field_reassign_with_default)]
mod tests {
    use super::*;

    const INI: &str = "[General]\nStartWithLastProfile=1\n\n\
        [Profile1]\nName=old\nIsRelative=1\nPath=Profiles/abc.default\nDefault=1\n\n\
        [Profile0]\nName=default-release\nIsRelative=1\nPath=Profiles/xyz.default-release\n\n\
        [Profile2]\nName=elsewhere\nIsRelative=0\nPath=/data/ff\n\n\
        [Install4F96D1932A9F858E]\nDefault=Profiles/xyz.default-release\nLocked=1\n";

    #[test]
    fn profiles_ini_prefers_the_install_default() {
        let root = Path::new("/home/u/.mozilla/firefox");
        let profiles = parse_profiles_ini(INI, root);
        assert_eq!(profiles.len(), 3);
        assert_eq!(profiles[0].name, "default-release");
        assert!(profiles[0].default);
        assert_eq!(
            profiles[0].path,
            root.join("Profiles").join("xyz.default-release")
        );
        assert!(!profiles.iter().find(|p| p.name == "old").unwrap().default);
        assert_eq!(
            profiles
                .iter()
                .find(|p| p.name == "elsewhere")
                .unwrap()
                .path,
            PathBuf::from("/data/ff")
        );
        // Without an [Install…] section, Default=1 decides.
        let legacy = parse_profiles_ini(
            "[Profile0]\nName=a\nPath=a\n[Profile1]\nName=b\nPath=b\nDefault=1\n",
            root,
        );
        assert_eq!(legacy[0].name, "b");
    }

    #[test]
    fn import_copies_user_data_and_replaces_stale_journals() {
        let base = std::env::temp_dir().join(format!("oxidefox-ffimport-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let from = base.join("firefox");
        let to = base.join("oxidefox");
        fs::create_dir_all(&from).unwrap();
        fs::create_dir_all(&to).unwrap();
        assert!(import(&from, &to).is_err(), "an empty folder is refused");
        fs::write(from.join("places.sqlite"), "firefox bookmarks").unwrap();
        fs::write(from.join("places.sqlite-wal"), "firefox journal").unwrap();
        fs::write(from.join("logins.json"), "{}").unwrap();
        fs::write(from.join("key4.db"), "key").unwrap();
        fs::write(from.join("prefs.js"), "user_pref(\"x\", 1);").unwrap();
        fs::write(to.join("places.sqlite-shm"), "stale").unwrap();
        fs::write(to.join("prefs.js"), "oxidefox prefs").unwrap();
        let done = import(&from, &to).unwrap();
        let names: Vec<&str> = done.files.iter().map(|(f, _)| f.as_str()).collect();
        assert_eq!(names, ["places.sqlite", "logins.json", "key4.db"]);
        assert_eq!(
            fs::read_to_string(to.join("places.sqlite")).unwrap(),
            "firefox bookmarks"
        );
        assert_eq!(
            fs::read_to_string(to.join("places.sqlite-wal")).unwrap(),
            "firefox journal"
        );
        assert!(
            !to.join("places.sqlite-shm").exists(),
            "the stale journal is gone"
        );
        assert_eq!(
            fs::read_to_string(to.join("prefs.js")).unwrap(),
            "oxidefox prefs",
            "prefs are not imported"
        );
        assert!(done.bytes > 0);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn roots_follow_the_platform() {
        let env = |k: &str| match k {
            "APPDATA" => Some("C:\\Users\\Zoé\\AppData\\Roaming".to_string()),
            "HOME" => Some("/home/zoé".to_string()),
            _ => None,
        };
        let roots = firefox_roots(&env);
        assert!(!roots.is_empty());
        assert!(roots[0].to_string_lossy().contains("irefox"));
    }
}
