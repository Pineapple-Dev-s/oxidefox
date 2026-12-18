// @ts-check
/**
 * color.mjs
 *
 * Dependency-free color science shared by the capability slots (m01, m02,
 * m12, m14). It is the UI twin of `crates/oxidefox-daemon/src/color.rs` and
 * produces identical strings for identical input.
 *
 * ## OKLab / OKLCH math
 *
 * Colors travel through four spaces:
 *
 * 1. **sRGB** (gamma-encoded, `0..1`), what CSS and the canvas use.
 * 2. **Linear sRGB**, via the sRGB transfer function
 *    (`v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4`).
 * 3. **OKLab** (Björn Ottosson, 2020): linear sRGB → LMS cone response
 *    (3×3 matrix) → cube root → `L, a, b` (second 3×3 matrix). OKLab is
 *    perceptually uniform, so Euclidean distance (ΔE_OK) tracks perceived
 *    difference and is what palette clustering uses.
 * 4. **OKLCH**, the polar form: `C = hypot(a, b)`, `h = atan2(b, a)` in
 *    degrees. Hue is forced to `0` when `C < 0.0001` (achromatic).
 *
 * Going back, an OKLCH color may land outside the sRGB gamut. {@link oklchToRgb}
 * keeps lightness and hue and binary-searches the largest chroma that fits
 * (24 steps), reporting `clipped: true` when it had to reduce chroma.
 *
 * Numbers are rounded half away from zero and printed in their shortest form
 * (`62.8`, `0.258`, `270`), so `oklch(62.8% 0.258 29.2)` is byte-identical to
 * the Rust output.
 */

/** @typedef {{ r: number, g: number, b: number, a: number }} Rgba */
/** @typedef {{ l: number, c: number, h: number, alpha: number }} Oklch */

const NAMED = new Map([
  ["black", "#000000"], ["white", "#ffffff"], ["red", "#ff0000"], ["green", "#008000"],
  ["blue", "#0000ff"], ["yellow", "#ffff00"], ["orange", "#ffa500"], ["purple", "#800080"],
  ["gray", "#808080"], ["grey", "#808080"], ["silver", "#c0c0c0"], ["maroon", "#800000"],
  ["navy", "#000080"], ["teal", "#008080"], ["olive", "#808000"], ["lime", "#00ff00"],
  ["aqua", "#00ffff"], ["cyan", "#00ffff"], ["fuchsia", "#ff00ff"], ["magenta", "#ff00ff"],
  ["rebeccapurple", "#663399"], ["indigo", "#4b0082"], ["violet", "#ee82ee"], ["pink", "#ffc0cb"],
]);

const clamp01 = (v) => Math.min(1, Math.max(0, v));

/**
 * Round half away from zero to `decimals` places, normalizing `-0` to `0`.
 * @param {number} value
 * @param {number} decimals
 * @returns {number}
 */
export function roundTo(value, decimals) {
  const factor = 10 ** decimals;
  const rounded = (Math.sign(value) * Math.round(Math.abs(value) * factor)) / factor;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Format a rounded number in its shortest representation (matches Rust).
 * @param {number} value
 * @param {number} decimals
 * @returns {string}
 */
export function formatNumber(value, decimals) {
  return String(roundTo(value, decimals));
}

function parseHex(s) {
  const hex = s.slice(1);
  if (!/^[0-9a-f]+$/i.test(hex)) return null;
  const expand = (c) => (parseInt(c, 16) * 17) / 255;
  const pair = (i) => parseInt(hex.slice(i, i + 2), 16) / 255;
  if (hex.length === 3 || hex.length === 4) {
    return {
      r: expand(hex[0]), g: expand(hex[1]), b: expand(hex[2]),
      a: hex.length === 4 ? expand(hex[3]) : 1,
    };
  }
  if (hex.length === 6 || hex.length === 8) {
    return { r: pair(0), g: pair(2), b: pair(4), a: hex.length === 8 ? pair(6) : 1 };
  }
  return null;
}

function num(token) {
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(token)) return NaN;
  return Number(token);
}

function splitChannels(body) {
  let main = body;
  let alpha = null;
  const slash = body.indexOf("/");
  if (slash !== -1) {
    main = body.slice(0, slash);
    alpha = body.slice(slash + 1).trim();
  }
  const tokens = main.includes(",")
    ? main.split(",").map((t) => t.trim())
    : main.trim().split(/\s+/);
  if (tokens.some((t) => t === "")) return null;
  if (tokens.length === 3) return { channels: tokens, alpha };
  if (tokens.length === 4 && alpha === null) return { channels: tokens.slice(0, 3), alpha: tokens[3] };
  return null;
}

function parseAlpha(token) {
  const v = token.endsWith("%") ? num(token.slice(0, -1)) / 100 : num(token);
  return Number.isNaN(v) ? null : clamp01(v);
}

function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((((h / 60) % 2) + 2) % 2 - 1));
  const m = l - c / 2;
  const sector = Math.floor(h / 60);
  const [r, g, b] = [
    [c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x],
  ][Math.min(sector, 5)];
  return { r: r + m, g: g + m, b: b + m };
}

/**
 * Parse a CSS color string. Returns `null` for unsupported input
 * (`currentColor`, `inherit`, `var(...)`, malformed values).
 * @param {string} input
 * @returns {Rgba | null}
 */
export function parseColor(input) {
  const full = parseColorFull(input);
  return full ? full.rgb : null;
}

/**
 * Parse a CSS color and report whether it was gamut-clipped (only `oklch()`
 * input can fall outside sRGB).
 * @param {string} input
 * @returns {{ rgb: Rgba, clipped: boolean } | null}
 */
export function parseColorFull(input) {
  const plain = parsePlain(input);
  if (plain) return { rgb: plain, clipped: false };
  if (typeof input !== "string") return null;
  const s = input.trim().toLowerCase();
  if (!s.startsWith("oklch(") || !s.endsWith(")")) return null;
  const split = splitChannels(s.slice(6, -1));
  if (!split) return null;
  const a = split.alpha === null ? 1 : parseAlpha(split.alpha);
  if (a === null) return null;
  const [c0, c1, c2] = split.channels;
  const l = c0.endsWith("%") ? num(c0.slice(0, -1)) / 100 : num(c0);
  const c = num(c1);
  const h = num(c2.replace(/deg$/, ""));
  if ([l, c, h].some(Number.isNaN)) return null;
  return oklchToRgb({ l, c, h, alpha: a });
}

function parsePlain(input) {
  if (typeof input !== "string") return null;
  const s = input.trim().toLowerCase();
  if (s === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  if (NAMED.has(s)) return parseHex(NAMED.get(s));
  if (s.startsWith("#")) return parseHex(s);
  const open = s.indexOf("(");
  if (open === -1 || !s.endsWith(")")) return null;
  const fn = s.slice(0, open);
  const split = splitChannels(s.slice(open + 1, -1));
  if (!split) return null;
  const a = split.alpha === null ? 1 : parseAlpha(split.alpha);
  if (a === null) return null;
  const [c0, c1, c2] = split.channels;
  if (fn === "rgb" || fn === "rgba") {
    const out = split.channels.map((c) =>
      clamp01(c.endsWith("%") ? num(c.slice(0, -1)) / 100 : num(c) / 255)
    );
    if (out.some(Number.isNaN)) return null;
    return { r: out[0], g: out[1], b: out[2], a };
  }
  if (fn === "hsl" || fn === "hsla") {
    const h = num(c0.replace(/deg$/, ""));
    const sat = num(c1.replace(/%$/, "")) / 100;
    const light = num(c2.replace(/%$/, "")) / 100;
    if ([h, sat, light].some(Number.isNaN)) return null;
    return { ...hslToRgb(h, clamp01(sat), clamp01(light)), a };
  }
  return null;
}

/** sRGB transfer function: gamma-encoded → linear. */
export function srgbToLinear(v) {
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/** sRGB transfer function: linear → gamma-encoded. */
export function linearToSrgb(v) {
  return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
}

/**
 * sRGB → OKLab.
 * @param {Rgba} c
 * @returns {[number, number, number]}
 */
export function rgbToOklab(c) {
  const r = srgbToLinear(c.r);
  const g = srgbToLinear(c.g);
  const b = srgbToLinear(c.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/**
 * @param {number[]} lab
 * @returns {[number, number, number]}
 */
function oklabToRgbUnclamped([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    linearToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/**
 * sRGB → OKLCH.
 * @param {Rgba} c
 * @returns {Oklch}
 */
export function rgbToOklch(c) {
  const [l, a, b] = rgbToOklab(c);
  const chroma = Math.hypot(a, b);
  const achromatic = chroma < 1e-4;
  const hue = achromatic ? 0 : (((Math.atan2(b, a) * 180) / Math.PI) % 360 + 360) % 360;
  return { l, c: achromatic ? 0 : chroma, h: hue, alpha: c.a ?? 1 };
}

const toLab = ({ l, c, h }) => {
  const rad = (h * Math.PI) / 180;
  return [l, c * Math.cos(rad), c * Math.sin(rad)];
};
const inGamut = (rgb) => rgb.every((v) => v >= -1e-6 && v <= 1 + 1e-6);

/**
 * OKLCH → sRGB with gamut mapping by chroma reduction.
 * @param {Oklch} c
 * @returns {{ rgb: Rgba, clipped: boolean }}
 */
export function oklchToRgb(c) {
  const target = { ...c, l: clamp01(c.l) };
  let rgb = oklabToRgbUnclamped(toLab(target));
  let clipped = false;
  if (!inGamut(rgb)) {
    clipped = true;
    let lo = 0;
    let hi = Math.max(0, c.c);
    for (let i = 0; i < 24; i += 1) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklabToRgbUnclamped(toLab({ ...target, c: mid })))) lo = mid;
      else hi = mid;
    }
    rgb = oklabToRgbUnclamped(toLab({ ...target, c: lo }));
  }
  return {
    rgb: { r: clamp01(rgb[0]), g: clamp01(rgb[1]), b: clamp01(rgb[2]), a: c.alpha ?? 1 },
    clipped,
  };
}

/**
 * Format an OKLCH color as `oklch(L% C H[ / A])`.
 * @param {Oklch} c
 * @returns {string}
 */
export function formatOklch(c) {
  const base = `oklch(${formatNumber(c.l * 100, 1)}% ${formatNumber(c.c, 3)} ${formatNumber(c.h, 1)}`;
  const alpha = c.alpha ?? 1;
  return alpha < 1 ? `${base} / ${formatNumber(alpha, 2)})` : `${base})`;
}

/**
 * Format a color as lowercase `#rrggbb` (or `#rrggbbaa` when translucent).
 * @param {Rgba} c
 * @returns {string}
 */
export function toHex(c) {
  const byte = (v) => Math.round(clamp01(v) * 255).toString(16).padStart(2, "0");
  const a = c.a ?? 1;
  return `#${byte(c.r)}${byte(c.g)}${byte(c.b)}${a < 1 ? byte(a) : ""}`;
}

/** WCAG 2.x relative luminance. */
export function relativeLuminance(c) {
  return 0.2126 * srgbToLinear(c.r) + 0.7152 * srgbToLinear(c.g) + 0.0722 * srgbToLinear(c.b);
}

/** Composite a translucent foreground over an opaque background. */
export function composite(fg, bg) {
  const a = fg.a ?? 1;
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  };
}

/**
 * WCAG contrast ratio (`1..21`). Translucent foregrounds are composited.
 * @param {Rgba} fg
 * @param {Rgba} bg
 */
export function contrastRatio(fg, bg) {
  const f = (fg.a ?? 1) < 1 ? composite(fg, bg) : fg;
  const l1 = relativeLuminance(f);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** Euclidean distance in OKLab (ΔE_OK). */
export function deltaEOk(a, b) {
  const [l1, a1, b1] = rgbToOklab(a);
  const [l2, a2, b2] = rgbToOklab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

/**
 * 32-bit FNV-1a over UTF-8 bytes as 8 hex digits (matches Rust `fnv1a_hex`).
 * @param {string} input
 * @returns {string}
 */
export function fnv1a(input) {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(input)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}
