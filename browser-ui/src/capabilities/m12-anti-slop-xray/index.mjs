/**
 * m12 — Anti-Slop X-Ray.
 *
 * A live `/100` UI craft auditor covering WCAG contrast, CLS, tap-target size,
 * spacing rhythm, and anti-AI-slop visual and copy signals.
 *
 * - {@link audit} is a byte-for-byte twin of
 *   `crates/oxidefox-daemon/src/capabilities/m12_anti_slop_xray.rs`
 *   (checked by `scripts/parity.mjs`): it scores a flat list of element
 *   measurements.
 * - {@link scanPage} measures a live document into that list (read-only,
 *   bounded, skipping hidden elements), {@link observeLayoutShifts} collects
 *   `layout-shift` entries, and {@link watchAudit} re-audits on significant
 *   DOM changes and publishes the score as telemetry.
 *
 * ## Checks and weights
 *
 * | rule            | weight | score (`0..1`)                              | pass when            |
 * |-----------------|-------:|---------------------------------------------|----------------------|
 * | `contrast-aa`   |     35 | share of text elements meeting WCAG         | every element passes |
 * | `tap-target`    |     20 | share of interactive targets ≥ 24×24 px     | every target passes  |
 * | `cls`           |     20 | `1` at ≤ 0.1, `0` at ≥ 0.25, linear between | CLS ≤ 0.1            |
 * | `spacing-scale` |     15 | share of spacing values on the `base` grid  | share ≥ 0.9          |
 * | `slop`          |     10 | `1 − 0.25 × signals` (floored at 0)         | no signals           |
 */

import { composite, contrastRatio, formatNumber, parseColor, rgbToOklch, roundTo, toHex } from "../../core/color.mjs";
import { computeSelector } from "../../core/dom-distiller.mjs";

/** At most this many elements are audited per tick. */
export const MAX_ELEMENTS = 2000;
/** At most this many failures are listed per check. */
export const MAX_FAILURES = 10;
/** WCAG 2.2 SC 2.5.8 minimum target size (AA), in CSS px. */
export const MIN_TARGET = 24;
/** The comfortable target size most platform guidelines recommend. */
export const RECOMMENDED_TARGET = 44;

const WEIGHTS = [
  ["contrast-aa", 35],
  ["tap-target", 20],
  ["cls", 20],
  ["spacing-scale", 15],
  ["slop", 10],
];
const INTERACTIVE_TAGS = ["a", "button", "input", "select", "textarea", "summary"];
const INTERACTIVE_ROLES = ["button", "link", "checkbox", "radio", "tab", "menuitem", "switch", "option"];
const COLOR_FUNCTIONS = ["rgb", "rgba", "hsl", "hsla", "oklch"];
const WHITE = Object.freeze({ r: 1, g: 1, b: 1, a: 1 });
const ASCII_WS = /[ \t\n\r\u000b\u000c]/;

/** Marketing filler that generated pages overuse. */
export const BUZZWORDS = [
  "unlock", "seamless", "seamlessly", "elevate", "supercharge", "revolutionize", "game-changer",
  "next-level", "empower", "cutting-edge", "effortless", "effortlessly", "leverage", "fast-paced",
];

const asciiLower = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
const isAsciiAlnum = (c) => c !== undefined && /^[A-Za-z0-9]$/.test(c);

function field(value, key) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;
}
function finite(v) {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}
function textOf(v, key) {
  const s = field(v, key);
  return typeof s === "string" ? s : "";
}
/** Args-style lookup: nested `params` first, then the top level; `null` is absent. */
function arg(params, key) {
  const nested = field(params, "params");
  const fromNested = field(nested, key);
  const v = fromNested !== undefined && fromNested !== null ? fromNested : field(params, key);
  return v === null ? undefined : v;
}
const argStr = (p, k) => {
  const v = arg(p, k);
  return typeof v === "string" && v.trim() !== "" ? v : undefined;
};

/** Collapse runs of ASCII whitespace and trim. */
function cleanText(s) {
  return s.split(ASCII_WS).filter((w) => w !== "").join(" ");
}

function toElement(v) {
  const tag = asciiLower(textOf(v, "tag"));
  const role = asciiLower(textOf(v, "role"));
  const flag = field(v, "interactive");
  const interactive = typeof flag === "boolean" ? flag : INTERACTIVE_TAGS.includes(tag) || INTERACTIVE_ROLES.includes(role);
  const sel = textOf(v, "selector");
  const spacing = field(v, "spacing");
  return {
    selector: sel !== "" ? sel : tag !== "" ? tag : "(element)",
    tag,
    text: cleanText(textOf(v, "text")),
    color: parseColor(textOf(v, "color")),
    background: parseColor(textOf(v, "background")),
    fontSize: finite(field(v, "fontSize")) ?? 16,
    fontWeight: finite(field(v, "fontWeight")) ?? 400,
    rect: ["x", "y", "width", "height"].map((k) => finite(field(v, k))),
    hidden: field(v, "hidden") === true,
    interactive,
    inline: field(v, "inline") === true,
    radius: finite(field(v, "radius")) ?? 0,
    spacing: Array.isArray(spacing) ? spacing.map(finite).filter((n) => n !== undefined && n > 0) : [],
    backgroundImage: textOf(v, "backgroundImage"),
    boxShadow: textOf(v, "boxShadow"),
  };
}

function invisible(e, viewportWidth) {
  if (e.hidden) return true;
  const [x, y, w, h] = e.rect;
  if ((w !== undefined && w <= 0) || (h !== undefined && h <= 0)) return true;
  if (x !== undefined && w !== undefined && (x + w <= 0 || (viewportWidth !== undefined && x >= viewportWidth))) return true;
  return y !== undefined && h !== undefined && y + h <= 0;
}

const failure = (selector, detail) => ({ selector, detail });
const isLargeText = (e) => e.fontSize >= 24 || (e.fontSize >= 18.66 && e.fontWeight >= 700);

function checkContrast(visible, pageBg, enhanced) {
  let audited = 0;
  let passing = 0;
  let worst;
  const failures = [];
  for (const e of visible) {
    if (e.text === "" || !e.color) continue;
    const fg = e.color;
    const bg = e.background ? (e.background.a < 1 ? composite(e.background, pageBg) : e.background) : pageBg;
    const ratio = contrastRatio(fg, bg);
    const large = isLargeText(e);
    const min = enhanced ? (large ? 4.5 : 7) : large ? 3 : 4.5;
    audited += 1;
    worst = worst === undefined ? ratio : Math.min(worst, ratio);
    if (ratio >= min) passing += 1;
    else if (failures.length < MAX_FAILURES) {
      const shown = fg.a < 1 ? composite(fg, bg) : fg;
      failures.push(
        failure(e.selector, `${formatNumber(ratio, 2)}:1 < ${formatNumber(min, 1)}:1 (${toHex(shown)} on ${toHex(bg)}${large ? ", large text" : ""})`),
      );
    }
  }
  if (audited === 0) return null;
  return {
    score: passing / audited,
    pass: passing === audited,
    value: roundTo(worst ?? 21, 2),
    threshold: enhanced ? 7 : 4.5,
    audited,
    failures,
  };
}

function checkTargets(visible) {
  let audited = 0;
  let passing = 0;
  let comfortable = 0;
  const failures = [];
  for (const e of visible) {
    if (!e.interactive || e.inline) continue;
    const [, , w, h] = e.rect;
    if (w === undefined || h === undefined) continue;
    audited += 1;
    if (w >= RECOMMENDED_TARGET && h >= RECOMMENDED_TARGET) comfortable += 1;
    if (w >= MIN_TARGET && h >= MIN_TARGET) passing += 1;
    else if (failures.length < MAX_FAILURES) {
      failures.push(failure(e.selector, `${formatNumber(w, 1)}×${formatNumber(h, 1)} px < ${MIN_TARGET}×${MIN_TARGET} px`));
    }
  }
  if (audited === 0) return null;
  return {
    score: passing / audited,
    pass: passing === audited,
    value: { passing, comfortable },
    threshold: MIN_TARGET,
    audited,
    failures,
  };
}

/**
 * Cumulative Layout Shift with the web-vitals session-window rule: shifts
 * less than 1 s apart join a window of at most 5 s; CLS is the largest
 * window. Shifts right after user input are ignored.
 * @param {object[]} entries `{ value, startTime, hadRecentInput }`
 * @returns {[number, number]} CLS and the number of counted shifts
 */
export function cumulativeLayoutShift(entries) {
  let best = 0;
  let current = 0;
  let first = 0;
  let last = 0;
  let counted = 0;
  for (const e of entries) {
    const value = finite(field(e, "value"));
    if (value === undefined || !(value >= 0)) continue;
    if (field(e, "hadRecentInput") === true) continue;
    const t = finite(field(e, "startTime")) ?? last;
    if (counted > 0 && t - last < 1000 && t - first < 5000) current += value;
    else {
      current = value;
      first = t;
    }
    last = t;
    counted += 1;
    best = Math.max(best, current);
  }
  return [best, counted];
}

function checkCls(a) {
  const direct = finite(arg(a, "cls"));
  const shifts = arg(a, "layoutShifts");
  let cls;
  let audited;
  if (direct !== undefined && direct >= 0) {
    cls = direct;
    audited = 1;
  } else if (Array.isArray(shifts)) {
    const [value, counted] = cumulativeLayoutShift(shifts);
    cls = value;
    audited = Math.max(counted, 1);
  } else {
    return null;
  }
  const score = cls <= 0.1 ? 1 : cls >= 0.25 ? 0 : (0.25 - cls) / 0.15;
  return {
    score,
    pass: cls <= 0.1,
    value: roundTo(cls, 3),
    threshold: 0.1,
    audited,
    failures: cls > 0.1 ? [failure("document", `CLS ${formatNumber(cls, 3)} > 0.1`)] : [],
  };
}

function checkSpacing(visible, base) {
  let audited = 0;
  let onGrid = 0;
  const failures = [];
  const seen = [];
  for (const e of visible) {
    for (const v of e.spacing) {
      audited += 1;
      const r = v % base;
      if (v <= 2 || r < 0.05 || base - r < 0.05) {
        onGrid += 1;
        continue;
      }
      if (failures.length < MAX_FAILURES && !seen.some(([s, x]) => s === e.selector && x === v)) {
        seen.push([e.selector, v]);
        failures.push(failure(e.selector, `${formatNumber(v, 2)}px is off the ${formatNumber(base, 2)}px grid`));
      }
    }
  }
  if (audited === 0) return null;
  const score = onGrid / audited;
  return { score, pass: score >= 0.9, value: roundTo(score, 3), threshold: 0.9, audited, failures };
}

/**
 * Pull every parseable color (`#hex`, `rgb()`, `rgba()`, `hsl()`, `hsla()`,
 * `oklch()`) out of a CSS value such as a gradient or a shadow list.
 * @param {string} css
 * @returns {object[]} Rgba colors
 */
export function extractColors(css) {
  const chars = Array.from(css);
  const out = [];
  let i = 0;
  const isHex = (c) => c !== undefined && /^[0-9A-Fa-f]$/.test(c);
  const isAlpha = (c) => c !== undefined && /^[A-Za-z]$/.test(c);
  while (i < chars.length) {
    const c = chars[i];
    if (c === "#") {
      const start = i;
      i += 1;
      while (isHex(chars[i])) i += 1;
      const parsed = parseColor(chars.slice(start, i).join(""));
      if (parsed) out.push(parsed);
      continue;
    }
    if (isAlpha(c)) {
      const start = i;
      while (i < chars.length && (isAsciiAlnum(chars[i]) || chars[i] === "-")) i += 1;
      const word = asciiLower(chars.slice(start, i).join(""));
      if (chars[i] === "(" && COLOR_FUNCTIONS.includes(word)) {
        let end = i;
        while (end < chars.length && chars[end] !== ")") end += 1;
        if (end < chars.length) {
          const parsed = parseColor(chars.slice(start, end + 1).join(""));
          if (parsed) out.push(parsed);
          i = end + 1;
        }
      }
      continue;
    }
    i += 1;
  }
  return out;
}

/**
 * The largest `<number>px` length in a CSS value (e.g. a shadow's blur).
 * @param {string} css
 * @returns {number}
 */
export function maxPx(css) {
  const chars = Array.from(css);
  let best = 0;
  let i = 0;
  const numeric = (c) => c !== undefined && ((c >= "0" && c <= "9") || c === ".");
  while (i < chars.length) {
    if (numeric(chars[i])) {
      const start = i;
      while (numeric(chars[i])) i += 1;
      const token = chars.slice(start, i).join("");
      if (chars[i] === "p" && chars[i + 1] === "x") {
        const n = Number(token);
        if (!Number.isNaN(n)) best = Math.max(best, n);
      }
      continue;
    }
    i += 1;
  }
  return best;
}

function isEmoji(cp) {
  return (cp >= 0x1f000 && cp <= 0x1faff) || (cp >= 0x2600 && cp <= 0x27bf);
}

function containsWord(text, word) {
  let from = 0;
  for (;;) {
    const start = text.indexOf(word, from);
    if (start === -1) return false;
    const end = start + word.length;
    if (!isAsciiAlnum(text[start - 1]) && !isAsciiAlnum(text[end])) return true;
    from = start + Math.max(word.length, 1);
  }
}

function slopSignals(visible) {
  const signals = [];
  const purple = (c) => {
    const o = rgbToOklch(c);
    return o.c >= 0.1 && o.h >= 260 && o.h <= 330;
  };
  const gradient = visible.find((e) => e.backgroundImage.includes("gradient(") && extractColors(e.backgroundImage).some(purple));
  if (gradient) signals.push(["ai-gradient", `Purple/violet gradient on ${gradient.selector}.`]);

  const corpus = visible.map((e) => asciiLower(e.text)).join(" \n ");
  const hits = BUZZWORDS.filter((w) => containsWord(corpus, w));
  if (hits.length >= 2) signals.push(["generic-copy", `Marketing filler: ${hits.map((w) => `"${w}"`).join(", ")}.`]);

  const radii = visible.map((e) => e.radius).filter((r) => r > 0);
  if (radii.length >= 6) {
    let best = [0, 0];
    for (const r of radii) {
      const n = radii.filter((x) => x === r).length;
      if (n > best[0] || (n === best[0] && r < best[1])) best = [n, r];
    }
    if (best[1] >= 12 && best[0] >= 0.8 * radii.length) {
      signals.push(["uniform-radius", `${best[0]} of ${radii.length} rounded boxes share a ${formatNumber(best[1], 2)}px radius.`]);
    }
  }

  const emojiHeadings = visible.filter(
    (e) => /^h[1-6]$/.test(e.tag) && e.text !== "" && isEmoji(e.text.codePointAt(0)),
  ).length;
  if (emojiHeadings >= 2) signals.push(["emoji-headings", `${emojiHeadings} headings start with an emoji.`]);

  const glows = visible.filter(
    (e) => e.boxShadow !== "" && maxPx(e.boxShadow) >= 20 && extractColors(e.boxShadow).some((c) => rgbToOklch(c).c >= 0.1),
  ).length;
  if (glows >= 3) signals.push(["glow-shadows", `${glows} elements use saturated glow shadows.`]);
  return signals;
}

function checkSlop(visible) {
  if (visible.length === 0) return null;
  const signals = slopSignals(visible);
  return {
    outcome: {
      score: Math.max(0, 1 - 0.25 * signals.length),
      pass: signals.length === 0,
      value: signals.length,
      threshold: 0,
      audited: visible.length,
      failures: signals.map(([s, d]) => failure("document", `${s}: ${d}`)),
    },
    signals,
  };
}

/**
 * Map a `/100` score to a severity.
 * @param {number} score
 * @returns {"pass" | "warn" | "fail"}
 */
export function severity(score) {
  return score >= 90 ? "pass" : score >= 70 ? "warn" : "fail";
}

/** Built-in deterministic page; mirrors `sample_input()` in Rust. */
export const SAMPLE_INPUT = Object.freeze({
  viewport: { width: 1440, height: 900 },
  pageBackground: "#09090b",
  elements: [
    { selector: "h1.hero-title", tag: "h1", text: "Ship interfaces that feel crafted", color: "#f4f4f6", background: "#09090b", fontSize: 48, fontWeight: 700, x: 120, y: 80, width: 720, height: 58, spacing: [24, 18] },
    { selector: "p.lede", tag: "p", text: "Craft-first tooling for teams who sweat the details.", color: "#a1a1aa", background: "#09090b", fontSize: 18, x: 120, y: 162, width: 640, height: 28, spacing: [16, 14] },
    { selector: "button.cta", tag: "button", text: "Start building", color: "#09090b", background: "#ff4f00", fontSize: 16, fontWeight: 600, x: 120, y: 222, width: 148, height: 44, radius: 12, spacing: [12, 20] },
    { selector: "nav > a.docs", tag: "a", text: "Docs", color: "#f4f4f6", background: "rgba(0, 0, 0, 0)", fontSize: 16, x: 1240, y: 24, width: 48, height: 32, spacing: [10] },
    { selector: "div.feature-card", tag: "div", background: "#18181b", backgroundImage: "linear-gradient(135deg, rgb(124, 58, 237), rgb(37, 99, 235))", x: 120, y: 320, width: 400, height: 240, radius: 12, spacing: [32] },
    { selector: "div.cookie-banner", tag: "div", text: "We use cookies", color: "#777777", background: "#888888", hidden: true, spacing: [7] },
    { selector: "button.offscreen", tag: "button", text: "Skip", color: "#000000", background: "#000000", x: -500, y: 0, width: 10, height: 10 },
  ],
  layoutShifts: [
    { value: 0.03, startTime: 1200, hadRecentInput: false },
    { value: 0.01, startTime: 1500, hadRecentInput: false },
    { value: 0.2, startTime: 3000, hadRecentInput: true },
  ],
});

/**
 * Score element measurements into a `/100` craft report.
 * @param {object} [params] `{ elements?, layoutShifts?, cls?, viewport?, pageBackground?, spacingBase?, prefersContrast? }`
 * @returns {object} `{ score, severity, checks, signals, audited, level, summary, notes }`
 */
export function audit(params = {}) {
  const hasInput = Array.isArray(arg(params, "elements")) || Array.isArray(arg(params, "layoutShifts")) || finite(arg(params, "cls")) !== undefined;
  const a = hasInput ? params : SAMPLE_INPUT;
  const notes = [];
  if (!hasInput) notes.push("No measurements were supplied; audited the built-in sample page.");

  const enhanced = (argStr(params, "prefersContrast") ?? argStr(a, "prefersContrast")) === "more";
  const bgStr = argStr(a, "pageBackground");
  const parsedBg = bgStr === undefined ? null : parseColor(bgStr);
  const pageBg = parsedBg ? composite(parsedBg, WHITE) : WHITE;
  const baseArg = finite(arg(a, "spacingBase"));
  const base = baseArg !== undefined && baseArg >= 1 ? baseArg : 4;
  const vw = finite(field(arg(a, "viewport"), "width"));
  const viewportWidth = vw !== undefined && vw > 0 ? vw : undefined;

  const rawArg = arg(a, "elements");
  const raw = Array.isArray(rawArg) ? rawArg : [];
  if (raw.length > MAX_ELEMENTS) notes.push(`Audited the first ${MAX_ELEMENTS} of ${raw.length} elements.`);
  const elements = raw.slice(0, MAX_ELEMENTS).map(toElement);
  const visible = elements.filter((e) => !invisible(e, viewportWidth));

  const slop = checkSlop(visible);
  const outcomes = [checkContrast(visible, pageBg, enhanced), checkTargets(visible), checkCls(a), checkSpacing(visible, base), slop?.outcome ?? null];

  const checks = [];
  let earned = 0;
  let total = 0;
  const failing = [];
  WEIGHTS.forEach(([rule, weight], idx) => {
    const o = outcomes[idx];
    if (o) {
      earned += weight * o.score;
      total += weight;
      if (!o.pass) failing.push(rule);
      checks.push({
        rule, weight, measured: true, pass: o.pass, score: roundTo(o.score, 3),
        value: o.value, threshold: o.threshold, audited: o.audited, failures: o.failures,
      });
    } else {
      notes.push(`${rule} was not measured and is excluded from the score.`);
      checks.push({ rule, weight, measured: false, pass: null, score: null, value: null, threshold: null, audited: 0, failures: [] });
    }
  });
  let score;
  let sev;
  if (total > 0) {
    score = roundTo((earned / total) * 100, 0);
    sev = severity(score);
  } else {
    notes.push("Nothing measurable was supplied; returning a neutral score.");
    score = 50;
    sev = "warn";
  }
  let summary = `${score}/100 (${sev}). Failing: ${failing.join(", ")}.`;
  if (total === 0) summary = `${score}/100 (${sev}). Nothing was measurable.`;
  else if (failing.length === 0) summary = `${score}/100 (${sev}). Every measured check passes.`;

  return {
    score,
    severity: sev,
    checks,
    signals: (slop?.signals ?? []).map(([signal, detail]) => ({ signal, detail })),
    audited: { elements: elements.length, visible: visible.length, skipped: elements.length - visible.length },
    level: enhanced ? "AAA" : "AA",
    summary,
    notes,
  };
}

/**
 * An audit report as Markdown, for an issue or a pull request: the score,
 * a table of checks, the first failing elements of each, and the slop tells.
 * @param {ReturnType<typeof audit>} report
 * @param {{ url?: string, date?: string }} [where]
 * @returns {string}
 */
export function reportMarkdown(report, where = {}) {
  const cell = (v) => String(v ?? "—").replace(/\|/g, "\\|").replace(/\s+/g, " ");
  const lines = [`## Anti-slop X-Ray: ${report?.score ?? "?"}/100 (${report?.severity ?? "?"})`, ""];
  if (where.url) lines.push(`Page: ${where.url}${where.date ? ` · ${where.date}` : ""}`, "");
  if (report?.summary) lines.push(report.summary, "");
  lines.push("| Check | Value | Threshold | Result |", "|---|---|---|---|");
  for (const c of report?.checks ?? []) {
    const result = c.measured === false ? "not measured" : c.pass ? "✅ pass" : "❌ fail";
    lines.push(`| ${cell(c.rule)} | ${cell(c.value)} | ${cell(c.threshold)} | ${result} |`);
  }
  const failing = (report?.checks ?? []).filter((c) => c.pass === false && c.failures?.length);
  if (failing.length) {
    lines.push("", "### To fix");
    for (const c of failing) {
      lines.push("", `**${c.rule}**`);
      for (const f of c.failures.slice(0, 5)) {
        const what = typeof f === "string" ? f : [f.selector && `\`${f.selector}\``, f.detail].filter(Boolean).join(" — ");
        lines.push(`- ${cell(what || JSON.stringify(f))}`);
      }
    }
  }
  if (report?.signals?.length) {
    lines.push("", "### Slop tells");
    for (const s of report.signals) lines.push(`- ${cell(s.signal)}: ${cell(s.detail)}`);
  }
  return `${lines.join("\n")}\n`;
}

// --- Live page measurement ---------------------------------------------------

const px = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};

function ownText(el) {
  let text = "";
  for (const node of el.childNodes ?? []) if (node.nodeType === 3) text += node.textContent ?? "";
  return text.trim();
}

function effectiveBackground(el, view) {
  for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
    const bg = view.getComputedStyle(node).backgroundColor;
    const parsed = bg ? parseColor(bg) : null;
    if (parsed && parsed.a > 0) return bg;
  }
  return "";
}

/**
 * Measure a live document into `audit` input. Read-only and bounded; hidden
 * elements (`display: none`, `visibility: hidden`, `opacity: 0`) are flagged
 * so the audit skips them.
 * @param {Document} doc
 * @param {{ view?: Window, maxElements?: number, layoutShifts?: object[] }} [options]
 * @returns {object} params for {@link audit}
 */
export function scanPage(doc, options = {}) {
  const view = options.view ?? doc.defaultView ?? globalThis;
  const max = Math.min(options.maxElements ?? MAX_ELEMENTS, MAX_ELEMENTS);
  const scrollX = view.scrollX ?? 0;
  const scrollY = view.scrollY ?? 0;
  const elements = [];
  const all = doc.body ? doc.body.querySelectorAll("*") : [];
  for (const el of all) {
    if (elements.length >= max) break;
    const tag = String(el.tagName ?? "").toLowerCase();
    if (["script", "style", "template", "noscript", "meta", "link"].includes(tag)) continue;
    const cs = view.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const text = ownText(el);
    const parentText = tag === "a" && el.parentElement ? ownText(el.parentElement) : "";
    const spacing = [
      cs.marginTop, cs.marginRight, cs.marginBottom, cs.marginLeft,
      cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft,
      cs.rowGap, cs.columnGap,
    ].map(px).filter((n) => n > 0);
    const weight = cs.fontWeight === "bold" ? 700 : px(cs.fontWeight) || 400;
    const item = {
      selector: computeSelector(el),
      tag,
      text,
      color: cs.color ?? "",
      background: effectiveBackground(el, view),
      fontSize: px(cs.fontSize) || 16,
      fontWeight: weight,
      x: rect.left + scrollX,
      y: rect.top + scrollY,
      width: rect.width,
      height: rect.height,
      hidden: el.hidden === true || cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0,
      inline: parentText !== "",
      radius: px(cs.borderTopLeftRadius),
      spacing,
    };
    const role = el.getAttribute?.("role");
    if (role) item.role = role;
    if (cs.backgroundImage && cs.backgroundImage !== "none") item.backgroundImage = cs.backgroundImage;
    if (cs.boxShadow && cs.boxShadow !== "none") item.boxShadow = cs.boxShadow;
    elements.push(item);
  }
  const prefersMore = typeof view.matchMedia === "function" && view.matchMedia("(prefers-contrast: more)").matches;
  const params = {
    elements,
    viewport: { width: view.innerWidth ?? 0, height: view.innerHeight ?? 0 },
    pageBackground: doc.body ? effectiveBackground(doc.body, view) || "#ffffff" : "#ffffff",
    prefersContrast: prefersMore ? "more" : "no-preference",
  };
  if (Array.isArray(options.layoutShifts)) params.layoutShifts = options.layoutShifts;
  return params;
}

/**
 * Collect `layout-shift` performance entries (buffered) for the CLS check.
 * @param {Window} [view]
 * @returns {{ entries: () => object[], disconnect: () => void }}
 */
export function observeLayoutShifts(view = globalThis) {
  const entries = [];
  let observer = null;
  if (typeof view.PerformanceObserver === "function") {
    try {
      observer = new view.PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          entries.push({ value: e.value, startTime: e.startTime, hadRecentInput: e.hadRecentInput === true });
        }
      });
      observer.observe({ type: "layout-shift", buffered: true });
    } catch {
      observer = null; // Layout Instability API unsupported.
    }
  }
  return {
    entries: () => entries.slice(),
    disconnect: () => observer?.disconnect(),
  };
}

/**
 * Audit now and again after significant DOM changes (debounced), publishing
 * each report on the bus as `m12:report` and `telemetry:m12` (`{ score, severity }`).
 * @param {Document} doc
 * @param {{ view?: Window, bus?: { emit(topic: string, payload: unknown): void }, debounceMs?: number, onReport?: (report: object) => void }} [options]
 * @returns {{ run: () => object, stop: () => void }}
 */
export function watchAudit(doc, options = {}) {
  const view = options.view ?? doc.defaultView ?? globalThis;
  const shifts = observeLayoutShifts(view);
  let timer = null;
  const run = () => {
    const report = audit(scanPage(doc, { view, layoutShifts: shifts.entries() }));
    options.bus?.emit("m12:report", report);
    options.bus?.emit("telemetry:m12", { score: report.score, severity: report.severity });
    options.onReport?.(report);
    return report;
  };
  let observer = null;
  if (typeof view.MutationObserver === "function" && doc.body) {
    observer = new view.MutationObserver(() => {
      if (timer !== null) view.clearTimeout(timer);
      timer = view.setTimeout(() => {
        timer = null;
        run();
      }, options.debounceMs ?? 500);
    });
    observer.observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style", "hidden"] });
  }
  run();
  return {
    run,
    stop() {
      observer?.disconnect();
      shifts.disconnect();
      if (timer !== null) view.clearTimeout(timer);
    },
  };
}

// --- Password fields ------------------------------------------------------------

/** At most this many password fields are checked per page. */
export const MAX_PASSWORD_FIELDS = 50;
/** `autocomplete` tokens that suit a password field. */
const PASSWORD_TOKENS = ["current-password", "new-password", "one-time-code"];
/** Hints (name, id, label) that the field creates or confirms a password. */
const NEW_PASSWORD_HINT = /new|confirm|repeat|retype|register|sign-?up|create|nouveau|nouvel|confirmer|inscription|cr[ée]er/i;
/** Hints that the field is a one-time code rather than a password. */
const OTP_HINT = /otp|one-?time|2fa|totp|verification|code/i;

/**
 * Advice for password fields whose `autocomplete` does not tell password
 * managers what they are: a missing or generic value (`on`, `off`, empty),
 * or a token meant for another kind of field. Advisory only: it does not
 * change the `/100` score, which stays a twin of the Rust audit.
 * @param {{ selector?: string, autocomplete?: string | null, hint?: string }[]} fields
 *   one entry per `<input type="password">`; `hint` joins its name, id and label
 * @returns {{ selector: string, autocomplete: string, suggest: string, problem: string }[]}
 */
export function passwordAdvice(fields) {
  const out = [];
  for (const f of (Array.isArray(fields) ? fields : []).slice(0, MAX_PASSWORD_FIELDS)) {
    const value = String(f?.autocomplete ?? "").trim().toLowerCase();
    const tokens = value.split(/\s+/).filter(Boolean);
    if (tokens.some((tok) => PASSWORD_TOKENS.includes(tok))) continue;
    const hint = String(f?.hint ?? "");
    const suggest = OTP_HINT.test(hint) && !/pass|mot de passe|mdp/i.test(hint) ? "one-time-code" : NEW_PASSWORD_HINT.test(hint) ? "new-password" : "current-password";
    const problem =
      tokens.length === 0 || value === "on"
        ? "no autocomplete hint: password managers have to guess"
        : tokens.includes("off")
          ? "autocomplete=off: browsers ignore it on password fields, and it blocks nothing useful"
          : `autocomplete="${value}" is meant for another kind of field`;
    out.push({ selector: String(f?.selector ?? "input[type=password]"), autocomplete: value, suggest, problem });
  }
  return out;
}

/**
 * Collect the password fields of a live document for {@link passwordAdvice}.
 * @param {Document} doc
 * @returns {{ selector: string, autocomplete: string | null, hint: string }[]}
 */
export function scanPasswordFields(doc) {
  const fields = [];
  for (const el of doc.querySelectorAll?.('input[type="password" i]') ?? []) {
    if (fields.length >= MAX_PASSWORD_FIELDS) break;
    const labels = Array.from(el.labels ?? [], (l) => l.textContent ?? "").join(" ");
    const hint = [el.getAttribute("name"), el.id, el.getAttribute("aria-label"), el.getAttribute("placeholder"), labels].filter(Boolean).join(" ");
    fields.push({ selector: computeSelector(el), autocomplete: el.getAttribute("autocomplete"), hint });
  }
  return fields;
}

export default {
  id: "m12",
  name: "Anti-Slop X-Ray",
  summary: "A live /100 UI craft auditor covering WCAG contrast, CLS, tap targets, and AI slop.",
  keyboardShortcut: "Alt+X",
  targetFiles: [
    "browser-ui/src/capabilities/m12-anti-slop-xray/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m12_anti_slop_xray.rs",
    "docs/specs/m12.md",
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

  /**
   * Audit `params.document` live when given, else the supplied measurements
   * (or the built-in sample page).
   */
  executeSample(params = {}) {
    if (params.document) return audit(scanPage(params.document, params));
    return audit(params);
  },
};
