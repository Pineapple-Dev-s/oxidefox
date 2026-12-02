//! `m06` — Synchronized mobile / tablet / desktop multi-viewport matrix with
//! scroll, pointer, and input sync.

use oxidefox_protocol::Json;

use super::impl_handler;

pub struct ResponsiveSyncWall;

impl_handler!(
    ResponsiveSyncWall,
    id = "m06",
    name = "Responsive Sync Wall",
    summary =
        "Drive mobile, tablet, and desktop viewports with synchronized scroll, pointer, and input.",
    shortcut = "Alt+R",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m06_responsive_sync_wall.rs",
        "browser-ui/src/capabilities/m06-responsive-sync-wall/index.mjs",
        "docs/specs/m06.md",
    ],
    sample = |_| {
        Json::obj(vec![
            (
                "viewports",
                Json::Array(vec![
                    Json::String("390x844".into()),
                    Json::String("768x1024".into()),
                    Json::String("1440x900".into()),
                ]),
            ),
            ("sync", Json::String("scroll+pointer+input".into())),
        ])
    }
);

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    #[test]
    fn reports_slot_identity() {
        let cap = ResponsiveSyncWall;
        assert_eq!(cap.id(), "m06");
    }

    #[test]
    fn sample_lists_three_viewports() {
        let cap = ResponsiveSyncWall;
        let out = cap.execute_sample(&Json::Null);
        let vp = out.get("viewports").unwrap();
        assert!(matches!(vp, Json::Array(a) if a.len() == 3));
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = ResponsiveSyncWall;
        assert!(cap.target_files().iter().any(|f| f.contains("m06")));
    }
}
