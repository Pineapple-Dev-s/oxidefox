// @ts-check
/**
 * page-probes.mjs — the scripts the background page runs in a tab
 * (`tabs.executeScript({ code })`) and CI runs in the real engine, as
 * ordinary functions (JS03).
 *
 * They used to be JavaScript inside template strings, where a lone
 * backslash is eaten before the page sees it and nothing is linted or type
 * checked. Here each is a function; {@link probeCode} turns it into the
 * code to run with `Function.prototype.toString`, which gives back its
 * source exactly as written (backslashes included), and passes its
 * arguments as JSON, so computed limits need no template either.
 *
 * Rules for a probe: it uses nothing from this module or any import (the
 * page has none of them, only its own globals and the arguments), and it
 * returns something structured clone can carry. The models export the
 * code (`TABLE_PROBE`…) next to the functions that read the answers.
 */

/**
 * The code that runs `probe` in a page with these arguments.
 * @param {Function} probe a function of this module (self-contained)
 * @param {...unknown} args JSON values
 * @returns {string}
 */
export function probeCode(probe, ...args) {
  return `(${String(probe)})(${args.map((arg) => JSON.stringify(arg)).join(", ")})`;
}

/**
 * An accessibility audit of the page (the rules axe calls name, label,
 * image-alt, aria-roles, tabindex, duplicate-id and html-lang): the
 * problems found, at most 30.
 * @returns {string[]}
 */
export function a11yAudit() {
  /** @type {string[]} */
  const problems = [];
  /** @param {string} rule @param {any} el */
  const say = (rule, el) => {
    if (problems.length < 30) problems.push(rule + " " + (el.id ? "#" + el.id : el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/)[0] : "")));
  };
  /** @param {any} el */
  const visible = (el) => {
    if (el.closest("[hidden], [aria-hidden=true], template, dialog:not([open])")) return false;
    const s = getComputedStyle(el);
    return s.display !== "none" && s.visibility !== "hidden";
  };
  /** @param {any} el */
  const textOf = (el) => (el.textContent || "").replace(/\s+/g, " ").trim();
  /** @param {any} el @returns {string} */
  const nameOf = (el) => {
    const label = el.getAttribute("aria-label");
    if (label && label.trim()) return label.trim();
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const text = by
        .split(/\s+/)
        .map((/** @type {string} */ id) => textOf(document.getElementById(id) || document.createElement("i")))
        .join(" ")
        .trim();
      if (text) return text;
    }
    if (el.id) {
      const lab = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (lab && textOf(lab)) return textOf(lab);
    }
    const wrap = el.closest("label");
    if (wrap && textOf(wrap)) return textOf(wrap);
    if (["BUTTON", "A", "SUMMARY", "OPTION"].includes(el.tagName) || el.getAttribute("role")) {
      const text =
        textOf(el) ||
        [...el.querySelectorAll("img[alt]")]
          .map((i) => i.alt)
          .join(" ")
          .trim();
      if (text) return text;
    }
    if (el.tagName === "INPUT" && ["submit", "button", "reset"].includes(el.type) && el.value) return el.value;
    return (el.getAttribute("title") || el.getAttribute("placeholder") || "").trim();
  };
  if (!document.documentElement.lang) problems.push("html-lang");
  if (!document.title.trim()) problems.push("document-title");
  const interactive = document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=switch], [role=tab], [role=option], [role=menuitem], [contenteditable=true]");
  for (const el of /** @type {any} */ (interactive)) {
    if (!visible(el)) continue;
    if (!nameOf(el)) say("name", el);
    if (el.tabIndex < 0 && !el.disabled && !el.closest("[role=listbox], [role=tablist], [role=menu]")) say("not-focusable", el);
  }
  for (const el of document.querySelectorAll("[tabindex]")) if (Number(el.getAttribute("tabindex")) > 0) say("positive-tabindex", el);
  for (const img of document.querySelectorAll("img")) if (!img.hasAttribute("alt") && visible(img)) say("image-alt", img);
  const ROLES = new Set("alert alertdialog application article banner button cell checkbox columnheader combobox complementary contentinfo definition dialog directory document feed figure form grid gridcell group heading img link list listbox listitem log main marquee math menu menubar menuitem menuitemcheckbox menuitemradio meter navigation none note option presentation progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider spinbutton status switch tab table tablist tabpanel term textbox timer toolbar tooltip tree treegrid treeitem".split(" "));
  for (const el of document.querySelectorAll("[role]")) for (const role of String(el.getAttribute("role")).trim().split(/\s+/)) if (!ROLES.has(role)) say("aria-role(" + role + ")", el);
  const seen = new Set();
  for (const el of document.querySelectorAll("[id]")) {
    if (seen.has(el.id)) say("duplicate-id", el);
    seen.add(el.id);
  }
  return problems;
}

/**
 * "Ask your tabs": the main text of a page (or its body), blank lines
 * folded, cut at `max` characters.
 * @param {number} max
 * @returns {{ text: string }}
 */
export function tabText(max) {
  const root = /** @type {any} */ (document.querySelector("main, article, [role=main]") || document.body);
  return { text: String((root && root.innerText) || "").replace(/\n{3,}/g, "\n\n").slice(0, max) };
}

/**
 * The download check: only the lines of the selection, or of the page's
 * text, that hold a SHA-256 (at most 500; a longer line keeps 2,000
 * characters on each side of its first SHA-256).
 * @returns {string}
 */
export function hashLines() {
  const text = String(getSelection()) || (document.body ? document.body.innerText : "");
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const at = line.search(/[0-9a-fA-F]{64}/);
    if (at >= 0) {
      out.push(line.length > 4000 ? line.slice(Math.max(0, at - 2000), at + 2000) : line);
      if (out.length >= 500) break;
    }
  }
  return out.join("\n");
}

/**
 * A sleep candidate: `true` when the page holds text the user typed and
 * has not sent (a text field whose value differs from the page's own,
 * auto-filled ones aside, or a focused rich-text editor with content).
 * @returns {boolean}
 */
export function unsentInput() {
  const fields = document.querySelectorAll("textarea, input:not([type]), input[type=text], input[type=email], input[type=search], input[type=url], input[type=tel], input[type=number]");
  for (const el of /** @type {any} */ (fields)) {
    let filled = false;
    try {
      filled = el.matches(":autofill");
    } catch {
      // An engine without :autofill: counted as typed.
    }
    if (!filled && el.value.trim() && el.value !== el.defaultValue) return true;
  }
  const active = /** @type {any} */ (document.activeElement);
  return Boolean(active && active.isContentEditable && active.textContent.trim());
}

/**
 * The cells of the table holding the selection, else of the biggest table,
 * as text (`null` when the page has no table).
 * @param {{ rows: number, cols: number }} limits
 * @returns {{ caption: string, rows: string[][], tables: number } | null}
 */
export function tableCells(limits) {
  const tables = [...document.querySelectorAll("table")];
  if (!tables.length) return null;
  const sel = getSelection();
  const anchor = /** @type {any} */ (sel && sel.anchorNode);
  const node = anchor ? (anchor.nodeType === 1 ? anchor : anchor.parentElement) : null;
  /** @param {HTMLTableElement} t */
  const size = (t) => t.rows.length * (t.rows[0] ? t.rows[0].cells.length : 0);
  const picked = (node && node.closest && node.closest("table")) || tables.reduce((a, b) => (size(b) > size(a) ? b : a));
  const caption = picked.caption ? picked.caption.innerText.trim() : "";
  const rows = [...picked.rows].slice(0, limits.rows).map((/** @type {any} */ r) => [...r.cells].slice(0, limits.cols).map((c) => c.innerText.replace(/\s+/g, " ").trim()));
  return { caption, rows, tables: tables.length };
}

/**
 * The speed figures the browser already measured (time to first byte,
 * first and largest contentful paint, layout shift), read from the
 * performance timeline. Resolves within half a second.
 * @returns {Promise<{ lcp: number | null, cls: number, fcp: number | null, ttfb: number | null }>}
 */
export function webVitals() {
  return new Promise((resolve) => {
    /** @type {{ lcp: number | null, cls: number, fcp: number | null, ttfb: number | null }} */
    const out = { lcp: null, cls: 0, fcp: null, ttfb: null };
    const nav = /** @type {any} */ (performance.getEntriesByType("navigation")[0]);
    if (nav) out.ttfb = Math.round(nav.responseStart - nav.startTime);
    const fcp = performance.getEntriesByName("first-contentful-paint")[0];
    if (fcp) out.fcp = Math.round(fcp.startTime);
    /** @param {string} type @param {(entry: any) => void} f */
    const watch = (type, f) => {
      try {
        new PerformanceObserver((list) => list.getEntries().forEach(f)).observe({ type, buffered: true });
      } catch {
        // An entry type this engine does not record: left unmeasured.
      }
    };
    watch("largest-contentful-paint", (e) => (out.lcp = Math.round(e.startTime)));
    watch("layout-shift", (e) => {
      if (!e.hadRecentInput) out.cls += e.value;
    });
    setTimeout(() => resolve({ ...out, cls: Math.round(out.cls * 1000) / 1000 }), 500);
  });
}

/**
 * The page's full size in CSS pixels.
 * @returns {{ width: number, height: number }}
 */
export function pageSize() {
  return {
    width: Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0),
    height: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0),
  };
}

/**
 * What the page itself can read about you (it runs in the page's context,
 * so the fingerprinting protection that applies to the page applies to
 * it). The canvas test writes known pixels and reads them back: altered
 * pixels mean the readback is randomized.
 */
export function fingerprint() {
  const n = /** @type {any} */ (navigator);
  let canvas = "blocked";
  try {
    const c = document.createElement("canvas");
    c.width = 16;
    c.height = 16;
    const x = /** @type {CanvasRenderingContext2D} */ (c.getContext("2d"));
    const img = x.createImageData(16, 16);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = (i * 7) % 256;
      img.data[i + 1] = (i * 13) % 256;
      img.data[i + 2] = (i * 29) % 256;
      img.data[i + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    const back = x.getImageData(0, 0, 16, 16).data;
    let altered = 0;
    for (let i = 0; i < back.length; i += 1) if (back[i] !== img.data[i]) altered += 1;
    canvas = altered ? "randomized" : "exact";
  } catch {
    canvas = "blocked";
  }
  /** @type {string | null} */
  let webgl = null;
  try {
    const g = /** @type {any} */ (document.createElement("canvas").getContext("webgl"));
    if (g) {
      const ext = g.getExtension("WEBGL_debug_renderer_info");
      webgl = String(g.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : g.RENDERER));
    }
  } catch {
    webgl = null;
  }
  return {
    ua: n.userAgent,
    languages: Array.from(n.languages || []),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    screen: [screen.width, screen.height],
    dpr: devicePixelRatio,
    cores: n.hardwareConcurrency,
    gpc: n.globalPrivacyControl === true,
    canvas,
    webgl,
  };
}

/**
 * DevTools (in the inspected page): hook `console.error` / `console.warn`,
 * `error` and `unhandledrejection`, buffering raw traps in
 * `window.__oxidefoxTraps` (500 at most). Idempotent.
 * @returns {"attached" | "already attached"}
 */
export function consoleHook() {
  const w = /** @type {any} */ (window);
  if (w.__oxidefoxHooked) return "already attached";
  w.__oxidefoxHooked = true;
  /** @type {any[]} */
  const buffer = (w.__oxidefoxTraps = w.__oxidefoxTraps || []);
  /** @param {any} raw */
  const push = (raw) => {
    if (buffer.length < 500) buffer.push(raw);
  };
  /** @param {unknown} v @returns {string} */
  const describe = (v) => {
    if (v instanceof Error) return v.name + ": " + v.message;
    if (typeof v === "string") return v;
    try {
      return JSON.stringify(v);
    } catch {
      return String(v);
    }
  };
  for (const level of /** @type {const} */ (["error", "warn"])) {
    const original = console[level];
    console[level] = function (...args) {
      try {
        const err = args.find((a) => a instanceof Error);
        push({ level, message: args.map(describe).join(" ").slice(0, 4000), stack: err && err.stack });
      } catch {
        // Never let the hook break the page's own logging.
      }
      return original.apply(this, args);
    };
  }
  window.addEventListener("error", (e) => push({ level: "error", kind: "uncaught", message: String(e.message || "Script error"), stack: e.error && e.error.stack, source: e.filename, line: e.lineno, column: e.colno }));
  window.addEventListener("unhandledrejection", (e) => push({ level: "error", kind: "unhandledrejection", message: describe(e.reason), stack: e.reason && e.reason.stack }));
  return "attached";
}

/**
 * DevTools: the traps buffered since the last drain, as a JSON string, and
 * an empty buffer.
 * @returns {string}
 */
export function drainTraps() {
  const w = /** @type {any} */ (window);
  const t = w.__oxidefoxTraps || [];
  w.__oxidefoxTraps = [];
  return JSON.stringify(t);
}

/** Every probe, for the tests (each must be self-contained). */
export const PROBE_FUNCTIONS = Object.freeze({ a11yAudit, tabText, hashLines, unsentInput, tableCells, webVitals, pageSize, fingerprint, consoleHook, drainTraps });
