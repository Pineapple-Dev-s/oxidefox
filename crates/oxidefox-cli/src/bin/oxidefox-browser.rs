//! `oxidefox-browser` — the OxideFox desktop entry point (`OxideFox.exe` in
//! the Windows release). Double-clicking it runs [`oxidefox_cli::launch`]
//! with the defaults: the bundled engine, the per-user profile, the
//! in-process daemon, and the HUD. Arguments (a URL, `--headless`, …) are
//! passed to the engine.
//!
//! On Windows it is a GUI-subsystem program (no console window); progress
//! goes to `%LOCALAPPDATA%\OxideFox\launch.log` (the three previous runs are
//! kept as `launch.1.log` …) and errors to a message box.

#![cfg_attr(windows, windows_subsystem = "windows")]

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::process::ExitCode;

use oxidefox_cli::launch::{self, LaunchOptions};
use oxidefox_cli::resilience;

fn log_path() -> PathBuf {
    launch::default_profile_dir(&|name| std::env::var(name).ok())
        .parent()
        .map(|dir| dir.join("launch.log"))
        .unwrap_or_else(|| PathBuf::from("oxidefox-launch.log"))
}

fn main() -> ExitCode {
    let options = LaunchOptions {
        gecko_args: std::env::args().skip(1).collect(),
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
    let mut log = |line: &str| {
        if let Some(f) = file.as_mut() {
            let _ = writeln!(f, "{} {line}", resilience::now_stamp());
        }
        if !cfg!(windows) {
            eprintln!("oxidefox: {line}");
        }
    };
    log(&format!("OxideFox {}", env!("CARGO_PKG_VERSION")));
    match launch::run(&options, &mut log) {
        Ok(_) => ExitCode::SUCCESS,
        Err(err) => {
            log(&format!("error: {err}"));
            error_box(
                "OxideFox",
                &format!(
                    "OxideFox could not start:\n\n{err}\n\nLog: {}",
                    path.display()
                ),
            );
            ExitCode::FAILURE
        }
    }
}

#[cfg(windows)]
fn error_box(title: &str, text: &str) {
    use std::ffi::c_void;
    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(hwnd: *mut c_void, text: *const u16, caption: *const u16, kind: u32) -> i32;
    }
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let (text, title) = (wide(text), wide(title));
    // SAFETY: both buffers are NUL-terminated UTF-16 and outlive the call;
    // a null owner window is allowed. 0x10 = MB_ICONERROR.
    unsafe {
        MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), 0x10);
    }
}

#[cfg(not(windows))]
fn error_box(_title: &str, text: &str) {
    eprintln!("{text}");
}
