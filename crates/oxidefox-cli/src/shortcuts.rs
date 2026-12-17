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

/// Pseudo-variable of the environment lookups that carries the user's
/// real Desktop folder (see [`system_env`] and [`desktop_dir`]).
pub const DESKTOP_KEY: &str = "OXIDEFOX_DESKTOP";

/// The process environment, plus [`DESKTOP_KEY`]: the Desktop folder the
/// system really uses (Windows: the known folder, which follows OneDrive or
/// a move to another drive; Linux: `XDG_DESKTOP_DIR`, e.g. `~/Bureau`).
/// An explicit `OXIDEFOX_DESKTOP` variable wins.
pub fn system_env(name: &str) -> Option<String> {
    let value = env::var(name).ok().filter(|v| !v.is_empty());
    if name != DESKTOP_KEY || value.is_some() {
        return value;
    }
    known_desktop().map(|p| p.display().to_string())
}

/// The user's Desktop folder: [`DESKTOP_KEY`] when the lookup knows it,
/// else `Desktop` in the home folder.
pub fn desktop_dir(env_var: &dyn Fn(&str) -> Option<String>) -> Option<PathBuf> {
    if let Some(dir) = env_var(DESKTOP_KEY).filter(|d| !d.is_empty()) {
        return Some(PathBuf::from(dir));
    }
    let home = if cfg!(windows) {
        env_var("USERPROFILE")
    } else {
        env_var("HOME")
    };
    home.map(|h| PathBuf::from(h).join("Desktop"))
}

/// `XDG_DESKTOP_DIR` from a `user-dirs.dirs` file (`"$HOME/Bureau"`).
pub fn xdg_desktop(user_dirs: &str, home: &str) -> Option<PathBuf> {
    let line = user_dirs
        .lines()
        .map(str::trim)
        .find(|l| l.starts_with("XDG_DESKTOP_DIR="))?;
    let value = line["XDG_DESKTOP_DIR=".len()..].trim().trim_matches('"');
    let path = match value.strip_prefix("$HOME") {
        Some(rest) => format!("{home}{rest}"),
        None if value.starts_with('/') => value.to_string(),
        None => return None,
    };
    // `$HOME/` alone means "no desktop folder" in xdg-user-dirs.
    (path.trim_end_matches('/') != home.trim_end_matches('/')).then(|| PathBuf::from(path))
}

#[cfg(windows)]
#[allow(unsafe_code)] // Win32 FFI, documented at each `unsafe` block
fn known_desktop() -> Option<PathBuf> {
    use std::ffi::c_void;
    #[repr(C)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }
    // FOLDERID_Desktop {B4BFCC3A-DB2C-424C-B029-7FE99A87C641}
    const DESKTOP: Guid = Guid {
        data1: 0xB4BF_CC3A,
        data2: 0xDB2C,
        data3: 0x424C,
        data4: [0xB0, 0x29, 0x7F, 0xE9, 0x9A, 0x87, 0xC6, 0x41],
    };
    #[link(name = "shell32")]
    extern "system" {
        fn SHGetKnownFolderPath(
            rfid: *const Guid,
            flags: u32,
            token: *mut c_void,
            path: *mut *mut u16,
        ) -> i32;
    }
    #[link(name = "ole32")]
    extern "system" {
        fn CoTaskMemFree(pv: *mut c_void);
    }
    let mut raw: *mut u16 = std::ptr::null_mut();
    // SAFETY: documented call; the returned buffer is NUL-terminated and
    // freed with CoTaskMemFree whatever the result.
    unsafe {
        let hr = SHGetKnownFolderPath(&DESKTOP, 0, std::ptr::null_mut(), &mut raw);
        let path = if hr == 0 && !raw.is_null() {
            let mut len = 0;
            while *raw.add(len) != 0 {
                len += 1;
            }
            Some(PathBuf::from(String::from_utf16_lossy(
                std::slice::from_raw_parts(raw, len),
            )))
        } else {
            None
        };
        CoTaskMemFree(raw.cast());
        path
    }
}

#[cfg(not(windows))]
fn known_desktop() -> Option<PathBuf> {
    let home = env::var("HOME").ok()?;
    let config = env::var("XDG_CONFIG_HOME")
        .ok()
        .filter(|c| !c.is_empty())
        .unwrap_or_else(|| format!("{home}/.config"));
    let dirs = fs::read_to_string(Path::new(&config).join("user-dirs.dirs")).ok()?;
    xdg_desktop(&dirs, &home)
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
            Place::Desktop => desktop_dir(env_var).map(|d| d.join(&lnk)),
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
            Place::Desktop => Some(
                desktop_dir(env_var)
                    .unwrap_or_else(|| home.join("Desktop"))
                    .join(&desktop),
            ),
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

/// A Windows shortcut (`.lnk`, the MS-SHLLINK format) that opens `exe`
/// with `args`, written without PowerShell or COM: the target is given by a
/// LinkInfo block (local drive path, ANSI and Unicode) and the name,
/// working folder, arguments and icon as Unicode strings. `None` when `exe`
/// is not on a drive letter (a network path), which needs the shell.
pub fn lnk_bytes(
    exe: &Path,
    args: &str,
    description: &str,
    icon: Option<&Path>,
) -> Option<Vec<u8>> {
    let target = strip_verbatim_prefix(&exe.display().to_string());
    let bytes = target.as_bytes();
    let on_drive = bytes.len() > 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/');
    if !on_drive {
        return None;
    }
    let target = target.replace('/', "\\");
    let workdir = match target.rfind('\\') {
        Some(2) => target[..3].to_string(),
        Some(i) => target[..i].to_string(),
        None => return None,
    };
    let wide = |s: &str| -> Vec<u8> { s.encode_utf16().flat_map(u16::to_le_bytes).collect() };
    let ansi = |s: &str| -> Vec<u8> {
        s.chars()
            .map(|c| if c.is_ascii() { c as u8 } else { b'?' })
            .collect()
    };
    let u32le = |n: usize| (n as u32).to_le_bytes();

    // Flags: HasLinkTargetIDList, HasLinkInfo, HasName, HasWorkingDir,
    // HasArguments (when any), HasIconLocation (when any), IsUnicode,
    // HasExpString. IShellLink reads its target path from the item list
    // (CI showed that LinkInfo and the environment block alone leave
    // WScript.Shell's TargetPath empty).
    let mut flags: u32 = 0x01 | 0x02 | 0x04 | 0x10 | 0x80 | 0x200;
    if !args.is_empty() {
        flags |= 0x20;
    }
    if icon.is_some() {
        flags |= 0x40;
    }
    let mut out = Vec::with_capacity(512);
    out.extend_from_slice(&0x4Cu32.to_le_bytes());
    out.extend_from_slice(&[
        0x01, 0x14, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x46,
    ]);
    out.extend_from_slice(&flags.to_le_bytes());
    out.extend_from_slice(&0x20u32.to_le_bytes()); // FILE_ATTRIBUTE_ARCHIVE
    out.extend_from_slice(&[0; 24]); // creation, access, write times
    out.extend_from_slice(&0u32.to_le_bytes()); // file size
    out.extend_from_slice(&0i32.to_le_bytes()); // icon index
    out.extend_from_slice(&1u32.to_le_bytes()); // SW_SHOWNORMAL
    out.extend_from_slice(&[0; 2 + 2 + 4 + 4]); // hot key, reserved
    debug_assert_eq!(out.len(), 0x4C);

    // LinkTargetIDList: This PC, the drive, then one simple file-system item
    // per folder and the file (as SHSimpleIDListFromPath builds them).
    let mut items: Vec<Vec<u8>> = Vec::new();
    items.push(
        [
            &[0x14, 0x00, 0x1F, 0x50][..],
            &[
                0xE0, 0x4F, 0xD0, 0x20, 0xEA, 0x3A, 0x69, 0x10, 0xA2, 0xD8, 0x08, 0x00, 0x2B, 0x30,
                0x30, 0x9D,
            ],
        ]
        .concat(),
    );
    let mut drive = vec![0x19, 0x00, 0x2F];
    drive.extend_from_slice(&target.as_bytes()[..3]);
    drive.resize(0x19, 0);
    items.push(drive);
    let parts: Vec<&str> = target[3..].split('\\').filter(|p| !p.is_empty()).collect();
    for (i, part) in parts.iter().enumerate() {
        let is_file = i + 1 == parts.len();
        let unicode = !part.is_ascii();
        let mut item = vec![
            0,
            0,
            if is_file { 0x32 } else { 0x31 } | if unicode { 0x04 } else { 0 },
            0,
        ];
        item.extend_from_slice(&[0; 4]); // size
        item.extend_from_slice(&[0; 4]); // DOS date and time
        item.extend_from_slice(&(if is_file { 0x20u16 } else { 0x10u16 }).to_le_bytes());
        if unicode {
            item.extend_from_slice(&wide(part));
            item.extend_from_slice(&[0, 0]);
        } else {
            item.extend_from_slice(part.as_bytes());
            item.push(0);
            if item.len() % 2 == 1 {
                item.push(0);
            }
        }
        let len = (item.len() as u16).to_le_bytes();
        item[0] = len[0];
        item[1] = len[1];
        items.push(item);
    }
    let list_size: usize = items.iter().map(Vec::len).sum::<usize>() + 2;
    out.extend_from_slice(&(list_size as u16).to_le_bytes());
    for item in &items {
        out.extend_from_slice(item);
    }
    out.extend_from_slice(&[0, 0]);

    // LinkInfo with a VolumeID (fixed drive, no label) and the path.
    const HEADER: usize = 0x24;
    let volume: Vec<u8> = [
        &u32le(0x11)[..],
        &3u32.to_le_bytes(),
        &[0; 4],
        &u32le(0x10),
        &[0],
    ]
    .concat();
    let mut base = ansi(&target);
    base.push(0);
    let mut base_wide = wide(&target);
    base_wide.extend_from_slice(&[0, 0]);
    let volume_at = HEADER;
    let base_at = volume_at + volume.len();
    let suffix_at = base_at + base.len();
    let base_wide_at = suffix_at + 1;
    let suffix_wide_at = base_wide_at + base_wide.len();
    let size = suffix_wide_at + 2;
    for field in [
        size,
        HEADER,
        1,
        volume_at,
        base_at,
        0,
        suffix_at,
        base_wide_at,
        suffix_wide_at,
    ] {
        out.extend_from_slice(&u32le(field));
    }
    out.extend_from_slice(&volume);
    out.extend_from_slice(&base);
    out.push(0);
    out.extend_from_slice(&base_wide);
    out.extend_from_slice(&[0, 0]);

    // StringData: counted UTF-16 strings, in the order of their flags.
    let mut string = |s: &str| {
        let units: Vec<u16> = s.encode_utf16().collect();
        out.extend_from_slice(&(units.len().min(u16::MAX as usize) as u16).to_le_bytes());
        for u in units.iter().take(u16::MAX as usize) {
            out.extend_from_slice(&u.to_le_bytes());
        }
    };
    string(description);
    string(&workdir);
    if !args.is_empty() {
        string(args);
    }
    if let Some(icon) = icon {
        string(&strip_verbatim_prefix(&icon.display().to_string()));
    }
    // EnvironmentVariableDataBlock: the target as ANSI (260 bytes) and
    // Unicode (520 bytes) strings, NUL-padded.
    out.extend_from_slice(&0x314u32.to_le_bytes());
    out.extend_from_slice(&0xA000_0001u32.to_le_bytes());
    let mut ansi_target = ansi(&target);
    ansi_target.resize(260, 0);
    ansi_target[259] = 0;
    out.extend_from_slice(&ansi_target);
    let mut wide_target = wide(&target);
    wide_target.resize(520, 0);
    wide_target[518] = 0;
    wide_target[519] = 0;
    out.extend_from_slice(&wide_target);
    out.extend_from_slice(&0u32.to_le_bytes()); // terminal block
    Some(out)
}

fn strip_verbatim_prefix(path: &str) -> String {
    crate::profile::strip_verbatim(path)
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
    let path = shortcut_path_for(place, user, &system_env).ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::Unsupported,
            "shortcuts are not supported on this system",
        )
    })?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let args = user.map(|u| format!("--user {u}")).unwrap_or_default();
    let native = lnk_bytes(exe, &args, &display_name(user), icon);
    if let (true, Some(bytes)) = (cfg!(windows), native) {
        // Written directly: no PowerShell (absent or blocked on some
        // systems, such as Windows 10 LTSC images or locked-down PCs).
        fs::write(&path, bytes)?;
    } else if cfg!(windows) {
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
    match shortcut_path_for(place, user, &system_env) {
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
    let menu = shortcut_path(Place::Menu, &system_env);
    let up_to_date = fs::read_to_string(marker).is_ok_and(|t| t.trim() == target)
        && menu.as_ref().is_some_and(|p| p.exists());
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
    fn the_desktop_follows_onedrive_or_a_renamed_folder() {
        let moved = |name: &str| match name {
            DESKTOP_KEY => Some("D:\\OneDrive - Perso\\Bureau".to_string()),
            "USERPROFILE" | "HOME" => Some("/home/a".to_string()),
            _ => None,
        };
        assert_eq!(
            desktop_dir(&moved),
            Some(PathBuf::from("D:\\OneDrive - Perso\\Bureau"))
        );
        let plain =
            |name: &str| (name == "USERPROFILE" || name == "HOME").then(|| "/home/a".to_string());
        assert_eq!(
            desktop_dir(&plain),
            Some(PathBuf::from("/home/a").join("Desktop"))
        );
        if !cfg!(target_os = "macos") {
            let lnk = shortcut_path(Place::Desktop, &moved).unwrap();
            assert!(
                lnk.starts_with("D:\\OneDrive - Perso\\Bureau"),
                "{}",
                lnk.display()
            );
        }
        let dirs = "# written by xdg-user-dirs-update\nXDG_DOWNLOAD_DIR=\"$HOME/Téléchargements\"\nXDG_DESKTOP_DIR=\"$HOME/Bureau\"\n";
        assert_eq!(
            xdg_desktop(dirs, "/home/léa"),
            Some(PathBuf::from("/home/léa/Bureau"))
        );
        assert_eq!(
            xdg_desktop("XDG_DESKTOP_DIR=\"/data/Desk\"", "/home/a"),
            Some(PathBuf::from("/data/Desk"))
        );
        assert_eq!(xdg_desktop("XDG_DESKTOP_DIR=\"$HOME/\"", "/home/a"), None);
        assert_eq!(xdg_desktop("", "/home/a"), None);
    }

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
    fn a_native_lnk_follows_ms_shllink() {
        let exe = Path::new(r"C:\Users\Élodie\AppData\Local\Programs\OxideFox\OxideFox.exe");
        let icon =
            Path::new(r"C:\Users\Élodie\AppData\Local\Programs\OxideFox\branding\oxidefox.ico");
        let lnk = lnk_bytes(exe, "--user Travail", "OxideFox (Travail)", Some(icon)).unwrap();
        let u32_at = |i: usize| u32::from_le_bytes(lnk[i..i + 4].try_into().unwrap()) as usize;
        assert_eq!(u32_at(0), 0x4C, "header size");
        assert_eq!(&lnk[4..8], &[0x01, 0x14, 0x02, 0x00], "LinkCLSID");
        assert_eq!(
            u32_at(0x14),
            0x2F7,
            "IDList, LinkInfo, name, workdir, args, icon, Unicode, ExpString"
        );
        // The item list: This PC, C:\, then one item per path part.
        let list = u16::from_le_bytes([lnk[0x4C], lnk[0x4D]]) as usize;
        let mut at = 0x4E;
        let mut items = Vec::new();
        while at < 0x4C + 2 + list {
            let len = u16::from_le_bytes([lnk[at], lnk[at + 1]]) as usize;
            if len == 0 {
                break;
            }
            items.push(lnk[at..at + len].to_vec());
            at += len;
        }
        assert_eq!(at + 2, 0x4C + 2 + list, "terminated list");
        assert_eq!(items.len(), 2 + 7, "This PC, C:\\, Users … OxideFox.exe");
        assert_eq!(&items[0][2..4], &[0x1F, 0x50]);
        assert_eq!(&items[1][2..6], b"\x2FC:\\");
        assert_eq!(items[2][2], 0x31, "folder");
        assert_eq!(&items[2][14..19], b"Users");
        assert_eq!(items[3][2], 0x35, "folder with a Unicode name (Élodie)");
        assert_eq!(items[8][2], 0x32, "file");
        assert_eq!(&items[8][14..26], b"OxideFox.exe");
        // LinkInfo: sizes and offsets stay inside the block.
        let info = 0x4C + 2 + list;
        let size = u32_at(info);
        assert_eq!(u32_at(info + 4), 0x24);
        assert_eq!(u32_at(info + 8), 1, "VolumeIDAndLocalBasePath");
        let wide_at = info + u32_at(info + 0x1C);
        assert!(wide_at < info + size);
        let units: Vec<u16> = lnk[wide_at..info + size]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .take_while(|u| *u != 0)
            .collect();
        assert_eq!(
            String::from_utf16(&units).unwrap(),
            exe.display().to_string()
        );
        // The existing checker recognises the target, and the strings follow.
        let dir = std::env::temp_dir().join(format!("oxf-lnk-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("OxideFox.lnk");
        fs::write(&file, &lnk).unwrap();
        assert_eq!(points_to(&file, exe), Some(true));
        let text = String::from_utf16_lossy(
            &lnk[info + size..]
                .chunks_exact(2)
                .map(|c| u16::from_le_bytes([c[0], c[1]]))
                .collect::<Vec<_>>(),
        );
        for part in [
            "OxideFox (Travail)",
            "--user Travail",
            "branding\\oxidefox.ico",
            r"Programs\OxideFox",
        ] {
            assert!(text.contains(part), "{part} in {text:?}");
        }
        assert_eq!(&lnk[lnk.len() - 4..], &[0, 0, 0, 0], "terminal block");
        // The EnvironmentVariableDataBlock carries the target too.
        let env = lnk.len() - 4 - 0x314;
        assert_eq!(u32_at(env), 0x314);
        assert_eq!(u32_at(env + 4), 0xA000_0001);
        let env_units: Vec<u16> = lnk[env + 8 + 260..env + 8 + 260 + 520]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .take_while(|u| *u != 0)
            .collect();
        assert_eq!(
            String::from_utf16(&env_units).unwrap(),
            exe.display().to_string()
        );
        let _ = fs::remove_dir_all(&dir);
        // Network paths are left to the shell.
        assert!(lnk_bytes(
            Path::new(r"\\server\share\OxideFox.exe"),
            "",
            "OxideFox",
            None
        )
        .is_none());
        let plain = lnk_bytes(Path::new(r"D:\OxideFox.exe"), "", "OxideFox", None).unwrap();
        assert_eq!(
            u32::from_le_bytes(plain[0x14..0x18].try_into().unwrap()),
            0x297
        );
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
