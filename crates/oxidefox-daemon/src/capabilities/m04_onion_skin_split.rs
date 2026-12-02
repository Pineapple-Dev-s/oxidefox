//! `m04` — Reference ↔ localhost split-view with onion-skin overlay,
//! pixel-diff blend, and alignment rulers.

use oxidefox_protocol::Json;

use super::impl_handler;

pub struct OnionSkinSplit;

impl_handler!(
    OnionSkinSplit,
    id = "m04",
    name = "Onion Skin Split",
    summary =
        "Overlay a reference site over localhost with pixel-diff blending and alignment rulers.",
    shortcut = "Alt+O",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m04_onion_skin_split.rs",
        "browser-ui/src/capabilities/m04-onion-skin-split/index.mjs",
        "docs/specs/m04.md",
    ],
    sample = |_| {
        Json::obj(vec![
            ("mode", Json::String("split".into())),
            ("blend", Json::String("pixel-diff".into())),
            ("rulers", Json::Bool(true)),
        ])
    }
);

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    #[test]
    fn reports_slot_identity() {
        let cap = OnionSkinSplit;
        assert_eq!(cap.id(), "m04");
    }

    #[test]
    fn sample_enables_rulers() {
        let cap = OnionSkinSplit;
        let out = cap.execute_sample(&Json::Null);
        assert_eq!(out.get("rulers").unwrap().as_bool(), Some(true));
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = OnionSkinSplit;
        assert!(cap.target_files().iter().any(|f| f.contains("m04")));
    }
}
