/**
 * overlay.mjs
 *
 * The in-page HUD surface: one `<oxidefox-hud>` host per page with a closed
 * shadow root, so page CSS never leaks in and HUD CSS never leaks out. It
 * offers toasts, a right-hand drawer panel, and the m11 command bar.
 *
 * DOM is built with `createElement`/`textContent` only (no `innerHTML`), so
 * untrusted page text can never become markup.
 */

import { CommandBar, renderModel, COMMANDS as M11_COMMANDS } from "../capabilities/m11-raycast-command-bar/index.mjs";
import { HUD_COMMANDS, keywordQuery } from "./dev-model.mjs";
import { translate as tr } from "./hud-i18n.mjs";
import { accentProperties } from "./start-model.mjs";

/** The command bar's list: the 24 m11 commands, then the HUD's own. */
const COMMANDS = Object.freeze([...M11_COMMANDS, ...HUD_COMMANDS]);

/** The HUD stylesheet (scoped to the shadow root). */
/**
 * The light palette's rules, each selector inside `scope`: once for a
 * profile set to Paper (`.root.theme-light`), once in the media query for a
 * profile that follows the system (any root but `.theme-dark`).
 * @param {string} scope
 */
function lightTheme(scope) {
  return LIGHT_RULES.replace(/^ {2}([^{\n]+)\{/gm, (_, selectors) => `  ${selectors.split(",").map((sel) => (sel.trim() === ".root" ? scope : `${scope} ${sel.trim()}`)).join(", ")} {`);
}

/** The light palette (see {@link lightTheme}); accent through `--acc*`. */
const LIGHT_RULES = `
  .root { --bg: #ffffff; --raised: #f6f4f0; --line: #e6e1d9; --ink: #1c1a21; --muted: #55515c; --acc: var(--oxhud-accent, #c2410c); --acc-ink: var(--oxhud-accent-text-light, #9a3412); --acc-soft: color-mix(in srgb, var(--acc) 12%, transparent); --on-acc: var(--oxhud-on-accent, #ffffff); --shadow: 0 24px 64px -16px rgb(28 26 33 / .28), 0 2px 6px rgb(28 26 33 / .08); color: #1c1a21; }
  .toast, .panel header, button, ul.list li { background: var(--raised); color: #1c1a21; border-color: #e6e1d9; }
  .panel, .bar { background: #ffffff; border-color: #e6e1d9; }
  .panel header { background: #ffffff; }
  pre, input, select, textarea { background: #faf9f7; color: #1c1a21; border-color: #e6e1d9; }
  .panel header, .panel footer, .bar input, .bar .foot, td, th, .swatch { border-color: #e6e1d9; }
  .bar input { background-color: transparent; }
  button:hover { background: #efece6; border-color: #d6d0c6; }
  button.icon { background: transparent; border-color: transparent; } button.icon:hover { background: #f6f4f0; }
  button.primary, .armed { background: var(--acc); border-color: var(--acc); color: var(--on-acc); } button.primary:hover { background: color-mix(in srgb, var(--acc) 88%, #000); }
  .panel header .slot { background: var(--acc-soft); color: var(--acc-ink); }
  .bar li:hover { background: rgb(0 0 0 / .03); }
  .bar li.active { background: rgb(0 0 0 / .05); box-shadow: inset 3px 0 0 var(--acc); color: inherit; }
  .bar li .cat, .pill { background: rgb(0 0 0 / .05); }
  .bar .foot { background: #faf9f7; }
  .muted, .hint, th, .bar .empty, .bar .foot, .bar li .cat { color: #55515c; }
  p.warn, .pill.warn { color: #92400e; } .pill.pass { color: #047857; } .pill.fail { color: #b91c1c; }
  .toast.ok::before { color: #047857; } .toast.warn::before { color: #92400e; } .toast.err::before { color: #b91c1c; }
  input:focus, textarea:focus, select:focus, ul.list li.active { border-color: var(--acc-ink); }
  button:focus-visible { outline-color: var(--acc-ink); }
`;

/**
 * The HUD's styles, inside its closed shadow root: the profile's accent
 * comes in through `--oxhud-*` (set by `setLook`), orange when none.
 */
export const OVERLAY_CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.root { --bg: #1b1a21; --raised: #24232b; --line: rgb(255 255 255 / .09); --ink: #f4f3f7; --muted: #b8b5c2; --acc: var(--oxhud-accent, #ff5a1f); --acc-ink: var(--oxhud-accent-text-dark, #ff8f66); --acc-soft: color-mix(in srgb, var(--acc) 16%, transparent); --on-acc: var(--oxhud-on-accent, #160a03); --shadow: 0 24px 64px -16px rgb(0 0 0 / .6), 0 2px 6px rgb(0 0 0 / .25);
  position: fixed; inset: 0; pointer-events: none; font: 13px/1.45 "Inter", "Segoe UI Variable Text", "Segoe UI Variable", "Segoe UI", system-ui, -apple-system, sans-serif; color: var(--ink); -webkit-font-smoothing: antialiased; }
.toasts { position: absolute; left: 50%; bottom: 24px; transform: translateX(-50%); display: grid; gap: 8px; justify-items: center; }
.toast { pointer-events: auto; display: flex; align-items: center; gap: 10px; background: var(--raised); border: 1px solid var(--line); padding: 9px 16px 9px 12px; border-radius: 12px; box-shadow: var(--shadow); max-width: 560px; }
.toast::before { content: "i"; flex: none; display: grid; place-items: center; width: 20px; height: 20px; border-radius: 50%; font: 700 11px/1 system-ui, sans-serif; color: var(--acc-ink); background: var(--acc-soft); }
.toast.ok::before { content: "✓"; color: #34d399; background: rgb(16 185 129 / .16); } .toast.warn::before { content: "!"; color: #fbbf24; background: rgb(255 176 0 / .16); } .toast.err::before { content: "✕"; color: #f87171; background: rgb(239 68 68 / .16); }
.panel { pointer-events: auto; position: absolute; top: 12px; right: 12px; bottom: 12px; width: min(440px, calc(100vw - 24px)); background: var(--bg); border: 1px solid var(--line); border-radius: 16px; display: flex; flex-direction: column; box-shadow: var(--shadow); overflow: hidden; }
.panel header { display: flex; align-items: center; gap: 10px; padding: 12px 12px 12px 16px; border-bottom: 1px solid var(--line); background: var(--bg); }
.panel header .slot { font: 700 10.5px ui-monospace, Menlo, Consolas, monospace; color: var(--acc-ink); background: var(--acc-soft); border-radius: 6px; padding: 3px 7px; }
.panel header h2 { all: unset; font-weight: 650; font-size: 14px; letter-spacing: -.01em; flex: 1; }
.panel .body { padding: 14px 16px; overflow: auto; flex: 1; display: grid; gap: 12px; align-content: start; }
.panel .macros { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.panel .macro { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.panel .macro-name { flex: 1; min-width: 10em; overflow-wrap: anywhere; }
.panel .device-group { display: flex; gap: 6px; flex-wrap: wrap; } .panel .device-group .hint { flex-basis: 100%; }
.panel footer { display: flex; gap: 8px; padding: 12px 16px; border-top: 1px solid var(--line); flex-wrap: wrap; justify-content: flex-end; }
button { all: unset; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 30px; cursor: pointer; padding: 5px 12px; border-radius: 9px; border: 1px solid var(--line); background: var(--raised); color: var(--ink); font-size: 12.5px; font-weight: 500; transition: background-color 120ms ease, border-color 120ms ease; }
button:hover { border-color: rgb(255 255 255 / .2); background: #2c2b34; } button:focus-visible { outline: 2px solid var(--acc); outline-offset: 2px; }
button.primary { background: var(--acc); color: var(--on-acc); border-color: transparent; font-weight: 650; box-shadow: 0 1px 0 rgb(255 255 255 / .2) inset; } button.primary:hover { background: color-mix(in srgb, var(--acc) 84%, #fff); }
button.icon { min-height: 28px; width: 28px; padding: 0; border-color: transparent; background: transparent; color: var(--muted); } button.icon:hover { background: var(--raised); color: var(--ink); }
pre { margin: 0; white-space: pre-wrap; word-break: break-word; font: 11.5px/1.55 ui-monospace, Menlo, Consolas, monospace; background: #141318; border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; max-height: 320px; overflow: auto; }
p { margin: 0; } .muted { color: var(--muted); } .hint { color: var(--muted); font-size: 12px; }
input, select, textarea { all: unset; box-sizing: border-box; width: 100%; background: #141318; border: 1px solid var(--line); border-radius: 9px; padding: 7px 10px; color: var(--ink); font-size: 12.5px; line-height: 1.4; font-family: inherit; }
input:focus, textarea:focus, select:focus { border-color: var(--acc); box-shadow: 0 0 0 3px var(--acc-soft); }
.row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.swatches { display: flex; gap: 6px; flex-wrap: wrap; }
.swatch { width: 44px; height: 44px; border-radius: 10px; border: 1px solid var(--line); display: grid; align-items: end; font: 9px ui-monospace, monospace; padding: 2px; color: #fff; text-shadow: 0 1px 2px #000; }
table { border-collapse: collapse; width: 100%; font-size: 12px; } td, th { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); } th { color: var(--muted); font-weight: 500; }
.pill { display: inline-block; font: 600 10.5px ui-monospace, monospace; padding: 2px 7px; border-radius: 999px; background: rgb(255 255 255 / .08); }
p.warn { border-left: 3px solid #ffb000; padding: 8px 12px; border-radius: 0 8px 8px 0; background: #ffb0001a; color: #fbbf24; } p.warn::before { content: "! "; font-weight: 700; }
.pill.pass { background: #10b98126; color: #34d399; } .pill.fail { background: #ef444426; color: #f87171; } .pill.warn { background: #ffb00026; color: #fbbf24; }
.score { font: 700 40px/1 ui-monospace, Menlo, monospace; letter-spacing: -.02em; }
ul.list { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
ul.list li { background: var(--raised); border: 1px solid var(--line); border-radius: 10px; padding: 8px 10px; }
ul.list li.active { border-color: var(--acc); box-shadow: 0 0 0 3px var(--acc-soft); }
.bar { pointer-events: auto; position: absolute; top: 14vh; left: 50%; transform: translateX(-50%); width: min(640px, calc(100vw - 24px)); background: var(--bg); border: 1px solid var(--line); border-radius: 16px; box-shadow: var(--shadow); overflow: hidden; }
.bar input { border: 0; border-bottom: 1px solid var(--line); border-radius: 0; padding: 17px 18px 17px 48px; font-size: 16px; font-family: inherit; background: transparent; }
.bar::before { content: ""; position: absolute; left: 18px; top: 19px; width: 18px; height: 18px; pointer-events: none; background: var(--acc-ink); mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23000' stroke-width='2.2' stroke-linecap='round'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cpath d='m20 20-3.5-3.5'/%3E%3C/svg%3E") center / contain no-repeat; }
.bar input:focus { box-shadow: none; }
.bar ul { list-style: none; margin: 0; padding: 6px; max-height: 50vh; overflow: auto; }
.bar li { display: flex; gap: 10px; align-items: center; padding: 9px 12px; border-radius: 10px; cursor: pointer; }
.bar li:hover { background: rgb(255 255 255 / .04); }
.bar li.active { background: rgb(255 255 255 / .07); box-shadow: inset 3px 0 0 var(--acc); } .bar li .cat { margin-left: auto; font: 500 10.5px ui-monospace, monospace; color: var(--muted); padding: 2px 7px; border-radius: 6px; background: rgb(255 255 255 / .05); }
.bar li .muted { font-size: 12px; }
.bar mark { background: none; color: inherit; text-decoration: underline; text-decoration-color: var(--acc); text-underline-offset: 2px; font-weight: 700; }
.bar .empty { padding: 14px 16px; color: var(--muted); }
.bar .foot { display: flex; justify-content: space-between; gap: 12px; padding: 8px 16px; border-top: 1px solid var(--line); color: var(--muted); font: 11px ui-monospace, monospace; background: rgb(255 255 255 / .02); }
.armed { position: absolute; top: 12px; left: 50%; transform: translateX(-50%); pointer-events: none; background: var(--acc); color: var(--on-acc); font-weight: 650; padding: 7px 14px; border-radius: 999px; box-shadow: var(--shadow); }
.hl { position: absolute; pointer-events: none; outline: 2px solid var(--acc); background: color-mix(in srgb, var(--acc) 12%, transparent); border-radius: 3px; transition: all 40ms linear; }
@media (forced-colors: active) {
  .bar li.active, ul.list li.active { outline: 2px solid Highlight; outline-offset: -2px; }
  .hl { outline-color: Highlight; }
  .bar::before { forced-color-adjust: none; background: CanvasText; }
}
${lightTheme(".root.theme-light")}
@media (prefers-color-scheme: light) {
${lightTheme(".root:not(.theme-dark)")}
}
@media (prefers-reduced-motion: reduce) { .hl, button { transition: none; } }
`;

/**
 * Build an element in `doc`. Keys starting with `on` become listeners;
 * `class` and `text` are special-cased; `style` accepts an object; other
 * keys become attributes. Children may be nodes, strings, arrays, or empty.
 * @param {Document} doc
 * @param {string} tag
 * @param {Record<string, unknown>} [attrs]
 * @param {...unknown} children
 * @returns {HTMLElement}
 */
/** How many recently run commands the command bar remembers. */
export const RECENT_COMMANDS = 5;

/**
 * Commands with the recently run ones first (most recent first), the rest
 * in their usual order: an empty query lists them on top, and they win ties.
 * @template {{ id: string }} T
 * @param {readonly T[]} commands
 * @param {unknown} recent command ids, most recent first
 * @returns {T[]}
 */
export function orderByRecent(commands, recent) {
  const ids = Array.isArray(recent) ? recent.filter((id) => typeof id === "string") : [];
  const rank = (c) => {
    const i = ids.indexOf(c.id);
    return i < 0 ? ids.length : i;
  };
  return commands
    .map((c, i) => ({ c, i }))
    .sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i)
    .map(({ c }) => c);
}

/**
 * What the error-pipe panel shows: the newest traps first, filtered by
 * level and optionally grouped by source file (biggest groups first).
 * @param {Array<{ level?: string, source?: string | null }>} feed
 * @param {{ level?: "all" | "error" | "warn", bySource?: boolean, limit?: number }} [options]
 * @returns {Array<{ source: string | null, count: number, traps: any[] }>}
 */
export function pipeSections(feed, { level = "all", bySource = false, limit = 20 } = {}) {
  const wanted = (t) => level === "all" || (level === "warn" ? t?.level === "warn" : t?.level !== "warn");
  const newest = (Array.isArray(feed) ? feed : []).filter(wanted).reverse();
  if (!bySource) return [{ source: null, count: newest.length, traps: newest.slice(0, limit) }];
  const groups = new Map();
  for (const t of newest) {
    const key = typeof t?.source === "string" && t.source ? t.source : "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  return [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([source, traps]) => ({ source: source || null, count: traps.length, traps: traps.slice(0, limit) }));
}

/**
 * The recent list after running `id`: it moves to the front, at most
 * {@link RECENT_COMMANDS} kept.
 * @param {unknown} recent
 * @param {string} id
 * @returns {string[]}
 */
export function rememberCommand(recent, id) {
  const ids = Array.isArray(recent) ? recent.filter((r) => typeof r === "string" && r !== id) : [];
  return [id, ...ids].slice(0, RECENT_COMMANDS);
}

/**
 * Create an element: `attrs` become attributes (`on*` functions become
 * listeners, `style` objects inline styles, false/null are skipped) and
 * `children` are appended (strings as text, arrays flattened).
 * The element's type follows the tag (`h(doc, "input")` is an
 * `HTMLInputElement` for the type checker).
 * @template {string} K
 * @param {Document} doc
 * @param {K} tag
 * @param {Record<string, unknown>} [attrs]
 * @param {...unknown} children
 * @returns {K extends keyof HTMLElementTagNameMap ? HTMLElementTagNameMap[K] : HTMLElement}
 */
export function h(doc, tag, attrs = {}, ...children) {
  const el = doc.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === false || value === null || value === undefined) continue;
    if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === "class") el.className = String(value);
    else if (key === "text") el.textContent = String(value);
    else if (key === "style" && typeof value === "object") for (const [k, v] of Object.entries(value)) el.style.setProperty(k, String(v));
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(typeof child === "object" ? /** @type {Node} */ (child) : doc.createTextNode(String(child)));
  }
  return /** @type {any} */ (el);
}

/**
 * {@link h} bound to one document, as the sidebar panels define it locally.
 * @typedef {<K extends string>(tag: K, attrs?: Record<string, unknown>, ...children: unknown[]) => K extends keyof HTMLElementTagNameMap ? HTMLElementTagNameMap[K] : HTMLElement} ElementMaker
 */

/**
 * Copy text to the clipboard (content scripts hold `clipboardWrite`).
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function copyText(text) {
  try {
    await globalThis.navigator.clipboard.writeText(String(text));
    return true;
  } catch {
    return false;
  }
}

/**
 * Create the page overlay. Nothing touches the page until first use.
 * @param {Document} doc
 */
export function createOverlay(doc) {
  let host = null;
  let root = null;
  let toasts = null;
  let panelEl = null;
  let barEl = null;
  /** @type {{ theme: string, accent: string } | null} the profile's look, once known */
  let look = null;

  /** Put the profile's look on the root: its accent, and Paper or Nocturne unless it follows the system. */
  const paintLook = () => {
    if (!root || !look) return;
    root.classList.toggle("theme-light", look.theme === "light");
    root.classList.toggle("theme-dark", look.theme === "dark");
    for (const [name, value] of Object.entries(accentProperties(look.accent))) root.style.setProperty(name.replace("--ox-", "--oxhud-"), value);
  };

  const ensure = () => {
    if (host && host.isConnected) return root;
    host = doc.createElement("oxidefox-hud");
    host.setAttribute("style", "all: initial !important; position: fixed !important; inset: 0 !important; z-index: 2147483647 !important; pointer-events: none !important;");
    const shadow = host.attachShadow({ mode: "closed" });
    let styled = false;
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(OVERLAY_CSS);
      shadow.adoptedStyleSheets = [sheet];
      styled = true;
    } catch {
      // Older Gecko or Xray restrictions: fall back to a <style> element.
    }
    if (!styled) shadow.append(h(doc, "style", { text: OVERLAY_CSS }));
    root = h(doc, "div", { class: "root" });
    paintLook();
    toasts = h(doc, "div", { class: "toasts", role: "status", "aria-live": "polite" });
    root.append(toasts);
    shadow.append(root);
    // Presentation mode (content-loader.js): created hidden.
    if (doc.defaultView?.__oxidefoxHudLoader?.presenting?.()) host.style.setProperty("display", "none", "important");
    (doc.documentElement ?? doc.body).append(host);
    return root;
  };

  /**
   * Show a transient message.
   * @param {string} text
   * @param {"info" | "ok" | "warn" | "err"} [level]
   * @param {number} [ms]
   */
  function toast(text, level = "info", ms = 2800) {
    ensure();
    const el = h(doc, "div", { class: `toast ${level}` }, tr(text));
    toasts.append(el);
    setTimeout(() => el.remove(), ms);
    return el;
  }

  /** Close the drawer panel. */
  function closePanel() {
    panelEl?.dispatchEvent(new CustomEvent("oxidefox-close"));
    panelEl?.remove();
    panelEl = null;
  }

  /**
   * Open the drawer panel (replacing any open one).
   * @param {{ slot: string, title: string, body?: unknown[], actions?: { label: string, onClick: () => void, primary?: boolean }[], onClose?: () => void, autofocus?: boolean }} spec
   * @returns {{ body: HTMLElement, close: () => void, setBody: (...nodes: unknown[]) => void }}
   */
  function panel(spec) {
    ensure();
    closePanel();
    const body = h(doc, "div", { class: "body" }, spec.body ?? []);
    const footer = spec.actions?.length
      ? h(doc, "footer", {}, spec.actions.map((a) => h(doc, "button", { class: a.primary ? "primary" : "", type: "button", onclick: a.onClick }, tr(a.label))))
      : null;
    panelEl = h(
      doc,
      "section",
      { class: "panel", role: "dialog", "aria-label": tr(spec.title) },
      h(doc, "header", {}, h(doc, "span", { class: "slot" }, spec.slot), h(doc, "h2", {}, tr(spec.title)), h(doc, "button", { class: "icon", type: "button", title: tr("Close (Esc)"), onclick: closePanel }, "✕")),
      body,
      footer,
    );
    if (spec.onClose) panelEl.addEventListener("oxidefox-close", spec.onClose, { once: true });
    panelEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closePanel();
      e.stopPropagation();
    });
    root.append(panelEl);
    // `autofocus`: the main action takes the keyboard focus.
    if (spec.autofocus) footer?.querySelector("button.primary")?.focus();
    return {
      body,
      close: closePanel,
      setBody: (...nodes) => body.replaceChildren(...nodes.flat(Infinity).filter(Boolean)),
    };
  }

  /** Close the command bar. */
  function closeBar() {
    barEl?.remove();
    barEl = null;
  }

  /**
   * Open the m11 command bar; `onRun` receives the chosen command id (and,
   * for `search-with`, the typed query). `?` or `@` lists the keyword
   * engines; `@gh words` or `!w words` searches one.
   * Text that matches no command (or starts with `#`) searches open tabs,
   * bookmarks and history through `localSearch`.
   * @param {{ onRun: (commandId: string, params?: object) => void, recent?: string[], localSearch?: (query: string) => Promise<object[]> }} options
   */
  function commandBar({ onRun, recent = [], localSearch = null }) {
    ensure();
    if (barEl) {
      closeBar();
      return null;
    }
    const bar = new CommandBar(orderByRecent(COMMANDS, recent));
    bar.open();
    const input = h(doc, "input", { type: "text", placeholder: tr("Type a command, # to search tabs, bookmarks and history, ? for search engines…"), "aria-label": tr("OxideFox command"), spellcheck: "false", autocomplete: "off" });
    const list = h(doc, "ul", { role: "listbox" });
    const foot = h(doc, "div", { class: "foot" });
    // Search mode: what keywordQuery() made of the input, and its active row.
    let search = null;
    let searchActive = 0;
    const searchRows = () => (search?.kind === "search" ? [search] : search?.engines ?? []);
    const paintSearch = () => {
      const rows = searchRows();
      searchActive = Math.min(Math.max(0, searchActive), Math.max(0, rows.length - 1));
      list.replaceChildren(
        ...(rows.length === 0
          ? [h(doc, "li", { class: "empty" }, "No engine matches. Type ? to list them all.")]
          : rows.map((row, i) =>
              h(
                doc,
                "li",
                { class: i === searchActive ? "active" : "", role: "option", "aria-selected": i === searchActive ? "true" : "false", onmousedown: (e) => e.preventDefault(), onclick: () => runSearch(i) },
                h(doc, "span", {}, search.kind === "search" ? `Search ${row.name}` : `${row.prefix}${row.keyword}`),
                h(doc, "span", { class: "muted" }, search.kind === "search" ? `“${row.query}”` : row.name),
                h(doc, "span", { class: "cat" }, row.prefix === "@" ? "keyword" : "bang"),
              ),
            )),
      );
      list.querySelector("li.active")?.scrollIntoView({ block: "nearest" });
      const tip = search.kind === "search" ? "Enter opens a new tab" : "Enter picks the engine, then type your search";
      foot.replaceChildren(h(doc, "span", {}, tip), h(doc, "span", {}, "@keyword · !bang"));
    };
    const runSearch = (i) => {
      const row = searchRows()[i];
      if (!row) return;
      if (search.kind === "search") {
        const query = input.value;
        closeBar();
        onRun("search-with", { query });
        return;
      }
      input.value = `${row.prefix}${row.keyword} `;
      input.dispatchEvent(new Event("input"));
      input.focus();
    };
    // Local mode: open tabs, bookmarks and history matching the input.
    let local = null;
    let localActive = 0;
    let localQuery = "";
    const KIND = { tab: "tab", bookmark: "bookmark", history: "history", read: "read" };
    const paintLocal = () => {
      const rows = local ?? [];
      localActive = Math.min(Math.max(0, localActive), Math.max(0, rows.length - 1));
      list.replaceChildren(
        ...(rows.length === 0
          ? [h(doc, "li", { class: "empty" }, tr(local === null ? "Searching tabs, bookmarks and history…" : "Nothing in your tabs, bookmarks or history. Try @keyword words to search the web."))]
          : rows.map((row, i) =>
              h(
                doc,
                "li",
                { class: i === localActive ? "active" : "", role: "option", "aria-selected": i === localActive ? "true" : "false", onmousedown: (e) => e.preventDefault(), onclick: () => runLocal(i) },
                h(doc, "span", {}, row.title),
                h(doc, "span", { class: "muted" }, String(row.url).replace(/^https?:\/\/(www\.)?/, "").slice(0, 80)),
                h(doc, "span", { class: "cat" }, KIND[row.kind] ?? row.kind),
              ),
            )),
      );
      list.querySelector("li.active")?.scrollIntoView({ block: "nearest" });
      foot.replaceChildren(h(doc, "span", {}, "Enter switches to the tab or opens the page"), h(doc, "span", {}, "# searches tabs · bookmarks · history"));
    };
    const runLocal = (i) => {
      const row = (local ?? [])[i];
      if (!row) return;
      closeBar();
      onRun("open-local", { kind: row.kind, tabId: row.tabId, url: row.url });
    };
    const wantsLocal = (value) => Boolean(localSearch) && (value.startsWith("#") || (bar.matches.length === 0 && value.trim().length >= 2));
    const startLocal = (value) => {
      localQuery = value;
      local = null;
      localActive = 0;
      paintLocal();
      Promise.resolve(localSearch(value))
        .then((rows) => {
          if (localQuery !== value || !barEl) return;
          local = Array.isArray(rows) ? rows : [];
          paintLocal();
        })
        .catch(() => {
          local = [];
          if (barEl) paintLocal();
        });
    };
    const paint = () => {
      if (search) return paintSearch();
      if (localQuery) return paintLocal();
      const model = renderModel(bar);
      list.replaceChildren(
        ...(model.emptyState
          ? [h(doc, "li", { class: "empty" }, model.emptyState)]
          : model.items.map((item, i) =>
              h(
                doc,
                "li",
                { class: item.active ? "active" : "", role: "option", "aria-selected": item.active ? "true" : "false", onmousedown: (e) => e.preventDefault(), onclick: () => run(i) },
                h(doc, "span", {}, tr(item.title)),
                h(doc, "span", { class: "muted" }, item.segments.map((s) => (s.match ? h(doc, "mark", {}, s.text) : s.text))),
                h(doc, "span", { class: "cat" }, item.category),
              ),
            )),
      );
      list.querySelector("li.active")?.scrollIntoView({ block: "nearest" });
      foot.replaceChildren(h(doc, "span", {}, `${bar.matches.length} of ${COMMANDS.length} commands`), h(doc, "span", {}, "m11 · OxideFox"));
    };
    const run = (i) => {
      const match = bar.matches[i];
      if (!match) return;
      const id = bar.commands[match.index].id;
      if (id === "search-with") {
        // Picked from the list: show the engines instead of running blind.
        input.value = "?";
        input.dispatchEvent(new Event("input"));
        return;
      }
      closeBar();
      onRun(id);
    };
    input.addEventListener("input", () => {
      search = keywordQuery(input.value);
      searchActive = 0;
      localQuery = "";
      if (!search) {
        bar.setQuery(input.value.startsWith("#") ? "" : input.value);
        if (wantsLocal(input.value)) return startLocal(input.value);
      }
      paint();
    });
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (["ArrowDown", "ArrowUp", "Home", "End", "Enter", "Escape"].includes(e.key)) {
        e.preventDefault();
        if (e.key === "Escape") return closeBar();
        if (localQuery) {
          if (e.key === "Enter") return runLocal(localActive);
          const last = (local ?? []).length - 1;
          localActive = e.key === "Home" ? 0 : e.key === "End" ? last : localActive + (e.key === "ArrowDown" ? 1 : -1);
          return paintLocal();
        }
        if (search) {
          if (e.key === "Enter") return runSearch(searchActive);
          const last = searchRows().length - 1;
          searchActive = e.key === "Home" ? 0 : e.key === "End" ? last : searchActive + (e.key === "ArrowDown" ? 1 : -1);
          return paintSearch();
        }
        if (e.key === "Enter") return run(bar.active);
        bar.press(e.key);
        paint();
      }
    });
    input.addEventListener("blur", () => setTimeout(() => doc.activeElement !== host && closeBar(), 0));
    barEl = h(doc, "div", { class: "bar", role: "dialog", "aria-label": "OxideFox command bar" }, input, list, foot);
    root.append(barEl);
    paint();
    input.focus();
    return bar;
  }

  /**
   * A banner shown while a one-shot mode (e.g. click-to-steal) is armed.
   * @param {string} text
   * @returns {() => void} remove
   */
  function armed(text) {
    ensure();
    const el = h(doc, "div", { class: "armed" }, text);
    root.append(el);
    return () => el.remove();
  }

  /**
   * A highlight box over a page element (viewport coordinates).
   * @returns {{ show: (rect: DOMRect) => void, hide: () => void }}
   */
  function highlighter() {
    ensure();
    const el = h(doc, "div", { class: "hl", style: { display: "none" } });
    root.append(el);
    return {
      show(rect) {
        el.style.display = "block";
        el.style.left = `${rect.left}px`;
        el.style.top = `${rect.top}px`;
        el.style.width = `${rect.width}px`;
        el.style.height = `${rect.height}px`;
      },
      hide() {
        el.remove();
      },
    };
  }

  return {
    toast,
    panel,
    closePanel,
    commandBar,
    closeBar,
    armed,
    highlighter,
    /**
     * Follow the profile's accent and theme (sombre, clair or système); the
     * HUD stays orange and follows the system until it is called.
     * @param {{ theme: string, accent: string }} next
     */
    setLook(next) {
      look = next;
      paintLook();
    },
    /** @param {EventTarget | null} node */
    owns: (node) => node === host,
    destroy() {
      host?.remove();
      host = null;
    },
  };
}
