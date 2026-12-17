//! Terminal colours for the CLI's human-readable output.
//!
//! Colours are used only when standard output is a terminal, `NO_COLOR` is
//! unset (<https://no-color.org>) and `TERM` is not `dumb`; on Windows the
//! console's ANSI support is switched on first, and colours are left out
//! when that fails (old consoles).

use std::io::IsTerminal;
use std::sync::OnceLock;

/// The colours the CLI uses.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Color {
    /// Success marks.
    Green,
    /// Problems.
    Red,
    /// Warnings.
    Yellow,
    /// Repairs and highlights.
    Cyan,
    /// Secondary details.
    Dim,
}

impl Color {
    fn code(self) -> &'static str {
        match self {
            Color::Green => "32",
            Color::Red => "31",
            Color::Yellow => "33",
            Color::Cyan => "36",
            Color::Dim => "2",
        }
    }
}

/// Whether colours may be decided from these facts (split out for tests).
pub fn wanted(is_terminal: bool, no_color: Option<&str>, term: Option<&str>) -> bool {
    is_terminal && no_color.map_or(true, str::is_empty) && term != Some("dumb")
}

/// Whether the CLI prints colours (decided once per run).
pub fn enabled() -> bool {
    static ON: OnceLock<bool> = OnceLock::new();
    *ON.get_or_init(|| {
        wanted(
            std::io::stdout().is_terminal(),
            std::env::var("NO_COLOR").ok().as_deref(),
            std::env::var("TERM").ok().as_deref(),
        ) && enable_ansi()
    })
}

/// `text` in `color` when colours are on, unchanged otherwise.
pub fn paint(text: &str, color: Color) -> String {
    paint_if(enabled(), text, color)
}

/// `text` in `color` when `on`.
pub fn paint_if(on: bool, text: &str, color: Color) -> String {
    if on {
        format!("\x1b[{}m{text}\x1b[0m", color.code())
    } else {
        text.to_string()
    }
}

#[cfg(windows)]
#[allow(unsafe_code)] // Win32 FFI, documented at each `unsafe` block
fn enable_ansi() -> bool {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetStdHandle(which: u32) -> isize;
        fn GetConsoleMode(handle: isize, mode: *mut u32) -> i32;
        fn SetConsoleMode(handle: isize, mode: u32) -> i32;
    }
    const STD_OUTPUT_HANDLE: u32 = -11i32 as u32;
    const ENABLE_VIRTUAL_TERMINAL_PROCESSING: u32 = 0x0004;
    // SAFETY: plain Win32 console calls on this process's own standard
    // output handle; `mode` is a valid pointer for the duration of the call.
    unsafe {
        let handle = GetStdHandle(STD_OUTPUT_HANDLE);
        let mut mode = 0u32;
        if handle == 0 || handle == -1 || GetConsoleMode(handle, &mut mode) == 0 {
            return false;
        }
        mode & ENABLE_VIRTUAL_TERMINAL_PROCESSING != 0
            || SetConsoleMode(handle, mode | ENABLE_VIRTUAL_TERMINAL_PROCESSING) != 0
    }
}

#[cfg(not(windows))]
fn enable_ansi() -> bool {
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colours_follow_the_terminal_and_no_color() {
        assert!(wanted(true, None, Some("xterm-256color")));
        assert!(!wanted(false, None, None), "pipes and files stay plain");
        assert!(!wanted(true, Some("1"), None));
        assert!(wanted(true, Some(""), None), "an empty NO_COLOR is ignored");
        assert!(!wanted(true, None, Some("dumb")));
        assert_eq!(paint_if(true, "ok", Color::Green), "\x1b[32mok\x1b[0m");
        assert_eq!(paint_if(false, "ok", Color::Red), "ok");
    }
}
