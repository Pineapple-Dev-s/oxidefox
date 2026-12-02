//! `m07` — WebGL2 / WebGPU / Three.js / GSAP 120Hz frame profiler, multi-RAF
//! detector, and live shader dumper.

use oxidefox_protocol::Json;

use super::impl_handler;

pub struct WebglShaderRadar;

impl_handler!(
    WebglShaderRadar,
    id = "m07",
    name = "WebGL Shader Radar",
    summary = "Profile 120Hz frame timing, detect multi-RAF loops, and dump live shaders.",
    shortcut = "Alt+G",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m07_webgl_shader_radar.rs",
        "browser-ui/src/capabilities/m07-webgl-shader-radar/index.mjs",
        "docs/specs/m07.md",
    ],
    sample = |_| {
        Json::obj(vec![
            ("fps", Json::Number(120.0)),
            ("multi_raf", Json::Bool(false)),
            ("shaders", Json::Number(2.0)),
        ])
    }
);

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    #[test]
    fn reports_slot_identity() {
        let cap = WebglShaderRadar;
        assert_eq!(cap.id(), "m07");
    }

    #[test]
    fn sample_reports_target_fps() {
        let cap = WebglShaderRadar;
        let out = cap.execute_sample(&Json::Null);
        assert_eq!(out.get("fps").unwrap().as_number(), Some(120.0));
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = WebglShaderRadar;
        assert!(cap.target_files().iter().any(|f| f.contains("m07")));
    }
}
