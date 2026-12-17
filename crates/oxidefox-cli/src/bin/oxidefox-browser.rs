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
    // A first start prepares the profile, and an antivirus can slow any
    // start: a short notice says OxideFox is coming, and goes away by itself
    // as soon as the browser is up.
    if cfg!(windows) && !options.gecko_args.iter().any(|a| a == "--headless") {
        let env = |name: &str| std::env::var(name).ok();
        let profile = launch::default_profile_dir(&env);
        let first_run = !profile.join("prefs.js").exists();
        let config_file = oxidefox_cli::config::config_path(profile.parent().unwrap_or(&profile));
        let port = oxidefox_cli::config::load(&config_file).config.daemon_port;
        let text = startup_notice(french(), first_run, &path.display().to_string());
        if first_run {
            log("first start: showing the start-up notice");
        }
        spawn_startup_notice(first_run, port, text);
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
        ("not enough space on the disk", "Le disque est plein : libérez de la place (Paramètres > Système > Stockage), puis relancez OxideFox."),
        ("No space left on device", "Le disque est plein : libérez de la place, puis relancez OxideFox."),
        ("Read-only file system", "Le dossier d'OxideFox est en lecture seule : déplacez-le dans un dossier à vous (Documents)."),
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

/// Title of the start-up notice (also how it is found to close it).
const NOTICE_TITLE: &str = "OxideFox \u{2014} d\u{e9}marrage / starting";

/// A start slower than this shows the notice (first starts show it at once).
const SLOW_START: std::time::Duration = std::time::Duration::from_secs(20);

/// The notice is closed after this long even if the HUD never connects.
const NOTICE_MAX: std::time::Duration = std::time::Duration::from_secs(120);

/// The start-up notice's text.
fn startup_notice(fr: bool, first_run: bool, log: &str) -> String {
    match (fr, first_run) {
        (true, true) => "Premier lancement : OxideFox prépare votre profil et ses protections.\n\nLa fenêtre s'ouvre dans quelques secondes ; ce message se ferme tout seul.".into(),
        (false, true) => "First start: OxideFox is preparing your profile and its protections.\n\nThe window opens in a few seconds; this message closes by itself.".into(),
        (true, false) => format!("OxideFox met plus de temps que d'habitude à démarrer (un antivirus qui analyse ses fichiers, un disque lent…). Il continue en arrière-plan ; ce message se ferme tout seul.\n\nJournal : {log}"),
        (false, false) => format!("OxideFox is taking longer than usual to start (an antivirus scanning its files, a slow disk…). It keeps going in the background; this message closes by itself.\n\nLog: {log}"),
    }
}

/// Whether a daemon `/health` document shows the HUD connected (the
/// browser window is up).
fn hud_connected(health: &str) -> bool {
    let body = health.split("\r\n\r\n").nth(1).unwrap_or(health);
    oxidefox_protocol::Json::parse(body.trim())
        .ok()
        .and_then(|doc| doc.get("clients")?.get("extension")?.as_number())
        .is_some_and(|n| n >= 1.0)
}

/// Ask the daemon on `port` for `/health` (open to anyone on 127.0.0.1).
fn hud_ready(port: u16) -> bool {
    use std::io::Read;
    use std::time::Duration;
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut stream) = std::net::TcpStream::connect_timeout(&addr, Duration::from_millis(300))
    else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(1)));
    if stream
        .write_all(b"GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
        .is_err()
    {
        return false;
    }
    let mut out = String::new();
    let _ = stream.read_to_string(&mut out);
    hud_connected(&out)
}

/// Show the start-up notice (at once on a first start, after
/// [`SLOW_START`] otherwise) until the HUD connects.
fn spawn_startup_notice(first_run: bool, port: u16, text: String) {
    use std::time::{Duration, Instant};
    std::thread::spawn(move || {
        let start = Instant::now();
        let wait = if first_run {
            Duration::from_millis(1500)
        } else {
            SLOW_START
        };
        while start.elapsed() < wait {
            if hud_ready(port) {
                return;
            }
            std::thread::sleep(Duration::from_millis(500));
        }
        let shown = std::thread::spawn(move || info_box(NOTICE_TITLE, &text));
        while !hud_ready(port) && start.elapsed() < NOTICE_MAX {
            std::thread::sleep(Duration::from_millis(500));
        }
        close_box(NOTICE_TITLE);
        let _ = shown.join();
    });
}

/// An information box with an OK button (returns when it is closed).
#[cfg(windows)]
fn info_box(title: &str, text: &str) {
    use std::ffi::c_void;
    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(hwnd: *mut c_void, text: *const u16, caption: *const u16, kind: u32) -> i32;
    }
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let (text, title) = (wide(text), wide(title));
    // SAFETY: NUL-terminated buffers that outlive the call; no owner window.
    // 0x40 = MB_ICONINFORMATION, 0x0 = MB_OK.
    unsafe {
        MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), 0x40);
    }
}

#[cfg(not(windows))]
fn info_box(_title: &str, _text: &str) {}

/// Close the box titled `title`, if it is still open.
#[cfg(windows)]
fn close_box(title: &str) {
    use std::ffi::c_void;
    #[link(name = "user32")]
    extern "system" {
        fn FindWindowW(class: *const u16, name: *const u16) -> *mut c_void;
        fn PostMessageW(hwnd: *mut c_void, msg: u32, wparam: usize, lparam: isize) -> i32;
    }
    let name: Vec<u16> = title.encode_utf16().chain(Some(0)).collect();
    // The box may take a moment to appear: try for a second.
    for _ in 0..10 {
        // SAFETY: a NUL-terminated name and a null class; the handle is
        // only used to post WM_CLOSE (0x0010), which a message box treats
        // as its OK button.
        let hwnd = unsafe { FindWindowW(std::ptr::null(), name.as_ptr()) };
        if !hwnd.is_null() {
            unsafe {
                PostMessageW(hwnd, 0x0010, 0, 0);
            }
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
}

#[cfg(not(windows))]
fn close_box(_title: &str) {}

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
        .is_some_and(|value| value.starts_with("fr"))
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_startup_notice_waits_for_the_hud() {
        assert!(startup_notice(true, true, "x").starts_with("Premier lancement"));
        assert!(startup_notice(false, false, "C:\\l.log").contains("C:\\l.log"));
        let health = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"clients\":{\"extension\":1,\"http\":3}}";
        assert!(hud_connected(health));
        assert!(!hud_connected(
            &health.replace("\"extension\":1", "\"extension\":0")
        ));
        assert!(!hud_connected(""));
        assert!(!hud_ready(1), "nothing listens on port 1");
    }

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
        // A full disk and a read-only folder are named, in French too.
        let full = failure_text(
            true,
            "could not write prefs.js: There is not enough space on the disk. (os error 112)",
            "x",
        );
        assert!(full.contains("Le disque est plein"), "{full}");
        let unix_full = failure_text(true, "No space left on device (os error 28)", "x");
        assert!(unix_full.contains("Le disque est plein"));
        let read_only = failure_text(true, "Read-only file system (os error 30)", "x");
        assert!(read_only.contains("lecture seule"));
        let denied = failure_text(true, "Access is denied. (os error 5)", "x");
        assert!(denied.contains("refuse l'accès"));
    }
}
