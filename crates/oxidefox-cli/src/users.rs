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

/// The ports every existing profile (the main one included) is set to use.
fn used_ports(env_var: &dyn Fn(&str) -> Option<String>) -> Vec<u16> {
    let root = launch::data_root(env_var);
    let users = launch::users_dir(env_var);
    std::iter::once(root)
        .chain(
            launch::list_users(env_var)
                .into_iter()
                .map(|u| users.join(u)),
        )
        .flat_map(|dir| {
            let loaded = config::load(&config::config_path(&dir)).config;
            [loaded.daemon_port, loaded.rdp_port]
        })
        .collect()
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
    let (daemon_port, rdp_port) = free_port_pair(&used_ports(env_var));
    let dir = launch::users_dir(env_var).join(name);
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let fresh = Config {
        daemon_port,
        rdp_port,
        ..Config::default()
    };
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

/// Start `exe` (the desktop launcher) on the profile `name` (`None`: the
/// main profile) as an independent process.
pub fn open(exe: &Path, name: Option<&str>) -> std::io::Result<Child> {
    Command::new(exe)
        .args(["--user", name.unwrap_or("default")])
        .env_remove(launch::USER_ENV)
        .spawn()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn port_pairs_skip_the_used_ones() {
        assert_eq!(free_port_pair(&[]), (9477, 9478));
        assert_eq!(free_port_pair(&[9477, 9478]), (9487, 9488));
        assert_eq!(free_port_pair(&[9477, 9478, 9488]), (9497, 9498));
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
        assert_eq!(launch::list_users(&env), ["Perso", "Travail"]);
        assert!(create(&env, "travail", None, false).is_err());
        assert!(create(&env, "a/b", None, false).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }
}
