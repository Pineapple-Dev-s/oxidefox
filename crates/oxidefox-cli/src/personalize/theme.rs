//! Colours: the accent's contrast, the dark and light palettes of the chrome
//! and of the browser's own pages, the profile badge.

#[allow(unused_imports)]
use super::*;

/// Relative luminance of a `#rrggbb` colour (0 = black, 1 = white).
pub fn luminance(hex: &str) -> f64 {
    let channel = |i: usize| {
        let v =
            u8::from_str_radix(hex.get(i..i + 2).unwrap_or("00"), 16).unwrap_or(0) as f64 / 255.0;
        if v <= 0.03928 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

/// Readable text colour on top of `accent`.
pub fn on_accent(accent: &str) -> &'static str {
    // Whichever of the two contrasts more: dark text above 0.185 (the
    // crossing point against #09090b), as `onAccent` in start-model.mjs.
    if luminance(accent) > 0.185 {
        "#09090b"
    } else {
        "#ffffff"
    }
}

/// The "Spaces" palettes, Nocturne (dark) and Paper (light): base, surface,
/// raised surface, stroke, text, secondary text, hover fill and the
/// strength of the accent's gradient glow — the same values as
/// `browser-ui/src/design/tokens.css`.
pub(crate) const DARK_PALETTE: &str = "--ox-obsidian: #141318;\n    --ox-carbon: #1e1d24;\n    --ox-raised: #26252e;\n    --ox-hairline: #2f2d38;\n    --ox-titanium: #f5f4f8;\n    --ox-muted: #bcb9c8;\n    --ox-hover: rgb(255 255 255 / 0.06);\n    --ox-glow-alpha: 34%;";

pub(crate) const LIGHT_PALETTE: &str = "--ox-obsidian: #f6f4f0;\n    --ox-carbon: #ffffff;\n    --ox-raised: #ffffff;\n    --ox-hairline: #e6e1d9;\n    --ox-titanium: #1c1a21;\n    --ox-muted: #55515c;\n    --ox-hover: rgb(28 26 33 / 0.05);\n    --ox-glow-alpha: 26%;";

/// Firefox's own about: pages (crashed tab, network and certificate
/// errors, preferences, add-ons, passwords…) in OxideFox's theme and accent,
/// appended to `userContent.css`. Both the current design tokens and the
/// older `--in-content-*` names are set; web pages are never touched.
pub fn content_palette_css(config: &Config) -> String {
    let accent = &config.accent;
    let on = on_accent(accent);
    let vars = |canvas: &str, box_bg: &str, border: &str, text: &str, muted: &str| {
        format!(
            "    --background-color-canvas: {canvas} !important;\n    --in-content-page-background: {canvas} !important;\n    \
             --background-color-box: {box_bg} !important;\n    --in-content-box-background: {box_bg} !important;\n    \
             --border-color: {border} !important;\n    --in-content-border-color: {border} !important;\n    \
             --text-color: {text} !important;\n    --in-content-page-color: {text} !important;\n    \
             --text-color-deemphasized: {muted} !important;\n    --in-content-deemphasized-text: {muted} !important;\n"
        )
    };
    let accents = format!(
        "    --color-accent-primary: {accent} !important;\n    --in-content-accent-color: {accent} !important;\n    \
         --button-background-color-primary: {accent} !important;\n    --in-content-primary-button-background: {accent} !important;\n    \
         --button-text-color-primary: {on} !important;\n    --in-content-primary-button-text-color: {on} !important;\n    \
         --link-color: {accent} !important;\n    --focus-outline-color: {accent} !important;\n"
    );
    let dark = vars("#141318", "#1e1d24", "#2f2d38", "#f5f4f8", "#bcb9c8");
    let light = vars("#f6f4f0", "#ffffff", "#e6e1d9", "#1c1a21", "#55515c");
    let body = match config.theme {
        Theme::Dark => format!("  :root {{\n{dark}{accents}  }}\n"),
        Theme::Light => format!("  :root {{\n{light}{accents}  }}\n"),
        Theme::System => format!(
            "  :root {{\n{dark}{accents}  }}\n  @media (prefers-color-scheme: light) {{\n    :root {{\n{light}    }}\n  }}\n"
        ),
    };
    format!(
        "\n/* ==== Firefox's own pages — generated from config.json (theme: {}, accent: {accent}) ==== */\n@-moz-document url-prefix(\"about:\") {{\n{body}}}\n",
        config::theme_name(config.theme)
    )
}

/// The name of an extra OxideFox profile (Perso, Travail…) as a badge in
/// the accent colour at the start of the navigation bar, so two profile
/// windows side by side are never confused. The main profile has none.
/// Profile names are letters, digits, `-` and `_` only (see
/// `launch::valid_user_name`), so they are safe inside a CSS string.
pub fn profile_badge_css(user: Option<&str>) -> String {
    let Some(name) = user.filter(|n| {
        !n.is_empty()
            && n.chars()
                .all(|c| c.is_alphanumeric() || c == '-' || c == '_')
    }) else {
        return String::new();
    };
    format!(
        "\n/* ==== Profile badge — generated at launch (profile: {name}) ==== */\n\
         #nav-bar::before {{\n  content: \"{name}\";\n  align-self: center;\n  margin-inline: 6px 2px;\n  padding: 2px 8px;\n  \
         border-radius: 6px;\n  background: var(--ox-accent, var(--ox-rust));\n  color: var(--ox-on-accent, #09090b);\n  \
         font: 600 11px ui-monospace, \"SF Mono\", Menlo, Consolas, monospace;\n  letter-spacing: 0.02em;\n}}\n"
    )
}

/// The palette block appended to `userChrome.css`.
pub fn palette_css(config: &Config) -> String {
    let accent = &config.accent;
    let on = on_accent(accent);
    let accent_vars = format!(
        "--ox-rust: {accent};\n    --ox-zen-accent: {accent};\n    --ox-accent: {accent};\n    --ox-on-accent: {on};"
    );
    let palette = match config.theme {
        Theme::Dark => format!(":root {{\n    {DARK_PALETTE}\n    {accent_vars}\n}}\n"),
        Theme::Light => format!(":root {{\n    {LIGHT_PALETTE}\n    {accent_vars}\n}}\n"),
        Theme::System => format!(
            ":root {{\n    {DARK_PALETTE}\n    {accent_vars}\n}}\n@media (prefers-color-scheme: light) {{\n  :root {{\n    {LIGHT_PALETTE}\n  }}\n}}\n"
        ),
    };
    format!(
        "\n/* ==== Personalisation — generated from config.json (theme: {}, accent: {accent}) ==== */\n{palette}\
         :root {{\n  --focus-outline-color: var(--ox-accent) !important;\n  accent-color: var(--ox-accent);\n}}\n",
        config::theme_name(config.theme)
    )
}
