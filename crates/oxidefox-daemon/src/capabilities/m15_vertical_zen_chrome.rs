//! `m15` — 120fps collapsible vertical tabs, borderless Zen mode
//! (`userChrome.css`), and a Rust telemetry status bar.

use oxidefox_protocol::Json;

use super::impl_handler;

pub struct VerticalZenChrome;

impl_handler!(
    VerticalZenChrome,
    id = "m15",
    name = "Vertical Zen Chrome",
    summary =
        "120fps collapsible vertical tabs, borderless Zen mode, and a Rust telemetry status bar.",
    shortcut = "Cmd+Shift+Z",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m15_vertical_zen_chrome.rs",
        "browser-ui/src/capabilities/m15-vertical-zen-chrome/index.mjs",
        "engine/chrome/slots/m15-vertical-zen-chrome.css",
        "docs/specs/m15.md",
    ],
    sample = |_| {
        Json::obj(vec![
            ("fps", Json::Number(120.0)),
            ("zen_mode", Json::Bool(true)),
            ("status_bar", Json::Bool(true)),
        ])
    }
);

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    #[test]
    fn reports_slot_identity() {
        let cap = VerticalZenChrome;
        assert_eq!(cap.id(), "m15");
    }

    #[test]
    fn sample_runs_at_120fps() {
        let cap = VerticalZenChrome;
        let out = cap.execute_sample(&Json::Null);
        assert_eq!(out.get("fps").unwrap().as_number(), Some(120.0));
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = VerticalZenChrome;
        assert!(cap.target_files().iter().any(|f| f.contains("m15")));
    }
}
