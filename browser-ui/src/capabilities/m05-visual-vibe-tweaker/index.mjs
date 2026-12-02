/**
 * m05 — Visual Vibe Tweaker.
 *
 * Live visual DOM/CSS inspector-editor with an undoable mutation AST that
 * emits an exact code-change prompt.
 *
 * The pure pipeline ({@link tweak}) is a byte-for-byte twin of
 * `crates/oxidefox-daemon/src/capabilities/m05_visual_vibe_tweaker.rs`,
 * checked by `scripts/parity.mjs`:
 *
 * 1. **Validate** every mutation: `set`/`remove`, a safe balanced selector,
 *    an allowlisted (or custom `--*`) property with a "did you mean"
 *    suggestion, and a value that is script-free and fits the property type.
 * 2. **Apply** valid mutations to the known rules, remembering the previous
 *    declaration of each step.
 * 3. **Undo/redo** the requested number of steps.
 * 4. **Diff** the net effect per selector and property, then render the
 *    prompt, the final CSS, and a patch.
 *
 * {@link createTweaker} is the live session: it previews mutations in an
 * injected `<style>` element (the page's own CSS is never modified), keeps
 * the undo/redo stacks, batches multi-element edits, targets elements through
 * the shared selector engine used by `m01`, and can persist the stack in
 * `sessionStorage` for the current tab only.
 */

import { parseColor } from "../../core/color.mjs";
import { computeSelector } from "../../core/dom-distiller.mjs";

/** At most this many mutations are processed per call. */
export const MAX_MUTATIONS = 256;
/** Selectors and values longer than this are rejected. */
export const MAX_TEXT = 1000;

const GLOBAL_KEYWORDS = ["inherit", "initial", "unset", "revert", "revert-layer"];

/** Properties the editor may touch, in suggestion priority order. */
export const ALLOWED_PROPERTIES = Object.freeze([
  "color", "background", "background-color", "background-image", "background-size", "background-position",
  "background-repeat", "background-clip", "opacity", "display", "position", "top", "right", "bottom", "left",
  "inset", "z-index", "width", "height", "min-width", "max-width", "min-height", "max-height",
  "aspect-ratio", "box-sizing", "margin", "margin-top", "margin-right", "margin-bottom", "margin-left",
  "margin-inline", "margin-block", "padding", "padding-top", "padding-right", "padding-bottom",
  "padding-left", "padding-inline", "padding-block", "border", "border-top", "border-right", "border-bottom",
  "border-left", "border-color", "border-top-color", "border-right-color", "border-bottom-color",
  "border-left-color", "border-width", "border-top-width", "border-right-width", "border-bottom-width",
  "border-left-width", "border-style", "border-radius", "border-top-left-radius", "border-top-right-radius",
  "border-bottom-right-radius", "border-bottom-left-radius", "outline", "outline-color", "outline-width",
  "outline-style", "outline-offset", "box-shadow", "font", "font-family", "font-size", "font-weight",
  "font-style", "line-height", "letter-spacing", "word-spacing", "text-align", "text-decoration",
  "text-decoration-color", "text-transform", "text-indent", "text-shadow", "text-overflow", "white-space",
  "vertical-align", "flex", "flex-direction", "flex-wrap", "flex-grow", "flex-shrink", "flex-basis", "order",
  "justify-content", "align-items", "align-self", "align-content", "place-items", "place-content", "gap",
  "row-gap", "column-gap", "grid-template-columns", "grid-template-rows", "grid-column", "grid-row",
  "grid-area", "overflow", "overflow-x", "overflow-y", "visibility", "cursor", "pointer-events",
  "user-select", "transform", "transform-origin", "transition", "animation", "filter", "backdrop-filter",
  "mix-blend-mode", "isolation", "clip-path", "object-fit", "object-position", "float", "clear",
  "list-style", "content", "fill", "stroke", "caret-color", "accent-color", "will-change", "scroll-behavior",
]);

const COLOR_PROPS = [
  "color", "background-color", "border-color", "border-top-color", "border-right-color",
  "border-bottom-color", "border-left-color", "outline-color", "text-decoration-color", "caret-color",
  "accent-color", "fill", "stroke", "column-rule-color", "stop-color",
];

/** `[property, max tokens, extra keywords]` for length-list properties. */
const LENGTH_PROPS = [
  ["width", 1, ["auto", "min-content", "max-content", "fit-content"]],
  ["height", 1, ["auto", "min-content", "max-content", "fit-content"]],
  ["min-width", 1, ["auto", "min-content", "max-content", "fit-content"]],
  ["min-height", 1, ["auto", "min-content", "max-content", "fit-content"]],
  ["max-width", 1, ["none", "min-content", "max-content", "fit-content"]],
  ["max-height", 1, ["none", "min-content", "max-content", "fit-content"]],
  ["margin", 4, ["auto"]],
  ["margin-top", 1, ["auto"]],
  ["margin-right", 1, ["auto"]],
  ["margin-bottom", 1, ["auto"]],
  ["margin-left", 1, ["auto"]],
  ["margin-inline", 2, ["auto"]],
  ["margin-block", 2, ["auto"]],
  ["padding", 4, []],
  ["padding-top", 1, []],
  ["padding-right", 1, []],
  ["padding-bottom", 1, []],
  ["padding-left", 1, []],
  ["padding-inline", 2, []],
  ["padding-block", 2, []],
  ["top", 1, ["auto"]],
  ["right", 1, ["auto"]],
  ["bottom", 1, ["auto"]],
  ["left", 1, ["auto"]],
  ["inset", 4, ["auto"]],
  ["gap", 2, ["normal"]],
  ["row-gap", 1, ["normal"]],
  ["column-gap", 1, ["normal"]],
  ["font-size", 1, ["xx-small", "x-small", "small", "medium", "large", "x-large", "xx-large", "xxx-large", "smaller", "larger"]],
  ["border-radius", 4, []],
  ["border-top-left-radius", 2, []],
  ["border-top-right-radius", 2, []],
  ["border-bottom-right-radius", 2, []],
  ["border-bottom-left-radius", 2, []],
  ["border-width", 4, ["thin", "medium", "thick"]],
  ["border-top-width", 1, ["thin", "medium", "thick"]],
  ["border-right-width", 1, ["thin", "medium", "thick"]],
  ["border-bottom-width", 1, ["thin", "medium", "thick"]],
  ["border-left-width", 1, ["thin", "medium", "thick"]],
  ["outline-width", 1, ["thin", "medium", "thick"]],
  ["outline-offset", 1, []],
  ["letter-spacing", 1, ["normal"]],
  ["word-spacing", 1, ["normal"]],
  ["text-indent", 1, []],
  ["flex-basis", 1, ["auto", "content", "min-content", "max-content", "fit-content"]],
  ["column-width", 1, ["auto"]],
  ["scroll-margin", 4, []],
];

const KEYWORD_PROPS = [
  ["display", 2, ["block", "inline", "inline-block", "flex", "inline-flex", "grid", "inline-grid", "none", "contents", "flow-root", "table", "table-row", "table-cell", "list-item", "flow"]],
  ["position", 1, ["static", "relative", "absolute", "fixed", "sticky"]],
  ["visibility", 1, ["visible", "hidden", "collapse"]],
  ["overflow", 2, ["visible", "hidden", "clip", "scroll", "auto"]],
  ["overflow-x", 1, ["visible", "hidden", "clip", "scroll", "auto"]],
  ["overflow-y", 1, ["visible", "hidden", "clip", "scroll", "auto"]],
  ["text-align", 1, ["left", "right", "center", "justify", "start", "end", "match-parent"]],
  ["font-style", 1, ["normal", "italic", "oblique"]],
  ["box-sizing", 1, ["content-box", "border-box"]],
  ["flex-direction", 1, ["row", "row-reverse", "column", "column-reverse"]],
  ["flex-wrap", 1, ["nowrap", "wrap", "wrap-reverse"]],
  ["justify-content", 2, ["flex-start", "flex-end", "center", "space-between", "space-around", "space-evenly", "start", "end", "left", "right", "normal", "stretch", "safe", "unsafe"]],
  ["align-items", 2, ["flex-start", "flex-end", "center", "baseline", "stretch", "start", "end", "normal", "self-start", "self-end", "first", "last", "safe", "unsafe"]],
  ["align-self", 2, ["auto", "flex-start", "flex-end", "center", "baseline", "stretch", "start", "end", "normal", "self-start", "self-end", "first", "last", "safe", "unsafe"]],
  ["white-space", 1, ["normal", "nowrap", "pre", "pre-wrap", "pre-line", "break-spaces"]],
  ["text-transform", 1, ["none", "capitalize", "uppercase", "lowercase", "full-width"]],
  ["pointer-events", 1, ["auto", "none"]],
  ["user-select", 1, ["auto", "none", "text", "all", "contain"]],
  ["object-fit", 1, ["fill", "contain", "cover", "none", "scale-down"]],
  ["float", 1, ["left", "right", "none", "inline-start", "inline-end"]],
  ["cursor", 1, ["auto", "default", "pointer", "text", "move", "not-allowed", "grab", "grabbing", "wait", "help", "crosshair", "progress", "none", "zoom-in", "zoom-out", "col-resize", "row-resize", "copy", "alias", "context-menu", "cell"]],
];

const LENGTH_UNITS = [
  "px", "rem", "em", "%", "vw", "vh", "vmin", "vmax", "svh", "lvh", "dvh", "svw", "lvw", "dvw", "ch", "ex",
  "lh", "rlh", "pt", "pc", "cm", "mm", "in", "q", "cqw", "cqh",
];
const LENGTH_FUNCTIONS = ["calc(", "min(", "max(", "clamp("];

const SAMPLE_MUTATION = Object.freeze({ type: "set", selector: ".btn", prop: "color", value: "oklch(70% 0.18 40)" });

// --- Small helpers mirroring the Rust ASCII semantics --------------------------

const isWs = (c) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\u000b" || c === "\f";
const asciiLower = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
const charCount = (s) => [...s].length;
const isDigit = (c) => c >= "0" && c <= "9";

/** Collapse ASCII whitespace runs to one space and trim. */
function squash(s) {
  const words = [];
  let cur = "";
  for (const c of s) {
    if (isWs(c)) {
      if (cur) words.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  if (cur) words.push(cur);
  return words.join(" ");
}

function trimEndWs(s) {
  let end = s.length;
  while (end > 0 && isWs(s[end - 1])) end -= 1;
  return s.slice(0, end);
}

function field(value, key) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;
}
const finite = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v) => (typeof v === "string" ? v : undefined);
/** Args-style lookup: nested `params` first, then the top level; `null` is absent. */
function arg(params, key) {
  const nested = field(params, "params");
  const fromNested = field(nested, key);
  const v = fromNested !== undefined && fromNested !== null ? fromNested : field(params, key);
  return v === null ? undefined : v;
}

// --- Validation ------------------------------------------------------------------

/**
 * Optimal-string-alignment distance over Unicode code points: insertions,
 * deletions, substitutions, and adjacent transpositions each cost 1.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function editDistance(a, b) {
  const x = [...a];
  const y = [...b];
  const d = Array.from({ length: x.length + 1 }, (_, i) => {
    const row = new Array(y.length + 1).fill(0);
    row[0] = i;
    return row;
  });
  for (let j = 0; j <= y.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= x.length; i += 1) {
    for (let j = 1; j <= y.length; j += 1) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      let best = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) best = Math.min(best, d[i - 2][j - 2] + 1);
      d[i][j] = best;
    }
  }
  return d[x.length][y.length];
}

/**
 * The closest allowlisted property within edit distance 2, or `null`.
 * @param {string} prop
 * @returns {string | null}
 */
export function suggestProperty(prop) {
  let best = null;
  for (const p of ALLOWED_PROPERTIES) {
    const d = editDistance(prop, p);
    if (d <= 2 && (best === null || d < best[0])) best = [d, p];
  }
  return best ? best[1] : null;
}

/** Whether parentheses, brackets, and quotes are balanced. */
function balanced(s) {
  const stack = [];
  let quote = null;
  let escaped = false;
  for (const c of s) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (c === "\\") {
      escaped = true;
      continue;
    }
    if (quote !== null) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === "(" || c === "[") stack.push(c);
    else if (c === ")") {
      if (stack.pop() !== "(") return false;
    } else if (c === "]") {
      if (stack.pop() !== "[") return false;
    }
  }
  return stack.length === 0 && quote === null;
}

/** Split a value on top-level whitespace (outside parentheses and quotes). */
function topLevelTokens(s) {
  const out = [];
  let cur = "";
  let depth = 0;
  let quote = null;
  for (const c of s) {
    if (quote !== null) {
      cur += c;
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      cur += c;
    } else if (c === "(") {
      depth += 1;
      cur += c;
    } else if (c === ")") {
      depth -= 1;
      cur += c;
    } else if (isWs(c) && depth === 0) {
      if (cur) out.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Split `<number><unit>` using CSS number syntax.
 * @param {string} token
 * @returns {[number, string] | null} the number and the lower-cased unit
 */
export function splitNumber(token) {
  let i = 0;
  if (token[i] === "+" || token[i] === "-") i += 1;
  const intStart = i;
  while (i < token.length && isDigit(token[i])) i += 1;
  let digits = i - intStart;
  if (token[i] === ".") {
    let j = i + 1;
    while (j < token.length && isDigit(token[j])) j += 1;
    if (j > i + 1) {
      digits += j - i - 1;
      i = j;
    }
  }
  if (digits === 0) return null;
  if (token[i] === "e" || token[i] === "E") {
    let j = i + 1;
    if (token[j] === "+" || token[j] === "-") j += 1;
    if (j < token.length && isDigit(token[j])) {
      while (j < token.length && isDigit(token[j])) j += 1;
      i = j;
    }
  }
  const n = Number(token.slice(0, i));
  const unit = token.slice(i);
  return unit === "" || unit === "%" || /^[A-Za-z]+$/.test(unit) ? [n, asciiLower(unit)] : null;
}

function isLengthToken(token, keywords) {
  const lower = asciiLower(token);
  if (keywords.includes(lower)) return true;
  if (LENGTH_FUNCTIONS.some((f) => lower.startsWith(f)) && lower.endsWith(")")) return true;
  const num = splitNumber(token);
  if (!num) return false;
  return num[1] === "" ? num[0] === 0 : LENGTH_UNITS.includes(num[1]);
}

const typeError = (prop, value, expected) => `Invalid value "${value}" for ${prop}: expected ${expected}.`;

/**
 * Check a value against the property's type.
 * @param {string} prop lower-cased property without vendor prefix
 * @param {string} value
 * @returns {{ ok: true, checked: boolean } | { ok: false, error: string }}
 *   `checked: false` means the value is dynamic (`var()`, `env()`, …)
 */
export function validateValue(prop, value) {
  const ok = (checked = true) => ({ ok: true, checked });
  const fail = (error) => ({ ok: false, error });
  const lower = asciiLower(value);
  if (charCount(value) > MAX_TEXT) return fail(`The value for ${prop} is longer than ${MAX_TEXT} characters.`);
  if (/[;{}<]/.test(value)) {
    return fail(`Invalid value "${value}" for ${prop}: ';', braces, and '<' are not allowed.`);
  }
  for (const banned of ["javascript:", "expression(", "@import", "behavior:", "-moz-binding"]) {
    if (lower.includes(banned)) return fail(`Invalid value "${value}" for ${prop}: "${banned}" is not allowed.`);
  }
  if (!balanced(value)) {
    return fail(`Invalid value "${value}" for ${prop}: unbalanced parentheses, brackets, or quotes.`);
  }
  if (GLOBAL_KEYWORDS.includes(lower)) return ok();
  if (lower.includes("var(") || lower.includes("env(") || lower.includes("attr(")) return ok(false);
  if (prop.startsWith("--")) return ok();
  if (COLOR_PROPS.includes(prop)) {
    const dynamic = ["color-mix(", "light-dark(", "color(", "lab(", "lch(", "oklab(", "hwb("];
    if (lower === "transparent" || lower === "currentcolor" || parseColor(value)) return ok();
    if (dynamic.some((f) => lower.startsWith(f))) return ok(false);
    return fail(typeError(prop, value, "a color"));
  }
  const length = LENGTH_PROPS.find(([p]) => p === prop);
  if (length) {
    const [, max, keywords] = length;
    const groups = prop.endsWith("radius") ? value.split("/") : [value];
    const good =
      groups.length <= 2 &&
      groups.every((g) => {
        const tokens = topLevelTokens(g);
        return tokens.length > 0 && tokens.length <= max && tokens.every((t) => isLengthToken(t, keywords));
      });
    return good
      ? ok()
      : fail(typeError(prop, value, `up to ${max} length${max === 1 ? "" : "s"} (e.g. 12px, 1.5rem, 50%)`));
  }
  const keyword = KEYWORD_PROPS.find(([p]) => p === prop);
  if (keyword) {
    const [, max, keywords] = keyword;
    const tokens = topLevelTokens(lower);
    const good = tokens.length > 0 && tokens.length <= max && tokens.every((t) => keywords.includes(t));
    return good ? ok() : fail(typeError(prop, value, `one of ${keywords.join(", ")}`));
  }
  const number = topLevelTokens(value).length === 1 ? splitNumber(value) : null;
  const [n, u] = number ?? [NaN, null];
  switch (prop) {
    case "opacity":
      if (number && u === "" && n >= 0 && n <= 1) return ok();
      if (number && u === "%" && n >= 0 && n <= 100) return ok();
      return fail(typeError(prop, value, "a number from 0 to 1 or a percentage"));
    case "z-index":
    case "order":
      if (prop === "z-index" && lower === "auto") return ok();
      if (number && u === "" && n % 1 === 0) return ok();
      return fail(typeError(prop, value, "an integer"));
    case "font-weight":
      if (["normal", "bold", "bolder", "lighter"].includes(lower)) return ok();
      if (number && u === "" && n >= 1 && n <= 1000) return ok();
      return fail(typeError(prop, value, "1–1000 or normal, bold, bolder, lighter"));
    case "line-height":
      if (lower === "normal") return ok();
      if (number && n >= 0 && (u === "" || LENGTH_UNITS.includes(u))) return ok();
      if (LENGTH_FUNCTIONS.some((f) => lower.startsWith(f))) return ok();
      return fail(typeError(prop, value, "normal, a number, or a length"));
    case "flex-grow":
    case "flex-shrink":
      if (number && u === "" && n >= 0) return ok();
      return fail(typeError(prop, value, "a non-negative number"));
    default:
      return value === "" ? fail(typeError(prop, value, "a value")) : ok();
  }
}

/**
 * Validate and normalize a selector.
 * @param {string} selector
 * @returns {{ ok: true, selector: string } | { ok: false, error: string }}
 */
export function validateSelector(selector) {
  const s = squash(selector);
  if (!s) return { ok: false, error: "The selector is empty." };
  if (charCount(s) > MAX_TEXT) return { ok: false, error: `The selector is longer than ${MAX_TEXT} characters.` };
  if (/[{};<]/.test(s)) {
    return { ok: false, error: `Invalid selector "${s}": braces, ';', and '<' are not allowed.` };
  }
  if (!balanced(s)) {
    return { ok: false, error: `Invalid selector "${s}": unbalanced parentheses, brackets, or quotes.` };
  }
  return { ok: true, selector: s };
}

/**
 * A validated mutation node.
 * @typedef {{ type: "set" | "remove", selector: string, prop: string, value: string | null, important: boolean }} Mutation
 */

const valueText = (m) => (m.value === null ? null : m.important ? `${m.value} !important` : m.value);

function mutationJson(m) {
  const out = { type: m.type, selector: m.selector, prop: m.prop };
  const v = valueText(m);
  if (v !== null) out.value = v;
  return out;
}

function stripImportant(v) {
  const lower = asciiLower(v);
  if (!lower.endsWith("!important")) return [v, false];
  return [trimEndWs(v.slice(0, v.length - "!important".length)), true];
}

/**
 * Parse and validate one raw mutation.
 * @param {unknown} raw `{ type, selector, prop, value? }`
 * @returns {{ ok: true, mutation: Mutation, warnings: string[] } | { ok: false, error: string, suggestion?: string }}
 */
export function parseMutation(raw) {
  const text = (k) => str(field(raw, k)) ?? "";
  const type = text("type");
  if (type !== "set" && type !== "remove") {
    return { ok: false, error: `Unknown mutation type "${type}": expected set or remove.` };
  }
  const sel = validateSelector(text("selector"));
  if (!sel.ok) return { ok: false, error: sel.error };
  const rawProp = squash(text("prop"));
  const prop = rawProp.startsWith("--") ? rawProp : asciiLower(rawProp);
  if (!prop) return { ok: false, error: "The property is empty." };
  const custom =
    prop.startsWith("--") &&
    prop.length > 2 &&
    [...prop.slice(2)].every((c) => /[A-Za-z0-9_-]/.test(c) || c.codePointAt(0) > 127);
  const prefix = ["-webkit-", "-moz-", "-ms-"].find((p) => prop.startsWith(p));
  const base = prefix ? prop.slice(prefix.length) : prop;
  if (!custom && !ALLOWED_PROPERTIES.includes(base)) {
    const suggestion = suggestProperty(prop);
    const hint = suggestion ? ` Did you mean "${suggestion}"?` : "";
    const out = { ok: false, error: `"${prop}" is not an allowed CSS property.${hint}` };
    if (suggestion) out.suggestion = suggestion;
    return out;
  }
  const warnings = [];
  let value = null;
  let important = false;
  if (type === "set") {
    [value, important] = stripImportant(squash(text("value")));
    if (!value) return { ok: false, error: `The value for ${prop} is empty.` };
    const check = validateValue(base, value);
    if (!check.ok) return { ok: false, error: check.error };
    if (!check.checked) {
      warnings.push(`"${value}" uses var(), env(), or a color function that cannot be checked statically.`);
    }
  }
  return { ok: true, mutation: { type, selector: sel.selector, prop, value, important }, warnings };
}

// --- The working sheet ---------------------------------------------------------

/** @typedef {{ selector: string, decls: [string, string, boolean][], source: string | null, matches: number | null, created: boolean }} Rule */

function parseRules(raw) {
  const rules = [];
  for (const r of raw) {
    const s = str(field(r, "selector"));
    const sel = s === undefined ? null : validateSelector(s);
    if (!sel || !sel.ok) continue;
    const list = field(r, "declarations");
    const decls = [];
    if (Array.isArray(list)) {
      for (const d of list) {
        if (!Array.isArray(d) || typeof d[0] !== "string" || typeof d[1] !== "string") continue;
        const p = squash(d[0]);
        decls.push([p.startsWith("--") ? p : asciiLower(p), ...stripImportant(squash(d[1]))]);
      }
    }
    if (rules.some((x) => x.selector === sel.selector)) continue;
    const source = str(field(r, "source"));
    rules.push({
      selector: sel.selector,
      decls,
      source: source ? source : null,
      matches: finite(field(r, "matches")) ?? null,
      created: false,
    });
  }
  return rules;
}

const cloneRules = (rules) => rules.map((r) => ({ ...r, decls: r.decls.map((d) => [...d]) }));

function findDecl(rules, selector, prop) {
  const d = rules.find((r) => r.selector === selector)?.decls.find((x) => x[0] === prop);
  return d ? [d[1], d[2]] : null;
}
const sameDecl = (a, b) => (a === null ? b === null : b !== null && a[0] === b[0] && a[1] === b[1]);
const declText = (d) => (d[1] ? `${d[0]} !important` : d[0]);

/**
 * Apply one mutation to the sheet in place.
 * @returns {{ ok: true, applied: { mutation: Mutation, previous: [string, boolean] | null, createdRule: boolean } } | { ok: false, error: string }}
 */
function apply(rules, m, known) {
  const previous = findDecl(rules, m.selector, m.prop);
  if (m.type === "remove") {
    if (known && previous === null) {
      return { ok: false, error: `"${m.selector}" has no ${m.prop} declaration to remove.` };
    }
    const rule = rules.find((r) => r.selector === m.selector);
    if (rule) rule.decls = rule.decls.filter((d) => d[0] !== m.prop);
    return { ok: true, applied: { mutation: m, previous, createdRule: false } };
  }
  if (sameDecl(previous, [m.value, m.important])) {
    return { ok: false, error: `${m.prop} of "${m.selector}" is already ${valueText(m)}.` };
  }
  let createdRule = false;
  if (!rules.some((r) => r.selector === m.selector)) {
    rules.push({ selector: m.selector, decls: [], source: null, matches: null, created: true });
    createdRule = true;
  }
  const rule = rules.find((r) => r.selector === m.selector);
  const d = rule.decls.find((x) => x[0] === m.prop);
  if (d) {
    d[1] = m.value;
    d[2] = m.important;
  } else {
    rule.decls.push([m.prop, m.value, m.important]);
  }
  return { ok: true, applied: { mutation: m, previous, createdRule } };
}

function revert(rules, a) {
  const rule = rules.find((r) => r.selector === a.mutation.selector);
  if (rule) {
    if (a.previous) {
      const d = rule.decls.find((x) => x[0] === a.mutation.prop);
      if (d) {
        d[1] = a.previous[0];
        d[2] = a.previous[1];
      } else {
        rule.decls.push([a.mutation.prop, a.previous[0], a.previous[1]]);
      }
    } else {
      rule.decls = rule.decls.filter((x) => x[0] !== a.mutation.prop);
    }
  }
  if (a.createdRule) {
    const keep = rules.filter((r) => !(r.selector === a.mutation.selector && r.created && r.decls.length === 0));
    rules.splice(0, rules.length, ...keep);
  }
}

/**
 * Render a rule as CSS.
 * @param {Rule} rule
 * @returns {string}
 */
export function ruleCss(rule) {
  let s = `${rule.selector} {\n`;
  for (const [p, v, imp] of rule.decls) s += `  ${p}: ${v}${imp ? " !important" : ""};\n`;
  return `${s}}`;
}

// --- The pipeline --------------------------------------------------------------

/**
 * Validate, apply, undo/redo, and diff a list of mutations.
 *
 * @param {{
 *   mutation?: object, mutations?: object[],
 *   rules?: { selector: string, declarations?: [string, string][], source?: string, matches?: number }[],
 *   matches?: Record<string, number>, undo?: number, redo?: number,
 * }} [params]
 * @returns {object} `{ mutation, mutations, undoable, redoable, undone, redone, prompt, changes, css, patch, rejected, warnings }`
 */
export function tweak(params = {}) {
  let raw = [];
  const single = arg(params, "mutation");
  if (single !== undefined) raw.push(single);
  const list = arg(params, "mutations");
  if (Array.isArray(list)) raw.push(...list);
  const warnings = [];
  if (raw.length === 0 && !Array.isArray(list)) raw.push(SAMPLE_MUTATION);
  if (raw.length > MAX_MUTATIONS) {
    warnings.push(`Only the first ${MAX_MUTATIONS} of ${raw.length} mutations were processed.`);
    raw = raw.slice(0, MAX_MUTATIONS);
  }

  const rulesParam = arg(params, "rules");
  const known = Array.isArray(rulesParam);
  const original = parseRules(known ? rulesParam : []);
  const rules = cloneRules(original);
  const stack = [];
  const rejected = [];
  raw.forEach((r, index) => {
    const parsed = parseMutation(r);
    if (!parsed.ok) {
      const entry = { index, error: parsed.error };
      if (parsed.suggestion) entry.suggestion = parsed.suggestion;
      rejected.push(entry);
      return;
    }
    const result = apply(rules, parsed.mutation, known);
    if (!result.ok) {
      rejected.push({ index, error: result.error });
      return;
    }
    warnings.push(...parsed.warnings);
    stack.push(result.applied);
  });

  const count = (k) => {
    const n = finite(arg(params, k));
    return n !== undefined && n >= 0 ? Math.floor(Math.min(n, 1e9)) : 0;
  };
  const wantUndo = count("undo");
  const wantRedo = count("redo");
  const redoStack = [];
  const undone = Math.min(wantUndo, stack.length);
  if (wantUndo > stack.length) {
    warnings.push(`Asked to undo ${wantUndo} step(s) but only ${stack.length} can be undone.`);
  }
  for (let i = 0; i < undone; i += 1) {
    const a = stack.pop();
    revert(rules, a);
    redoStack.push(a);
  }
  const redone = Math.min(wantRedo, redoStack.length);
  if (wantRedo > redoStack.length) {
    warnings.push(`Asked to redo ${wantRedo} step(s) but only ${redoStack.length} can be redone.`);
  }
  for (let i = 0; i < redone; i += 1) {
    const a = redoStack.pop();
    const again = apply(rules, a.mutation, known);
    if (again.ok) stack.push(again.applied);
    else warnings.push(again.error);
  }

  const touched = [];
  for (const a of stack) {
    if (!touched.some(([s, p]) => s === a.mutation.selector && p === a.mutation.prop)) {
      touched.push([a.mutation.selector, a.mutation.prop]);
    }
  }
  const matchesParam = arg(params, "matches");
  const matchesFor = (sel) =>
    finite(field(matchesParam, sel)) ?? original.find((r) => r.selector === sel)?.matches ?? null;

  const changes = [];
  const sentences = [];
  const changedSelectors = [];
  for (const [sel, prop] of touched) {
    const before = findDecl(original, sel, prop);
    const after = findDecl(rules, sel, prop);
    const last = [...stack].reverse().find((a) => a.mutation.selector === sel && a.mutation.prop === prop);
    const blindRemoval = !known && after === null && last?.mutation.type === "remove";
    if (sameDecl(before, after) && !blindRemoval) continue;
    const originalRule = original.find((r) => r.selector === sel);
    const source = originalRule?.source ?? null;
    const at = source ? ` in ${source}` : "";
    let sentence;
    if (before && after) {
      sentence = `Change the ${prop} of '${sel}' from ${declText(before)} to ${declText(after)}${at}.`;
    } else if (after && !known) {
      sentence = `Change the ${prop} of '${sel}' to ${declText(after)}${at}.`;
    } else if (after && originalRule) {
      sentence = `Add \`${prop}: ${declText(after)}\` to '${sel}'${at}.`;
    } else if (after) {
      sentence = `Create a '${sel}' rule with \`${prop}: ${declText(after)}\`.`;
    } else if (before) {
      sentence = `Remove \`${prop}: ${declText(before)}\` from '${sel}'${at}.`;
    } else {
      sentence = `Remove the ${prop} declaration from '${sel}'${at}.`;
    }
    sentences.push(sentence);
    changes.push({
      selector: sel,
      prop,
      from: before ? declText(before) : null,
      to: after ? declText(after) : null,
      source,
    });
    if (!changedSelectors.includes(sel)) changedSelectors.push(sel);
  }

  const notes = [];
  for (const sel of changedSelectors) {
    const n = matchesFor(sel);
    if (n !== null && n >= 2 && n < 1e15) {
      const msg = `'${sel}' matches ${Math.floor(n)} elements; the change applies to all of them.`;
      warnings.push(msg);
      notes.push(msg);
    }
  }
  let prompt =
    sentences.length === 0
      ? ""
      : sentences.length === 1
        ? sentences[0]
        : `Apply these CSS changes:\n${sentences.map((s, i) => `${i + 1}. ${s}`).join("\n")}`;
  if (prompt && notes.length) prompt += `${sentences.length > 1 ? "\n" : " "}Note: ${notes.join(" ")}`;

  const css = changedSelectors
    .map((sel) => rules.find((r) => r.selector === sel))
    .filter(Boolean)
    .map(ruleCss)
    .join("\n\n");
  const patch = changedSelectors
    .map((sel) => {
      const lines = [`${sel} {`];
      for (const c of changes) {
        if (c.selector !== sel) continue;
        if (c.from !== null) lines.push(`-  ${c.prop}: ${c.from};`);
        if (c.to !== null) lines.push(`+  ${c.prop}: ${c.to};`);
      }
      lines.push("}");
      return lines.join("\n");
    })
    .join("\n\n");

  return {
    mutation: stack.length ? mutationJson(stack[stack.length - 1].mutation) : null,
    mutations: stack.map((a) => ({ ...mutationJson(a.mutation), previous: a.previous ? declText(a.previous) : null })),
    undoable: stack.length > 0,
    redoable: redoStack.length > 0,
    undone,
    redone,
    prompt,
    changes,
    css,
    patch,
    rejected,
    warnings,
  };
}

// --- Live session ----------------------------------------------------------------

/**
 * Create a live tweaking session on a document.
 *
 * Mutations are previewed in an injected `<style data-oxidefox="m05">`
 * element; the page's own stylesheets are never touched. Every call returns
 * the current {@link tweak} result, so the prompt always reflects the net
 * change.
 *
 * @param {Document} [doc]
 * @param {{
 *   rules?: object[],
 *   storage?: Storage | null,
 *   storageKey?: string,
 *   onChange?: (result: object) => void,
 * }} [options] `rules` are the known source rules (e.g. from `m01`);
 *   `storage` (default: `sessionStorage` when available) persists the stack
 *   for the current tab only.
 */
export function createTweaker(doc = globalThis.document, options = {}) {
  const storage = options.storage === undefined ? (globalThis.sessionStorage ?? null) : options.storage;
  const storageKey = options.storageKey ?? "oxidefox:m05:mutations";
  let rules = options.rules ?? [];
  let mutations = [];
  let redo = [];
  let style = null;

  if (storage) {
    try {
      const saved = JSON.parse(storage.getItem(storageKey) ?? "null");
      if (Array.isArray(saved?.mutations)) mutations = saved.mutations;
    } catch {
      /* corrupt or unavailable storage starts a fresh session */
    }
  }

  const countMatches = (selector) => {
    try {
      return doc?.querySelectorAll?.(selector).length ?? null;
    } catch {
      return null;
    }
  };

  const render = () => {
    const matches = {};
    for (const m of mutations) {
      const n = typeof m?.selector === "string" ? countMatches(squash(m.selector)) : null;
      if (n !== null) matches[squash(m.selector)] = n;
    }
    const result = tweak({ rules, mutations, matches });
    // Drop mutations that were rejected so the stack only holds applied steps.
    if (result.rejected.length) {
      const bad = new Set(result.rejected.map((r) => r.index));
      mutations = mutations.filter((_, i) => !bad.has(i));
    }
    if (doc?.createElement) {
      if (!style) {
        style = doc.createElement("style");
        style.setAttribute?.("data-oxidefox", "m05");
        (doc.head ?? doc.documentElement)?.appendChild(style);
      }
      style.textContent = result.css;
    }
    if (storage) {
      try {
        storage.setItem(storageKey, JSON.stringify({ mutations }));
      } catch {
        /* quota errors must never break the page */
      }
    }
    try {
      options.onChange?.(result);
    } catch {
      /* consumer errors must never break the page */
    }
    return result;
  };

  const record = (batch) => {
    const result = tweak({ rules, mutations: batch });
    const accepted = batch.filter((_, i) => !result.rejected.some((r) => r.index === i));
    if (accepted.length) {
      mutations = [...mutations, ...accepted];
      redo = [];
    }
    return { ...render(), rejected: result.rejected };
  };

  return {
    /** Set a declaration. */
    set: (selector, prop, value) => record([{ type: "set", selector, prop, value }]),
    /** Remove a declaration. */
    remove: (selector, prop) => record([{ type: "remove", selector, prop }]),
    /** Apply one edit to several selectors as a single batch (multi-select). */
    batch: (selectors, prop, value) =>
      record(
        selectors.map((selector) =>
          value === undefined ? { type: "remove", selector, prop } : { type: "set", selector, prop, value },
        ),
      ),
    /** Set a declaration on an element picked in the page (via the m01 selector engine). */
    setOnElement: (element, prop, value) => record([{ type: "set", selector: computeSelector(element), prop, value }]),
    /** Undo the last applied mutation. */
    undo() {
      if (mutations.length) redo.push(mutations.pop());
      return render();
    },
    /** Redo the last undone mutation. */
    redo() {
      if (redo.length) mutations.push(redo.pop());
      return render();
    },
    /** Replace the known source rules (e.g. after a new capture). */
    setRules(next) {
      rules = Array.isArray(next) ? next : [];
      return render();
    },
    /** The current result without changing anything. */
    state: () => render(),
    /** Copy the current prompt to the clipboard; resolves to `true` on success. */
    async copyPrompt(clipboard = globalThis.navigator?.clipboard) {
      const { prompt } = render();
      if (!prompt || !clipboard?.writeText) return false;
      try {
        await clipboard.writeText(prompt);
        return true;
      } catch {
        return false;
      }
    },
    /** Remove the preview stylesheet and forget the session. */
    dispose() {
      style?.remove?.();
      style = null;
      mutations = [];
      redo = [];
      try {
        storage?.removeItem(storageKey);
      } catch {
        /* ignore */
      }
    },
  };
}

export default {
  id: "m05",
  name: "Visual Vibe Tweaker",
  summary: "Edit CSS visually with an undoable mutation AST and emit an exact code-change prompt.",
  keyboardShortcut: "Alt+V",
  targetFiles: [
    "browser-ui/src/capabilities/m05-visual-vibe-tweaker/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m05_visual_vibe_tweaker.rs",
    "docs/specs/m05.md",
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
    return tweak(params);
  },
};
