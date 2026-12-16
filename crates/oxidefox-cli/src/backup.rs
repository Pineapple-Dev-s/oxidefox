//! Profile backups: bookmarks, history, passwords, cookies, session and
//! site permissions, copied to `<data dir>/backups/<stamp>[-label]/`.
//!
//! The launcher takes one automatically before starting the engine when the
//! newest backup is older than [`AUTO_INTERVAL`], and before the first run
//! of a different Gecko version (an engine update migrates the profile, so
//! the copy is the way back). Only [`KEEP`] backups are kept.
//! `oxidefox backup` lists, takes and restores them.
//!
//! Backups are only taken and restored while the engine is stopped, so the
//! SQLite databases are consistent (their `-wal` journals are copied too).

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::resilience;

/// Profile files worth saving (missing ones are skipped).
pub const FILES: &[&str] = &[
    "places.sqlite",
    "favicons.sqlite",
    "logins.json",
    "logins-backup.json",
    "key4.db",
    "cert9.db",
    "cookies.sqlite",
    "permissions.sqlite",
    "content-prefs.sqlite",
    "formhistory.sqlite",
    "storage.sqlite",
    "sessionstore.jsonlz4",
    "prefs.js",
    "handlers.json",
    "search.json.mozlz4",
    "containers.json",
    "extension-settings.json",
    "xulstore.json",
    "compatibility.ini",
];

/// Profile folders worth saving.
pub const DIRS: &[&str] = &["bookmarkbackups", "sessionstore-backups"];

/// Extensions whose storage is saved too: uBlock Origin (its settings, your
/// filters and list choices), uBlock Origin Lite (its per-site modes) and
/// the OxideFox HUD (vault, captures).
pub const EXTENSIONS: &[&str] = &[
    crate::personalize::UBLOCK_ID,
    crate::personalize::UBOL_ID,
    crate::profile::EXTENSION_ID,
];

/// An extension storage folder larger than this is left out of backups
/// (uBlock's compiled-list cache can grow; it is rebuilt from the lists).
pub const EXTENSION_STORAGE_MAX: u64 = 100 * 1024 * 1024;

/// The internal UUIDs Gecko gave each extension of [`EXTENSIONS`], read
/// from `extensions.webextensions.uuids` in `prefs.js`.
pub fn extension_uuids(prefs_js: &str) -> Vec<(String, String)> {
    let Some(line) = prefs_js
        .lines()
        .find(|l| l.contains("\"extensions.webextensions.uuids\""))
    else {
        return Vec::new();
    };
    // The value is a JSON object inside a JS string: {\"id\":\"uuid\",…}.
    let value = line.replace("\\\"", "\"");
    EXTENSIONS
        .iter()
        .filter_map(|id| {
            let key = format!("\"{id}\":\"");
            let start = value.find(&key)? + key.len();
            let uuid: String = value[start..]
                .chars()
                .take_while(|c| c.is_ascii_hexdigit() || *c == '-')
                .collect();
            (uuid.len() == 36).then(|| ((*id).to_string(), uuid))
        })
        .collect()
}

/// The profile-relative storage folders of [`EXTENSIONS`]
/// (`storage/default/moz-extension+++<uuid>…`) that exist and are not
/// larger than [`EXTENSION_STORAGE_MAX`].
pub fn extension_storage(profile: &Path) -> Vec<String> {
    let prefs = fs::read_to_string(profile.join("prefs.js")).unwrap_or_default();
    let base = profile.join("storage").join("default");
    let Ok(entries) = fs::read_dir(&base) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .flatten()
        .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    let uuids = extension_uuids(&prefs);
    names
        .into_iter()
        .filter(|name| {
            uuids.iter().any(|(_, uuid)| {
                name.strip_prefix("moz-extension+++")
                    .is_some_and(|rest| rest.starts_with(uuid.as_str()))
            })
        })
        .filter(|name| dir_size(&base.join(name)) <= EXTENSION_STORAGE_MAX)
        .map(|name| format!("storage/default/{name}"))
        .collect()
}

/// Backups kept (oldest removed first).
pub const KEEP: usize = 5;

/// Automatic backup period.
pub const AUTO_INTERVAL: Duration = Duration::from_secs(7 * 24 * 3600);

/// Marker file written into every backup.
const MANIFEST: &str = "oxidefox-backup.txt";

/// One backup on disk.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Backup {
    /// Folder name (`2026-12-03_041500-auto`).
    pub name: String,
    /// Folder path.
    pub path: PathBuf,
    /// Seconds since the Unix epoch when it was taken.
    pub taken: u64,
    /// Total size in bytes.
    pub bytes: u64,
    /// Milliseconds since the epoch (orders backups taken in one second).
    taken_ms: u128,
}

/// Where the backups of the profile in `data_dir` go: `<data dir>/backups`,
/// or, when `backup_dir` is set in its `config.json` (an external drive),
/// a folder there named after the profile, so that several profiles can
/// share the drive without pruning each other's copies.
pub fn backups_dir(data_dir: &Path) -> PathBuf {
    let chosen = crate::config::load(&crate::config::config_path(data_dir))
        .config
        .backup_dir;
    backups_dir_in(data_dir, &chosen)
}

/// [`backups_dir`] with the `backup_dir` setting given.
pub fn backups_dir_in(data_dir: &Path, backup_dir: &str) -> PathBuf {
    if backup_dir.trim().is_empty() {
        return data_dir.join("backups");
    }
    let profile = data_dir
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "OxideFox".into());
    Path::new(backup_dir.trim()).join(format!("OxideFox backups - {profile}"))
}

fn now() -> Duration {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
}

fn now_secs() -> u64 {
    now().as_secs()
}

fn copy_tree(from: &Path, to: &Path) -> io::Result<u64> {
    let mut bytes = 0;
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            bytes += copy_tree(&entry.path(), &target)?;
        } else {
            bytes += fs::copy(entry.path(), target)?;
        }
    }
    Ok(bytes)
}

fn dir_size(dir: &Path) -> u64 {
    fs::read_dir(dir)
        .map(|entries| {
            entries
                .flatten()
                .map(|e| match e.file_type() {
                    Ok(t) if t.is_dir() => dir_size(&e.path()),
                    _ => e.metadata().map(|m| m.len()).unwrap_or(0),
                })
                .sum()
        })
        .unwrap_or(0)
}

/// Whether `profile` holds anything worth backing up.
pub fn has_user_data(profile: &Path) -> bool {
    ["places.sqlite", "logins.json", "cookies.sqlite"]
        .iter()
        .any(|f| profile.join(f).is_file())
}

/// Copy the important files of `profile` into a new backup; prunes old
/// backups to [`KEEP`]. `label` is appended to the folder name.
pub fn create(profile: &Path, dir: &Path, label: &str) -> io::Result<Backup> {
    create_keeping(profile, dir, label, KEEP)
}

/// File listing the SHA-256 of every file of a backup.
pub const CHECKSUMS: &str = "SHA256SUMS.txt";

/// Every file under `dir`, as `/`-separated paths relative to `root`.
fn files_under(root: &Path, dir: &Path, out: &mut Vec<String>) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if entry.file_type()?.is_dir() {
            files_under(root, &path, out)?;
        } else if let Ok(rel) = path.strip_prefix(root) {
            let rel = rel.to_string_lossy().replace('\\', "/");
            if rel != CHECKSUMS {
                out.push(rel);
            }
        }
    }
    Ok(())
}

/// Write `SHA256SUMS.txt` for the files of `backup`.
fn write_checksums(backup: &Path) -> io::Result<()> {
    let mut files = Vec::new();
    files_under(backup, backup, &mut files)?;
    files.sort();
    let mut text = String::new();
    for rel in files {
        let sum = crate::update::sha256_file(&backup.join(&rel))?;
        text.push_str(&format!("{sum}  {rel}\n"));
    }
    crate::atomic::write(&backup.join(CHECKSUMS), text)
}

/// Check a backup against its `SHA256SUMS.txt`: `Ok(n)` files verified, or
/// the files that are missing or altered. Backups made before checksums
/// existed report `Ok(0)`.
pub fn verify(backup: &Path) -> Result<usize, Vec<String>> {
    let Ok(text) = fs::read_to_string(backup.join(CHECKSUMS)) else {
        return Ok(0);
    };
    let mut bad = Vec::new();
    let mut n = 0;
    for line in text.lines() {
        let Some((sum, rel)) = line.split_once("  ") else {
            continue;
        };
        match crate::update::sha256_file(&backup.join(rel)) {
            Ok(actual) if actual == sum => n += 1,
            Ok(_) => bad.push(format!("{rel} (altered)")),
            Err(_) => bad.push(format!("{rel} (missing)")),
        }
    }
    if bad.is_empty() {
        Ok(n)
    } else {
        Err(bad)
    }
}

/// Name of the settings file an export carries next to the backup.
pub const EXPORT_SETTINGS: &str = "oxidefox-settings.json";

/// A member name of an exported archive that may be extracted: relative,
/// without `..`, drive letters or backslashes.
pub fn safe_member(name: &str) -> bool {
    let name = name.trim_end_matches('/');
    !name.is_empty()
        && !name.starts_with('/')
        && !name.contains('\\')
        && !name.contains(':')
        && name.split('/').all(|part| part != "..")
}

/// True when `dir` holds a symbolic link anywhere below it.
fn has_symlink(dir: &Path) -> bool {
    fs::read_dir(dir).is_ok_and(|entries| {
        entries.flatten().any(|e| match e.file_type() {
            Ok(kind) if kind.is_symlink() => true,
            Ok(kind) if kind.is_dir() => has_symlink(&e.path()),
            _ => false,
        })
    })
}

/// Pack `backup` (and, if given, the exported settings) into one gzip-
/// compressed tar file to carry to another PC; returns its size. A damaged
/// backup, or one without checksums, is refused. Uses the system `tar`
/// (built into Windows 10 and later, macOS and Linux).
pub fn export(backup: &Path, file: &Path, settings: Option<&str>) -> Result<u64, String> {
    match verify(backup) {
        Ok(0) => return Err("this backup has no checksums (made before 0.7); take a new one with `oxidefox backup now`".into()),
        Ok(_) => {}
        Err(bad) => return Err(format!("the backup is damaged ({})", bad.join(", "))),
    }
    let (Some(parent), Some(name)) = (backup.parent(), backup.file_name()) else {
        return Err(format!("{} is not a backup folder", backup.display()));
    };
    let partial = file.with_extension("partial");
    let side = std::env::temp_dir().join(format!(
        "oxidefox-export-{}-{}",
        std::process::id(),
        now().as_nanos()
    ));
    let mut command = crate::update::system_tool("tar");
    command
        .arg("-czf")
        .arg(&partial)
        .arg("-C")
        .arg(parent)
        .arg(name);
    if let Some(text) = settings {
        fs::create_dir_all(&side).map_err(|e| e.to_string())?;
        fs::write(side.join(EXPORT_SETTINGS), text).map_err(|e| e.to_string())?;
        command.arg("-C").arg(&side).arg(EXPORT_SETTINGS);
    }
    let status = command.stdin(std::process::Stdio::null()).status();
    let _ = fs::remove_dir_all(&side);
    match status {
        Ok(s) if s.success() => {}
        Ok(_) => {
            let _ = fs::remove_file(&partial);
            return Err(format!("tar could not write {}", file.display()));
        }
        Err(err) => return Err(format!("tar is needed to export a backup ({err})")),
    }
    fs::rename(&partial, file).map_err(|e| e.to_string())?;
    fs::metadata(file)
        .map(|m| m.len())
        .map_err(|e| e.to_string())
}

/// Unpack a file made by [`export`] into `dir` as a new backup (named as on
/// the other PC, `-imported` added on a clash). Every member name is checked
/// before extraction, links are refused, and the backup must match its
/// checksums. Settings that came along are kept inside the backup as
/// [`EXPORT_SETTINGS`]; nothing is applied to the current profile.
pub fn import(file: &Path, dir: &Path) -> Result<Backup, String> {
    archive_members(file)?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let partial = dir.join(format!(".import-{}.partial", std::process::id()));
    let _ = fs::remove_dir_all(&partial);
    fs::create_dir_all(&partial).map_err(|e| e.to_string())?;
    let fail = |message: String| {
        let _ = fs::remove_dir_all(&partial);
        Err(message)
    };
    let status = crate::update::system_tool("tar")
        .arg("-xf")
        .arg(file)
        .arg("-C")
        .arg(&partial)
        .stdin(std::process::Stdio::null())
        .status();
    if !matches!(status, Ok(s) if s.success()) {
        return fail(format!("could not extract {}", file.display()));
    }
    if has_symlink(&partial) {
        return fail("refused: the archive contains links".into());
    }
    let folders: Vec<PathBuf> = fs::read_dir(&partial)
        .map(|entries| {
            entries
                .flatten()
                .map(|e| e.path())
                .filter(|p| p.join(MANIFEST).is_file())
                .collect()
        })
        .unwrap_or_default();
    let [source] = folders.as_slice() else {
        return fail(format!(
            "{} does not hold exactly one OxideFox backup",
            file.display()
        ));
    };
    match verify(source) {
        Ok(0) => return fail("the backup in the archive has no checksums".into()),
        Ok(_) => {}
        Err(bad) => {
            return fail(format!(
                "the backup in the archive is damaged ({})",
                bad.join(", ")
            ))
        }
    }
    let settings = partial.join(EXPORT_SETTINGS);
    if settings.is_file() {
        if let Err(err) = fs::rename(&settings, source.join(EXPORT_SETTINGS)) {
            return fail(err.to_string());
        }
    }
    let base = source
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let mut name = base.clone();
    let mut n = 1;
    while dir.join(&name).exists() {
        name = if n == 1 {
            format!("{base}-imported")
        } else {
            format!("{base}-imported-{n}")
        };
        n += 1;
    }
    let path = dir.join(&name);
    if let Err(err) = fs::rename(source, &path) {
        return fail(err.to_string());
    }
    let _ = fs::remove_dir_all(&partial);
    let found = list(dir).into_iter().find(|b| b.name == name);
    found.ok_or_else(|| format!("{} was imported but is not listed", path.display()))
}

/// Marker file at the top of a full-profile export.
pub const FULL_MARKER: &str = "oxidefox-full-profile.txt";

/// Profile entries a full export leaves out: caches and crash data Gecko
/// rebuilds, and the lock files of a running engine.
pub const FULL_SKIP: &[&str] = &[
    "cache2",
    "startupCache",
    "shader-cache",
    "thumbnails",
    "safebrowsing",
    "crashes",
    "minidumps",
    "saved-telemetry-pings",
    "datareporting",
    "parent.lock",
    ".parentlock",
    "lock",
];

/// The member names of an archive, each checked with [`safe_member`].
fn archive_members(file: &Path) -> Result<Vec<String>, String> {
    let listing = crate::update::system_tool("tar")
        .arg("-tf")
        .arg(file)
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|e| format!("tar is needed to import a backup ({e})"))?;
    if !listing.status.success() {
        return Err(format!(
            "{} is not an OxideFox backup export",
            file.display()
        ));
    }
    let names: Vec<String> = String::from_utf8_lossy(&listing.stdout)
        .lines()
        .map(|l| l.trim_start_matches("./").to_string())
        .filter(|l| !l.is_empty() && l != ".")
        .collect();
    if let Some(bad) = names.iter().find(|n| !safe_member(n)) {
        return Err(format!(
            "refused: the archive contains an unsafe path ({bad})"
        ));
    }
    Ok(names)
}

/// True when `file` is a full-profile export (made by [`export_full`]).
pub fn is_full_export(file: &Path) -> Result<bool, String> {
    Ok(archive_members(file)?.iter().any(|n| n == FULL_MARKER))
}

/// Pack the whole profile (everything but [`FULL_SKIP`]: extensions and
/// their data, site storage, certificates, every setting) and the exported
/// settings into one `.tar.gz`. The engine must be closed.
pub fn export_full(profile: &Path, file: &Path, settings: Option<&str>) -> Result<u64, String> {
    let (Some(parent), Some(name)) = (profile.parent(), profile.file_name()) else {
        return Err(format!("{} is not a profile folder", profile.display()));
    };
    if !has_user_data(profile) {
        return Err(format!("nothing to export in {}", profile.display()));
    }
    let side = std::env::temp_dir().join(format!(
        "oxidefox-export-{}-{}",
        std::process::id(),
        now().as_nanos()
    ));
    fs::create_dir_all(&side).map_err(|e| e.to_string())?;
    let marker = format!(
        "OxideFox full profile export\ntaken {}\nversion {}\n",
        now_secs(),
        env!("CARGO_PKG_VERSION")
    );
    fs::write(side.join(FULL_MARKER), marker).map_err(|e| e.to_string())?;
    let partial = file.with_extension("partial");
    let mut command = crate::update::system_tool("tar");
    command.arg("-czf").arg(&partial);
    for skip in FULL_SKIP {
        command.arg(format!("--exclude={skip}"));
    }
    command.arg("-C").arg(&side).arg(FULL_MARKER);
    if let Some(text) = settings {
        fs::write(side.join(EXPORT_SETTINGS), text).map_err(|e| e.to_string())?;
        command.arg(EXPORT_SETTINGS);
    }
    command.arg("-C").arg(parent).arg(name);
    let status = command.stdin(std::process::Stdio::null()).status();
    let _ = fs::remove_dir_all(&side);
    match status {
        Ok(s) if s.success() => {}
        Ok(_) => {
            let _ = fs::remove_file(&partial);
            return Err(format!("tar could not write {}", file.display()));
        }
        Err(err) => return Err(format!("tar is needed to export a profile ({err})")),
    }
    fs::rename(&partial, file).map_err(|e| e.to_string())?;
    fs::metadata(file)
        .map(|m| m.len())
        .map_err(|e| e.to_string())
}

/// Put the profile of a full export in place of `profile` (engine closed).
/// The current profile is kept aside as `<profile>.before-import-<stamp>`
/// (returned); settings that came along land next to the profile as
/// `oxidefox-settings.imported.json`, not applied.
pub fn import_full(file: &Path, profile: &Path) -> Result<Option<PathBuf>, String> {
    let names = archive_members(file)?;
    if !names.iter().any(|n| n == FULL_MARKER) {
        return Err(format!("{} is not a full-profile export", file.display()));
    }
    let parent = profile.parent().ok_or("the profile has no parent folder")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let partial = parent.join(format!(".import-full-{}.partial", std::process::id()));
    let _ = fs::remove_dir_all(&partial);
    fs::create_dir_all(&partial).map_err(|e| e.to_string())?;
    let fail = |message: String| {
        let _ = fs::remove_dir_all(&partial);
        Err(message)
    };
    let status = crate::update::system_tool("tar")
        .arg("-xf")
        .arg(file)
        .arg("-C")
        .arg(&partial)
        .stdin(std::process::Stdio::null())
        .status();
    if !matches!(status, Ok(s) if s.success()) {
        return fail(format!("could not extract {}", file.display()));
    }
    if has_symlink(&partial) {
        return fail("refused: the archive contains links".into());
    }
    let folders: Vec<PathBuf> = fs::read_dir(&partial)
        .map(|entries| {
            entries
                .flatten()
                .map(|e| e.path())
                .filter(|p| p.is_dir())
                .collect()
        })
        .unwrap_or_default();
    let [source] = folders.as_slice() else {
        return fail(format!(
            "{} does not hold exactly one profile",
            file.display()
        ));
    };
    if !has_user_data(source) {
        return fail("the profile in the archive holds no bookmarks, passwords or cookies".into());
    }
    let aside = if profile.exists() {
        let stamp = resilience::timestamp(now())
            .replace(' ', "_")
            .replace(':', "");
        let name = profile
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let aside = parent.join(format!("{name}.before-import-{stamp}"));
        if let Err(err) = fs::rename(profile, &aside) {
            return fail(format!("could not set the current profile aside ({err})"));
        }
        Some(aside)
    } else {
        None
    };
    if let Err(err) = fs::rename(source, profile) {
        if let Some(aside) = &aside {
            let _ = fs::rename(aside, profile);
        }
        return fail(format!(
            "could not put the imported profile in place ({err})"
        ));
    }
    let settings = partial.join(EXPORT_SETTINGS);
    if settings.is_file() {
        let _ = fs::rename(&settings, parent.join("oxidefox-settings.imported.json"));
    }
    let _ = fs::remove_dir_all(&partial);
    Ok(aside)
}

/// Total size of the backups in `dir`, in bytes.
pub fn total_size(dir: &Path) -> u64 {
    list(dir).iter().map(|b| b.bytes).sum()
}

/// [`create`], keeping the `keep` newest backups.
pub fn create_keeping(profile: &Path, dir: &Path, label: &str, keep: usize) -> io::Result<Backup> {
    let at = now();
    let (taken, taken_ms) = (at.as_secs(), at.as_millis());
    let stamp = resilience::timestamp(Duration::from_secs(taken))
        .replace(' ', "_")
        .replace(':', "");
    let name = if label.is_empty() {
        stamp
    } else {
        format!("{stamp}-{label}")
    };
    let base = name;
    let mut name = base.clone();
    let mut path = dir.join(&name);
    let mut n = 2;
    while path.exists() {
        name = format!("{base}-{n}");
        path = dir.join(&name);
        n += 1;
    }
    let partial = dir.join(format!(".{name}.partial"));
    let _ = fs::remove_dir_all(&partial);
    fs::create_dir_all(&partial)?;
    let mut bytes = 0;
    for file in FILES {
        for suffix in ["", "-wal"] {
            let src = profile.join(format!("{file}{suffix}"));
            if src.is_file() {
                bytes += fs::copy(&src, partial.join(format!("{file}{suffix}")))?;
            }
        }
    }
    for sub in DIRS {
        let src = profile.join(sub);
        if src.is_dir() {
            bytes += copy_tree(&src, &partial.join(sub))?;
        }
    }
    for sub in extension_storage(profile) {
        bytes += copy_tree(&profile.join(&sub), &partial.join(&sub))?;
    }
    fs::write(
        partial.join(MANIFEST),
        format!(
            "OxideFox profile backup\ntaken {taken}\ntaken_ms {taken_ms}\nprofile {}\nversion {}\n",
            profile.display(),
            env!("CARGO_PKG_VERSION")
        ),
    )?;
    write_checksums(&partial)?;
    // On disk before the rename makes the backup visible: a power cut can
    // then only leave a `.partial` folder, never a backup with empty files.
    sync_tree(&partial)?;
    fs::rename(&partial, &path)?;
    prune(dir, keep.max(1));
    Ok(Backup {
        name,
        path,
        taken,
        bytes,
        taken_ms,
    })
}

/// Every backup in `dir`, newest first.
pub fn list(dir: &Path) -> Vec<Backup> {
    let mut out: Vec<Backup> = fs::read_dir(dir)
        .map(|entries| {
            entries
                .flatten()
                .filter(|e| e.path().join(MANIFEST).is_file())
                .map(|e| {
                    let path = e.path();
                    let manifest = fs::read_to_string(path.join(MANIFEST)).unwrap_or_default();
                    let field = |key: &str| -> Option<u128> {
                        manifest
                            .lines()
                            .find_map(|l| l.strip_prefix(key)?.trim().parse().ok())
                    };
                    let taken = field("taken ").unwrap_or(0) as u64;
                    let taken_ms = field("taken_ms ").unwrap_or(u128::from(taken) * 1000);
                    Backup {
                        name: e.file_name().to_string_lossy().into_owned(),
                        bytes: dir_size(&path),
                        path,
                        taken,
                        taken_ms,
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by(|a, b| {
        b.taken_ms
            .cmp(&a.taken_ms)
            .then_with(|| b.name.cmp(&a.name))
    });
    out
}

/// Keep the `keep` newest backups.
pub fn prune(dir: &Path, keep: usize) {
    for old in list(dir).into_iter().skip(keep) {
        let _ = fs::remove_dir_all(old.path);
    }
    remove_interrupted(dir, PARTIAL_GRACE);
}

/// How old a `.partial` folder must be before it counts as the leftover of
/// an interrupted backup (and not one being written right now).
const PARTIAL_GRACE: Duration = Duration::from_secs(3600);

/// Delete the `.<name>.partial` folders that interrupted backups (power cut,
/// crash, full disk) left behind, once older than `grace`. Returns how
/// many were removed.
pub fn remove_interrupted(dir: &Path, grace: Duration) -> usize {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    let mut removed = 0;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !(name.starts_with('.') && name.ends_with(".partial")) {
            continue;
        }
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|age| age >= grace);
        if old && fs::remove_dir_all(entry.path()).is_ok() {
            removed += 1;
        }
    }
    removed
}

/// Flush every file under `dir` to the disk.
fn sync_tree(dir: &Path) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if entry.file_type()?.is_dir() {
            sync_tree(&path)?;
        } else {
            // Write access: Windows only flushes handles opened for writing.
            fs::OpenOptions::new().write(true).open(&path)?.sync_all()?;
        }
    }
    Ok(())
}

/// Whether an automatic backup is due (none yet, or the newest is older
/// than `interval`).
pub fn due(dir: &Path, interval: Duration) -> bool {
    match list(dir).first() {
        Some(newest) => now_secs().saturating_sub(newest.taken) >= interval.as_secs(),
        None => true,
    }
}

/// Copy `backup` back into `profile`. The engine must be stopped. Stale
/// SQLite journals of the restored databases are removed.
pub fn restore(backup: &Path, profile: &Path) -> io::Result<u64> {
    if !backup.join(MANIFEST).is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("{} is not an OxideFox backup", backup.display()),
        ));
    }
    // Never restore a damaged copy over a working profile.
    if let Err(bad) = verify(backup) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!(
                "{} is damaged ({}); choose another backup",
                backup.display(),
                bad.join(", ")
            ),
        ));
    }
    fs::create_dir_all(profile)?;
    let mut bytes = 0;
    for file in FILES {
        let src = backup.join(file);
        if !src.is_file() {
            continue;
        }
        for suffix in ["-wal", "-shm"] {
            let _ = fs::remove_file(profile.join(format!("{file}{suffix}")));
        }
        bytes += fs::copy(&src, profile.join(file))?;
        let wal = backup.join(format!("{file}-wal"));
        if wal.is_file() {
            bytes += fs::copy(&wal, profile.join(format!("{file}-wal")))?;
        }
    }
    for sub in DIRS {
        let src = backup.join(sub);
        if src.is_dir() {
            let _ = fs::remove_dir_all(profile.join(sub));
            bytes += copy_tree(&src, &profile.join(sub))?;
        }
    }
    // Extension storage (uBlock Origin, the HUD): the restored prefs.js
    // carries the same extension UUIDs, so the folders match again.
    if let Ok(entries) = fs::read_dir(backup.join("storage").join("default")) {
        for entry in entries.flatten() {
            let sub = Path::new("storage").join("default").join(entry.file_name());
            let _ = fs::remove_dir_all(profile.join(&sub));
            bytes += copy_tree(&entry.path(), &profile.join(&sub))?;
        }
    }
    Ok(bytes)
}

/// Bring back only the bookmarks of `backup`: its bookmark snapshots
/// (`bookmarkbackups/*.jsonlz4`, written by Firefox every day) are copied
/// into the profile's own `bookmarkbackups` folder under a recognisable
/// name, so they appear in the Library (Import and Backup > Restore) next to
/// the current ones. Nothing else of the profile is touched: history,
/// passwords, cookies and tabs stay as they are, and the browser may keep
/// running. Returns the copied file names (newest first).
pub fn stage_bookmarks(backup: &Path, profile: &Path) -> io::Result<Vec<String>> {
    if !backup.join(MANIFEST).is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("{} is not an OxideFox backup", backup.display()),
        ));
    }
    let mut snapshots: Vec<String> = fs::read_dir(backup.join("bookmarkbackups"))
        .map(|entries| {
            entries
                .flatten()
                .filter_map(|e| e.file_name().into_string().ok())
                .filter(|n| n.starts_with("bookmarks-") && n.ends_with(".jsonlz4"))
                .collect()
        })
        .unwrap_or_default();
    if snapshots.is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("{} holds no bookmark snapshot", backup.display()),
        ));
    }
    // Firefox names them bookmarks-YYYY-MM-DD_<count>_<hash>.jsonlz4: the
    // name order is the date order.
    snapshots.sort_unstable_by(|a, b| b.cmp(a));
    let target = profile.join("bookmarkbackups");
    fs::create_dir_all(&target)?;
    let mut copied = Vec::new();
    for name in snapshots {
        // Firefox lists every bookmarks-<date>… file and keeps the date
        // in the name, so the copy keeps it (the hash is not checked).
        let dest = target.join(&name);
        if !dest.is_file() {
            fs::copy(backup.join("bookmarkbackups").join(&name), &dest)?;
        }
        copied.push(name);
    }
    Ok(copied)
}

/// File (in the backups folder) holding an action requested while the
/// browser runs, carried out by the launcher before the next engine start.
const PENDING: &str = "pending.txt";

/// A backup action waiting for the engine to stop.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Pending {
    /// Take a `manual` backup.
    Backup,
    /// Restore the named backup (after a `before-restore` safety copy).
    Restore(String),
}

/// Queue `action` for the next engine start (replacing any earlier one).
/// A backup's name as it may come from a page or a program: one plain
/// folder name, never a path. Refused: separators, `..` and other leading
/// dots, a drive (`C:x` would replace the backups folder in `join` on
/// Windows), an NTFS stream (`a:b`) and control characters.
pub fn is_plain_name(name: &str) -> bool {
    use std::path::Component;
    let mut parts = Path::new(name).components();
    matches!(
        (parts.next(), parts.next()),
        (Some(Component::Normal(_)), None)
    ) && !name.starts_with('.')
        && !name.contains(['/', '\\', ':'])
        && !name.chars().any(char::is_control)
}

pub fn request(dir: &Path, action: &Pending) -> io::Result<()> {
    if let Pending::Restore(name) = action {
        let valid = is_plain_name(name) && dir.join(name).join(MANIFEST).is_file();
        if !valid {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                format!("no backup named {name:?}"),
            ));
        }
    }
    fs::create_dir_all(dir)?;
    let text = match action {
        Pending::Backup => "backup\n".to_string(),
        Pending::Restore(name) => format!("restore {name}\n"),
    };
    crate::atomic::write(&dir.join(PENDING), text)
}

/// Where the last failed backup is recorded until one succeeds.
const LAST_ERROR: &str = "last-error.txt";

/// Remember how the last backup ended: `Some(error)` is shown on the
/// settings page until a later backup succeeds (`None`).
pub fn record_outcome(dir: &Path, error: Option<&str>) {
    match error {
        Some(err) => {
            let _ = fs::create_dir_all(dir);
            let stamp = crate::resilience::now_stamp();
            let _ = fs::write(dir.join(LAST_ERROR), format!("{stamp} {err}\n"));
        }
        None => {
            let _ = fs::remove_file(dir.join(LAST_ERROR));
        }
    }
}

/// The last backup failure (`"<when> <why>"`), if no backup succeeded since.
pub fn last_error(dir: &Path) -> Option<String> {
    let text = fs::read_to_string(dir.join(LAST_ERROR)).ok()?;
    let line = text.lines().next()?.trim();
    (!line.is_empty()).then(|| line.to_string())
}

/// The queued action, if any.
pub fn pending(dir: &Path) -> Option<Pending> {
    let text = fs::read_to_string(dir.join(PENDING)).ok()?;
    let line = text.lines().next()?.trim();
    match line.split_once(' ') {
        Some(("restore", name)) if !name.trim().is_empty() => {
            Some(Pending::Restore(name.trim().to_string()))
        }
        _ if line == "backup" => Some(Pending::Backup),
        _ => None,
    }
}

/// Cancel the queued action.
pub fn cancel(dir: &Path) {
    let _ = fs::remove_file(dir.join(PENDING));
}

/// Carry out the queued action (the engine must be stopped); returns a
/// one-line report for the launch log.
pub fn run_pending(profile: &Path, dir: &Path) -> Option<Result<String, String>> {
    let action = pending(dir);
    cancel(dir);
    let outcome = match action? {
        Pending::Backup => {
            let made = create(profile, dir, "manual");
            let error = made.as_ref().err().map(ToString::to_string);
            record_outcome(dir, error.as_deref());
            made.map(|b| format!("backup: {} ({})", b.path.display(), human_size(b.bytes)))
                .map_err(|e| format!("backup failed ({e})"))
        }
        Pending::Restore(name) if !is_plain_name(&name) => {
            Err(format!("restore of {name:?} refused: not a backup name"))
        }
        Pending::Restore(name) => {
            let source = dir.join(&name);
            let safety = if has_user_data(profile) {
                create(profile, dir, "before-restore").map(|b| b.name)
            } else {
                Ok(String::new())
            };
            match safety {
                Err(err) => Err(format!(
                    "restore of {name} cancelled: the safety copy failed ({err})"
                )),
                Ok(saved) => restore(&source, profile)
                    .map(|bytes| {
                        let undo = if saved.is_empty() {
                            String::new()
                        } else {
                            format!("; previous state saved as {saved}")
                        };
                        format!("backup: restored {name} ({}){undo}", human_size(bytes))
                    })
                    .map_err(|e| format!("restore of {name} failed ({e})")),
            }
        }
    };
    prune(dir, KEEP);
    Some(outcome)
}

/// The label of a backup folder name (`2026-12-03_041500-manual` → `manual`).
pub fn label_of(name: &str) -> &str {
    name.splitn(3, '-')
        .nth(2)
        .and_then(|rest| rest.split_once('-').map(|(_, label)| label))
        .unwrap_or("")
}

/// The Gecko version that last ran `profile` (`compatibility.ini`).
pub fn profile_gecko_version(profile: &Path) -> Option<String> {
    let ini = fs::read_to_string(profile.join("compatibility.ini")).ok()?;
    ini.lines()
        .find_map(|l| l.strip_prefix("LastVersion="))
        .map(|v| v.split('_').next().unwrap_or(v).trim().to_string())
}

/// The version of the engine in `gecko_dir` (`application.ini`).
pub fn engine_version(gecko_dir: &Path) -> Option<String> {
    let ini = fs::read_to_string(gecko_dir.join("application.ini")).ok()?;
    ini.lines()
        .find_map(|l| l.strip_prefix("Version="))
        .map(|v| v.trim().to_string())
}

/// Days after which `doctor` and the settings page warn that the engine may miss security fixes
/// (Firefox ships one every four weeks).
pub const ENGINE_STALE_DAYS: u64 = 28;

/// Whole days since the Unix epoch.
pub fn unix_days_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() / 86_400)
        .unwrap_or(0)
}

/// Days from the engine's build (`BuildID=YYYYMMDDhhmmss` in
/// `application.ini`) to `today` (days since the Unix epoch).
pub fn engine_age_days(ini: &str, today: u64) -> Option<u64> {
    let id = ini
        .lines()
        .find_map(|l| l.trim().strip_prefix("BuildID="))?;
    let year: i64 = id.get(0..4)?.parse().ok()?;
    let month: u32 = id.get(4..6)?.parse().ok()?;
    let day: u32 = id.get(6..8)?.parse().ok()?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let built = days_from_civil(year, month, day);
    u64::try_from(today as i64 - built).ok()
}

/// Days since 1970-01-01 of a proleptic Gregorian date (Howard Hinnant's
/// algorithm).
pub fn days_from_civil(year: i64, month: u32, day: u32) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let m = i64::from(month);
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + i64::from(day) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Days since the engine in `gecko_dir` was built.
pub fn engine_age(gecko_dir: &Path) -> Option<u64> {
    let ini = fs::read_to_string(gecko_dir.join("application.ini")).ok()?;
    engine_age_days(&ini, unix_days_now())
}

/// `1.2 MB`-style size.
pub fn human_size(bytes: u64) -> String {
    match bytes {
        b if b >= 1 << 30 => format!("{:.1} GB", b as f64 / (1u64 << 30) as f64),
        b if b >= 1 << 20 => format!("{:.1} MB", b as f64 / (1u64 << 20) as f64),
        b if b >= 1 << 10 => format!("{:.0} KB", b as f64 / 1024.0),
        b => format!("{b} B"),
    }
}

#[cfg(test)]
mod tests {

    #[test]
    fn a_backup_name_from_a_page_is_one_plain_folder_name() {
        for good in ["2026-12-14_10-00-00-manual", "Mon profil importé", "x.y"] {
            assert!(is_plain_name(good), "{good}");
        }
        for bad in [
            "", ".", "..", ".hidden", "a/b", r"a\b", "../x", r"..\x", "C:x", "C:", "a:b", "/abs",
            "a\nb", "a\rb", "a\0b",
        ] {
            assert!(!is_plain_name(bad), "{bad:?}");
        }
        let dir =
            std::env::temp_dir().join(format!("oxidefox-backup-names-{}", std::process::id()));
        assert!(request(&dir, &Pending::Restore("C:x".into())).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn long_paths_are_copied_and_measured() {
        // Deeper than Windows' old 260-character limit (MAX_PATH): Rust
        // turns long absolute paths into \\?\ paths itself, so profile
        // backups and their sizes still work there (checked by the Windows
        // CI job, which runs these tests).
        let root = std::env::temp_dir().join(format!("oxf-long-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let mut deep = root.join("profile");
        for i in 0..7 {
            deep = deep.join(format!(
                "{i}-a-folder-name-long-enough-to-pass-the-limit-xx"
            ));
        }
        assert!(deep.as_os_str().len() > 300, "{}", deep.display());
        fs::create_dir_all(&deep).unwrap();
        fs::write(deep.join("places.sqlite"), b"0123456789").unwrap();
        fs::write(root.join("profile").join("prefs.js"), b"abc").unwrap();
        assert_eq!(super::dir_size(&root.join("profile")), 13);
        assert_eq!(
            super::copy_tree(&root.join("profile"), &root.join("copy")).unwrap(),
            13
        );
        let copied = root
            .join("copy")
            .join(deep.strip_prefix(root.join("profile")).unwrap())
            .join("places.sqlite");
        assert_eq!(fs::read(copied).unwrap(), b"0123456789");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn bookmark_snapshots_are_staged_alone() {
        let root = std::env::temp_dir().join(format!("oxf-bm-stage-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let (b, p) = (root.join("backup"), root.join("profile"));
        fs::create_dir_all(b.join("bookmarkbackups")).unwrap();
        fs::create_dir_all(&p).unwrap();
        assert!(
            super::stage_bookmarks(&b, &p).is_err(),
            "no manifest: refused"
        );
        fs::write(b.join(super::MANIFEST), "x").unwrap();
        assert!(
            super::stage_bookmarks(&b, &p).is_err(),
            "no snapshot: refused"
        );
        fs::write(
            b.join("bookmarkbackups/bookmarks-2026-11-01_12_abc.jsonlz4"),
            "old",
        )
        .unwrap();
        fs::write(
            b.join("bookmarkbackups/bookmarks-2026-11-30_14_def.jsonlz4"),
            "new",
        )
        .unwrap();
        fs::write(b.join("places.sqlite"), "history").unwrap();
        let names = super::stage_bookmarks(&b, &p).unwrap();
        assert_eq!(names[0], "bookmarks-2026-11-30_14_def.jsonlz4");
        assert_eq!(names.len(), 2);
        assert!(p
            .join("bookmarkbackups/bookmarks-2026-11-01_12_abc.jsonlz4")
            .is_file());
        assert!(!p.join("places.sqlite").exists(), "history is left alone");
        let _ = fs::remove_dir_all(&root);
    }

    use super::*;

    #[test]
    fn ublock_and_hud_storage_are_backed_up_and_restored() {
        let root = std::env::temp_dir().join(format!("oxidefox-extbak-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let profile = root.join("profile");
        let ublock = "0f9a5c1e-1111-4222-8333-444455556666";
        let hud = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
        let other = "99999999-9999-4999-8999-999999999999";
        fs::create_dir_all(&profile).unwrap();
        fs::write(profile.join("places.sqlite"), "places").unwrap();
        fs::write(
            profile.join("prefs.js"),
            format!(
                "user_pref(\"extensions.webextensions.uuids\", \"{{\\\"uBlock0@raymondhill.net\\\":\\\"{ublock}\\\",\\\"other@x\\\":\\\"{other}\\\",\\\"oxidefox@oxidefox.dev\\\":\\\"{hud}\\\"}}\");\n"
            ),
        )
        .unwrap();
        let mut uuids = extension_uuids(&fs::read_to_string(profile.join("prefs.js")).unwrap());
        uuids.sort();
        assert_eq!(
            uuids,
            vec![
                ("oxidefox@oxidefox.dev".to_string(), hud.to_string()),
                ("uBlock0@raymondhill.net".to_string(), ublock.to_string()),
            ]
        );
        let storage = profile.join("storage").join("default");
        for uuid in [ublock, hud, other] {
            let idb = storage
                .join(format!("moz-extension+++{uuid}^userContextId=4294967295"))
                .join("idb");
            fs::create_dir_all(&idb).unwrap();
            fs::write(idb.join("data.sqlite"), uuid).unwrap();
        }
        assert_eq!(
            extension_storage(&profile).len(),
            2,
            "only uBlock and the HUD"
        );
        let dir = root.join("backups");
        let backup = create(&profile, &dir, "test").unwrap();
        assert!(verify(&backup.path).is_ok());
        let saved = backup.path.join("storage").join("default");
        assert!(saved
            .join(format!(
                "moz-extension+++{ublock}^userContextId=4294967295/idb/data.sqlite"
            ))
            .is_file());
        assert!(!saved
            .join(format!("moz-extension+++{other}^userContextId=4294967295"))
            .exists());
        // A lost uBlock setup comes back with the restore.
        let ub = storage.join(format!("moz-extension+++{ublock}^userContextId=4294967295"));
        fs::remove_dir_all(&ub).unwrap();
        restore(&backup.path, &profile).unwrap();
        assert_eq!(
            fs::read_to_string(ub.join("idb/data.sqlite")).unwrap(),
            ublock
        );
        assert!(extension_uuids("user_pref(\"other\", 1);").is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn backups_can_go_to_an_external_drive() {
        let data = Path::new("/home/ana/.local/share/oxidefox");
        assert_eq!(backups_dir_in(data, ""), data.join("backups"));
        assert_eq!(
            backups_dir_in(data, "/media/usb"),
            Path::new("/media/usb/OxideFox backups - oxidefox")
        );
        let work = Path::new("/home/ana/.local/share/oxidefox/users/Travail");
        assert_eq!(
            backups_dir_in(work, "/media/usb"),
            Path::new("/media/usb/OxideFox backups - Travail")
        );
    }

    #[test]
    fn the_engine_age_comes_from_its_build_id() {
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(days_from_civil(2000, 3, 1), 11_017);
        let today = days_from_civil(2026, 12, 2) as u64;
        let ini = "[App]\nVendor=Mozilla\nBuildID=20261104123456\n";
        assert_eq!(engine_age_days(ini, today), Some(28));
        assert_eq!(engine_age_days("BuildID=20261202000000", today), Some(0));
        // A build "from the future" (clock off) or garbage is not an age.
        assert_eq!(engine_age_days("BuildID=20270101000000", today), None);
        assert_eq!(engine_age_days("BuildID=nonsense", today), None);
        assert_eq!(engine_age_days("Version=140.0", today), None);
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("oxidefox-backup-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn interrupted_backups_are_cleaned_up_and_never_listed() {
        let root = temp_dir("interrupted");
        let profile = root.join("profile");
        let dir = root.join("backups");
        fs::create_dir_all(&profile).unwrap();
        fs::write(profile.join("places.sqlite"), "bookmarks").unwrap();
        // What a power cut in the middle of a backup leaves behind.
        let leftover = dir.join(".2026-01-01_120000-auto.partial");
        fs::create_dir_all(&leftover).unwrap();
        fs::write(leftover.join("places.sqlite"), "").unwrap();
        assert!(list(&dir).is_empty(), "a partial copy is not a backup");
        // Too recent: it may be a backup being written right now.
        assert_eq!(remove_interrupted(&dir, Duration::from_secs(3600)), 0);
        assert_eq!(remove_interrupted(&dir, Duration::ZERO), 1);
        assert!(!leftover.exists());
        let taken = create_keeping(&profile, &dir, "after", 3).unwrap();
        assert_eq!(verify(&taken.path).map(|n| n >= 2), Ok(true));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_failed_backup_is_remembered_until_one_succeeds() {
        let dir = temp_dir("last-error");
        assert_eq!(last_error(&dir), None);
        record_outcome(&dir, Some("disk full"));
        let shown = last_error(&dir).unwrap();
        assert!(shown.ends_with(" disk full"), "{shown}");
        record_outcome(&dir, None);
        assert_eq!(last_error(&dir), None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_backup_travels_as_one_compressed_file_with_its_settings() {
        let root = temp_dir("export");
        let profile = root.join("profile");
        let dir = root.join("backups");
        let other = root.join("other-pc");
        fs::create_dir_all(profile.join("bookmarkbackups")).unwrap();
        let places = "bookmarks ".repeat(5000);
        fs::write(profile.join("places.sqlite"), &places).unwrap();
        fs::write(profile.join("bookmarkbackups/b.jsonlz4"), "bk").unwrap();
        let taken = create_keeping(&profile, &dir, "carry", 3).unwrap();
        let file = root.join("carry.oxidefox-backup.tar.gz");
        let size = export(&taken.path, &file, Some("{\"theme\":\"dark\"}")).unwrap();
        assert!(
            size > 0 && size < places.len() as u64 / 4,
            "compressed: {size} bytes"
        );
        assert!(!file.with_extension("partial").exists());

        let imported = import(&file, &other).unwrap();
        assert_eq!(imported.name, taken.name);
        assert!(verify(&imported.path).unwrap() >= 3);
        assert_eq!(
            fs::read_to_string(imported.path.join("places.sqlite")).unwrap(),
            places
        );
        assert_eq!(
            fs::read_to_string(imported.path.join(EXPORT_SETTINGS)).unwrap(),
            "{\"theme\":\"dark\"}"
        );
        let again = import(&file, &other).unwrap();
        assert_eq!(again.name, format!("{}-imported", taken.name));
        assert_eq!(list(&other).len(), 2);
        assert!(fs::read_dir(&other)
            .unwrap()
            .flatten()
            .all(|e| !e.file_name().to_string_lossy().ends_with(".partial")));

        // A damaged backup is never exported; garbage is never imported.
        fs::write(taken.path.join("places.sqlite"), "tampered").unwrap();
        assert!(export(&taken.path, &root.join("bad.tar.gz"), None)
            .unwrap_err()
            .contains("damaged"));
        fs::write(root.join("garbage.tar.gz"), "not an archive").unwrap();
        assert!(import(&root.join("garbage.tar.gz"), &other).is_err());
        assert_eq!(list(&other).len(), 2);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_full_profile_moves_without_caches_and_the_old_one_is_kept_aside() {
        let root = temp_dir("full");
        let profile = root.join("a").join("profile");
        fs::create_dir_all(profile.join("cache2/entries")).unwrap();
        fs::create_dir_all(profile.join("extensions")).unwrap();
        fs::create_dir_all(profile.join("storage/default/https+++example.org")).unwrap();
        fs::write(profile.join("places.sqlite"), "bookmarks").unwrap();
        fs::write(profile.join("cache2/entries/x"), "cache").unwrap();
        fs::write(profile.join("extensions/addon.xpi"), "addon").unwrap();
        fs::write(
            profile.join("storage/default/https+++example.org/ls"),
            "site",
        )
        .unwrap();
        fs::write(profile.join("parent.lock"), "").unwrap();
        let file = root.join("full.tar.gz");
        assert!(export_full(&profile, &file, Some("{}")).unwrap() > 0);
        assert!(is_full_export(&file).unwrap());

        let target = root.join("b").join("profile");
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("places.sqlite"), "old pc").unwrap();
        let aside = import_full(&file, &target).unwrap().unwrap();
        assert_eq!(
            fs::read_to_string(aside.join("places.sqlite")).unwrap(),
            "old pc"
        );
        assert_eq!(
            fs::read_to_string(target.join("places.sqlite")).unwrap(),
            "bookmarks"
        );
        assert!(
            target.join("extensions/addon.xpi").is_file(),
            "extensions travel"
        );
        assert!(
            target
                .join("storage/default/https+++example.org/ls")
                .is_file(),
            "site data travels"
        );
        assert!(!target.join("cache2").exists(), "caches stay behind");
        assert!(!target.join("parent.lock").exists());
        assert!(root.join("b/oxidefox-settings.imported.json").is_file());
        assert!(is_full_export(&file).is_ok());

        // A backup export is not a full export, and the other way round.
        let dir = root.join("backups");
        let taken = create_keeping(&target, &dir, "x", 2).unwrap();
        let small = root.join("small.tar.gz");
        export(&taken.path, &small, None).unwrap();
        assert!(!is_full_export(&small).unwrap());
        assert!(import_full(&small, &target).is_err());
        assert!(import(&file, &root.join("other")).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn unsafe_archive_members_are_refused() {
        for good in [
            "2026-12-02_1200-manual/",
            "2026-12-02_1200-manual/places.sqlite",
            "oxidefox-settings.json",
            "a/b..c",
        ] {
            assert!(safe_member(good), "{good}");
        }
        for bad in [
            "",
            "/etc/passwd",
            "../x",
            "a/../../x",
            "C:/Windows/x",
            "a\\..\\x",
            "a/..",
        ] {
            assert!(!safe_member(bad), "{bad}");
        }
    }

    #[test]
    fn checksums_detect_altered_backups_and_restore_refuses_them() {
        let root = temp_dir("checksums");
        let profile = root.join("profile");
        let dir = root.join("backups");
        fs::create_dir_all(profile.join("bookmarkbackups")).unwrap();
        fs::write(profile.join("places.sqlite"), "bookmarks").unwrap();
        fs::write(profile.join("bookmarkbackups/b.jsonlz4"), "bk").unwrap();
        let taken = create_keeping(&profile, &dir, "sum", 2).unwrap();
        assert!(taken.path.join(CHECKSUMS).is_file());
        assert!(
            verify(&taken.path).unwrap() >= 3,
            "data files and the manifest"
        );
        assert!(total_size(&dir) >= taken.bytes);
        fs::write(taken.path.join("places.sqlite"), "tampered").unwrap();
        let bad = verify(&taken.path).unwrap_err();
        assert!(bad[0].contains("places.sqlite"));
        let err = restore(&taken.path, &profile).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidData);
        assert_eq!(
            fs::read_to_string(profile.join("places.sqlite")).unwrap(),
            "bookmarks"
        );
        for _ in 0..4 {
            create_keeping(&profile, &dir, "n", 2).unwrap();
        }
        assert_eq!(list(&dir).len(), 2);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn backup_restore_round_trip_and_pruning() {
        let root = temp_dir("roundtrip");
        let profile = root.join("profile");
        let dir = root.join("backups");
        fs::create_dir_all(profile.join("bookmarkbackups")).unwrap();
        assert!(!has_user_data(&profile));
        fs::write(profile.join("places.sqlite"), "bookmarks v1").unwrap();
        fs::write(profile.join("places.sqlite-wal"), "journal").unwrap();
        fs::write(profile.join("logins.json"), "{}").unwrap();
        fs::write(profile.join("bookmarkbackups/b.jsonlz4"), "bk").unwrap();
        fs::write(profile.join("cache2"), "not saved").unwrap();
        assert!(has_user_data(&profile));
        assert!(due(&dir, AUTO_INTERVAL));

        let first = create(&profile, &dir, "test").unwrap();
        assert!(first.name.ends_with("-test"));
        assert!(first.path.join("places.sqlite-wal").is_file());
        assert!(!first.path.join("cache2").exists());
        assert!(!due(&dir, AUTO_INTERVAL));
        assert!(due(&dir, Duration::from_secs(0)));

        fs::write(profile.join("places.sqlite"), "bookmarks v2 (broken)").unwrap();
        fs::write(profile.join("places.sqlite-shm"), "stale").unwrap();
        fs::remove_file(profile.join("bookmarkbackups/b.jsonlz4")).unwrap();
        restore(&first.path, &profile).unwrap();
        assert_eq!(
            fs::read_to_string(profile.join("places.sqlite")).unwrap(),
            "bookmarks v1"
        );
        assert!(!profile.join("places.sqlite-shm").exists());
        assert!(profile.join("bookmarkbackups/b.jsonlz4").is_file());

        for _ in 0..KEEP + 2 {
            create(&profile, &dir, "").unwrap();
        }
        assert_eq!(list(&dir).len(), KEEP);
        assert!(restore(&root, &profile).is_err(), "not a backup folder");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn versions_and_sizes() {
        let root = temp_dir("versions");
        fs::write(
            root.join("compatibility.ini"),
            "[Compatibility]\nLastVersion=140.0_20250101000000/20250101000000\n",
        )
        .unwrap();
        fs::write(root.join("application.ini"), "[App]\nVersion=141.0\n").unwrap();
        assert_eq!(profile_gecko_version(&root).as_deref(), Some("140.0"));
        assert_eq!(engine_version(&root).as_deref(), Some("141.0"));
        assert_eq!(human_size(512), "512 B");
        assert_eq!(human_size(3 * 1024 * 1024), "3.0 MB");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn queued_actions_run_once_with_a_safety_copy() {
        let root = temp_dir("pending");
        let profile = root.join("profile");
        let dir = root.join("backups");
        fs::create_dir_all(&profile).unwrap();
        fs::write(profile.join("places.sqlite"), "v1").unwrap();
        assert_eq!(run_pending(&profile, &dir), None, "nothing queued");

        request(&dir, &Pending::Backup).unwrap();
        assert_eq!(pending(&dir), Some(Pending::Backup));
        let report = run_pending(&profile, &dir).unwrap().unwrap();
        assert!(report.starts_with("backup: "), "{report}");
        assert_eq!(pending(&dir), None, "an action runs once");
        let first = list(&dir).remove(0);
        assert_eq!(label_of(&first.name), "manual");

        fs::write(profile.join("places.sqlite"), "v2").unwrap();
        assert!(request(&dir, &Pending::Restore("nope".into())).is_err());
        assert!(request(&dir, &Pending::Restore("../profile".into())).is_err());
        request(&dir, &Pending::Restore(first.name.clone())).unwrap();
        let report = run_pending(&profile, &dir).unwrap().unwrap();
        assert!(report.contains("previous state saved as"), "{report}");
        assert_eq!(
            fs::read_to_string(profile.join("places.sqlite")).unwrap(),
            "v1"
        );
        let labels: Vec<String> = list(&dir)
            .iter()
            .map(|b| label_of(&b.name).to_string())
            .collect();
        assert!(labels.contains(&"before-restore".to_string()), "{labels:?}");

        request(&dir, &Pending::Backup).unwrap();
        cancel(&dir);
        assert_eq!(pending(&dir), None);
        assert_eq!(
            label_of("2026-12-03_041500-before-gecko-141.0"),
            "before-gecko-141.0"
        );
        let _ = fs::remove_dir_all(root);
    }
}
