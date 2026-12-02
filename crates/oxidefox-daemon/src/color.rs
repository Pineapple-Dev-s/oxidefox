//! Dependency-free color science shared by the capability slots.
//!
//! - CSS color parsing (`#rgb[a]`, `#rrggbb[aa]`, `rgb[a]()`, `hsl[a]()`,
//!   `oklch()`, and the common named colors).
//! - sRGB ↔ linear sRGB ↔ OKLab ↔ OKLCH (Björn Ottosson's OKLab, 2020).
//! - Gamut mapping by chroma reduction at constant lightness and hue.
//! - WCAG 2.x relative luminance and contrast ratio.
//!
//! The UI twin lives in `browser-ui/src/core/color.mjs`; both produce
//! identical strings for identical input (same matrices, same rounding).

use crate::params::fmt_num;

/// An sRGB color with channels in `0.0..=1.0` (gamma-encoded) and alpha.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rgba {
    pub r: f64,
    pub g: f64,
    pub b: f64,
    pub a: f64,
}

/// An OKLCH color: lightness `0..=1`, chroma `>= 0`, hue in degrees `0..360`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Oklch {
    pub l: f64,
    pub c: f64,
    pub h: f64,
    pub alpha: f64,
}

const NAMED: [(&str, &str); 24] = [
    ("black", "#000000"),
    ("white", "#ffffff"),
    ("red", "#ff0000"),
    ("green", "#008000"),
    ("blue", "#0000ff"),
    ("yellow", "#ffff00"),
    ("orange", "#ffa500"),
    ("purple", "#800080"),
    ("gray", "#808080"),
    ("grey", "#808080"),
    ("silver", "#c0c0c0"),
    ("maroon", "#800000"),
    ("navy", "#000080"),
    ("teal", "#008080"),
    ("olive", "#808000"),
    ("lime", "#00ff00"),
    ("aqua", "#00ffff"),
    ("cyan", "#00ffff"),
    ("fuchsia", "#ff00ff"),
    ("magenta", "#ff00ff"),
    ("rebeccapurple", "#663399"),
    ("indigo", "#4b0082"),
    ("violet", "#ee82ee"),
    ("pink", "#ffc0cb"),
];

/// Parse a CSS color. Returns `None` for unsupported or malformed input
/// (including `currentColor`, `inherit`, and `var(...)`).
pub fn parse_color(input: &str) -> Option<Rgba> {
    parse_color_full(input).map(|(rgb, _)| rgb)
}

/// Parse a CSS color and report whether it had to be gamut-clipped (only
/// `oklch()` input can fall outside sRGB).
pub fn parse_color_full(input: &str) -> Option<(Rgba, bool)> {
    let s = input.trim().to_ascii_lowercase();
    if s == "transparent" {
        return Some((
            Rgba {
                r: 0.0,
                g: 0.0,
                b: 0.0,
                a: 0.0,
            },
            false,
        ));
    }
    if let Some((_, hex)) = NAMED.iter().find(|(name, _)| *name == s) {
        return parse_hex(hex).map(|c| (c, false));
    }
    if s.starts_with('#') {
        return parse_hex(&s).map(|c| (c, false));
    }
    let open = s.find('(')?;
    if !s.ends_with(')') {
        return None;
    }
    let func = &s[..open];
    let body = &s[open + 1..s.len() - 1];
    let (channels, alpha) = split_channels(body)?;
    let alpha = match alpha {
        Some(a) => parse_alpha(&a)?,
        None => 1.0,
    };
    match func {
        "rgb" | "rgba" => {
            if channels.len() != 3 {
                return None;
            }
            let mut out = [0.0; 3];
            for (i, c) in channels.iter().enumerate() {
                out[i] = if let Some(p) = c.strip_suffix('%') {
                    p.parse::<f64>().ok()? / 100.0
                } else {
                    c.parse::<f64>().ok()? / 255.0
                }
                .clamp(0.0, 1.0);
            }
            Some((
                Rgba {
                    r: out[0],
                    g: out[1],
                    b: out[2],
                    a: alpha,
                },
                false,
            ))
        }
        "hsl" | "hsla" => {
            if channels.len() != 3 {
                return None;
            }
            let h = channels[0].trim_end_matches("deg").parse::<f64>().ok()?;
            let sat = channels[1].trim_end_matches('%').parse::<f64>().ok()? / 100.0;
            let light = channels[2].trim_end_matches('%').parse::<f64>().ok()? / 100.0;
            let (r, g, b) = hsl_to_rgb(h, sat.clamp(0.0, 1.0), light.clamp(0.0, 1.0));
            Some((Rgba { r, g, b, a: alpha }, false))
        }
        "oklch" => {
            if channels.len() != 3 {
                return None;
            }
            let l = if let Some(p) = channels[0].strip_suffix('%') {
                p.parse::<f64>().ok()? / 100.0
            } else {
                channels[0].parse::<f64>().ok()?
            };
            let c = channels[1].parse::<f64>().ok()?;
            let h = channels[2].trim_end_matches("deg").parse::<f64>().ok()?;
            Some(oklch_to_rgb_clipped(Oklch { l, c, h, alpha }))
        }
        _ => None,
    }
}

/// Split `a, b, c[, d]` or `a b c [/ d]` into channel tokens and an alpha.
fn split_channels(body: &str) -> Option<(Vec<String>, Option<String>)> {
    let (main, slash_alpha) = match body.split_once('/') {
        Some((m, a)) => (m, Some(a.trim().to_string())),
        None => (body, None),
    };
    let tokens: Vec<String> = if main.contains(',') {
        main.split(',').map(|t| t.trim().to_string()).collect()
    } else {
        main.split_whitespace().map(str::to_string).collect()
    };
    if tokens.iter().any(|t| t.is_empty()) {
        return None;
    }
    match (tokens.len(), slash_alpha) {
        (3, alpha) => Some((tokens, alpha)),
        (4, None) => Some((tokens[..3].to_vec(), Some(tokens[3].clone()))),
        _ => None,
    }
}

fn parse_alpha(token: &str) -> Option<f64> {
    let v = if let Some(p) = token.strip_suffix('%') {
        p.parse::<f64>().ok()? / 100.0
    } else {
        token.parse::<f64>().ok()?
    };
    Some(v.clamp(0.0, 1.0))
}

fn parse_hex(s: &str) -> Option<Rgba> {
    let hex = s.strip_prefix('#')?;
    if !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let expand = |c: char| -> Option<f64> {
        let v = c.to_digit(16)? as f64;
        Some((v * 16.0 + v) / 255.0)
    };
    let pair = |i: usize| -> Option<f64> {
        Some(u8::from_str_radix(&hex[i..i + 2], 16).ok()? as f64 / 255.0)
    };
    let chars: Vec<char> = hex.chars().collect();
    match hex.len() {
        3 | 4 => Some(Rgba {
            r: expand(chars[0])?,
            g: expand(chars[1])?,
            b: expand(chars[2])?,
            a: if hex.len() == 4 {
                expand(chars[3])?
            } else {
                1.0
            },
        }),
        6 | 8 => Some(Rgba {
            r: pair(0)?,
            g: pair(2)?,
            b: pair(4)?,
            a: if hex.len() == 8 { pair(6)? } else { 1.0 },
        }),
        _ => None,
    }
}

fn hsl_to_rgb(h: f64, s: f64, l: f64) -> (f64, f64, f64) {
    let h = h.rem_euclid(360.0);
    let c = (1.0 - (2.0 * l - 1.0).abs()) * s;
    let x = c * (1.0 - ((h / 60.0).rem_euclid(2.0) - 1.0).abs());
    let m = l - c / 2.0;
    let (r, g, b) = match (h / 60.0) as u32 {
        0 => (c, x, 0.0),
        1 => (x, c, 0.0),
        2 => (0.0, c, x),
        3 => (0.0, x, c),
        4 => (x, 0.0, c),
        _ => (c, 0.0, x),
    };
    (r + m, g + m, b + m)
}

/// sRGB transfer function: gamma-encoded → linear.
pub fn srgb_to_linear(v: f64) -> f64 {
    if v <= 0.04045 {
        v / 12.92
    } else {
        ((v + 0.055) / 1.055).powf(2.4)
    }
}

/// sRGB transfer function: linear → gamma-encoded.
pub fn linear_to_srgb(v: f64) -> f64 {
    if v <= 0.003_130_8 {
        v * 12.92
    } else {
        1.055 * v.powf(1.0 / 2.4) - 0.055
    }
}

/// sRGB → OKLab `(L, a, b)`.
pub fn rgb_to_oklab(c: Rgba) -> (f64, f64, f64) {
    let r = srgb_to_linear(c.r);
    let g = srgb_to_linear(c.g);
    let b = srgb_to_linear(c.b);
    let l = (0.412_221_470_8 * r + 0.536_332_536_3 * g + 0.051_445_992_9 * b).cbrt();
    let m = (0.211_903_498_2 * r + 0.680_699_545_1 * g + 0.107_396_956_6 * b).cbrt();
    let s = (0.088_302_461_9 * r + 0.281_718_837_6 * g + 0.629_978_700_5 * b).cbrt();
    (
        0.210_454_255_3 * l + 0.793_617_785_0 * m - 0.004_072_046_8 * s,
        1.977_998_495_1 * l - 2.428_592_205_0 * m + 0.450_593_709_9 * s,
        0.025_904_037_1 * l + 0.782_771_766_2 * m - 0.808_675_766_0 * s,
    )
}

/// OKLab → *unclamped* sRGB channels (may fall outside `0..=1`).
pub fn oklab_to_rgb_unclamped(lab: (f64, f64, f64)) -> (f64, f64, f64) {
    let (big_l, a, b) = lab;
    let l = (big_l + 0.396_337_777_4 * a + 0.215_803_757_3 * b).powi(3);
    let m = (big_l - 0.105_561_345_8 * a - 0.063_854_172_8 * b).powi(3);
    let s = (big_l - 0.089_484_177_5 * a - 1.291_485_548_0 * b).powi(3);
    let r = 4.076_741_662_1 * l - 3.307_711_591_3 * m + 0.230_969_929_2 * s;
    let g = -1.268_438_004_6 * l + 2.609_757_401_1 * m - 0.341_319_396_5 * s;
    let bl = -0.004_196_086_3 * l - 0.703_418_614_7 * m + 1.707_614_701_0 * s;
    (linear_to_srgb(r), linear_to_srgb(g), linear_to_srgb(bl))
}

/// sRGB → OKLCH. Achromatic colors (chroma below `0.0001`) get hue `0`.
pub fn rgb_to_oklch(c: Rgba) -> Oklch {
    let (l, a, b) = rgb_to_oklab(c);
    let chroma = (a * a + b * b).sqrt();
    let hue = if chroma < 1e-4 {
        0.0
    } else {
        b.atan2(a).to_degrees().rem_euclid(360.0)
    };
    Oklch {
        l,
        c: if chroma < 1e-4 { 0.0 } else { chroma },
        h: hue,
        alpha: c.a,
    }
}

fn oklch_to_lab(c: Oklch) -> (f64, f64, f64) {
    let rad = c.h.to_radians();
    (c.l, c.c * rad.cos(), c.c * rad.sin())
}

fn in_gamut(rgb: (f64, f64, f64)) -> bool {
    const EPS: f64 = 1e-6;
    [rgb.0, rgb.1, rgb.2]
        .iter()
        .all(|v| *v >= -EPS && *v <= 1.0 + EPS)
}

/// OKLCH → sRGB, reducing chroma (binary search, 24 steps) at constant
/// lightness and hue until the color fits the sRGB gamut. Returns the color
/// and whether it was clipped.
pub fn oklch_to_rgb_clipped(c: Oklch) -> (Rgba, bool) {
    let l = c.l.clamp(0.0, 1.0);
    let target = Oklch { l, ..c };
    let direct = oklab_to_rgb_unclamped(oklch_to_lab(target));
    let (rgb, clipped) = if in_gamut(direct) {
        (direct, false)
    } else {
        let (mut lo, mut hi) = (0.0, c.c.max(0.0));
        for _ in 0..24 {
            let mid = (lo + hi) / 2.0;
            if in_gamut(oklab_to_rgb_unclamped(oklch_to_lab(Oklch {
                c: mid,
                ..target
            }))) {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        (
            oklab_to_rgb_unclamped(oklch_to_lab(Oklch { c: lo, ..target })),
            true,
        )
    };
    (
        Rgba {
            r: rgb.0.clamp(0.0, 1.0),
            g: rgb.1.clamp(0.0, 1.0),
            b: rgb.2.clamp(0.0, 1.0),
            a: c.alpha,
        },
        clipped,
    )
}

/// Format as `oklch(L% C H)` (+ ` / A` when translucent): lightness with one
/// decimal, chroma with three, hue with one, alpha with two.
pub fn format_oklch(c: Oklch) -> String {
    let base = format!(
        "oklch({}% {} {}",
        fmt_num(c.l * 100.0, 1),
        fmt_num(c.c, 3),
        fmt_num(c.h, 1)
    );
    if c.alpha < 1.0 {
        format!("{} / {})", base, fmt_num(c.alpha, 2))
    } else {
        format!("{})", base)
    }
}

/// Format as lowercase `#rrggbb` (or `#rrggbbaa` when translucent).
pub fn to_hex(c: Rgba) -> String {
    let byte = |v: f64| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
    if c.a < 1.0 {
        format!(
            "#{:02x}{:02x}{:02x}{:02x}",
            byte(c.r),
            byte(c.g),
            byte(c.b),
            byte(c.a)
        )
    } else {
        format!("#{:02x}{:02x}{:02x}", byte(c.r), byte(c.g), byte(c.b))
    }
}

/// WCAG 2.x relative luminance.
pub fn relative_luminance(c: Rgba) -> f64 {
    0.2126 * srgb_to_linear(c.r) + 0.7152 * srgb_to_linear(c.g) + 0.0722 * srgb_to_linear(c.b)
}

/// Composite a translucent foreground over an opaque background.
pub fn composite(fg: Rgba, bg: Rgba) -> Rgba {
    let a = fg.a;
    Rgba {
        r: fg.r * a + bg.r * (1.0 - a),
        g: fg.g * a + bg.g * (1.0 - a),
        b: fg.b * a + bg.b * (1.0 - a),
        a: 1.0,
    }
}

/// WCAG contrast ratio between two colors (`1.0..=21.0`). A translucent
/// foreground is composited over the background first.
pub fn contrast_ratio(fg: Rgba, bg: Rgba) -> f64 {
    let fg = if fg.a < 1.0 { composite(fg, bg) } else { fg };
    let l1 = relative_luminance(fg);
    let l2 = relative_luminance(bg);
    let (hi, lo) = if l1 > l2 { (l1, l2) } else { (l2, l1) };
    (hi + 0.05) / (lo + 0.05)
}

/// Euclidean distance in OKLab (ΔE_OK).
pub fn delta_e_ok(a: Rgba, b: Rgba) -> f64 {
    let (l1, a1, b1) = rgb_to_oklab(a);
    let (l2, a2, b2) = rgb_to_oklab(b);
    ((l1 - l2).powi(2) + (a1 - a2).powi(2) + (b1 - b2).powi(2)).sqrt()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rgb(s: &str) -> Rgba {
        parse_color(s).unwrap_or_else(|| panic!("parse {s}"))
    }

    #[test]
    fn parses_every_supported_syntax() {
        assert_eq!(to_hex(rgb("#f40")), "#ff4400");
        assert_eq!(to_hex(rgb("#FF4F00")), "#ff4f00");
        assert_eq!(to_hex(rgb("rgb(255, 79, 0)")), "#ff4f00");
        assert_eq!(to_hex(rgb("rgb(255 79 0 / 50%)")), "#ff4f0080");
        assert_eq!(to_hex(rgb("rgba(0,0,0,0.5)")), "#00000080");
        assert_eq!(to_hex(rgb("hsl(120, 100%, 25%)")), "#008000");
        assert_eq!(to_hex(rgb("rebeccapurple")), "#663399");
        assert_eq!(rgb("transparent").a, 0.0);
        assert!(parse_color("var(--x)").is_none());
        assert!(parse_color("#12345").is_none());
        assert!(parse_color("rgb(1,2)").is_none());
    }

    #[test]
    fn oklch_reference_values() {
        // Reference values from the CSS Color 4 specification examples.
        assert_eq!(
            format_oklch(rgb_to_oklch(rgb("#ffffff"))),
            "oklch(100% 0 0)"
        );
        assert_eq!(format_oklch(rgb_to_oklch(rgb("#000000"))), "oklch(0% 0 0)");
        assert_eq!(
            format_oklch(rgb_to_oklch(rgb("#ff0000"))),
            "oklch(62.8% 0.258 29.2)"
        );
        assert_eq!(
            format_oklch(rgb_to_oklch(rgb("#ff4f00"))),
            "oklch(67% 0.222 37.4)"
        );
    }

    #[test]
    fn hex_oklch_roundtrip_is_lossless_in_gamut() {
        for hex in [
            "#ff4f00", "#09090b", "#10b981", "#663399", "#ffb000", "#a1a1aa",
        ] {
            let lch = rgb_to_oklch(rgb(hex));
            let (back, clipped) = oklch_to_rgb_clipped(lch);
            assert!(!clipped, "{hex} should be in gamut");
            assert_eq!(to_hex(back), hex);
        }
    }

    #[test]
    fn out_of_gamut_colors_are_clipped() {
        let wide = Oklch {
            l: 0.7,
            c: 0.4,
            h: 145.0,
            alpha: 1.0,
        };
        let (rgb, clipped) = oklch_to_rgb_clipped(wide);
        assert!(clipped);
        let back = rgb_to_oklch(rgb);
        assert!(back.c < 0.4);
        assert!((back.l - 0.7).abs() < 0.01);
    }

    #[test]
    fn wcag_contrast_matches_reference() {
        let ratio = contrast_ratio(rgb("#000"), rgb("#fff"));
        assert!((ratio - 21.0).abs() < 1e-9);
        let gray = contrast_ratio(rgb("#767676"), rgb("#ffffff"));
        assert!(gray > 4.5 && gray < 4.6, "{gray}");
        assert!((contrast_ratio(rgb("#fff"), rgb("#fff")) - 1.0).abs() < 1e-9);
    }

    #[test]
    fn delta_e_is_zero_for_equal_colors() {
        assert_eq!(delta_e_ok(rgb("#ff4f00"), rgb("#ff4f00")), 0.0);
        assert!(delta_e_ok(rgb("#000"), rgb("#fff")) > 0.99);
    }
}
