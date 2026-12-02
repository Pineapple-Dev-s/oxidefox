//! `m03` — Real-time localhost error, unhandled rejection & HTTP 5xx
//! deduplicating pipe to AI agents.

use oxidefox_protocol::Json;

use super::impl_handler;

pub struct ConsoleErrorPipe;

impl_handler!(
    ConsoleErrorPipe,
    id = "m03",
    name = "Console Error Pipe",
    summary = "Deduplicate localhost errors, unhandled rejections, and 5xx responses into a clean AI feed.",
    shortcut = "Alt+E",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m03_console_error_pipe.rs",
        "browser-ui/src/capabilities/m03-console-error-pipe/index.mjs",
        "docs/specs/m03.md",
    ],
    sample = |_| {
        Json::obj(vec![
            ("deduplicated", Json::Bool(true)),
            ("captured", Json::Number(1.0)),
            ("sample", Json::String("Unhandled rejection: TypeError at app.js:12".into())),
        ])
    }
);

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    #[test]
    fn reports_slot_identity() {
        let cap = ConsoleErrorPipe;
        assert_eq!(cap.id(), "m03");
    }

    #[test]
    fn sample_marks_deduplication() {
        let cap = ConsoleErrorPipe;
        let out = cap.execute_sample(&Json::Null);
        assert_eq!(out.get("deduplicated").unwrap().as_bool(), Some(true));
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = ConsoleErrorPipe;
        assert!(cap.target_files().iter().any(|f| f.contains("m03")));
    }
}
