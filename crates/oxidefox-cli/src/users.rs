//! Separate OxideFox profiles ("Perso", "Travail", …).
//!
//! The main profile lives in the data root (`%LOCALAPPDATA%\OxideFox`); each
//! extra one in `<root>/users/<name>/` with its own `config.json`, profile,
//! backups, logs and a shortcut that starts `OxideFox --user <name>`. Each
//! profile gets its own daemon / debugger ports so they can run side by side.
//! The path rules are in [`crate::launch`] ([`launch::default_profile_dir`]).

use std::path::{Path, PathBuf};
use std::process::{Child, Command};

use crate::config::{self, Config};
use crate::launch;
use crate::profile::DEFAULT_DAEMON_PORT;
use crate::shortcuts::{self, Place};

/// What [`create`] did.
#[derive(Debug)]
pub struct Created {
    /// The new profile's data folder.
    pub dir: PathBuf,
    /// Its daemon port (the debugger port is the next one).
    pub daemon_port: u16,
    /// Its debugger (RDP) port.
    pub rdp_port: u16,
    /// Shortcuts written.
    pub shortcuts: Vec<PathBuf>,
    /// Shortcuts that could not be written, with the reason.
    pub shortcut_errors: Vec<String>,
}

/// The first daemon / debugger port pair, in steps of 10 from the defaults,
/// that no other OxideFox profile uses.
pub fn free_port_pair(used: &[u16]) -> (u16, u16) {
    let mut daemon = DEFAULT_DAEMON_PORT;
    while used.contains(&daemon) || used.contains(&(daemon + 1)) {
        daemon += 10;
    }
    (daemon, daemon + 1)
}

/// Accent colours handed to new profiles, so their windows can be told
/// apart (the welcome page's palette, the default orange first).
pub const PROFILE_ACCENTS: &[&str] = &[
    "#ff4f00", "#2563eb", "#10b981", "#8b5cf6", "#ec4899", "#f59e0b", "#06b6d4", "#ef4444",
];

/// The settings of every existing profile, the main one first.
fn existing_configs(env_var: &dyn Fn(&str) -> Option<String>) -> Vec<Config> {
    let root = launch::data_root(env_var);
    let users = launch::users_dir(env_var);
    std::iter::once(root)
        .chain(
            launch::list_users(env_var)
                .into_iter()
                .map(|u| users.join(u)),
        )
        .map(|dir| config::load(&config::config_path(&dir)).config)
        .collect()
}

/// Profiles set to the same daemon or debugger port, which cannot run side
/// by side: `"Travail and Perso share port 9487"`, one entry per clash.
pub fn port_clashes(env_var: &dyn Fn(&str) -> Option<String>) -> Vec<String> {
    let names: Vec<String> = std::iter::once("main".to_string())
        .chain(launch::list_users(env_var))
        .collect();
    let configs = existing_configs(env_var);
    let mut clashes = Vec::new();
    for (i, a) in configs.iter().enumerate() {
        for (j, b) in configs.iter().enumerate().skip(i + 1) {
            let shared = [a.daemon_port, a.rdp_port]
                .into_iter()
                .find(|p| *p == b.daemon_port || *p == b.rdp_port);
            if let Some(port) = shared {
                clashes.push(format!("{} and {} share port {port}", names[i], names[j]));
            }
        }
    }
    clashes
}

/// A new profile's settings: the defaults, with the main profile's language,
/// look and search engine, free ports, and an accent no profile uses yet.
pub fn fresh_config(existing: &[Config]) -> Config {
    let used: Vec<u16> = existing
        .iter()
        .flat_map(|c| [c.daemon_port, c.rdp_port])
        .collect();
    let (daemon_port, rdp_port) = free_port_pair(&used);
    let accent = PROFILE_ACCENTS
        .iter()
        .find(|a| !existing.iter().any(|c| c.accent.eq_ignore_ascii_case(a)))
        .unwrap_or(&PROFILE_ACCENTS[existing.len() % PROFILE_ACCENTS.len()]);
    let mut fresh = Config {
        daemon_port,
        rdp_port,
        accent: (*accent).to_string(),
        ..Config::default()
    };
    if let Some(main) = existing.first() {
        fresh.language = main.language.clone();
        fresh.theme = main.theme;
        fresh.site_theme = main.site_theme.clone();
        fresh.density = main.density.clone();
        fresh.font_size = main.font_size;
        fresh.search = main.search.clone();
    }
    fresh
}

/// The desktop launcher's flag for a guest session (`OxideFox --guest`).
pub const GUEST_FLAG: &str = "--guest";

/// Accent of guest windows (neutral grey, so they read as temporary).
pub const GUEST_ACCENT: &str = "#6b7280";

fn port_free(port: u16) -> bool {
    std::net::TcpListener::bind(("127.0.0.1", port)).is_ok()
}

/// Prepare a guest session: a fresh data folder in the temporary directory
/// with the main profile's look and language, privacy defaults, no session
/// restore, and ports no profile uses (nor anything else right now).
/// Point `OXIDEFOX_HOME` at it, run, then delete it.
pub fn guest_home(env_var: &dyn Fn(&str) -> Option<String>) -> Result<PathBuf, String> {
    let existing = existing_configs(env_var);
    let mut guest = fresh_config(&existing);
    let mut used: Vec<u16> = existing
        .iter()
        .flat_map(|c| [c.daemon_port, c.rdp_port])
        .collect();
    while !(port_free(guest.daemon_port) && port_free(guest.rdp_port)) {
        used.extend([guest.daemon_port, guest.rdp_port]);
        (guest.daemon_port, guest.rdp_port) = free_port_pair(&used);
        if guest.daemon_port > 60000 {
            return Err("no free port pair for a guest session".into());
        }
    }
    guest.accent = GUEST_ACCENT.into();
    guest.restore_session = false;
    guest.passwords = false;
    clean_stale_guests(&std::env::temp_dir(), std::time::Duration::from_secs(600));
    let dir = std::env::temp_dir().join(format!("oxidefox-guest-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    config::save(&config::config_path(&dir), &guest)?;
    Ok(dir)
}

/// Delete the guest folders in `temp` that a crash or a power cut left
/// behind: not this process's, not in use by a running browser (its
/// profile is locked), and untouched for at least `quiet` (a session that
/// is just starting has no lock yet). Returns how many were removed.
pub fn clean_stale_guests(temp: &Path, quiet: std::time::Duration) -> usize {
    let own = format!("oxidefox-guest-{}", std::process::id());
    let Ok(entries) = std::fs::read_dir(temp) else {
        return 0;
    };
    let mut removed = 0;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(pid) = name.strip_prefix("oxidefox-guest-") else {
            continue;
        };
        if name == own || pid.parse::<u32>().is_err() {
            continue;
        }
        let dir = entry.path();
        let recent = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.elapsed().ok())
            .map_or(true, |age| age < quiet);
        if recent || crate::launch::profile_locked(&dir.join("profile")) {
            continue;
        }
        if std::fs::remove_dir_all(&dir).is_ok() {
            removed += 1;
        }
    }
    removed
}

/// Start `exe` (the desktop launcher) as an independent guest session.
pub fn open_guest(exe: &Path) -> std::io::Result<Child> {
    Command::new(exe)
        .arg(GUEST_FLAG)
        .env_remove(launch::USER_ENV)
        .spawn()
}

/// Create the profile `name` with free ports and, when `launcher` (the
/// `OxideFox(.exe)` path and an optional icon) is given, a menu shortcut —
/// plus a desktop one with `desktop`.
pub fn create(
    env_var: &dyn Fn(&str) -> Option<String>,
    name: &str,
    launcher: Option<(&Path, Option<&Path>)>,
    desktop: bool,
) -> Result<Created, String> {
    if !launch::valid_user_name(name) {
        return Err(format!(
            "invalid profile name {name:?}: use 1-32 letters, digits, '-' or '_'"
        ));
    }
    if launch::list_users(env_var)
        .iter()
        .any(|u| u.eq_ignore_ascii_case(name))
    {
        return Err(format!("the profile {name} already exists"));
    }
    let fresh = fresh_config(&existing_configs(env_var));
    let (daemon_port, rdp_port) = (fresh.daemon_port, fresh.rdp_port);
    let dir = launch::users_dir(env_var).join(name);
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    config::save(&config::config_path(&dir), &fresh)?;
    let mut created = Created {
        dir,
        daemon_port,
        rdp_port,
        shortcuts: Vec::new(),
        shortcut_errors: Vec::new(),
    };
    if let Some((exe, icon)) = launcher {
        let places: &[Place] = if desktop {
            &[Place::Menu, Place::Desktop]
        } else {
            &[Place::Menu]
        };
        for place in places {
            match shortcuts::create_for(*place, exe, icon, Some(name)) {
                Ok(path) => created.shortcuts.push(path),
                Err(err) => created.shortcut_errors.push(err.to_string()),
            }
        }
    }
    Ok(created)
}

/// Profile entries a copy leaves out: caches the engine rebuilds and the
/// lock files of a running engine.
const NOT_COPIED: &[&str] = &[
    "cache2",
    "startupCache",
    "thumbnails",
    "jumpListCache",
    "shader-cache",
    "safebrowsing-updating",
    "OfflineCache",
    "parent.lock",
    "lock",
    ".parentlock",
];

fn copy_profile(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name();
        if NOT_COPIED.iter().any(|n| name == std::ffi::OsStr::new(n)) {
            continue;
        }
        let target = to.join(&name);
        let kind = entry.file_type()?;
        if kind.is_dir() {
            copy_profile(&entry.path(), &target)?;
        } else if kind.is_file() {
            std::fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

/// Create the profile `to` as a copy of `from` (`None`: the main profile):
/// bookmarks, passwords, cookies, extensions and settings, with its own
/// ports and colour. The source must not be running (its databases would
/// be copied half-written).
pub fn duplicate(
    env_var: &dyn Fn(&str) -> Option<String>,
    from: Option<&str>,
    to: &str,
    launcher: Option<(&Path, Option<&Path>)>,
) -> Result<Created, String> {
    let source = match from {
        None => launch::data_root(env_var),
        Some(name) => {
            let found = launch::list_users(env_var)
                .into_iter()
                .find(|u| u.eq_ignore_ascii_case(name))
                .ok_or_else(|| format!("no profile named {name}"))?;
            launch::users_dir(env_var).join(found)
        }
    };
    let source_profile = source.join("profile");
    if launch::profile_locked(&source_profile) {
        return Err(format!(
            "close OxideFox ({}) first: a running profile cannot be copied safely",
            from.unwrap_or("main profile")
        ));
    }
    let created = create(env_var, to, launcher, true)?;
    let fresh = config::load(&config::config_path(&created.dir)).config;
    let mut copied = config::load(&config::config_path(&source)).config;
    copied.daemon_port = fresh.daemon_port;
    copied.rdp_port = fresh.rdp_port;
    copied.accent = fresh.accent;
    config::save(&config::config_path(&created.dir), &copied)?;
    if source_profile.is_dir() {
        copy_profile(&source_profile, &created.dir.join("profile"))
            .map_err(|e| format!("copy of {}: {e}", source_profile.display()))?;
    }
    Ok(created)
}

/// Remove the profile `name` from OxideFox: its shortcuts go away and its
/// folder moves to `<data>/removed-profiles/<name>-<time>` (kept until the
/// user deletes it, so a mistaken click loses nothing). Refuses the main
/// profile, the profile asking (`current`) and a profile that is running.
/// Returns where the data went.
pub fn remove(
    env_var: &dyn Fn(&str) -> Option<String>,
    name: &str,
    current: Option<&str>,
) -> Result<PathBuf, String> {
    let Some(name) = launch::list_users(env_var)
        .into_iter()
        .find(|u| u.eq_ignore_ascii_case(name))
    else {
        return Err(format!("no profile named {name}"));
    };
    if current.is_some_and(|c| c.eq_ignore_ascii_case(&name)) {
        return Err(format!(
            "{name} is the profile in use: open another one to remove it"
        ));
    }
    let dir = launch::users_dir(env_var).join(&name);
    if launch::profile_locked(&dir.join("profile")) {
        return Err(format!("close OxideFox ({name}) first"));
    }
    for place in [Place::Menu, Place::Desktop] {
        let _ = shortcuts::remove_for(place, Some(&name));
    }
    let bin = launch::data_root(env_var).join("removed-profiles");
    std::fs::create_dir_all(&bin).map_err(|e| format!("{}: {e}", bin.display()))?;
    let stamp = crate::resilience::now_stamp().replace([':', ' '], "-");
    let target = bin.join(format!("{name}-{stamp}"));
    std::fs::rename(&dir, &target).map_err(|e| format!("{}: {e}", dir.display()))?;
    Ok(target)
}

/// Start `exe` (the desktop launcher) on the profile `name` (`None`: the
/// main profile) as an independent process.
pub fn open(exe: &Path, name: Option<&str>) -> std::io::Result<Child> {
    open_url(exe, name, None)
}

/// Open the profile `name` (the default one with `None`) on `url` (a tab
/// moved from another profile); `url` must be a web address.
pub fn open_url(exe: &Path, name: Option<&str>, url: Option<&str>) -> std::io::Result<Child> {
    let mut command = Command::new(exe);
    command.args(["--user", name.unwrap_or("default")]);
    if let Some(url) = url {
        if !movable_url(url) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "only web addresses move to another profile",
            ));
        }
        command.arg(url);
    }
    command.env_remove(launch::USER_ENV).spawn()
}

/// Whether `url` may be handed to another profile: an http(s) address of
/// reasonable length, never an option (`-…`) or a local file.
pub fn movable_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    (lower.starts_with("https://") || lower.starts_with("http://"))
        && url.len() <= 8192
        && !url.chars().any(|c| c.is_whitespace() || c.is_control())
}

#[cfg(test)]
// Tests change one setting at a time on top of the defaults, for readability.
#[allow(clippy::field_reassign_with_default)]
mod tests {
    use super::*;

    #[test]
    fn only_web_addresses_move_to_another_profile() {
        assert!(movable_url("https://mail.google.com/mail/u/0/#inbox"));
        assert!(movable_url("http://localhost:3000/"));
        for bad in [
            "file:///C:/Windows/win.ini",
            "-safe-mode",
            "about:config",
            "javascript:alert(1)",
            "https://a.b/ --remote-debugging-port=1",
        ] {
            assert!(!movable_url(bad), "{bad}");
        }
    }

    #[test]
    fn guest_folders_left_by_a_crash_are_cleaned() {
        let temp = std::env::temp_dir().join(format!("oxidefox-guests-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&temp);
        let stale = temp.join("oxidefox-guest-4242");
        let other = temp.join("oxidefox-guest-notes");
        let own = temp.join(format!("oxidefox-guest-{}", std::process::id()));
        for dir in [&stale, &other, &own] {
            std::fs::create_dir_all(dir.join("profile")).unwrap();
        }
        // Just created: a session may be starting.
        assert_eq!(
            clean_stale_guests(&temp, std::time::Duration::from_secs(600)),
            0
        );
        assert_eq!(clean_stale_guests(&temp, std::time::Duration::ZERO), 1);
        assert!(!stale.exists() && other.exists() && own.exists());
        let _ = std::fs::remove_dir_all(&temp);
    }

    #[test]
    fn port_pairs_skip_the_used_ones() {
        assert_eq!(free_port_pair(&[]), (9477, 9478));
        assert_eq!(free_port_pair(&[9477, 9478]), (9487, 9488));
        assert_eq!(free_port_pair(&[9477, 9478, 9488]), (9497, 9498));
    }

    #[test]
    fn fresh_profiles_inherit_the_look_but_not_the_rest() {
        let mut main = Config::default();
        main.language = "fr".into();
        main.adblock = false;
        main.font_size = 18;
        let fresh = fresh_config(&[main]);
        assert_eq!((fresh.language.as_str(), fresh.font_size), ("fr", 18));
        assert!(fresh.adblock, "privacy settings start from the defaults");
        assert_eq!(fresh.daemon_port, 9487);
    }

    #[test]
    fn create_writes_a_config_with_free_ports() {
        let root = std::env::temp_dir().join(format!("oxidefox-users-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let home = root.display().to_string();
        let env = move |name: &str| match name {
            "XDG_DATA_HOME" | "LOCALAPPDATA" | "HOME" => Some(home.clone()),
            _ => None,
        };
        let first = create(&env, "Travail", None, false).unwrap();
        assert_eq!((first.daemon_port, first.rdp_port), (9487, 9488));
        let second = create(&env, "Perso", None, false).unwrap();
        assert_eq!(second.daemon_port, 9497);
        let saved = config::load(&config::config_path(&first.dir)).config;
        assert_eq!(saved.daemon_port, 9487);
        assert_eq!(saved.accent, "#2563eb", "the main profile keeps the orange");
        let saved = config::load(&config::config_path(&second.dir)).config;
        assert_eq!(saved.accent, "#10b981");
        assert_eq!(launch::list_users(&env), ["Perso", "Travail"]);
        assert!(create(&env, "travail", None, false).is_err());
        assert!(create(&env, "a/b", None, false).is_err());
        // Duplicating copies the settings and the profile, not the ports.
        let perso = launch::users_dir(&env).join("Perso");
        std::fs::create_dir_all(perso.join("profile/cache2")).unwrap();
        std::fs::write(perso.join("profile/places.sqlite"), b"bookmarks").unwrap();
        std::fs::write(perso.join("profile/cache2/entry"), b"cache").unwrap();
        let copy = duplicate(&env, Some("perso"), "Copie", None).unwrap();
        assert_eq!(
            std::fs::read(copy.dir.join("profile/places.sqlite")).unwrap(),
            b"bookmarks"
        );
        assert!(
            !copy.dir.join("profile/cache2").exists(),
            "caches are not copied"
        );
        let copied = config::load(&config::config_path(&copy.dir)).config;
        assert_ne!(copied.daemon_port, 9497, "its own ports");
        assert!(duplicate(&env, Some("nobody"), "X", None).is_err());
        assert!(
            duplicate(&env, None, "Copie", None).is_err(),
            "names are unique"
        );
        assert!(remove(&env, "Copie", None).is_ok());
        // A guest session gets its own folder, ports and grey accent.
        let guest = guest_home(&env).unwrap();
        let saved = config::load(&config::config_path(&guest)).config;
        assert_eq!(saved.accent, GUEST_ACCENT);
        assert!(!saved.restore_session && !saved.passwords);
        assert!(
            ![9477, 9487, 9497].contains(&saved.daemon_port),
            "{}",
            saved.daemon_port
        );
        let _ = std::fs::remove_dir_all(&guest);
        // Removing: never the profile in use; the data is kept aside.
        assert!(remove(&env, "Perso", Some("perso")).is_err());
        assert!(remove(&env, "Nobody", None).is_err());
        let kept = remove(&env, "perso", Some("Travail")).unwrap();
        assert!(kept.join("config.json").is_file(), "{}", kept.display());
        assert_eq!(launch::list_users(&env), ["Travail"]);
        let _ = std::fs::remove_dir_all(&root);
    }
}
