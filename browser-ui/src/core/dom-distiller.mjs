/**
 * dom-distiller.mjs
 *
 * Turns a live DOM node into a clean, framework-agnostic capture object and an
 * AI prompt. This is the shared engine behind `m01` (Element Stealer) and
 * feeds `m05` (Visual Vibe Tweaker) targeting.
 *
 * The module has two halves:
 *
 * - **Live capture** ({@link capturePath}, {@link distillElement}) reads the
 *   DOM: it retargets into shadow roots, labels cross-origin frames, and reads
 *   attributes, inline styles, and computed styles. Capture is read-only.
 * - **Pure distillation** ({@link selectorFromPath}, {@link redactAttributes},
 *   {@link capComputed}, {@link summarizeMotion}, {@link buildPalette},
 *   {@link distillCapture}, {@link captureToPrompt}) is a faithful port of
 *   `crates/oxidefox-daemon/src/capabilities/m01_element_stealer.rs`; both
 *   produce identical output for the same capture.
 *
 * ## Selector algorithm
 *
 * Walk from the target up (at most 6 levels, stopping at `body`):
 *
 * 1. A **stable id** (not generated: no `:`, no leading digit, no run of 4+
 *    digits, at most 64 chars) anchors the selector and ends the walk.
 * 2. Otherwise use up to **two stable classes** (skipping `ox-*`, CSS-in-JS
 *    hashes like `css-1x2y3z`, and CSS-module suffixes like `Card__3xk9P`).
 * 3. With no stable class, use a **test hook** attribute (`data-testid`,
 *    `data-test`, `data-cy`, `data-qa`, `data-id`).
 * 4. Without a test hook, add `:nth-of-type(n)` when same-tag siblings exist.
 */

import { formatOklch, parseColor, rgbToOklch, toHex } from "./color.mjs";

/** Ancestors a generated selector may climb through. */
export const MAX_SELECTOR_DEPTH = 6;
/** At most this many computed-style properties are kept per capture. */
export const MAX_COMPUTED = 64;
/** Text longer than this many characters is cut with an ellipsis. */
export const MAX_TEXT = 200;
/** What replaces a secret value (password field, token in an address). */
export const REDACTED = "[REDACTED]";

const TEST_HOOKS = ["data-testid", "data-test", "data-cy", "data-qa", "data-id"];
const SENSITIVE_ATTRS = new Set(["nonce", "integrity", "data-auth", "data-session", "data-csrf"]);
const PRIORITY_PROPS = [
  "display", "position", "flex-direction", "justify-content", "align-items", "gap",
  "grid-template-columns", "width", "height", "max-width", "padding", "margin", "color",
  "background-color", "background-image", "border", "border-color", "border-radius",
  "box-shadow", "outline", "font-family", "font-size", "font-weight", "line-height",
  "letter-spacing", "text-align", "text-transform", "opacity", "transform", "transition",
  "transition-property", "transition-duration", "transition-timing-function", "animation",
  "animation-name", "animation-duration", "animation-iteration-count", "will-change",
  "z-index", "overflow",
];
const PRIORITY_SET = new Set(PRIORITY_PROPS);
const NEUTRAL_VALUES = new Set([
  "", "none", "normal", "auto", "0px", "0", "initial", "inherit", "unset", "rgba(0, 0, 0, 0)",
]);
const COLOR_PROPS = ["color", "background-color", "border-color", "outline-color", "fill", "stroke"];
const SEMANTIC_ATTR = (k) => k === "role" || k.startsWith("aria-") || k === "type" || k === "href";

/** Minimal CSS identifier escaper (backslash before any non `[A-Za-z0-9_-]`). */
export function cssEscape(value) {
  return String(value).replace(/([^a-zA-Z0-9_-])/g, "\\$1");
}

/** Whether an id is stable enough to anchor a selector. */
export function isStableId(id) {
  if (!id || id.length > 64 || id.includes(":")) return false;
  if (/^[0-9]/.test(id)) return false;
  return !/[0-9]{4}/.test(id);
}

/** Whether a class name looks machine-generated. */
export function isVolatileClass(cls) {
  if (cls.startsWith("ox-")) return true;
  for (const prefix of ["css-", "sc-", "jsx-", "emotion-", "svelte-", "astro-"]) {
    if (cls.startsWith(prefix)) {
      const rest = cls.slice(prefix.length);
      if (rest.length >= 4 && /[0-9]/.test(rest)) return true;
    }
  }
  const idx = cls.lastIndexOf("__");
  if (idx !== -1) {
    const suffix = cls.slice(idx + 2);
    if (suffix.length >= 5 && /[0-9]/.test(suffix)) return true;
  }
  return false;
}

/**
 * @typedef {Object} PathNode
 * @property {string} tag
 * @property {string} [id]
 * @property {string[]} [classes]
 * @property {Array<[string, string]>} [attributes]
 * @property {number} [nthOfType]
 * @property {number} [ofTypeCount]
 */

/**
 * Compute a stable selector from an ancestor path (target first).
 * @param {PathNode[]} path
 * @returns {string}
 */
export function selectorFromPath(path) {
  const parts = [];
  for (const node of path.slice(0, MAX_SELECTOR_DEPTH)) {
    const tag = String(node.tag).toLowerCase();
    if (tag === "body" || tag === "html") break;
    if (isStableId(node.id ?? "")) {
      parts.unshift(`#${cssEscape(node.id)}`);
      break;
    }
    let part = tag;
    const stable = (node.classes ?? []).filter((c) => c && !isVolatileClass(c)).slice(0, 2);
    for (const c of stable) part += `.${cssEscape(c)}`;
    let hooked = false;
    if (stable.length === 0) {
      for (const hook of TEST_HOOKS) {
        const hit = (node.attributes ?? []).find(([k, v]) => k === hook && v);
        if (hit) {
          part += `[${hit[0]}="${hit[1].replace(/"/g, '\\"')}"]`;
          hooked = true;
          break;
        }
      }
    }
    const count = Math.max(1, node.ofTypeCount ?? 1);
    if (!hooked && count > 1) part += `:nth-of-type(${Math.max(1, node.nthOfType ?? 1)})`;
    parts.unshift(part);
  }
  return parts.join(" > ");
}

/** Whether an attribute name carries a credential. */
export function isSensitiveAttribute(name) {
  const n = name.toLowerCase();
  return (
    n.endsWith("-token") || n.endsWith("-secret") || n.endsWith("-key") ||
    n.endsWith("_token") || SENSITIVE_ATTRS.has(n)
  );
}

/** Attributes holding an address whose query may carry a credential. */
const URL_ATTRS = new Set(["href", "src", "action", "formaction", "poster", "data-src", "data-href"]);
/** Query parameter names (letters and digits only) that are credentials. */
const SECRET_PARAMS = new Set(["key", "sig", "code", "sid", "auth"]);
/** Fragments that make a query parameter name a credential. */
const SECRET_PARAM_PARTS = ["token", "secret", "password", "passwd", "apikey", "credential", "session", "signature"];

/** Whether a query parameter name carries a credential (`token=`, `X-Amz-Signature=`…). */
export function isSecretParam(name) {
  const squashed = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return SECRET_PARAMS.has(squashed) || SECRET_PARAM_PARTS.some((part) => squashed.includes(part));
}

/**
 * The address with the value of every credential-like query parameter
 * replaced by {@link REDACTED}; everything else is kept byte for byte.
 * @param {string} url
 * @returns {string}
 */
export function redactUrl(url) {
  const q = url.indexOf("?");
  const fragment = url.indexOf("#");
  if (q < 0 || (fragment >= 0 && fragment < q)) return url;
  const hash = url.indexOf("#", q);
  const end = hash < 0 ? url.length : hash;
  const query = url
    .slice(q + 1, end)
    .split("&")
    .map((pair) => {
      const eq = pair.indexOf("=");
      if (eq < 0 || eq === pair.length - 1) return pair;
      return isSecretParam(pair.slice(0, eq)) ? `${pair.slice(0, eq + 1)}${REDACTED}` : pair;
    })
    .join("&");
  return `${url.slice(0, q + 1)}${query}${url.slice(end)}`;
}

/**
 * Redact sensitive attribute values, and credentials in the query of
 * address attributes (`href`, `src`…).
 * @param {Array<[string, string]>} attrs
 * @returns {{ attributes: Array<[string, string]>, redacted: string[] }}
 */
export function redactAttributes(attrs) {
  const redacted = [];
  const attributes = attrs.map(([k, v]) => {
    if (isSensitiveAttribute(k)) {
      redacted.push(k);
      return [k, REDACTED];
    }
    if (URL_ATTRS.has(k.toLowerCase())) {
      const clean = redactUrl(v);
      if (clean !== v) {
        redacted.push(k);
        return [k, clean];
      }
    }
    return [k, v];
  });
  return { attributes, redacted };
}

/**
 * Prioritize, filter, and cap computed styles.
 * @param {Array<[string, string]>} computed
 * @returns {{ computed: Array<[string, string]>, total: number }}
 */
export function capComputed(computed) {
  const kept = [];
  const keys = new Set();
  for (const prop of PRIORITY_PROPS) {
    const hit = computed.find(([k]) => k === prop);
    if (hit) {
      kept.push([hit[0], String(hit[1]).trim()]);
      keys.add(hit[0]);
    }
  }
  for (const [k, v] of computed) {
    if (PRIORITY_SET.has(k) || k.startsWith("--")) continue;
    if (NEUTRAL_VALUES.has(String(v).trim())) continue;
    if (keys.has(k)) continue;
    kept.push([k, String(v).trim()]);
    keys.add(k);
  }
  return { computed: kept.slice(0, MAX_COMPUTED), total: kept.length };
}

/** Longest duration in a CSS time list, in milliseconds. */
export function maxDurationMs(value) {
  let max = 0;
  for (const raw of String(value ?? "").split(",")) {
    const t = raw.trim();
    let v = NaN;
    if (t.endsWith("ms")) v = Number(t.slice(0, -2).trim());
    else if (t.endsWith("s")) v = Number(t.slice(0, -1).trim()) * 1000;
    if (t && !Number.isNaN(v)) max = Math.max(max, v);
  }
  return max;
}

function styleValue(styles, prop) {
  const hit = styles.find(([k]) => k === prop);
  const v = hit ? String(hit[1]).trim() : "";
  return v === "" ? undefined : v;
}

/**
 * Summarize motion intent from computed styles.
 * @param {Array<[string, string]>} styles
 */
export function summarizeMotion(styles) {
  const props = styleValue(styles, "transition-property") ?? "";
  const tMs = maxDurationMs(styleValue(styles, "transition-duration"));
  const ease = styleValue(styles, "transition-timing-function") ?? "ease";
  const name = styleValue(styles, "animation-name") ?? "none";
  const aMs = maxDurationMs(styleValue(styles, "animation-duration"));
  const iterations = styleValue(styles, "animation-iteration-count") ?? "1";
  const transform = styleValue(styles, "transform") ?? "none";
  const transition = tMs > 0 && props !== "none";
  const animation = name !== "none" && aMs > 0;
  const hasTransform = transform !== "none";
  const phrases = [];
  if (transition) phrases.push(`transitions ${props || "all"} over ${tMs}ms ${ease}`);
  if (animation) {
    const repeat = iterations === "infinite" ? "looping" : `${iterations}x`;
    phrases.push(`animates '${name}' for ${aMs}ms (${repeat})`);
  }
  if (hasTransform) phrases.push(`transformed by ${transform}`);
  const kind = animation ? "animation" : transition ? "transition" : hasTransform ? "transform" : "static";
  let summary = "No motion.";
  if (phrases.length) {
    const s = phrases.join("; ");
    summary = `${s[0].toUpperCase()}${s.slice(1)}.`;
  }
  return { animation, kind, summary, transform: hasTransform, transition };
}

/**
 * Convert color properties into a deduplicated OKLCH palette.
 * @param {Array<[string, string]>} styles
 */
export function buildPalette(styles) {
  const seen = new Set();
  const out = [];
  for (const prop of COLOR_PROPS) {
    const value = styleValue(styles, prop);
    if (!value) continue;
    const rgb = parseColor(value);
    if (!rgb || rgb.a === 0) continue;
    const oklch = formatOklch(rgbToOklch(rgb));
    if (seen.has(oklch)) continue;
    seen.add(oklch);
    out.push({ hex: toHex(rgb), oklch, property: prop, value });
  }
  return out;
}

/** Collapse whitespace and truncate visible text. */
export function cleanText(text) {
  const collapsed = String(text ?? "").split(/\s+/).filter(Boolean).join(" ");
  const chars = [...collapsed];
  if (chars.length > MAX_TEXT) {
    return { text: `${chars.slice(0, MAX_TEXT - 1).join("").trimEnd()}…`, truncated: true };
  }
  return { text: collapsed, truncated: false };
}

const toPairs = (value) => {
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (Array.isArray(item) && item.length >= 2) return [String(item[0]), String(item[1])];
        if (item && typeof item === "object") {
          const k = item.k ?? item.name;
          const v = item.v ?? item.value;
          return k === undefined || v === undefined ? null : [String(k), String(v)];
        }
        return null;
      })
      .filter(Boolean);
  }
  if (value && typeof value === "object") return Object.entries(value).map(([k, v]) => [k, String(v)]);
  return [];
};

/**
 * Distill a capture (live or synthetic) into the m01 result shape.
 * @param {object} capture
 * @returns {object}
 */
export function distillCapture(capture = {}) {
  const path = Array.isArray(capture.path) ? capture.path.filter((n) => n && n.tag) : [];
  const tag = (capture.tag || path[0]?.tag || "div").toLowerCase();
  const selector = path.length ? selectorFromPath(path) : capture.selector || tag;
  const { attributes, redacted } = redactAttributes(toPairs(capture.attributes));
  const classes = Array.isArray(capture.classes) ? capture.classes.filter((c) => typeof c === "string") : path[0]?.classes ?? [];
  const inline = toPairs(capture.inlineStyles ?? capture.inline_styles);
  let styles = toPairs(capture.computed);
  if (styles.length === 0) styles = inline;
  const { computed, total } = capComputed(styles);
  const { text, truncated } = cleanText(capture.text);
  const hostSelector = typeof capture.hostSelector === "string" && capture.hostSelector.trim() ? capture.hostSelector : undefined;
  const deepSelector = hostSelector ? `${hostSelector} >>> ${selector}` : selector;
  const out = {
    attributes,
    childCount: Math.max(0, Number(capture.childCount ?? capture.child_count ?? 0) || 0),
    classes,
    computed,
    computedCapped: total > MAX_COMPUTED,
    computedTotal: total,
    crossOrigin: capture.crossOrigin === true,
    deepSelector,
    inShadow: Boolean(hostSelector),
    inlineStyles: inline,
    motion: summarizeMotion(styles),
    palette: buildPalette(styles),
    redacted,
    selector,
    tag,
    text,
    textTruncated: truncated,
  };
  if (hostSelector) out.hostSelector = hostSelector;
  out.svg = capture.svg === true || tag === "svg" || tag === "path";
  out.prompt = captureToPrompt(out);
  delete out.svg;
  return out;
}

/**
 * Render a distilled capture into a clean, multi-framework AI prompt.
 * Accepts both the full distilled shape and the legacy capture shape.
 * @param {object} d
 * @returns {string}
 */
export function captureToPrompt(d) {
  const computed = d.computed ?? [];
  const pick = (p) => styleValue(computed, p);
  const lines = [
    `Recreate this <${d.tag}> element (${d.deepSelector ?? d.selector}) as semantic, framework-agnostic HTML and CSS that ports cleanly to React, Vue, Svelte, or plain markup.`,
  ];
  const layout = ["display", "flex-direction", "justify-content", "align-items", "gap", "padding", "border-radius"]
    .map((p) => (pick(p) ? `${p} ${pick(p)}` : null))
    .filter(Boolean);
  if (layout.length) lines.push(`Layout: ${layout.join(", ")}.`);
  const palette = d.palette ?? buildPalette(computed);
  if (palette.length) lines.push(`Palette (OKLCH): ${palette.map((p) => `${p.property} ${p.oklch}`).join(", ")}.`);
  const typo = ["font-family", "font-size", "font-weight", "line-height", "letter-spacing"]
    .map((p) => (pick(p) ? `${p} ${pick(p)}` : null))
    .filter(Boolean);
  if (typo.length) lines.push(`Typography: ${typo.join(", ")}.`);
  const motion = d.motion ?? summarizeMotion(computed);
  if (motion.kind !== "static") lines.push(`Motion: ${motion.summary}`);
  if (d.classes?.length) lines.push(`Preserve class hooks: ${d.classes.join(", ")}.`);
  const semantic = (d.attributes ?? []).filter(([k]) => SEMANTIC_ATTR(k)).map(([k, v]) => `${k}="${v}"`);
  if (semantic.length) lines.push(`Keep these attributes: ${semantic.join(" ")}.`);
  if (d.text) lines.push(`Visible text: "${d.text}".`);
  if (d.childCount > 0) lines.push(`It has ${d.childCount} child elements.`);
  if (d.svg) lines.push("It is SVG: keep the viewBox and path data intact.");
  if (d.crossOrigin) lines.push("Captured inside a cross-origin frame; styles may be partial.");
  return lines.join(" ");
}

// ---------------------------------------------------------------------------
// Live capture
// ---------------------------------------------------------------------------

/**
 * Resolve the element that owns a click, retargeting into open shadow roots
 * via `composedPath()` and falling back to the closest attached ancestor.
 * @param {Event | Element} eventOrElement
 * @returns {Element | null}
 */
export function resolveTarget(eventOrElement) {
  let el = eventOrElement;
  if (eventOrElement && typeof eventOrElement.composedPath === "function") {
    el = eventOrElement.composedPath().find((n) => n && n.nodeType === 1) ?? eventOrElement.target;
  } else if (eventOrElement && eventOrElement.nodeType === undefined && "target" in eventOrElement) {
    el = eventOrElement.target;
  }
  while (el && el.nodeType !== 1) el = el.parentNode;
  while (el && el.isConnected === false && el.parentElement) el = el.parentElement;
  return el ?? null;
}

/**
 * Capture the ancestor path of an element within its root (document or
 * shadow root). Returns the path and, for shadow content, the host selector.
 * @param {Element} el
 * @returns {{ path: PathNode[], hostSelector?: string }}
 */
export function capturePath(el) {
  const path = [];
  let node = el;
  while (node && node.nodeType === 1 && path.length < MAX_SELECTOR_DEPTH + 2) {
    const parent = node.parentElement;
    const siblings = parent ? [...parent.children].filter((c) => c.tagName === node.tagName) : [node];
    path.push({
      tag: node.tagName.toLowerCase(),
      id: node.id || "",
      classes: [...(node.classList ?? [])],
      attributes: TEST_HOOKS.filter((h) => node.hasAttribute?.(h)).map((h) => [h, node.getAttribute(h)]),
      nthOfType: siblings.indexOf(node) + 1,
      ofTypeCount: siblings.length,
    });
    node = parent;
  }
  const root = el.getRootNode?.();
  const host = root && root !== el.ownerDocument && root.host ? root.host : null;
  return host ? { path, hostSelector: capturePathSelector(host) } : { path };
}

function capturePathSelector(el) {
  return selectorFromPath(capturePath(el).path);
}

/**
 * Compute a robust CSS selector for a live element.
 * @param {Element} el
 * @returns {string}
 */
export function computeSelector(el) {
  return capturePathSelector(el);
}

function frameContext(el) {
  const view = el.ownerDocument?.defaultView;
  if (!view || view === view.top) return { crossOrigin: false };
  try {
    void view.top.location.href;
    return { crossOrigin: false };
  } catch {
    return { crossOrigin: true };
  }
}

/**
 * Capture a live element into a DomNodeCapture-shaped object (read-only).
 * @param {Element} el
 * @param {{ includeComputed?: boolean }} [options]
 * @returns {object}
 */
export function distillElement(el, options = {}) {
  const includeComputed = options.includeComputed ?? true;
  const target = resolveTarget(el) ?? el;
  const { path, hostSelector } = capturePath(target);
  const attributes = [...target.attributes].map(({ name, value }) => [name, value]);
  const inlineStyles = target.getAttribute("style")
    ? [...target.style].map((prop) => [prop, target.style.getPropertyValue(prop)])
    : [];
  let computed = [];
  if (includeComputed && typeof getComputedStyle === "function") {
    try {
      const cs = getComputedStyle(target);
      computed = [...cs].map((prop) => [prop, cs.getPropertyValue(prop)]);
    } catch {
      computed = [];
    }
  }
  const svg = target.namespaceURI === "http://www.w3.org/2000/svg";
  return distillCapture({
    tag: target.tagName.toLowerCase(),
    path,
    hostSelector,
    attributes: svg
      ? attributes.map(([k, v]) => [k, k === "d" && v.length > 120 ? `${v.slice(0, 119)}…` : v])
      : attributes,
    classes: [...target.classList],
    inlineStyles,
    computed,
    text: target.textContent || "",
    childCount: target.childElementCount ?? 0,
    svg,
    ...frameContext(target),
  });
}
