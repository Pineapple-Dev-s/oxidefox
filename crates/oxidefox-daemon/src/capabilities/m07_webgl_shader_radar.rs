//! `m07` — WebGL2 / WebGPU / Three.js / GSAP 120Hz frame profiler, multi-RAF
//! detector, and live shader dumper.
//!
//! The pure pipeline profiles a recorded trace, exactly as the UI's live
//! profiler does on every tick:
//!
//! 1. **Frames.** RAF invocations (`{ t, callback }`) are sorted by time and
//!    grouped into frames by timestamp. Frame deltas give FPS
//!    (`1000 / mean`), nearest-rank percentiles, jitter (population standard
//!    deviation), dropped frames (`round(delta / target) − 1`), and long
//!    frames over the budget.
//! 2. **Loops.** Callbacks are deduplicated by identity per frame; a callback
//!    that runs in at least two frames is a loop, and more than one loop
//!    means competing RAF loops (`multiRaf`).
//! 3. **GPU.** Contexts report their backend (in order of preference:
//!    `WebGPU`, `WebGL2`, `WebGL`, `none`) and programs. Every shader is summarized (language, lines,
//!    FNV-1a hash, uniforms, WGSL entry points) and the dump is capped.

use std::collections::HashMap;

use oxidefox_protocol::Json;

use super::impl_handler;
use crate::params::{fnv1a_hex, round_to, Args};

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
    sample = |params: &Json| profile(params)
);

/// Default frame budget per profiling tick, in milliseconds.
pub const DEFAULT_BUDGET_MS: f64 = 16.0;
/// At most this many RAF invocations are profiled.
pub const MAX_CALLS: usize = 20_000;
/// At most this many shaders are dumped.
pub const MAX_DUMP: usize = 16;
/// Shader sources are truncated to this many characters in the dump.
pub const MAX_SOURCE: usize = 4096;
/// At most this many long frames are listed.
pub const MAX_LONG_FRAMES: usize = 20;
/// At most this many uniforms are listed per shader.
pub const MAX_UNIFORMS: usize = 32;

const LIBRARIES: [(&str, &str); 6] = [
    ("THREE", "Three.js"),
    ("gsap", "GSAP"),
    ("PIXI", "PixiJS"),
    ("BABYLON", "Babylon.js"),
    ("p5", "p5.js"),
    ("regl", "regl"),
];

const SAMPLE_VERTEX: &str = "#version 300 es
precision highp float;
// Particle positions are animated on the GPU.
in vec3 aPosition;
uniform mat4 uMatrix;
uniform float uTime;
uniform vec2 uResolution;
out float vLife;
void main() {
  vec3 p = aPosition + vec3(sin(uTime + aPosition.y), 0.0, 0.0);
  vLife = fract(uTime * 0.1 + aPosition.z);
  gl_Position = uMatrix * vec4(p, 1.0);
  gl_PointSize = 2.0 * uResolution.y / 1080.0;
}
";

const SAMPLE_FRAGMENT: &str = "#version 300 es
precision mediump float;
in float vLife;
uniform lowp vec4 uColor;
out vec4 outColor;
void main() {
  outColor = vec4(uColor.rgb, uColor.a * (1.0 - vLife));
}
";

fn is_ws(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\r' | '\u{0b}' | '\u{0c}')
}

fn trim_ascii(s: &str) -> &str {
    s.trim_matches(is_ws)
}

fn is_ident(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// Remove `//` line comments and `/* */` block comments.
pub fn strip_comments(source: &str) -> String {
    let chars: Vec<char> = source.chars().collect();
    let mut out = String::with_capacity(source.len());
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '/' && chars.get(i + 1) == Some(&'/') {
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
        } else if chars[i] == '/' && chars.get(i + 1) == Some(&'*') {
            i += 2;
            while i < chars.len() && !(chars[i] == '*' && chars.get(i + 1) == Some(&'/')) {
                i += 1;
            }
            i += 2;
            out.push(' ');
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    out
}

/// The GLSL dialect from a `#version` directive.
pub fn glsl_language(source: &str) -> String {
    for line in source.split('\n') {
        let line = trim_ascii(line);
        if line.is_empty() {
            continue;
        }
        if let Some(rest) = line.strip_prefix("#version") {
            let rest = trim_ascii(rest);
            return match rest {
                "300 es" => "GLSL ES 3.00".into(),
                "100" => "GLSL ES 1.00".into(),
                other => format!("GLSL {}", other),
            };
        }
        break;
    }
    "GLSL ES 1.00".into()
}

/// `uniform` declarations of a GLSL shader as `(name, type)` pairs.
pub fn glsl_uniforms(source: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for stmt in strip_comments(source).split(';') {
        if stmt.contains('{') || stmt.contains('}') {
            continue;
        }
        let tokens: Vec<&str> = stmt.split(is_ws).filter(|t| !t.is_empty()).collect();
        let Some(p) = tokens.iter().position(|t| *t == "uniform") else {
            continue;
        };
        let mut k = p + 1;
        while k < tokens.len() && ["lowp", "mediump", "highp"].contains(&tokens[k]) {
            k += 1;
        }
        if k + 1 >= tokens.len() {
            continue;
        }
        let ty = tokens[k];
        for name in tokens[k + 1..].concat().split(',') {
            let name = name.split('[').next().unwrap_or("");
            if !name.is_empty() && name.chars().all(is_ident) && out.len() < MAX_UNIFORMS {
                out.push((name.to_string(), ty.to_string()));
            }
        }
    }
    out
}

/// Words of a WGSL source, each flagged when it directly follows `@`.
fn wgsl_words(source: &str) -> Vec<(String, bool)> {
    let mut words = Vec::new();
    let mut cur = String::new();
    let mut at = false;
    let mut prev = ' ';
    for c in strip_comments(source).chars().chain(std::iter::once(' ')) {
        if is_ident(c) {
            if cur.is_empty() {
                at = prev == '@';
            }
            cur.push(c);
        } else if !cur.is_empty() {
            words.push((std::mem::take(&mut cur), at));
        }
        prev = c;
    }
    words
}

/// `(kind, name)` pairs, as listed by [`wgsl_summary`].
pub type NamePairs = Vec<(String, String)>;

/// WGSL entry points as `(stage, name)` and `var<uniform>` bindings.
pub fn wgsl_summary(source: &str) -> (NamePairs, NamePairs) {
    let words = wgsl_words(source);
    let mut entries = Vec::new();
    let mut uniforms = Vec::new();
    for (i, (w, at)) in words.iter().enumerate() {
        if *at && ["vertex", "fragment", "compute"].contains(&w.as_str()) {
            if let Some(f) = words[i + 1..].iter().position(|(x, a)| x == "fn" && !a) {
                if let Some((name, _)) = words.get(i + 1 + f + 1) {
                    entries.push((w.clone(), name.clone()));
                }
            }
        }
        if w == "var" && !at && words.get(i + 1).is_some_and(|(x, _)| x == "uniform") {
            if let Some((name, _)) = words.get(i + 2) {
                let ty = words.get(i + 3).map(|(t, _)| t.clone()).unwrap_or_default();
                if uniforms.len() < MAX_UNIFORMS {
                    uniforms.push((name.clone(), ty));
                }
            }
        }
    }
    (entries, uniforms)
}

/// Nearest-rank percentile of sorted values.
pub fn percentile(sorted: &[f64], p: usize) -> f64 {
    let n = sorted.len();
    let rank = (p * n + 99) / 100;
    sorted[rank.max(1) - 1]
}

/// Frame statistics from frame timestamps.
#[derive(Clone, Debug, PartialEq)]
pub struct FrameStats {
    pub count: usize,
    pub fps: f64,
    pub mean: f64,
    pub p50: f64,
    pub p95: f64,
    pub p99: f64,
    pub min: f64,
    pub max: f64,
    pub jitter: f64,
    pub dropped: u64,
    pub long: Vec<(usize, f64)>,
    pub long_count: usize,
}

/// Profile ascending frame timestamps (at least two).
pub fn frame_stats(times: &[f64], target: f64, budget: f64) -> Option<FrameStats> {
    if times.len() < 2 {
        return None;
    }
    let deltas: Vec<f64> = times.windows(2).map(|w| w[1] - w[0]).collect();
    let n = deltas.len() as f64;
    let mean = (times[times.len() - 1] - times[0]) / n;
    let mut var = 0.0;
    for d in &deltas {
        var += (d - mean) * (d - mean);
    }
    let jitter = (var / n).sqrt();
    let mut sorted = deltas.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).expect("finite"));
    let mut dropped = 0u64;
    let mut long = Vec::new();
    let mut long_count = 0;
    for (i, d) in deltas.iter().enumerate() {
        let missed = (d / target).round() - 1.0;
        if missed > 0.0 {
            dropped += missed as u64;
        }
        if *d > budget {
            long_count += 1;
            if long.len() < MAX_LONG_FRAMES {
                long.push((i + 1, round_to(*d, 2)));
            }
        }
    }
    Some(FrameStats {
        count: times.len(),
        fps: if mean > 0.0 {
            round_to(1000.0 / mean, 1)
        } else {
            0.0
        },
        mean: round_to(mean, 2),
        p50: round_to(percentile(&sorted, 50), 2),
        p95: round_to(percentile(&sorted, 95), 2),
        p99: round_to(percentile(&sorted, 99), 2),
        min: round_to(sorted[0], 2),
        max: round_to(sorted[sorted.len() - 1], 2),
        jitter: round_to(jitter, 2),
        dropped,
        long,
        long_count,
    })
}

/// The deterministic sample trace: 121 frames at 120 Hz with small jitter,
/// one `render` loop, a one-shot `resize` callback, and one duplicate call.
fn sample_raf() -> Vec<(f64, String)> {
    let mut calls = Vec::new();
    for i in 0..=120u32 {
        let jitter = (f64::from((i * 37) % 7) - 3.0) * 0.05;
        let t = round_to(f64::from(i) * 1000.0 / 120.0 + jitter, 3);
        calls.push((t, "render".to_string()));
        if i == 10 {
            calls.push((t, "resize".to_string()));
        }
        if i == 50 {
            calls.push((t, "render".to_string()));
        }
    }
    calls
}

fn sample_contexts() -> Json {
    Json::Array(vec![Json::obj(vec![
        ("type", Json::String("webgl2".into())),
        ("label", Json::String("canvas#scene".into())),
        (
            "programs",
            Json::Array(vec![Json::obj(vec![
                ("name", Json::String("particles".into())),
                (
                    "shaders",
                    Json::Array(vec![
                        Json::obj(vec![
                            ("stage", Json::String("vertex".into())),
                            ("source", Json::String(SAMPLE_VERTEX.into())),
                        ]),
                        Json::obj(vec![
                            ("stage", Json::String("fragment".into())),
                            ("source", Json::String(SAMPLE_FRAGMENT.into())),
                        ]),
                    ]),
                ),
            ])]),
        ),
    ])])
}

fn pairs_json(items: &[(String, String)], a: &str, b: &str) -> Json {
    Json::Array(
        items
            .iter()
            .map(|(x, y)| {
                Json::obj(vec![
                    (a, Json::String(x.clone())),
                    (b, Json::String(y.clone())),
                ])
            })
            .collect(),
    )
}

/// Entry point for `execute_sample`.
pub fn profile(params: &Json) -> Json {
    let a = Args::new(params);
    let mut warnings: Vec<String> = Vec::new();
    let refresh = a
        .num("refreshRate")
        .map(|r| r.clamp(30.0, 360.0))
        .unwrap_or(120.0);
    let target = 1000.0 / refresh;
    let budget = a
        .num("frameBudgetMs")
        .map(|b| b.clamp(1.0, 1000.0))
        .unwrap_or(DEFAULT_BUDGET_MS);

    // RAF calls.
    let mut calls: Vec<(f64, String)> = Vec::new();
    let mut invalid = 0usize;
    let source_len;
    if let Some(list) = a.array("raf") {
        source_len = list.len();
        for raw in list.iter().take(MAX_CALLS) {
            let t = raw
                .get("t")
                .and_then(Json::as_number)
                .filter(|t| t.is_finite());
            let Some(t) = t else {
                invalid += 1;
                continue;
            };
            let cb = raw
                .get("callback")
                .and_then(Json::as_string)
                .filter(|s| !trim_ascii(s).is_empty())
                .cloned()
                .unwrap_or_else(|| "anonymous".into());
            calls.push((t, cb));
        }
    } else if let Some(list) = a.array("frames") {
        source_len = list.len();
        for raw in list.iter().take(MAX_CALLS) {
            match raw.as_number().filter(|t| t.is_finite()) {
                Some(t) => calls.push((t, "anonymous".into())),
                None => invalid += 1,
            }
        }
    } else {
        calls = sample_raf();
        source_len = calls.len();
    }
    if source_len > MAX_CALLS {
        warnings.push(format!(
            "Only the first {} of {} RAF calls were profiled.",
            MAX_CALLS, source_len
        ));
    }
    if invalid > 0 {
        warnings.push(format!(
            "Skipped {} entry(ies) without a finite timestamp.",
            invalid
        ));
    }
    if calls.windows(2).any(|w| w[1].0 < w[0].0) {
        warnings.push("Timestamps were out of order and have been sorted.".into());
        calls.sort_by(|x, y| x.0.partial_cmp(&y.0).expect("finite"));
    }

    // Frames and loops.
    let mut times: Vec<f64> = Vec::new();
    let mut loops: Vec<(String, usize, usize, usize, usize)> = Vec::new(); // name, frames, calls, first, last frame
    let mut index: HashMap<String, usize> = HashMap::new();
    for (t, cb) in &calls {
        if times.last() != Some(t) {
            times.push(*t);
        }
        let frame = times.len() - 1;
        match index.get(cb) {
            Some(&k) => {
                let l = &mut loops[k];
                l.2 += 1;
                if l.4 != frame {
                    l.1 += 1;
                    l.4 = frame;
                }
            }
            None => {
                index.insert(cb.clone(), loops.len());
                loops.push((cb.clone(), 1, 1, frame, frame));
            }
        }
    }
    let stats = frame_stats(&times, target, budget);
    if stats.is_none() {
        warnings.push("Need at least two frames to profile.".into());
    }
    let hidden = a
        .str("visibility")
        .is_some_and(|v| v.eq_ignore_ascii_case("hidden"));
    let throttled = hidden || stats.as_ref().is_some_and(|s| s.p50 >= 100.0);
    if throttled {
        warnings.push("RAF is throttled (background tab); timings are not representative.".into());
    }
    let overbudget = !throttled && stats.as_ref().is_some_and(|s| s.p95 > budget);
    let active: Vec<&(String, usize, usize, usize, usize)> =
        loops.iter().filter(|l| l.1 >= 2).collect();
    let duplicate_calls: usize = loops.iter().map(|l| l.2 - l.1).sum();

    // GPU contexts and shaders.
    let contexts_raw = match a.array("contexts") {
        Some(list) => list.clone(),
        None if a.get("raf").is_some() || a.get("frames").is_some() => Vec::new(),
        None => sample_contexts().as_array().cloned().unwrap_or_default(),
    };
    let mut contexts = Vec::new();
    let mut backends: Vec<&str> = Vec::new();
    let mut dump = Vec::new();
    let mut total_shaders = 0usize;
    let mut total_programs = 0usize;
    for (ci, raw) in contexts_raw.iter().enumerate() {
        let ty = raw
            .get("type")
            .and_then(Json::as_string)
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        let backend = match ty.as_str() {
            "webgl2" => "WebGL2",
            "webgl" | "experimental-webgl" => "WebGL",
            "webgpu" => "WebGPU",
            _ => {
                warnings.push(format!(
                    "Skipped context {}: type must be webgl, webgl2, or webgpu.",
                    ci
                ));
                continue;
            }
        };
        if !backends.contains(&backend) {
            backends.push(backend);
        }
        let wgsl = backend == "WebGPU";
        let label = raw
            .get("label")
            .and_then(Json::as_string)
            .cloned()
            .unwrap_or_else(|| format!("context-{}", ci));
        let mut programs: Vec<Json> = raw
            .get("programs")
            .and_then(Json::as_array)
            .cloned()
            .unwrap_or_default();
        if wgsl {
            for m in raw
                .get("modules")
                .and_then(Json::as_array)
                .map(Vec::as_slice)
                .unwrap_or(&[])
            {
                programs.push(Json::obj(vec![
                    ("name", m.get("label").cloned().unwrap_or(Json::Null)),
                    (
                        "shaders",
                        Json::Array(vec![Json::obj(vec![
                            ("stage", Json::String("module".into())),
                            ("source", m.get("source").cloned().unwrap_or(Json::Null)),
                        ])]),
                    ),
                ]));
            }
        }
        let mut ctx_shaders = 0usize;
        for prog in &programs {
            total_programs += 1;
            let pname = prog
                .get("name")
                .and_then(Json::as_string)
                .cloned()
                .unwrap_or_else(|| format!("program-{}", total_programs));
            for sh in prog
                .get("shaders")
                .and_then(Json::as_array)
                .map(Vec::as_slice)
                .unwrap_or(&[])
            {
                let stage = sh
                    .get("stage")
                    .and_then(Json::as_string)
                    .map(|s| s.to_ascii_lowercase())
                    .unwrap_or_default();
                let stages: &[&str] = if wgsl {
                    &["vertex", "fragment", "compute", "module"]
                } else {
                    &["vertex", "fragment"]
                };
                let source = sh.get("source").and_then(Json::as_string);
                let (Some(source), true) = (source, stages.contains(&stage.as_str())) else {
                    warnings.push(format!(
                        "Skipped a shader of {} in {}: it needs a {} stage and a source string.",
                        pname,
                        label,
                        stages.join("/")
                    ));
                    continue;
                };
                total_shaders += 1;
                ctx_shaders += 1;
                if dump.len() == MAX_DUMP {
                    continue;
                }
                let (language, entries, uniforms) = if wgsl {
                    let (e, u) = wgsl_summary(source);
                    ("WGSL".to_string(), e, u)
                } else {
                    (glsl_language(source), Vec::new(), glsl_uniforms(source))
                };
                let chars = source.chars().count();
                let lines = if source.is_empty() {
                    0
                } else {
                    source.split('\n').count() - usize::from(source.ends_with('\n'))
                };
                dump.push(Json::obj(vec![
                    ("context", Json::String(label.clone())),
                    ("program", Json::String(pname.clone())),
                    ("stage", Json::String(stage.clone())),
                    ("language", Json::String(language)),
                    ("lines", Json::Number(lines as f64)),
                    ("chars", Json::Number(chars as f64)),
                    ("hash", Json::String(fnv1a_hex(source))),
                    ("uniforms", pairs_json(&uniforms, "name", "type")),
                    ("entryPoints", pairs_json(&entries, "stage", "name")),
                    (
                        "source",
                        Json::String(source.chars().take(MAX_SOURCE).collect()),
                    ),
                    ("truncated", Json::Bool(chars > MAX_SOURCE)),
                ]));
            }
        }
        contexts.push(Json::obj(vec![
            ("type", Json::String(ty.clone())),
            ("backend", Json::String(backend.into())),
            ("label", Json::String(label)),
            ("shaders", Json::Number(ctx_shaders as f64)),
        ]));
    }
    if total_shaders > MAX_DUMP {
        warnings.push(format!(
            "Dumped the first {} of {} shaders.",
            MAX_DUMP, total_shaders
        ));
    }
    let gpu = ["WebGPU", "WebGL2", "WebGL"]
        .iter()
        .find(|b| backends.contains(b))
        .copied()
        .unwrap_or("none");

    // Libraries.
    let globals = match a.strings("globals") {
        Some(g) => g,
        None if a.get("raf").is_some() || a.get("frames").is_some() => Vec::new(),
        None => vec!["THREE".into(), "gsap".into()],
    };
    let mut libraries: Vec<String> = Vec::new();
    for g in &globals {
        if let Some((_, name)) = LIBRARIES.iter().find(|(k, _)| k == g) {
            if !libraries.iter().any(|l| l == name) {
                libraries.push(name.to_string());
            }
        }
    }

    let fps = stats.as_ref().map_or(0.0, |s| s.fps);
    let frames_json = stats.as_ref().map_or(Json::Null, |s| {
        Json::obj(vec![
            ("count", Json::Number(s.count as f64)),
            ("meanMs", Json::Number(s.mean)),
            ("p50Ms", Json::Number(s.p50)),
            ("p95Ms", Json::Number(s.p95)),
            ("p99Ms", Json::Number(s.p99)),
            ("minMs", Json::Number(s.min)),
            ("maxMs", Json::Number(s.max)),
            ("jitterMs", Json::Number(s.jitter)),
            ("dropped", Json::Number(s.dropped as f64)),
            ("longFrameCount", Json::Number(s.long_count as f64)),
            (
                "longFrames",
                Json::Array(
                    s.long
                        .iter()
                        .map(|(i, ms)| {
                            Json::obj(vec![
                                ("frame", Json::Number(*i as f64)),
                                ("ms", Json::Number(*ms)),
                            ])
                        })
                        .collect(),
                ),
            ),
        ])
    });
    Json::obj(vec![
        ("fps", Json::Number(fps)),
        ("refreshRate", Json::Number(refresh)),
        ("targetFrameMs", Json::Number(round_to(target, 2))),
        ("frameBudgetMs", Json::Number(budget)),
        ("overbudget", Json::Bool(overbudget)),
        ("throttled", Json::Bool(throttled)),
        ("frames", frames_json),
        ("multiRaf", Json::Bool(active.len() > 1)),
        ("loopCount", Json::Number(active.len() as f64)),
        (
            "loops",
            Json::Array(
                loops
                    .iter()
                    .map(|l| {
                        Json::obj(vec![
                            ("callback", Json::String(l.0.clone())),
                            ("frames", Json::Number(l.1 as f64)),
                            ("calls", Json::Number(l.2 as f64)),
                            ("firstFrame", Json::Number(l.3 as f64)),
                            ("loop", Json::Bool(l.1 >= 2)),
                        ])
                    })
                    .collect(),
            ),
        ),
        ("duplicateCalls", Json::Number(duplicate_calls as f64)),
        ("gpu", Json::String(gpu.into())),
        (
            "backends",
            Json::strings(backends.iter().map(|b| b.to_string())),
        ),
        ("contexts", Json::Array(contexts)),
        ("programs", Json::Number(total_programs as f64)),
        ("shaders", Json::Number(total_shaders as f64)),
        ("shaderDump", Json::Array(dump)),
        ("libraries", Json::strings(libraries)),
        (
            "telemetry",
            Json::obj(vec![
                ("fps", Json::Number(fps)),
                (
                    "frameMs",
                    Json::Number(stats.as_ref().map_or(0.0, |s| s.p50)),
                ),
                ("loops", Json::Number(active.len() as f64)),
            ]),
        ),
        ("warnings", Json::strings(warnings)),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    fn run(src: &str) -> Json {
        profile(&Json::parse(src).unwrap())
    }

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
        assert_eq!(out["multiRaf"], Json::Bool(false));
        assert_eq!(out["shaders"], Json::Number(2.0));
        assert_eq!(out["gpu"], Json::String("WebGL2".into()));
        assert_eq!(out["frameBudgetMs"], Json::Number(16.0));
        assert_eq!(out["overbudget"], Json::Bool(false));
        assert_eq!(out["duplicateCalls"], Json::Number(1.0));
        assert_eq!(out["libraries"].to_string(), r#"["Three.js","GSAP"]"#);
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = WebglShaderRadar;
        assert!(cap.target_files().iter().any(|f| f.contains("m07")));
    }

    #[test]
    fn fps_math() {
        let s = frame_stats(&[0.0, 10.0, 20.0, 40.0, 50.0], 1000.0 / 60.0, 16.0).unwrap();
        assert_eq!(s.fps, 80.0);
        assert_eq!(s.mean, 12.5);
        assert_eq!(s.p50, 10.0);
        assert_eq!(s.p95, 20.0);
        assert_eq!(s.jitter, 4.33);
        assert_eq!(s.long, vec![(3, 20.0)]);
        assert_eq!(s.dropped, 0);
        let s = frame_stats(&[0.0, 8.33, 33.33, 41.66], 1000.0 / 120.0, 16.0).unwrap();
        assert_eq!(s.dropped, 2);
        assert!(frame_stats(&[5.0], 8.0, 16.0).is_none());
        assert_eq!(percentile(&[1.0, 2.0, 3.0, 4.0], 50), 2.0);
        assert_eq!(percentile(&[1.0, 2.0, 3.0, 4.0], 99), 4.0);
    }

    #[test]
    fn multi_raf_counting() {
        let out = run(
            r#"{"raf":[{"t":0,"callback":"three"},{"t":0,"callback":"gsap"},{"t":0,"callback":"three"},
            {"t":8,"callback":"gsap"},{"t":8,"callback":"three"},{"t":16,"callback":"once"},{"t":16,"callback":"three"}]}"#,
        );
        assert_eq!(out["multiRaf"], Json::Bool(true));
        assert_eq!(out["loopCount"], Json::Number(2.0));
        assert_eq!(out["duplicateCalls"], Json::Number(1.0));
        let loops = out["loops"].as_array().unwrap();
        assert_eq!(loops[0]["frames"], Json::Number(3.0));
        assert_eq!(loops[0]["calls"], Json::Number(4.0));
        assert_eq!(loops[2]["loop"], Json::Bool(false));
        assert_eq!(out["gpu"], Json::String("none".into()));
        let single = run(r#"{"frames":[0,8,16,24]}"#);
        assert_eq!(single["multiRaf"], Json::Bool(false));
        assert_eq!(single["loopCount"], Json::Number(1.0));
        assert_eq!(single["fps"], Json::Number(125.0));
    }

    #[test]
    fn throttling_and_budget() {
        let out = run(r#"{"frames":[0,1000,2000,3000]}"#);
        assert_eq!(out["throttled"], Json::Bool(true));
        assert_eq!(out["overbudget"], Json::Bool(false));
        let out = run(r#"{"frames":[0,20,40,60],"frameBudgetMs":16}"#);
        assert_eq!(out["overbudget"], Json::Bool(true));
        assert_eq!(out["frames"]["longFrameCount"], Json::Number(3.0));
        let out = run(r#"{"frames":[0,8],"visibility":"Hidden"}"#);
        assert_eq!(out["throttled"], Json::Bool(true));
        let out = run(r#"{"frames":[16,0,8,"x"]}"#);
        assert_eq!(out["warnings"].as_array().unwrap().len(), 2);
        assert_eq!(out["fps"], Json::Number(125.0));
    }

    #[test]
    fn shader_summaries() {
        assert_eq!(glsl_language(SAMPLE_VERTEX), "GLSL ES 3.00");
        assert_eq!(glsl_language("void main(){}"), "GLSL ES 1.00");
        let u = glsl_uniforms("uniform highp vec2 a, b[4]; /* uniform float x; */ uniform sampler2D tex;\nuniform Block { mat4 m; };");
        assert_eq!(
            u,
            vec![
                ("a".to_string(), "vec2".to_string()),
                ("b".to_string(), "vec2".to_string()),
                ("tex".to_string(), "sampler2D".to_string()),
            ]
        );
        let (e, u) = wgsl_summary(
            "@group(0) @binding(0) var<uniform> u : Params;\n@vertex fn vs(@builtin(vertex_index) i : u32) -> @builtin(position) vec4f { }\n// @fragment fn hidden()\n@compute @workgroup_size(64) fn cs() {}",
        );
        assert_eq!(
            e,
            vec![
                ("vertex".to_string(), "vs".to_string()),
                ("compute".to_string(), "cs".to_string())
            ]
        );
        assert_eq!(u, vec![("u".to_string(), "Params".to_string())]);
    }

    #[test]
    fn gpu_backends_and_dump_cap() {
        let mut programs = Vec::new();
        for i in 0..10 {
            programs.push(format!(
                r#"{{"shaders":[{{"stage":"vertex","source":"// {}"}},{{"stage":"fragment","source":"{}"}}]}}"#,
                i,
                "x".repeat(5000)
            ));
        }
        let src = format!(
            r#"{{"frames":[0,8],"contexts":[{{"type":"webgl2","programs":[{}]}},{{"type":"webgpu","modules":[{{"label":"m","source":"@fragment fn fs() {{}}"}}]}},{{"type":"2d"}}]}}"#,
            programs.join(",")
        );
        let out = run(&src);
        assert_eq!(out["gpu"], Json::String("WebGPU".into()));
        assert_eq!(out["backends"].to_string(), r#"["WebGL2","WebGPU"]"#);
        assert_eq!(out["shaders"], Json::Number(21.0));
        let dump = out["shaderDump"].as_array().unwrap();
        assert_eq!(dump.len(), MAX_DUMP);
        assert_eq!(dump[1]["truncated"], Json::Bool(true));
        assert_eq!(dump[0]["program"], Json::String("program-1".into()));
        assert_eq!(out["warnings"].as_array().unwrap().len(), 2);
    }
}
