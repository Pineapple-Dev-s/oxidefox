//! `m12` — Live `/100` UI craft, WCAG contrast, CLS, tap-target, and
//! anti-AI-slop visual x-ray auditor.
//!
//! The UI (`browser-ui/src/capabilities/m12-anti-slop-xray/`) walks the live
//! page into a flat list of element measurements; this module and its UI twin
//! turn that list into an identical scored report.
//!
//! ## Checks and weights
//!
//! | rule            | weight | score (`0..1`)                               | pass when            |
//! |-----------------|-------:|----------------------------------------------|----------------------|
//! | `contrast-aa`   |     35 | share of text elements meeting WCAG          | every element passes |
//! | `tap-target`    |     20 | share of interactive targets ≥ 24×24 px      | every target passes  |
//! | `cls`           |     20 | `1` at ≤ 0.1, `0` at ≥ 0.25, linear between  | CLS ≤ 0.1            |
//! | `spacing-scale` |     15 | share of spacing values on the `base` grid   | share ≥ 0.9          |
//! | `slop`          |     10 | `1 − 0.25 × signals` (floored at 0)          | no signals           |
//!
//! The score is the weighted mean over **measured** checks, scaled to `/100`;
//! checks without input are excluded and noted. Severity: `pass` ≥ 90,
//! `warn` ≥ 70, `fail` otherwise; with no measurable check the score is a
//! neutral 50 with severity `warn`.

use oxidefox_protocol::Json;

use super::impl_handler;
use crate::color::{composite, contrast_ratio, parse_color, rgb_to_oklch, to_hex, Rgba};
use crate::params::{fmt_num, round_to, Args};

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
    sample = |params: &Json| audit(params)
);

/// At most this many elements are audited per tick.
pub const MAX_ELEMENTS: usize = 2000;
/// At most this many failures are listed per check.
pub const MAX_FAILURES: usize = 10;
/// WCAG 2.2 SC 2.5.8 minimum target size (AA), in CSS px.
pub const MIN_TARGET: f64 = 24.0;
/// The comfortable target size most platform guidelines recommend.
pub const RECOMMENDED_TARGET: f64 = 44.0;

const WEIGHTS: [(&str, f64); 5] = [
    ("contrast-aa", 35.0),
    ("tap-target", 20.0),
    ("cls", 20.0),
    ("spacing-scale", 15.0),
    ("slop", 10.0),
];
const INTERACTIVE_TAGS: [&str; 6] = ["a", "button", "input", "select", "textarea", "summary"];
const INTERACTIVE_ROLES: [&str; 8] = [
    "button", "link", "checkbox", "radio", "tab", "menuitem", "switch", "option",
];
const COLOR_FUNCTIONS: [&str; 5] = ["rgb", "rgba", "hsl", "hsla", "oklch"];
/// Marketing filler that generated pages overuse.
pub const BUZZWORDS: [&str; 14] = [
    "unlock",
    "seamless",
    "seamlessly",
    "elevate",
    "supercharge",
    "revolutionize",
    "game-changer",
    "next-level",
    "empower",
    "cutting-edge",
    "effortless",
    "effortlessly",
    "leverage",
    "fast-paced",
];

/// One measured element, normalized from the input JSON.
struct Element {
    selector: String,
    tag: String,
    text: String,
    color: Option<Rgba>,
    background: Option<Rgba>,
    font_size: f64,
    font_weight: f64,
    rect: [Option<f64>; 4],
    hidden: bool,
    interactive: bool,
    inline: bool,
    radius: f64,
    spacing: Vec<f64>,
    background_image: String,
    box_shadow: String,
}

fn finite(v: Option<&Json>) -> Option<f64> {
    v.and_then(Json::as_number).filter(|n| n.is_finite())
}

fn text_of(v: &Json, key: &str) -> String {
    v.get(key)
        .and_then(Json::as_string)
        .cloned()
        .unwrap_or_default()
}

/// Collapse runs of ASCII whitespace and trim.
fn clean_text(s: &str) -> String {
    s.split([' ', '\t', '\n', '\r', '\u{0b}', '\u{0c}'])
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

impl Element {
    fn from_json(v: &Json) -> Element {
        let tag = text_of(v, "tag").to_ascii_lowercase();
        let role = text_of(v, "role").to_ascii_lowercase();
        let interactive = match v.get("interactive").and_then(Json::as_bool) {
            Some(flag) => flag,
            None => {
                INTERACTIVE_TAGS.contains(&tag.as_str())
                    || INTERACTIVE_ROLES.contains(&role.as_str())
            }
        };
        let selector = match text_of(v, "selector") {
            s if s.is_empty() => {
                if tag.is_empty() {
                    "(element)".to_string()
                } else {
                    tag.clone()
                }
            }
            s => s,
        };
        Element {
            selector,
            text: clean_text(&text_of(v, "text")),
            color: parse_color(&text_of(v, "color")),
            background: parse_color(&text_of(v, "background")),
            font_size: finite(v.get("fontSize")).unwrap_or(16.0),
            font_weight: finite(v.get("fontWeight")).unwrap_or(400.0),
            rect: [
                finite(v.get("x")),
                finite(v.get("y")),
                finite(v.get("width")),
                finite(v.get("height")),
            ],
            hidden: v.get("hidden").and_then(Json::as_bool) == Some(true),
            interactive,
            inline: v.get("inline").and_then(Json::as_bool) == Some(true),
            radius: finite(v.get("radius")).unwrap_or(0.0),
            spacing: v
                .get("spacing")
                .and_then(Json::as_array)
                .map(|a| {
                    a.iter()
                        .filter_map(|x| finite(Some(x)))
                        .filter(|n| *n > 0.0)
                        .collect()
                })
                .unwrap_or_default(),
            background_image: text_of(v, "backgroundImage"),
            box_shadow: text_of(v, "boxShadow"),
            tag,
        }
    }

    /// Hidden, zero-sized, or entirely outside the viewport horizontally or
    /// above the page.
    fn invisible(&self, viewport_width: Option<f64>) -> bool {
        if self.hidden {
            return true;
        }
        let [x, y, w, h] = self.rect;
        if w.is_some_and(|w| w <= 0.0) || h.is_some_and(|h| h <= 0.0) {
            return true;
        }
        if let (Some(x), Some(w)) = (x, w) {
            if x + w <= 0.0 || viewport_width.is_some_and(|vw| x >= vw) {
                return true;
            }
        }
        matches!((y, h), (Some(y), Some(h)) if y + h <= 0.0)
    }
}

fn failure(selector: &str, detail: String) -> Json {
    Json::obj(vec![
        ("selector", Json::String(selector.into())),
        ("detail", Json::String(detail)),
    ])
}

/// The measured outcome of one check before weighting.
struct Outcome {
    score: f64,
    pass: bool,
    value: Json,
    threshold: Json,
    audited: usize,
    failures: Vec<Json>,
}

fn is_large_text(e: &Element) -> bool {
    e.font_size >= 24.0 || (e.font_size >= 18.66 && e.font_weight >= 700.0)
}

fn check_contrast(visible: &[&Element], page_bg: Rgba, enhanced: bool) -> Option<Outcome> {
    let mut audited = 0;
    let mut passing = 0;
    let mut failures = Vec::new();
    let mut worst: Option<f64> = None;
    for e in visible.iter().filter(|e| !e.text.is_empty()) {
        let Some(fg) = e.color else { continue };
        let bg = match e.background {
            Some(bg) if bg.a < 1.0 => composite(bg, page_bg),
            Some(bg) => bg,
            None => page_bg,
        };
        let ratio = contrast_ratio(fg, bg);
        let large = is_large_text(e);
        let min = match (enhanced, large) {
            (false, false) => 4.5,
            (false, true) => 3.0,
            (true, false) => 7.0,
            (true, true) => 4.5,
        };
        audited += 1;
        worst = Some(worst.map_or(ratio, |w: f64| w.min(ratio)));
        if ratio >= min {
            passing += 1;
        } else if failures.len() < MAX_FAILURES {
            let shown = if fg.a < 1.0 { composite(fg, bg) } else { fg };
            failures.push(failure(
                &e.selector,
                format!(
                    "{}:1 < {}:1 ({} on {}{})",
                    fmt_num(ratio, 2),
                    fmt_num(min, 1),
                    to_hex(shown),
                    to_hex(bg),
                    if large { ", large text" } else { "" }
                ),
            ));
        }
    }
    (audited > 0).then(|| Outcome {
        score: passing as f64 / audited as f64,
        pass: passing == audited,
        value: Json::Number(round_to(worst.unwrap_or(21.0), 2)),
        threshold: Json::Number(if enhanced { 7.0 } else { 4.5 }),
        audited,
        failures,
    })
}

fn check_targets(visible: &[&Element]) -> Option<Outcome> {
    let mut audited = 0;
    let mut passing = 0;
    let mut comfortable = 0;
    let mut failures = Vec::new();
    for e in visible.iter().filter(|e| e.interactive && !e.inline) {
        let (Some(w), Some(h)) = (e.rect[2], e.rect[3]) else {
            continue;
        };
        audited += 1;
        if w >= RECOMMENDED_TARGET && h >= RECOMMENDED_TARGET {
            comfortable += 1;
        }
        if w >= MIN_TARGET && h >= MIN_TARGET {
            passing += 1;
        } else if failures.len() < MAX_FAILURES {
            failures.push(failure(
                &e.selector,
                format!(
                    "{}×{} px < {}×{} px",
                    fmt_num(w, 1),
                    fmt_num(h, 1),
                    MIN_TARGET,
                    MIN_TARGET
                ),
            ));
        }
    }
    (audited > 0).then(|| Outcome {
        score: passing as f64 / audited as f64,
        pass: passing == audited,
        value: Json::obj(vec![
            ("passing", Json::Number(passing as f64)),
            ("comfortable", Json::Number(comfortable as f64)),
        ]),
        threshold: Json::Number(MIN_TARGET),
        audited,
        failures,
    })
}

/// Cumulative Layout Shift with the web-vitals session-window rule: shifts
/// less than 1 s apart join a window of at most 5 s; CLS is the largest
/// window. Shifts right after user input are ignored. Returns the CLS and
/// the number of counted shifts.
pub fn cumulative_layout_shift(entries: &[Json]) -> (f64, usize) {
    let (mut best, mut current) = (0.0f64, 0.0f64);
    let (mut first, mut last) = (0.0f64, 0.0f64);
    let mut counted = 0;
    for e in entries {
        let Some(value) = finite(e.get("value")).filter(|v| *v >= 0.0) else {
            continue;
        };
        if e.get("hadRecentInput").and_then(Json::as_bool) == Some(true) {
            continue;
        }
        let t = finite(e.get("startTime")).unwrap_or(last);
        if counted > 0 && t - last < 1000.0 && t - first < 5000.0 {
            current += value;
        } else {
            current = value;
            first = t;
        }
        last = t;
        counted += 1;
        best = best.max(current);
    }
    (best, counted)
}

fn check_cls(a: &Args) -> Option<Outcome> {
    let (cls, audited) = match (a.num("cls"), a.array("layoutShifts")) {
        (Some(v), _) if v >= 0.0 => (v, 1),
        (_, Some(entries)) => {
            let (cls, counted) = cumulative_layout_shift(entries);
            // An empty but present list means "observed, no shifts".
            (cls, counted.max(1))
        }
        _ => return None,
    };
    let score = if cls <= 0.1 {
        1.0
    } else if cls >= 0.25 {
        0.0
    } else {
        (0.25 - cls) / 0.15
    };
    let failures = if cls > 0.1 {
        vec![failure(
            "document",
            format!("CLS {} > 0.1", fmt_num(cls, 3)),
        )]
    } else {
        Vec::new()
    };
    Some(Outcome {
        score,
        pass: cls <= 0.1,
        value: Json::Number(round_to(cls, 3)),
        threshold: Json::Number(0.1),
        audited,
        failures,
    })
}

fn check_spacing(visible: &[&Element], base: f64) -> Option<Outcome> {
    let mut audited = 0;
    let mut on_grid = 0;
    let mut failures = Vec::new();
    let mut seen: Vec<(String, f64)> = Vec::new();
    for e in visible {
        for &v in &e.spacing {
            audited += 1;
            let r = v % base;
            if v <= 2.0 || r < 0.05 || base - r < 0.05 {
                on_grid += 1;
                continue;
            }
            if failures.len() < MAX_FAILURES
                && !seen.iter().any(|(s, x)| *s == e.selector && *x == v)
            {
                seen.push((e.selector.clone(), v));
                failures.push(failure(
                    &e.selector,
                    format!("{}px is off the {}px grid", fmt_num(v, 2), fmt_num(base, 2)),
                ));
            }
        }
    }
    (audited > 0).then(|| {
        let score = on_grid as f64 / audited as f64;
        Outcome {
            score,
            pass: score >= 0.9,
            value: Json::Number(round_to(score, 3)),
            threshold: Json::Number(0.9),
            audited,
            failures,
        }
    })
}

/// Pull every parseable color (`#hex`, `rgb()`, `rgba()`, `hsl()`, `hsla()`,
/// `oklch()`) out of a CSS value such as a gradient or a shadow list.
pub fn extract_colors(css: &str) -> Vec<Rgba> {
    let chars: Vec<char> = css.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '#' {
            let start = i;
            i += 1;
            while i < chars.len() && chars[i].is_ascii_hexdigit() {
                i += 1;
            }
            let token: String = chars[start..i].iter().collect();
            out.extend(parse_color(&token));
            continue;
        }
        if c.is_ascii_alphabetic() {
            let start = i;
            while i < chars.len() && (chars[i].is_ascii_alphanumeric() || chars[i] == '-') {
                i += 1;
            }
            let word: String = chars[start..i]
                .iter()
                .collect::<String>()
                .to_ascii_lowercase();
            if i < chars.len() && chars[i] == '(' && COLOR_FUNCTIONS.contains(&word.as_str()) {
                let mut end = i;
                while end < chars.len() && chars[end] != ')' {
                    end += 1;
                }
                if end < chars.len() {
                    let token: String = chars[start..=end].iter().collect();
                    out.extend(parse_color(&token));
                    i = end + 1;
                }
            }
            continue;
        }
        i += 1;
    }
    out
}

/// The largest `<number>px` length in a CSS value (e.g. a shadow's blur).
pub fn max_px(css: &str) -> f64 {
    let chars: Vec<char> = css.chars().collect();
    let mut best = 0.0f64;
    let mut i = 0;
    while i < chars.len() {
        if chars[i].is_ascii_digit() || chars[i] == '.' {
            let start = i;
            while i < chars.len() && (chars[i].is_ascii_digit() || chars[i] == '.') {
                i += 1;
            }
            let token: String = chars[start..i].iter().collect();
            if chars.get(i) == Some(&'p') && chars.get(i + 1) == Some(&'x') {
                if let Ok(n) = token.parse::<f64>() {
                    best = best.max(n);
                }
            }
            continue;
        }
        i += 1;
    }
    best
}

fn is_emoji(c: char) -> bool {
    matches!(c as u32, 0x1F000..=0x1FAFF | 0x2600..=0x27BF)
}

/// Whether `text` (ASCII-lowercased) contains `word` delimited by
/// non-alphanumeric characters.
fn contains_word(text: &str, word: &str) -> bool {
    let mut from = 0;
    while let Some(pos) = text[from..].find(word) {
        let start = from + pos;
        let end = start + word.len();
        let before = text[..start].chars().next_back();
        let after = text[end..].chars().next();
        let boundary = |c: Option<char>| c.map_or(true, |c| !c.is_ascii_alphanumeric());
        if boundary(before) && boundary(after) {
            return true;
        }
        from = start + word.len().max(1);
    }
    false
}

/// Detect visual and copy signals typical of generated, unreviewed UI.
fn slop_signals(visible: &[&Element]) -> Vec<(String, String)> {
    let mut signals = Vec::new();
    let purple = |c: &Rgba| {
        let o = rgb_to_oklch(*c);
        o.c >= 0.1 && (260.0..=330.0).contains(&o.h)
    };

    if let Some(e) = visible.iter().find(|e| {
        e.background_image.contains("gradient(")
            && extract_colors(&e.background_image).iter().any(purple)
    }) {
        signals.push((
            "ai-gradient".to_string(),
            format!("Purple/violet gradient on {}.", e.selector),
        ));
    }

    let corpus = visible
        .iter()
        .map(|e| e.text.to_ascii_lowercase())
        .collect::<Vec<_>>()
        .join(" \n ");
    let hits: Vec<&str> = BUZZWORDS
        .iter()
        .copied()
        .filter(|w| contains_word(&corpus, w))
        .collect();
    if hits.len() >= 2 {
        signals.push((
            "generic-copy".to_string(),
            format!(
                "Marketing filler: {}.",
                hits.iter()
                    .map(|w| format!("\"{}\"", w))
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        ));
    }

    let radii: Vec<f64> = visible
        .iter()
        .map(|e| e.radius)
        .filter(|r| *r > 0.0)
        .collect();
    if radii.len() >= 6 {
        let mut best = (0usize, 0.0f64);
        for &r in &radii {
            let n = radii.iter().filter(|x| **x == r).count();
            if n > best.0 || (n == best.0 && r < best.1) {
                best = (n, r);
            }
        }
        if best.1 >= 12.0 && best.0 as f64 >= 0.8 * radii.len() as f64 {
            signals.push((
                "uniform-radius".to_string(),
                format!(
                    "{} of {} rounded boxes share a {}px radius.",
                    best.0,
                    radii.len(),
                    fmt_num(best.1, 2)
                ),
            ));
        }
    }

    let emoji_headings = visible
        .iter()
        .filter(|e| {
            matches!(e.tag.as_str(), "h1" | "h2" | "h3" | "h4" | "h5" | "h6")
                && e.text.chars().next().is_some_and(is_emoji)
        })
        .count();
    if emoji_headings >= 2 {
        signals.push((
            "emoji-headings".to_string(),
            format!("{} headings start with an emoji.", emoji_headings),
        ));
    }

    let glows = visible
        .iter()
        .filter(|e| {
            !e.box_shadow.is_empty()
                && max_px(&e.box_shadow) >= 20.0
                && extract_colors(&e.box_shadow)
                    .iter()
                    .any(|c| rgb_to_oklch(*c).c >= 0.1)
        })
        .count();
    if glows >= 3 {
        signals.push((
            "glow-shadows".to_string(),
            format!("{} elements use saturated glow shadows.", glows),
        ));
    }
    signals
}

fn check_slop(visible: &[&Element]) -> Option<(Outcome, Vec<(String, String)>)> {
    if visible.is_empty() {
        return None;
    }
    let signals = slop_signals(visible);
    let failures = signals
        .iter()
        .map(|(s, d)| failure("document", format!("{}: {}", s, d)))
        .collect();
    Some((
        Outcome {
            score: (1.0 - 0.25 * signals.len() as f64).max(0.0),
            pass: signals.is_empty(),
            value: Json::Number(signals.len() as f64),
            threshold: Json::Number(0.0),
            audited: visible.len(),
            failures,
        },
        signals,
    ))
}

/// Map a `/100` score to a severity.
pub fn severity(score: f64) -> &'static str {
    if score >= 90.0 {
        "pass"
    } else if score >= 70.0 {
        "warn"
    } else {
        "fail"
    }
}

fn sample_input() -> Json {
    Json::parse(
        r##"{
          "viewport": { "width": 1440, "height": 900 },
          "pageBackground": "#09090b",
          "elements": [
            { "selector": "h1.hero-title", "tag": "h1", "text": "Ship interfaces that feel crafted", "color": "#f4f4f6", "background": "#09090b", "fontSize": 48, "fontWeight": 700, "x": 120, "y": 80, "width": 720, "height": 58, "spacing": [24, 18] },
            { "selector": "p.lede", "tag": "p", "text": "Craft-first tooling for teams who sweat the details.", "color": "#a1a1aa", "background": "#09090b", "fontSize": 18, "x": 120, "y": 162, "width": 640, "height": 28, "spacing": [16, 14] },
            { "selector": "button.cta", "tag": "button", "text": "Start building", "color": "#09090b", "background": "#ff4f00", "fontSize": 16, "fontWeight": 600, "x": 120, "y": 222, "width": 148, "height": 44, "radius": 12, "spacing": [12, 20] },
            { "selector": "nav > a.docs", "tag": "a", "text": "Docs", "color": "#f4f4f6", "background": "rgba(0, 0, 0, 0)", "fontSize": 16, "x": 1240, "y": 24, "width": 48, "height": 32, "spacing": [10] },
            { "selector": "div.feature-card", "tag": "div", "background": "#18181b", "backgroundImage": "linear-gradient(135deg, rgb(124, 58, 237), rgb(37, 99, 235))", "x": 120, "y": 320, "width": 400, "height": 240, "radius": 12, "spacing": [32] },
            { "selector": "div.cookie-banner", "tag": "div", "text": "We use cookies", "color": "#777777", "background": "#888888", "hidden": true, "spacing": [7] },
            { "selector": "button.offscreen", "tag": "button", "text": "Skip", "color": "#000000", "background": "#000000", "x": -500, "y": 0, "width": 10, "height": 10 }
          ],
          "layoutShifts": [
            { "value": 0.03, "startTime": 1200, "hadRecentInput": false },
            { "value": 0.01, "startTime": 1500, "hadRecentInput": false },
            { "value": 0.2, "startTime": 3000, "hadRecentInput": true }
          ]
        }"##,
    )
    .expect("valid sample")
}

/// Entry point for `execute_sample`.
pub fn audit(params: &Json) -> Json {
    let given = Args::new(params);
    let sample = sample_input();
    let has_input = given.array("elements").is_some()
        || given.array("layoutShifts").is_some()
        || given.num("cls").is_some();
    let a = if has_input { given } else { Args::new(&sample) };
    let mut notes: Vec<String> = Vec::new();
    if !has_input {
        notes.push("No measurements were supplied; audited the built-in sample page.".into());
    }

    let enhanced = matches!(
        given
            .str("prefersContrast")
            .or_else(|| a.str("prefersContrast")),
        Some("more")
    );
    let page_bg = a
        .str("pageBackground")
        .and_then(parse_color)
        .map(|c| {
            composite(
                c,
                Rgba {
                    r: 1.0,
                    g: 1.0,
                    b: 1.0,
                    a: 1.0,
                },
            )
        })
        .unwrap_or(Rgba {
            r: 1.0,
            g: 1.0,
            b: 1.0,
            a: 1.0,
        });
    let base = a.num("spacingBase").filter(|b| *b >= 1.0).unwrap_or(4.0);
    let viewport_width = a
        .get("viewport")
        .and_then(|v| finite(v.get("width")))
        .filter(|w| *w > 0.0);

    let raw = a.array("elements").cloned().unwrap_or_default();
    if raw.len() > MAX_ELEMENTS {
        notes.push(format!(
            "Audited the first {} of {} elements.",
            MAX_ELEMENTS,
            raw.len()
        ));
    }
    let elements: Vec<Element> = raw
        .iter()
        .take(MAX_ELEMENTS)
        .map(Element::from_json)
        .collect();
    let visible: Vec<&Element> = elements
        .iter()
        .filter(|e| !e.invisible(viewport_width))
        .collect();
    let skipped = elements.len() - visible.len();

    let (slop, signals) = match check_slop(&visible) {
        Some((o, s)) => (Some(o), s),
        None => (None, Vec::new()),
    };
    let outcomes = [
        check_contrast(&visible, page_bg, enhanced),
        check_targets(&visible),
        check_cls(&a),
        check_spacing(&visible, base),
        slop,
    ];

    let mut checks = Vec::new();
    let (mut earned, mut total) = (0.0, 0.0);
    let mut failing = Vec::new();
    for ((rule, weight), outcome) in WEIGHTS.iter().zip(outcomes.iter()) {
        match outcome {
            Some(o) => {
                earned += weight * o.score;
                total += weight;
                if !o.pass {
                    failing.push(*rule);
                }
                checks.push(Json::obj(vec![
                    ("rule", Json::String((*rule).into())),
                    ("weight", Json::Number(*weight)),
                    ("measured", Json::Bool(true)),
                    ("pass", Json::Bool(o.pass)),
                    ("score", Json::Number(round_to(o.score, 3))),
                    ("value", o.value.clone()),
                    ("threshold", o.threshold.clone()),
                    ("audited", Json::Number(o.audited as f64)),
                    ("failures", Json::Array(o.failures.clone())),
                ]));
            }
            None => {
                notes.push(format!(
                    "{} was not measured and is excluded from the score.",
                    rule
                ));
                checks.push(Json::obj(vec![
                    ("rule", Json::String((*rule).into())),
                    ("weight", Json::Number(*weight)),
                    ("measured", Json::Bool(false)),
                    ("pass", Json::Null),
                    ("score", Json::Null),
                    ("value", Json::Null),
                    ("threshold", Json::Null),
                    ("audited", Json::Number(0.0)),
                    ("failures", Json::Array(Vec::new())),
                ]));
            }
        }
    }
    let (score, sev) = if total > 0.0 {
        let s = round_to(earned / total * 100.0, 0);
        (s, severity(s))
    } else {
        notes.push("Nothing measurable was supplied; returning a neutral score.".into());
        (50.0, "warn")
    };
    let summary = if total == 0.0 {
        format!("{}/100 ({}). Nothing was measurable.", score, sev)
    } else if failing.is_empty() {
        format!("{}/100 ({}). Every measured check passes.", score, sev)
    } else {
        format!("{}/100 ({}). Failing: {}.", score, sev, failing.join(", "))
    };

    Json::obj(vec![
        ("score", Json::Number(score)),
        ("severity", Json::String(sev.into())),
        ("checks", Json::Array(checks)),
        (
            "signals",
            Json::Array(
                signals
                    .iter()
                    .map(|(s, d)| {
                        Json::obj(vec![
                            ("signal", Json::String(s.clone())),
                            ("detail", Json::String(d.clone())),
                        ])
                    })
                    .collect(),
            ),
        ),
        (
            "audited",
            Json::obj(vec![
                ("elements", Json::Number(elements.len() as f64)),
                ("visible", Json::Number(visible.len() as f64)),
                ("skipped", Json::Number(skipped as f64)),
            ]),
        ),
        (
            "level",
            Json::String(if enhanced { "AAA" } else { "AA" }.into()),
        ),
        ("summary", Json::String(summary)),
        ("notes", Json::strings(notes)),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    fn run(src: &str) -> Json {
        audit(&Json::parse(src).unwrap())
    }

    fn check<'a>(out: &'a Json, rule: &str) -> &'a Json {
        out["checks"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["rule"] == Json::String(rule.into()))
            .unwrap()
    }

    #[test]
    fn reports_slot_identity() {
        let cap = AntiSlopXray;
        assert_eq!(cap.id(), "m12");
        assert!(cap.target_files().iter().any(|f| f.contains("m12")));
    }

    #[test]
    fn sample_matches_the_documented_report() {
        let cap = AntiSlopXray;
        let out = cap.execute_sample(&Json::Null);
        assert_eq!(out["score"], Json::Number(92.0));
        assert_eq!(out["severity"], Json::String("pass".into()));
        assert_eq!(check(&out, "contrast-aa")["pass"], Json::Bool(true));
        assert_eq!(check(&out, "tap-target")["pass"], Json::Bool(true));
        assert_eq!(check(&out, "cls")["value"], Json::Number(0.04));
        assert_eq!(check(&out, "spacing-scale")["pass"], Json::Bool(false));
        assert_eq!(check(&out, "spacing-scale")["score"], Json::Number(0.625));
        assert_eq!(
            out["signals"].as_array().unwrap()[0]["signal"],
            Json::String("ai-gradient".into())
        );
        assert_eq!(out["audited"]["skipped"], Json::Number(2.0));
    }

    #[test]
    fn contrast_math_follows_wcag() {
        let out = run(r##"{"elements":[
              {"text":"a","color":"#767676","background":"#ffffff"},
              {"text":"b","color":"#777777","background":"#ffffff"},
              {"text":"c","color":"#949494","background":"#ffffff","fontSize":24},
              {"text":"d","color":"rgba(0,0,0,0.3)","background":"#ffffff"}
            ]}"##);
        let c = check(&out, "contrast-aa");
        // #767676 is 4.54:1 (pass), #777777 is 4.48:1 (fail), #949494 large is 3.03:1 (pass).
        assert_eq!(c["audited"], Json::Number(4.0));
        assert_eq!(c["score"], Json::Number(0.5));
        let f = c["failures"].as_array().unwrap();
        assert_eq!(
            f[0]["detail"],
            Json::String("4.48:1 < 4.5:1 (#777777 on #ffffff)".into())
        );
        assert!(f[1]["detail"].as_string().unwrap().starts_with("2.11:1"));
    }

    #[test]
    fn prefers_contrast_more_raises_the_bar_to_aaa() {
        let src = r##"{"prefersContrast":"more","elements":[{"text":"a","color":"#595959","background":"#fff"}]}"##;
        let out = run(src);
        assert_eq!(out["level"], Json::String("AAA".into()));
        assert_eq!(check(&out, "contrast-aa")["pass"], Json::Bool(true));
        let out = run(
            r##"{"prefersContrast":"more","elements":[{"text":"a","color":"#767676","background":"#fff"}]}"##,
        );
        assert_eq!(check(&out, "contrast-aa")["pass"], Json::Bool(false));
    }

    #[test]
    fn scoring_weights_measured_checks_only() {
        let out = run(r#"{"cls":0.175}"#);
        assert_eq!(out["score"], Json::Number(50.0));
        assert_eq!(out["severity"], Json::String("fail".into()));
        assert_eq!(check(&out, "tap-target")["measured"], Json::Bool(false));
        let notes = out["notes"].as_array().unwrap();
        assert!(notes.iter().any(|n| n
            .as_string()
            .unwrap()
            .contains("tap-target was not measured")));
    }

    #[test]
    fn zero_checks_yield_a_neutral_warning() {
        let out = run(r#"{"elements":[]}"#);
        assert_eq!(out["score"], Json::Number(50.0));
        assert_eq!(out["severity"], Json::String("warn".into()));
    }

    #[test]
    fn severity_thresholds() {
        assert_eq!(severity(100.0), "pass");
        assert_eq!(severity(90.0), "pass");
        assert_eq!(severity(89.0), "warn");
        assert_eq!(severity(70.0), "warn");
        assert_eq!(severity(69.0), "fail");
        assert_eq!(severity(0.0), "fail");
    }

    #[test]
    fn tap_targets_skip_hidden_offscreen_and_inline() {
        let out = run(r#"{"viewport":{"width":800},"elements":[
              {"tag":"button","width":20,"height":40},
              {"tag":"a","width":10,"height":10,"inline":true},
              {"tag":"a","width":10,"height":10,"hidden":true},
              {"tag":"a","width":10,"height":10,"x":900,"y":0},
              {"tag":"div","role":"button","width":48,"height":48},
              {"tag":"div","width":4,"height":4}
            ]}"#);
        let c = check(&out, "tap-target");
        assert_eq!(c["audited"], Json::Number(2.0));
        assert_eq!(c["score"], Json::Number(0.5));
        assert_eq!(c["value"]["comfortable"], Json::Number(1.0));
    }

    #[test]
    fn cls_uses_session_windows_and_ignores_input() {
        let shifts = Json::parse(
            r#"[{"value":0.05,"startTime":0},{"value":0.05,"startTime":900},
                {"value":0.3,"startTime":1000,"hadRecentInput":true},
                {"value":0.02,"startTime":4000},{"value":0.02,"startTime":4500}]"#,
        )
        .unwrap();
        let (cls, counted) = cumulative_layout_shift(shifts.as_array().unwrap());
        assert!((cls - 0.1).abs() < 1e-12);
        assert_eq!(counted, 4);
        let long = Json::parse(
            r#"[{"value":0.1,"startTime":0},{"value":0.1,"startTime":900},{"value":0.1,"startTime":1800},
                {"value":0.1,"startTime":2700},{"value":0.1,"startTime":3600},{"value":0.1,"startTime":4500},
                {"value":0.1,"startTime":5400}]"#,
        )
        .unwrap();
        let (cls, _) = cumulative_layout_shift(long.as_array().unwrap());
        assert!((cls - 0.6).abs() < 1e-9, "a window is capped at 5 s: {cls}");
    }

    #[test]
    fn slop_signals_are_detected() {
        let card = r#"{"tag":"div","radius":16,"text":"x","boxShadow":"rgba(124, 58, 237, 0.5) 0px 0px 40px 0px"}"#;
        let src = format!(
            r#"{{"elements":[
              {{"tag":"h2","text":"🚀 Supercharge your workflow"}},
              {{"tag":"h2","text":"✨ Seamless sync"}},
              {{"tag":"p","text":"Unlock next-level productivity."}},
              {{"tag":"section","backgroundImage":"linear-gradient(90deg, #7c3aed, #ec4899)"}},
              {c},{c},{c},{c},{c},{c}
            ]}}"#,
            c = card
        );
        let out = run(&src);
        let names: Vec<String> = out["signals"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["signal"].as_string().unwrap().clone())
            .collect();
        assert_eq!(
            names,
            [
                "ai-gradient",
                "generic-copy",
                "uniform-radius",
                "emoji-headings",
                "glow-shadows"
            ]
        );
        assert_eq!(check(&out, "slop")["score"], Json::Number(0.0));
        let clean = run(r#"{"elements":[{"tag":"p","text":"Leveraged buyouts explained"}]}"#);
        assert_eq!(clean["signals"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn css_value_helpers() {
        assert_eq!(
            extract_colors("linear-gradient(90deg, #7c3aed 0%, rgb(236 72 153) 100%)").len(),
            2
        );
        assert_eq!(extract_colors("none").len(), 0);
        assert_eq!(max_px("rgba(0,0,0,.2) 0px 4px 12.5px -2px"), 12.5);
        assert!(contains_word("try our cutting-edge app", "cutting-edge"));
        assert!(!contains_word("leveraged", "leverage"));
    }

    #[test]
    fn spacing_off_grid_values_are_reported_once() {
        let out = run(r#"{"elements":[{"selector":".a","spacing":[13,13,16,1,0,-4]}]}"#);
        let c = check(&out, "spacing-scale");
        assert_eq!(c["audited"], Json::Number(4.0));
        assert_eq!(c["score"], Json::Number(0.5));
        assert_eq!(c["failures"].as_array().unwrap().len(), 1);
    }
}
