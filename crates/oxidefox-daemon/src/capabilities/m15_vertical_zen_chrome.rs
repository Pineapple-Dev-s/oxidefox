//! `m15` — 120fps collapsible vertical tabs, borderless Zen mode
//! (`userChrome.css`), and a Rust telemetry status bar.
//!
//! The pure pipeline computes the chrome state the UI renders:
//!
//! 1. **State.** Zen mode, the rail preference (collapsed or expanded),
//!    hover, and the viewport, after replaying toggle / hover / resize /
//!    shortcut events in order.
//! 2. **Rail.** The rail is collapsed when the user collapsed it, in Zen
//!    mode, or on narrow viewports; hovering a collapsed rail expands it as
//!    an overlay without reflowing content. Large tab counts are virtualized
//!    to the visible window plus overscan.
//! 3. **Telemetry bar.** FPS samples go through the daemon's
//!    [`RingBuffer`] (flat memory); the bar shows FPS, IPC latency, slot
//!    readiness, and ring usage, and flags stalled telemetry as stale
//!    instead of freezing a value.
//! 4. **Layering.** Content, rail, toolbar, rail overlay, and status bar,
//!    bottom to top; Zen hides the toolbar but never the status bar.

use oxidefox_protocol::Json;

use super::impl_handler;
use crate::params::{fmt_num, round_to, Args};
use crate::ring::RingBuffer;

pub struct VerticalZenChrome;

impl_handler!(
    VerticalZenChrome,
    id = "m15",
    name = "Vertical Zen Chrome",
    summary =
        "120fps collapsible vertical tabs, borderless Zen mode, and a Rust telemetry status bar.",
    shortcut = "Cmd+Shift+Z",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m15_vertical_zen_chrome.rs",
        "browser-ui/src/capabilities/m15-vertical-zen-chrome/index.mjs",
        "engine/chrome/slots/m15-vertical-zen-chrome.css",
        "docs/specs/m15.md",
    ],
    sample = |params: &Json| chrome(params)
);

/// Width of the collapsed rail, in CSS pixels.
pub const RAIL_COLLAPSED: f64 = 40.0;
/// Default width of the expanded rail.
pub const RAIL_EXPANDED: f64 = 240.0;
/// Viewports narrower than this collapse the rail automatically.
pub const NARROW_BELOW: f64 = 900.0;
/// Height of the status bar.
pub const STATUS_BAR_HEIGHT: f64 = 22.0;
/// The rail is virtualized above this many tabs.
pub const VIRTUALIZE_AFTER: usize = 40;
/// Rows rendered beyond each edge of the visible window.
pub const OVERSCAN: i64 = 4;
/// Capacity of the FPS sample ring (one second at 120 Hz).
pub const RING_CAPACITY: usize = 120;
/// At most this many tabs and events are considered.
pub const MAX_TABS: usize = 10_000;
pub const MAX_EVENTS: usize = 1000;
/// Shortcuts.
pub const ZEN_SHORTCUT: &str = "Cmd+Shift+Z";
pub const RAIL_SHORTCUT: &str = "Cmd+Alt+B";

fn is_ws(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\r' | '\u{0b}' | '\u{0c}')
}

/// Canonical form of a shortcut: lowercase, `ctrl`/`meta`/`command` → `cmd`,
/// `option` → `alt`, modifiers sorted. `None` when it has no key.
pub fn canonical_shortcut(text: &str) -> Option<String> {
    let parts: Vec<String> = text
        .split('+')
        .map(|p| p.trim_matches(is_ws).to_ascii_lowercase())
        .collect();
    let (key, mods) = parts.split_last()?;
    if key.is_empty() {
        return None;
    }
    let mut mods: Vec<&str> = mods
        .iter()
        .map(|m| match m.as_str() {
            "ctrl" | "control" | "meta" | "command" | "cmd" => "cmd",
            "option" | "alt" => "alt",
            "shift" => "shift",
            _ => "?",
        })
        .collect();
    if mods.contains(&"?") {
        return None;
    }
    mods.sort_unstable();
    mods.dedup();
    mods.push(key);
    Some(mods.join("+"))
}

/// Chrome state that events mutate.
#[derive(Clone, Debug, PartialEq)]
pub struct State {
    pub zen: bool,
    pub collapsed: bool,
    pub hover: bool,
    pub width: f64,
    pub height: f64,
}

impl State {
    /// Whether the rail is shown collapsed (by preference, Zen, or width).
    pub fn effective_collapsed(&self) -> bool {
        self.collapsed || self.zen || self.width < NARROW_BELOW
    }
}

/// Apply one event; returns its canonical name, or `None` when unknown.
pub fn apply(state: &mut State, event: &Json) -> Option<String> {
    let kind = match event {
        Json::String(s) => s.clone(),
        _ => event
            .get("type")
            .and_then(Json::as_string)
            .cloned()
            .unwrap_or_default(),
    };
    let action = match kind.as_str() {
        "key" => {
            let key = event
                .get("key")
                .and_then(Json::as_string)
                .and_then(|k| canonical_shortcut(k));
            if key == canonical_shortcut(ZEN_SHORTCUT) {
                "toggle-zen"
            } else if key == canonical_shortcut(RAIL_SHORTCUT) {
                "toggle-rail"
            } else {
                return None;
            }
        }
        other @ ("toggle-zen" | "toggle-rail" | "hover" | "leave" | "resize") => other,
        _ => return None,
    };
    match action {
        "toggle-zen" => state.zen = !state.zen,
        "toggle-rail" => state.collapsed = !state.collapsed,
        "hover" => state.hover = true,
        "leave" => state.hover = false,
        _ => {
            let dim = |k: &str| {
                event
                    .get(k)
                    .and_then(Json::as_number)
                    .filter(|n| n.is_finite() && *n >= 0.0)
                    .map(|n| n.floor().min(20_000.0))
            };
            let (w, h) = (dim("width"), dim("height"));
            if w.is_none() && h.is_none() {
                return None;
            }
            state.width = w.unwrap_or(state.width);
            state.height = h.unwrap_or(state.height);
        }
    }
    Some(action.to_string())
}

/// The virtualized window of the rail: `(first, last, rendered)`.
pub fn rail_window(
    total: usize,
    row: f64,
    avail: f64,
    scroll_top: f64,
) -> (Option<i64>, Option<i64>, usize) {
    if total == 0 {
        return (None, None, 0);
    }
    let last_index = total as i64 - 1;
    if total <= VIRTUALIZE_AFTER {
        return (Some(0), Some(last_index), total);
    }
    let first_visible = (scroll_top / row).floor() as i64;
    let last_visible = ((scroll_top + avail) / row).ceil() as i64 - 1;
    let first = (first_visible - OVERSCAN).max(0);
    let last = (last_visible + OVERSCAN).min(last_index).max(first);
    (Some(first), Some(last), (last - first + 1) as usize)
}

fn level_ratio(value: f64, target: f64) -> &'static str {
    if value >= 0.9 * target {
        "ok"
    } else if value >= 0.5 * target {
        "warn"
    } else {
        "err"
    }
}

fn sample_samples() -> Vec<f64> {
    (0..130u32)
        .map(|i| {
            if i % 13 == 0 {
                118.0
            } else if i % 7 == 0 {
                119.0
            } else {
                120.0
            }
        })
        .collect()
}

fn opt_num(v: Option<i64>) -> Json {
    v.map_or(Json::Null, |n| Json::Number(n as f64))
}

/// Entry point for `execute_sample`.
pub fn chrome(params: &Json) -> Json {
    let a = Args::new(params);
    let mut warnings: Vec<String> = Vec::new();
    let fps_target = a
        .num("fps")
        .map(|f| f.clamp(30.0, 360.0).round())
        .unwrap_or(120.0);
    let vertical = a.bool("vertical").unwrap_or(true);
    let status_bar = a.bool("statusBar").unwrap_or(true);
    let expanded = a
        .num("expandedWidth")
        .map(|w| w.clamp(160.0, 480.0).round())
        .unwrap_or(RAIL_EXPANDED);
    let viewport = a.get("viewport");
    let dim = |k: &str, d: f64| {
        viewport
            .and_then(|v| v.get(k))
            .and_then(Json::as_number)
            .filter(|n| n.is_finite() && *n >= 0.0)
            .map_or(d, |n| n.floor().min(20_000.0))
    };
    let mut state = State {
        zen: a.bool("zen").unwrap_or(true),
        collapsed: a.bool("collapsed").unwrap_or(true),
        hover: a.bool("hover").unwrap_or(false),
        width: dim("width", 1440.0),
        height: dim("height", 900.0),
    };

    // Events.
    let events = a.array("events").map(Vec::as_slice).unwrap_or(&[]);
    if events.len() > MAX_EVENTS {
        warnings.push(format!(
            "Only the first {} of {} events were replayed.",
            MAX_EVENTS,
            events.len()
        ));
    }
    let mut history = Vec::new();
    for (i, e) in events.iter().take(MAX_EVENTS).enumerate() {
        match apply(&mut state, e) {
            Some(action) => history.push(Json::obj(vec![
                ("event", Json::String(action)),
                ("zenMode", Json::Bool(state.zen)),
                ("collapsed", Json::Bool(state.effective_collapsed())),
                (
                    "railWidth",
                    Json::Number(rail_width(&state, vertical, expanded)),
                ),
            ])),
            None => warnings.push(format!("Ignored event {}: unknown or incomplete.", i + 1)),
        }
    }

    // Rail.
    let tab_count = match a.get("tabs") {
        Some(Json::Array(items)) => items.len(),
        Some(Json::Number(n)) if n.is_finite() && *n >= 0.0 => n.floor() as usize,
        Some(_) => {
            warnings.push("Ignored tabs: expected a count or a list.".into());
            64
        }
        None => 64,
    };
    if tab_count > MAX_TABS {
        warnings.push(format!("Only the first {} tabs are laid out.", MAX_TABS));
    }
    let tab_count = tab_count.min(MAX_TABS);
    let collapsed = state.effective_collapsed();
    let narrow = state.width < NARROW_BELOW;
    let overlay = vertical && state.hover && collapsed;
    let width = rail_width(&state, vertical, expanded);
    let inset = if !vertical {
        0.0
    } else if collapsed {
        RAIL_COLLAPSED
    } else {
        expanded
    };
    let row = if collapsed && !state.hover {
        40.0
    } else {
        36.0
    };
    let avail = (state.height - if status_bar { STATUS_BAR_HEIGHT } else { 0.0 }).max(0.0);
    let scroll_height = tab_count as f64 * row;
    let scroll_top = a
        .num("scrollTop")
        .map_or(0.0, |s| s.floor())
        .clamp(0.0, (scroll_height - avail).max(0.0));
    let (first, last, rendered) = if vertical {
        rail_window(tab_count, row, avail, scroll_top)
    } else {
        (None, None, 0)
    };

    // Telemetry.
    let t = a.get("telemetry");
    let tnum = |k: &str| {
        t.and_then(|v| v.get(k))
            .and_then(Json::as_number)
            .filter(|n| n.is_finite())
    };
    let samples: Vec<f64> = match t.and_then(|v| v.get("samples")).and_then(Json::as_array) {
        Some(list) => list
            .iter()
            .filter_map(Json::as_number)
            .filter(|n| n.is_finite() && *n >= 0.0)
            .collect(),
        None => sample_samples(),
    };
    let mut ring = RingBuffer::new(RING_CAPACITY);
    for s in &samples {
        ring.push(*s);
    }
    let buffered = ring.to_vec();
    let (fps, min_fps) = if buffered.is_empty() {
        warnings.push("No telemetry samples yet.".into());
        (0.0, 0.0)
    } else {
        let mut sum = 0.0;
        for s in &buffered {
            sum += s;
        }
        let min = buffered.iter().cloned().fold(f64::INFINITY, f64::min);
        ((sum / buffered.len() as f64).round(), round_to(min, 1))
    };
    let ipc_ms = round_to(tnum("ipcMs").unwrap_or(0.8).clamp(0.0, 60_000.0), 2);
    let slot_obj = t.and_then(|v| v.get("slots"));
    let slot_num = |k: &str, d: f64| {
        slot_obj
            .and_then(|s| s.get(k))
            .and_then(Json::as_number)
            .filter(|n| n.is_finite() && *n >= 0.0)
            .map_or(d, |n| n.floor().min(1000.0))
    };
    let slots_total = slot_num("total", 15.0);
    let slots_ready = slot_num("ready", slots_total).min(slots_total);
    let now = tnum("now").unwrap_or(10_000.0);
    let updated = tnum("updatedAt").unwrap_or(9_984.0);
    let stale_after = tnum("staleAfterMs").map_or(1000.0, |s| s.clamp(100.0, 60_000.0));
    let age = (now - updated).max(0.0);
    let stale = age > stale_after;

    let level = |l: &'static str| if stale { "stale" } else { l };
    let mut entries = vec![
        (
            "fps",
            format!("{} fps", fmt_num(fps, 0)),
            level(level_ratio(fps, fps_target)),
        ),
        (
            "ipc",
            format!("ipc {} ms", fmt_num(ipc_ms, 2)),
            level(if ipc_ms <= 4.0 {
                "ok"
            } else if ipc_ms <= 16.0 {
                "warn"
            } else {
                "err"
            }),
        ),
        (
            "slots",
            format!(
                "{}/{} slots",
                fmt_num(slots_ready, 0),
                fmt_num(slots_total, 0)
            ),
            level(if slots_ready == slots_total {
                "ok"
            } else if slots_ready > 0.0 {
                "warn"
            } else {
                "err"
            }),
        ),
        (
            "memory",
            format!("ring {}/{}", buffered.len(), RING_CAPACITY),
            level("ok"),
        ),
    ];
    if stale {
        entries.push((
            "stale",
            format!("stale {} s", fmt_num(age / 1000.0, 1)),
            "warn",
        ));
    }
    let status_json = Json::Array(
        entries
            .into_iter()
            .map(|(k, text, l)| {
                Json::obj(vec![
                    ("key", Json::String(k.into())),
                    ("text", Json::String(text)),
                    ("level", Json::String(l.into())),
                ])
            })
            .collect(),
    );

    let layer = |name: &str, z: f64, visible: bool| {
        Json::obj(vec![
            ("name", Json::String(name.into())),
            ("z", Json::Number(z)),
            ("visible", Json::Bool(visible)),
        ])
    };
    let attr = |selector: &str, name: &str, value: bool| {
        Json::obj(vec![
            ("selector", Json::String(selector.into())),
            ("name", Json::String(name.into())),
            ("value", Json::String(value.to_string())),
        ])
    };
    let px = |n: f64| Json::String(format!("{}px", fmt_num(n, 0)));

    Json::obj(vec![
        ("fps", Json::Number(fps_target)),
        ("zenMode", Json::Bool(state.zen)),
        ("vertical", Json::Bool(vertical)),
        ("railWidth", Json::Number(width)),
        ("statusBar", Json::Bool(status_bar)),
        (
            "telemetry",
            Json::obj(vec![
                ("fps", Json::Number(fps)),
                ("minFps", Json::Number(min_fps)),
                ("memory", Json::String("rust-ringbuffer".into())),
                ("buffered", Json::Number(buffered.len() as f64)),
                ("capacity", Json::Number(RING_CAPACITY as f64)),
                ("dropped", Json::Number(ring.dropped() as f64)),
                ("ipcMs", Json::Number(ipc_ms)),
                ("slotsReady", Json::Number(slots_ready)),
                ("slotsTotal", Json::Number(slots_total)),
                ("ageMs", Json::Number(round_to(age, 2))),
                ("stale", Json::Bool(stale)),
            ]),
        ),
        (
            "rail",
            Json::obj(vec![
                ("visible", Json::Bool(vertical)),
                ("collapsed", Json::Bool(collapsed)),
                ("autoCollapsed", Json::Bool(narrow && !state.collapsed)),
                ("overlay", Json::Bool(overlay)),
                ("width", Json::Number(width)),
                ("expandedWidth", Json::Number(expanded)),
                ("contentInset", Json::Number(inset)),
                ("rowHeight", Json::Number(row)),
                ("tabCount", Json::Number(tab_count as f64)),
                (
                    "virtualized",
                    Json::Bool(vertical && tab_count > VIRTUALIZE_AFTER),
                ),
                ("scrollTop", Json::Number(scroll_top)),
                ("scrollHeight", Json::Number(scroll_height)),
                ("firstIndex", opt_num(first)),
                ("lastIndex", opt_num(last)),
                ("rendered", Json::Number(rendered as f64)),
            ]),
        ),
        ("status", status_json),
        (
            "layers",
            Json::Array(vec![
                layer("content", 0.0, true),
                layer("rail", 10.0, vertical),
                layer("toolbar", 20.0, !state.zen),
                layer("rail-overlay", 30.0, overlay),
                layer("status-bar", 2_147_483_647.0, status_bar),
            ]),
        ),
        (
            "chrome",
            Json::obj(vec![
                (
                    "attributes",
                    Json::Array(vec![
                        attr("body", "zen-mode", state.zen),
                        attr("#tabbrowser-tabs", "zen-vertical", vertical),
                        attr("#tabbrowser-tabs", "zen-collapsed", collapsed),
                        attr("#tabbrowser-tabs", "zen-overlay", overlay),
                        attr("#ox-telemetry-status", "stale", stale),
                    ]),
                ),
                (
                    "variables",
                    Json::obj(vec![
                        ("--ox-zen-rail-width", px(width)),
                        ("--ox-zen-rail-expanded", px(expanded)),
                        ("--ox-zen-content-inset", px(inset)),
                    ]),
                ),
            ]),
        ),
        (
            "loop",
            Json::obj(vec![
                ("hz", Json::Number(fps_target)),
                (
                    "frameBudgetMs",
                    Json::Number(round_to(1000.0 / fps_target, 2)),
                ),
                (
                    "statusEveryFrames",
                    Json::Number((fps_target / 4.0).round()),
                ),
            ]),
        ),
        (
            "shortcuts",
            Json::obj(vec![
                ("zen", Json::String(ZEN_SHORTCUT.into())),
                ("rail", Json::String(RAIL_SHORTCUT.into())),
            ]),
        ),
        ("history", Json::Array(history)),
        ("warnings", Json::strings(warnings)),
    ])
}

/// Visible rail width for a state.
pub fn rail_width(state: &State, vertical: bool, expanded: f64) -> f64 {
    if !vertical {
        0.0
    } else if state.effective_collapsed() && !state.hover {
        RAIL_COLLAPSED
    } else {
        expanded
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    fn run(src: &str) -> Json {
        chrome(&Json::parse(src).unwrap())
    }

    #[test]
    fn reports_slot_identity() {
        let cap = VerticalZenChrome;
        assert_eq!(cap.id(), "m15");
    }

    #[test]
    fn sample_matches_contract() {
        let out = VerticalZenChrome.execute_sample(&Json::Null);
        assert_eq!(out["fps"], Json::Number(120.0));
        assert_eq!(out["zenMode"], Json::Bool(true));
        assert_eq!(out["vertical"], Json::Bool(true));
        assert_eq!(out["railWidth"], Json::Number(40.0));
        assert_eq!(out["statusBar"], Json::Bool(true));
        assert_eq!(out["telemetry"]["fps"], Json::Number(120.0));
        assert_eq!(
            out["telemetry"]["memory"],
            Json::String("rust-ringbuffer".into())
        );
        assert_eq!(out["telemetry"]["dropped"], Json::Number(10.0));
        assert_eq!(out["telemetry"]["stale"], Json::Bool(false));
    }

    #[test]
    fn zen_toggle_state() {
        let out = run(
            r#"{"events":["toggle-zen",{"type":"key","key":"ctrl + shift + z"},{"type":"key","key":"Shift+Cmd+Z"},"bogus",{"type":"resize"}]}"#,
        );
        let h = out["history"].as_array().unwrap();
        assert_eq!(h.len(), 3);
        assert_eq!(h[0]["zenMode"], Json::Bool(false));
        assert_eq!(h[0]["collapsed"], Json::Bool(true));
        assert_eq!(h[1]["zenMode"], Json::Bool(true));
        assert_eq!(out["zenMode"], Json::Bool(false));
        assert_eq!(out["warnings"].as_array().unwrap().len(), 2);
        // Zen hides the toolbar, never the status bar.
        let zen = run(r#"{"zen":true}"#);
        let layers = zen["layers"].as_array().unwrap();
        assert_eq!(layers[2]["visible"], Json::Bool(false));
        assert_eq!(layers[4]["visible"], Json::Bool(true));
    }

    #[test]
    fn rail_collapse_hover_and_narrow() {
        let out = run(r#"{"zen":false,"collapsed":false}"#);
        assert_eq!(out["railWidth"], Json::Number(240.0));
        assert_eq!(out["rail"]["contentInset"], Json::Number(240.0));
        let narrow = run(r#"{"zen":false,"collapsed":false,"viewport":{"width":800}}"#);
        assert_eq!(narrow["railWidth"], Json::Number(40.0));
        assert_eq!(narrow["rail"]["autoCollapsed"], Json::Bool(true));
        let hover = run(r#"{"hover":true,"expandedWidth":999}"#);
        assert_eq!(hover["railWidth"], Json::Number(480.0));
        assert_eq!(hover["rail"]["overlay"], Json::Bool(true));
        assert_eq!(hover["rail"]["contentInset"], Json::Number(40.0));
        let flat = run(r#"{"vertical":false}"#);
        assert_eq!(flat["railWidth"], Json::Number(0.0));
        assert_eq!(flat["rail"]["rendered"], Json::Number(0.0));
        let keys = run(r#"{"zen":false,"events":[{"type":"key","key":"Option+Command+B"}]}"#);
        assert_eq!(keys["railWidth"], Json::Number(240.0));
    }

    #[test]
    fn rail_virtualization() {
        assert_eq!(rail_window(0, 40.0, 878.0, 0.0), (None, None, 0));
        assert_eq!(rail_window(10, 40.0, 878.0, 0.0), (Some(0), Some(9), 10));
        assert_eq!(rail_window(1000, 40.0, 878.0, 0.0), (Some(0), Some(25), 26));
        assert_eq!(
            rail_window(1000, 40.0, 878.0, 4000.0),
            (Some(96), Some(125), 30)
        );
        let out = run(r#"{"tabs":1000,"scrollTop":999999}"#);
        assert_eq!(out["rail"]["scrollTop"], Json::Number(39_122.0));
        assert_eq!(out["rail"]["lastIndex"], Json::Number(999.0));
        let sample = chrome(&Json::Null);
        assert_eq!(sample["rail"]["virtualized"], Json::Bool(true));
        assert_eq!(sample["rail"]["rendered"], Json::Number(26.0));
    }

    #[test]
    fn telemetry_bar_levels_and_stale() {
        let out = run(
            r#"{"fps":60,"telemetry":{"samples":[20,40],"ipcMs":7.256,"slots":{"ready":12,"total":15},"now":5000,"updatedAt":2500}}"#,
        );
        let status = out["status"].as_array().unwrap();
        assert_eq!(status[0]["text"], Json::String("30 fps".into()));
        assert_eq!(status[0]["level"], Json::String("stale".into()));
        assert_eq!(status[1]["text"], Json::String("ipc 7.26 ms".into()));
        assert_eq!(status[4]["text"], Json::String("stale 2.5 s".into()));
        assert_eq!(
            out["chrome"]["attributes"].as_array().unwrap()[4]["value"],
            Json::String("true".into())
        );
        let fresh = run(r#"{"telemetry":{"samples":[100],"ipcMs":20,"slots":{"ready":0}}}"#);
        let status = fresh["status"].as_array().unwrap();
        assert_eq!(status[0]["level"], Json::String("warn".into()));
        assert_eq!(status[1]["level"], Json::String("err".into()));
        assert_eq!(status[2]["level"], Json::String("err".into()));
        let empty = run(r#"{"telemetry":{"samples":[]}}"#);
        assert_eq!(empty["telemetry"]["fps"], Json::Number(0.0));
        assert_eq!(canonical_shortcut("Cmd+").as_deref(), None);
        assert_eq!(canonical_shortcut("Hyper+K").as_deref(), None);
    }
}
