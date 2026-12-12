import test from "node:test";
import assert from "node:assert/strict";

import m06, {
  SyncEngine,
  createSyncWall,
  defaultContentHeight,
  isSensitive,
  mapPointer,
  mapScroll,
  parseSize,
  parseSync,
  plan,
  resolveViewports,
} from "../src/capabilities/m06-responsive-sync-wall/index.mjs";

const vp = (width, height, content) => ({ label: `${width}x${height}`, width, height, content });

test("m06 sample keeps the documented contract", () => {
  const out = m06.executeSample({});
  assert.deepEqual(out.viewports, ["390x844", "768x1024", "1440x900"]);
  assert.equal(out.sync, "scroll+pointer+input");
  assert.equal(out.master, "390x844");
  assert.equal(out.scale, 0.6035);
  assert.deepEqual(out.stats, { events: 12, frames: 6, coalesced: 2, ignored: 1, redacted: 1, promotions: 1 });
  assert.deepEqual(out.telemetry, { viewports: 3, active: 3, detached: 0 });
  assert.deepEqual(out.warnings, []);
});

test("m06 fraction sync math", () => {
  const phone = vp(390, 844, 4844);
  const desk = vp(1440, 900, 2900);
  assert.deepEqual(mapScroll(2000, phone, desk), { fraction: 0.5, top: 1000 });
  assert.deepEqual(mapScroll(9999, phone, desk), { fraction: 1, top: 2000 });
  assert.deepEqual(mapScroll(-5, phone, desk), { fraction: 0, top: 0 });
  assert.deepEqual(mapScroll(100, vp(800, 600, 600), desk), { fraction: 0, top: 0 });
  assert.equal(defaultContentHeight(1440), 2400);
  assert.equal(defaultContentHeight(390), 4612);
});

test("m06 pointer mapping uses normalized coordinates", () => {
  const phone = vp(390, 844, 2000);
  const desk = vp(1440, 900, 2000);
  assert.deepEqual(mapPointer(195, 422, phone, desk), { x: 720, y: 450 });
  assert.deepEqual(mapPointer(-10, 9999, phone, desk), { x: 0, y: 900 });
});

test("m06 replay coalesces per frame, promotes on focus, and redacts secrets", () => {
  const out = plan({});
  assert.equal(out.frames[0].coalesced, 2);
  assert.equal(out.frames[0].scroll.top, 1200);
  assert.deepEqual(out.frames[0].pointer.positions[1], { viewport: "1440x900", x: 720, y: 450 });
  const focus = out.frames.find((f) => f.actions.length === 3);
  assert.equal(focus.master, "768x1024");
  assert.deepEqual(focus.actions[1].mirrored, ["390x844", "1440x900"]);
  assert.equal(focus.actions[2].value, null);
  assert.deepEqual(focus.actions[2].mirrored, []);
  assert.equal(out.frames.at(-1).master, "390x844");
  assert.ok(isSensitive("api_token"));
  assert.ok(isSensitive("pin", "PASSWORD"));
  assert.ok(!isSensitive("#email", "email"));
});

test("m06 validates viewports, presets, sync modes, and detach", () => {
  assert.deepEqual(parseSize("iPhone-15"), [393, 852]);
  assert.deepEqual(parseSize("390 × 844"), [390, 844]);
  assert.equal(parseSize("123456x1"), null);
  const warnings = [];
  const list = resolveViewports({ viewports: ["390x844", "desktop", "390x844", "10x10", "bogus", 3] }, warnings);
  assert.deepEqual(list.map((v) => v.label), ["390x844", "1440x900"]);
  assert.equal(warnings.length, 4);
  assert.deepEqual(parseSync("Pointer, scroll"), ["scroll", "pointer"]);
  assert.deepEqual(parseSync("none"), []);
  const out = plan({ sync: "pointer+scroll", detached: ["1440x900", "390x844"] });
  assert.deepEqual(out.detached, ["1440x900"]);
  assert.equal(out.frames[0].scroll.tops.length, 1);
  assert.ok(out.warnings.some((w) => w.includes("cannot be detached")));
});

test("m06 engine ignores followers and detached panes", () => {
  const engine = new SyncEngine({
    viewports: [vp(390, 844, 3000), vp(768, 1024, 3000), vp(1440, 900, 3000)],
    master: "390x844",
    modes: ["scroll"],
    detached: ["1440x900"],
  });
  const base = { top: 0, x: 0, y: 0, target: "", inputType: "", value: "" };
  const out = engine.dispatchFrame([
    { ...base, type: "scroll", viewport: "768x1024", top: 50 },
    { ...base, type: "pointer", viewport: "390x844", x: 1, y: 1 },
    { ...base, type: "focus", viewport: "1440x900" },
    { ...base, type: "scroll", viewport: "390x844", top: 1078 },
  ]);
  assert.equal(out.pointer, null);
  assert.deepEqual(out.scroll.tops, [{ viewport: "768x1024", top: 988 }]);
  assert.deepEqual(engine.stats, { coalesced: 0, ignored: 3, redacted: 0, promotions: 0 });
});

// --- Minimal DOM fake for the live wall ------------------------------------------------

function fakeTarget() {
  const listeners = {};
  return {
    listeners,
    addEventListener(type, fn) {
      (listeners[type] ??= []).push(fn);
    },
    removeEventListener(type, fn) {
      listeners[type] = (listeners[type] ?? []).filter((f) => f !== fn);
    },
    fire(type, event = {}) {
      for (const fn of listeners[type] ?? []) fn(event);
    },
  };
}

function fakeDom() {
  const frames = [];
  const rafs = [];
  const win = Object.assign(fakeTarget(), {
    requestAnimationFrame: (fn) => rafs.push(fn),
    cancelAnimationFrame() {},
  });
  const doc = Object.assign(fakeTarget(), {
    defaultView: win,
    createElement(tag) {
      const el = Object.assign(fakeTarget(), {
        tag,
        style: {},
        children: [],
        append(...kids) {
          this.children.push(...kids);
        },
        remove() {
          this.removed = true;
        },
      });
      if (tag === "iframe") {
        const fields = { "#email": { value: "", dispatchEvent() {}, ownerDocument: { defaultView: { Event: class {} } }, focus() {} } };
        const innerDoc = Object.assign(fakeTarget(), {
          body: {},
          documentElement: { scrollHeight: 3000 },
          querySelector: (sel) => fields[sel] ?? null,
        });
        el.contentWindow = Object.assign(fakeTarget(), {
          document: innerDoc,
          scrollY: 0,
          scrolledTo: null,
          scrollTo(x, y) {
            this.scrolledTo = y;
          },
        });
        el.fields = fields;
        frames.push(el);
      }
      return el;
    },
  });
  const container = { ownerDocument: doc, clientWidth: 1600, clientHeight: 900, append() {} };
  const flush = () => rafs.splice(0).forEach((fn) => fn());
  return { container, doc, frames, flush };
}

test("m06 live wall syncs scroll and input, and manages viewports", () => {
  const { container, doc, frames, flush } = fakeDom();
  const states = [];
  const wall = createSyncWall(container, { url: "http://localhost:3000", onChange: (s) => states.push(s) });
  assert.equal(frames.length, 3);
  frames.forEach((f) => f.fire("load"));
  const [phone, tablet, desktop] = frames.map((f) => f.contentWindow);
  phone.scrollY = 1078;
  phone.fire("scroll");
  flush();
  assert.equal(tablet.scrolledTo, 988);
  assert.equal(desktop.scrolledTo, 1050);

  phone.document.fire("input", { target: { id: "email", tagName: "INPUT", type: "email", value: "ada@x.test" } });
  phone.document.fire("input", { target: { id: "pw", tagName: "INPUT", type: "password", value: "hunter2" } });
  flush();
  assert.equal(frames[1].fields["#email"].value, "ada@x.test");
  assert.equal(wall.state().stats.redacted, 1);

  assert.equal(wall.add("iphone-se"), true);
  assert.equal(wall.add("iphone-se"), false);
  assert.equal(wall.remove("390x844"), false);
  wall.detach("1440x900");
  wall.setSync("pointer", false);
  doc.fire("keydown", { altKey: true, code: "Digit1", preventDefault() {} });
  const state = wall.state();
  assert.deepEqual(state.viewports, ["390x844", "768x1024", "1440x900", "375x667"]);
  assert.equal(state.sync, "input");
  assert.deepEqual(state.telemetry, { viewports: 4, active: 3, detached: 1 });
  assert.ok(states.length > 3);
  wall.destroy();
});
