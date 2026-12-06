/**
 * m04 — Onion Skin Split.
 *
 * Reference ↔ localhost split view with an onion-skin overlay, pixel-diff
 * blend, and alignment rulers.
 *
 * The pure pipeline ({@link compare}) is a byte-for-byte twin of
 * `crates/oxidefox-daemon/src/capabilities/m04_onion_skin_split.rs`, checked
 * by `scripts/parity.mjs`:
 *
 * 1. **Parse** both snapshots (ASCII `rows` + `palette`, RGBA `data`, or
 *    `hex`) with their device pixel ratio.
 * 2. **Normalize** to CSS pixels (box filter), crop to the common area, and
 *    downscale very large pages.
 * 3. **Diff** pixels composited over white against a per-channel
 *    `threshold`; transparent pixels count as "no change".
 * 4. **Summarize** the change percentage, verdict, changed regions, an 8×8
 *    grid, and the global layout drift.
 * 5. **Blend** the overlay (rust for change, green for match in diff-only
 *    mode) and hash it.
 *
 * Live helpers: {@link analyzeImageData} diffs two canvases' `ImageData` and
 * {@link renderOverlay} paints the result; {@link createOnionSkin} builds the
 * split/onion/diff view with rulers, scroll sync, and keyboard shortcuts.
 * Pixels never leave the page.
 */

import { parseColor, roundTo } from "../../core/color.mjs";

/** Largest accepted snapshot, in device pixels. */
export const MAX_INPUT_PIXELS = 16777216;
/** The diff runs on at most this many CSS pixels; larger pages are downscaled. */
export const DIFF_MAX_PIXELS = 1000000;
/** The drift search runs on at most this many pixels. */
export const DRIFT_MAX_PIXELS = 16384;
/** The drift search tries shifts within ±this many (downscaled) pixels. */
export const DRIFT_RADIUS = 8;
/** Default per-channel tolerance (0–255, about 5 %). */
export const DEFAULT_THRESHOLD = 12;
/** At most this many changed regions are reported. */
export const MAX_REGIONS = 20;
/** Rust tint for changed pixels (`#c2410c`). */
export const CHANGE = Object.freeze([194, 65, 12]);
/** Green tint for matching pixels in diff-only mode (`#16a34a`). */
export const MATCH = Object.freeze([22, 163, 74]);

const MODES = ["split", "onion", "diff", "side-by-side"];
const BLENDS = ["pixel-diff", "normal"];

// --- Helpers ---------------------------------------------------------------------

function field(value, key) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;
}
const finite = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v) => (typeof v === "string" ? v : undefined);
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** Args-style lookup: nested `params` first, then the top level; `null` is absent. */
function arg(params, key) {
  const nested = field(params, "params");
  const fromNested = field(nested, key);
  const v = fromNested !== undefined && fromNested !== null ? fromNested : field(params, key);
  return v === null ? undefined : v;
}
/** Compare strings by Unicode code points (Rust `str` order). */
function cmpStr(a, b) {
  const x = [...a];
  const y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
    const d = x[i].codePointAt(0) - y[i].codePointAt(0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return x.length - y.length;
}
const ceilDiv = (a, b) => Math.floor((a + b - 1) / b);
const toU8 = (v) => Math.min(255, Math.max(0, Math.round(v)));

function rgbaOf(color) {
  const c = parseColor(color);
  if (!c) return null;
  const byte = (v) => toU8(Math.min(Math.max(v, 0), 1) * 255);
  return [byte(c.r), byte(c.g), byte(c.b), byte(c.a)];
}

function hexDigit(c) {
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 97 && c <= 102) return c - 87;
  if (c >= 65 && c <= 70) return c - 55;
  return null;
}

/**
 * An RGBA snapshot: `px` holds one `[r, g, b, a]` array per pixel.
 * @typedef {{ width: number, height: number, dpr: number, px: number[][] }} Image
 */

/**
 * Parse a snapshot parameter.
 * @param {unknown} raw
 * @param {string} label
 * @returns {{ ok: true, image: Image } | { ok: false, error: string }}
 */
export function parseImage(raw, label) {
  const fail = (error) => ({ ok: false, error });
  if (!isObject(raw)) return fail(`The ${label} snapshot is not an object.`);
  let dpr = 1;
  const rawDpr = field(raw, "dpr");
  if (rawDpr !== undefined && rawDpr !== null) {
    const d = finite(rawDpr);
    if (d === undefined || !(d > 0 && d <= 8)) return fail(`The ${label} dpr must be a number above 0 and at most 8.`);
    dpr = d;
  }
  const rows = field(raw, "rows");
  if (Array.isArray(rows)) {
    const palette = new Map();
    const pal = field(raw, "palette");
    if (isObject(pal)) {
      for (const k of Object.keys(pal).sort(cmpStr)) {
        const chars = [...k];
        if (chars.length !== 1) return fail(`The ${label} palette key "${k}" must be a single character.`);
        const v = str(pal[k]);
        const color = v === undefined ? null : rgbaOf(v);
        if (!color) return fail(`The ${label} palette color for "${k}" is invalid.`);
        palette.set(chars[0], color);
      }
    }
    const px = [];
    let width = 0;
    for (let y = 0; y < rows.length; y += 1) {
      const row = str(rows[y]);
      if (row === undefined) return fail(`The ${label} rows must be strings.`);
      const chars = [...row];
      if (y === 0) width = chars.length;
      else if (chars.length !== width) return fail(`The ${label} rows must all have the same length.`);
      for (const c of chars) {
        const color = palette.get(c);
        if (!color) return fail(`The ${label} snapshot uses "${c}", which is not in its palette.`);
        px.push(color);
      }
    }
    if (width === 0 || rows.length === 0) return fail(`The ${label} snapshot is empty.`);
    return { ok: true, image: { width, height: rows.length, dpr, px } };
  }
  const dim = (k) => {
    const n = finite(field(raw, k));
    return n !== undefined && n >= 1 && n % 1 === 0 && n <= 1e9 ? n : undefined;
  };
  const width = dim("width");
  const height = dim("height");
  if (width === undefined || height === undefined) {
    return fail(`The ${label} snapshot needs rows, or a positive integer width and height.`);
  }
  if (width * height > MAX_INPUT_PIXELS) return fail(`The ${label} snapshot is larger than ${MAX_INPUT_PIXELS} pixels.`);
  const n = width * height;
  const px = [];
  const data = field(raw, "data");
  const hex = str(field(raw, "hex"));
  if (Array.isArray(data)) {
    if (data.length !== n * 4) return fail(`The ${label} data must have width × height × 4 values.`);
    for (let i = 0; i < data.length; i += 4) {
      const p = [0, 0, 0, 0];
      for (let c = 0; c < 4; c += 1) {
        const x = finite(data[i + c]);
        if (x === undefined || x < 0 || x > 255 || x % 1 !== 0) {
          return fail(`The ${label} data values must be integers from 0 to 255.`);
        }
        p[c] = x;
      }
      px.push(p);
    }
  } else if (hex !== undefined) {
    const bytes = new TextEncoder().encode(hex);
    const per = bytes.length === n * 8 ? 8 : bytes.length === n * 6 ? 6 : 0;
    if (!per) return fail(`The ${label} hex must have 6 or 8 hex digits per pixel.`);
    for (let i = 0; i < bytes.length; i += per) {
      const p = [0, 0, 0, 255];
      for (let c = 0; c < per / 2; c += 1) {
        const h = hexDigit(bytes[i + c * 2]);
        const l = hexDigit(bytes[i + c * 2 + 1]);
        if (h === null || l === null) return fail(`The ${label} hex contains a non-hex digit.`);
        p[c] = h * 16 + l;
      }
      px.push(p);
    }
  } else {
    return fail(`The ${label} snapshot needs rows, data, or hex pixels.`);
  }
  return { ok: true, image: { width, height, dpr, px } };
}

/**
 * Box-filter resample to `tw × th`.
 * @param {Image} img
 * @param {number} tw
 * @param {number} th
 * @returns {Image}
 */
export function resample(img, tw, th) {
  if (tw === img.width && th === img.height) return img;
  const px = [];
  for (let ty = 0; ty < th; ty += 1) {
    const y0 = Math.floor((ty * img.height) / th);
    const y1 = Math.max(ceilDiv((ty + 1) * img.height, th), y0 + 1);
    for (let tx = 0; tx < tw; tx += 1) {
      const x0 = Math.floor((tx * img.width) / tw);
      const x1 = Math.max(ceilDiv((tx + 1) * img.width, tw), x0 + 1);
      const sum = [0, 0, 0, 0];
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const p = img.px[y * img.width + x];
          for (let c = 0; c < 4; c += 1) sum[c] += p[c];
        }
      }
      const count = (y1 - y0) * (x1 - x0);
      px.push(sum.map((s) => Math.floor((s + Math.floor(count / 2)) / count)));
    }
  }
  return { width: tw, height: th, dpr: img.dpr, px };
}

/**
 * Convert device pixels to CSS pixels.
 * @param {Image} img
 * @returns {Image}
 */
export function toCssPixels(img) {
  if (img.dpr === 1) return img;
  const tw = Math.max(Math.round(img.width / img.dpr), 1);
  const th = Math.max(Math.round(img.height / img.dpr), 1);
  return { ...resample(img, tw, th), dpr: 1 };
}

function crop(img, w, h) {
  if (w === img.width && h === img.height) return img;
  const px = [];
  for (let y = 0; y < h; y += 1) px.push(...img.px.slice(y * img.width, y * img.width + w));
  return { width: w, height: h, dpr: img.dpr, px };
}

const downscaleFactor = (pixels, max) => (pixels <= max ? 1 : Math.max(Math.ceil(Math.sqrt(pixels / max)), 2));
const shrink = (img, k) => (k === 1 ? img : resample(img, ceilDiv(img.width, k), ceilDiv(img.height, k)));

function overWhite(p) {
  const a = p[3];
  return [0, 1, 2].map((c) => Math.floor((p[c] * a + 255 * (255 - a) + 127) / 255));
}

/** `null` when ignored (transparent), otherwise whether the pixel changed. */
function comparePixel(a, b, threshold) {
  if (a[3] === 0 || b[3] === 0) return null;
  const ca = overWhite(a);
  const cb = overWhite(b);
  return Math.max(Math.abs(ca[0] - cb[0]), Math.abs(ca[1] - cb[1]), Math.abs(ca[2] - cb[2])) > threshold;
}

const pct = (part, whole) => (whole === 0 ? 0 : roundTo((part * 100) / whole, 2));

function fnv1aBytes(bytes) {
  let hash = 0x811c9dc5;
  for (const b of bytes) {
    hash ^= b;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function regions(mask, w, h, k) {
  const seen = new Uint8Array(mask.length);
  const found = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (seen[start] || mask[start] !== true) continue;
    seen[start] = 1;
    const stack = [start];
    let x0 = w;
    let y0 = h;
    let x1 = 0;
    let y1 = 0;
    let count = 0;
    while (stack.length) {
      const i = stack.pop();
      const x = i % w;
      const y = Math.floor(i / w);
      count += 1;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (!seen[j] && mask[j] === true) {
            seen[j] = 1;
            stack.push(j);
          }
        }
      }
    }
    found.push([x0, y0, x1, y1, count]);
  }
  const total = found.length;
  found.sort((a, b) => b[4] - a[4] || a[1] - b[1] || a[0] - b[0]);
  const list = found.slice(0, MAX_REGIONS).map(([x0, y0, x1, y1, count]) => ({
    x: x0 * k,
    y: y0 * k,
    width: (x1 - x0 + 1) * k,
    height: (y1 - y0 + 1) * k,
    pixels: count * k * k,
  }));
  return [list, total];
}

function grid(mask, w, h) {
  const cols = Math.min(w, 8);
  const rows = Math.min(h, 8);
  const out = [];
  for (let r = 0; r < rows; r += 1) {
    const line = [];
    for (let c = 0; c < cols; c += 1) {
      let changed = 0;
      let compared = 0;
      for (let y = Math.floor((r * h) / rows); y < Math.floor(((r + 1) * h) / rows); y += 1) {
        for (let x = Math.floor((c * w) / cols); x < Math.floor(((c + 1) * w) / cols); x += 1) {
          const m = mask[y * w + x];
          if (m === true) {
            changed += 1;
            compared += 1;
          } else if (m === false) {
            compared += 1;
          }
        }
      }
      line.push(compared === 0 ? null : Math.floor((changed * 100 + Math.floor(compared / 2)) / compared));
    }
    out.push(line);
  }
  return out;
}

function bestShift(a, b, threshold) {
  const w = a.width;
  const h = a.height;
  const count = (dx, dy) => {
    let mism = 0;
    let cmp = 0;
    for (let y = Math.max(0, -dy); y < Math.min(h, h - dy); y += 1) {
      for (let x = Math.max(0, -dx); x < Math.min(w, w - dx); x += 1) {
        const m = comparePixel(a.px[y * w + x], b.px[(y + dy) * w + x + dx], threshold);
        if (m === true) {
          mism += 1;
          cmp += 1;
        } else if (m === false) {
          cmp += 1;
        }
      }
    }
    return [mism, cmp];
  };
  const zero = count(0, 0);
  let best = [0, 0, zero[0], zero[1]];
  for (let dy = -DRIFT_RADIUS; dy <= DRIFT_RADIUS; dy += 1) {
    for (let dx = -DRIFT_RADIUS; dx <= DRIFT_RADIUS; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      const [m, c] = count(dx, dy);
      if (c === 0 || c * 2 < zero[1]) continue;
      const lhs = m * best[3];
      const rhs = best[2] * c;
      const closer = Math.abs(dx) + Math.abs(dy) < Math.abs(best[0]) + Math.abs(best[1]);
      if (lhs < rhs || (lhs === rhs && closer)) best = [dx, dy, m, c];
    }
  }
  return [best, zero];
}

/**
 * Map a reference scroll offset onto the localhost pane by scroll fraction.
 * @param {number} top reference `scrollTop`
 * @param {number} referenceHeight reference document height
 * @param {number} localhostHeight localhost document height
 * @param {number} viewport viewport height
 * @returns {[number, number]} the fraction and the localhost `scrollTop`
 */
export function syncScroll(top, referenceHeight, localhostHeight, viewport) {
  const range = referenceHeight - viewport;
  const fraction = range > 0 ? Math.min(Math.max(top / range, 0), 1) : 0;
  const target = Math.max(localhostHeight - viewport, 0) * fraction;
  return [roundTo(fraction, 4), roundTo(target, 1)];
}

function paint(width, height, scale, rects) {
  const w = width * scale;
  const h = height * scale;
  const px = Array.from({ length: w * h }, () => [0, 0, 0, 0]);
  for (const [x, y, rw, rh, color] of rects) {
    for (let yy = y * scale; yy < Math.min((y + rh) * scale, h); yy += 1) {
      for (let xx = x * scale; xx < Math.min((x + rw) * scale, w); xx += 1) px[yy * w + xx] = color;
    }
  }
  return { width: w, height: h, dpr: scale, px };
}

/**
 * The built-in pair: a 96×64 reference and a 2× localhost build in which the
 * button moved 2 px (and changed shade) and a text line was added.
 * @returns {[Image, Image]}
 */
export function sampleImages() {
  const BG = [9, 9, 11, 255];
  const SURFACE = [24, 24, 27, 255];
  const TEXT = [244, 244, 246, 255];
  const CLEAR = [0, 0, 0, 0];
  const reference = paint(96, 64, 1, [
    [0, 0, 96, 64, BG],
    [0, 0, 96, 10, SURFACE],
    [8, 3, 40, 4, TEXT],
    [8, 20, 24, 8, [255, 79, 0, 255]],
    [40, 20, 48, 36, SURFACE],
    [80, 58, 16, 6, CLEAR],
  ]);
  const localhost = paint(96, 64, 2, [
    [0, 0, 96, 64, BG],
    [0, 0, 96, 10, SURFACE],
    [8, 3, 40, 4, TEXT],
    [10, 20, 24, 8, [255, 90, 20, 255]],
    [40, 20, 48, 36, SURFACE],
    [44, 24, 30, 2, TEXT],
    [80, 58, 16, 6, CLEAR],
  ]);
  return [reference, localhost];
}

/**
 * Diff two parsed snapshots.
 * @param {Image} reference
 * @param {Image} localhost
 * @param {{ mode: string, blend: string, opacity: number, threshold: number, rulers: boolean }} settings
 * @returns {{ fields: object, warnings: string[], overlay: Uint8Array, mask: (boolean | null)[], width: number, height: number }}
 */
export function analyze(reference, localhost, settings) {
  const { mode, blend, opacity, threshold, rulers } = settings;
  const warnings = [];
  let ra = toCssPixels(reference);
  let la = toCssPixels(localhost);
  const cw = Math.min(ra.width, la.width);
  const ch = Math.min(ra.height, la.height);
  if (ra.width !== la.width || ra.height !== la.height) {
    warnings.push(
      `The snapshots differ in size (${ra.width}×${ra.height} vs ${la.width}×${la.height} CSS px); compared the common ${cw}×${ch} area.`,
    );
  }
  ra = crop(ra, cw, ch);
  la = crop(la, cw, ch);
  const k = downscaleFactor(cw * ch, DIFF_MAX_PIXELS);
  if (k > 1) warnings.push(`The page is large; the diff was downscaled ${k}× to stay within budget.`);
  const da = shrink(ra, k);
  const db = shrink(la, k);
  const w = da.width;
  const h = da.height;
  const mask = da.px.map((p, i) => comparePixel(p, db.px[i], threshold));
  const changed = mask.filter((m) => m === true).length;
  const ignored = mask.filter((m) => m === null).length;
  const compared = mask.length - ignored;
  const percentage = pct(changed, compared);
  const verdict =
    compared === 0 ? "empty" : changed === 0 ? "identical" : percentage < 1 ? "minor" : percentage < 10 ? "drift" : "major";
  const [regionList, regionTotal] = regions(mask, w, h, k);

  const o8 = toU8(opacity * 255);
  const overlay = new Uint8Array(mask.length * 3);
  for (let i = 0; i < mask.length; i += 1) {
    const ca = overWhite(da.px[i]);
    const cb = overWhite(db.px[i]);
    const mixed = [0, 1, 2].map((c) => Math.floor((ca[c] * (255 - o8) + cb[c] * o8 + 127) / 255));
    let out = mixed;
    if (mode === "diff" && mask[i] === true) {
      out = CHANGE;
    } else if (mode === "diff" && mask[i] === false) {
      const gray = (ca[0] * 54 + ca[1] * 183 + ca[2] * 19) >> 8;
      const light = Math.floor((gray + 255 * 3 + 2) / 4);
      out = MATCH.map((m) => Math.floor((3 * light + m + 2) / 4));
    } else if (mask[i] === true && blend === "pixel-diff") {
      out = mixed.map((v, c) => Math.floor((v + CHANGE[c] + 1) / 2));
    }
    overlay.set(out, i * 3);
  }

  const kd = downscaleFactor(cw * ch, DRIFT_MAX_PIXELS);
  const [[dx, dy, mBest, cBest], [m0, c0]] = bestShift(shrink(ra, kd), shrink(la, kd), threshold);
  const detected = (dx !== 0 || dy !== 0) && mBest * c0 * 2 <= m0 * cBest;
  const [m, c] = detected ? [mBest, cBest] : [m0, c0];
  const sdx = detected ? dx * kd : 0;
  const sdy = detected ? dy * kd : 0;

  const fields = {
    viewport: {
      reference: { width: reference.width, height: reference.height, dpr: reference.dpr },
      localhost: { width: localhost.width, height: localhost.height, dpr: localhost.dpr },
      compared: { width: cw, height: ch },
      downscale: k,
    },
    diff: {
      changedPixels: changed,
      comparedPixels: compared,
      ignoredPixels: ignored,
      percentage,
      match: compared === 0 ? 0 : roundTo(100 - percentage, 2),
      verdict,
      threshold,
      regions: regionList,
      regionCount: regionTotal,
      grid: grid(mask, w, h),
      overlayHash: fnv1aBytes(overlay),
    },
    drift: {
      detected,
      resolution: kd,
      dx: sdx,
      dy: sdy,
      mismatchAtZero: pct(m0, c0),
      mismatchAtBest: pct(m, c),
      summary: detected
        ? `The localhost content is offset by (${sdx}, ${sdy}) px from the reference.`
        : "No global offset: the snapshots are best aligned as they are.",
    },
    ruler: rulers ? { origin: [0, 0], unit: "css-px", minor: 10, major: 100, width: cw, height: ch } : null,
  };
  return { fields, warnings, overlay, mask, width: w, height: h };
}

function settingsFrom(params, warnings) {
  let mode = str(arg(params, "mode")) ?? "split";
  if (!MODES.includes(mode)) {
    warnings.push(`Unknown mode "${mode}"; expected split, onion, diff, or side-by-side.`);
    mode = "split";
  }
  let blend = str(arg(params, "blend")) ?? "pixel-diff";
  if (!BLENDS.includes(blend)) {
    warnings.push(`Unknown blend "${blend}"; expected pixel-diff or normal.`);
    blend = "pixel-diff";
  }
  const op = finite(arg(params, "opacity"));
  const th = finite(arg(params, "threshold"));
  const bool = (k, d) => (typeof arg(params, k) === "boolean" ? arg(params, k) : d);
  return {
    mode,
    blend,
    opacity: roundTo(Math.min(Math.max(op ?? 0.5, 0), 1), 2),
    threshold: th === undefined ? DEFAULT_THRESHOLD : Math.floor(Math.min(Math.max(th, 0), 255)),
    rulers: bool("rulers", true),
    sync: bool("sync", true),
  };
}

/**
 * Compare a reference and a localhost snapshot and describe the view.
 *
 * @param {{
 *   mode?: "split" | "onion" | "diff" | "side-by-side", blend?: "pixel-diff" | "normal",
 *   opacity?: number, threshold?: number, rulers?: boolean, sync?: boolean,
 *   reference?: string, localhost?: string, referenceBlocked?: boolean,
 *   referenceImage?: object, localhostImage?: object,
 *   scroll?: { top: number, referenceHeight: number, localhostHeight: number, viewportHeight: number },
 * }} [params]
 * @returns {object}
 */
export function compare(params = {}) {
  const warnings = [];
  const s = settingsFrom(params, warnings);
  const reference = str(arg(params, "reference")) ?? "about:blank";
  const localhost = str(arg(params, "localhost")) ?? "http://localhost:3000";

  let images;
  if (arg(params, "referenceBlocked") === true) {
    images = {
      ok: false,
      error: "The reference snapshot is blocked (cross-origin); showing the panes side by side without a diff.",
    };
  } else {
    const r = arg(params, "referenceImage");
    const l = arg(params, "localhostImage");
    if (r === undefined && l === undefined) {
      images = { ok: true, pair: sampleImages() };
    } else if (r !== undefined && l !== undefined) {
      const pr = parseImage(r, "reference");
      const pl = pr.ok ? parseImage(l, "localhost") : null;
      images = !pr.ok ? pr : !pl.ok ? pl : { ok: true, pair: [pr.image, pl.image] };
    } else {
      images = { ok: false, error: "Both snapshots are needed for a diff; showing the panes side by side." };
    }
  }

  const scrollParam = arg(params, "scroll");
  let scroll = null;
  if (scrollParam !== undefined) {
    const n = (k) => finite(field(scrollParam, k)) ?? 0;
    const [fraction, target] = syncScroll(n("top"), n("referenceHeight"), n("localhostHeight"), n("viewportHeight"));
    scroll = { enabled: s.sync, fraction, localhostTop: s.sync ? target : null };
  }
  const base = (mode, degraded, list) => ({
    mode,
    blend: s.blend,
    rulers: s.rulers,
    reference,
    localhost,
    opacity: s.opacity,
    sync: s.sync,
    degraded,
    palette: { change: "#c2410c", match: "#16a34a" },
    scroll,
    warnings: list,
  });

  if (!images.ok) {
    warnings.push(images.error);
    return { ...base("side-by-side", true, warnings), viewport: null, diff: null, drift: null, ruler: null };
  }
  const result = analyze(images.pair[0], images.pair[1], s);
  return { ...base(s.mode, false, [...warnings, ...result.warnings]), ...result.fields };
}

// --- Live helpers ------------------------------------------------------------------

/**
 * Convert canvas `ImageData` to an {@link Image}.
 * @param {{ width: number, height: number, data: ArrayLike<number> }} imageData
 * @param {number} [dpr]
 * @returns {Image}
 */
export function fromImageData(imageData, dpr = 1) {
  const px = [];
  const { data } = imageData;
  for (let i = 0; i < data.length; i += 4) px.push([data[i], data[i + 1], data[i + 2], data[i + 3]]);
  return { width: imageData.width, height: imageData.height, dpr, px };
}

/**
 * Diff two canvases' `ImageData` with the same pipeline as {@link compare}.
 * @param {ImageData} reference
 * @param {ImageData} localhost
 * @param {{ mode?: string, blend?: string, opacity?: number, threshold?: number, rulers?: boolean, dpr?: number }} [options]
 */
export function analyzeImageData(reference, localhost, options = {}) {
  const warnings = [];
  const s = settingsFrom(options, warnings);
  const dpr = finite(options.dpr) ?? 1;
  const result = analyze(fromImageData(reference, dpr), fromImageData(localhost, dpr), s);
  return { ...result, warnings: [...warnings, ...result.warnings] };
}

/**
 * Paint an {@link analyze} overlay into a 2D canvas context.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ overlay: Uint8Array, width: number, height: number }} result
 */
export function renderOverlay(ctx, result) {
  const image = ctx.createImageData(result.width, result.height);
  for (let i = 0; i < result.width * result.height; i += 1) {
    image.data[i * 4] = result.overlay[i * 3];
    image.data[i * 4 + 1] = result.overlay[i * 3 + 1];
    image.data[i * 4 + 2] = result.overlay[i * 3 + 2];
    image.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return image;
}

/**
 * The "drag to compare" picture: the reference left of `ratio` (0–1 of the
 * width), the current page right of it, with a 2 px orange seam. Both
 * images are read at the smaller common size.
 * @param {{ width: number, height: number, data: ArrayLike<number> }} reference
 * @param {{ width: number, height: number, data: ArrayLike<number> }} current
 * @param {number} ratio
 * @returns {{ width: number, height: number, data: Uint8ClampedArray, seam: number }}
 */
export function splitComposite(reference, current, ratio) {
  const width = Math.max(0, Math.min(reference.width, current.width));
  const height = Math.max(0, Math.min(reference.height, current.height));
  const r = Number.isFinite(Number(ratio)) ? Math.min(Math.max(Number(ratio), 0), 1) : 0.5;
  const seam = Math.round(width * r);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const out = (y * width + x) * 4;
      if (Math.abs(x - seam) < 1 && width > 2) {
        data.set([255, 79, 0, 255], out);
        continue;
      }
      const src = x < seam ? reference : current;
      const i = (y * src.width + x) * 4;
      data[out] = src.data[i];
      data[out + 1] = src.data[i + 1];
      data[out + 2] = src.data[i + 2];
      data[out + 3] = 255;
    }
  }
  return { width, height, data, seam };
}

/** At most this many projects keep a remembered reference. */
export const MAX_REMEMBERED = 8;

/**
 * The project a page belongs to, for remembering its reference: the origin
 * of an http(s) or file address (`http://localhost:5173`), else `null`.
 * @param {string} url
 * @returns {string | null}
 */
export function projectKey(url) {
  try {
    const u = new URL(String(url));
    if (u.protocol === "file:") return `file://${u.pathname.replace(/\/[^/]*$/, "/")}`;
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * Remember `entry` (a reference picture) for `key`, keeping the
 * {@link MAX_REMEMBERED} most recent projects. Returns a new map.
 * @param {Record<string, { at: number }> | null | undefined} refs
 * @param {string} key
 * @param {{ dataUrl: string, at: number, label?: string }} entry
 * @param {number} [max]
 * @returns {Record<string, { dataUrl: string, at: number, label?: string }>}
 */
export function rememberReference(refs, key, entry, max = MAX_REMEMBERED) {
  const all = { ...(refs && typeof refs === "object" ? refs : {}), [key]: entry };
  const keep = Object.entries(all)
    .filter(([, v]) => v && typeof v.dataUrl === "string" && v.dataUrl.startsWith("data:image/"))
    .sort((a, b) => (Number(b[1].at) || 0) - (Number(a[1].at) || 0))
    .slice(0, max);
  return Object.fromEntries(keep);
}

/** Keyboard shortcuts of the live view. */
export const SHORTCUTS = Object.freeze([
  { keys: "[ / ]", action: "Opacity −/+ 0.1" },
  { keys: "Shift+[ / Shift+]", action: "Opacity −/+ 0.25" },
  { keys: "1 / 2 / 3", action: "Split, onion, diff-only mode" },
  { keys: "R", action: "Toggle rulers" },
  { keys: "S", action: "Toggle scroll sync" },
]);

/**
 * Step the opacity for a key press, or return `null` when the key is not an
 * opacity shortcut.
 * @param {number} opacity
 * @param {{ key: string, shiftKey?: boolean, code?: string }} event
 * @returns {number | null}
 */
export function stepOpacity(opacity, event) {
  const down = event.key === "[" || event.key === "{" || event.code === "BracketLeft";
  const up = event.key === "]" || event.key === "}" || event.code === "BracketRight";
  if (!down && !up) return null;
  const step = event.shiftKey ? 0.25 : 0.1;
  return roundTo(Math.min(Math.max(opacity + (up ? step : -step), 0), 1), 2);
}

/**
 * Build the live split/onion/diff view inside `container`.
 *
 * Both sites load in iframes. Scroll sync and pixel capture need same-origin
 * frames; a cross-origin reference degrades to side by side (reported through
 * `onChange`).
 *
 * @param {HTMLElement} container
 * @param {{ reference: string, localhost?: string, mode?: string, opacity?: number, rulers?: boolean,
 *   sync?: boolean, onChange?: (state: object) => void }} options
 */
export function createOnionSkin(container, options) {
  const doc = container.ownerDocument;
  const state = {
    mode: options.mode ?? "split",
    opacity: options.opacity ?? 0.5,
    rulers: options.rulers ?? true,
    sync: options.sync ?? true,
    degraded: false,
  };
  const root = doc.createElement("div");
  root.className = "ox-onion";
  const frames = ["reference", "localhost"].map((name) => {
    const frame = doc.createElement("iframe");
    frame.title = name === "reference" ? "Reference site" : "Localhost build";
    frame.src = name === "reference" ? options.reference : (options.localhost ?? "http://localhost:3000");
    frame.dataset.pane = name;
    root.appendChild(frame);
    return frame;
  });
  const ruler = doc.createElement("div");
  ruler.className = "ox-onion-ruler";
  ruler.setAttribute("aria-hidden", "true");
  root.appendChild(ruler);
  container.appendChild(root);

  const sameOrigin = (frame) => {
    try {
      return Boolean(frame.contentDocument);
    } catch {
      return false;
    }
  };

  const apply = () => {
    if (!sameOrigin(frames[0])) state.degraded = true;
    const mode = state.degraded ? "side-by-side" : state.mode;
    root.dataset.mode = mode;
    const [ref, loc] = frames;
    const stacked = mode === "onion" || mode === "diff";
    ref.style.position = loc.style.position = stacked ? "absolute" : "relative";
    ref.style.inset = loc.style.inset = stacked ? "0" : "";
    ref.style.width = loc.style.width = stacked ? "100%" : "50%";
    loc.style.opacity = stacked ? String(state.opacity) : "1";
    loc.style.mixBlendMode = mode === "diff" ? "difference" : "normal";
    ruler.hidden = !state.rulers;
    ruler.style.backgroundImage = state.rulers
      ? "repeating-linear-gradient(90deg, oklch(67% 0.222 37.4 / 0.5) 0 1px, transparent 1px 10px), repeating-linear-gradient(0deg, oklch(67% 0.222 37.4 / 0.5) 0 1px, transparent 1px 10px)"
      : "";
    try {
      options.onChange?.({ ...state, mode });
    } catch {
      /* consumer errors must never break the view */
    }
  };

  const onScroll = () => {
    if (!state.sync || state.degraded) return;
    try {
      const from = frames[0].contentWindow;
      const to = frames[1].contentWindow;
      const [, top] = syncScroll(
        from.scrollY,
        from.document.documentElement.scrollHeight,
        to.document.documentElement.scrollHeight,
        from.innerHeight,
      );
      to.scrollTo(0, top);
    } catch {
      state.degraded = true;
      apply();
    }
  };
  frames[0].addEventListener("load", () => {
    try {
      frames[0].contentWindow.addEventListener("scroll", onScroll, { passive: true });
    } catch {
      state.degraded = true;
    }
    apply();
  });

  const onKeyDown = (event) => {
    const next = stepOpacity(state.opacity, event);
    if (next !== null) state.opacity = next;
    else if (event.key === "1") state.mode = "split";
    else if (event.key === "2") state.mode = "onion";
    else if (event.key === "3") state.mode = "diff";
    else if (event.key === "r" || event.key === "R") state.rulers = !state.rulers;
    else if (event.key === "s" || event.key === "S") state.sync = !state.sync;
    else return;
    event.preventDefault?.();
    apply();
  };
  root.tabIndex = 0;
  root.addEventListener("keydown", onKeyDown);
  apply();

  return {
    get state() {
      return { ...state };
    },
    setMode(mode) {
      if (MODES.includes(mode)) state.mode = mode;
      apply();
    },
    setOpacity(value) {
      state.opacity = roundTo(Math.min(Math.max(Number(value) || 0, 0), 1), 2);
      apply();
    },
    destroy() {
      root.removeEventListener("keydown", onKeyDown);
      root.remove();
    },
  };
}

export default {
  id: "m04",
  name: "Onion Skin Split",
  summary: "Overlay a reference site over localhost with pixel-diff blending and alignment rulers.",
  keyboardShortcut: "Alt+O",
  targetFiles: [
    "browser-ui/src/capabilities/m04-onion-skin-split/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m04_onion_skin_split.rs",
    "docs/specs/m04.md",
  ],

  ping() {
    return { id: this.id, name: this.name, ok: true };
  },

  describe() {
    return {
      id: this.id,
      name: this.name,
      summary: this.summary,
      keyboardShortcut: this.keyboardShortcut,
      targetFiles: this.targetFiles,
    };
  },

  executeSample(params = {}) {
    return compare(params);
  },
};
