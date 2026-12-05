//! Desktop integration: Start-menu / desktop shortcuts on Windows, a
//! `.desktop` entry on Linux.
//!
//! OxideFox is a portable folder, so shortcuts point at wherever the user
//! extracted it. The launcher records the target in `shortcut-target.txt`
//! and refreshes the shortcuts when the folder moves.

use std::env;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Command;

/// Where shortcuts go.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Place {
    /// Start menu (Windows) or the applications menu (Linux).
    Menu,
    /// The desktop.
    Desktop,
}

/// Path of the shortcut file for `place`.
pub fn shortcut_path(place: Place, env_var: &dyn Fn(&str) -> Option<String>) -> Option<PathBuf> {
    shortcut_path_for(place, None, env_var)
}

/// The shortcut's display name: `OxideFox` or `OxideFox (Travail)`.
pub fn display_name(user: Option<&str>) -> String {
    match user {
        Some(user) => format!("OxideFox ({user})"),
        None => "OxideFox".into(),
    }
}

/// Path of the shortcut file for `place` that opens the OxideFox profile
/// `user` (`None`: the main profile).
pub fn shortcut_path_for(
    place: Place,
    user: Option<&str>,
    env_var: &dyn Fn(&str) -> Option<String>,
) -> Option<PathBuf> {
    let lnk = format!("{}.lnk", display_name(user));
    let desktop = match user {
        Some(user) => format!("oxidefox-{}.desktop", user.to_lowercase()),
        None => "oxidefox.desktop".into(),
    };
    if cfg!(windows) {
        match place {
            Place::Menu => env_var("APPDATA").map(|d| {
                PathBuf::from(d)
                    .join("Microsoft\\Windows\\Start Menu\\Programs")
                    .join(&lnk)
            }),
            Place::Desktop => {
                env_var("USERPROFILE").map(|d| PathBuf::from(d).join("Desktop").join(&lnk))
            }
        }
    } else if cfg!(target_os = "macos") {
        None
    } else {
        let home = env_var("HOME").map(PathBuf::from)?;
        match place {
            Place::Menu => Some(
                env_var("XDG_DATA_HOME")
                    .map(PathBuf::from)
                    .unwrap_or_else(|| home.join(".local/share"))
                    .join("applications")
                    .join(&desktop),
            ),
            Place::Desktop => Some(home.join("Desktop").join(&desktop)),
        }
    }
}

/// Whether the shortcut file `shortcut` opens `exe`: a `.lnk` holds the
/// target path (ANSI or UTF-16), a `.desktop` entry its `Exec=` line.
/// `None` when there is no shortcut. Windows paths compare ignoring case.
pub fn points_to(shortcut: &Path, exe: &Path) -> Option<bool> {
    let bytes = fs::read(shortcut).ok()?;
    let target = exe.display().to_string();
    let insensitive = cfg!(windows) || target.contains('\\');
    let fold = |s: &str| {
        if insensitive {
            s.to_ascii_lowercase()
        } else {
            s.to_string()
        }
    };
    let target = fold(&target);
    if fold(&String::from_utf8_lossy(&bytes)).contains(&target) {
        return Some(true);
    }
    // UTF-16LE strings may start at an even or an odd offset.
    let found = (0..2).any(|start| {
        let wide: Vec<u16> = bytes[start.min(bytes.len())..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        fold(&String::from_utf16_lossy(&wide)).contains(&target)
    });
    Some(found)
}

/// The freedesktop entry for `exe` with `icon`.
pub fn desktop_entry(exe: &Path, icon: Option<&Path>) -> String {
    desktop_entry_for(exe, icon, None)
}

/// The freedesktop entry for `exe` with `icon`, opening the OxideFox
/// profile `user` (`None`: the main profile).
pub fn desktop_entry_for(exe: &Path, icon: Option<&Path>, user: Option<&str>) -> String {
    let quote = |p: &Path| {
        let mut command = format!("\"{}\"", p.display().to_string().replace('"', "\\\""));
        if let Some(user) = user {
            command.push_str(&format!(" --user {user}"));
        }
        command
    };
    let mut entry = format!(
        "[Desktop Entry]\nType=Application\nName={}\nGenericName=Web Browser\nGenericName[fr]=Navigateur web\n\
         Comment=The hardened, AI-native browser\nComment[fr]=Le navigateur durci et pensé pour l'IA\n\
         Exec={} %u\nTerminal=false\nCategories=Network;WebBrowser;\n\
         MimeType=text/html;text/xml;application/xhtml+xml;x-scheme-handler/http;x-scheme-handler/https;\n\
         StartupWMClass=OxideFox\nActions=new-window;\n",
        display_name(user),
        quote(exe)
    );
    if let Some(icon) = icon {
        entry.push_str(&format!("Icon={}\n", icon.display()));
    }
    entry.push_str(&format!(
        "\n[Desktop Action new-window]\nName=New Window\nName[fr]=Nouvelle fenêtre\nExec={}\n",
        quote(exe)
    ));
    entry
}

/// The PowerShell snippet that writes a `.lnk` with WScript.Shell.
pub fn powershell_lnk_script(lnk: &Path, exe: &Path, icon: Option<&Path>) -> String {
    powershell_lnk_script_for(lnk, exe, icon, None)
}

/// The PowerShell snippet that writes a `.lnk` opening the OxideFox
/// profile `user` (`None`: the main profile).
pub fn powershell_lnk_script_for(
    lnk: &Path,
    exe: &Path,
    icon: Option<&Path>,
    user: Option<&str>,
) -> String {
    let q = |p: &Path| p.display().to_string().replace('\'', "''");
    let workdir = exe.parent().unwrap_or_else(|| Path::new("."));
    let mut script = format!(
        "$s = (New-Object -ComObject WScript.Shell).CreateShortcut('{}'); $s.TargetPath = '{}'; $s.WorkingDirectory = '{}'; $s.Description = '{}';",
        q(lnk),
        q(exe),
        q(workdir),
        display_name(user).replace('\'', "''")
    );
    if let Some(user) = user {
        script.push_str(&format!(
            " $s.Arguments = '--user {}';",
            user.replace('\'', "''")
        ));
    }
    if let Some(icon) = icon {
        script.push_str(&format!(" $s.IconLocation = '{},0';", q(icon)));
    }
    script.push_str(" $s.Save()");
    script
}

/// Create (or refresh) the shortcut at `place` for `exe`.
pub fn create(place: Place, exe: &Path, icon: Option<&Path>) -> io::Result<PathBuf> {
    create_for(place, exe, icon, None)
}

/// Create (or refresh) the shortcut at `place` that opens the OxideFox
/// profile `user` (`None`: the main profile).
pub fn create_for(
    place: Place,
    exe: &Path,
    icon: Option<&Path>,
    user: Option<&str>,
) -> io::Result<PathBuf> {
    let path = shortcut_path_for(place, user, &|name| env::var(name).ok()).ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::Unsupported,
            "shortcuts are not supported on this system",
        )
    })?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    if cfg!(windows) {
        let mut command = Command::new("powershell.exe");
        command.args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            &powershell_lnk_script_for(&path, exe, icon, user),
        ]);
        hide_window(&mut command);
        let status = command.status()?;
        if !status.success() {
            return Err(io::Error::new(
                io::ErrorKind::Other,
                format!("powershell exited with {status}"),
            ));
        }
    } else {
        fs::write(&path, desktop_entry_for(exe, icon, user))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755))?;
        }
    }
    Ok(path)
}

/// Remove the shortcut at `place`; `Ok(false)` when there was none.
pub fn remove(place: Place) -> io::Result<bool> {
    remove_for(place, None)
}

/// Remove the shortcut at `place` for the OxideFox profile `user`.
pub fn remove_for(place: Place, user: Option<&str>) -> io::Result<bool> {
    match shortcut_path_for(place, user, &|name| env::var(name).ok()) {
        Some(path) if path.exists() => fs::remove_file(path).map(|_| true),
        _ => Ok(false),
    }
}

#[cfg(windows)]
fn hide_window(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
fn hide_window(_command: &mut Command) {}

/// First-launch integration: create the menu shortcut once, and refresh it
/// when the OxideFox folder has moved. `marker` records the last target.
pub fn ensure_menu_shortcut(
    exe: &Path,
    icon: Option<&Path>,
    marker: &Path,
) -> io::Result<Option<PathBuf>> {
    let target = exe.display().to_string();
    let menu = shortcut_path(Place::Menu, &|name| env::var(name).ok());
    let up_to_date = fs::read_to_string(marker).map_or(false, |t| t.trim() == target)
        && menu.as_ref().map_or(false, |p| p.exists());
    if up_to_date {
        return Ok(None);
    }
    let path = create(Place::Menu, exe, icon)?;
    if let Some(dir) = marker.parent() {
        fs::create_dir_all(dir)?;
    }
    fs::write(marker, format!("{target}\n"))?;
    Ok(Some(path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_shortcut_is_checked_against_the_current_program() {
        let dir = std::env::temp_dir().join(format!("oxidefox-lnk-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let exe = Path::new("C:\\Apps\\OxideFox\\OxideFox.exe");
        assert_eq!(points_to(&dir.join("none.lnk"), exe), None);
        // A .lnk keeps the path in ANSI and in UTF-16 (at any offset).
        let mut lnk = vec![0x4c, 0, 0, 0, 7];
        lnk.extend(
            "c:\\apps\\oxidefox\\oxidefox.exe"
                .encode_utf16()
                .flat_map(u16::to_le_bytes),
        );
        fs::write(dir.join("new.lnk"), &lnk).unwrap();
        assert_eq!(points_to(&dir.join("new.lnk"), exe), Some(true));
        fs::write(
            dir.join("ansi.lnk"),
            b"\x4c\0\0\0C:\\Apps\\OxideFox\\OxideFox.exe\0",
        )
        .unwrap();
        assert_eq!(points_to(&dir.join("ansi.lnk"), exe), Some(true));
        let mut old = vec![0x4c, 0, 0, 0];
        old.extend(
            "C:\\Users\\a\\Downloads\\OxideFox-0.5\\OxideFox.exe"
                .encode_utf16()
                .flat_map(u16::to_le_bytes),
        );
        fs::write(dir.join("old.lnk"), &old).unwrap();
        assert_eq!(points_to(&dir.join("old.lnk"), exe), Some(false));
        let entry = desktop_entry(Path::new("/opt/oxidefox/OxideFox"), None);
        fs::write(dir.join("oxidefox.desktop"), entry).unwrap();
        assert_eq!(
            points_to(
                &dir.join("oxidefox.desktop"),
                Path::new("/opt/oxidefox/OxideFox")
            ),
            Some(true)
        );
        assert_eq!(
            points_to(
                &dir.join("oxidefox.desktop"),
                Path::new("/home/a/OxideFox/OxideFox")
            ),
            Some(false)
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn desktop_entry_is_well_formed() {
        let entry = desktop_entry(
            Path::new("/opt/Oxide Fox/OxideFox"),
            Some(Path::new("/opt/ox/icon.png")),
        );
        assert!(entry.starts_with("[Desktop Entry]\n"));
        assert!(entry.contains("Exec=\"/opt/Oxide Fox/OxideFox\" %u\n"));
        assert!(entry.contains("Icon=/opt/ox/icon.png\n"));
        assert!(entry.contains("x-scheme-handler/https;"));
    }

    #[test]
    fn powershell_script_quotes_paths() {
        let script = powershell_lnk_script(
            Path::new("C:\\Users\\O'Brien\\Start\\OxideFox.lnk"),
            Path::new("C:\\Apps\\OxideFox\\OxideFox.exe"),
            None,
        );
        assert!(script.contains("CreateShortcut('C:\\Users\\O''Brien\\Start\\OxideFox.lnk')"));
        assert!(script.contains("$s.TargetPath = 'C:\\Apps\\OxideFox\\OxideFox.exe'"));
        assert!(script.ends_with("$s.Save()"));
    }

    #[test]
    fn profile_shortcuts_pass_the_user() {
        let entry = desktop_entry_for(Path::new("/opt/ox/OxideFox"), None, Some("Travail"));
        assert!(entry.contains("Name=OxideFox (Travail)\n"));
        assert!(entry.contains("Exec=\"/opt/ox/OxideFox\" --user Travail %u\n"));
        let script = powershell_lnk_script_for(
            Path::new("C:\\S\\OxideFox (Travail).lnk"),
            Path::new("C:\\A\\OxideFox.exe"),
            None,
            Some("Travail"),
        );
        assert!(script.contains("$s.Arguments = '--user Travail';"));
        assert!(script.contains("$s.Description = 'OxideFox (Travail)';"));
        let env = |name: &str| (name == "HOME").then(|| "/home/a".to_string());
        if !cfg!(windows) && !cfg!(target_os = "macos") {
            assert_eq!(
                shortcut_path_for(Place::Desktop, Some("Pro"), &env).unwrap(),
                PathBuf::from("/home/a/Desktop/oxidefox-pro.desktop")
            );
        }
    }

    #[test]
    fn shortcut_paths_follow_platform_conventions() {
        let env = |name: &str| match name {
            "APPDATA" => Some("C:\\Users\\a\\AppData\\Roaming".to_string()),
            "USERPROFILE" => Some("C:\\Users\\a".to_string()),
            "HOME" => Some("/home/a".to_string()),
            _ => None,
        };
        let menu = shortcut_path(Place::Menu, &env);
        if cfg!(windows) {
            assert!(menu.unwrap().ends_with("OxideFox.lnk"));
        } else if !cfg!(target_os = "macos") {
            assert_eq!(
                menu.unwrap(),
                PathBuf::from("/home/a/.local/share/applications/oxidefox.desktop")
            );
        }
    }
}
