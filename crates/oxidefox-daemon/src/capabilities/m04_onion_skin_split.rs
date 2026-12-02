//! `m04` — Reference ↔ localhost split-view with onion-skin overlay,
//! pixel-diff blend, and alignment rulers.
//!
//! The pure pipeline compares two snapshots (the reference site and the
//! localhost build) and describes the view the UI renders:
//!
//! 1. **Parse** each snapshot (ASCII `rows` + `palette`, RGBA `data`, or
//!    `hex`) with its device pixel ratio.
//! 2. **Normalize** both to CSS pixels (box-filter resampling by `dpr`), crop
//!    them to their common area, and downscale very large pages so the diff
//!    stays in budget.
//! 3. **Diff** every pixel composited over white: a pixel is changed when a
//!    channel differs by more than `threshold`; a transparent pixel on either
//!    side counts as "no change" (ignored).
//! 4. **Summarize** the change percentage, a verdict, connected changed
//!    regions, an 8×8 change grid, and the global layout drift (the shift
//!    within ±8 px that best aligns the two snapshots).
//! 5. **Blend** the onion-skin overlay: `reference × (1 − opacity) +
//!    localhost × opacity`, changed pixels tinted rust; in diff-only mode,
//!    matches fade to a green-tinted gray. The overlay's FNV-1a hash lets
//!    tests pin the exact pixels.
//!
//! Without both snapshots (or with a blocked cross-origin reference) the view
//! degrades to side by side without a diff.

use oxidefox_protocol::Json;

use super::impl_handler;
use crate::color::parse_color;
use crate::params::{round_to, Args};

pub struct OnionSkinSplit;

impl_handler!(
    OnionSkinSplit,
    id = "m04",
    name = "Onion Skin Split",
    summary =
        "Overlay a reference site over localhost with pixel-diff blending and alignment rulers.",
    shortcut = "Alt+O",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m04_onion_skin_split.rs",
        "browser-ui/src/capabilities/m04-onion-skin-split/index.mjs",
        "docs/specs/m04.md",
    ],
    sample = |params: &Json| compare(params)
);

/// Largest accepted snapshot, in device pixels.
pub const MAX_INPUT_PIXELS: usize = 16_777_216;
/// The diff runs on at most this many CSS pixels; larger pages are downscaled.
pub const DIFF_MAX_PIXELS: usize = 1_000_000;
/// The drift search runs on at most this many pixels.
pub const DRIFT_MAX_PIXELS: usize = 16_384;
/// The drift search tries shifts within ±this many (downscaled) pixels.
pub const DRIFT_RADIUS: i64 = 8;
/// Default per-channel tolerance (0–255, about 5 %).
pub const DEFAULT_THRESHOLD: u32 = 12;
/// At most this many changed regions are reported.
pub const MAX_REGIONS: usize = 20;
/// Rust tint for changed pixels (`#c2410c`).
pub const CHANGE: [u32; 3] = [194, 65, 12];
/// Green tint for matching pixels in diff-only mode (`#16a34a`).
pub const MATCH: [u32; 3] = [22, 163, 74];

const MODES: [&str; 4] = ["split", "onion", "diff", "side-by-side"];
const BLENDS: [&str; 2] = ["pixel-diff", "normal"];

/// An RGBA snapshot.
#[derive(Clone, Debug, PartialEq)]
pub struct Image {
    pub width: usize,
    pub height: usize,
    pub dpr: f64,
    pub px: Vec<[u8; 4]>,
}

/// `ceil(a / b)` for `b > 0` (`usize::div_ceil` needs Rust 1.73).
fn ceil_div(a: usize, b: usize) -> usize {
    (a + b - 1) / b
}

fn to_u8(v: f64) -> u8 {
    v.round().clamp(0.0, 255.0) as u8
}

fn rgba_of(color: &str) -> Option<[u8; 4]> {
    let byte = |v: f64| to_u8(v.clamp(0.0, 1.0) * 255.0);
    parse_color(color).map(|c| [byte(c.r), byte(c.g), byte(c.b), byte(c.a)])
}

fn hex_digit(c: u8) -> Option<u8> {
    match c {
        b'0'..=b'9' => Some(c - b'0'),
        b'a'..=b'f' => Some(c - b'a' + 10),
        b'A'..=b'F' => Some(c - b'A' + 10),
        _ => None,
    }
}

/// Parse a snapshot parameter.
pub fn parse_image(raw: &Json, label: &str) -> Result<Image, String> {
    if !matches!(raw, Json::Object(_)) {
        return Err(format!("The {} snapshot is not an object.", label));
    }
    let dpr = match raw.get("dpr") {
        None | Some(Json::Null) => 1.0,
        Some(v) => match v.as_number() {
            Some(d) if d.is_finite() && d > 0.0 && d <= 8.0 => d,
            _ => {
                return Err(format!(
                    "The {} dpr must be a number above 0 and at most 8.",
                    label
                ))
            }
        },
    };
    if let Some(rows) = raw.get("rows").and_then(Json::as_array) {
        let mut palette: Vec<(char, [u8; 4])> = Vec::new();
        if let Some(Json::Object(map)) = raw.get("palette") {
            for (k, v) in map {
                let mut chars = k.chars();
                let (Some(c), None) = (chars.next(), chars.next()) else {
                    return Err(format!(
                        "The {} palette key \"{}\" must be a single character.",
                        label, k
                    ));
                };
                let color = v.as_string().and_then(|s| rgba_of(s)).ok_or_else(|| {
                    format!("The {} palette color for \"{}\" is invalid.", label, k)
                })?;
                palette.push((c, color));
            }
        }
        let mut px = Vec::new();
        let mut width = 0;
        for (y, row) in rows.iter().enumerate() {
            let Some(row) = row.as_string() else {
                return Err(format!("The {} rows must be strings.", label));
            };
            let count = row.chars().count();
            if y == 0 {
                width = count;
            } else if count != width {
                return Err(format!("The {} rows must all have the same length.", label));
            }
            for c in row.chars() {
                let color = palette
                    .iter()
                    .find(|(p, _)| *p == c)
                    .map(|(_, color)| *color)
                    .ok_or_else(|| {
                        format!(
                            "The {} snapshot uses \"{}\", which is not in its palette.",
                            label, c
                        )
                    })?;
                px.push(color);
            }
        }
        if width == 0 || rows.is_empty() {
            return Err(format!("The {} snapshot is empty.", label));
        }
        return Ok(Image {
            width,
            height: rows.len(),
            dpr,
            px,
        });
    }
    let dim = |k: &str| {
        raw.get(k)
            .and_then(Json::as_number)
            .filter(|n| n.is_finite() && *n >= 1.0 && n.fract() == 0.0 && *n <= 1e9)
            .map(|n| n as usize)
    };
    let (Some(width), Some(height)) = (dim("width"), dim("height")) else {
        return Err(format!(
            "The {} snapshot needs rows, or a positive integer width and height.",
            label
        ));
    };
    if width.saturating_mul(height) > MAX_INPUT_PIXELS {
        return Err(format!(
            "The {} snapshot is larger than {} pixels.",
            label, MAX_INPUT_PIXELS
        ));
    }
    let n = width * height;
    let mut px = Vec::with_capacity(n);
    if let Some(data) = raw.get("data").and_then(Json::as_array) {
        if data.len() != n * 4 {
            return Err(format!(
                "The {} data must have width × height × 4 values.",
                label
            ));
        }
        for chunk in data.chunks(4) {
            let mut p = [0u8; 4];
            for (i, v) in chunk.iter().enumerate() {
                match v.as_number() {
                    Some(x) if (0.0..=255.0).contains(&x) && x.fract() == 0.0 => p[i] = x as u8,
                    _ => {
                        return Err(format!(
                            "The {} data values must be integers from 0 to 255.",
                            label
                        ))
                    }
                }
            }
            px.push(p);
        }
    } else if let Some(hex) = raw.get("hex").and_then(Json::as_string) {
        let bytes = hex.as_bytes();
        let per = if bytes.len() == n * 8 {
            8
        } else if bytes.len() == n * 6 {
            6
        } else {
            return Err(format!(
                "The {} hex must have 6 or 8 hex digits per pixel.",
                label
            ));
        };
        for chunk in bytes.chunks(per) {
            let mut p = [0u8, 0, 0, 255];
            for i in 0..per / 2 {
                match (hex_digit(chunk[i * 2]), hex_digit(chunk[i * 2 + 1])) {
                    (Some(h), Some(l)) => p[i] = h * 16 + l,
                    _ => return Err(format!("The {} hex contains a non-hex digit.", label)),
                }
            }
            px.push(p);
        }
    } else {
        return Err(format!(
            "The {} snapshot needs rows, data, or hex pixels.",
            label
        ));
    }
    Ok(Image {
        width,
        height,
        dpr,
        px,
    })
}

/// Box-filter resample to `tw × th`.
pub fn resample(img: &Image, tw: usize, th: usize) -> Image {
    if tw == img.width && th == img.height {
        return img.clone();
    }
    let mut px = Vec::with_capacity(tw * th);
    for ty in 0..th {
        let y0 = ty * img.height / th;
        let y1 = ceil_div((ty + 1) * img.height, th).max(y0 + 1);
        for tx in 0..tw {
            let x0 = tx * img.width / tw;
            let x1 = ceil_div((tx + 1) * img.width, tw).max(x0 + 1);
            let mut sum = [0u64; 4];
            for y in y0..y1 {
                for x in x0..x1 {
                    let p = img.px[y * img.width + x];
                    for c in 0..4 {
                        sum[c] += u64::from(p[c]);
                    }
                }
            }
            let count = ((y1 - y0) * (x1 - x0)) as u64;
            let mut out = [0u8; 4];
            for c in 0..4 {
                out[c] = ((sum[c] + count / 2) / count) as u8;
            }
            px.push(out);
        }
    }
    Image {
        width: tw,
        height: th,
        dpr: img.dpr,
        px,
    }
}

/// Convert device pixels to CSS pixels.
pub fn to_css_pixels(img: &Image) -> Image {
    if img.dpr == 1.0 {
        return img.clone();
    }
    let tw = ((img.width as f64 / img.dpr).round() as usize).max(1);
    let th = ((img.height as f64 / img.dpr).round() as usize).max(1);
    let mut out = resample(img, tw, th);
    out.dpr = 1.0;
    out
}

fn crop(img: &Image, w: usize, h: usize) -> Image {
    if w == img.width && h == img.height {
        return img.clone();
    }
    let mut px = Vec::with_capacity(w * h);
    for y in 0..h {
        px.extend_from_slice(&img.px[y * img.width..y * img.width + w]);
    }
    Image {
        width: w,
        height: h,
        dpr: img.dpr,
        px,
    }
}

fn downscale_factor(pixels: usize, max: usize) -> usize {
    if pixels <= max {
        1
    } else {
        ((pixels as f64 / max as f64).sqrt().ceil() as usize).max(2)
    }
}

fn shrink(img: &Image, k: usize) -> Image {
    if k == 1 {
        img.clone()
    } else {
        resample(img, ceil_div(img.width, k), ceil_div(img.height, k))
    }
}

/// Composite over white.
fn over_white(p: [u8; 4]) -> [u32; 3] {
    let a = u32::from(p[3]);
    let mut out = [0u32; 3];
    for c in 0..3 {
        out[c] = (u32::from(p[c]) * a + 255 * (255 - a) + 127) / 255;
    }
    out
}

/// Per-pixel state: `None` ignored (transparent), `Some(changed)` otherwise.
fn compare_pixel(a: [u8; 4], b: [u8; 4], threshold: u32) -> Option<bool> {
    if a[3] == 0 || b[3] == 0 {
        return None;
    }
    let (ca, cb) = (over_white(a), over_white(b));
    let d = (0..3).map(|c| ca[c].abs_diff(cb[c])).max().unwrap_or(0);
    Some(d > threshold)
}

fn pct(part: u64, whole: u64) -> f64 {
    if whole == 0 {
        0.0
    } else {
        round_to(part as f64 * 100.0 / whole as f64, 2)
    }
}

fn fnv1a_bytes(bytes: &[u8]) -> String {
    let mut hash: u32 = 0x811c_9dc5;
    for b in bytes {
        hash ^= u32::from(*b);
        hash = hash.wrapping_mul(0x0100_0193);
    }
    format!("{:08x}", hash)
}

/// Connected changed regions (8-connectivity), largest first.
fn regions(mask: &[Option<bool>], w: usize, h: usize, k: usize) -> (Vec<Json>, usize) {
    let mut seen = vec![false; mask.len()];
    let mut found: Vec<(usize, usize, usize, usize, usize)> = Vec::new();
    for start in 0..mask.len() {
        if seen[start] || mask[start] != Some(true) {
            continue;
        }
        seen[start] = true;
        let mut stack = vec![start];
        let (mut x0, mut y0, mut x1, mut y1, mut count) = (w, h, 0, 0, 0);
        while let Some(i) = stack.pop() {
            let (x, y) = (i % w, i / w);
            count += 1;
            x0 = x0.min(x);
            y0 = y0.min(y);
            x1 = x1.max(x);
            y1 = y1.max(y);
            for dy in -1i64..=1 {
                for dx in -1i64..=1 {
                    let (nx, ny) = (x as i64 + dx, y as i64 + dy);
                    if nx < 0 || ny < 0 || nx >= w as i64 || ny >= h as i64 {
                        continue;
                    }
                    let j = ny as usize * w + nx as usize;
                    if !seen[j] && mask[j] == Some(true) {
                        seen[j] = true;
                        stack.push(j);
                    }
                }
            }
        }
        found.push((x0, y0, x1, y1, count));
    }
    let total = found.len();
    found.sort_by(|a, b| b.4.cmp(&a.4).then(a.1.cmp(&b.1)).then(a.0.cmp(&b.0)));
    found.truncate(MAX_REGIONS);
    let out = found
        .into_iter()
        .map(|(x0, y0, x1, y1, count)| {
            Json::obj(vec![
                ("x", Json::Number((x0 * k) as f64)),
                ("y", Json::Number((y0 * k) as f64)),
                ("width", Json::Number(((x1 - x0 + 1) * k) as f64)),
                ("height", Json::Number(((y1 - y0 + 1) * k) as f64)),
                ("pixels", Json::Number((count * k * k) as f64)),
            ])
        })
        .collect();
    (out, total)
}

fn grid(mask: &[Option<bool>], w: usize, h: usize) -> Json {
    let (cols, rows) = (w.min(8), h.min(8));
    let mut out = Vec::new();
    for r in 0..rows {
        let mut line = Vec::new();
        for c in 0..cols {
            let (mut changed, mut compared) = (0u64, 0u64);
            for y in r * h / rows..(r + 1) * h / rows {
                for x in c * w / cols..(c + 1) * w / cols {
                    match mask[y * w + x] {
                        Some(true) => {
                            changed += 1;
                            compared += 1;
                        }
                        Some(false) => compared += 1,
                        None => {}
                    }
                }
            }
            line.push(if compared == 0 {
                Json::Null
            } else {
                Json::Number(((changed * 100 + compared / 2) / compared) as f64)
            });
        }
        out.push(Json::Array(line));
    }
    Json::Array(out)
}

/// The shift `(dx, dy)` within ±[`DRIFT_RADIUS`] that best aligns `b` onto
/// `a`, as `(dx, dy, mismatches, compared)` plus the zero-shift counts.
fn best_shift(a: &Image, b: &Image, threshold: u32) -> ((i64, i64, u64, u64), (u64, u64)) {
    let (w, h) = (a.width as i64, a.height as i64);
    let count = |dx: i64, dy: i64| {
        let (mut mism, mut cmp) = (0u64, 0u64);
        for y in 0.max(-dy)..h.min(h - dy) {
            for x in 0.max(-dx)..w.min(w - dx) {
                let pa = a.px[(y * w + x) as usize];
                let pb = b.px[((y + dy) * w + x + dx) as usize];
                match compare_pixel(pa, pb, threshold) {
                    Some(true) => {
                        mism += 1;
                        cmp += 1;
                    }
                    Some(false) => cmp += 1,
                    None => {}
                }
            }
        }
        (mism, cmp)
    };
    let zero = count(0, 0);
    let mut best: (i64, i64, u64, u64) = (0, 0, zero.0, zero.1);
    for dy in -DRIFT_RADIUS..=DRIFT_RADIUS {
        for dx in -DRIFT_RADIUS..=DRIFT_RADIUS {
            if (dx, dy) == (0, 0) {
                continue;
            }
            let (m, c) = count(dx, dy);
            if c == 0 || c * 2 < zero.1 {
                continue;
            }
            // m / c < best.m / best.c, compared exactly.
            let better = u128::from(m) * u128::from(best.3) < u128::from(best.2) * u128::from(c);
            let tie = u128::from(m) * u128::from(best.3) == u128::from(best.2) * u128::from(c);
            let closer = dx.abs() + dy.abs() < best.0.abs() + best.1.abs();
            if better || (tie && closer) {
                best = (dx, dy, m, c);
            }
        }
    }
    (best, zero)
}

/// Map a reference scroll offset onto the localhost pane by scroll fraction.
pub fn sync_scroll(
    top: f64,
    reference_height: f64,
    localhost_height: f64,
    viewport: f64,
) -> (f64, f64) {
    let range = reference_height - viewport;
    let fraction = if range > 0.0 {
        (top / range).clamp(0.0, 1.0)
    } else {
        0.0
    };
    let target = (localhost_height - viewport).max(0.0) * fraction;
    (round_to(fraction, 4), round_to(target, 1))
}

fn size_json(w: usize, h: usize) -> Json {
    Json::obj(vec![
        ("width", Json::Number(w as f64)),
        ("height", Json::Number(h as f64)),
    ])
}

fn image_json(img: &Image) -> Json {
    Json::obj(vec![
        ("width", Json::Number(img.width as f64)),
        ("height", Json::Number(img.height as f64)),
        ("dpr", Json::Number(img.dpr)),
    ])
}

/// Paint `(x, y, w, h, rgba)` rectangles (CSS px) at `scale` device px.
fn paint(
    width: usize,
    height: usize,
    scale: usize,
    rects: &[(usize, usize, usize, usize, [u8; 4])],
) -> Image {
    let (w, h) = (width * scale, height * scale);
    let mut px = vec![[0u8; 4]; w * h];
    for &(x, y, rw, rh, color) in rects {
        for yy in y * scale..((y + rh) * scale).min(h) {
            for xx in x * scale..((x + rw) * scale).min(w) {
                px[yy * w + xx] = color;
            }
        }
    }
    Image {
        width: w,
        height: h,
        dpr: scale as f64,
        px,
    }
}

/// The built-in pair: a 96×64 reference and a 2× localhost build in which
/// the button moved 2 px (and changed shade) and a text line was added.
pub fn sample_images() -> (Image, Image) {
    const BG: [u8; 4] = [9, 9, 11, 255];
    const SURFACE: [u8; 4] = [24, 24, 27, 255];
    const TEXT: [u8; 4] = [244, 244, 246, 255];
    const CLEAR: [u8; 4] = [0, 0, 0, 0];
    let reference = paint(
        96,
        64,
        1,
        &[
            (0, 0, 96, 64, BG),
            (0, 0, 96, 10, SURFACE),
            (8, 3, 40, 4, TEXT),
            (8, 20, 24, 8, [255, 79, 0, 255]),
            (40, 20, 48, 36, SURFACE),
            (80, 58, 16, 6, CLEAR),
        ],
    );
    let localhost = paint(
        96,
        64,
        2,
        &[
            (0, 0, 96, 64, BG),
            (0, 0, 96, 10, SURFACE),
            (8, 3, 40, 4, TEXT),
            (10, 20, 24, 8, [255, 90, 20, 255]),
            (40, 20, 48, 36, SURFACE),
            (44, 24, 30, 2, TEXT),
            (80, 58, 16, 6, CLEAR),
        ],
    );
    (reference, localhost)
}

/// Entry point for `execute_sample`.
pub fn compare(params: &Json) -> Json {
    let a = Args::new(params);
    let mut warnings: Vec<String> = Vec::new();
    let mut mode = a
        .get("mode")
        .and_then(Json::as_string)
        .cloned()
        .unwrap_or_else(|| "split".into());
    if !MODES.contains(&mode.as_str()) {
        warnings.push(format!(
            "Unknown mode \"{}\"; expected split, onion, diff, or side-by-side.",
            mode
        ));
        mode = "split".into();
    }
    let mut blend = a
        .get("blend")
        .and_then(Json::as_string)
        .cloned()
        .unwrap_or_else(|| "pixel-diff".into());
    if !BLENDS.contains(&blend.as_str()) {
        warnings.push(format!(
            "Unknown blend \"{}\"; expected pixel-diff or normal.",
            blend
        ));
        blend = "pixel-diff".into();
    }
    let opacity = round_to(a.num("opacity").unwrap_or(0.5).clamp(0.0, 1.0), 2);
    let threshold = a
        .num("threshold")
        .map(|t| t.clamp(0.0, 255.0).floor() as u32)
        .unwrap_or(DEFAULT_THRESHOLD);
    let rulers = a.bool("rulers").unwrap_or(true);
    let sync = a.bool("sync").unwrap_or(true);
    let text = |k: &str, d: &str| {
        a.get(k)
            .and_then(Json::as_string)
            .cloned()
            .unwrap_or_else(|| d.to_string())
    };
    let reference_url = text("reference", "about:blank");
    let localhost_url = text("localhost", "http://localhost:3000");

    // Snapshots: both given, or the built-in pair when neither is.
    let (ref_raw, loc_raw) = (a.get("referenceImage"), a.get("localhostImage"));
    let images: Result<(Image, Image), String> = if a.bool("referenceBlocked") == Some(true) {
        Err("The reference snapshot is blocked (cross-origin); showing the panes side by side without a diff.".into())
    } else {
        match (ref_raw, loc_raw) {
            (None, None) => Ok(sample_images()),
            (Some(r), Some(l)) => {
                parse_image(r, "reference").and_then(|r| Ok((r, parse_image(l, "localhost")?)))
            }
            _ => {
                Err("Both snapshots are needed for a diff; showing the panes side by side.".into())
            }
        }
    };

    let scroll = a.get("scroll").map(|s| {
        let n = |k: &str| {
            s.get(k)
                .and_then(Json::as_number)
                .filter(|v| v.is_finite())
                .unwrap_or(0.0)
        };
        let (fraction, target) = sync_scroll(
            n("top"),
            n("referenceHeight"),
            n("localhostHeight"),
            n("viewportHeight"),
        );
        Json::obj(vec![
            ("enabled", Json::Bool(sync)),
            ("fraction", Json::Number(fraction)),
            (
                "localhostTop",
                if sync {
                    Json::Number(target)
                } else {
                    Json::Null
                },
            ),
        ])
    });

    let palette = Json::obj(vec![
        ("change", Json::String("#c2410c".into())),
        ("match", Json::String("#16a34a".into())),
    ]);
    let base = |mode: &str, degraded: bool, warnings: Vec<String>| {
        vec![
            ("mode", Json::String(mode.to_string())),
            ("blend", Json::String(blend.clone())),
            ("rulers", Json::Bool(rulers)),
            ("reference", Json::String(reference_url.clone())),
            ("localhost", Json::String(localhost_url.clone())),
            ("opacity", Json::Number(opacity)),
            ("sync", Json::Bool(sync)),
            ("degraded", Json::Bool(degraded)),
            ("palette", palette.clone()),
            ("scroll", scroll.clone().unwrap_or(Json::Null)),
            ("warnings", Json::strings(warnings)),
        ]
    };

    let (reference, localhost) = match images {
        Ok(pair) => pair,
        Err(reason) => {
            warnings.push(reason);
            let mut fields = base("side-by-side", true, warnings);
            fields.push(("viewport", Json::Null));
            fields.push(("diff", Json::Null));
            fields.push(("drift", Json::Null));
            fields.push(("ruler", Json::Null));
            return Json::obj(fields);
        }
    };

    let (ra, la) = (to_css_pixels(&reference), to_css_pixels(&localhost));
    let (cw, ch) = (ra.width.min(la.width), ra.height.min(la.height));
    if (ra.width, ra.height) != (la.width, la.height) {
        warnings.push(format!(
            "The snapshots differ in size ({}×{} vs {}×{} CSS px); compared the common {}×{} area.",
            ra.width, ra.height, la.width, la.height, cw, ch
        ));
    }
    let (ra, la) = (crop(&ra, cw, ch), crop(&la, cw, ch));
    let k = downscale_factor(cw * ch, DIFF_MAX_PIXELS);
    if k > 1 {
        warnings.push(format!(
            "The page is large; the diff was downscaled {}× to stay within budget.",
            k
        ));
    }
    let (da, db) = (shrink(&ra, k), shrink(&la, k));
    let (w, h) = (da.width, da.height);
    let mask: Vec<Option<bool>> = da
        .px
        .iter()
        .zip(&db.px)
        .map(|(p, q)| compare_pixel(*p, *q, threshold))
        .collect();
    let changed = mask.iter().filter(|m| **m == Some(true)).count() as u64;
    let ignored = mask.iter().filter(|m| m.is_none()).count() as u64;
    let compared = mask.len() as u64 - ignored;
    let percentage = pct(changed, compared);
    let verdict = if compared == 0 {
        "empty"
    } else if changed == 0 {
        "identical"
    } else if percentage < 1.0 {
        "minor"
    } else if percentage < 10.0 {
        "drift"
    } else {
        "major"
    };
    let (region_list, region_total) = regions(&mask, w, h, k);

    // Overlay pixels.
    let o8 = u32::from(to_u8(opacity * 255.0));
    let mut overlay = Vec::with_capacity(mask.len() * 3);
    for i in 0..mask.len() {
        let (ca, cb) = (over_white(da.px[i]), over_white(db.px[i]));
        let mixed: [u32; 3] =
            std::array::from_fn(|c| (ca[c] * (255 - o8) + cb[c] * o8 + 127) / 255);
        let out: [u32; 3] = match (mode.as_str(), mask[i]) {
            ("diff", Some(true)) => CHANGE,
            ("diff", Some(false)) => {
                let gray = (ca[0] * 54 + ca[1] * 183 + ca[2] * 19) >> 8;
                let light = (gray + 255 * 3 + 2) / 4;
                std::array::from_fn(|c| (3 * light + MATCH[c] + 2) / 4)
            }
            (_, Some(true)) if blend == "pixel-diff" => {
                std::array::from_fn(|c| (mixed[c] + CHANGE[c] + 1) / 2)
            }
            _ => mixed,
        };
        overlay.extend(out.iter().map(|v| *v as u8));
    }

    // Drift on a small copy.
    let kd = downscale_factor(cw * ch, DRIFT_MAX_PIXELS);
    let (sa, sb) = (shrink(&ra, kd), shrink(&la, kd));
    let ((dx, dy, m, c), (m0, c0)) = best_shift(&sa, &sb, threshold);
    // A global offset is reported only when it at least halves the mismatch
    // rate; a single moved element must not read as page-wide drift.
    let detected =
        (dx, dy) != (0, 0) && u128::from(m) * u128::from(c0) * 2 <= u128::from(m0) * u128::from(c);
    let (m, c) = if detected { (m, c) } else { (m0, c0) };
    let (sdx, sdy) = if detected {
        (dx * kd as i64, dy * kd as i64)
    } else {
        (0, 0)
    };
    let drift = Json::obj(vec![
        ("detected", Json::Bool(detected)),
        ("resolution", Json::Number(kd as f64)),
        ("dx", Json::Number(sdx as f64)),
        ("dy", Json::Number(sdy as f64)),
        ("mismatchAtZero", Json::Number(pct(m0, c0))),
        ("mismatchAtBest", Json::Number(pct(m, c))),
        (
            "summary",
            Json::String(if detected {
                format!(
                    "The localhost content is offset by ({}, {}) px from the reference.",
                    sdx, sdy
                )
            } else {
                "No global offset: the snapshots are best aligned as they are.".into()
            }),
        ),
    ]);

    let diff = Json::obj(vec![
        ("changedPixels", Json::Number(changed as f64)),
        ("comparedPixels", Json::Number(compared as f64)),
        ("ignoredPixels", Json::Number(ignored as f64)),
        ("percentage", Json::Number(percentage)),
        (
            "match",
            Json::Number(if compared == 0 {
                0.0
            } else {
                round_to(100.0 - percentage, 2)
            }),
        ),
        ("verdict", Json::String(verdict.into())),
        ("threshold", Json::Number(f64::from(threshold))),
        ("regions", Json::Array(region_list)),
        ("regionCount", Json::Number(region_total as f64)),
        ("grid", grid(&mask, w, h)),
        ("overlayHash", Json::String(fnv1a_bytes(&overlay))),
    ]);
    let viewport = Json::obj(vec![
        ("reference", image_json(&reference)),
        ("localhost", image_json(&localhost)),
        ("compared", size_json(cw, ch)),
        ("downscale", Json::Number(k as f64)),
    ]);
    let ruler = if rulers {
        Json::obj(vec![
            (
                "origin",
                Json::Array(vec![Json::Number(0.0), Json::Number(0.0)]),
            ),
            ("unit", Json::String("css-px".into())),
            ("minor", Json::Number(10.0)),
            ("major", Json::Number(100.0)),
            ("width", Json::Number(cw as f64)),
            ("height", Json::Number(ch as f64)),
        ])
    } else {
        Json::Null
    };
    let mut fields = base(&mode, false, warnings);
    fields.push(("viewport", viewport));
    fields.push(("diff", diff));
    fields.push(("drift", drift));
    fields.push(("ruler", ruler));
    Json::obj(fields)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    fn run(src: &str) -> Json {
        compare(&Json::parse(src).unwrap())
    }

    #[test]
    fn reports_slot_identity() {
        let cap = OnionSkinSplit;
        assert_eq!(cap.id(), "m04");
    }

    #[test]
    fn sample_enables_rulers() {
        let cap = OnionSkinSplit;
        let out = cap.execute_sample(&Json::Null);
        assert_eq!(out.get("rulers").unwrap().as_bool(), Some(true));
        assert_eq!(out["mode"], Json::String("split".into()));
        assert_eq!(out["blend"], Json::String("pixel-diff".into()));
        assert_eq!(out["opacity"], Json::Number(0.5));
        assert_eq!(out["reference"], Json::String("about:blank".into()));
        assert_eq!(
            out["localhost"],
            Json::String("http://localhost:3000".into())
        );
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = OnionSkinSplit;
        assert!(cap.target_files().iter().any(|f| f.contains("m04")));
    }

    #[test]
    fn sample_diff_math_is_exact() {
        let out = compare(&Json::Null);
        let d = &out["diff"];
        // The button moved 2 px and changed shade (the union of both boxes,
        // 26 × 8 px) and a 30 × 2 text line was added.
        assert_eq!(d["changedPixels"], Json::Number(268.0));
        assert_eq!(d["ignoredPixels"], Json::Number(96.0));
        assert_eq!(d["comparedPixels"], Json::Number(6048.0));
        assert_eq!(d["percentage"], Json::Number(4.43));
        assert_eq!(d["match"], Json::Number(95.57));
        assert_eq!(d["verdict"], Json::String("drift".into()));
        let regions = d["regions"].as_array().unwrap();
        assert_eq!(
            regions[0].to_string(),
            r#"{"height":8,"pixels":208,"width":26,"x":8,"y":20}"#
        );
        assert_eq!(
            regions[1].to_string(),
            r#"{"height":2,"pixels":60,"width":30,"x":44,"y":24}"#
        );
        assert_eq!(regions.len(), 2);
        assert_eq!(out["viewport"]["localhost"]["dpr"], Json::Number(2.0));
        assert_eq!(out["drift"]["detected"], Json::Bool(false));
    }

    #[test]
    fn percentage_math_and_transparency() {
        let out = run(
            r##"{"referenceImage":{"rows":["aaaa","aaaa"],"palette":{"a":"#000"}},
                 "localhostImage":{"rows":["abaa","a  a"],"palette":{"a":"#000","b":"#fff"," ":"transparent"}}}"##,
        );
        let d = &out["diff"];
        assert_eq!(d["changedPixels"], Json::Number(1.0));
        assert_eq!(d["ignoredPixels"], Json::Number(2.0));
        assert_eq!(d["percentage"], Json::Number(16.67));
        let same = run(
            r##"{"referenceImage":{"rows":["ab"],"palette":{"a":"#000","b":"#808080"}},
                 "localhostImage":{"rows":["ab"],"palette":{"a":"#0a0a0a","b":"#888"}},"threshold":10}"##,
        );
        assert_eq!(same["diff"]["verdict"], Json::String("identical".into()));
        let strict = run(
            r##"{"referenceImage":{"rows":["ab"],"palette":{"a":"#000","b":"#808080"}},
                 "localhostImage":{"rows":["ab"],"palette":{"a":"#0a0a0a","b":"#888"}},"threshold":0}"##,
        );
        assert_eq!(strict["diff"]["percentage"], Json::Number(100.0));
    }

    #[test]
    fn dpr_and_viewport_are_normalized() {
        let img = Image {
            width: 4,
            height: 2,
            dpr: 2.0,
            px: vec![
                [0, 0, 0, 255],
                [255, 255, 255, 255],
                [10, 10, 10, 255],
                [10, 10, 10, 255],
            ]
            .into_iter()
            .cycle()
            .take(8)
            .collect(),
        };
        let css = to_css_pixels(&img);
        assert_eq!((css.width, css.height), (2, 1));
        assert_eq!(css.px[0], [128, 128, 128, 255]);
        let out = run(
            r##"{"referenceImage":{"rows":["aaa","aaa"],"palette":{"a":"#000"}},
                 "localhostImage":{"rows":["aaaa","aaaa","aaaa","aaaa"],"palette":{"a":"#000"},"dpr":2}}"##,
        );
        assert_eq!(
            out["viewport"]["compared"].to_string(),
            r#"{"height":2,"width":2}"#
        );
        assert!(out["warnings"].as_array().unwrap()[0]
            .as_string()
            .unwrap()
            .contains("differ in size"));
    }

    #[test]
    fn drift_detects_a_global_offset() {
        let mut rows_a = Vec::new();
        let mut rows_b = Vec::new();
        for y in 0..24 {
            let line: String = (0..24)
                .map(|x| if (x / 3 + y / 4) % 2 == 0 { 'a' } else { 'b' })
                .collect();
            let shifted: String = (0..24)
                .map(|x: i32| {
                    let (sx, sy) = (x - 3, y - 1);
                    if sx < 0 || sy < 0 || ((sx / 3 + sy / 4) % 2 == 0) {
                        'a'
                    } else {
                        'b'
                    }
                })
                .collect();
            rows_a.push(Json::String(line));
            rows_b.push(Json::String(shifted));
        }
        let palette = Json::parse(r##"{"a":"#000","b":"#fff"}"##).unwrap();
        let params = Json::obj(vec![
            (
                "referenceImage",
                Json::obj(vec![
                    ("rows", Json::Array(rows_a)),
                    ("palette", palette.clone()),
                ]),
            ),
            (
                "localhostImage",
                Json::obj(vec![("rows", Json::Array(rows_b)), ("palette", palette)]),
            ),
        ]);
        let out = compare(&params);
        assert_eq!(out["drift"]["detected"], Json::Bool(true));
        assert_eq!(out["drift"]["dx"], Json::Number(3.0));
        assert_eq!(out["drift"]["dy"], Json::Number(1.0));
        assert_eq!(out["drift"]["mismatchAtBest"], Json::Number(0.0));
    }

    #[test]
    fn degrades_without_both_snapshots() {
        let blocked = run(r#"{"referenceBlocked":true}"#);
        assert_eq!(blocked["mode"], Json::String("side-by-side".into()));
        assert_eq!(blocked["degraded"], Json::Bool(true));
        assert_eq!(blocked["diff"], Json::Null);
        let one = run(r#"{"localhostImage":{"rows":["a"],"palette":{"a":"red"}}}"#);
        assert_eq!(one["degraded"], Json::Bool(true));
        for bad in [
            r#"{"rows":["ab","a"],"palette":{"a":"red","b":"blue"}}"#,
            r#"{"rows":["x"],"palette":{"a":"red"}}"#,
            r#"{"rows":["a"],"palette":{"ab":"red"}}"#,
            r#"{"width":2,"height":1,"data":[0,0,0,255]}"#,
            r#"{"width":1,"height":1,"data":[0,0,0,256]}"#,
            r#"{"width":1,"height":1,"hex":"zzzzzz"}"#,
            r#"{"width":1.5,"height":1,"hex":"000000"}"#,
            r#"{"width":1,"height":1,"hex":"000000","dpr":0}"#,
            r#"{"width":1,"height":1}"#,
        ] {
            let out = compare(
                &Json::parse(&format!(
                    r#"{{"referenceImage":{bad},"localhostImage":{bad}}}"#
                ))
                .unwrap(),
            );
            assert_eq!(out["degraded"], Json::Bool(true), "{bad}");
        }
    }

    #[test]
    fn scroll_sync_maps_by_fraction() {
        assert_eq!(sync_scroll(500.0, 2000.0, 3000.0, 1000.0), (0.5, 1000.0));
        assert_eq!(sync_scroll(5000.0, 2000.0, 3000.0, 1000.0), (1.0, 2000.0));
        assert_eq!(sync_scroll(10.0, 500.0, 3000.0, 1000.0), (0.0, 0.0));
        let out = run(
            r#"{"scroll":{"top":250,"referenceHeight":1500,"localhostHeight":1800,"viewportHeight":1000},"sync":false}"#,
        );
        assert_eq!(out["scroll"]["localhostTop"], Json::Null);
        assert_eq!(out["scroll"]["fraction"], Json::Number(0.5));
    }

    #[test]
    fn overlay_depends_on_mode_and_opacity() {
        let hash = |p: &str| run(p)["diff"]["overlayHash"].as_string().unwrap().clone();
        let a = hash(r#"{"mode":"onion","opacity":0.25}"#);
        let b = hash(r#"{"mode":"onion","opacity":0.75}"#);
        let c = hash(r#"{"mode":"diff"}"#);
        let d = hash(r#"{"blend":"normal"}"#);
        assert!(a != b && b != c && a != c && d != hash("{}"));
        assert_eq!(hash(r#"{"mode":"split"}"#), hash("{}"));
    }
}
