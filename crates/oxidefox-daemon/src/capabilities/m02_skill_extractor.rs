//! `m02` — 1-click live website design-system scanner → OKLCH palette +
//! typography + `SKILL.md` compiler.
//!
//! The UI (`browser-ui/src/capabilities/m02-skill-extractor/`) walks a bounded
//! sample of visible elements and records their computed colors and type. This
//! module (and its byte-identical UI port) compiles those samples:
//!
//! 1. **Resolve** `var(--x[, fallback])` references against the page's custom
//!    properties (depth-limited).
//! 2. **Collect** text and background colors, weighted by the sample weight
//!    (backgrounds count double: they cover more pixels). Fully transparent
//!    and unparsable colors are skipped.
//! 3. **Cluster** greedily in OKLab: colors are visited heaviest-first (ties
//!    by hex) and join the first cluster whose representative is within
//!    ΔE_OK 0.04, otherwise they open a new cluster. The representative is the
//!    heaviest member, so every palette entry is a real page color.
//! 4. **Assign roles** — `background` (heaviest background), `foreground`
//!    (heaviest text color), `accent` (most chromatic remaining cluster with
//!    C ≥ 0.08), then `support-N`.
//! 5. **Prune** near-invisible colors (contrast < 1.1 against the background
//!    and share < 5 %), cap the palette, and flag gamut clips.
//! 6. **Typography** — rank primary families, collect weights, and fit a
//!    modular type scale snapped to the named musical ratios.
//! 7. **Compile** a `SKILL.md` (front matter, palette table, typography, CSS
//!    tokens, usage rules) plus a vault entry for `m09`.

use std::collections::BTreeMap;

use oxidefox_protocol::Json;

use super::impl_handler;
use crate::color::{
    contrast_ratio, delta_e_ok, format_oklch, parse_color_full, rgb_to_oklch, to_hex, Rgba,
};
use crate::params::{fmt_num, round_to, Args};

pub struct SkillExtractor;

impl_handler!(
    SkillExtractor,
    id = "m02",
    name = "Skill Extractor",
    summary =
        "Scan a live site's design system into an OKLCH palette, typography, and a SKILL.md blueprint.",
    shortcut = "Alt+K (command bar)",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m02_skill_extractor.rs",
        "browser-ui/src/capabilities/m02-skill-extractor/index.mjs",
        "docs/specs/m02.md",
    ],
    sample = |params: &Json| extract(params)
);

/// Maximum number of element samples processed (keeps the scan in budget).
pub const MAX_SAMPLES: usize = 512;
/// Default and maximum palette sizes.
pub const DEFAULT_MAX_COLORS: usize = 8;
pub const MAX_COLORS_LIMIT: usize = 16;
/// Colors closer than this (ΔE_OK) are merged into one cluster.
pub const CLUSTER_THRESHOLD: f64 = 0.04;
/// Minimum chroma for the `accent` role.
pub const ACCENT_MIN_CHROMA: f64 = 0.08;
/// WCAG AA contrast for body text.
pub const AA_TEXT: f64 = 4.5;

/// Named modular scales (ratio, name), ascending.
const NAMED_SCALES: [(f64, &str); 8] = [
    (1.067, "minor second"),
    (1.125, "major second"),
    (1.2, "minor third"),
    (1.25, "major third"),
    (1.333, "perfect fourth"),
    (1.414, "augmented fourth"),
    (1.5, "perfect fifth"),
    (1.618, "golden ratio"),
];

/// The neutral palette emitted when a page yields no usable colors.
const FALLBACK_COLORS: [(&str, &str); 3] = [
    ("background", "#fafafa"),
    ("foreground", "#171717"),
    ("support-1", "#737373"),
];

/// Resolve `var(--name[, fallback])` references (depth-limited to 8).
pub fn resolve_vars(value: &str, vars: &BTreeMap<String, String>) -> String {
    let mut current = value.trim().to_string();
    for _ in 0..8 {
        let Some(start) = current.find("var(") else {
            break;
        };
        // Find the matching close paren.
        let mut depth = 0;
        let mut end = None;
        for (i, c) in current[start..].char_indices() {
            match c {
                '(' => depth += 1,
                ')' => {
                    depth -= 1;
                    if depth == 0 {
                        end = Some(start + i);
                        break;
                    }
                }
                _ => {}
            }
        }
        let Some(end) = end else {
            break;
        };
        let inner = &current[start + 4..end];
        let (name, fallback) = match inner.split_once(',') {
            Some((n, f)) => (n.trim(), Some(f.trim())),
            None => (inner.trim(), None),
        };
        let replacement = vars
            .get(name)
            .map(|v| v.trim().to_string())
            .or_else(|| fallback.map(str::to_string))
            .unwrap_or_default();
        current = format!(
            "{}{}{}",
            &current[..start],
            replacement,
            &current[end + 1..]
        );
    }
    current.trim().to_string()
}

/// Parse a CSS font size into pixels (`px`, `rem`/`em` at 16px, bare numbers).
pub fn parse_px(value: &str) -> Option<f64> {
    let v = value.trim();
    let (num, factor) = if let Some(n) = v.strip_suffix("px") {
        (n, 1.0)
    } else if let Some(n) = v.strip_suffix("rem") {
        (n, 16.0)
    } else if let Some(n) = v.strip_suffix("em") {
        (n, 16.0)
    } else {
        (v, 1.0)
    };
    let parsed = num.trim().parse::<f64>().ok()? * factor;
    (parsed.is_finite() && parsed > 0.0).then(|| round_to(parsed, 2))
}

/// The primary family of a `font-family` list, unquoted.
// Clippy would suggest a char array, which needs Rust 1.74 here.
#[allow(clippy::manual_pattern_char_comparison)]
pub fn primary_family(value: &str) -> Option<String> {
    let first = value.split(',').next()?.trim();
    // A closure, not a char array: trimming both ends with an array needs
    // Rust 1.74, and the workspace supports 1.70.
    let unquoted = first.trim_matches(|c| c == '"' || c == '\'').trim();
    (!unquoted.is_empty()).then(|| unquoted.to_string())
}

/// Fit a modular type scale. Returns `(base, ratio, name, steps)`.
pub fn fit_type_scale(sizes: &[f64]) -> (f64, f64, String, Vec<f64>) {
    if sizes.is_empty() {
        return (16.0, 1.0, "flat".into(), vec![16.0]);
    }
    // Base: the most frequent size; ties prefer the one closest to 16px, then
    // the smaller one.
    let mut counts: Vec<(f64, usize)> = Vec::new();
    for s in sizes {
        match counts.iter_mut().find(|(v, _)| v == s) {
            Some((_, n)) => *n += 1,
            None => counts.push((*s, 1)),
        }
    }
    counts.sort_by(|a, b| {
        b.1.cmp(&a.1)
            .then((a.0 - 16.0).abs().total_cmp(&(b.0 - 16.0).abs()))
            .then(a.0.total_cmp(&b.0))
    });
    let base = counts[0].0;
    let mut steps: Vec<f64> = counts.iter().map(|(v, _)| *v).collect();
    steps.sort_by(f64::total_cmp);
    let mut ratios: Vec<f64> = steps
        .windows(2)
        .map(|w| w[1] / w[0])
        .filter(|r| *r >= 1.05)
        .collect();
    if ratios.is_empty() {
        return (base, 1.0, "flat".into(), steps);
    }
    ratios.sort_by(f64::total_cmp);
    let mid = ratios.len() / 2;
    let median = if ratios.len() % 2 == 0 {
        (ratios[mid - 1] + ratios[mid]) / 2.0
    } else {
        ratios[mid]
    };
    let nearest = NAMED_SCALES
        .iter()
        .min_by(|a, b| (a.0 - median).abs().total_cmp(&(b.0 - median).abs()))
        .expect("named scales are non-empty");
    if (nearest.0 - median).abs() <= 0.03 {
        (base, nearest.0, nearest.1.to_string(), steps)
    } else {
        (base, round_to(median, 3), "custom".into(), steps)
    }
}

/// One clustered palette color.
#[derive(Debug, Clone)]
struct Cluster {
    rgb: Rgba,
    hex: String,
    weight: f64,
    bg_weight: f64,
    fg_weight: f64,
    clipped: bool,
    role: String,
}

/// An observed color before clustering.
struct Observation {
    rgb: Rgba,
    hex: String,
    weight: f64,
    bg: bool,
    clipped: bool,
}

fn cluster(mut obs: Vec<Observation>) -> Vec<Cluster> {
    // Merge identical hex values first so ordering is stable.
    let mut merged: Vec<Observation> = Vec::new();
    for o in obs.drain(..) {
        match merged.iter_mut().find(|m| m.hex == o.hex && m.bg == o.bg) {
            Some(m) => m.weight += o.weight,
            None => merged.push(o),
        }
    }
    let mut totals: BTreeMap<String, (f64, f64, f64)> = BTreeMap::new();
    for o in &merged {
        let e = totals.entry(o.hex.clone()).or_insert((0.0, 0.0, 0.0));
        e.0 += o.weight;
        if o.bg {
            e.1 += o.weight;
        } else {
            e.2 += o.weight;
        }
    }
    let mut unique: Vec<(String, Rgba, bool, f64, f64, f64)> = totals
        .into_iter()
        .map(|(hex, (w, bg, fg))| {
            let first = merged.iter().find(|m| m.hex == hex).expect("hex exists");
            (hex, first.rgb, first.clipped, w, bg, fg)
        })
        .collect();
    unique.sort_by(|a, b| b.3.total_cmp(&a.3).then(a.0.cmp(&b.0)));
    let mut clusters: Vec<Cluster> = Vec::new();
    for (hex, rgb, clipped, w, bg, fg) in unique {
        match clusters
            .iter_mut()
            .find(|c| delta_e_ok(c.rgb, rgb) < CLUSTER_THRESHOLD)
        {
            Some(c) => {
                c.weight += w;
                c.bg_weight += bg;
                c.fg_weight += fg;
                c.clipped |= clipped;
            }
            None => clusters.push(Cluster {
                rgb,
                hex,
                weight: w,
                bg_weight: bg,
                fg_weight: fg,
                clipped,
                role: String::new(),
            }),
        }
    }
    clusters
}

fn pick_max<F: Fn(&Cluster) -> f64>(clusters: &[Cluster], key: F) -> Option<usize> {
    let mut best: Option<usize> = None;
    for (i, c) in clusters.iter().enumerate() {
        if !c.role.is_empty() || key(c) <= 0.0 {
            continue;
        }
        if best.map_or(true, |b| key(c) > key(&clusters[b])) {
            best = Some(i);
        }
    }
    best
}

fn assign_roles(clusters: &mut [Cluster]) {
    if let Some(i) = pick_max(clusters, |c| c.bg_weight) {
        clusters[i].role = "background".into();
    }
    if let Some(i) = pick_max(clusters, |c| c.fg_weight) {
        clusters[i].role = "foreground".into();
    }
    if let Some(i) = pick_max(clusters, |c| {
        let chroma = rgb_to_oklch(c.rgb).c;
        if chroma >= ACCENT_MIN_CHROMA {
            chroma
        } else {
            0.0
        }
    }) {
        clusters[i].role = "accent".into();
    }
    let rank = |role: &str| match role {
        "background" => 0,
        "foreground" => 1,
        "accent" => 2,
        _ => 3,
    };
    clusters.sort_by(|a, b| {
        rank(&a.role)
            .cmp(&rank(&b.role))
            .then(b.weight.total_cmp(&a.weight))
            .then(a.hex.cmp(&b.hex))
    });
}

/// Name the remaining clusters `support-1..N` (after pruning and capping).
fn number_support(clusters: &mut [Cluster]) {
    let mut n = 0;
    for c in clusters.iter_mut() {
        if c.role.is_empty() {
            n += 1;
            c.role = format!("support-{}", n);
        }
    }
}

fn sample_input() -> Json {
    Json::parse(
        r##"{
          "name": "oxidefox",
          "variables": { "--ox-rust": "#ff4f00", "--ox-obsidian": "#09090b", "--ox-titanium": "#f4f4f6" },
          "samples": [
            { "tag": "body", "backgroundColor": "var(--ox-obsidian)", "color": "var(--ox-titanium)", "fontFamily": "Inter, system-ui, sans-serif", "fontSize": "16px", "fontWeight": "400", "weight": 6 },
            { "tag": "main", "backgroundColor": "#0a0a0c", "color": "#f4f4f6", "fontFamily": "Inter, sans-serif", "fontSize": "16px", "fontWeight": "400", "weight": 4 },
            { "tag": "h1", "color": "#f4f4f6", "fontFamily": "\"Inter Display\", Inter, sans-serif", "fontSize": "48.83px", "fontWeight": "800" },
            { "tag": "h2", "color": "#f4f4f6", "fontFamily": "\"Inter Display\", Inter, sans-serif", "fontSize": "39.06px", "fontWeight": "700" },
            { "tag": "h3", "color": "#f4f4f6", "fontFamily": "Inter, sans-serif", "fontSize": "1.5625rem", "fontWeight": "700" },
            { "tag": "p", "color": "#a1a1aa", "fontFamily": "Inter, sans-serif", "fontSize": "16px", "fontWeight": "400", "weight": 3 },
            { "tag": "small", "color": "#a1a1aa", "fontFamily": "Inter, sans-serif", "fontSize": "12.8px", "fontWeight": "400" },
            { "tag": "h4", "color": "#f4f4f6", "fontFamily": "Inter, sans-serif", "fontSize": "20px", "fontWeight": "600" },
            { "tag": "button", "backgroundColor": "var(--ox-rust)", "color": "#09090b", "fontFamily": "Inter, sans-serif", "fontSize": "14px", "fontWeight": "700" },
            { "tag": "a", "color": "#ff5a0d", "fontFamily": "Inter, sans-serif", "fontSize": "16px", "fontWeight": "500" },
            { "tag": "code", "backgroundColor": "#121216", "color": "#ffb000", "fontFamily": "\"JetBrains Mono\", ui-monospace, monospace", "fontSize": "14px", "fontWeight": "400" },
            { "tag": "hr", "backgroundColor": "#27272a", "weight": 0.5 },
            { "tag": "div", "backgroundColor": "rgba(0, 0, 0, 0)", "color": "#0b0b0d" },
            { "tag": "span", "color": "oklch(70% 0.4 145)", "fontFamily": "Inter, sans-serif", "fontSize": "16px", "weight": 0.2 }
          ]
        }"##,
    )
    .expect("valid sample")
}

fn slugify(name: &str) -> String {
    let mut out = String::new();
    for c in name.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    let trimmed = out.trim_end_matches('-').to_string();
    if trimmed.is_empty() {
        "site".into()
    } else {
        trimmed
    }
}

/// Entry point for `execute_sample`.
pub fn extract(params: &Json) -> Json {
    let a = Args::new(params);
    let sample = sample_input();
    let using_sample = a.array("samples").is_none();
    let src = if using_sample { Args::new(&sample) } else { a };
    let name = a
        .str("name")
        .or_else(|| src.str("name"))
        .unwrap_or("site")
        .to_string();
    let max_colors = a
        .num("maxColors")
        .map(|n| n.clamp(1.0, MAX_COLORS_LIMIT as f64) as usize)
        .unwrap_or(DEFAULT_MAX_COLORS);
    let vars: BTreeMap<String, String> = src
        .get("variables")
        .and_then(Json::as_object)
        .map(|m| {
            m.iter()
                .filter_map(|(k, v)| v.as_string().map(|s| (k.clone(), s.clone())))
                .collect()
        })
        .unwrap_or_default();
    let all_samples = src.array("samples").cloned().unwrap_or_default();
    let mut notes: Vec<String> = Vec::new();
    if using_sample {
        notes.push("No samples were supplied; used the built-in deterministic sample.".into());
    }
    if all_samples.len() > MAX_SAMPLES {
        notes.push(format!(
            "Sampled the first {} of {} elements to stay within budget.",
            MAX_SAMPLES,
            all_samples.len()
        ));
    }
    let samples = &all_samples[..all_samples.len().min(MAX_SAMPLES)];

    // --- Colors -----------------------------------------------------------
    let mut observations = Vec::new();
    let mut clipped_inputs: Vec<String> = Vec::new();
    for s in samples {
        let weight = s
            .get("weight")
            .and_then(Json::as_number)
            .filter(|w| w.is_finite() && *w > 0.0)
            .unwrap_or(1.0);
        let fields = [
            ("color", false, 1.0),
            ("backgroundColor", true, 2.0),
            ("background-color", true, 2.0),
        ];
        for (key, bg, factor) in fields {
            let Some(raw) = s.get(key).and_then(Json::as_string) else {
                continue;
            };
            let value = resolve_vars(raw, &vars);
            let Some((rgb, clipped)) = parse_color_full(&value) else {
                continue;
            };
            if rgb.a == 0.0 {
                continue;
            }
            if clipped && !clipped_inputs.contains(&value) {
                clipped_inputs.push(value.clone());
            }
            let opaque = Rgba { a: 1.0, ..rgb };
            observations.push(Observation {
                hex: to_hex(opaque),
                rgb: opaque,
                weight: weight * factor * rgb.a,
                bg,
                clipped,
            });
        }
    }
    let fallback = observations.is_empty();
    let mut clusters = if fallback {
        notes.push("No usable colors were found; emitted a neutral default palette.".into());
        FALLBACK_COLORS
            .iter()
            .map(|(role, hex)| {
                let (rgb, _) = parse_color_full(hex).expect("valid fallback color");
                Cluster {
                    rgb,
                    hex: hex.to_string(),
                    weight: 1.0,
                    bg_weight: 0.0,
                    fg_weight: 0.0,
                    clipped: false,
                    role: role.to_string(),
                }
            })
            .collect()
    } else {
        let mut c = cluster(observations);
        assign_roles(&mut c);
        c
    };
    let total_weight: f64 = clusters.iter().map(|c| c.weight).sum();
    let background = clusters
        .iter()
        .find(|c| c.role == "background")
        .map(|c| c.rgb);
    if let Some(bg) = background {
        let before = clusters.len();
        clusters.retain(|c| {
            c.role == "background"
                || c.role == "foreground"
                || contrast_ratio(c.rgb, bg) >= 1.1
                || c.weight / total_weight >= 0.05
        });
        let pruned = before - clusters.len();
        if pruned > 0 {
            notes.push(format!(
                "Pruned {} near-invisible color(s) (contrast < 1.1:1 against the background).",
                pruned
            ));
        }
    }
    if clusters.len() > max_colors {
        notes.push(format!(
            "Capped the palette at {} of {} clusters.",
            max_colors,
            clusters.len()
        ));
        clusters.truncate(max_colors);
    }
    number_support(&mut clusters);
    if !clipped_inputs.is_empty() {
        notes.push(format!(
            "Clipped {} out-of-gamut color(s) to sRGB by reducing OKLCH chroma: {}.",
            clipped_inputs.len(),
            clipped_inputs.join(", ")
        ));
    }
    let bg_rgb = background.unwrap_or(Rgba {
        r: 1.0,
        g: 1.0,
        b: 1.0,
        a: 1.0,
    });
    let scheme = a
        .str("scheme")
        .filter(|s| *s == "dark" || *s == "light")
        .map(str::to_string)
        .unwrap_or_else(|| {
            if rgb_to_oklch(bg_rgb).l < 0.5 {
                "dark".into()
            } else {
                "light".into()
            }
        });

    let colors: Vec<Json> = clusters
        .iter()
        .map(|c| {
            let contrast = contrast_ratio(c.rgb, bg_rgb);
            Json::obj(vec![
                ("role", Json::String(c.role.clone())),
                ("oklch", Json::String(format_oklch(rgb_to_oklch(c.rgb)))),
                ("hex", Json::String(c.hex.clone())),
                (
                    "share",
                    Json::Number(round_to(
                        if total_weight > 0.0 {
                            c.weight / total_weight
                        } else {
                            0.0
                        },
                        3,
                    )),
                ),
                ("contrast", Json::Number(round_to(contrast, 2))),
                ("textSafe", Json::Bool(contrast >= AA_TEXT)),
                ("clipped", Json::Bool(c.clipped)),
            ])
        })
        .collect();
    let palette: Vec<String> = colors
        .iter()
        .map(|c| c["oklch"].as_string().unwrap().clone())
        .collect();

    // --- Typography -------------------------------------------------------
    let mut families: Vec<(String, f64, String)> = Vec::new();
    let mut sizes: Vec<f64> = Vec::new();
    let mut weights: Vec<u32> = Vec::new();
    for s in samples {
        if let Some(raw) = s.get("fontFamily").and_then(Json::as_string) {
            let stack = resolve_vars(raw, &vars);
            if let Some(family) = primary_family(&stack) {
                match families.iter_mut().find(|(f, _, _)| *f == family) {
                    Some((_, n, _)) => *n += 1.0,
                    None => families.push((family, 1.0, stack.clone())),
                }
            }
        }
        if let Some(px) = s
            .get("fontSize")
            .and_then(Json::as_string)
            .and_then(|v| parse_px(&resolve_vars(v, &vars)))
        {
            sizes.push(px);
        }
        if let Some(w) = s
            .get("fontWeight")
            .and_then(Json::as_string)
            .and_then(|w| w.trim().parse::<u32>().ok())
        {
            if !weights.contains(&w) {
                weights.push(w);
            }
        }
    }
    families.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
    weights.sort_unstable();
    if families.is_empty() {
        notes.push("No font families were observed; defaulted to system-ui.".into());
        families.push(("system-ui".into(), 0.0, "system-ui, sans-serif".into()));
    }
    let typography: Vec<String> = families.iter().map(|(f, _, _)| f.clone()).collect();
    let (base, ratio, scale_name, steps) = fit_type_scale(&sizes);

    // --- SKILL.md ---------------------------------------------------------
    let slug = slugify(&name);
    let markup = compile_skill_md(&SkillDoc {
        name: &name,
        slug: &slug,
        scheme: &scheme,
        colors: &colors,
        families: &families,
        weights: &weights,
        base,
        ratio,
        scale_name: &scale_name,
        steps: &steps,
    });
    let blueprint = Json::obj(vec![
        ("name", Json::String(slug.clone())),
        ("version", Json::String("1.0.0".into())),
        ("palette", Json::strings(palette.clone())),
        ("typography", Json::strings(typography.clone())),
        ("markup", Json::String(markup.clone())),
    ]);
    let mut tags = vec![
        "design-system".to_string(),
        "palette".into(),
        "typography".into(),
        scheme.clone(),
    ];
    tags.extend(typography.iter().take(2).map(|f| slugify(f)));
    Json::obj(vec![
        ("name", Json::String(name.clone())),
        ("palette", Json::strings(palette)),
        ("colors", Json::Array(colors)),
        ("typography", Json::strings(typography)),
        (
            "typeScale",
            Json::obj(vec![
                ("base", Json::Number(base)),
                ("ratio", Json::Number(ratio)),
                ("name", Json::String(scale_name)),
                (
                    "steps",
                    Json::Array(steps.into_iter().map(Json::Number).collect()),
                ),
            ]),
        ),
        (
            "weights",
            Json::Array(weights.iter().map(|w| Json::Number(*w as f64)).collect()),
        ),
        ("scheme", Json::String(scheme)),
        ("fallback", Json::Bool(fallback)),
        ("sampled", Json::Number(samples.len() as f64)),
        ("skillFile", Json::String("SKILL.md".into())),
        ("markup", Json::String(markup.clone())),
        ("blueprint", blueprint),
        (
            "vaultEntry",
            Json::obj(vec![
                ("name", Json::String(format!("{}-design-system.md", slug))),
                ("kind", Json::String("skill".into())),
                ("tags", Json::strings(tags)),
                ("body", Json::String(markup)),
            ]),
        ),
        ("notes", Json::strings(notes)),
    ])
}

struct SkillDoc<'a> {
    name: &'a str,
    slug: &'a str,
    scheme: &'a str,
    colors: &'a [Json],
    families: &'a [(String, f64, String)],
    weights: &'a [u32],
    base: f64,
    ratio: f64,
    scale_name: &'a str,
    steps: &'a [f64],
}

fn compile_skill_md(d: &SkillDoc) -> String {
    let mut md = String::new();
    md.push_str(&format!(
        "---\nname: {}-design-system\ndescription: Design system extracted from {} by the OxideFox m02 Skill Extractor. Load it before writing UI for this project.\nversion: 1.0.0\n---\n\n",
        d.slug, d.name
    ));
    md.push_str(&format!("# SKILL — {} design system\n\n", d.name));
    md.push_str(&format!(
        "Color scheme: **{}**. All colors are OKLCH; hex is provided for tooling only.\n\n",
        d.scheme
    ));
    md.push_str("## Palette\n\n| Role | OKLCH | Hex | Share | Contrast vs background |\n|---|---|---|---|---|\n");
    for c in d.colors {
        let role = c["role"].as_string().unwrap();
        let contrast = if role == "background" {
            "—".to_string()
        } else {
            let ratio = c["contrast"].as_number().unwrap();
            format!(
                "{}:1{}",
                fmt_num(ratio, 2),
                if ratio >= AA_TEXT { " (AA text)" } else { "" }
            )
        };
        md.push_str(&format!(
            "| {} | `{}` | `{}` | {}% | {} |\n",
            role,
            c["oklch"].as_string().unwrap(),
            c["hex"].as_string().unwrap(),
            fmt_num(c["share"].as_number().unwrap() * 100.0, 1),
            contrast
        ));
    }
    md.push_str("\n## Typography\n\n");
    for (i, (family, count, stack)) in d.families.iter().enumerate() {
        let label = match i {
            0 => "Primary",
            1 => "Secondary",
            _ => "Also used",
        };
        md.push_str(&format!(
            "- {}: **{}** — `{}` ({} element{})\n",
            label,
            family,
            stack,
            count,
            if *count == 1.0 { "" } else { "s" }
        ));
    }
    if !d.weights.is_empty() {
        let w: Vec<String> = d.weights.iter().map(u32::to_string).collect();
        md.push_str(&format!("- Weights: {}\n", w.join(", ")));
    }
    let steps: Vec<String> = d.steps.iter().map(|s| fmt_num(*s, 2)).collect();
    md.push_str(&format!(
        "- Type scale: base {}px, ratio {} ({}); observed steps: {}px\n",
        fmt_num(d.base, 2),
        fmt_num(d.ratio, 3),
        d.scale_name,
        steps.join(", ")
    ));
    md.push_str("\n## Tokens\n\n```css\n:root {\n");
    for c in d.colors {
        md.push_str(&format!(
            "  --color-{}: {};\n",
            c["role"].as_string().unwrap(),
            c["oklch"].as_string().unwrap()
        ));
    }
    if let Some((_, _, stack)) = d.families.first() {
        md.push_str(&format!("  --font-primary: {};\n", stack));
    }
    md.push_str(&format!("  --text-base: {}px;\n", fmt_num(d.base, 2)));
    md.push_str(&format!("  --text-ratio: {};\n", fmt_num(d.ratio, 3)));
    md.push_str("}\n```\n\n## Usage rules\n\n");
    let find = |role: &str| {
        d.colors
            .iter()
            .find(|c| c["role"].as_string().unwrap() == role)
    };
    if let Some(fg) = find("foreground") {
        let ratio = fg["contrast"].as_number().unwrap();
        md.push_str(&format!(
            "- Body text uses `--color-foreground` on `--color-background` ({}:1, {}).\n",
            fmt_num(ratio, 2),
            if ratio >= AA_TEXT {
                "passes WCAG AA"
            } else {
                "FAILS WCAG AA — fix before shipping"
            }
        ));
    }
    if find("accent").is_some() {
        md.push_str("- Reserve `--color-accent` for interactive and focus states; never for body text blocks.\n");
    }
    md.push_str("- Do not introduce colors outside this palette. Derive tints and shades by changing OKLCH lightness only, keeping chroma and hue.\n");
    md.push_str(
        "- Size text with the type scale: `calc(var(--text-base) * pow(var(--text-ratio), n))`.\n",
    );
    md.push_str("- Use the primary family for UI and body copy; secondary families only where the source uses them.\n");
    md
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    #[test]
    fn reports_slot_identity() {
        let cap = SkillExtractor;
        assert_eq!(cap.id(), "m02");
        assert_eq!(cap.keyboard_shortcut(), "Alt+K (command bar)");
        assert!(cap.target_files().iter().any(|f| f.contains("m02")));
    }

    #[test]
    fn sample_compiles_a_palette_and_skill() {
        let out = extract(&Json::Null);
        let colors = out["colors"].as_array().unwrap();
        assert_eq!(colors[0]["role"], Json::String("background".into()));
        assert_eq!(colors[0]["hex"], Json::String("#09090b".into()));
        assert_eq!(colors[1]["role"], Json::String("foreground".into()));
        assert_eq!(colors[1]["hex"], Json::String("#f4f4f6".into()));
        assert_eq!(colors[2]["role"], Json::String("accent".into()));
        assert_eq!(colors[2]["hex"], Json::String("#ff4f00".into()));
        assert_eq!(out["scheme"], Json::String("dark".into()));
        let markup = out["markup"].as_string().unwrap();
        assert!(markup.contains("# SKILL — oxidefox design system"));
        assert!(markup.contains("--color-accent: oklch(67% 0.222 37.4);"));
        assert_eq!(
            out["typography"].as_array().unwrap()[0],
            Json::String("Inter".into())
        );
        assert_eq!(out["typeScale"]["name"], Json::String("major third".into()));
        assert_eq!(out["typeScale"]["base"], Json::Number(16.0));
    }

    #[test]
    fn near_duplicates_cluster_into_one_color() {
        let out = extract(&Json::Null);
        // #0a0a0c merges into #09090b and #ff5a0d merges into #ff4f00.
        let hexes: Vec<&str> = out["colors"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["hex"].as_string().unwrap().as_str())
            .collect();
        assert!(!hexes.contains(&"#0a0a0c"));
        assert!(!hexes.contains(&"#ff5a0d"));
    }

    #[test]
    fn invisible_colors_are_pruned_and_clips_reported() {
        let out = extract(&Json::Null);
        let hexes = out["colors"].to_string();
        assert!(!hexes.contains("#0b0b0d"));
        let notes = out["notes"].to_string();
        assert!(notes.contains("Pruned 1 near-invisible"));
        assert!(notes.contains("Clipped 1 out-of-gamut color(s)"));
    }

    #[test]
    fn empty_input_falls_back_to_neutral_palette() {
        let out = extract(&Json::parse(r#"{"samples":[]}"#).unwrap());
        assert_eq!(out["fallback"], Json::Bool(true));
        assert_eq!(out["palette"].as_array().unwrap().len(), 3);
        assert_eq!(out["scheme"], Json::String("light".into()));
        assert_eq!(
            out["typography"].as_array().unwrap()[0],
            Json::String("system-ui".into())
        );
    }

    #[test]
    fn css_variables_resolve_with_fallbacks() {
        let mut vars = BTreeMap::new();
        vars.insert("--a".to_string(), "var(--b)".to_string());
        vars.insert("--b".to_string(), "#fff".to_string());
        assert_eq!(resolve_vars("var(--a)", &vars), "#fff");
        assert_eq!(resolve_vars("var(--missing, #000)", &vars), "#000");
        assert_eq!(resolve_vars("1px solid var(--b)", &vars), "1px solid #fff");
    }

    #[test]
    fn type_scale_snaps_to_named_ratios() {
        let (base, ratio, name, _) = fit_type_scale(&[16.0, 16.0, 20.0, 25.0, 31.25]);
        assert_eq!((base, ratio, name.as_str()), (16.0, 1.25, "major third"));
        let (_, ratio, name, _) = fit_type_scale(&[10.0, 17.0, 29.0]);
        assert_eq!(name, "custom");
        assert!(ratio > 1.68 && ratio < 1.72);
        assert_eq!(fit_type_scale(&[]).2, "flat");
        assert_eq!(parse_px("1.5rem"), Some(24.0));
        assert_eq!(parse_px("bogus"), None);
    }

    #[test]
    fn palette_size_is_capped() {
        let samples: Vec<String> = (0..20)
            .map(|i| format!(r#"{{"color":"hsl({}, 80%, 50%)"}}"#, i * 18))
            .collect();
        let params = format!(r#"{{"maxColors":4,"samples":[{}]}}"#, samples.join(","));
        let out = extract(&Json::parse(&params).unwrap());
        assert_eq!(out["palette"].as_array().unwrap().len(), 4);
    }

    #[test]
    fn vault_entry_is_ready_for_m09() {
        let out = extract(&Json::Null);
        assert_eq!(
            out["vaultEntry"]["name"],
            Json::String("oxidefox-design-system.md".into())
        );
        assert_eq!(out["vaultEntry"]["kind"], Json::String("skill".into()));
        assert_eq!(out["blueprint"]["version"], Json::String("1.0.0".into()));
    }
}
