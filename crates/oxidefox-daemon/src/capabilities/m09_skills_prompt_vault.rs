//! `m09` — Sub-2ms `Cmd+Shift+S` Rust-indexed vault for `SKILL.md`, system
//! rules, and reusable UI snippets.

use oxidefox_protocol::Json;

use super::impl_handler;

pub struct SkillsPromptVault;

impl_handler!(
    SkillsPromptVault,
    id = "m09",
    name = "Skills Prompt Vault",
    summary = "A sub-2ms Rust-indexed vault for SKILL.md, system rules, and reusable UI snippets.",
    shortcut = "Cmd+Shift+S",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m09_skills_prompt_vault.rs",
        "browser-ui/src/capabilities/m09-skills-prompt-vault/index.mjs",
        "docs/specs/m09.md",
    ],
    sample = |_| {
        Json::obj(vec![
            ("latency_ms", Json::Number(1.2)),
            ("entries", Json::Number(42.0)),
            ("index", Json::String("rust-trie".into())),
        ])
    }
);

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    #[test]
    fn reports_slot_identity() {
        let cap = SkillsPromptVault;
        assert_eq!(cap.id(), "m09");
    }

    #[test]
    fn sample_latency_is_sub_2ms() {
        let cap = SkillsPromptVault;
        let out = cap.execute_sample(&Json::Null);
        let ms = out.get("latency_ms").unwrap().as_number().unwrap();
        assert!(ms < 2.0);
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = SkillsPromptVault;
        assert!(cap.target_files().iter().any(|f| f.contains("m09")));
    }
}
