//! The 15 capability slots. Each module defines one concrete handler and this
//! file assembles them into the canonical [`all`] registry.
//!
//! Slot boundaries are intentionally strict: a slot only owns the files listed
//! in [`CapabilityHandler::target_files`]. The `scripts/check-slot-boundaries.mjs`
//! script enforces that the Rust, JS, and spec sets stay aligned.

use std::sync::Arc;

use crate::CapabilityHandler;

mod m01_element_stealer;
mod m02_skill_extractor;
pub mod m03_console_error_pipe;
mod m04_onion_skin_split;
mod m05_visual_vibe_tweaker;
mod m06_responsive_sync_wall;
mod m07_webgl_shader_radar;
mod m08_network_to_code;
pub mod m09_skills_prompt_vault;
mod m10_agent_tab_pilot;
mod m11_raycast_command_bar;
mod m12_anti_slop_xray;
mod m13_git_repo_workspaces;
mod m14_dev_test_armory;
mod m15_vertical_zen_chrome;

/// Implement [`CapabilityHandler`] for a slot struct with the supplied
/// constants and sample-execution behavior.
macro_rules! impl_handler {
    (
        $struct:ident,
        id = $id:expr,
        name = $name:expr,
        summary = $summary:expr,
        shortcut = $shortcut:expr,
        files = [$($file:expr),* $(,)?],
        sample = $sample:expr
    ) => {
        impl $crate::CapabilityHandler for $struct {
            fn id(&self) -> &'static str { $id }
            fn name(&self) -> &'static str { $name }
            fn summary(&self) -> &'static str { $summary }
            fn keyboard_shortcut(&self) -> &'static str { $shortcut }
            fn target_files(&self) -> &[&'static str] { &[$($file),*] }

            fn ping(&self) -> Json {
                Json::obj(vec![
                    ("id", Json::String($id.into())),
                    ("name", Json::String($name.into())),
                    ("ok", Json::Bool(true)),
                ])
            }

            fn describe(&self) -> Json {
                Json::obj(vec![
                    ("id", Json::String($id.into())),
                    ("name", Json::String($name.into())),
                    ("summary", Json::String($summary.into())),
                    ("keyboard_shortcut", Json::String($shortcut.into())),
                    (
                        "target_files",
                        Json::Array(
                            [$($file),*]
                                .iter()
                                .map(|f| Json::String((*f).into()))
                                .collect(),
                        ),
                    ),
                ])
            }

            fn execute_sample(&self, params: &Json) -> Json {
                let sample = $sample;
                sample(params)
            }
        }
    };
}

pub(crate) use impl_handler;

/// Assemble all 15 slots into a fresh, ordered list.
pub fn all() -> Vec<Arc<dyn CapabilityHandler>> {
    vec![
        Arc::new(m01_element_stealer::ElementStealer),
        Arc::new(m02_skill_extractor::SkillExtractor),
        Arc::new(m03_console_error_pipe::ConsoleErrorPipe),
        Arc::new(m04_onion_skin_split::OnionSkinSplit),
        Arc::new(m05_visual_vibe_tweaker::VisualVibeTweaker),
        Arc::new(m06_responsive_sync_wall::ResponsiveSyncWall),
        Arc::new(m07_webgl_shader_radar::WebglShaderRadar),
        Arc::new(m08_network_to_code::NetworkToCode),
        Arc::new(m09_skills_prompt_vault::SkillsPromptVault),
        Arc::new(m10_agent_tab_pilot::AgentTabPilot),
        Arc::new(m11_raycast_command_bar::RaycastCommandBar),
        Arc::new(m12_anti_slop_xray::AntiSlopXray),
        Arc::new(m13_git_repo_workspaces::GitRepoWorkspaces),
        Arc::new(m14_dev_test_armory::DevTestArmory),
        Arc::new(m15_vertical_zen_chrome::VerticalZenChrome),
    ]
}
