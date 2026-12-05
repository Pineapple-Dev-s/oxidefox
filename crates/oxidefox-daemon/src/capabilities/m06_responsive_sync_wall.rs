//! `m06` — Synchronized mobile / tablet / desktop multi-viewport matrix with
//! scroll, pointer, and input sync.
//!
//! The pure pipeline plans the wall and replays an event trace through the
//! sync protocol, exactly as the UI's live dispatcher does:
//!
//! 1. **Viewports** come from `WxH` strings, `{ width, height }` objects, or
//!    preset names (at most 8, deduplicated, 200–7680 × 200–4320) and are
//!    laid out side by side at one shared scale that fits the canvas.
//! 2. **Master**: the configured viewport drives the others. Focusing another
//!    viewport promotes it until it blurs.
//! 3. **Frames**: events are grouped into animation frames
//!    (`floor(t × fps / 1000)`). Within a frame, scroll and pointer events are
//!    coalesced (the last one wins); focus, blur, and input are dispatched in
//!    order.
//! 4. **Scroll** syncs by fraction of each viewport's scrollable range, so
//!    different content heights stay aligned. **Pointer** positions map by
//!    normalized viewport coordinates. **Input** is broadcast to the matching
//!    field in the other viewports, except values of sensitive fields
//!    (passwords, tokens, card data), which are redacted.
//!
//! Events from a viewport that is not the master are ignored, and detached
//! viewports neither drive nor follow.

use oxidefox_protocol::Json;

use super::impl_handler;
use crate::params::{round_to, Args};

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
    sample = |params: &Json| plan(params)
);

/// At most this many viewports are shown.
pub const MAX_VIEWPORTS: usize = 8;
/// At most this many events are replayed.
pub const MAX_EVENTS: usize = 1000;
/// Gap between panes, in canvas pixels.
pub const GUTTER: f64 = 16.0;

/// Named device sizes.
pub const PRESETS: [(&str, u32, u32); 10] = [
    ("iphone-se", 375, 667),
    ("iphone-15", 393, 852),
    ("pixel-8", 412, 915),
    ("galaxy-s24", 360, 780),
    ("ipad-mini", 744, 1133),
    ("ipad-air", 820, 1180),
    ("ipad-pro", 1024, 1366),
    ("laptop", 1280, 800),
    ("desktop", 1440, 900),
    ("full-hd", 1920, 1080),
];

/// Named viewport sets.
pub const PRESET_SETS: [(&str, &[&str]); 5] = [
    ("default", &["390x844", "768x1024", "1440x900"]),
    ("phones", &["iphone-se", "iphone-15", "pixel-8"]),
    ("tablets", &["ipad-mini", "ipad-air", "ipad-pro"]),
    ("desktops", &["laptop", "desktop", "full-hd"]),
    (
        "all-classes",
        &["iphone-15", "ipad-air", "desktop", "full-hd"],
    ),
];

const SYNC_KINDS: [&str; 3] = ["scroll", "pointer", "input"];
const SENSITIVE: [&str; 9] = [
    "password", "passwd", "secret", "token", "otp", "cvv", "cvc", "card", "ssn",
];

/// One viewport of the wall.
#[derive(Clone, Debug, PartialEq)]
pub struct Viewport {
    pub label: String,
    pub width: u32,
    pub height: u32,
    pub content: f64,
}

impl Viewport {
    /// `mobile` below 600 px, `tablet` below 1024 px, else `desktop`.
    pub fn class(&self) -> &'static str {
        if self.width < 600 {
            "mobile"
        } else if self.width < 1024 {
            "tablet"
        } else {
            "desktop"
        }
    }

    fn range(&self) -> f64 {
        (self.content - f64::from(self.height)).max(0.0)
    }
}

/// Default document height for a viewport width: narrower layouts reflow
/// taller (`2400 × sqrt(1440 / width)`).
pub fn default_content_height(width: u32) -> f64 {
    (2400.0 * (1440.0 / f64::from(width)).sqrt()).round()
}

fn is_ws(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\r' | '\u{0b}' | '\u{0c}')
}

/// Parse `"390x844"`, `"390 × 844"`, or a preset name into a size.
pub fn parse_size(text: &str) -> Option<(u32, u32)> {
    let compact: String = text
        .chars()
        .filter(|c| !is_ws(*c))
        .collect::<String>()
        .to_ascii_lowercase();
    if let Some((_, w, h)) = PRESETS.iter().find(|(name, _, _)| *name == compact) {
        return Some((*w, *h));
    }
    let (w, h) = compact
        .split_once('x')
        .or_else(|| compact.split_once('×'))?;
    let digits = |s: &str| !s.is_empty() && s.len() <= 5 && s.bytes().all(|b| b.is_ascii_digit());
    if !digits(w) || !digits(h) {
        return None;
    }
    Some((w.parse().ok()?, h.parse().ok()?))
}

fn size_of(raw: &Json) -> Option<(u32, u32)> {
    match raw {
        Json::String(s) => parse_size(s),
        Json::Object(_) => {
            let dim = |k: &str| {
                raw.get(k)
                    .and_then(Json::as_number)
                    .filter(|n| n.is_finite() && n.fract() == 0.0 && *n >= 0.0 && *n <= 99_999.0)
                    .map(|n| n as u32)
            };
            Some((dim("width")?, dim("height")?))
        }
        _ => None,
    }
}

fn label_of(raw: &Json) -> Option<String> {
    size_of(raw).map(|(w, h)| format!("{}x{}", w, h))
}

fn describe(raw: &Json) -> String {
    match raw {
        Json::String(s) => format!("\"{}\"", s),
        Json::Object(_) => label_of(raw).unwrap_or_else(|| "an object".into()),
        Json::Array(_) => "an array".into(),
        Json::Number(_) => "a number".into(),
        Json::Bool(_) => "a boolean".into(),
        Json::Null => "null".into(),
    }
}

/// Whether a field name or type marks a sensitive value.
pub fn is_sensitive(target: &str, input_type: &str) -> bool {
    let t = target.to_ascii_lowercase();
    input_type.eq_ignore_ascii_case("password") || SENSITIVE.iter().any(|s| t.contains(s))
}

/// Map a scroll offset on `from` to the same fraction of `to`.
pub fn map_scroll(top: f64, from: &Viewport, to: &Viewport) -> (f64, f64) {
    let fraction = if from.range() > 0.0 {
        (top / from.range()).clamp(0.0, 1.0)
    } else {
        0.0
    };
    (fraction, (fraction * to.range()).round())
}

/// Map a pointer position by normalized viewport coordinates.
pub fn map_pointer(x: f64, y: f64, from: &Viewport, to: &Viewport) -> (f64, f64) {
    let nx = (x / f64::from(from.width)).clamp(0.0, 1.0);
    let ny = (y / f64::from(from.height)).clamp(0.0, 1.0);
    (
        round_to(nx * f64::from(to.width), 1),
        round_to(ny * f64::from(to.height), 1),
    )
}

/// One validated event.
#[derive(Clone, Debug)]
struct Event {
    kind: String,
    t: f64,
    viewport: String,
    top: f64,
    x: f64,
    y: f64,
    target: String,
    input_type: String,
    value: String,
}

fn sample_events() -> Json {
    Json::parse(
        r##"[
          { "type": "scroll", "t": 0, "viewport": "390x844", "top": 400 },
          { "type": "scroll", "t": 3, "viewport": "390x844", "top": 800 },
          { "type": "scroll", "t": 6, "viewport": "390x844", "top": 1200 },
          { "type": "pointer", "t": 7, "viewport": "390x844", "x": 195, "y": 422 },
          { "type": "scroll", "t": 12, "viewport": "390x844", "top": 1600 },
          { "type": "scroll", "t": 13, "viewport": "1440x900", "top": 50 },
          { "type": "focus", "t": 30, "viewport": "768x1024", "target": "#email" },
          { "type": "input", "t": 31, "viewport": "768x1024", "target": "#email", "value": "ada@example.test" },
          { "type": "input", "t": 32, "viewport": "768x1024", "target": "#password", "inputType": "password", "value": "hunter2" },
          { "type": "scroll", "t": 40, "viewport": "768x1024", "top": 500 },
          { "type": "blur", "t": 60, "viewport": "768x1024" },
          { "type": "scroll", "t": 70, "viewport": "390x844", "top": 0 }
        ]"##,
    )
    .expect("valid sample events")
}

fn pair_list(items: Vec<(String, Json)>, key: &str, value_key: &str) -> Json {
    Json::Array(
        items
            .into_iter()
            .map(|(label, v)| Json::obj(vec![(key, Json::String(label)), (value_key, v)]))
            .collect(),
    )
}

/// Entry point for `execute_sample`.
pub fn plan(params: &Json) -> Json {
    let a = Args::new(params);
    let mut warnings: Vec<String> = Vec::new();

    // Viewports.
    let preset = a.get("preset").and_then(Json::as_string).cloned();
    let raw_list: Vec<Json> = match (a.array("viewports"), &preset) {
        (Some(list), _) => list.clone(),
        (None, Some(name)) => match PRESET_SETS.iter().find(|(n, _)| *n == name.as_str()) {
            Some((_, items)) => items.iter().map(|s| Json::String(s.to_string())).collect(),
            None => {
                warnings.push(format!(
                    "Unknown preset \"{}\"; expected default, phones, tablets, desktops, or all-classes.",
                    name
                ));
                PRESET_SETS[0]
                    .1
                    .iter()
                    .map(|s| Json::String(s.to_string()))
                    .collect()
            }
        },
        (None, None) => PRESET_SETS[0]
            .1
            .iter()
            .map(|s| Json::String(s.to_string()))
            .collect(),
    };
    let heights = a.get("contentHeights");
    let mut viewports: Vec<Viewport> = Vec::new();
    for raw in &raw_list {
        let Some((w, h)) = size_of(raw) else {
            warnings.push(format!(
                "Skipped viewport {}: expected WxH or a preset name.",
                describe(raw)
            ));
            continue;
        };
        if !(200..=7680).contains(&w) || !(200..=4320).contains(&h) {
            warnings.push(format!(
                "Skipped viewport {}x{}: sizes must be 200–7680 × 200–4320.",
                w, h
            ));
            continue;
        }
        let label = format!("{}x{}", w, h);
        if viewports.iter().any(|v| v.label == label) {
            warnings.push(format!("Skipped duplicate viewport {}.", label));
            continue;
        }
        if viewports.len() == MAX_VIEWPORTS {
            warnings.push(format!(
                "Only the first {} viewports are shown; skipped {}.",
                MAX_VIEWPORTS, label
            ));
            continue;
        }
        let content = heights
            .and_then(|m| m.get(&label))
            .and_then(Json::as_number)
            .filter(|n| n.is_finite() && *n >= f64::from(h))
            .unwrap_or_else(|| default_content_height(w).max(f64::from(h)));
        viewports.push(Viewport {
            label,
            width: w,
            height: h,
            content,
        });
    }
    if viewports.is_empty() {
        warnings.push("No valid viewports; using the default wall.".into());
        for s in PRESET_SETS[0].1 {
            let (w, h) = parse_size(s).expect("valid default");
            viewports.push(Viewport {
                label: s.to_string(),
                width: w,
                height: h,
                content: default_content_height(w),
            });
        }
    }

    // Sync modes.
    let sync_raw: Vec<String> = match a.get("sync") {
        Some(Json::String(s)) => s
            .split(|c: char| c == '+' || c == ',' || is_ws(c))
            .filter(|p| !p.is_empty())
            .map(|p| p.to_ascii_lowercase())
            .collect(),
        Some(Json::Array(items)) => items
            .iter()
            .filter_map(Json::as_string)
            .map(|s| s.to_ascii_lowercase())
            .collect(),
        _ => SYNC_KINDS.iter().map(|s| s.to_string()).collect(),
    };
    for s in &sync_raw {
        if !SYNC_KINDS.contains(&s.as_str()) && s != "none" {
            warnings.push(format!(
                "Unknown sync mode \"{}\"; expected scroll, pointer, input, or none.",
                s
            ));
        }
    }
    let modes: Vec<&str> = SYNC_KINDS
        .iter()
        .copied()
        .filter(|k| sync_raw.iter().any(|s| s == k))
        .collect();
    let sync_label = if modes.is_empty() {
        "none".to_string()
    } else {
        modes.join("+")
    };
    let syncs = |k: &str| modes.contains(&k);

    // Master and detached viewports.
    let base_master = match a.get("master") {
        Some(raw) => match label_of(raw).filter(|l| viewports.iter().any(|v| v.label == *l)) {
            Some(l) => l,
            None => {
                warnings.push(format!(
                    "Master {} is not on the wall; using {}.",
                    describe(raw),
                    viewports[0].label
                ));
                viewports[0].label.clone()
            }
        },
        None => viewports[0].label.clone(),
    };
    let mut detached: Vec<String> = Vec::new();
    for raw in a.array("detached").map(Vec::as_slice).unwrap_or(&[]) {
        match label_of(raw).filter(|l| viewports.iter().any(|v| v.label == *l)) {
            Some(l) if l == base_master => {
                warnings.push(format!("The master {} cannot be detached.", l))
            }
            Some(l) if !detached.contains(&l) => detached.push(l),
            Some(_) => {}
            None => warnings.push(format!(
                "Cannot detach {}: it is not on the wall.",
                describe(raw)
            )),
        }
    }

    // Layout.
    let canvas_w = a
        .num("canvasWidth")
        .filter(|n| *n >= 100.0)
        .unwrap_or(1600.0);
    let canvas_h = a
        .num("canvasHeight")
        .filter(|n| *n >= 100.0)
        .unwrap_or(900.0);
    let sum_w: f64 = viewports.iter().map(|v| f64::from(v.width)).sum();
    let max_h = viewports.iter().map(|v| v.height).max().unwrap_or(1);
    let gutters = GUTTER * (viewports.len() as f64 - 1.0);
    let scale = (((canvas_w - gutters) / sum_w)
        .min(canvas_h / f64::from(max_h))
        .min(1.0)
        .max(0.0001)
        * 10_000.0)
        .floor()
        / 10_000.0;
    let mut x = 0.0;
    let layout: Vec<Json> = viewports
        .iter()
        .map(|v| {
            let item = Json::obj(vec![
                ("viewport", Json::String(v.label.clone())),
                ("class", Json::String(v.class().into())),
                ("x", Json::Number(round_to(x, 1))),
                (
                    "width",
                    Json::Number(round_to(f64::from(v.width) * scale, 1)),
                ),
                (
                    "height",
                    Json::Number(round_to(f64::from(v.height) * scale, 1)),
                ),
                ("contentHeight", Json::Number(v.content)),
                ("detached", Json::Bool(detached.contains(&v.label))),
            ]);
            x += f64::from(v.width) * scale + GUTTER;
            item
        })
        .collect();

    // Events.
    let fps = a.num("fps").map(|f| f.clamp(30.0, 240.0)).unwrap_or(120.0);
    let raw_events = match a.array("events") {
        Some(list) => list.clone(),
        None => sample_events().as_array().cloned().unwrap_or_default(),
    };
    if raw_events.len() > MAX_EVENTS {
        warnings.push(format!(
            "Only the first {} of {} events were replayed.",
            MAX_EVENTS,
            raw_events.len()
        ));
    }
    let mut events: Vec<Event> = Vec::new();
    let mut invalid = 0usize;
    let mut last_t = 0.0f64;
    for raw in raw_events.iter().take(MAX_EVENTS) {
        let text = |k: &str| {
            raw.get(k)
                .and_then(Json::as_string)
                .cloned()
                .unwrap_or_default()
        };
        let num = |k: &str| {
            raw.get(k)
                .and_then(Json::as_number)
                .filter(|n| n.is_finite())
        };
        let kind = text("type");
        let viewport = raw.get("viewport").and_then(label_of);
        let valid_kind = ["scroll", "pointer", "focus", "blur", "input"].contains(&kind.as_str());
        let Some(viewport) =
            viewport.filter(|l| valid_kind && viewports.iter().any(|v| v.label == *l))
        else {
            invalid += 1;
            continue;
        };
        let t = num("t").filter(|t| *t >= 0.0).unwrap_or(last_t).max(last_t);
        last_t = t;
        events.push(Event {
            kind,
            t,
            viewport,
            top: num("top").unwrap_or(0.0).max(0.0),
            x: num("x").unwrap_or(0.0),
            y: num("y").unwrap_or(0.0),
            target: text("target"),
            input_type: text("inputType"),
            value: text("value"),
        });
    }
    if invalid > 0 {
        warnings.push(format!(
            "Skipped {} event(s) with an unknown type or viewport.",
            invalid
        ));
    }

    // Replay.
    let find = |label: &str| {
        viewports
            .iter()
            .find(|v| v.label == label)
            .expect("known viewport")
    };
    let followers = |source: &str| -> Vec<&Viewport> {
        viewports
            .iter()
            .filter(|v| v.label != source && !detached.contains(&v.label))
            .collect()
    };
    let mut master = base_master.clone();
    let mut frames: Vec<Json> = Vec::new();
    let (mut ignored, mut coalesced, mut redacted, mut promotions) =
        (0usize, 0usize, 0usize, 0usize);
    let mut i = 0;
    while i < events.len() {
        let frame = (events[i].t * fps / 1000.0).floor();
        let mut j = i;
        while j < events.len() && (events[j].t * fps / 1000.0).floor() == frame {
            j += 1;
        }
        let mut scroll: Option<(String, f64)> = None;
        let mut pointer: Option<(String, f64, f64)> = None;
        let mut actions: Vec<Json> = Vec::new();
        let mut frame_coalesced = 0usize;
        for e in &events[i..j] {
            let from_master = e.viewport == master;
            let is_detached = detached.contains(&e.viewport);
            match e.kind.as_str() {
                "focus" => {
                    if is_detached {
                        ignored += 1;
                        continue;
                    }
                    if !from_master {
                        promotions += 1;
                        master = e.viewport.clone();
                    }
                    let targets = if syncs("input") {
                        followers(&e.viewport)
                            .iter()
                            .map(|v| Json::String(v.label.clone()))
                            .collect()
                    } else {
                        Vec::new()
                    };
                    actions.push(Json::obj(vec![
                        ("type", Json::String("focus".into())),
                        ("viewport", Json::String(e.viewport.clone())),
                        ("target", Json::String(e.target.clone())),
                        ("mirrored", Json::Array(targets)),
                    ]));
                }
                "blur" => {
                    if from_master && master != base_master {
                        master = base_master.clone();
                        actions.push(Json::obj(vec![
                            ("type", Json::String("blur".into())),
                            ("viewport", Json::String(e.viewport.clone())),
                            ("master", Json::String(master.clone())),
                        ]));
                    } else {
                        ignored += 1;
                    }
                }
                "input" => {
                    if !from_master {
                        ignored += 1;
                        continue;
                    }
                    let sensitive = is_sensitive(&e.target, &e.input_type);
                    if sensitive {
                        redacted += 1;
                    }
                    let targets: Vec<Json> = if syncs("input") && !sensitive {
                        followers(&e.viewport)
                            .iter()
                            .map(|v| Json::String(v.label.clone()))
                            .collect()
                    } else {
                        Vec::new()
                    };
                    actions.push(Json::obj(vec![
                        ("type", Json::String("input".into())),
                        ("viewport", Json::String(e.viewport.clone())),
                        ("target", Json::String(e.target.clone())),
                        (
                            "value",
                            if sensitive {
                                Json::Null
                            } else {
                                Json::String(e.value.clone())
                            },
                        ),
                        ("redacted", Json::Bool(sensitive)),
                        ("mirrored", Json::Array(targets)),
                    ]));
                }
                "scroll" => {
                    if !from_master || !syncs("scroll") {
                        ignored += 1;
                        continue;
                    }
                    if scroll.is_some() {
                        frame_coalesced += 1;
                    }
                    scroll = Some((e.viewport.clone(), e.top));
                }
                _ => {
                    if !from_master || !syncs("pointer") {
                        ignored += 1;
                        continue;
                    }
                    if pointer.is_some() {
                        frame_coalesced += 1;
                    }
                    pointer = Some((e.viewport.clone(), e.x, e.y));
                }
            }
        }
        coalesced += frame_coalesced;
        let scroll_json = scroll.map_or(Json::Null, |(src, top)| {
            let from = find(&src);
            let (fraction, _) = map_scroll(top, from, from);
            let tops = followers(&src)
                .into_iter()
                .map(|to| (to.label.clone(), Json::Number(map_scroll(top, from, to).1)))
                .collect();
            Json::obj(vec![
                ("source", Json::String(src.clone())),
                ("top", Json::Number(top)),
                ("fraction", Json::Number(round_to(fraction, 4))),
                ("tops", pair_list(tops, "viewport", "top")),
            ])
        });
        let pointer_json = pointer.map_or(Json::Null, |(src, x, y)| {
            let from = find(&src);
            let positions = followers(&src)
                .into_iter()
                .map(|to| {
                    let (px, py) = map_pointer(x, y, from, to);
                    Json::obj(vec![
                        ("viewport", Json::String(to.label.clone())),
                        ("x", Json::Number(px)),
                        ("y", Json::Number(py)),
                    ])
                })
                .collect();
            Json::obj(vec![
                ("source", Json::String(src.clone())),
                ("x", Json::Number(x)),
                ("y", Json::Number(y)),
                ("positions", Json::Array(positions)),
            ])
        });
        frames.push(Json::obj(vec![
            ("frame", Json::Number(frame)),
            ("t", Json::Number(round_to(frame * 1000.0 / fps, 2))),
            ("master", Json::String(master.clone())),
            ("scroll", scroll_json),
            ("pointer", pointer_json),
            ("actions", Json::Array(actions)),
            ("coalesced", Json::Number(frame_coalesced as f64)),
        ]));
        i = j;
    }

    let active = viewports.len() - detached.len();
    let frame_count = frames.len();
    Json::obj(vec![
        (
            "viewports",
            Json::Array(
                viewports
                    .iter()
                    .map(|v| Json::String(v.label.clone()))
                    .collect(),
            ),
        ),
        ("sync", Json::String(sync_label)),
        ("master", Json::String(base_master)),
        ("detached", Json::strings(detached.clone())),
        ("fps", Json::Number(fps)),
        ("scale", Json::Number(scale)),
        ("layout", Json::Array(layout)),
        ("frames", Json::Array(frames)),
        (
            "stats",
            Json::obj(vec![
                ("events", Json::Number(events.len() as f64)),
                ("frames", Json::Number(frame_count as f64)),
                ("coalesced", Json::Number(coalesced as f64)),
                ("ignored", Json::Number(ignored as f64)),
                ("redacted", Json::Number(redacted as f64)),
                ("promotions", Json::Number(promotions as f64)),
            ]),
        ),
        (
            "telemetry",
            Json::obj(vec![
                ("viewports", Json::Number(viewports.len() as f64)),
                ("active", Json::Number(active as f64)),
                ("detached", Json::Number(detached.len() as f64)),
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
        plan(&Json::parse(src).unwrap())
    }

    fn vp(w: u32, h: u32, content: f64) -> Viewport {
        Viewport {
            label: format!("{}x{}", w, h),
            width: w,
            height: h,
            content,
        }
    }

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
        assert_eq!(out["sync"], Json::String("scroll+pointer+input".into()));
        assert_eq!(out["master"], Json::String("390x844".into()));
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = ResponsiveSyncWall;
        assert!(cap.target_files().iter().any(|f| f.contains("m06")));
    }

    #[test]
    fn fraction_sync_math() {
        let phone = vp(390, 844, 4844.0);
        let desk = vp(1440, 900, 2900.0);
        assert_eq!(map_scroll(2000.0, &phone, &desk), (0.5, 1000.0));
        assert_eq!(map_scroll(9999.0, &phone, &desk), (1.0, 2000.0));
        assert_eq!(map_scroll(-5.0, &phone, &desk), (0.0, 0.0));
        let short = vp(800, 600, 600.0);
        assert_eq!(map_scroll(100.0, &short, &desk), (0.0, 0.0));
        assert_eq!(default_content_height(1440), 2400.0);
        assert_eq!(default_content_height(390), 4612.0);
    }

    #[test]
    fn pointer_mapping_uses_normalized_coordinates() {
        let phone = vp(390, 844, 2000.0);
        let desk = vp(1440, 900, 2000.0);
        assert_eq!(map_pointer(195.0, 422.0, &phone, &desk), (720.0, 450.0));
        assert_eq!(map_pointer(-10.0, 9999.0, &phone, &desk), (0.0, 900.0));
        assert_eq!(map_pointer(130.0, 0.0, &phone, &desk), (480.0, 0.0));
    }

    #[test]
    fn sample_replay_coalesces_promotes_and_redacts() {
        let out = plan(&Json::Null);
        let frames = out["frames"].as_array().unwrap();
        // Frame 0 holds scrolls at t = 0, 3, 6 and the pointer at t = 7.
        assert_eq!(frames[0]["coalesced"], Json::Number(2.0));
        assert_eq!(frames[0]["scroll"]["top"], Json::Number(1200.0));
        let stats = &out["stats"];
        assert_eq!(stats["ignored"], Json::Number(1.0));
        assert_eq!(stats["redacted"], Json::Number(1.0));
        assert_eq!(stats["promotions"], Json::Number(1.0));
        let focus_frame = frames
            .iter()
            .find(|f| f["actions"].as_array().unwrap().len() > 1)
            .unwrap();
        assert_eq!(focus_frame["master"], Json::String("768x1024".into()));
        let actions = focus_frame["actions"].as_array().unwrap();
        assert_eq!(actions[2]["value"], Json::Null);
        assert_eq!(actions[2]["mirrored"].as_array().unwrap().len(), 0);
        assert_eq!(actions[1]["mirrored"].as_array().unwrap().len(), 2);
        let last = frames.last().unwrap();
        assert_eq!(last["master"], Json::String("390x844".into()));
    }

    #[test]
    fn viewports_presets_and_validation() {
        let out = run(r#"{"preset":"phones"}"#);
        assert_eq!(
            out["viewports"].to_string(),
            r#"["375x667","393x852","412x915"]"#
        );
        let out = run(
            r#"{"viewports":["390 × 844","desktop",{"width":768,"height":1024},"390x844","10x10","bogus",3]}"#,
        );
        assert_eq!(
            out["viewports"].to_string(),
            r#"["390x844","1440x900","768x1024"]"#
        );
        assert_eq!(out["warnings"].as_array().unwrap().len(), 4);
        let none = run(r#"{"viewports":[]}"#);
        assert_eq!(none["viewports"].as_array().unwrap().len(), 3);
        assert_eq!(parse_size("IPhone-15"), Some((393, 852)));
        assert_eq!(parse_size("123456x1"), None);
    }

    #[test]
    fn sync_toggles_and_detach() {
        let out = run(r#"{"sync":"pointer, scroll","detached":["1440x900","390x844","4k"]}"#);
        assert_eq!(out["sync"], Json::String("scroll+pointer".into()));
        assert_eq!(out["detached"].to_string(), r#"["1440x900"]"#);
        assert_eq!(out["telemetry"]["active"], Json::Number(2.0));
        let tops = out["frames"].as_array().unwrap()[0]["scroll"]["tops"]
            .as_array()
            .unwrap()
            .len();
        assert_eq!(tops, 1);
        let off = run(r#"{"sync":"none"}"#);
        assert_eq!(off["sync"], Json::String("none".into()));
        assert!(off["frames"]
            .as_array()
            .unwrap()
            .iter()
            .all(|f| f["scroll"] == Json::Null));
    }

    #[test]
    fn layout_fits_the_canvas() {
        let out = plan(&Json::Null);
        assert_eq!(out["scale"], Json::Number(0.6035));
        let layout = out["layout"].as_array().unwrap();
        assert_eq!(layout[1]["x"], Json::Number(251.4));
        assert_eq!(layout[2]["class"], Json::String("desktop".into()));
        assert!(is_sensitive("card_number", "text"));
        assert!(is_sensitive("pin", "PASSWORD"));
        assert!(!is_sensitive("#email", "email"));
    }
}
