//! `m05` — Live visual DOM/CSS inspector-editor with undoable mutation AST →
//! exact code-change prompt.

use oxidefox_protocol::Json;

use super::impl_handler;

pub struct VisualVibeTweaker;

impl_handler!(
    VisualVibeTweaker,
    id = "m05",
    name = "Visual Vibe Tweaker",
    summary =
        "Edit CSS visually with an undoable mutation AST and emit an exact code-change prompt.",
    shortcut = "Alt+V",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m05_visual_vibe_tweaker.rs",
        "browser-ui/src/capabilities/m05-visual-vibe-tweaker/index.mjs",
        "docs/specs/m05.md",
    ],
    sample = |_| {
        Json::obj(vec![
            (
                "mutation",
                Json::String("set .btn color = oklch(70% 0.18 40)".into()),
            ),
            ("undoable", Json::Bool(true)),
            (
                "prompt",
                Json::String("Change the button color to oklch(70% 0.18 40).".into()),
            ),
        ])
    }
);

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    #[test]
    fn reports_slot_identity() {
        let cap = VisualVibeTweaker;
        assert_eq!(cap.id(), "m05");
    }

    #[test]
    fn sample_is_undoable() {
        let cap = VisualVibeTweaker;
        let out = cap.execute_sample(&Json::Null);
        assert_eq!(out.get("undoable").unwrap().as_bool(), Some(true));
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = VisualVibeTweaker;
        assert!(cap.target_files().iter().any(|f| f.contains("m05")));
    }
}
