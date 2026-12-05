//! `oxidefox-browser` — the OxideFox desktop entry point (`OxideFox.exe` in
//! the Windows release). Double-clicking it runs [`oxidefox_cli::launch`]
//! with the defaults: the bundled engine, the per-user profile, the
//! in-process daemon, and the HUD. Arguments (a URL, `--headless`, …) are
//! passed to the engine.
//!
//! On Windows it is a GUI-subsystem program (no console window); progress
//! goes to `%LOCALAPPDATA%\OxideFox\launch.log` (the three previous runs are
//! kept as `launch.1.log` …) and errors to a message box (in French on a
//! French system) that offers to open the log.

#![cfg_attr(windows, windows_subsystem = "windows")]

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::process::ExitCode;

use oxidefox_cli::launch::{self, LaunchOptions};
use oxidefox_cli::resilience;
use oxidefox_cli::users;

/// Largest `launch.log` a single session writes (the previous ones are
/// rotated, see `resilience::rotate_logs`).
const LOG_CAP_BYTES: usize = 1 << 20;

fn log_path() -> PathBuf {
    launch::default_profile_dir(&|name| std::env::var(name).ok())
        .parent()
        .map(|dir| dir.join("launch.log"))
        .unwrap_or_else(|| PathBuf::from("oxidefox-launch.log"))
}

fn main() -> ExitCode {
    let mut gecko_args: Vec<String> = std::env::args().skip(1).collect();
    // `--user Travail` selects an extra OxideFox profile (set before any
    // path is computed, the log included).
    let mut user_error = launch::select_user(&mut gecko_args).err();
    // `--guest`: a throw-away session in a temporary folder, deleted when
    // the browser closes (nothing of it stays on the disk).
    let mut guest: Option<PathBuf> = None;
    if let Some(at) = gecko_args.iter().position(|a| a == users::GUEST_FLAG) {
        gecko_args.remove(at);
        std::env::remove_var(launch::USER_ENV);
        match users::guest_home(&|name| std::env::var(name).ok()) {
            Ok(dir) => {
                std::env::set_var(launch::HOME_ENV, &dir);
                guest = Some(dir);
            }
            Err(err) => user_error = Some(err),
        }
    }
    let options = LaunchOptions {
        gecko_args,
        ..LaunchOptions::default()
    };
    let path = log_path();
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    // Keep the three previous logs (launch.1.log … launch.3.log).
    resilience::rotate_logs(&path, 3);
    let mut file = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&path)
        .ok();
    let mut written = 0usize;
    let mut log = |line: &str| {
        if let Some(f) = file.as_mut() {
            // CRLF on Windows so the log reads well in any editor (old
            // Notepad versions show LF-only files as one line).
            let eol = if cfg!(windows) { "\r\n" } else { "\n" };
            // A session that runs for weeks must not fill the disk: past
            // the cap, one last line says so and the rest is dropped.
            if written < LOG_CAP_BYTES {
                let entry = format!("{} {line}{eol}", resilience::now_stamp());
                written += entry.len();
                let _ = f.write_all(entry.as_bytes());
                if written >= LOG_CAP_BYTES {
                    let _ = write!(f, "(log full: later lines are not written){eol}");
                }
            }
        }
        if !cfg!(windows) {
            eprintln!("oxidefox: {line}");
        }
    };
    log(&format!("OxideFox {}", env!("CARGO_PKG_VERSION")));
    if let Some(err) = user_error {
        log(&format!("error: {err}"));
        error_box(
            "OxideFox",
            &failure_text(french(), &err, &path.display().to_string()),
        );
        return ExitCode::FAILURE;
    }
    if let Some(user) = launch::current_user(&|name| std::env::var(name).ok()) {
        log(&format!("profile: {user}"));
    }
    if guest.is_some() {
        log("guest session: everything is deleted when the browser closes");
    }
    // Guest folders a crash or a power cut left in the temporary folder.
    let stale = oxidefox_cli::users::clean_stale_guests(
        &std::env::temp_dir(),
        std::time::Duration::from_secs(600),
    );
    if stale > 0 {
        log(&format!(
            "removed {stale} guest folder(s) left by an earlier crash"
        ));
    }
    let code = match launch::run(&options, &mut log) {
        Ok(_) => ExitCode::SUCCESS,
        Err(err) => {
            log(&format!("error: {err}"));
            let text = failure_text(french(), &err, &path.display().to_string());
            if error_box("OxideFox", &text) {
                // "Yes": show the log in the default text viewer.
                let _ = open_file(&path);
            }
            ExitCode::FAILURE
        }
    };
    if let Some(dir) = &guest {
        // The log lives in the guest folder too: close it, then delete all.
        drop(log);
        drop(file);
        let _ = fs::remove_dir_all(dir);
    }
    code
}

/// A French explanation for the launcher's most common start errors (the
/// errors themselves are English, like the log).
fn french_reason(err: &str) -> Option<&'static str> {
    const REASONS: &[(&str, &str)] = &[
        ("inside the .zip", "OxideFox a été ouvert depuis l'intérieur du fichier .zip. Extrayez d'abord TOUTE l'archive (clic droit sur le .zip > Extraire tout…), puis lancez OxideFox.exe depuis le dossier extrait."),
        ("is incomplete", "Le moteur d'OxideFox est incomplet : l'archive n'a pas été entièrement extraite."),
        ("no browser engine found", "Le moteur d'OxideFox (dossier gecko) est introuvable à côté d'OxideFox.exe."),
        ("browser-ui/) was not found", "Le panneau OxideFox (dossier browser-ui) est introuvable à côté d'OxideFox.exe."),
        ("is used by another program", "Un port réseau d'OxideFox est déjà utilisé par un autre programme."),
        ("Access is denied", "Windows refuse l'accès à un fichier : le dossier est peut-être protégé ou un antivirus bloque OxideFox."),
    ];
    REASONS
        .iter()
        .find(|(needle, _)| err.contains(needle))
        .map(|(_, reason)| *reason)
}

/// The start-failure message, in French or English, with what to try.
fn failure_text(french: bool, err: &str, log: &str) -> String {
    if french {
        let err = match french_reason(err) {
            Some(reason) => format!("{reason}\n\n(Détail : {err})"),
            None => err.to_string(),
        };
        format!(
            "OxideFox n'a pas pu démarrer :\n\n{err}\n\nÀ essayer :\n\
             • extraire à nouveau TOUT le fichier .zip, dans un dossier à vous (Documents) ;\n\
             • redémarrer l'ordinateur si OxideFox était déjà ouvert ;\n\
             • lancer « oxidefox-cli doctor » dans ce dossier pour un diagnostic,\n\
             puis « oxidefox-cli repair » pour retélécharger les fichiers abîmés.\n\n\
             Journal : {log}\n\nOuvrir le journal ?"
        )
    } else {
        format!(
            "OxideFox could not start:\n\n{err}\n\nThings to try:\n\
             • extract the WHOLE archive again, into a folder you own (Documents);\n\
             • restart the computer if OxideFox was already open;\n\
             • run \"oxidefox-cli doctor\" in that folder for a diagnosis,\n\
             then \"oxidefox-cli repair\" to download damaged files again.\n\n\
             Log: {log}\n\nOpen the log?"
        )
    }
}

/// Whether the user's interface language is French.
#[cfg(windows)]
fn french() -> bool {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetUserDefaultUILanguage() -> u16;
    }
    // SAFETY: no arguments, no side effects. The low 10 bits are the
    // primary language; 0x0C is French.
    unsafe { (GetUserDefaultUILanguage() & 0x3ff) == 0x0c }
}

/// Whether the user's interface language is French.
#[cfg(not(windows))]
fn french() -> bool {
    ["LC_ALL", "LC_MESSAGES", "LANG"]
        .iter()
        .filter_map(|name| std::env::var(name).ok())
        .find(|value| !value.is_empty())
        .map_or(false, |value| value.starts_with("fr"))
}

fn open_file(path: &std::path::Path) -> std::io::Result<std::process::Child> {
    let viewer = if cfg!(windows) {
        "notepad.exe"
    } else if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    std::process::Command::new(viewer).arg(path).spawn()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failure_text_names_the_error_and_the_log() {
        let fr = failure_text(true, "moteur introuvable", "C:\\x\\launch.log");
        assert!(fr.contains("moteur introuvable") && fr.contains("C:\\x\\launch.log"));
        assert!(fr.contains("TOUT le fichier .zip"));
        let zip = failure_text(
            true,
            "OxideFox was opened from inside the .zip file. Extract…",
            "x",
        );
        assert!(zip.contains("Extraire tout") && zip.contains("Détail"));
        let en = failure_text(false, "no engine", "/tmp/launch.log");
        assert!(en.contains("no engine") && en.ends_with("Open the log?"));
    }
}

/// Show `text` with Yes / No buttons; true when the user picks Yes.
#[cfg(windows)]
fn error_box(title: &str, text: &str) -> bool {
    use std::ffi::c_void;
    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(hwnd: *mut c_void, text: *const u16, caption: *const u16, kind: u32) -> i32;
    }
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let (text, title) = (wide(text), wide(title));
    // SAFETY: both buffers are NUL-terminated UTF-16 and outlive the call;
    // a null owner window is allowed. 0x10 = MB_ICONERROR, 0x4 = MB_YESNO;
    // 6 = IDYES.
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            title.as_ptr(),
            0x10 | 0x4,
        ) == 6
    }
}

/// No dialog outside Windows: the message goes to the terminal.
#[cfg(not(windows))]
fn error_box(_title: &str, text: &str) -> bool {
    // Drop the closing "open the log?" question: there is no button here.
    let shown = text.rsplit_once("\n\n").map_or(text, |(body, _)| body);
    eprintln!("{shown}");
    false
}
