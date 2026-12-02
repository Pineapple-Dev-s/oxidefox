//! `m02` — 1-click live website design-system scanner → OKLCH palette +
//! typography + `SKILL.md` compiler.

use oxidefox_protocol::Json;

use super::impl_handler;

pub struct SkillExtractor;

impl_handler!(
    SkillExtractor,
    id = "m02",
    name = "Skill Extractor",
    summary =
        "Scan a live site's design system and compile an OKLCH palette, typography, and SKILL.md.",
    shortcut = "Alt+Shift+S",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m02_skill_extractor.rs",
        "browser-ui/src/capabilities/m02-skill-extractor/index.mjs",
        "docs/specs/m02.md",
    ],
    sample = |_| {
        Json::obj(vec![
            (
                "palette",
                Json::Array(vec![
                    Json::String("oklch(20% 0.02 270)".into()),
                    Json::String("oklch(85% 0.18 40)".into()),
                ]),
            ),
            (
                "typography",
                Json::Array(vec![Json::String("Inter".into())]),
            ),
            ("skill_file", Json::String("SKILL.md".into())),
        ])
    }
);

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    #[test]
    fn reports_slot_identity() {
        let cap = SkillExtractor;
        assert_eq!(cap.id(), "m02");
    }

    #[test]
    fn sample_produces_oklch_palette() {
        let cap = SkillExtractor;
        let out = cap.execute_sample(&Json::Null);
        let palette = out.get("palette").unwrap();
        assert!(matches!(palette, Json::Array(_)));
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = SkillExtractor;
        assert!(cap.target_files().iter().any(|f| f.contains("m02")));
    }
}
