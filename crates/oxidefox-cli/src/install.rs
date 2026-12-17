//! Installing the extracted release for the current user, and removing it.
//!
//! `oxidefox install` copies the OxideFox folder to
//! `%LOCALAPPDATA%\Programs\OxideFox` (no administrator rights needed),
//! creates the Start-menu shortcut and lists OxideFox in Windows'
//! "Installed apps", whose *Uninstall* button runs `oxidefox uninstall`.
//! Linux uses `~/.local/opt/oxidefox`. Everything goes through `reg.exe`
//! and plain file copies: no installer framework, no PowerShell.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use crate::default_browser::{reg_add_args, RegValue};
use crate::launch;

/// The "Installed apps" entry of OxideFox (per user).
pub const UNINSTALL_KEY: &str =
    r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\OxideFox";

/// Entries of the release folder that are never copied: a portable
/// profile, and a previous update's leftovers.
const NOT_INSTALLED: &[&str] = &["data", "portable.txt"];

/// Where `oxidefox install` puts OxideFox for this user.
pub fn install_dir(env_var: &dyn Fn(&str) -> Option<String>) -> PathBuf {
    if cfg!(windows) {
        let base = env_var("LOCALAPPDATA").unwrap_or_else(|| ".".into());
        PathBuf::from(base).join("Programs").join("OxideFox")
    } else {
        PathBuf::from(env_var("HOME").unwrap_or_else(|| ".".into())).join(".local/opt/oxidefox")
    }
}

/// The registry values of the "Installed apps" entry for an installation
/// in `dir` (`REG_SZ` only: `reg.exe` writes them one by one).
pub fn uninstall_entries(dir: &Path, version: &str) -> Vec<RegValue> {
    let exe = dir.join("OxideFox.exe").display().to_string();
    let cli = dir.join("oxidefox-cli.exe").display().to_string();
    let value = |name: &str, data: String| RegValue {
        key: UNINSTALL_KEY.to_string(),
        name: Some(name.to_string()),
        data,
    };
    vec![
        value("DisplayName", "OxideFox".into()),
        value("DisplayVersion", version.trim_start_matches('v').into()),
        value("Publisher", "OxideFox".into()),
        value("DisplayIcon", format!("{exe},0")),
        value("InstallLocation", dir.display().to_string()),
        value("UninstallString", format!("\"{cli}\" uninstall")),
        value("QuietUninstallString", format!("\"{cli}\" uninstall --yes")),
        value(
            "URLInfoAbout",
            "https://github.com/Pineapple-Dev-s/oxidefox".into(),
        ),
    ]
}

fn copy_tree(from: &Path, to: &Path, top: bool) -> io::Result<u64> {
    fs::create_dir_all(to)?;
    let mut bytes = 0;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name();
        if top
            && NOT_INSTALLED
                .iter()
                .any(|n| name == std::ffi::OsStr::new(n))
        {
            continue;
        }
        let target = to.join(&name);
        let kind = entry.file_type()?;
        if kind.is_dir() {
            bytes += copy_tree(&entry.path(), &target, false)?;
        } else if kind.is_file() {
            bytes += fs::copy(entry.path(), &target)?;
        }
    }
    Ok(bytes)
}

/// Whether `dir` looks like an extracted OxideFox release.
pub fn is_release_folder(dir: &Path) -> bool {
    dir.join("gecko").is_dir()
        && dir.join("browser-ui").is_dir()
        && (dir.join("OxideFox.exe").is_file() || dir.join("OxideFox").is_file())
}

/// Copy the release in `from` to `to` (replacing an older installation
/// there). Returns the bytes copied.
pub fn copy_release(from: &Path, to: &Path) -> Result<u64, String> {
    if !is_release_folder(from) {
        return Err(format!(
            "{} is not an extracted OxideFox folder (gecko/, browser-ui/ and OxideFox are needed)",
            from.display()
        ));
    }
    let same = match (fs::canonicalize(from), fs::canonicalize(to)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    };
    if same {
        return Err(format!("OxideFox is already installed in {}", to.display()));
    }
    if launch::profile_locked(&launch::data_root(&|n| std::env::var(n).ok()).join("profile"))
        && to.exists()
    {
        return Err("close OxideFox first: the installed copy is in use".into());
    }
    // Replace whole folders so files dropped by a newer release go away.
    for name in ["gecko", "browser-ui"] {
        let _ = fs::remove_dir_all(to.join(name));
    }
    copy_tree(from, to, true).map_err(|e| format!("copy to {}: {e}", to.display()))
}

/// Write the "Installed apps" entry (Windows; nothing elsewhere).
pub fn register(dir: &Path, version: &str) -> Result<(), String> {
    if !cfg!(windows) {
        return Ok(());
    }
    for entry in uninstall_entries(dir, version) {
        let status = std::process::Command::new("reg")
            .args(reg_add_args(&entry))
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map_err(|e| format!("reg: {e}"))?;
        if !status.success() {
            return Err(format!("could not write {UNINSTALL_KEY}"));
        }
    }
    Ok(())
}

/// Remove the "Installed apps" entry (Windows; nothing elsewhere).
pub fn unregister() {
    if cfg!(windows) {
        let _ = std::process::Command::new("reg")
            .args(["delete", UNINSTALL_KEY, "/f"])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
    }
}

/// Delete the program folder `dir`. A running Windows executable cannot
/// delete itself, so there a hidden `cmd` waits two seconds (this process
/// has exited by then) and removes the folder.
pub fn remove_program_folder(dir: &Path) -> io::Result<()> {
    if cfg!(windows) {
        let script = format!(
            "/d /c \"ping -n 3 127.0.0.1 >nul & rmdir /s /q \"{}\"\"",
            dir.display()
        );
        let mut command = std::process::Command::new("cmd");
        command
            // A folder that is some process's working directory cannot go.
            .current_dir(std::env::temp_dir())
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // cmd.exe has its own quoting: hand it the line untouched.
            command.raw_arg(&script);
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            const DETACHED_PROCESS: u32 = 0x0000_0008;
            command.creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS);
        }
        #[cfg(not(windows))]
        let _ = script;
        command.spawn().map(|_| ())
    } else {
        fs::remove_dir_all(dir)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_installed_apps_entry_points_at_the_installation() {
        let dir = Path::new(r"C:\Users\Ana\AppData\Local\Programs\OxideFox");
        let entries = uninstall_entries(dir, "v0.7.0-preview.1");
        let get = |name: &str| {
            entries
                .iter()
                .find(|e| e.name.as_deref() == Some(name))
                .map(|e| e.data.clone())
                .unwrap()
        };
        assert_eq!(get("DisplayName"), "OxideFox");
        assert_eq!(get("DisplayVersion"), "0.7.0-preview.1");
        assert!(get("UninstallString").ends_with("oxidefox-cli.exe\" uninstall"));
        assert!(get("DisplayIcon").ends_with("OxideFox.exe,0"));
        assert!(entries.iter().all(|e| e.key == UNINSTALL_KEY));
    }

    #[test]
    fn install_dir_needs_no_administrator() {
        let env = |name: &str| match name {
            "LOCALAPPDATA" => Some(r"C:\Users\Ana\AppData\Local".to_string()),
            "HOME" => Some("/home/ana".to_string()),
            _ => None,
        };
        let dir = install_dir(&env).display().to_string();
        if cfg!(windows) {
            assert!(dir.ends_with(r"Programs\OxideFox"), "{dir}");
        } else {
            assert_eq!(dir, "/home/ana/.local/opt/oxidefox");
        }
    }

    #[test]
    fn a_release_folder_is_copied_without_its_portable_data() {
        let root = std::env::temp_dir().join(format!("oxidefox-install-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let from = root.join("extracted");
        for dir in ["gecko", "browser-ui/pages", "data/profile"] {
            fs::create_dir_all(from.join(dir)).unwrap();
        }
        fs::write(from.join("OxideFox"), b"exe").unwrap();
        fs::write(from.join("browser-ui/pages/start.html"), b"<p>").unwrap();
        fs::write(from.join("portable.txt"), b"").unwrap();
        let to = root.join("installed");
        assert!(copy_release(&root, &to).is_err(), "not a release folder");
        copy_release(&from, &to).unwrap();
        assert!(to.join("browser-ui/pages/start.html").is_file());
        assert!(!to.join("data").exists() && !to.join("portable.txt").exists());
        assert!(copy_release(&to, &to).is_err(), "already there");
        remove_program_folder(&to).unwrap();
        // Windows removes the folder a moment later, from a hidden `cmd`.
        for _ in 0..100 {
            if !to.exists() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        assert!(!to.exists());
        let _ = fs::remove_dir_all(&root);
    }
}
