import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ANNOTATE_STRINGS, COLORS, LIMITS, TOOLS, TOOL_KEYS, addShape, arrowHead, createHistory, makeShape, normRect, redo, render, strokeFor, toImagePoint, undo } from "../src/hud/annotate-model.mjs";
import { createBackground } from "../src/hud/background.mjs";
import { MSG } from "../src/hud/protocol.mjs";

const p = (x, y) => ({ x, y });

test("pointer positions map to image pixels, clamped", () => {
  const box = { left: 10, top: 20, width: 500, height: 250 };
  const size = { width: 1000, height: 500 };
  assert.deepEqual(toImagePoint(10, 20, box, size), p(0, 0));
  assert.deepEqual(toImagePoint(260, 145, box, size), p(500, 250));
  assert.deepEqual(toImagePoint(510, 270, box, size), p(1000, 500));
  assert.deepEqual(toImagePoint(-50, 900, box, size), p(0, 500), "clamped");
  assert.deepEqual(toImagePoint(11.3, 20.2, box, size), p(3, 0), "rounded");
  assert.deepEqual(toImagePoint(15, 25, { left: 10, top: 20, width: 0, height: 0 }, size), p(5, 5), "a hidden canvas is not divided by zero");
  assert.deepEqual(normRect(p(30, 5), p(10, 25)), { x: 10, y: 5, w: 20, h: 20 });
  assert.deepEqual(strokeFor({ width: 3840, height: 2160 }), { line: 11, font: 77 });
  assert.deepEqual(strokeFor({ width: 300, height: 200 }), { line: 3, font: 18 });
  assert.deepEqual(strokeFor({ width: 0, height: 0 }), { line: 3, font: 18 });
});

test("an arrow's head points along the arrow", () => {
  assert.equal(arrowHead(p(5, 5), p(5, 5), 10), null);
  const [a, b] = arrowHead(p(0, 0), p(100, 0), 10);
  for (const end of [a, b]) {
    assert.ok(end.x < 100 && end.x > 85, `behind the tip: ${end.x}`);
    assert.ok(Math.abs(Math.hypot(100 - end.x, end.y) - 10) < 1e-9, "length");
  }
  assert.ok(a.y < 0 && b.y > 0, "one on each side");
  const [c] = arrowHead(p(0, 0), p(0, 100), 10);
  assert.ok(c.y < 100 && c.y > 85, "vertical");
});

test("shapes are made only when they mean something", () => {
  const base = { color: "#30a46c", line: 4, font: 22 };
  assert.deepEqual(makeShape("rect", { ...base, start: p(10, 10), end: p(2, 30) }), { tool: "rect", color: "#30a46c", line: 4, x: 2, y: 10, w: 8, h: 20 });
  assert.equal(makeShape("rect", { ...base, start: p(10, 10), end: p(12, 30) }), null, "a click is not a frame");
  assert.equal(makeShape("mask", { ...base, start: p(10, 10), end: p(30, 13) }), null);
  assert.equal(makeShape("mask", { ...base, start: p(0, 0), end: p(4, 4) }).tool, "mask");
  assert.deepEqual(makeShape("arrow", { ...base, start: p(0, 0), end: p(6, 6) }), { tool: "arrow", color: "#30a46c", line: 4, from: p(0, 0), to: p(6, 6) });
  assert.equal(makeShape("arrow", { ...base, start: p(0, 0), end: p(5, 6) }), null);
  assert.equal(makeShape("arrow", { ...base, start: p(0, 0), end: p(8, 0) }).tool, "arrow", "8 px is enough");
  assert.equal(makeShape("pen", { ...base, start: p(0, 0), end: p(0, 0), points: [p(1, 1), p(2, 2)] }).points.length, 2, "two points make a stroke");
  assert.equal(makeShape("pen", { ...base, start: p(0, 0), end: p(0, 0), points: [p(1, 1)] }), null);
  assert.equal(makeShape("pen", { ...base, start: p(0, 0), end: p(0, 0) }), null);
  const long = Array.from({ length: LIMITS.points + 10 }, (_, i) => p(i, i));
  assert.equal(makeShape("pen", { ...base, start: p(0, 0), end: p(0, 0), points: long }).points.length, LIMITS.points);
  assert.deepEqual(makeShape("text", { ...base, start: p(7, 8), end: p(7, 8), text: "  look\n here  " }), { tool: "text", color: "#30a46c", font: 22, x: 7, y: 8, text: "look here" });
  assert.equal(makeShape("text", { ...base, start: p(0, 0), end: p(0, 0), text: "   " }), null);
  assert.equal(makeShape("text", { start: p(0, 0), end: p(0, 0), text: "x".repeat(300) }).text.length, LIMITS.text);
  assert.equal(makeShape("text", { start: p(0, 0), end: p(0, 0), text: "x" }).font, 18, "default size");
  assert.equal(makeShape("text", { start: p(0, 0), end: p(0, 0), text: "x", font: -2 }).font, 18);
  assert.equal(makeShape("blur", { ...base, start: p(0, 0), end: p(50, 50) }), null, "no reversible blur tool");
  const odd = makeShape("rect", { start: p(0, 0), end: p(9, 9), color: "javascript:alert(1)", line: -1 });
  assert.equal(odd.color, COLORS[0], "only the offered colours");
  assert.equal(odd.line, 3);
  assert.equal(makeShape("rect", { start: p(0, 0), end: p(9, 9), line: Infinity }).line, 3);
  assert.deepEqual(TOOLS, ["arrow", "rect", "pen", "text", "mask"]);
  for (const tool of Object.values(TOOL_KEYS)) assert.ok(TOOLS.includes(tool));
});

test("undo and redo, with a cap", () => {
  const a = { tool: "rect", n: 1 };
  const b = { tool: "rect", n: 2 };
  let h = addShape(addShape(createHistory(), a), b);
  assert.equal(addShape(h, null), h);
  h = undo(h);
  assert.deepEqual(h, { shapes: [a], undone: [b] });
  h = redo(h);
  assert.deepEqual(h, { shapes: [a, b], undone: [] });
  assert.deepEqual(addShape(undo(h), { n: 3 }).undone, [], "a new shape forgets redo");
  const empty = createHistory();
  assert.equal(undo(empty), empty);
  assert.equal(redo(empty), empty);
  let many = createHistory();
  for (let i = 0; i < LIMITS.shapes + 5; i++) many = addShape(many, { n: i });
  assert.equal(many.shapes.length, LIMITS.shapes);
  assert.equal(many.shapes[0].n, 5, "the oldest go");
});

/** A 2D context that records what is drawn. */
function fakeContext() {
  const calls = [];
  const ctx = new Proxy(
    {},
    {
      get: (_, name) => (name === "calls" ? calls : (...args) => calls.push([name, ...args])),
      set: (_, name, value) => (calls.push([`=${String(name)}`, value]), true),
    },
  );
  return ctx;
}

test("rendering: masks are opaque fills, text has a contrasting outline", () => {
  const ctx = fakeContext();
  const shapes = [
    makeShape("mask", { start: p(0, 0), end: p(40, 20), color: "#ffb224" }),
    makeShape("rect", { start: p(0, 0), end: p(40, 20) }),
    makeShape("arrow", { start: p(0, 0), end: p(40, 0), line: 2 }),
    makeShape("pen", { start: p(0, 0), end: p(0, 0), points: [p(1, 1), p(2, 2), p(3, 1)] }),
    makeShape("text", { start: p(5, 5), end: p(5, 5), text: "Here", color: "#111111", font: 24 }),
  ];
  render(ctx, "IMAGE", shapes, makeShape("rect", { start: p(1, 1), end: p(9, 9) }));
  const names = ctx.calls.map((c) => c[0]);
  assert.deepEqual(ctx.calls[0], ["drawImage", "IMAGE", 0, 0]);
  const fill = names.indexOf("fillRect");
  assert.deepEqual(ctx.calls[fill], ["fillRect", 0, 0, 40, 20]);
  assert.deepEqual(ctx.calls[fill - 1], ["=globalAlpha", 1]);
  assert.equal(names.filter((n) => n === "strokeRect").length, 2, "the frame and the draft");
  assert.equal(names.filter((n) => n === "lineTo").length, 1 + 2 + 2, "arrow line and head, then the pen");
  assert.ok(ctx.calls.some((c) => c[0] === "=strokeStyle" && c[1] === "#ffffff"), "white outline on dark text");
  assert.deepEqual(ctx.calls.find((c) => c[0] === "fillText"), ["fillText", "Here", 5, 5]);
  assert.equal(names.filter((n) => n === "save").length, names.filter((n) => n === "restore").length);
  const bare = fakeContext();
  render(bare, null, []);
  assert.deepEqual(bare.calls, [], "no image, nothing drawn");
  const head = fakeContext();
  render(head, null, [{ tool: "arrow", color: COLORS[0], line: 3, from: p(1, 1), to: p(1, 1) }]);
  assert.equal(head.calls.filter((c) => c[0] === "lineTo").length, 1, "no head on a point");
  const light = fakeContext();
  render(light, null, [makeShape("text", { start: p(0, 0), end: p(0, 0), text: "x", color: "#ffffff" })]);
  assert.ok(light.calls.some((c) => c[0] === "=strokeStyle" && c[1] === "#111111"));
});

/** A background whose tab capture is a fake. */
function setup() {
  const created = [];
  const browser = {
    runtime: { id: "x", getURL: (path) => `moz-extension://x/${path}`, onMessage: { addListener() {} } },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    tabs: {
      query: async () => [],
      get: async (id) => ({ id, index: 2, title: "Tea shop", url: "https://tea.test/" }),
      captureTab: async (id, options) => {
        assert.deepEqual(options, { format: "png" });
        return "data:image/png;base64,AAAA";
      },
      create: async (props) => created.push(props),
    },
  };
  const later = [];
  const bg = createBackground(browser, { timers: { setTimeout: (f, ms) => (later.push({ f, ms }), 0), clearTimeout() {} }, fetch: async () => Promise.reject(new Error("x")) });
  return { bg, created, later };
}

test("the capture is handed to the annotator page once, never to a web page", async () => {
  const { bg, created } = setup();
  const result = await bg.runCommand("annotate-screenshot", { tabId: 4 });
  assert.equal(result.ok, true);
  assert.equal(created.length, 1);
  assert.equal(created[0].index, 3, "next to the page");
  const [url, key] = created[0].url.split("#");
  assert.equal(url, "moz-extension://x/pages/annotate.html");
  assert.match(key, /^[0-9a-f-]{36}$/);
  const page = { tab: { id: 9 }, url: url };
  const web = { tab: { id: 4 }, url: "https://tea.test/" };
  const refused = await bg.handleMessage({ type: MSG.ANNOTATE_SHOT, id: key }, web);
  assert.equal(refused.ok, false, "a web page cannot read it");
  const got = await bg.handleMessage({ type: MSG.ANNOTATE_SHOT, id: key }, page);
  assert.deepEqual([got.ok, got.dataUrl, got.title], [true, "data:image/png;base64,AAAA", "Tea shop"]);
  const again = await bg.handleMessage({ type: MSG.ANNOTATE_SHOT, id: key }, page);
  assert.equal(again.ok, false, "handed over once");
  // Only the newest few wait.
  for (let i = 0; i < 5; i++) await bg.runCommand("annotate-screenshot", { tabId: 4 });
  const keys = created.slice(1).map((c) => c.url.split("#")[1]);
  assert.equal((await bg.handleMessage({ type: MSG.ANNOTATE_SHOT, id: keys[0] }, page)).ok, false);
  assert.equal((await bg.handleMessage({ type: MSG.ANNOTATE_SHOT, id: keys[4] }, page)).ok, true);
});

test("a capture whose page never asked is dropped after a minute", async () => {
  const { bg, created, later } = setup();
  await bg.runCommand("annotate-screenshot", { tabId: 4 });
  const key = created[0].url.split("#")[1];
  const expiry = later.filter((t) => t.ms === 60000);
  assert.equal(expiry.length, 1);
  expiry[0].f();
  const page = { tab: { id: 9 }, url: "moz-extension://x/pages/annotate.html" };
  assert.equal((await bg.handleMessage({ type: MSG.ANNOTATE_SHOT, id: key }, page)).ok, false);
});

test("not on a page that cannot be captured", async () => {
  const { bg, created } = setup();
  const browserless = await bg.runCommand("annotate-screenshot", {});
  assert.equal(browserless.ok, false);
  assert.deepEqual(created, []);
});

test("the page: both languages, every tool named, no network", () => {
  for (const lang of ["en", "fr"]) {
    const S = ANNOTATE_STRINGS[lang];
    for (const tool of TOOLS) assert.ok(S[tool], `${lang} ${tool}`);
    assert.match(S.maskHint, lang === "en" ? /opaque/ : /opaques/);
    assert.notEqual(S.count(0), S.count(2));
    assert.match(S.color("#fff"), /#fff/);
  }
  assert.deepEqual(Object.keys(ANNOTATE_STRINGS.fr).sort(), Object.keys(ANNOTATE_STRINGS.en).sort());
  const page = readFileSync(new URL("../pages/annotate.mjs", import.meta.url), "utf8");
  assert.ok(!/fetch\(|XMLHttpRequest|WebSocket/.test(page), "nothing is sent");
  assert.match(page, /MSG\.ANNOTATE_SHOT/);
  assert.match(page, /history\.replaceState/, "the one-time key leaves the address");
  const html = readFileSync(new URL("../pages/annotate.html", import.meta.url), "utf8");
  assert.match(html, /<canvas id="canvas"/);
  assert.match(html, /role="toolbar"/);
});
