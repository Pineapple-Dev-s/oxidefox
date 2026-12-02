//! `m01` — Alt+Click surgical DOM/CSS/motion extractor → clean
//! multi-framework AI prompt.

use oxidefox_protocol::Json;

use super::impl_handler;

pub struct ElementStealer;

impl_handler!(
    ElementStealer,
    id = "m01",
    name = "Element Stealer",
    summary =
        "Alt+Click to surgically extract a DOM node, its CSS, and motion into a clean AI prompt.",
    shortcut = "Alt+Click",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m01_element_stealer.rs",
        "browser-ui/src/capabilities/m01-element-stealer/index.mjs",
        "docs/specs/m01.md",
    ],
    sample = |_| {
        Json::obj(vec![
            ("selector", Json::String("header.hero".into())),
            ("tag", Json::String("header".into())),
            (
                "prompt",
                Json::String("Recreate this header using semantic HTML and OKLCH colors.".into()),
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
        let cap = ElementStealer;
        assert_eq!(cap.id(), "m01");
        assert_eq!(cap.keyboard_shortcut(), "Alt+Click");
    }

    #[test]
    fn sample_execution_produces_a_prompt() {
        let cap = ElementStealer;
        let out = cap.execute_sample(&Json::Null);
        assert!(out.get("prompt").is_some());
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = ElementStealer;
        assert!(cap.target_files().iter().any(|f| f.contains("m01")));
    }
}
