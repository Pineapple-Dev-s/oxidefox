/**
 * m15 — Vertical Zen Chrome.
 *
 * 120fps collapsible vertical tabs, borderless Zen mode (`userChrome.css`),
 * and a Rust telemetry status bar.
 *
 * The pure pipeline (`chrome`) is a byte-for-byte twin of
 * `crates/oxidefox-daemon/src/capabilities/m15_vertical_zen_chrome.rs`: it
 * replays toggle / hover / resize / shortcut events, lays out (and
 * virtualizes) the rail, builds the telemetry status bar from a ring buffer
 * of FPS samples, and reports the chrome layers and the `userChrome.css`
 * attributes and variables. `createZenChrome` applies the same state to a
 * live document from a 120 Hz RAF loop.
 */

import { formatNumber, roundTo } from "../../core/color.mjs";

/** Width of the collapsed rail, in CSS pixels. */
export const RAIL_COLLAPSED = 40;
/** Default width of the expanded rail. */
export const RAIL_EXPANDED = 240;
/** Viewports narrower than this collapse the rail automatically. */
export const NARROW_BELOW = 900;
/** Height of the status bar. */
export const STATUS_BAR_HEIGHT = 22;
/** The rail is virtualized above this many tabs. */
export const VIRTUALIZE_AFTER = 40;
/** Rows rendered beyond each edge of the visible window. */
export const OVERSCAN = 4;
/** Capacity of the FPS sample ring (one second at 120 Hz). */
export const RING_CAPACITY = 120;
/** At most this many tabs are considered. */
export const MAX_TABS = 10000;
/** At most this many events are considered. */
export const MAX_EVENTS = 1000;
/** Shortcut that toggles Zen mode. */
export const ZEN_SHORTCUT = "Cmd+Shift+Z";
/** Shortcut that folds or unfolds the vertical rail. */
export const RAIL_SHORTCUT = "Cmd+Alt+B";

// --- Helpers ---------------------------------------------------------------------

const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
function field(value, key) {
  return isObject(value) && own(value, key) ? value[key] : undefined;
}
const finite = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const asciiLower = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
const isWs = (c) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\v" || c === "\f";
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
function trimAscii(s) {
  let a = 0;
  let b = s.length;
  while (a < b && isWs(s[a])) a += 1;
  while (b > a && isWs(s[b - 1])) b -= 1;
  return s.slice(a, b);
}

/** Args-style lookup: nested `params` first, then the top level; `null` is absent. */
function arg(params, key) {
  const nested = field(params, "params");
  const v = isObject(nested) && own(nested, key) ? nested[key] : field(params, key);
  return v === null ? undefined : v;
}
const bool = (v, d) => (typeof v === "boolean" ? v : d);

/**
 * A bounded ring buffer (twin of the daemon's `RingBuffer`): when full,
 * pushing overwrites the oldest element and counts it as dropped.
 */
export class RingBuffer {
  /** @param {number} capacity */
  constructor(capacity) {
    this.capacity = Math.max(1, capacity);
    this.items = [];
    this.dropped = 0;
  }

  /** @param {*} item */
  push(item) {
    if (this.items.length === this.capacity) {
      this.items.shift();
      this.dropped += 1;
    }
    this.items.push(item);
  }

  /** Contents, oldest first. */
  toArray() {
    return [...this.items];
  }
}

/**
 * Canonical form of a shortcut: lowercase, `ctrl`/`meta`/`command` → `cmd`,
 * `option` → `alt`, modifiers sorted. `null` when it has no key.
 * @param {string} text
 * @returns {string | null}
 */
export function canonicalShortcut(text) {
  const parts = text.split("+").map((p) => asciiLower(trimAscii(p)));
  const key = parts.pop();
  if (!key) return null;
  const map = { ctrl: "cmd", control: "cmd", meta: "cmd", command: "cmd", cmd: "cmd", option: "alt", alt: "alt", shift: "shift" };
  const mods = parts.map((m) => (own(map, m) ? map[m] : "?"));
  if (mods.includes("?")) return null;
  const unique = [...new Set(mods)].sort();
  return [...unique, key].join("+");
}

/**
 * The canonical shortcut of a keyboard event (for matching against
 * {@link ZEN_SHORTCUT} / {@link RAIL_SHORTCUT}).
 * @param {{ ctrlKey?: boolean, metaKey?: boolean, altKey?: boolean, shiftKey?: boolean, code?: string, key?: string }} e
 * @returns {string | null}
 */
export function shortcutFromEvent(e) {
  const code = e.code ?? "";
  const key = code.startsWith("Key") ? code.slice(3) : code.startsWith("Digit") ? code.slice(5) : e.key ?? "";
  const mods = [];
  if (e.ctrlKey || e.metaKey) mods.push("Cmd");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  return canonicalShortcut([...mods, key].join("+"));
}

/**
 * Whether the rail is shown collapsed (by preference, Zen, or width).
 * @param {{ zen: boolean, collapsed: boolean, width: number }} state
 */
export function effectiveCollapsed(state) {
  return state.collapsed || state.zen || state.width < NARROW_BELOW;
}

/**
 * Visible rail width for a state.
 * @param {{ zen: boolean, collapsed: boolean, hover: boolean, width: number }} state
 * @param {boolean} vertical
 * @param {number} expanded
 */
export function railWidth(state, vertical, expanded) {
  if (!vertical) return 0;
  return effectiveCollapsed(state) && !state.hover ? RAIL_COLLAPSED : expanded;
}

/**
 * Apply one event (`"toggle-zen"`, `"toggle-rail"`, `"hover"`, `"leave"`,
 * `{ type: "resize", width?, height? }`, `{ type: "key", key }`) to a state.
 * @param {object} state  Mutated in place.
 * @param {unknown} event
 * @returns {string | null} The canonical action, or `null` when unknown.
 */
export function applyEvent(state, event) {
  const kind = typeof event === "string" ? event : typeof field(event, "type") === "string" ? field(event, "type") : "";
  let action;
  if (kind === "key") {
    const k = field(event, "key");
    const key = typeof k === "string" ? canonicalShortcut(k) : null;
    if (key !== null && key === canonicalShortcut(ZEN_SHORTCUT)) action = "toggle-zen";
    else if (key !== null && key === canonicalShortcut(RAIL_SHORTCUT)) action = "toggle-rail";
    else return null;
  } else if (["toggle-zen", "toggle-rail", "hover", "leave", "resize"].includes(kind)) {
    action = kind;
  } else {
    return null;
  }
  if (action === "toggle-zen") state.zen = !state.zen;
  else if (action === "toggle-rail") state.collapsed = !state.collapsed;
  else if (action === "hover") state.hover = true;
  else if (action === "leave") state.hover = false;
  else {
    const dim = (k) => {
      const n = finite(field(event, k));
      return n !== undefined && n >= 0 ? Math.min(Math.floor(n), 20000) : undefined;
    };
    const w = dim("width");
    const h = dim("height");
    if (w === undefined && h === undefined) return null;
    if (w !== undefined) state.width = w;
    if (h !== undefined) state.height = h;
  }
  return action;
}

/**
 * The virtualized window of the rail.
 * @param {number} total  Tab count.
 * @param {number} row    Row height.
 * @param {number} avail  Visible rail height.
 * @param {number} scrollTop
 * @returns {{ first: number | null, last: number | null, rendered: number }}
 */
export function railWindow(total, row, avail, scrollTop) {
  if (total === 0) return { first: null, last: null, rendered: 0 };
  if (total <= VIRTUALIZE_AFTER) return { first: 0, last: total - 1, rendered: total };
  const firstVisible = Math.floor(scrollTop / row);
  const lastVisible = Math.ceil((scrollTop + avail) / row) - 1;
  const first = Math.max(firstVisible - OVERSCAN, 0);
  const last = Math.max(Math.min(lastVisible + OVERSCAN, total - 1), first);
  return { first, last, rendered: last - first + 1 };
}

const levelRatio = (value, target) => (value >= 0.9 * target ? "ok" : value >= 0.5 * target ? "warn" : "err");

function sampleSamples() {
  return Array.from({ length: 130 }, (_, i) => (i % 13 === 0 ? 118 : i % 7 === 0 ? 119 : 120));
}

// --- Pure pipeline -----------------------------------------------------------------

/**
 * Compute the chrome state (the capability sample).
 * @param {object} [params]  `fps`, `zen`, `collapsed`, `hover`, `vertical`, `statusBar`, `expandedWidth`,
 *   `viewport`, `tabs`, `scrollTop`, `events`, `telemetry`.
 * @returns {object} The same JSON as the Rust slot.
 */
export function chrome(params = {}) {
  const warnings = [];
  const f = finite(arg(params, "fps"));
  const fpsTarget = f !== undefined ? Math.round(clamp(f, 30, 360)) : 120;
  const vertical = bool(arg(params, "vertical"), true);
  const statusBar = bool(arg(params, "statusBar"), true);
  const ew = finite(arg(params, "expandedWidth"));
  const expanded = ew !== undefined ? Math.round(clamp(ew, 160, 480)) : RAIL_EXPANDED;
  const viewport = arg(params, "viewport");
  const dim = (k, d) => {
    const n = finite(field(viewport, k));
    return n !== undefined && n >= 0 ? Math.min(Math.floor(n), 20000) : d;
  };
  const state = {
    zen: bool(arg(params, "zen"), true),
    collapsed: bool(arg(params, "collapsed"), true),
    hover: bool(arg(params, "hover"), false),
    width: dim("width", 1440),
    height: dim("height", 900),
  };

  // Events.
  const ev = arg(params, "events");
  const events = Array.isArray(ev) ? ev : [];
  if (events.length > MAX_EVENTS) warnings.push(`Only the first ${MAX_EVENTS} of ${events.length} events were replayed.`);
  const history = [];
  events.slice(0, MAX_EVENTS).forEach((e, i) => {
    const action = applyEvent(state, e);
    if (action === null) warnings.push(`Ignored event ${i + 1}: unknown or incomplete.`);
    else {
      history.push({
        event: action,
        zenMode: state.zen,
        collapsed: effectiveCollapsed(state),
        railWidth: railWidth(state, vertical, expanded),
      });
    }
  });

  // Rail.
  const tabsRaw = arg(params, "tabs");
  let tabCount;
  if (Array.isArray(tabsRaw)) tabCount = tabsRaw.length;
  else if (finite(tabsRaw) !== undefined && tabsRaw >= 0) tabCount = Math.floor(tabsRaw);
  else if (tabsRaw !== undefined) {
    warnings.push("Ignored tabs: expected a count or a list.");
    tabCount = 64;
  } else tabCount = 64;
  if (tabCount > MAX_TABS) warnings.push(`Only the first ${MAX_TABS} tabs are laid out.`);
  tabCount = Math.min(tabCount, MAX_TABS);
  const collapsed = effectiveCollapsed(state);
  const narrow = state.width < NARROW_BELOW;
  const overlay = vertical && state.hover && collapsed;
  const width = railWidth(state, vertical, expanded);
  const inset = !vertical ? 0 : collapsed ? RAIL_COLLAPSED : expanded;
  const row = collapsed && !state.hover ? 40 : 36;
  const avail = Math.max(state.height - (statusBar ? STATUS_BAR_HEIGHT : 0), 0);
  const scrollHeight = tabCount * row;
  const st = finite(arg(params, "scrollTop"));
  const scrollTop = clamp(st !== undefined ? Math.floor(st) : 0, 0, Math.max(scrollHeight - avail, 0));
  const win = vertical ? railWindow(tabCount, row, avail, scrollTop) : { first: null, last: null, rendered: 0 };

  // Telemetry.
  const t = arg(params, "telemetry");
  const tnum = (k) => finite(field(t, k));
  const samplesRaw = field(t, "samples");
  const samples = Array.isArray(samplesRaw) ? samplesRaw.filter((n) => finite(n) !== undefined && n >= 0) : sampleSamples();
  const ring = new RingBuffer(RING_CAPACITY);
  for (const s of samples) ring.push(s);
  const buffered = ring.toArray();
  let fps = 0;
  let minFps = 0;
  if (buffered.length === 0) warnings.push("No telemetry samples yet.");
  else {
    let sum = 0;
    for (const s of buffered) sum += s;
    fps = Math.round(sum / buffered.length);
    minFps = roundTo(Math.min(...buffered), 1);
  }
  const ipcMs = roundTo(clamp(tnum("ipcMs") ?? 0.8, 0, 60000), 2);
  const slotObj = field(t, "slots");
  const slotNum = (k, d) => {
    const n = finite(field(slotObj, k));
    return n !== undefined && n >= 0 ? Math.min(Math.floor(n), 1000) : d;
  };
  const slotsTotal = slotNum("total", 15);
  const slotsReady = Math.min(slotNum("ready", slotsTotal), slotsTotal);
  const now = tnum("now") ?? 10000;
  const updated = tnum("updatedAt") ?? 9984;
  const sa = tnum("staleAfterMs");
  const staleAfter = sa !== undefined ? clamp(sa, 100, 60000) : 1000;
  const age = Math.max(now - updated, 0);
  const stale = age > staleAfter;

  const level = (l) => (stale ? "stale" : l);
  const status = [
    { key: "fps", text: `${formatNumber(fps, 0)} fps`, level: level(levelRatio(fps, fpsTarget)) },
    {
      key: "ipc",
      text: `ipc ${formatNumber(ipcMs, 2)} ms`,
      level: level(ipcMs <= 4 ? "ok" : ipcMs <= 16 ? "warn" : "err"),
    },
    {
      key: "slots",
      text: `${formatNumber(slotsReady, 0)}/${formatNumber(slotsTotal, 0)} slots`,
      level: level(slotsReady === slotsTotal ? "ok" : slotsReady > 0 ? "warn" : "err"),
    },
    { key: "memory", text: `ring ${buffered.length}/${RING_CAPACITY}`, level: level("ok") },
  ];
  if (stale) status.push({ key: "stale", text: `stale ${formatNumber(age / 1000, 1)} s`, level: "warn" });

  const px = (n) => `${formatNumber(n, 0)}px`;
  const attr = (selector, name, value) => ({ selector, name, value: String(value) });
  return {
    fps: fpsTarget,
    zenMode: state.zen,
    vertical,
    railWidth: width,
    statusBar,
    telemetry: {
      fps,
      minFps,
      memory: "rust-ringbuffer",
      buffered: buffered.length,
      capacity: RING_CAPACITY,
      dropped: ring.dropped,
      ipcMs,
      slotsReady,
      slotsTotal,
      ageMs: roundTo(age, 2),
      stale,
    },
    rail: {
      visible: vertical,
      collapsed,
      autoCollapsed: narrow && !state.collapsed,
      overlay,
      width,
      expandedWidth: expanded,
      contentInset: inset,
      rowHeight: row,
      tabCount,
      virtualized: vertical && tabCount > VIRTUALIZE_AFTER,
      scrollTop,
      scrollHeight,
      firstIndex: win.first,
      lastIndex: win.last,
      rendered: win.rendered,
    },
    status,
    layers: [
      { name: "content", z: 0, visible: true },
      { name: "rail", z: 10, visible: vertical },
      { name: "toolbar", z: 20, visible: !state.zen },
      { name: "rail-overlay", z: 30, visible: overlay },
      { name: "status-bar", z: 2147483647, visible: statusBar },
    ],
    chrome: {
      attributes: [
        attr("body", "zen-mode", state.zen),
        attr("#tabbrowser-tabs", "zen-vertical", vertical),
        attr("#tabbrowser-tabs", "zen-collapsed", collapsed),
        attr("#tabbrowser-tabs", "zen-overlay", overlay),
        attr("#ox-telemetry-status", "stale", stale),
      ],
      variables: {
        "--ox-zen-rail-width": px(width),
        "--ox-zen-rail-expanded": px(expanded),
        "--ox-zen-content-inset": px(inset),
      },
    },
    loop: {
      hz: fpsTarget,
      frameBudgetMs: roundTo(1000 / fpsTarget, 2),
      statusEveryFrames: Math.round(fpsTarget / 4),
    },
    shortcuts: { zen: ZEN_SHORTCUT, rail: RAIL_SHORTCUT },
    history,
    warnings,
  };
}

// --- Live chrome -------------------------------------------------------------------

/**
 * Drive the Zen chrome on a live document: applies the `userChrome.css`
 * attributes and variables, handles the Zen / rail shortcuts, rail hover,
 * and resizes, and runs a RAF loop that measures FPS into a ring buffer and
 * refreshes the status bar every `statusEveryFrames` frames (4 Hz at
 * 120 Hz). Telemetry that stops updating is flagged stale.
 *
 * With `activeMs`, the loop runs only that long after the last pointer,
 * wheel, key or focus event and sleeps in between (`onWake` is called when
 * it starts again): a sidebar left open costs no frame callback, no
 * status-bar rebuild and no repaint while nobody touches it.
 *
 * @param {Document} doc
 * @param {{ fps?: number, zen?: boolean, collapsed?: boolean, tabs?: number,
 *   activeMs?: number, staleAfterMs?: number, onWake?: () => void,
 *   onChange?: (result: object) => void }} [options]
 * @returns {{ toggleZen: () => void, toggleRail: () => void,
 *   setTelemetry: (t: { ipcMs?: number, slots?: { ready: number, total: number } }) => void,
 *   active: () => boolean, result: () => object, destroy: () => void }}
 */
export function createZenChrome(doc, options = {}) {
  const win = doc.defaultView;
  const state = {
    zen: options.zen ?? true,
    collapsed: options.collapsed ?? true,
    hover: false,
    width: win.innerWidth ?? 1440,
    height: win.innerHeight ?? 900,
  };
  const samples = new RingBuffer(RING_CAPACITY);
  const extra = { ipcMs: 0.8, slots: { ready: 15, total: 15 }, updatedAt: 0 };
  let frame = 0;
  let last = null;
  let rafId = 0;
  let current = null;

  const compute = () =>
    chrome({
      fps: options.fps ?? 120,
      zen: state.zen,
      collapsed: state.collapsed,
      hover: state.hover,
      viewport: { width: state.width, height: state.height },
      tabs: options.tabs ?? doc.querySelectorAll?.(".tabbrowser-tab").length ?? 0,
      telemetry: {
        samples: samples.toArray(),
        ipcMs: extra.ipcMs,
        slots: extra.slots,
        now: win.performance?.now() ?? 0,
        updatedAt: extra.updatedAt,
        ...(options.staleAfterMs ? { staleAfterMs: options.staleAfterMs } : {}),
      },
    });

  const paint = () => {
    current = compute();
    for (const a of current.chrome.attributes) {
      const el = a.selector === "body" ? doc.body : doc.querySelector(a.selector);
      el?.setAttribute(a.name, a.value);
    }
    for (const [k, v] of Object.entries(current.chrome.variables)) doc.documentElement?.style.setProperty(k, v);
    const bar = doc.querySelector("#ox-telemetry-status");
    if (bar) {
      bar.textContent = "";
      for (const s of current.status) {
        const span = doc.createElement("span");
        span.className = `ox-stat ox-stat--${s.level}`;
        span.textContent = s.text;
        bar.append(span);
      }
    }
    options.onChange?.(current);
  };

  const activeMs = options.activeMs ?? 0;
  let lastInput = win.performance?.now() ?? 0;
  let running = false;
  const tick = (t) => {
    if (activeMs && (win.performance?.now() ?? t) - lastInput > activeMs) {
      // Asleep until the next input: the last figures stay on the bar.
      running = false;
      last = null;
      paint();
      return;
    }
    if (last !== null && t > last) samples.push(1000 / (t - last));
    last = t;
    frame += 1;
    if (frame % Math.max(1, Math.round((options.fps ?? 120) / 4)) === 0) paint();
    rafId = win.requestAnimationFrame(tick);
  };
  const start = () => {
    if (running) return;
    running = true;
    rafId = win.requestAnimationFrame(tick);
  };
  const wake = () => {
    lastInput = win.performance?.now() ?? 0;
    if (running) return;
    start();
    options.onWake?.();
  };
  const inputs = activeMs ? ["pointermove", "pointerdown", "wheel", "keydown", "focus"] : [];

  const onKey = (e) => {
    const key = shortcutFromEvent(e);
    if (key === canonicalShortcut(ZEN_SHORTCUT)) applyEvent(state, "toggle-zen");
    else if (key === canonicalShortcut(RAIL_SHORTCUT)) applyEvent(state, "toggle-rail");
    else return;
    e.preventDefault?.();
    paint();
  };
  const rail = doc.querySelector("#tabbrowser-tabs");
  const onEnter = () => {
    applyEvent(state, "hover");
    paint();
  };
  const onLeave = () => {
    applyEvent(state, "leave");
    paint();
  };
  const onResize = () => {
    applyEvent(state, { type: "resize", width: win.innerWidth, height: win.innerHeight });
    paint();
  };
  doc.addEventListener("keydown", onKey);
  rail?.addEventListener("mouseenter", onEnter);
  rail?.addEventListener("mouseleave", onLeave);
  win.addEventListener("resize", onResize);
  for (const type of inputs) win.addEventListener(type, wake, { passive: true });
  paint();
  start();

  return {
    toggleZen() {
      applyEvent(state, "toggle-zen");
      paint();
    },
    toggleRail() {
      applyEvent(state, "toggle-rail");
      paint();
    },
    setTelemetry(t) {
      if (typeof t.ipcMs === "number") extra.ipcMs = t.ipcMs;
      if (t.slots) extra.slots = t.slots;
      extra.updatedAt = win.performance?.now() ?? 0;
    },
    active: () => running,
    result: () => current,
    destroy() {
      running = false;
      win.cancelAnimationFrame(rafId);
      for (const type of inputs) win.removeEventListener(type, wake);
      doc.removeEventListener("keydown", onKey);
      rail?.removeEventListener("mouseenter", onEnter);
      rail?.removeEventListener("mouseleave", onLeave);
      win.removeEventListener("resize", onResize);
    },
  };
}

export default {
  id: "m15",
  name: "Vertical Zen Chrome",
  summary: "120fps collapsible vertical tabs, borderless Zen mode, and a Rust telemetry status bar.",
  keyboardShortcut: "Cmd+Shift+Z",
  targetFiles: [
    "browser-ui/src/capabilities/m15-vertical-zen-chrome/index.mjs",
    "engine/chrome/slots/m15-vertical-zen-chrome.css",
    "crates/oxidefox-daemon/src/capabilities/m15_vertical_zen_chrome.rs",
    "docs/specs/m15.md",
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
    return chrome(params);
  },
};
