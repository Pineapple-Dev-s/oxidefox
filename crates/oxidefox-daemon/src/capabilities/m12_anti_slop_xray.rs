//! `m12` — Live `/100` UI craft, WCAG contrast, CLS, tap-target, and
//! anti-AI-slop visual x-ray auditor.

use oxidefox_protocol::Json;

use super::impl_handler;

pub struct AntiSlopXray;

impl_handler!(
    AntiSlopXray,
    id = "m12",
    name = "Anti-Slop X-Ray",
    summary = "A live /100 UI craft auditor covering WCAG contrast, CLS, tap targets, and AI slop.",
    shortcut = "Alt+X",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m12_anti_slop_xray.rs",
        "browser-ui/src/capabilities/m12-anti-slop-xray/index.mjs",
        "docs/specs/m12.md",
    ],
    sample = |_| {
        Json::obj(vec![
            ("score", Json::Number(92.0)),
            (
                "checks",
                Json::Array(vec![
                    Json::String("contrast-aa".into()),
                    Json::String("tap-target".into()),
                    Json::String("cls".into()),
                ]),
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
        let cap = AntiSlopXray;
        assert_eq!(cap.id(), "m12");
    }

    #[test]
    fn sample_score_is_percentage() {
        let cap = AntiSlopXray;
        let out = cap.execute_sample(&Json::Null);
        let score = out.get("score").unwrap().as_number().unwrap();
        assert!(score >= 0.0 && score <= 100.0);
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = AntiSlopXray;
        assert!(cap.target_files().iter().any(|f| f.contains("m12")));
    }
}
