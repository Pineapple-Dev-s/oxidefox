/**
 * m06 — Responsive Sync Wall.
 *
 * Synchronized mobile / tablet / desktop multi-viewport matrix with scroll,
 * pointer, and input sync.
 *
 * The pure pipeline (`plan`) is a byte-for-byte twin of
 * `crates/oxidefox-daemon/src/capabilities/m06_responsive_sync_wall.rs`: it
 * lays out the wall and replays an event trace through the sync protocol.
 * The same protocol drives the live wall (`createSyncWall`) through
 * {@link SyncEngine}:
 *
 * - events are grouped into animation frames; scroll and pointer events are
 *   coalesced (last one wins), focus / blur / input are dispatched in order;
 * - scroll syncs by fraction of each viewport's scrollable range, pointers by
 *   normalized coordinates, input by broadcasting to the matching field;
 * - focusing a viewport promotes it to master until it blurs;
 * - values of sensitive fields (passwords, tokens, card data) are never
 *   mirrored.
 */

import { roundTo } from "../../core/color.mjs";

/** At most this many viewports are shown. */
export const MAX_VIEWPORTS = 8;
/** At most this many events are replayed. */
export const MAX_EVENTS = 1000;
/** Gap between panes, in canvas pixels. */
export const GUTTER = 16;

/** Named device sizes. */
export const PRESETS = Object.freeze({
  "iphone-se": [375, 667],
  "iphone-15": [393, 852],
  "pixel-8": [412, 915],
  "galaxy-s24": [360, 780],
  "ipad-mini": [744, 1133],
  "ipad-air": [820, 1180],
  "ipad-pro": [1024, 1366],
  laptop: [1280, 800],
  desktop: [1440, 900],
  "full-hd": [1920, 1080],
});

/** Named viewport sets. */
export const PRESET_SETS = Object.freeze({
  default: ["390x844", "768x1024", "1440x900"],
  phones: ["iphone-se", "iphone-15", "pixel-8"],
  tablets: ["ipad-mini", "ipad-air", "ipad-pro"],
  desktops: ["laptop", "desktop", "full-hd"],
  "all-classes": ["iphone-15", "ipad-air", "desktop", "full-hd"],
});

/** Sync channels, in canonical order. */
export const SYNC_KINDS = Object.freeze(["scroll", "pointer", "input"]);
const SENSITIVE = ["password", "passwd", "secret", "token", "otp", "cvv", "cvc", "card", "ssn"];
const EVENT_TYPES = ["scroll", "pointer", "focus", "blur", "input"];

const DEFAULT_VIEWPORTS = PRESET_SETS.default;

// --- Helpers ---------------------------------------------------------------------

const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
function field(value, key) {
  return isObject(value) && own(value, key) ? value[key] : undefined;
}
const finite = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v) => (typeof v === "string" ? v : undefined);
const asciiLower = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
const isWs = (c) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\v" || c === "\f";
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Args-style lookup: nested `params` first, then the top level; `null` is absent. */
function arg(params, key) {
  const nested = field(params, "params");
  const v = isObject(nested) && own(nested, key) ? nested[key] : field(params, key);
  return v === null ? undefined : v;
}

/**
 * Parse `"390x844"`, `"390 × 844"`, or a preset name into `[width, height]`.
 * @param {string} text
 * @returns {[number, number] | null}
 */
export function parseSize(text) {
  const compact = asciiLower([...text].filter((c) => !isWs(c)).join(""));
  if (own(PRESETS, compact)) return [...PRESETS[compact]];
  let at = compact.indexOf("x");
  let sep = 1;
  if (at < 0) {
    at = compact.indexOf("×");
    sep = "×".length;
  }
  if (at < 0) return null;
  const w = compact.slice(0, at);
  const h = compact.slice(at + sep);
  const digits = (s) => /^[0-9]{1,5}$/.test(s);
  if (!digits(w) || !digits(h)) return null;
  return [Number(w), Number(h)];
}

function sizeOf(raw) {
  if (typeof raw === "string") return parseSize(raw);
  if (isObject(raw)) {
    const dim = (k) => {
      const n = finite(field(raw, k));
      return n !== undefined && Number.isInteger(n) && n >= 0 && n <= 99999 ? n : undefined;
    };
    const w = dim("width");
    const h = dim("height");
    return w === undefined || h === undefined ? null : [w, h];
  }
  return null;
}

function labelOf(raw) {
  const s = sizeOf(raw);
  return s ? `${s[0]}x${s[1]}` : null;
}

function describe(raw) {
  if (typeof raw === "string") return `"${raw}"`;
  if (Array.isArray(raw)) return "an array";
  if (isObject(raw)) return labelOf(raw) ?? "an object";
  if (typeof raw === "number") return "a number";
  if (typeof raw === "boolean") return "a boolean";
  return "null";
}

/**
 * Responsive class of a width: `mobile` below 600 px, `tablet` below 1024 px.
 * @param {number} width
 * @returns {"mobile" | "tablet" | "desktop"}
 */
export function viewportClass(width) {
  return width < 600 ? "mobile" : width < 1024 ? "tablet" : "desktop";
}

/**
 * Default document height for a viewport width: narrower layouts reflow
 * taller (`2400 × sqrt(1440 / width)`).
 * @param {number} width
 * @returns {number}
 */
export function defaultContentHeight(width) {
  return Math.round(2400 * Math.sqrt(1440 / width));
}

/**
 * Whether a field name or input type marks a sensitive value.
 * @param {string} target
 * @param {string} [inputType]
 * @returns {boolean}
 */
export function isSensitive(target, inputType = "") {
  const t = asciiLower(target);
  return asciiLower(inputType) === "password" || SENSITIVE.some((s) => t.includes(s));
}

const range = (v) => Math.max(v.content - v.height, 0);

/**
 * Map a scroll offset on `from` to the same fraction of `to`'s scrollable range.
 * @param {number} top
 * @param {{ height: number, content: number }} from
 * @param {{ height: number, content: number }} to
 * @returns {{ fraction: number, top: number }}
 */
export function mapScroll(top, from, to) {
  const fraction = range(from) > 0 ? clamp(top / range(from), 0, 1) : 0;
  return { fraction, top: Math.round(fraction * range(to)) };
}

/**
 * Map a pointer position by normalized viewport coordinates.
 * @param {number} x
 * @param {number} y
 * @param {{ width: number, height: number }} from
 * @param {{ width: number, height: number }} to
 * @returns {{ x: number, y: number }}
 */
export function mapPointer(x, y, from, to) {
  const nx = clamp(x / from.width, 0, 1);
  const ny = clamp(y / from.height, 0, 1);
  return { x: roundTo(nx * to.width, 1), y: roundTo(ny * to.height, 1) };
}

// --- Sync engine -------------------------------------------------------------------

/**
 * The sync protocol: dispatches one animation frame of events at a time and
 * returns what every follower viewport must do. Used by both the pure replay
 * and the live wall.
 */
export class SyncEngine {
  /**
   * @param {{ viewports: {label: string, width: number, height: number, content: number}[],
   *   master: string, modes: string[], detached?: string[] }} options
   */
  constructor({ viewports, master, modes, detached = [] }) {
    this.viewports = viewports;
    this.baseMaster = master;
    this.master = master;
    this.modes = [...modes];
    this.detached = [...detached];
    this.stats = { coalesced: 0, ignored: 0, redacted: 0, promotions: 0 };
  }

  /** @param {string} label */
  find(label) {
    return this.viewports.find((v) => v.label === label);
  }

  /** Viewports that follow `source` (attached, not the source itself). */
  followers(source) {
    return this.viewports.filter((v) => v.label !== source && !this.detached.includes(v.label));
  }

  /** @param {string} kind */
  syncs(kind) {
    return this.modes.includes(kind);
  }

  /**
   * Dispatch the events of one animation frame.
   * @param {object[]} events  Validated events (`type`, `viewport`, `top`, `x`, `y`, `target`, `inputType`, `value`).
   * @returns {{ master: string, scroll: object | null, pointer: object | null, actions: object[], coalesced: number }}
   */
  dispatchFrame(events) {
    let scroll = null;
    let pointer = null;
    let coalesced = 0;
    const actions = [];
    const labels = (src) => this.followers(src).map((v) => v.label);
    for (const e of events) {
      const fromMaster = e.viewport === this.master;
      const isDetached = this.detached.includes(e.viewport);
      if (e.type === "focus") {
        if (isDetached) {
          this.stats.ignored += 1;
          continue;
        }
        if (!fromMaster) {
          this.stats.promotions += 1;
          this.master = e.viewport;
        }
        actions.push({
          type: "focus",
          viewport: e.viewport,
          target: e.target,
          mirrored: this.syncs("input") ? labels(e.viewport) : [],
        });
      } else if (e.type === "blur") {
        if (fromMaster && this.master !== this.baseMaster) {
          this.master = this.baseMaster;
          actions.push({ type: "blur", viewport: e.viewport, master: this.master });
        } else {
          this.stats.ignored += 1;
        }
      } else if (e.type === "input") {
        if (!fromMaster) {
          this.stats.ignored += 1;
          continue;
        }
        const sensitive = isSensitive(e.target, e.inputType);
        if (sensitive) this.stats.redacted += 1;
        actions.push({
          type: "input",
          viewport: e.viewport,
          target: e.target,
          value: sensitive ? null : e.value,
          redacted: sensitive,
          mirrored: this.syncs("input") && !sensitive ? labels(e.viewport) : [],
        });
      } else if (e.type === "scroll") {
        if (!fromMaster || !this.syncs("scroll")) {
          this.stats.ignored += 1;
          continue;
        }
        if (scroll) coalesced += 1;
        scroll = { source: e.viewport, top: e.top };
      } else {
        if (!fromMaster || !this.syncs("pointer")) {
          this.stats.ignored += 1;
          continue;
        }
        if (pointer) coalesced += 1;
        pointer = { source: e.viewport, x: e.x, y: e.y };
      }
    }
    this.stats.coalesced += coalesced;
    if (scroll) {
      const from = this.find(scroll.source);
      const { fraction } = mapScroll(scroll.top, from, from);
      scroll = {
        source: scroll.source,
        top: scroll.top,
        fraction: roundTo(fraction, 4),
        tops: this.followers(scroll.source).map((to) => ({
          viewport: to.label,
          top: mapScroll(scroll.top, from, to).top,
        })),
      };
    }
    if (pointer) {
      const from = this.find(pointer.source);
      pointer = {
        source: pointer.source,
        x: pointer.x,
        y: pointer.y,
        positions: this.followers(pointer.source).map((to) => ({
          viewport: to.label,
          ...mapPointer(pointer.x, pointer.y, from, to),
        })),
      };
    }
    return { master: this.master, scroll, pointer, actions, coalesced };
  }
}

// --- Pure pipeline -----------------------------------------------------------------

function sampleEvents() {
  return [
    { type: "scroll", t: 0, viewport: "390x844", top: 400 },
    { type: "scroll", t: 3, viewport: "390x844", top: 800 },
    { type: "scroll", t: 6, viewport: "390x844", top: 1200 },
    { type: "pointer", t: 7, viewport: "390x844", x: 195, y: 422 },
    { type: "scroll", t: 12, viewport: "390x844", top: 1600 },
    { type: "scroll", t: 13, viewport: "1440x900", top: 50 },
    { type: "focus", t: 30, viewport: "768x1024", target: "#email" },
    { type: "input", t: 31, viewport: "768x1024", target: "#email", value: "ada@example.test" },
    { type: "input", t: 32, viewport: "768x1024", target: "#password", inputType: "password", value: "hunter2" },
    { type: "scroll", t: 40, viewport: "768x1024", top: 500 },
    { type: "blur", t: 60, viewport: "768x1024" },
    { type: "scroll", t: 70, viewport: "390x844", top: 0 },
  ];
}

/**
 * Resolve the wall's viewports from params (`viewports` or `preset`).
 * @param {object} params
 * @param {string[]} warnings  Receives validation warnings.
 * @returns {{label: string, width: number, height: number, content: number}[]}
 */
export function resolveViewports(params, warnings = []) {
  let rawList = arg(params, "viewports");
  if (!Array.isArray(rawList)) {
    const preset = str(arg(params, "preset"));
    if (preset === undefined) {
      rawList = [...DEFAULT_VIEWPORTS];
    } else if (own(PRESET_SETS, preset)) {
      rawList = [...PRESET_SETS[preset]];
    } else {
      warnings.push(
        `Unknown preset "${preset}"; expected default, phones, tablets, desktops, or all-classes.`,
      );
      rawList = [...DEFAULT_VIEWPORTS];
    }
  }
  const heights = arg(params, "contentHeights");
  const viewports = [];
  for (const raw of rawList) {
    const size = sizeOf(raw);
    if (!size) {
      warnings.push(`Skipped viewport ${describe(raw)}: expected WxH or a preset name.`);
      continue;
    }
    const [w, h] = size;
    if (w < 200 || w > 7680 || h < 200 || h > 4320) {
      warnings.push(`Skipped viewport ${w}x${h}: sizes must be 200–7680 × 200–4320.`);
      continue;
    }
    const label = `${w}x${h}`;
    if (viewports.some((v) => v.label === label)) {
      warnings.push(`Skipped duplicate viewport ${label}.`);
      continue;
    }
    if (viewports.length === MAX_VIEWPORTS) {
      warnings.push(`Only the first ${MAX_VIEWPORTS} viewports are shown; skipped ${label}.`);
      continue;
    }
    const given = finite(field(heights, label));
    const content = given !== undefined && given >= h ? given : Math.max(defaultContentHeight(w), h);
    viewports.push({ label, width: w, height: h, content });
  }
  if (viewports.length === 0) {
    warnings.push("No valid viewports; using the default wall.");
    for (const s of DEFAULT_VIEWPORTS) {
      const [w, h] = parseSize(s);
      viewports.push({ label: s, width: w, height: h, content: defaultContentHeight(w) });
    }
  }
  return viewports;
}

/**
 * Parse the `sync` param (`"scroll+pointer"`, `"scroll, input"`, an array, or `"none"`).
 * @param {unknown} raw
 * @param {string[]} warnings
 * @returns {string[]} Enabled channels in canonical order.
 */
export function parseSync(raw, warnings = []) {
  let parts;
  if (typeof raw === "string") {
    parts = [];
    let cur = "";
    for (const c of raw) {
      if (c === "+" || c === "," || isWs(c)) {
        if (cur) parts.push(asciiLower(cur));
        cur = "";
      } else {
        cur += c;
      }
    }
    if (cur) parts.push(asciiLower(cur));
  } else if (Array.isArray(raw)) {
    parts = raw.filter((s) => typeof s === "string").map(asciiLower);
  } else {
    parts = [...SYNC_KINDS];
  }
  for (const s of parts) {
    if (!SYNC_KINDS.includes(s) && s !== "none") {
      warnings.push(`Unknown sync mode "${s}"; expected scroll, pointer, input, or none.`);
    }
  }
  return SYNC_KINDS.filter((k) => parts.includes(k));
}

/**
 * Plan a sync wall and replay an event trace (the capability sample).
 * @param {object} [params]
 * @returns {object} The same JSON as the Rust slot.
 */
export function plan(params = {}) {
  const warnings = [];
  const viewports = resolveViewports(params, warnings);
  const has = (l) => viewports.some((v) => v.label === l);

  const modes = parseSync(arg(params, "sync"), warnings);
  const syncLabel = modes.length ? modes.join("+") : "none";

  let baseMaster = viewports[0].label;
  const rawMaster = arg(params, "master");
  if (rawMaster !== undefined) {
    const l = labelOf(rawMaster);
    if (l !== null && has(l)) baseMaster = l;
    else warnings.push(`Master ${describe(rawMaster)} is not on the wall; using ${viewports[0].label}.`);
  }
  const detached = [];
  const rawDetached = arg(params, "detached");
  for (const raw of Array.isArray(rawDetached) ? rawDetached : []) {
    const l = labelOf(raw);
    if (l === null || !has(l)) warnings.push(`Cannot detach ${describe(raw)}: it is not on the wall.`);
    else if (l === baseMaster) warnings.push(`The master ${l} cannot be detached.`);
    else if (!detached.includes(l)) detached.push(l);
  }

  // Layout.
  const cw = finite(arg(params, "canvasWidth"));
  const ch = finite(arg(params, "canvasHeight"));
  const canvasW = cw !== undefined && cw >= 100 ? cw : 1600;
  const canvasH = ch !== undefined && ch >= 100 ? ch : 900;
  const sumW = viewports.reduce((s, v) => s + v.width, 0);
  const maxH = Math.max(...viewports.map((v) => v.height));
  const gutters = GUTTER * (viewports.length - 1);
  const scale =
    Math.floor(Math.max(Math.min((canvasW - gutters) / sumW, canvasH / maxH, 1), 0.0001) * 10000) / 10000;
  let x = 0;
  const layout = viewports.map((v) => {
    const item = {
      viewport: v.label,
      class: viewportClass(v.width),
      x: roundTo(x, 1),
      width: roundTo(v.width * scale, 1),
      height: roundTo(v.height * scale, 1),
      contentHeight: v.content,
      detached: detached.includes(v.label),
    };
    x += v.width * scale + GUTTER;
    return item;
  });

  // Events.
  const f = finite(arg(params, "fps"));
  const fps = f !== undefined ? clamp(f, 30, 240) : 120;
  const given = arg(params, "events");
  const rawEvents = Array.isArray(given) ? given : sampleEvents();
  if (rawEvents.length > MAX_EVENTS) {
    warnings.push(`Only the first ${MAX_EVENTS} of ${rawEvents.length} events were replayed.`);
  }
  const events = [];
  let invalid = 0;
  let lastT = 0;
  for (const raw of rawEvents.slice(0, MAX_EVENTS)) {
    const text = (k) => str(field(raw, k)) ?? "";
    const num = (k) => finite(field(raw, k));
    const type = text("type");
    const vpRaw = field(raw, "viewport");
    const viewport = vpRaw === undefined ? null : labelOf(vpRaw);
    if (viewport === null || !EVENT_TYPES.includes(type) || !has(viewport)) {
      invalid += 1;
      continue;
    }
    const t0 = num("t");
    const t = Math.max(t0 !== undefined && t0 >= 0 ? t0 : lastT, lastT);
    lastT = t;
    events.push({
      type,
      t,
      viewport,
      top: Math.max(num("top") ?? 0, 0),
      x: num("x") ?? 0,
      y: num("y") ?? 0,
      target: text("target"),
      inputType: text("inputType"),
      value: text("value"),
    });
  }
  if (invalid > 0) warnings.push(`Skipped ${invalid} event(s) with an unknown type or viewport.`);

  // Replay.
  const engine = new SyncEngine({ viewports, master: baseMaster, modes, detached });
  const frames = [];
  for (let i = 0; i < events.length; ) {
    const frame = Math.floor((events[i].t * fps) / 1000);
    let j = i;
    while (j < events.length && Math.floor((events[j].t * fps) / 1000) === frame) j += 1;
    const out = engine.dispatchFrame(events.slice(i, j));
    frames.push({ frame, t: roundTo((frame * 1000) / fps, 2), ...out });
    i = j;
  }

  return {
    viewports: viewports.map((v) => v.label),
    sync: syncLabel,
    master: baseMaster,
    detached,
    fps,
    scale,
    layout,
    frames,
    stats: { events: events.length, frames: frames.length, ...engine.stats },
    telemetry: {
      viewports: viewports.length,
      active: viewports.length - detached.length,
      detached: detached.length,
    },
    warnings,
  };
}

// --- Live wall ---------------------------------------------------------------------

/** Keyboard shortcuts of the live wall (active while focus is outside the panes). */
export const SHORTCUTS = Object.freeze({
  "Alt+=": "Add the next preset viewport",
  "Alt+-": "Remove the last viewport (never the master)",
  "Alt+D": "Detach or re-attach the hovered viewport",
  "Alt+1": "Toggle scroll sync",
  "Alt+2": "Toggle pointer sync",
  "Alt+3": "Toggle input sync",
});

const ADD_ORDER = ["390x844", "768x1024", "1440x900", "iphone-se", "ipad-pro", "full-hd", "pixel-8", "laptop"];

/**
 * Mount a live sync wall: one iframe per viewport, scaled to fit the
 * container, with scroll / pointer / input sync for same-origin pages.
 * Cross-origin panes still render but cannot be driven (reported via
 * `onChange`'s `crossOrigin` list).
 *
 * @param {HTMLElement} container
 * @param {{ url: string, viewports?: unknown[], preset?: string, sync?: string,
 *   master?: string, onChange?: (state: object) => void }} options
 * @returns {{ state: () => object, add: (size: string) => boolean, remove: (label: string) => boolean,
 *   detach: (label: string) => void, setSync: (kind: string, on: boolean) => void, destroy: () => void }}
 */
export function createSyncWall(container, options) {
  const doc = container.ownerDocument;
  const win = doc.defaultView;
  const warnings = [];
  const viewports = resolveViewports(options, warnings);
  const engine = new SyncEngine({
    viewports,
    master: viewports.some((v) => v.label === options.master) ? options.master : viewports[0].label,
    modes: parseSync(options.sync, warnings),
  });
  const panes = new Map();
  const crossOrigin = new Set();
  let queue = [];
  let rafId = 0;
  let applying = false;
  let hovered = null;
  const cleanups = [];

  const state = () => ({
    viewports: viewports.map((v) => v.label),
    master: engine.master,
    sync: engine.modes.length ? engine.modes.join("+") : "none",
    detached: [...engine.detached],
    crossOrigin: [...crossOrigin],
    telemetry: {
      viewports: viewports.length,
      active: viewports.length - engine.detached.length,
      detached: engine.detached.length,
    },
    stats: { ...engine.stats },
    warnings: [...warnings],
  });
  const changed = () => options.onChange?.(state());

  const wall = doc.createElement("div");
  wall.className = "oxf-sync-wall";
  wall.style.cssText = "display:flex;gap:16px;align-items:flex-start;overflow:auto;";
  container.append(wall);

  function layout() {
    const sumW = viewports.reduce((s, v) => s + v.width, 0);
    const maxH = Math.max(...viewports.map((v) => v.height));
    const width = container.clientWidth || 1600;
    const height = container.clientHeight || 900;
    const scale = Math.max(Math.min((width - GUTTER * (viewports.length - 1)) / sumW, height / maxH, 1), 0.0001);
    for (const v of viewports) {
      const pane = panes.get(v.label);
      if (!pane) continue;
      pane.box.style.cssText = `position:relative;flex:none;width:${v.width * scale}px;height:${v.height * scale + 20}px;`;
      pane.frame.style.cssText = `width:${v.width}px;height:${v.height}px;border:0;transform:scale(${scale});transform-origin:0 0;`;
      pane.label.textContent = `${v.label} · ${viewportClass(v.width)}${v.label === engine.master ? " · master" : ""}${
        engine.detached.includes(v.label) ? " · detached" : ""
      }`;
    }
  }

  function apply(out) {
    applying = true;
    try {
      for (const t of out.scroll?.tops ?? []) panes.get(t.viewport)?.win?.scrollTo(0, t.top);
      for (const p of out.pointer?.positions ?? []) {
        const pane = panes.get(p.viewport);
        if (pane?.cursor) pane.cursor.style.transform = `translate(${p.x}px, ${p.y}px)`;
      }
      for (const a of out.actions) {
        if (a.type !== "input" && a.type !== "focus") continue;
        for (const label of a.mirrored) {
          const el = panes.get(label)?.win?.document.querySelector(a.target);
          if (!el) continue;
          if (a.type === "focus") el.focus({ preventScroll: true });
          else if (a.value !== null && "value" in el) {
            el.value = a.value;
            el.dispatchEvent(new el.ownerDocument.defaultView.Event("input", { bubbles: true }));
          }
        }
      }
    } finally {
      applying = false;
    }
    if (out.actions.length) layout();
  }

  function enqueue(event) {
    if (applying) return;
    queue.push(event);
    if (!rafId) {
      rafId = win.requestAnimationFrame(() => {
        rafId = 0;
        const batch = queue;
        queue = [];
        apply(engine.dispatchFrame(batch));
        changed();
      });
    }
  }

  function selectorFor(el) {
    if (el.id) return `#${el.id}`;
    if (el.name) return `${el.tagName.toLowerCase()}[name="${el.name}"]`;
    return el.tagName.toLowerCase();
  }

  function attach(v) {
    const pane = panes.get(v.label);
    let w;
    try {
      w = pane.frame.contentWindow;
      void w.document.body;
    } catch {
      crossOrigin.add(v.label);
      changed();
      return;
    }
    pane.win = w;
    const on = (target, type, fn) => {
      target.addEventListener(type, fn, true);
      cleanups.push(() => target.removeEventListener(type, fn, true));
    };
    const base = { viewport: v.label, top: 0, x: 0, y: 0, target: "", inputType: "", value: "" };
    on(w, "scroll", () => enqueue({ ...base, type: "scroll", top: w.scrollY }));
    on(w.document, "pointermove", (e) => enqueue({ ...base, type: "pointer", x: e.clientX, y: e.clientY }));
    on(w.document, "focusin", (e) => enqueue({ ...base, type: "focus", target: selectorFor(e.target) }));
    on(w.document, "focusout", () => enqueue({ ...base, type: "blur" }));
    on(w.document, "input", (e) =>
      enqueue({
        ...base,
        type: "input",
        target: selectorFor(e.target),
        inputType: e.target.type ?? "",
        value: String(e.target.value ?? ""),
      }),
    );
    const content = w.document.documentElement.scrollHeight;
    if (content >= v.height) v.content = content;
  }

  function mount(v) {
    const box = doc.createElement("div");
    box.className = "oxf-pane";
    const label = doc.createElement("div");
    label.className = "oxf-pane-label";
    label.style.cssText = "font:12px system-ui;height:20px;";
    const frame = doc.createElement("iframe");
    frame.title = `Viewport ${v.label}`;
    frame.src = options.url;
    const cursor = doc.createElement("div");
    cursor.className = "oxf-pane-cursor";
    cursor.style.cssText =
      "position:absolute;left:0;top:20px;width:8px;height:8px;border-radius:50%;background:#c2410c;pointer-events:none;";
    box.append(label, frame, cursor);
    box.addEventListener("pointerenter", () => (hovered = v.label));
    wall.append(box);
    panes.set(v.label, { box, label, frame, cursor, win: null });
    frame.addEventListener("load", () => attach(v));
  }

  function add(size) {
    const parsed = labelOf(size);
    if (!parsed || viewports.length >= MAX_VIEWPORTS || viewports.some((v) => v.label === parsed)) return false;
    const [w, h] = sizeOf(size);
    if (w < 200 || w > 7680 || h < 200 || h > 4320) return false;
    const v = { label: parsed, width: w, height: h, content: Math.max(defaultContentHeight(w), h) };
    viewports.push(v);
    mount(v);
    layout();
    changed();
    return true;
  }

  function remove(label) {
    const i = viewports.findIndex((v) => v.label === label);
    if (i < 0 || label === engine.master || label === engine.baseMaster) return false;
    viewports.splice(i, 1);
    engine.detached = engine.detached.filter((l) => l !== label);
    panes.get(label)?.box.remove();
    panes.delete(label);
    crossOrigin.delete(label);
    layout();
    changed();
    return true;
  }

  function detach(label) {
    if (label === engine.baseMaster || !viewports.some((v) => v.label === label)) return;
    engine.detached = engine.detached.includes(label)
      ? engine.detached.filter((l) => l !== label)
      : [...engine.detached, label];
    layout();
    changed();
  }

  function setSync(kind, on) {
    if (!SYNC_KINDS.includes(kind)) return;
    const next = new Set(engine.modes);
    if (on) next.add(kind);
    else next.delete(kind);
    engine.modes = SYNC_KINDS.filter((k) => next.has(k));
    changed();
  }

  const onKey = (e) => {
    if (!e.altKey) return;
    const key = e.code;
    if (key === "Equal") add(ADD_ORDER.find((s) => !viewports.some((v) => v.label === labelOf(s))) ?? "");
    else if (key === "Minus") {
      const last = [...viewports].reverse().find((v) => v.label !== engine.master && v.label !== engine.baseMaster);
      if (last) remove(last.label);
    } else if (key === "KeyD" && hovered) detach(hovered);
    else if (key === "Digit1" || key === "Digit2" || key === "Digit3") {
      const kind = SYNC_KINDS[Number(key.slice(5)) - 1];
      setSync(kind, !engine.modes.includes(kind));
    } else return;
    e.preventDefault();
  };
  doc.addEventListener("keydown", onKey);

  for (const v of viewports) mount(v);
  layout();
  const resize = () => layout();
  win.addEventListener("resize", resize);
  changed();

  return {
    state,
    add,
    remove,
    detach,
    setSync,
    destroy() {
      if (rafId) win.cancelAnimationFrame(rafId);
      doc.removeEventListener("keydown", onKey);
      win.removeEventListener("resize", resize);
      for (const fn of cleanups) fn();
      wall.remove();
    },
  };
}

export default {
  id: "m06",
  name: "Responsive Sync Wall",
  summary: "Drive mobile, tablet, and desktop viewports with synchronized scroll, pointer, and input.",
  keyboardShortcut: "Alt+R",
  targetFiles: [
    "browser-ui/src/capabilities/m06-responsive-sync-wall/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m06_responsive_sync_wall.rs",
    "docs/specs/m06.md",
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
    return plan(params);
  },
};
