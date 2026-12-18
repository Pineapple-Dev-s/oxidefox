//! `m01` — Alt+Click surgical DOM/CSS/motion extractor → clean
//! multi-framework AI prompt.
//!
//! The browser side (`browser-ui/src/capabilities/m01-element-stealer/` and
//! `browser-ui/src/core/dom-distiller.mjs`) walks the live DOM and produces a
//! capture: the target's ancestor `path`, attributes, inline styles, computed
//! styles, and text. This module implements the pure half of the pipeline,
//! byte-for-byte identical to the UI:
//!
//! 1. **Selector** — walk the path (target first, at most 6 levels, stopping
//!    at `body`), preferring a stable `#id` (which ends the walk), then up to
//!    two stable class hooks, then a test hook (`data-testid`, `data-test`,
//!    `data-cy`, `data-qa`, `data-id`), then `:nth-of-type`. Generated ids and
//!    classes (React `useId`, CSS-in-JS hashes, CSS-module suffixes, `ox-*`)
//!    are skipped.
//! 2. **Redaction** — attribute values whose name ends in `-token`, `-secret`,
//!    or `-key` (or is a known credential attribute) become `[REDACTED]`.
//! 3. **Computed styles** — a curated, priority-ordered list first, then the
//!    rest; neutral values are dropped and the result is capped at 64.
//! 4. **Motion** — transitions, animations, and transforms are summarized.
//! 5. **Palette** — every color property is converted to OKLCH.
//! 6. **Prompt** — a concise, framework-agnostic recreation brief.

use oxidefox_protocol::Json;

use super::impl_handler;
use crate::color::{format_oklch, parse_color, rgb_to_oklch, to_hex};
use crate::params::{pairs, pairs_json, Args};

pub struct ElementStealer;

impl_handler!(
    ElementStealer,
    id = "m01",
    name = "Element Stealer",
    summary =
        "Alt+Click to surgically extract a DOM node, its CSS, and motion into a clean AI prompt.",
    shortcut = "Alt+Click",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m01_element_stealer.rs",
        "browser-ui/src/capabilities/m01-element-stealer/index.mjs",
        "docs/specs/m01.md",
    ],
    sample = |params: &Json| steal(params)
);

/// Maximum number of ancestor levels in a selector.
pub const MAX_SELECTOR_DEPTH: usize = 6;
/// Maximum number of computed properties kept in a capture.
pub const MAX_COMPUTED: usize = 64;
/// Maximum visible-text length (characters) before truncation.
pub const MAX_TEXT: usize = 200;
/// Replacement for redacted attribute values.
pub const REDACTED: &str = "[REDACTED]";

/// Attributes that act as explicit test hooks, in preference order.
const TEST_HOOKS: [&str; 5] = ["data-testid", "data-test", "data-cy", "data-qa", "data-id"];

/// Attribute names that always carry credentials.
const SENSITIVE_ATTRS: [&str; 5] = [
    "nonce",
    "integrity",
    "data-auth",
    "data-session",
    "data-csrf",
];

/// Computed properties that describe an element's look, in priority order.
const PRIORITY_PROPS: [&str; 40] = [
    "display",
    "position",
    "flex-direction",
    "justify-content",
    "align-items",
    "gap",
    "grid-template-columns",
    "width",
    "height",
    "max-width",
    "padding",
    "margin",
    "color",
    "background-color",
    "background-image",
    "border",
    "border-color",
    "border-radius",
    "box-shadow",
    "outline",
    "font-family",
    "font-size",
    "font-weight",
    "line-height",
    "letter-spacing",
    "text-align",
    "text-transform",
    "opacity",
    "transform",
    "transition",
    "transition-property",
    "transition-duration",
    "transition-timing-function",
    "animation",
    "animation-name",
    "animation-duration",
    "animation-iteration-count",
    "will-change",
    "z-index",
    "overflow",
];

/// Values that carry no design intent and are dropped for non-priority props.
const NEUTRAL_VALUES: [&str; 10] = [
    "",
    "none",
    "normal",
    "auto",
    "0px",
    "0",
    "initial",
    "inherit",
    "unset",
    "rgba(0, 0, 0, 0)",
];

/// Properties holding colors that feed the palette.
const COLOR_PROPS: [&str; 6] = [
    "color",
    "background-color",
    "border-color",
    "outline-color",
    "fill",
    "stroke",
];

/// One ancestor level of the captured element (target first).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PathNode {
    pub tag: String,
    pub id: String,
    pub classes: Vec<String>,
    pub attributes: Vec<(String, String)>,
    /// 1-based index among same-tag siblings.
    pub nth_of_type: usize,
    /// Number of same-tag siblings (including this node).
    pub of_type_count: usize,
}

impl PathNode {
    fn from_json(v: &Json) -> Option<PathNode> {
        let tag = v.get("tag")?.as_string()?.to_ascii_lowercase();
        let num = |k: &str, alt: &str| {
            v.get(k)
                .or_else(|| v.get(alt))
                .and_then(Json::as_number)
                .unwrap_or(1.0)
                .max(1.0) as usize
        };
        Some(PathNode {
            tag,
            id: v
                .get("id")
                .and_then(Json::as_string)
                .cloned()
                .unwrap_or_default(),
            classes: v
                .get("classes")
                .and_then(Json::as_array)
                .map(|a| a.iter().filter_map(|c| c.as_string().cloned()).collect())
                .unwrap_or_default(),
            attributes: pairs(v.get("attributes")),
            nth_of_type: num("nthOfType", "nth_of_type"),
            of_type_count: num("ofTypeCount", "of_type_count"),
        })
    }
}

/// Minimal CSS identifier escaper (backslash before any non `[A-Za-z0-9_-]`).
pub fn css_escape(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for c in value.chars() {
        if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
            out.push(c);
        } else {
            out.push('\\');
            out.push(c);
        }
    }
    out
}

/// Whether an id is stable enough to anchor a selector.
pub fn is_stable_id(id: &str) -> bool {
    if id.is_empty() || id.len() > 64 || id.contains(':') {
        return false;
    }
    if id.starts_with(|c: char| c.is_ascii_digit()) {
        return false;
    }
    let mut run = 0;
    for c in id.chars() {
        run = if c.is_ascii_digit() { run + 1 } else { 0 };
        if run >= 4 {
            return false;
        }
    }
    true
}

/// Whether a class name looks machine-generated (CSS-in-JS, CSS modules, ours).
pub fn is_volatile_class(class: &str) -> bool {
    if class.starts_with("ox-") {
        return true;
    }
    for prefix in ["css-", "sc-", "jsx-", "emotion-", "svelte-", "astro-"] {
        if let Some(rest) = class.strip_prefix(prefix) {
            if rest.len() >= 4 && rest.chars().any(|c| c.is_ascii_digit()) {
                return true;
            }
        }
    }
    if let Some(idx) = class.rfind("__") {
        let suffix = &class[idx + 2..];
        if suffix.len() >= 5 && suffix.chars().any(|c| c.is_ascii_digit()) {
            return true;
        }
    }
    false
}

/// Compute a stable selector from an ancestor path (target first).
pub fn selector_from_path(path: &[PathNode]) -> String {
    let mut parts: Vec<String> = Vec::new();
    for node in path.iter().take(MAX_SELECTOR_DEPTH) {
        if node.tag == "body" || node.tag == "html" {
            break;
        }
        if is_stable_id(&node.id) {
            parts.insert(0, format!("#{}", css_escape(&node.id)));
            break;
        }
        let mut part = node.tag.clone();
        let stable: Vec<&String> = node
            .classes
            .iter()
            .filter(|c| !c.is_empty() && !is_volatile_class(c))
            .take(2)
            .collect();
        for c in &stable {
            part.push('.');
            part.push_str(&css_escape(c));
        }
        let mut hooked = false;
        if stable.is_empty() {
            if let Some((name, value)) = TEST_HOOKS.iter().find_map(|hook| {
                node.attributes
                    .iter()
                    .find(|(k, v)| k == hook && !v.is_empty())
            }) {
                part.push_str(&format!("[{}=\"{}\"]", name, value.replace('"', "\\\"")));
                hooked = true;
            }
        }
        if !hooked && node.of_type_count > 1 {
            part.push_str(&format!(":nth-of-type({})", node.nth_of_type));
        }
        parts.insert(0, part);
    }
    parts.join(" > ")
}

/// Whether an attribute name carries a credential.
pub fn is_sensitive_attribute(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n.ends_with("-token")
        || n.ends_with("-secret")
        || n.ends_with("-key")
        || n.ends_with("_token")
        || SENSITIVE_ATTRS.contains(&n.as_str())
}

/// Attributes holding an address whose query may carry a credential.
const URL_ATTRS: [&str; 7] = [
    "href",
    "src",
    "action",
    "formaction",
    "poster",
    "data-src",
    "data-href",
];
/// Query parameter names (letters and digits only) that are credentials.
const SECRET_PARAMS: [&str; 5] = ["key", "sig", "code", "sid", "auth"];
/// Fragments that make a query parameter name a credential.
const SECRET_PARAM_PARTS: [&str; 8] = [
    "token",
    "secret",
    "password",
    "passwd",
    "apikey",
    "credential",
    "session",
    "signature",
];

/// Whether a query parameter name carries a credential (`token=`,
/// `X-Amz-Signature=`…).
pub fn is_secret_param(name: &str) -> bool {
    let squashed: String = name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect();
    SECRET_PARAMS.contains(&squashed.as_str())
        || SECRET_PARAM_PARTS.iter().any(|p| squashed.contains(p))
}

/// The address with the value of every credential-like query parameter
/// replaced by [`REDACTED`]; everything else is kept byte for byte.
pub fn redact_url(url: &str) -> String {
    let Some(q) = url.find('?') else {
        return url.to_string();
    };
    if url.find('#').is_some_and(|f| f < q) {
        return url.to_string();
    }
    let end = url[q..].find('#').map_or(url.len(), |h| q + h);
    let query = url[q + 1..end]
        .split('&')
        .map(|pair| match pair.find('=') {
            Some(eq) if eq + 1 < pair.len() && is_secret_param(&pair[..eq]) => {
                format!("{}{REDACTED}", &pair[..=eq])
            }
            _ => pair.to_string(),
        })
        .collect::<Vec<_>>()
        .join("&");
    format!("{}{query}{}", &url[..=q], &url[end..])
}

/// `(name, value)` pairs: attributes or computed styles.
pub type Attributes = Vec<(String, String)>;

/// Redact sensitive attribute values, and credentials in the query of
/// address attributes (`href`, `src`…). Returns the redacted list and the
/// names.
pub fn redact_attributes(attrs: &[(String, String)]) -> (Attributes, Vec<String>) {
    let mut redacted = Vec::new();
    let out = attrs
        .iter()
        .map(|(k, v)| {
            if is_sensitive_attribute(k) {
                redacted.push(k.clone());
                return (k.clone(), REDACTED.to_string());
            }
            if URL_ATTRS.contains(&k.to_ascii_lowercase().as_str()) {
                let clean = redact_url(v);
                if clean != *v {
                    redacted.push(k.clone());
                    return (k.clone(), clean);
                }
            }
            (k.clone(), v.clone())
        })
        .collect();
    (out, redacted)
}

/// Order computed styles by priority, drop neutral non-priority values, and
/// cap the result. Returns the kept list and the number of meaningful entries
/// before capping.
pub fn cap_computed(computed: &[(String, String)]) -> (Attributes, usize) {
    let mut kept: Vec<(String, String)> = Vec::new();
    for prop in PRIORITY_PROPS {
        if let Some((k, v)) = computed.iter().find(|(k, _)| k == prop) {
            kept.push((k.clone(), v.trim().to_string()));
        }
    }
    for (k, v) in computed {
        if PRIORITY_PROPS.contains(&k.as_str()) || k.starts_with("--") {
            continue;
        }
        if NEUTRAL_VALUES.contains(&v.trim()) {
            continue;
        }
        if kept.iter().any(|(existing, _)| existing == k) {
            continue;
        }
        kept.push((k.clone(), v.trim().to_string()));
    }
    let total = kept.len();
    kept.truncate(MAX_COMPUTED);
    (kept, total)
}

/// Parse a CSS time list (`0.2s, 150ms`) and return the longest value in ms.
pub fn max_duration_ms(value: &str) -> f64 {
    value
        .split(',')
        .filter_map(|t| {
            let t = t.trim();
            if let Some(ms) = t.strip_suffix("ms") {
                ms.trim().parse::<f64>().ok()
            } else if let Some(s) = t.strip_suffix('s') {
                s.trim().parse::<f64>().ok().map(|v| v * 1000.0)
            } else {
                None
            }
        })
        .fold(0.0, f64::max)
}

fn style_value<'a>(styles: &'a [(String, String)], prop: &str) -> Option<&'a str> {
    styles
        .iter()
        .find(|(k, _)| k == prop)
        .map(|(_, v)| v.trim())
        .filter(|v| !v.is_empty())
}

/// Summarize motion intent from computed (and inline) styles.
pub fn summarize_motion(styles: &[(String, String)]) -> Json {
    let transition_props = style_value(styles, "transition-property").unwrap_or("");
    let transition_ms = max_duration_ms(style_value(styles, "transition-duration").unwrap_or(""));
    let transition_ease = style_value(styles, "transition-timing-function").unwrap_or("ease");
    let animation_name = style_value(styles, "animation-name").unwrap_or("none");
    let animation_ms = max_duration_ms(style_value(styles, "animation-duration").unwrap_or(""));
    let iterations = style_value(styles, "animation-iteration-count").unwrap_or("1");
    let transform = style_value(styles, "transform").unwrap_or("none");

    let has_transition = transition_ms > 0.0 && transition_props != "none";
    let has_animation = animation_name != "none" && animation_ms > 0.0;
    let has_transform = transform != "none";

    let mut phrases: Vec<String> = Vec::new();
    if has_transition {
        let props = if transition_props.is_empty() {
            "all"
        } else {
            transition_props
        };
        phrases.push(format!(
            "transitions {} over {}ms {}",
            props, transition_ms, transition_ease
        ));
    }
    if has_animation {
        let repeat = if iterations == "infinite" {
            "looping".to_string()
        } else {
            format!("{}x", iterations)
        };
        phrases.push(format!(
            "animates '{}' for {}ms ({})",
            animation_name, animation_ms, repeat
        ));
    }
    if has_transform {
        phrases.push(format!("transformed by {}", transform));
    }
    let kind = match (has_animation, has_transition, has_transform) {
        (true, _, _) => "animation",
        (false, true, _) => "transition",
        (false, false, true) => "transform",
        _ => "static",
    };
    Json::obj(vec![
        ("kind", Json::String(kind.into())),
        ("transition", Json::Bool(has_transition)),
        ("animation", Json::Bool(has_animation)),
        ("transform", Json::Bool(has_transform)),
        (
            "summary",
            Json::String(if phrases.is_empty() {
                "No motion.".to_string()
            } else {
                let mut s = phrases.join("; ");
                if let Some(first) = s.get(0..1) {
                    s = first.to_uppercase() + &s[1..];
                }
                s + "."
            }),
        ),
    ])
}

/// Convert every color property into a deduplicated OKLCH palette.
pub fn build_palette(styles: &[(String, String)]) -> Vec<Json> {
    let mut seen: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for prop in COLOR_PROPS {
        let Some(value) = style_value(styles, prop) else {
            continue;
        };
        let Some(rgb) = parse_color(value) else {
            continue;
        };
        if rgb.a == 0.0 {
            continue;
        }
        let oklch = format_oklch(rgb_to_oklch(rgb));
        if seen.contains(&oklch) {
            continue;
        }
        seen.push(oklch.clone());
        out.push(Json::obj(vec![
            ("property", Json::String(prop.into())),
            ("value", Json::String(value.into())),
            ("hex", Json::String(to_hex(rgb))),
            ("oklch", Json::String(oklch)),
        ]));
    }
    out
}

/// Truncate visible text to [`MAX_TEXT`] characters, collapsing whitespace.
pub fn clean_text(text: &str) -> (String, bool) {
    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.chars().count() > MAX_TEXT {
        let cut: String = collapsed.chars().take(MAX_TEXT - 1).collect();
        (format!("{}…", cut.trim_end()), true)
    } else {
        (collapsed, false)
    }
}

/// The distilled, prompt-ready view of one capture.
struct Distilled {
    selector: String,
    tag: String,
    attributes: Vec<(String, String)>,
    redacted: Vec<String>,
    classes: Vec<String>,
    inline: Vec<(String, String)>,
    text: String,
    text_truncated: bool,
    child_count: usize,
    computed: Vec<(String, String)>,
    computed_total: usize,
    motion: Json,
    palette: Vec<Json>,
    in_shadow: bool,
    host_selector: Option<String>,
    cross_origin: bool,
    svg: bool,
}

fn distill(capture: &Json) -> Distilled {
    let a = Args::new(capture);
    let path: Vec<PathNode> = a
        .array("path")
        .map(|p| p.iter().filter_map(PathNode::from_json).collect())
        .unwrap_or_default();
    let tag = a
        .str("tag")
        .map(str::to_ascii_lowercase)
        .or_else(|| path.first().map(|n| n.tag.clone()))
        .unwrap_or_else(|| "div".into());
    let selector = if !path.is_empty() {
        selector_from_path(&path)
    } else {
        a.str("selector").unwrap_or(&tag).to_string()
    };
    let raw_attrs = pairs(a.get("attributes"));
    let (attributes, redacted) = redact_attributes(&raw_attrs);
    let classes = a
        .strings("classes")
        .unwrap_or_else(|| path.first().map(|n| n.classes.clone()).unwrap_or_default());
    let inline = pairs(a.get("inlineStyles").or_else(|| a.get("inline_styles")));
    let mut styles = pairs(a.get("computed"));
    let missing_computed = styles.is_empty();
    if missing_computed {
        styles = inline.clone();
    }
    let (computed, computed_total) = cap_computed(&styles);
    let (text, text_truncated) = clean_text(a.str("text").unwrap_or(""));
    let child_count = a
        .num("childCount")
        .or_else(|| a.num("child_count"))
        .unwrap_or(0.0)
        .max(0.0) as usize;
    let host_selector = a.str("hostSelector").map(str::to_string);
    Distilled {
        selector,
        motion: summarize_motion(&styles),
        palette: build_palette(&styles),
        tag: tag.clone(),
        attributes,
        redacted,
        classes,
        inline,
        text,
        text_truncated,
        child_count,
        computed,
        computed_total,
        in_shadow: host_selector.is_some(),
        host_selector,
        cross_origin: a.bool("crossOrigin").unwrap_or(false),
        svg: a.bool("svg").unwrap_or(false) || tag == "svg" || tag == "path",
    }
}

fn prompt_for(d: &Distilled) -> String {
    let mut lines = vec![format!(
        "Recreate this <{}> element ({}) as semantic, framework-agnostic HTML and CSS that ports cleanly to React, Vue, Svelte, or plain markup.",
        d.tag,
        d.deep_selector()
    )];
    let pick = |prop: &str| style_value(&d.computed, prop).map(str::to_string);
    let layout: Vec<String> = [
        "display",
        "flex-direction",
        "justify-content",
        "align-items",
        "gap",
        "padding",
        "border-radius",
    ]
    .iter()
    .filter_map(|p| pick(p).map(|v| format!("{} {}", p, v)))
    .collect();
    if !layout.is_empty() {
        lines.push(format!("Layout: {}.", layout.join(", ")));
    }
    if !d.palette.is_empty() {
        let colors: Vec<String> = d
            .palette
            .iter()
            .map(|p| {
                format!(
                    "{} {}",
                    p["property"].as_string().map_or("", String::as_str),
                    p["oklch"].as_string().map_or("", String::as_str)
                )
            })
            .collect();
        lines.push(format!("Palette (OKLCH): {}.", colors.join(", ")));
    }
    let typo: Vec<String> = [
        "font-family",
        "font-size",
        "font-weight",
        "line-height",
        "letter-spacing",
    ]
    .iter()
    .filter_map(|p| pick(p).map(|v| format!("{} {}", p, v)))
    .collect();
    if !typo.is_empty() {
        lines.push(format!("Typography: {}.", typo.join(", ")));
    }
    if d.motion["kind"].as_string().map(String::as_str) != Some("static") {
        lines.push(format!(
            "Motion: {}",
            d.motion["summary"].as_string().map_or("", String::as_str)
        ));
    }
    if !d.classes.is_empty() {
        lines.push(format!("Preserve class hooks: {}.", d.classes.join(", ")));
    }
    let semantic: Vec<String> = d
        .attributes
        .iter()
        .filter(|(k, _)| k == "role" || k.starts_with("aria-") || k == "type" || k == "href")
        .map(|(k, v)| format!("{}=\"{}\"", k, v))
        .collect();
    if !semantic.is_empty() {
        lines.push(format!("Keep these attributes: {}.", semantic.join(" ")));
    }
    if !d.text.is_empty() {
        lines.push(format!("Visible text: \"{}\".", d.text));
    }
    if d.child_count > 0 {
        lines.push(format!("It has {} child elements.", d.child_count));
    }
    if d.svg {
        lines.push("It is SVG: keep the viewBox and path data intact.".into());
    }
    if d.cross_origin {
        lines.push("Captured inside a cross-origin frame; styles may be partial.".into());
    }
    lines.join(" ")
}

impl Distilled {
    fn deep_selector(&self) -> String {
        match &self.host_selector {
            Some(host) => format!("{} >>> {}", host, self.selector),
            None => self.selector.clone(),
        }
    }

    fn to_json(&self) -> Json {
        let mut out = Json::obj(vec![
            ("selector", Json::String(self.selector.clone())),
            ("deepSelector", Json::String(self.deep_selector())),
            ("tag", Json::String(self.tag.clone())),
            ("attributes", pairs_json(&self.attributes)),
            ("redacted", Json::strings(self.redacted.clone())),
            ("classes", Json::strings(self.classes.clone())),
            ("inlineStyles", pairs_json(&self.inline)),
            ("text", Json::String(self.text.clone())),
            ("textTruncated", Json::Bool(self.text_truncated)),
            ("childCount", Json::Number(self.child_count as f64)),
            ("computed", pairs_json(&self.computed)),
            ("computedTotal", Json::Number(self.computed_total as f64)),
            (
                "computedCapped",
                Json::Bool(self.computed_total > MAX_COMPUTED),
            ),
            ("motion", self.motion.clone()),
            ("palette", Json::Array(self.palette.clone())),
            ("inShadow", Json::Bool(self.in_shadow)),
            ("crossOrigin", Json::Bool(self.cross_origin)),
        ]);
        if let Some(host) = &self.host_selector {
            out["hostSelector"] = Json::String(host.clone());
        }
        out["prompt"] = Json::String(prompt_for(self));
        out
    }
}

/// The deterministic sample capture used when no capture is supplied.
fn sample_capture() -> Json {
    Json::parse(
        r##"{
          "tag": "header",
          "path": [
            { "tag": "header", "classes": ["hero", "dark", "css-1q2w3e"], "nthOfType": 1, "ofTypeCount": 1 },
            { "tag": "body" }
          ],
          "attributes": [["class", "hero dark css-1q2w3e"], ["role", "banner"], ["data-api-key", "sk_live_123"]],
          "classes": ["hero", "dark"],
          "inlineStyles": [["color", "#09090B"]],
          "text": "  OxideFox\n  The hardened, AI-native browser  ",
          "childCount": 3,
          "computed": [
            ["display", "flex"], ["align-items", "center"], ["justify-content", "space-between"],
            ["gap", "24px"], ["padding", "32px 48px"], ["color", "rgb(244, 244, 246)"],
            ["background-color", "rgb(9, 9, 11)"], ["border-color", "rgb(255, 79, 0)"],
            ["border-radius", "12px"], ["font-family", "Inter, system-ui, sans-serif"],
            ["font-size", "18px"], ["font-weight", "600"], ["line-height", "28px"],
            ["transition-property", "opacity, transform"], ["transition-duration", "0.2s, 200ms"],
            ["transition-timing-function", "ease-out"], ["animation-name", "none"],
            ["transform", "none"], ["visibility", "visible"], ["margin", "0px"]
          ]
        }"##,
    )
    .expect("valid sample capture")
}

/// Entry point for `execute_sample`.
pub fn steal(params: &Json) -> Json {
    let a = Args::new(params);
    if let Some(captures) = a.array("captures").filter(|c| !c.is_empty()) {
        let items: Vec<Distilled> = captures.iter().map(distill).collect();
        let selectors: Vec<String> = items.iter().map(Distilled::deep_selector).collect();
        let prompts: Vec<String> = items
            .iter()
            .enumerate()
            .map(|(i, d)| format!("{}. {}", i + 1, prompt_for(d)))
            .collect();
        return Json::obj(vec![
            ("group", Json::Bool(true)),
            ("count", Json::Number(items.len() as f64)),
            ("selectorGroup", Json::String(selectors.join(", "))),
            (
                "captures",
                Json::Array(items.iter().map(Distilled::to_json).collect()),
            ),
            (
                "prompt",
                Json::String(format!(
                    "Recreate these {} elements as one cohesive component group. {}",
                    items.len(),
                    prompts.join(" ")
                )),
            ),
        ]);
    }
    let sample = sample_capture();
    let capture = a.get("capture").unwrap_or(&sample);
    let mut out = distill(capture).to_json();
    if a.get("capture").is_none() {
        out["notes"] = Json::strings(["No capture was supplied; used the built-in sample."]);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    fn node(tag: &str, id: &str, classes: &[&str], nth: usize, count: usize) -> PathNode {
        PathNode {
            tag: tag.into(),
            id: id.into(),
            classes: classes.iter().map(|c| c.to_string()).collect(),
            attributes: vec![],
            nth_of_type: nth,
            of_type_count: count,
        }
    }

    #[test]
    fn credentials_in_captured_addresses_are_redacted() {
        assert_eq!(
            redact_url("https://x.org/a?token=abc&page=2#t"),
            "https://x.org/a?token=[REDACTED]&page=2#t"
        );
        assert_eq!(redact_url("/plain#a?token=1"), "/plain#a?token=1");
        assert_eq!(redact_url("/q?key=&x=1"), "/q?key=&x=1");
        assert!(is_secret_param("X-Amz-Signature") && is_secret_param("api_key"));
        assert!(!is_secret_param("keyword"));
        let (attrs, names) = redact_attributes(&[
            ("href".into(), "/a?session_id=s".into()),
            ("title".into(), "token=1".into()),
        ]);
        assert_eq!(attrs[0].1, "/a?session_id=[REDACTED]");
        assert_eq!(attrs[1].1, "token=1");
        assert_eq!(names, vec!["href".to_string()]);
    }

    #[test]
    fn reports_slot_identity() {
        let cap = ElementStealer;
        assert_eq!(cap.id(), "m01");
        assert_eq!(cap.keyboard_shortcut(), "Alt+Click");
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = ElementStealer;
        assert!(cap.target_files().iter().any(|f| f.contains("m01")));
    }

    #[test]
    fn sample_execution_produces_a_prompt() {
        let out = ElementStealer.execute_sample(&Json::Null);
        assert_eq!(out["selector"], Json::String("header.hero.dark".into()));
        assert_eq!(out["tag"], Json::String("header".into()));
        let prompt = out["prompt"].as_string().unwrap();
        assert!(prompt.starts_with("Recreate this <header> element (header.hero.dark)"));
        assert!(prompt.contains("Palette (OKLCH): color oklch("));
        assert!(prompt.contains("Motion: Transitions opacity, transform over 200ms ease-out."));
        assert!(!prompt.contains("sk_live_123"));
    }

    #[test]
    fn sample_is_deterministic() {
        assert_eq!(
            steal(&Json::Null).to_string(),
            steal(&Json::Null).to_string()
        );
    }

    #[test]
    fn selector_prefers_ids_and_stops() {
        let path = vec![
            node("button", "", &["btn", "primary", "large"], 2, 3),
            node("div", "toolbar", &["bar"], 1, 1),
            node("main", "", &[], 1, 1),
        ];
        assert_eq!(
            selector_from_path(&path),
            "#toolbar > button.btn.primary:nth-of-type(2)"
        );
    }

    #[test]
    fn selector_skips_generated_ids_and_classes() {
        let path = vec![
            node("span", ":r1:", &["css-1x2y3z", "label"], 1, 1),
            node("li", "item-12345", &["Card_root__3xk9P"], 3, 5),
            node("ul", "", &["ox-highlight"], 1, 1),
            node("body", "", &[], 1, 1),
        ];
        assert_eq!(
            selector_from_path(&path),
            "ul > li:nth-of-type(3) > span.label"
        );
    }

    #[test]
    fn selector_uses_test_hooks_and_caps_depth() {
        let mut target = node("a", "", &[], 4, 9);
        target.attributes = vec![("data-testid".into(), "nav-link".into())];
        let mut path = vec![target];
        for _ in 0..10 {
            path.push(node("div", "", &[], 1, 1));
        }
        let sel = selector_from_path(&path);
        assert_eq!(sel.matches(" > ").count(), MAX_SELECTOR_DEPTH - 1);
        assert!(sel.ends_with("a[data-testid=\"nav-link\"]"));
    }

    #[test]
    fn escapes_awkward_identifiers() {
        assert_eq!(css_escape("w-[13px]"), "w-\\[13px\\]");
        assert_eq!(
            selector_from_path(&[node("div", "a.b", &[], 1, 1)]),
            "#a\\.b"
        );
    }

    #[test]
    fn redacts_token_like_attributes() {
        let (attrs, names) = redact_attributes(&[
            ("data-token".into(), "abc".into()),
            ("data-api-key".into(), "k".into()),
            ("x-secret".into(), "s".into()),
            ("nonce".into(), "n".into()),
            ("role".into(), "banner".into()),
        ]);
        assert_eq!(
            names,
            vec!["data-token", "data-api-key", "x-secret", "nonce"]
        );
        assert_eq!(attrs[0].1, REDACTED);
        assert_eq!(attrs[4].1, "banner");
    }

    #[test]
    fn computed_styles_are_prioritized_and_capped() {
        let mut computed: Vec<(String, String)> = (0..200)
            .map(|i| (format!("prop-{i}"), format!("{i}px")))
            .collect();
        computed.push(("color".into(), "red".into()));
        computed.push(("float".into(), "none".into()));
        computed.push(("--brand".into(), "red".into()));
        let (kept, total) = cap_computed(&computed);
        assert_eq!(kept.len(), MAX_COMPUTED);
        assert_eq!(kept[0], ("color".into(), "red".into()));
        // prop-0 is `0px` (neutral) and is dropped: 199 props + color.
        assert_eq!(total, 200);
        assert!(!kept.iter().any(|(k, _)| k == "float" || k == "--brand"));
    }

    #[test]
    fn motion_is_summarized() {
        let anim = summarize_motion(&[
            ("animation-name".into(), "pulse".into()),
            ("animation-duration".into(), "1.5s".into()),
            ("animation-iteration-count".into(), "infinite".into()),
        ]);
        assert_eq!(anim["kind"], Json::String("animation".into()));
        assert_eq!(
            anim["summary"],
            Json::String("Animates 'pulse' for 1500ms (looping).".into())
        );
        let none = summarize_motion(&[("transition-duration".into(), "0s".into())]);
        assert_eq!(none["kind"], Json::String("static".into()));
        assert_eq!(max_duration_ms("0.25s, 400ms, bogus"), 400.0);
    }

    #[test]
    fn palette_is_deduplicated_oklch() {
        let palette = build_palette(&[
            ("color".into(), "#ff0000".into()),
            ("background-color".into(), "rgb(255, 0, 0)".into()),
            ("border-color".into(), "transparent".into()),
        ]);
        assert_eq!(palette.len(), 1);
        assert_eq!(
            palette[0]["oklch"],
            Json::String("oklch(62.8% 0.258 29.2)".into())
        );
    }

    #[test]
    fn long_text_is_truncated() {
        let (text, truncated) = clean_text(&"word ".repeat(100));
        assert!(truncated);
        assert_eq!(text.chars().count(), MAX_TEXT);
        assert!(text.ends_with('…'));
    }

    #[test]
    fn shadow_and_frame_context_reach_the_prompt() {
        let params = Json::parse(
            r#"{"capture":{"tag":"button","selector":"button.primary","hostSelector":"ox-card","crossOrigin":true}}"#,
        )
        .unwrap();
        let out = steal(&params);
        assert_eq!(out["inShadow"], Json::Bool(true));
        assert_eq!(
            out["deepSelector"],
            Json::String("ox-card >>> button.primary".into())
        );
        assert!(out["prompt"]
            .as_string()
            .unwrap()
            .contains("cross-origin frame"));
    }

    #[test]
    fn missing_computed_styles_degrade_to_inline() {
        let params = Json::parse(
            r##"{"params":{"capture":{"tag":"p","inlineStyles":[["color","#000"]]}}}"##,
        )
        .unwrap();
        let out = steal(&params);
        assert_eq!(out["palette"].as_array().unwrap().len(), 1);
        assert_eq!(out["selector"], Json::String("p".into()));
    }

    #[test]
    fn multi_element_steal_builds_a_selector_group() {
        let params = Json::parse(
            r#"{"captures":[{"tag":"h1","selector":"h1.title"},{"tag":"p","selector":"p.lead"}]}"#,
        )
        .unwrap();
        let out = steal(&params);
        assert_eq!(out["count"], Json::Number(2.0));
        assert_eq!(
            out["selectorGroup"],
            Json::String("h1.title, p.lead".into())
        );
    }
}
