import test from "node:test";
import assert from "node:assert/strict";

import m15, {
  RingBuffer,
  applyEvent,
  canonicalShortcut,
  chrome,
  createZenChrome,
  railWindow,
  shortcutFromEvent,
} from "../src/capabilities/m15-vertical-zen-chrome/index.mjs";

test("m15 sample keeps the documented contract", () => {
  const out = m15.executeSample({});
  assert.equal(out.fps, 120);
  assert.equal(out.zenMode, true);
  assert.equal(out.vertical, true);
  assert.equal(out.railWidth, 40);
  assert.equal(out.statusBar, true);
  assert.equal(out.telemetry.fps, 120);
  assert.equal(out.telemetry.memory, "rust-ringbuffer");
  assert.equal(out.telemetry.dropped, 10);
  assert.equal(out.rail.rendered, 26);
});

test("m15 zen toggle state and shortcuts", () => {
  const out = chrome({ events: ["toggle-zen", { type: "key", key: "ctrl + shift + z" }, { type: "key", key: "Shift+Cmd+Z" }, "bogus"] });
  assert.deepEqual(out.history.map((h) => h.zenMode), [false, true, false]);
  assert.equal(out.zenMode, false);
  assert.equal(out.warnings.length, 1);
  assert.equal(canonicalShortcut("Shift + Control + z"), "cmd+shift+z");
  assert.equal(canonicalShortcut("Hyper+K"), null);
  assert.equal(shortcutFromEvent({ metaKey: true, shiftKey: true, code: "KeyZ" }), "cmd+shift+z");
  const state = { zen: false, collapsed: true, hover: false, width: 1440, height: 900 };
  assert.equal(applyEvent(state, { type: "key", key: "Cmd+Alt+B" }), "toggle-rail");
  assert.equal(state.collapsed, false);
  // Zen hides the toolbar but never the status bar.
  const layers = Object.fromEntries(chrome({ zen: true }).layers.map((l) => [l.name, l.visible]));
  assert.equal(layers.toolbar, false);
  assert.equal(layers["status-bar"], true);
});

test("m15 rail collapse, hover overlay, and narrow viewports", () => {
  assert.equal(chrome({ zen: false, collapsed: false }).railWidth, 240);
  const narrow = chrome({ zen: false, collapsed: false, viewport: { width: 800 } });
  assert.equal(narrow.railWidth, 40);
  assert.equal(narrow.rail.autoCollapsed, true);
  const hover = chrome({ hover: true });
  assert.equal(hover.railWidth, 240);
  assert.equal(hover.rail.overlay, true);
  assert.equal(hover.rail.contentInset, 40);
  assert.equal(chrome({ vertical: false }).railWidth, 0);
});

test("m15 rail virtualization window", () => {
  assert.deepEqual(railWindow(0, 40, 878, 0), { first: null, last: null, rendered: 0 });
  assert.deepEqual(railWindow(10, 40, 878, 0), { first: 0, last: 9, rendered: 10 });
  assert.deepEqual(railWindow(1000, 40, 878, 4000), { first: 96, last: 125, rendered: 30 });
  const end = chrome({ tabs: 1000, scrollTop: 1e9 });
  assert.equal(end.rail.scrollTop, 39122);
  assert.equal(end.rail.lastIndex, 999);
});

test("m15 telemetry bar levels, ring buffer, and stale indicator", () => {
  const ring = new RingBuffer(2);
  [1, 2, 3].forEach((n) => ring.push(n));
  assert.deepEqual(ring.toArray(), [2, 3]);
  assert.equal(ring.dropped, 1);
  const out = chrome({
    fps: 60,
    telemetry: { samples: [20, 40], ipcMs: 7.256, slots: { ready: 12, total: 15 }, now: 5000, updatedAt: 2500 },
  });
  assert.deepEqual(
    out.status.map((s) => [s.text, s.level]),
    [
      ["30 fps", "stale"],
      ["ipc 7.26 ms", "stale"],
      ["12/15 slots", "stale"],
      ["ring 2/120", "stale"],
      ["stale 2.5 s", "warn"],
    ],
  );
  const fresh = chrome({ telemetry: { samples: [100], ipcMs: 20, slots: { ready: 0 } } });
  assert.deepEqual(fresh.status.slice(0, 3).map((s) => s.level), ["warn", "err", "err"]);
});

test("m15 live chrome applies attributes and handles shortcuts", () => {
  const attrs = new Map();
  const element = (sel) => ({
    setAttribute: (k, v) => attrs.set(`${sel}[${k}]`, v),
    addEventListener() {},
    removeEventListener() {},
    append() {},
    set textContent(_) {},
  });
  const vars = {};
  const listeners = {};
  const rafs = [];
  let now = 0;
  const win = {
    innerWidth: 1440,
    innerHeight: 900,
    performance: { now: () => now },
    requestAnimationFrame: (fn) => rafs.push(fn),
    cancelAnimationFrame() {},
    addEventListener() {},
    removeEventListener() {},
  };
  const doc = {
    defaultView: win,
    body: element("body"),
    documentElement: { style: { setProperty: (k, v) => (vars[k] = v) } },
    querySelector: (sel) => element(sel),
    querySelectorAll: () => ({ length: 12 }),
    createElement: () => ({}),
    addEventListener: (t, fn) => (listeners[t] = fn),
    removeEventListener() {},
  };
  const live = createZenChrome(doc, {});
  assert.equal(attrs.get("body[zen-mode]"), "true");
  assert.equal(vars["--ox-zen-rail-width"], "40px");
  listeners.keydown({ ctrlKey: true, shiftKey: true, code: "KeyZ", preventDefault() {} });
  assert.equal(attrs.get("body[zen-mode]"), "false");
  live.toggleRail();
  assert.equal(vars["--ox-zen-rail-width"], "240px");
  for (let i = 0; i < 31; i += 1) {
    now = i * 8.33;
    rafs.shift()(now);
  }
  live.setTelemetry({ ipcMs: 2 });
  assert.equal(live.result().telemetry.fps, 120);
  assert.equal(live.result().rail.tabCount, 12);
  live.destroy();
});

test("m15 with activeMs: the frame loop sleeps when nobody uses the sidebar, and wakes on input", () => {
  const winListeners = {};
  const rafs = [];
  let now = 0;
  let woken = 0;
  const element = () => ({ setAttribute() {}, append() {}, addEventListener() {}, removeEventListener() {}, set textContent(_) {} });
  const win = {
    innerWidth: 400,
    innerHeight: 900,
    performance: { now: () => now },
    requestAnimationFrame: (fn) => rafs.push(fn),
    cancelAnimationFrame() {},
    addEventListener: (t, fn) => (winListeners[t] = fn),
    removeEventListener: (t) => delete winListeners[t],
  };
  const doc = {
    defaultView: win,
    body: element(),
    documentElement: { style: { setProperty() {} } },
    querySelector: () => element(),
    querySelectorAll: () => ({ length: 3 }),
    createElement: () => ({}),
    addEventListener() {},
    removeEventListener() {},
  };
  const live = createZenChrome(doc, { activeMs: 1000, onWake: () => (woken += 1) });
  assert.equal(live.active(), true);
  for (let i = 0; i < 200 && rafs.length; i += 1) {
    now += 16;
    rafs.shift()(now);
  }
  assert.equal(rafs.length, 0, "no frame callback is left waiting");
  assert.equal(live.active(), false);
  assert.ok(now < 1100, `asleep about activeMs after the start (${now} ms)`);
  winListeners.pointermove();
  assert.equal(live.active(), true);
  assert.equal(rafs.length, 1);
  assert.equal(woken, 1);
  winListeners.wheel();
  assert.equal(woken, 1, "already awake: no second wake");
  live.destroy();
  assert.equal(winListeners.pointermove, undefined);
  // Without activeMs (the workbench), the loop never sleeps.
  const always = createZenChrome(doc, {});
  for (let i = 0; i < 300; i += 1) {
    now += 16;
    rafs.shift()(now);
  }
  assert.equal(always.active(), true);
  assert.equal(rafs.length, 1);
  always.destroy();
});
