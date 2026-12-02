//! `m14` — Offline deterministic form filler, JWT/cookie inspector,
//! UUIDv7/ULID generator, and `HEX↔OKLCH` lab.

use oxidefox_protocol::Json;

use super::impl_handler;

pub struct DevTestArmory;

impl_handler!(
    DevTestArmory,
    id = "m14",
    name = "Dev Test Armory",
    summary = "Offline deterministic form filler, JWT/cookie inspector, UUIDv7/ULID generator, and a HEX↔OKLCH lab.",
    shortcut = "Alt+T",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m14_dev_test_armory.rs",
        "browser-ui/src/capabilities/m14-dev-test-armory/index.mjs",
        "docs/specs/m14.md",
    ],
    sample = |_| {
        Json::obj(vec![
            ("uuid", Json::String("0193a2b3-4c5d-7e8f-9a0b-1c2d3e4f5a6b".into())),
            ("ulid", Json::String("01HZY4Q8W3X2V9M7N6P5".into())),
            ("tools", Json::Number(4.0)),
        ])
    }
);

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    #[test]
    fn reports_slot_identity() {
        let cap = DevTestArmory;
        assert_eq!(cap.id(), "m14");
    }

    #[test]
    fn sample_emits_a_uuid() {
        let cap = DevTestArmory;
        let out = cap.execute_sample(&Json::Null);
        assert!(out.get("uuid").unwrap().as_string().is_some());
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = DevTestArmory;
        assert!(cap.target_files().iter().any(|f| f.contains("m14")));
    }
}
