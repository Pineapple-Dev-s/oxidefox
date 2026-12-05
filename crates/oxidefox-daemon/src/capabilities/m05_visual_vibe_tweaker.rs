//! `m05` — Live visual DOM/CSS inspector-editor with undoable mutation AST →
//! exact code-change prompt.
//!
//! The UI (`browser-ui/src/capabilities/m05-visual-vibe-tweaker/`) records
//! visual edits as mutation nodes, previews them in an injected stylesheet,
//! and replays them through the same pure pipeline as this module:
//!
//! 1. **Validate** each mutation: `type` is `set` or `remove`; the selector is
//!    non-empty, balanced, and free of `{`, `}`, `;`, `<`; the property is a
//!    custom property (`--*`) or on the allowlist (unknown names get a
//!    "did you mean" suggestion); the value is safe (no `;`, braces, `<`,
//!    `javascript:`, `expression(`, `@import`) and fits the property's type
//!    (color, length list, number, or keyword). Values using `var()`/`env()`
//!    cannot be checked statically and are accepted with a warning.
//! 2. **Apply** valid mutations to the known CSS rules (or an empty sheet),
//!    recording the previous declaration so every step can be undone.
//! 3. **Undo/redo** `undo` steps, then `redo` steps.
//! 4. **Diff** the net effect per `(selector, property)` against the original
//!    rules, then render the prompt, final CSS, and a patch.

use oxidefox_protocol::Json;

use super::impl_handler;
use crate::color::parse_color;
use crate::params::Args;

pub struct VisualVibeTweaker;

impl_handler!(
    VisualVibeTweaker,
    id = "m05",
    name = "Visual Vibe Tweaker",
    summary =
        "Edit CSS visually with an undoable mutation AST and emit an exact code-change prompt.",
    shortcut = "Alt+V",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m05_visual_vibe_tweaker.rs",
        "browser-ui/src/capabilities/m05-visual-vibe-tweaker/index.mjs",
        "docs/specs/m05.md",
    ],
    sample = |params: &Json| tweak(params)
);

/// At most this many mutations are processed per call.
pub const MAX_MUTATIONS: usize = 256;
/// Selectors and values longer than this are rejected.
pub const MAX_TEXT: usize = 1000;

const GLOBAL_KEYWORDS: [&str; 5] = ["inherit", "initial", "unset", "revert", "revert-layer"];

/// Properties the editor may touch, in suggestion priority order.
pub const ALLOWED_PROPERTIES: [&str; 132] = [
    "color",
    "background",
    "background-color",
    "background-image",
    "background-size",
    "background-position",
    "background-repeat",
    "background-clip",
    "opacity",
    "display",
    "position",
    "top",
    "right",
    "bottom",
    "left",
    "inset",
    "z-index",
    "width",
    "height",
    "min-width",
    "max-width",
    "min-height",
    "max-height",
    "aspect-ratio",
    "box-sizing",
    "margin",
    "margin-top",
    "margin-right",
    "margin-bottom",
    "margin-left",
    "margin-inline",
    "margin-block",
    "padding",
    "padding-top",
    "padding-right",
    "padding-bottom",
    "padding-left",
    "padding-inline",
    "padding-block",
    "border",
    "border-top",
    "border-right",
    "border-bottom",
    "border-left",
    "border-color",
    "border-top-color",
    "border-right-color",
    "border-bottom-color",
    "border-left-color",
    "border-width",
    "border-top-width",
    "border-right-width",
    "border-bottom-width",
    "border-left-width",
    "border-style",
    "border-radius",
    "border-top-left-radius",
    "border-top-right-radius",
    "border-bottom-right-radius",
    "border-bottom-left-radius",
    "outline",
    "outline-color",
    "outline-width",
    "outline-style",
    "outline-offset",
    "box-shadow",
    "font",
    "font-family",
    "font-size",
    "font-weight",
    "font-style",
    "line-height",
    "letter-spacing",
    "word-spacing",
    "text-align",
    "text-decoration",
    "text-decoration-color",
    "text-transform",
    "text-indent",
    "text-shadow",
    "text-overflow",
    "white-space",
    "vertical-align",
    "flex",
    "flex-direction",
    "flex-wrap",
    "flex-grow",
    "flex-shrink",
    "flex-basis",
    "order",
    "justify-content",
    "align-items",
    "align-self",
    "align-content",
    "place-items",
    "place-content",
    "gap",
    "row-gap",
    "column-gap",
    "grid-template-columns",
    "grid-template-rows",
    "grid-column",
    "grid-row",
    "grid-area",
    "overflow",
    "overflow-x",
    "overflow-y",
    "visibility",
    "cursor",
    "pointer-events",
    "user-select",
    "transform",
    "transform-origin",
    "transition",
    "animation",
    "filter",
    "backdrop-filter",
    "mix-blend-mode",
    "isolation",
    "clip-path",
    "object-fit",
    "object-position",
    "float",
    "clear",
    "list-style",
    "content",
    "fill",
    "stroke",
    "caret-color",
    "accent-color",
    "will-change",
    "scroll-behavior",
];

const COLOR_PROPS: [&str; 15] = [
    "color",
    "background-color",
    "border-color",
    "border-top-color",
    "border-right-color",
    "border-bottom-color",
    "border-left-color",
    "outline-color",
    "text-decoration-color",
    "caret-color",
    "accent-color",
    "fill",
    "stroke",
    "column-rule-color",
    "stop-color",
];

/// `(property, max tokens, extra keywords)` for length-list properties.
const LENGTH_PROPS: [(&str, usize, &[&str]); 47] = [
    (
        "width",
        1,
        &["auto", "min-content", "max-content", "fit-content"],
    ),
    (
        "height",
        1,
        &["auto", "min-content", "max-content", "fit-content"],
    ),
    (
        "min-width",
        1,
        &["auto", "min-content", "max-content", "fit-content"],
    ),
    (
        "min-height",
        1,
        &["auto", "min-content", "max-content", "fit-content"],
    ),
    (
        "max-width",
        1,
        &["none", "min-content", "max-content", "fit-content"],
    ),
    (
        "max-height",
        1,
        &["none", "min-content", "max-content", "fit-content"],
    ),
    ("margin", 4, &["auto"]),
    ("margin-top", 1, &["auto"]),
    ("margin-right", 1, &["auto"]),
    ("margin-bottom", 1, &["auto"]),
    ("margin-left", 1, &["auto"]),
    ("margin-inline", 2, &["auto"]),
    ("margin-block", 2, &["auto"]),
    ("padding", 4, &[]),
    ("padding-top", 1, &[]),
    ("padding-right", 1, &[]),
    ("padding-bottom", 1, &[]),
    ("padding-left", 1, &[]),
    ("padding-inline", 2, &[]),
    ("padding-block", 2, &[]),
    ("top", 1, &["auto"]),
    ("right", 1, &["auto"]),
    ("bottom", 1, &["auto"]),
    ("left", 1, &["auto"]),
    ("inset", 4, &["auto"]),
    ("gap", 2, &["normal"]),
    ("row-gap", 1, &["normal"]),
    ("column-gap", 1, &["normal"]),
    (
        "font-size",
        1,
        &[
            "xx-small",
            "x-small",
            "small",
            "medium",
            "large",
            "x-large",
            "xx-large",
            "xxx-large",
            "smaller",
            "larger",
        ],
    ),
    ("border-radius", 4, &[]),
    ("border-top-left-radius", 2, &[]),
    ("border-top-right-radius", 2, &[]),
    ("border-bottom-right-radius", 2, &[]),
    ("border-bottom-left-radius", 2, &[]),
    ("border-width", 4, &["thin", "medium", "thick"]),
    ("border-top-width", 1, &["thin", "medium", "thick"]),
    ("border-right-width", 1, &["thin", "medium", "thick"]),
    ("border-bottom-width", 1, &["thin", "medium", "thick"]),
    ("border-left-width", 1, &["thin", "medium", "thick"]),
    ("outline-width", 1, &["thin", "medium", "thick"]),
    ("outline-offset", 1, &[]),
    ("letter-spacing", 1, &["normal"]),
    ("word-spacing", 1, &["normal"]),
    ("text-indent", 1, &[]),
    (
        "flex-basis",
        1,
        &[
            "auto",
            "content",
            "min-content",
            "max-content",
            "fit-content",
        ],
    ),
    ("column-width", 1, &["auto"]),
    ("scroll-margin", 4, &[]),
];

const KEYWORD_PROPS: [(&str, usize, &[&str]); 21] = [
    (
        "display",
        2,
        &[
            "block",
            "inline",
            "inline-block",
            "flex",
            "inline-flex",
            "grid",
            "inline-grid",
            "none",
            "contents",
            "flow-root",
            "table",
            "table-row",
            "table-cell",
            "list-item",
            "flow",
        ],
    ),
    (
        "position",
        1,
        &["static", "relative", "absolute", "fixed", "sticky"],
    ),
    ("visibility", 1, &["visible", "hidden", "collapse"]),
    (
        "overflow",
        2,
        &["visible", "hidden", "clip", "scroll", "auto"],
    ),
    (
        "overflow-x",
        1,
        &["visible", "hidden", "clip", "scroll", "auto"],
    ),
    (
        "overflow-y",
        1,
        &["visible", "hidden", "clip", "scroll", "auto"],
    ),
    (
        "text-align",
        1,
        &[
            "left",
            "right",
            "center",
            "justify",
            "start",
            "end",
            "match-parent",
        ],
    ),
    ("font-style", 1, &["normal", "italic", "oblique"]),
    ("box-sizing", 1, &["content-box", "border-box"]),
    (
        "flex-direction",
        1,
        &["row", "row-reverse", "column", "column-reverse"],
    ),
    ("flex-wrap", 1, &["nowrap", "wrap", "wrap-reverse"]),
    (
        "justify-content",
        2,
        &[
            "flex-start",
            "flex-end",
            "center",
            "space-between",
            "space-around",
            "space-evenly",
            "start",
            "end",
            "left",
            "right",
            "normal",
            "stretch",
            "safe",
            "unsafe",
        ],
    ),
    (
        "align-items",
        2,
        &[
            "flex-start",
            "flex-end",
            "center",
            "baseline",
            "stretch",
            "start",
            "end",
            "normal",
            "self-start",
            "self-end",
            "first",
            "last",
            "safe",
            "unsafe",
        ],
    ),
    (
        "align-self",
        2,
        &[
            "auto",
            "flex-start",
            "flex-end",
            "center",
            "baseline",
            "stretch",
            "start",
            "end",
            "normal",
            "self-start",
            "self-end",
            "first",
            "last",
            "safe",
            "unsafe",
        ],
    ),
    (
        "white-space",
        1,
        &[
            "normal",
            "nowrap",
            "pre",
            "pre-wrap",
            "pre-line",
            "break-spaces",
        ],
    ),
    (
        "text-transform",
        1,
        &["none", "capitalize", "uppercase", "lowercase", "full-width"],
    ),
    ("pointer-events", 1, &["auto", "none"]),
    (
        "user-select",
        1,
        &["auto", "none", "text", "all", "contain"],
    ),
    (
        "object-fit",
        1,
        &["fill", "contain", "cover", "none", "scale-down"],
    ),
    (
        "float",
        1,
        &["left", "right", "none", "inline-start", "inline-end"],
    ),
    (
        "cursor",
        1,
        &[
            "auto",
            "default",
            "pointer",
            "text",
            "move",
            "not-allowed",
            "grab",
            "grabbing",
            "wait",
            "help",
            "crosshair",
            "progress",
            "none",
            "zoom-in",
            "zoom-out",
            "col-resize",
            "row-resize",
            "copy",
            "alias",
            "context-menu",
            "cell",
        ],
    ),
];

const LENGTH_UNITS: [&str; 26] = [
    "px", "rem", "em", "%", "vw", "vh", "vmin", "vmax", "svh", "lvh", "dvh", "svw", "lvw", "dvw",
    "ch", "ex", "lh", "rlh", "pt", "pc", "cm", "mm", "in", "q", "cqw", "cqh",
];
const LENGTH_FUNCTIONS: [&str; 4] = ["calc(", "min(", "max(", "clamp("];

fn is_ws(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\r' | '\u{0b}' | '\u{0c}')
}

/// Collapse ASCII whitespace runs to one space and trim.
fn squash(s: &str) -> String {
    s.split(is_ws)
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// Optimal-string-alignment distance over chars: insertions, deletions,
/// substitutions, and adjacent transpositions each cost 1 ("widht" → "width").
pub fn edit_distance(a: &str, b: &str) -> usize {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    let mut d = vec![vec![0usize; b.len() + 1]; a.len() + 1];
    for (i, row) in d.iter_mut().enumerate() {
        row[0] = i;
    }
    for j in 0..=b.len() {
        d[0][j] = j;
    }
    for i in 1..=a.len() {
        for j in 1..=b.len() {
            let cost = usize::from(a[i - 1] != b[j - 1]);
            let mut best = (d[i - 1][j] + 1)
                .min(d[i][j - 1] + 1)
                .min(d[i - 1][j - 1] + cost);
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                best = best.min(d[i - 2][j - 2] + 1);
            }
            d[i][j] = best;
        }
    }
    d[a.len()][b.len()]
}

/// The closest allowlisted property within edit distance 2.
pub fn suggest_property(prop: &str) -> Option<&'static str> {
    let mut best: Option<(usize, &str)> = None;
    for p in ALLOWED_PROPERTIES {
        let d = edit_distance(prop, p);
        if d <= 2 && best.map_or(true, |(bd, _)| d < bd) {
            best = Some((d, p));
        }
    }
    best.map(|(_, p)| p)
}

/// Whether parentheses, brackets, and quotes are balanced.
fn balanced(s: &str) -> bool {
    let mut stack: Vec<char> = Vec::new();
    let mut quote: Option<char> = None;
    let mut escaped = false;
    for c in s.chars() {
        if escaped {
            escaped = false;
            continue;
        }
        if c == '\\' {
            escaped = true;
            continue;
        }
        if let Some(q) = quote {
            if c == q {
                quote = None;
            }
            continue;
        }
        match c {
            '"' | '\'' => quote = Some(c),
            '(' | '[' => stack.push(c),
            ')' => {
                if stack.pop() != Some('(') {
                    return false;
                }
            }
            ']' => {
                if stack.pop() != Some('[') {
                    return false;
                }
            }
            _ => {}
        }
    }
    stack.is_empty() && quote.is_none()
}

/// Split a value on top-level whitespace (outside parentheses and quotes).
fn top_level_tokens(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut depth = 0i32;
    let mut quote: Option<char> = None;
    for c in s.chars() {
        if let Some(q) = quote {
            cur.push(c);
            if c == q {
                quote = None;
            }
            continue;
        }
        match c {
            '"' | '\'' => {
                quote = Some(c);
                cur.push(c);
            }
            '(' => {
                depth += 1;
                cur.push(c);
            }
            ')' => {
                depth -= 1;
                cur.push(c);
            }
            c if is_ws(c) && depth == 0 => {
                if !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                }
            }
            c => cur.push(c),
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// Split `<number><unit>`; the number follows CSS syntax.
pub fn split_number(token: &str) -> Option<(f64, String)> {
    let b = token.as_bytes();
    let mut i = 0;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    let int_start = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let mut digits = i - int_start;
    if i < b.len() && b[i] == b'.' {
        let frac_start = i + 1;
        let mut j = frac_start;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if j > frac_start {
            digits += j - frac_start;
            i = j;
        }
    }
    if digits == 0 {
        return None;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        let mut j = i + 1;
        if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
            j += 1;
        }
        if j < b.len() && b[j].is_ascii_digit() {
            while j < b.len() && b[j].is_ascii_digit() {
                j += 1;
            }
            i = j;
        }
    }
    let n: f64 = token[..i].parse().ok()?;
    let unit = &token[i..];
    (unit.is_empty() || unit == "%" || unit.bytes().all(|c| c.is_ascii_alphabetic()))
        .then(|| (n, unit.to_ascii_lowercase()))
}

fn is_length_token(token: &str, keywords: &[&str]) -> bool {
    let lower = token.to_ascii_lowercase();
    if keywords.contains(&lower.as_str()) {
        return true;
    }
    if LENGTH_FUNCTIONS.iter().any(|f| lower.starts_with(f)) && lower.ends_with(')') {
        return true;
    }
    match split_number(token) {
        Some((n, unit)) if unit.is_empty() => n == 0.0,
        Some((_, unit)) => LENGTH_UNITS.contains(&unit.as_str()),
        None => false,
    }
}

fn type_error(prop: &str, value: &str, expected: &str) -> String {
    format!(
        "Invalid value \"{}\" for {}: expected {}.",
        value, prop, expected
    )
}

/// Check a value against the property's type. `Ok(true)` means it was
/// verified, `Ok(false)` that it is dynamic and could not be checked.
pub fn validate_value(prop: &str, value: &str) -> Result<bool, String> {
    let lower = value.to_ascii_lowercase();
    if value.chars().count() > MAX_TEXT {
        return Err(format!(
            "The value for {} is longer than {} characters.",
            prop, MAX_TEXT
        ));
    }
    if value.contains(';') || value.contains('{') || value.contains('}') || value.contains('<') {
        return Err(format!(
            "Invalid value \"{}\" for {}: ';', braces, and '<' are not allowed.",
            value, prop
        ));
    }
    for banned in [
        "javascript:",
        "expression(",
        "@import",
        "behavior:",
        "-moz-binding",
    ] {
        if lower.contains(banned) {
            return Err(format!(
                "Invalid value \"{}\" for {}: \"{}\" is not allowed.",
                value, prop, banned
            ));
        }
    }
    if !balanced(value) {
        return Err(format!(
            "Invalid value \"{}\" for {}: unbalanced parentheses, brackets, or quotes.",
            value, prop
        ));
    }
    if GLOBAL_KEYWORDS.contains(&lower.as_str()) {
        return Ok(true);
    }
    if lower.contains("var(") || lower.contains("env(") || lower.contains("attr(") {
        return Ok(false);
    }
    if prop.starts_with("--") {
        return Ok(true);
    }
    if COLOR_PROPS.contains(&prop) {
        let dynamic = [
            "color-mix(",
            "light-dark(",
            "color(",
            "lab(",
            "lch(",
            "oklab(",
            "hwb(",
        ];
        if lower == "transparent" || lower == "currentcolor" || parse_color(value).is_some() {
            return Ok(true);
        }
        if dynamic.iter().any(|f| lower.starts_with(f)) {
            return Ok(false);
        }
        return Err(type_error(prop, value, "a color"));
    }
    if let Some((_, max, keywords)) = LENGTH_PROPS.iter().find(|(p, _, _)| *p == prop) {
        let groups: Vec<&str> = if prop.ends_with("radius") {
            value.split('/').collect()
        } else {
            vec![value]
        };
        let ok = groups.len() <= 2
            && groups.iter().all(|g| {
                let tokens = top_level_tokens(g);
                !tokens.is_empty()
                    && tokens.len() <= *max
                    && tokens.iter().all(|t| is_length_token(t, keywords))
            });
        return if ok {
            Ok(true)
        } else {
            Err(type_error(
                prop,
                value,
                &format!(
                    "up to {} length{} (e.g. 12px, 1.5rem, 50%)",
                    max,
                    if *max == 1 { "" } else { "s" }
                ),
            ))
        };
    }
    if let Some((_, max, keywords)) = KEYWORD_PROPS.iter().find(|(p, _, _)| *p == prop) {
        let tokens = top_level_tokens(&lower);
        let ok = !tokens.is_empty()
            && tokens.len() <= *max
            && tokens.iter().all(|t| keywords.contains(&t.as_str()));
        return if ok {
            Ok(true)
        } else {
            Err(type_error(
                prop,
                value,
                &format!("one of {}", keywords.join(", ")),
            ))
        };
    }
    let number = split_number(value).filter(|_| top_level_tokens(value).len() == 1);
    match prop {
        "opacity" => match number {
            Some((n, u)) if u.is_empty() && (0.0..=1.0).contains(&n) => Ok(true),
            Some((n, u)) if u == "%" && (0.0..=100.0).contains(&n) => Ok(true),
            _ => Err(type_error(
                prop,
                value,
                "a number from 0 to 1 or a percentage",
            )),
        },
        "z-index" | "order" => match number {
            _ if prop == "z-index" && lower == "auto" => Ok(true),
            Some((n, u)) if u.is_empty() && n.fract() == 0.0 => Ok(true),
            _ => Err(type_error(prop, value, "an integer")),
        },
        "font-weight" => match number {
            _ if ["normal", "bold", "bolder", "lighter"].contains(&lower.as_str()) => Ok(true),
            Some((n, u)) if u.is_empty() && (1.0..=1000.0).contains(&n) => Ok(true),
            _ => Err(type_error(
                prop,
                value,
                "1–1000 or normal, bold, bolder, lighter",
            )),
        },
        "line-height" => match number {
            _ if lower == "normal" => Ok(true),
            Some((n, u)) if n >= 0.0 && (u.is_empty() || LENGTH_UNITS.contains(&u.as_str())) => {
                Ok(true)
            }
            _ if LENGTH_FUNCTIONS.iter().any(|f| lower.starts_with(f)) => Ok(true),
            _ => Err(type_error(prop, value, "normal, a number, or a length")),
        },
        "flex-grow" | "flex-shrink" => match number {
            Some((n, u)) if u.is_empty() && n >= 0.0 => Ok(true),
            _ => Err(type_error(prop, value, "a non-negative number")),
        },
        _ => {
            if value.is_empty() {
                Err(type_error(prop, value, "a value"))
            } else {
                Ok(true)
            }
        }
    }
}

/// Validate a selector; returns the normalized form.
pub fn validate_selector(selector: &str) -> Result<String, String> {
    let s = squash(selector);
    if s.is_empty() {
        return Err("The selector is empty.".into());
    }
    if s.chars().count() > MAX_TEXT {
        return Err(format!(
            "The selector is longer than {} characters.",
            MAX_TEXT
        ));
    }
    if s.contains('{') || s.contains('}') || s.contains(';') || s.contains('<') {
        return Err(format!(
            "Invalid selector \"{}\": braces, ';', and '<' are not allowed.",
            s
        ));
    }
    if !balanced(&s) {
        return Err(format!(
            "Invalid selector \"{}\": unbalanced parentheses, brackets, or quotes.",
            s
        ));
    }
    Ok(s)
}

/// One validated mutation node.
#[derive(Clone, Debug, PartialEq)]
pub struct Mutation {
    pub kind: String,
    pub selector: String,
    pub prop: String,
    pub value: Option<String>,
    pub important: bool,
}

impl Mutation {
    fn value_text(&self) -> Option<String> {
        self.value.as_ref().map(|v| {
            if self.important {
                format!("{} !important", v)
            } else {
                v.clone()
            }
        })
    }

    fn to_json(&self) -> Json {
        let mut out = Json::obj(vec![
            ("type", Json::String(self.kind.clone())),
            ("selector", Json::String(self.selector.clone())),
            ("prop", Json::String(self.prop.clone())),
        ]);
        if let Some(v) = self.value_text() {
            out["value"] = Json::String(v);
        }
        out
    }
}

/// Parse and validate one raw mutation. Returns the node, warnings, or an
/// error with an optional property suggestion.
fn parse_mutation(raw: &Json) -> Result<(Mutation, Vec<String>), (String, Option<String>)> {
    let text = |k: &str| raw.get(k).and_then(Json::as_string).cloned();
    let kind = text("type").unwrap_or_default();
    if kind != "set" && kind != "remove" {
        return Err((
            format!(
                "Unknown mutation type \"{}\": expected set or remove.",
                kind
            ),
            None,
        ));
    }
    let selector =
        validate_selector(&text("selector").unwrap_or_default()).map_err(|e| (e, None))?;
    let raw_prop = squash(&text("prop").unwrap_or_default());
    let prop = if raw_prop.starts_with("--") {
        raw_prop
    } else {
        raw_prop.to_ascii_lowercase()
    };
    if prop.is_empty() {
        return Err(("The property is empty.".into(), None));
    }
    let custom = prop.starts_with("--")
        && prop.len() > 2
        && prop[2..]
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || !c.is_ascii());
    let base = ["-webkit-", "-moz-", "-ms-"]
        .iter()
        .find_map(|p| prop.strip_prefix(p))
        .unwrap_or(&prop);
    if !custom && !ALLOWED_PROPERTIES.contains(&base) {
        let suggestion = suggest_property(&prop).map(str::to_string);
        let hint = suggestion
            .as_ref()
            .map(|s| format!(" Did you mean \"{}\"?", s))
            .unwrap_or_default();
        return Err((
            format!("\"{}\" is not an allowed CSS property.{}", prop, hint),
            suggestion,
        ));
    }
    let mut warnings = Vec::new();
    let (value, important) = if kind == "set" {
        let mut v = squash(&text("value").unwrap_or_default());
        let mut important = false;
        let lower = v.to_ascii_lowercase();
        if let Some(stripped) = lower.strip_suffix("!important") {
            v = v[..stripped.len()].trim_end_matches(is_ws).to_string();
            important = true;
        }
        if v.is_empty() {
            return Err((format!("The value for {} is empty.", prop), None));
        }
        match validate_value(base, &v) {
            Ok(true) => {}
            Ok(false) => warnings.push(format!(
                "\"{}\" uses var(), env(), or a color function that cannot be checked statically.",
                v
            )),
            Err(e) => return Err((e, None)),
        }
        (Some(v), important)
    } else {
        (None, false)
    };
    Ok((
        Mutation {
            kind,
            selector,
            prop,
            value,
            important,
        },
        warnings,
    ))
}

/// One CSS rule of the working sheet.
#[derive(Clone, Debug, PartialEq)]
struct Rule {
    selector: String,
    decls: Vec<(String, String, bool)>,
    source: Option<String>,
    matches: Option<f64>,
    created: bool,
}

/// Split a trailing `!important` off a declaration value.
fn split_important(value: &str) -> (String, bool) {
    let v = squash(value);
    let lower = v.to_ascii_lowercase();
    match lower.strip_suffix("!important") {
        Some(stripped) => (
            v[..stripped.len()].trim_end_matches(is_ws).to_string(),
            true,
        ),
        None => (v, false),
    }
}

fn parse_rules(raw: &[Json]) -> Vec<Rule> {
    let mut rules: Vec<Rule> = Vec::new();
    for r in raw {
        let Some(selector) = r
            .get("selector")
            .and_then(Json::as_string)
            .and_then(|s| validate_selector(s).ok())
        else {
            continue;
        };
        let decls = r
            .get("declarations")
            .and_then(Json::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(|d| {
                        let pair = d.as_array()?;
                        let p = squash(pair.first()?.as_string()?);
                        let p = if p.starts_with("--") {
                            p
                        } else {
                            p.to_ascii_lowercase()
                        };
                        let (v, imp) = split_important(pair.get(1)?.as_string()?);
                        Some((p, v, imp))
                    })
                    .collect()
            })
            .unwrap_or_default();
        if rules.iter().any(|x| x.selector == selector) {
            continue;
        }
        rules.push(Rule {
            selector,
            decls,
            source: r
                .get("source")
                .and_then(Json::as_string)
                .filter(|s| !s.is_empty())
                .cloned(),
            matches: r
                .get("matches")
                .and_then(Json::as_number)
                .filter(|n| n.is_finite()),
            created: false,
        });
    }
    rules
}

/// An applied mutation and what it replaced, so it can be undone.
#[derive(Clone, Debug)]
struct Applied {
    mutation: Mutation,
    previous: Option<(String, bool)>,
    created_rule: bool,
}

fn find_decl(rules: &[Rule], selector: &str, prop: &str) -> Option<(String, bool)> {
    rules
        .iter()
        .find(|r| r.selector == selector)
        .and_then(|r| r.decls.iter().find(|d| d.0 == prop))
        .map(|d| (d.1.clone(), d.2))
}

fn apply(rules: &mut Vec<Rule>, m: &Mutation, known: bool) -> Result<Applied, String> {
    let previous = find_decl(rules, &m.selector, &m.prop);
    if m.kind == "remove" {
        if known && previous.is_none() {
            return Err(format!(
                "\"{}\" has no {} declaration to remove.",
                m.selector, m.prop
            ));
        }
        if let Some(rule) = rules.iter_mut().find(|r| r.selector == m.selector) {
            rule.decls.retain(|d| d.0 != m.prop);
        }
        return Ok(Applied {
            mutation: m.clone(),
            previous,
            created_rule: false,
        });
    }
    let value = m.value.clone().unwrap_or_default();
    if previous.as_ref() == Some(&(value.clone(), m.important)) {
        return Err(format!(
            "{} of \"{}\" is already {}.",
            m.prop,
            m.selector,
            m.value_text().unwrap_or_default()
        ));
    }
    let mut created_rule = false;
    if !rules.iter().any(|r| r.selector == m.selector) {
        rules.push(Rule {
            selector: m.selector.clone(),
            decls: Vec::new(),
            source: None,
            matches: None,
            created: true,
        });
        created_rule = true;
    }
    let rule = rules
        .iter_mut()
        .find(|r| r.selector == m.selector)
        .expect("rule exists");
    match rule.decls.iter_mut().find(|d| d.0 == m.prop) {
        Some(d) => {
            d.1 = value;
            d.2 = m.important;
        }
        None => rule.decls.push((m.prop.clone(), value, m.important)),
    }
    Ok(Applied {
        mutation: m.clone(),
        previous,
        created_rule,
    })
}

fn revert(rules: &mut Vec<Rule>, a: &Applied) {
    if let Some(rule) = rules.iter_mut().find(|r| r.selector == a.mutation.selector) {
        match &a.previous {
            Some((v, imp)) => match rule.decls.iter_mut().find(|d| d.0 == a.mutation.prop) {
                Some(d) => {
                    d.1 = v.clone();
                    d.2 = *imp;
                }
                None => rule.decls.push((a.mutation.prop.clone(), v.clone(), *imp)),
            },
            None => rule.decls.retain(|d| d.0 != a.mutation.prop),
        }
    }
    if a.created_rule {
        rules.retain(|r| !(r.selector == a.mutation.selector && r.created && r.decls.is_empty()));
    }
}

fn decl_text(v: &(String, bool)) -> String {
    if v.1 {
        format!("{} !important", v.0)
    } else {
        v.0.clone()
    }
}

fn rule_css(rule: &Rule) -> String {
    let mut s = format!("{} {{\n", rule.selector);
    for (p, v, imp) in &rule.decls {
        s.push_str(&format!(
            "  {}: {}{};\n",
            p,
            v,
            if *imp { " !important" } else { "" }
        ));
    }
    s.push('}');
    s
}

fn sample_mutation() -> Json {
    Json::parse(
        r#"{ "type": "set", "selector": ".btn", "prop": "color", "value": "oklch(70% 0.18 40)" }"#,
    )
    .expect("valid sample")
}

/// Entry point for `execute_sample`.
pub fn tweak(params: &Json) -> Json {
    let a = Args::new(params);
    let sample = sample_mutation();
    let mut raw: Vec<Json> = Vec::new();
    if let Some(m) = a.get("mutation") {
        raw.push(m.clone());
    }
    if let Some(list) = a.array("mutations") {
        raw.extend(list.iter().cloned());
    }
    let mut warnings: Vec<String> = Vec::new();
    if raw.is_empty() && a.array("mutations").is_none() {
        raw.push(sample);
    }
    if raw.len() > MAX_MUTATIONS {
        warnings.push(format!(
            "Only the first {} of {} mutations were processed.",
            MAX_MUTATIONS,
            raw.len()
        ));
        raw.truncate(MAX_MUTATIONS);
    }

    let known = a.array("rules").is_some();
    let original = parse_rules(a.array("rules").map(Vec::as_slice).unwrap_or(&[]));
    let mut rules = original.clone();
    let mut stack: Vec<Applied> = Vec::new();
    let mut rejected = Vec::new();
    for (i, r) in raw.iter().enumerate() {
        let outcome = parse_mutation(r).and_then(|(m, w)| {
            apply(&mut rules, &m, known)
                .map(|ap| (ap, w))
                .map_err(|e| (e, None))
        });
        match outcome {
            Ok((applied, w)) => {
                warnings.extend(w);
                stack.push(applied);
            }
            Err((error, suggestion)) => {
                let mut entry = Json::obj(vec![
                    ("index", Json::Number(i as f64)),
                    ("error", Json::String(error)),
                ]);
                if let Some(s) = suggestion {
                    entry["suggestion"] = Json::String(s);
                }
                rejected.push(entry);
            }
        }
    }

    let count = |k: &str| {
        a.num(k)
            .filter(|n| *n >= 0.0)
            .map(|n| n.min(1e9).floor() as usize)
            .unwrap_or(0)
    };
    let (want_undo, want_redo) = (count("undo"), count("redo"));
    let mut redo_stack: Vec<Applied> = Vec::new();
    let undone = want_undo.min(stack.len());
    if want_undo > stack.len() {
        warnings.push(format!(
            "Asked to undo {} step(s) but only {} can be undone.",
            want_undo,
            stack.len()
        ));
    }
    for _ in 0..undone {
        if let Some(ap) = stack.pop() {
            revert(&mut rules, &ap);
            redo_stack.push(ap);
        }
    }
    let redone = want_redo.min(redo_stack.len());
    if want_redo > redo_stack.len() {
        warnings.push(format!(
            "Asked to redo {} step(s) but only {} can be redone.",
            want_redo,
            redo_stack.len()
        ));
    }
    for _ in 0..redone {
        if let Some(ap) = redo_stack.pop() {
            match apply(&mut rules, &ap.mutation, known) {
                Ok(again) => stack.push(again),
                Err(e) => warnings.push(e),
            }
        }
    }

    // Net changes per (selector, prop), in order of first touch.
    let mut touched: Vec<(String, String)> = Vec::new();
    for ap in &stack {
        let key = (ap.mutation.selector.clone(), ap.mutation.prop.clone());
        if !touched.contains(&key) {
            touched.push(key);
        }
    }
    let matches_param = a.get("matches");
    let matches_for = |sel: &str| -> Option<f64> {
        matches_param
            .and_then(|m| m.get(sel))
            .and_then(Json::as_number)
            .filter(|n| n.is_finite())
            .or_else(|| {
                original
                    .iter()
                    .find(|r| r.selector == sel)
                    .and_then(|r| r.matches)
            })
    };
    let mut changes = Vec::new();
    let mut sentences = Vec::new();
    let mut changed_selectors: Vec<String> = Vec::new();
    for (sel, prop) in &touched {
        let before = find_decl(&original, sel, prop);
        let after = find_decl(&rules, sel, prop);
        // Without known rules a removal has no before/after; keep it explicit.
        let blind_removal = !known
            && after.is_none()
            && stack
                .iter()
                .rev()
                .find(|ap| ap.mutation.selector == *sel && ap.mutation.prop == *prop)
                .map_or(false, |ap| ap.mutation.kind == "remove");
        if before == after && !blind_removal {
            continue;
        }
        let rule_known = original.iter().any(|r| r.selector == *sel);
        let source = original
            .iter()
            .find(|r| r.selector == *sel)
            .and_then(|r| r.source.clone());
        let at = source
            .as_ref()
            .map(|s| format!(" in {}", s))
            .unwrap_or_default();
        let sentence = match (&before, &after) {
            (Some(b), Some(t)) => format!(
                "Change the {} of '{}' from {} to {}{}.",
                prop,
                sel,
                decl_text(b),
                decl_text(t),
                at
            ),
            (None, Some(t)) if !known => {
                format!(
                    "Change the {} of '{}' to {}{}.",
                    prop,
                    sel,
                    decl_text(t),
                    at
                )
            }
            (None, Some(t)) if rule_known => {
                format!("Add `{}: {}` to '{}'{}.", prop, decl_text(t), sel, at)
            }
            (None, Some(t)) => {
                format!("Create a '{}' rule with `{}: {}`.", sel, prop, decl_text(t))
            }
            (Some(b), None) => {
                format!("Remove `{}: {}` from '{}'{}.", prop, decl_text(b), sel, at)
            }
            (None, None) => format!("Remove the {} declaration from '{}'{}.", prop, sel, at),
        };
        sentences.push(sentence);
        changes.push(Json::obj(vec![
            ("selector", Json::String(sel.clone())),
            ("prop", Json::String(prop.clone())),
            (
                "from",
                before
                    .as_ref()
                    .map_or(Json::Null, |b| Json::String(decl_text(b))),
            ),
            (
                "to",
                after
                    .as_ref()
                    .map_or(Json::Null, |t| Json::String(decl_text(t))),
            ),
            ("source", source.map_or(Json::Null, Json::String)),
        ]));
        if !changed_selectors.contains(sel) {
            changed_selectors.push(sel.clone());
        }
    }
    let mut notes = Vec::new();
    for sel in &changed_selectors {
        if let Some(n) = matches_for(sel)
            .filter(|n| *n >= 2.0 && *n < 1e15)
            .map(|n| n.floor() as u64)
        {
            let msg = format!(
                "'{}' matches {} elements; the change applies to all of them.",
                sel, n
            );
            warnings.push(msg.clone());
            notes.push(msg);
        }
    }
    let mut prompt = match sentences.len() {
        0 => String::new(),
        1 => sentences[0].clone(),
        _ => format!(
            "Apply these CSS changes:\n{}",
            sentences
                .iter()
                .enumerate()
                .map(|(i, s)| format!("{}. {}", i + 1, s))
                .collect::<Vec<_>>()
                .join("\n")
        ),
    };
    if !prompt.is_empty() && !notes.is_empty() {
        let sep = if sentences.len() > 1 { "\n" } else { " " };
        prompt.push_str(&format!("{}Note: {}", sep, notes.join(" ")));
    }

    let css = changed_selectors
        .iter()
        .filter_map(|sel| rules.iter().find(|r| r.selector == *sel))
        .map(rule_css)
        .collect::<Vec<_>>()
        .join("\n\n");
    let mut patch = Vec::new();
    for sel in &changed_selectors {
        let mut lines = vec![format!("{} {{", sel)];
        for c in &changes {
            if c["selector"] != Json::String(sel.clone()) {
                continue;
            }
            let prop = c["prop"].as_string().cloned().unwrap_or_default();
            if let Some(from) = c["from"].as_string() {
                lines.push(format!("-  {}: {};", prop, from));
            }
            if let Some(to) = c["to"].as_string() {
                lines.push(format!("+  {}: {};", prop, to));
            }
        }
        lines.push("}".into());
        patch.push(lines.join("\n"));
    }

    Json::obj(vec![
        (
            "mutation",
            stack.last().map_or(Json::Null, |ap| ap.mutation.to_json()),
        ),
        (
            "mutations",
            Json::Array(
                stack
                    .iter()
                    .map(|ap| {
                        let mut j = ap.mutation.to_json();
                        j["previous"] = ap
                            .previous
                            .as_ref()
                            .map_or(Json::Null, |p| Json::String(decl_text(p)));
                        j
                    })
                    .collect(),
            ),
        ),
        ("undoable", Json::Bool(!stack.is_empty())),
        ("redoable", Json::Bool(!redo_stack.is_empty())),
        ("undone", Json::Number(undone as f64)),
        ("redone", Json::Number(redone as f64)),
        ("prompt", Json::String(prompt)),
        ("changes", Json::Array(changes)),
        ("css", Json::String(css)),
        ("patch", Json::String(patch.join("\n\n"))),
        ("rejected", Json::Array(rejected)),
        ("warnings", Json::strings(warnings)),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    fn run(src: &str) -> Json {
        tweak(&Json::parse(src).unwrap())
    }

    #[test]
    fn reports_slot_identity() {
        let cap = VisualVibeTweaker;
        assert_eq!(cap.id(), "m05");
        assert!(cap.target_files().iter().any(|f| f.contains("m05")));
    }

    #[test]
    fn sample_matches_the_documented_contract() {
        let out = VisualVibeTweaker.execute_sample(&Json::Null);
        assert_eq!(
            out["prompt"],
            Json::String("Change the color of '.btn' to oklch(70% 0.18 40).".into())
        );
        assert_eq!(out["undoable"], Json::Bool(true));
        assert_eq!(
            out["mutation"].to_string(),
            r#"{"prop":"color","selector":".btn","type":"set","value":"oklch(70% 0.18 40)"}"#
        );
    }

    #[test]
    fn prompts_name_the_exact_change_and_source() {
        let out = run(
            r##"{"rules":[{"selector":".btn","source":"src/button.css:12","matches":3,
                 "declarations":[["color","#09090b"],["padding","8px 12px"]]}],
                 "mutations":[
                   {"type":"set","selector":".btn","prop":"color","value":"#111"},
                   {"type":"set","selector":".btn","prop":"color","value":"oklch(70% 0.18 40)"},
                   {"type":"remove","selector":".btn","prop":"padding"},
                   {"type":"set","selector":".btn","prop":"Border-Radius","value":"12px !important"},
                   {"type":"set","selector":".card","prop":"gap","value":"1rem 2rem"}
                 ]}"##,
        );
        let prompt = out["prompt"].as_string().unwrap();
        assert!(prompt.starts_with("Apply these CSS changes:\n1. Change the color of '.btn' from #09090b to oklch(70% 0.18 40) in src/button.css:12."));
        assert!(prompt.contains("2. Remove `padding: 8px 12px` from '.btn' in src/button.css:12."));
        assert!(prompt
            .contains("3. Add `border-radius: 12px !important` to '.btn' in src/button.css:12."));
        assert!(prompt.contains("4. Create a '.card' rule with `gap: 1rem 2rem`."));
        assert!(
            prompt.ends_with("Note: '.btn' matches 3 elements; the change applies to all of them.")
        );
        assert_eq!(
            out["css"].as_string().unwrap(),
            ".btn {\n  color: oklch(70% 0.18 40);\n  border-radius: 12px !important;\n}\n\n.card {\n  gap: 1rem 2rem;\n}"
        );
        assert!(out["patch"]
            .as_string()
            .unwrap()
            .contains("-  color: #09090b;\n+  color: oklch(70% 0.18 40);"));
    }

    #[test]
    fn undo_and_redo_walk_the_stack() {
        let base = r##""rules":[{"selector":".a","declarations":[["color","red"]]}],
            "mutations":[{"type":"set","selector":".a","prop":"color","value":"blue"},
                         {"type":"set","selector":".a","prop":"width","value":"10px"}]"##;
        let undone = run(&format!("{{{},\"undo\":2}}", base));
        assert_eq!(undone["undoable"], Json::Bool(false));
        assert_eq!(undone["redoable"], Json::Bool(true));
        assert_eq!(undone["prompt"], Json::String(String::new()));
        let redone = run(&format!("{{{},\"undo\":2,\"redo\":1}}", base));
        assert_eq!(
            redone["prompt"],
            Json::String("Change the color of '.a' from red to blue.".into())
        );
        let over = run(&format!("{{{},\"undo\":5}}", base));
        assert!(over["warnings"].as_array().unwrap()[0]
            .as_string()
            .unwrap()
            .contains("only 2 can be undone"));
        let net_zero = run(
            r#"{"rules":[{"selector":".a","declarations":[["color","red"]]}],
                "mutations":[{"type":"set","selector":".a","prop":"color","value":"blue"},
                             {"type":"set","selector":".a","prop":"color","value":"red"}]}"#,
        );
        assert_eq!(net_zero["changes"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn invalid_mutations_are_rejected_with_reasons() {
        let cases = [
            (
                r#"{"type":"toggle","selector":".a","prop":"color","value":"red"}"#,
                "Unknown mutation type",
            ),
            (
                r#"{"type":"set","selector":"","prop":"color","value":"red"}"#,
                "selector is empty",
            ),
            (
                r#"{"type":"set","selector":".a{","prop":"color","value":"red"}"#,
                "braces",
            ),
            (
                r#"{"type":"set","selector":".a","prop":"colour","value":"red"}"#,
                "Did you mean \"color\"?",
            ),
            (
                r#"{"type":"set","selector":".a","prop":"onclick","value":"x"}"#,
                "not an allowed CSS property",
            ),
            (
                r#"{"type":"set","selector":".a","prop":"color","value":"blurple"}"#,
                "expected a color",
            ),
            (
                r#"{"type":"set","selector":".a","prop":"width","value":"10"}"#,
                "length",
            ),
            (
                r#"{"type":"set","selector":".a","prop":"margin","value":"1px 2px 3px 4px 5px"}"#,
                "up to 4 lengths",
            ),
            (
                r#"{"type":"set","selector":".a","prop":"display","value":"flexy"}"#,
                "one of block",
            ),
            (
                r#"{"type":"set","selector":".a","prop":"opacity","value":"1.5"}"#,
                "0 to 1",
            ),
            (
                r#"{"type":"set","selector":".a","prop":"background","value":"url(javascript:alert(1))"}"#,
                "javascript:",
            ),
            (
                r#"{"type":"set","selector":".a","prop":"color","value":"red; x: y"}"#,
                "';'",
            ),
            (
                r#"{"type":"set","selector":".a","prop":"content","value":"\"open"}"#,
                "unbalanced",
            ),
            (
                r#"{"type":"set","selector":".a","prop":"color","value":"  "}"#,
                "is empty",
            ),
        ];
        for (m, expected) in cases {
            let out = run(&format!("{{\"mutations\":[{}]}}", m));
            let rejected = out["rejected"].as_array().unwrap();
            assert_eq!(rejected.len(), 1, "{m}");
            let err = rejected[0]["error"].as_string().unwrap();
            assert!(err.contains(expected), "{m}: {err}");
        }
        let missing = run(r#"{"rules":[{"selector":".a","declarations":[]}],
                "mutations":[{"type":"remove","selector":".a","prop":"color"}]}"#);
        assert!(missing["rejected"].as_array().unwrap()[0]["error"]
            .as_string()
            .unwrap()
            .contains("no color declaration"));
    }

    #[test]
    fn values_accept_modern_css() {
        for (prop, value) in [
            ("width", "calc(100% - 2rem)"),
            ("padding", "0 clamp(1rem, 2vw, 3rem)"),
            ("border-radius", "10px 5% / 20px"),
            ("color", "currentColor"),
            ("color", "color-mix(in oklch, red, blue)"),
            ("line-height", "1.5"),
            ("z-index", "-1"),
            ("font-weight", "650"),
            ("--brand", "#ff4f00"),
            ("display", "inline flex"),
            ("margin", "inherit"),
            ("transform", "translateY(-2px) scale(1.02)"),
        ] {
            let prop_base = prop;
            assert!(validate_value(prop_base, value).is_ok(), "{prop}: {value}");
        }
        assert_eq!(validate_value("color", "var(--x)"), Ok(false));
        assert_eq!(split_number("1e3px"), Some((1000.0, "px".into())));
        assert_eq!(split_number("1em"), Some((1.0, "em".into())));
        assert_eq!(split_number(".5"), Some((0.5, String::new())));
        assert_eq!(split_number("px"), None);
        assert_eq!(edit_distance("colour", "color"), 1);
        assert_eq!(edit_distance("widht", "width"), 1);
        assert_eq!(suggest_property("widht"), Some("width"));
        assert_eq!(suggest_property("zzzzzzzz"), None);
    }

    #[test]
    fn removals_without_known_rules_still_prompt() {
        let out = run(
            r##"{"mutation":{"type":"remove","selector":"#hero  h1","prop":"letter-spacing"}}"##,
        );
        assert_eq!(
            out["prompt"],
            Json::String("Remove the letter-spacing declaration from '#hero h1'.".into())
        );
    }
}
