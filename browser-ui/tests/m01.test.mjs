import test from "node:test";
import assert from "node:assert/strict";

import m01, { steal, copyPrompt, installElementStealer } from "../src/capabilities/m01-element-stealer/index.mjs";
import {
  selectorFromPath,
  isStableId,
  isVolatileClass,
  redactAttributes,
  capComputed,
  summarizeMotion,
  distillElement,
  MAX_COMPUTED,
} from "../src/core/dom-distiller.mjs";

/** A tiny fake DOM, enough for capturePath / distillElement. */
function el(tag, { id = "", classes = [], attrs = {}, text = "", children = [] } = {}) {
  const node = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    id,
    classList: Object.assign([...classes], {
      add() {},
      remove() {},
    }),
    attributes: Object.entries(attrs).map(([name, value]) => ({ name, value })),
    getAttribute: (n) => (n in attrs ? attrs[n] : null),
    hasAttribute: (n) => n in attrs,
    style: [],
    textContent: text,
    children: [],
    childElementCount: children.length,
    parentElement: null,
    isConnected: true,
    namespaceURI: "http://www.w3.org/1999/xhtml",
  };
  for (const child of children) {
    child.parentElement = node;
    node.children.push(child);
  }
  node.getRootNode = () => node.__root ?? null;
  return node;
}

test("m01 sample matches the documented contract", () => {
  const out = m01.executeSample({});
  assert.equal(out.tag, "header");
  assert.equal(out.selector, "header.hero.dark");
  assert.ok(out.prompt.includes("header"));
  assert.ok(out.prompt.includes("Palette (OKLCH): color oklch(96.8% 0.003 286.4)"));
  assert.deepEqual(out.redacted, ["data-api-key"]);
  assert.ok(!JSON.stringify(out).includes("sk_live_123"));
});

test("m01 selector algorithm prefers stable hooks", () => {
  assert.equal(
    selectorFromPath([
      { tag: "button", classes: ["btn", "primary", "large"], nthOfType: 2, ofTypeCount: 3 },
      { tag: "div", id: "toolbar", classes: ["bar"] },
    ]),
    "#toolbar > button.btn.primary:nth-of-type(2)"
  );
  assert.equal(
    selectorFromPath([
      { tag: "span", id: ":r1:", classes: ["css-1x2y3z", "label"] },
      { tag: "li", id: "item-12345", classes: ["Card_root__3xk9P"], nthOfType: 3, ofTypeCount: 5 },
      { tag: "ul", classes: ["ox-highlight"] },
      { tag: "body" },
    ]),
    "ul > li:nth-of-type(3) > span.label"
  );
  assert.equal(isStableId("main-nav"), true);
  assert.equal(isStableId("r12345"), false);
  assert.equal(isVolatileClass("sc-a1b2c3"), true);
  assert.equal(isVolatileClass("hero"), false);
});

test("m01 redacts token-like attributes and caps computed styles", () => {
  const { attributes, redacted } = redactAttributes([["data-token", "x"], ["role", "banner"]]);
  assert.deepEqual(redacted, ["data-token"]);
  assert.equal(attributes[0][1], "[REDACTED]");
  const computed = Array.from({ length: 150 }, (_, i) => [`p-${i}`, `${i + 1}px`]);
  const capped = capComputed(computed);
  assert.equal(capped.computed.length, MAX_COMPUTED);
  assert.equal(capped.total, 150);
});

test("m01 summarizes transitions vs animations", () => {
  assert.equal(
    summarizeMotion([["transition-property", "opacity"], ["transition-duration", "150ms"]]).summary,
    "Transitions opacity over 150ms ease."
  );
  assert.equal(summarizeMotion([]).kind, "static");
});

test("m01 captures a live element, including shadow-DOM context", () => {
  const button = el("button", { classes: ["primary"], attrs: { "data-auth-token": "t", type: "submit" }, text: "Buy" });
  const host = el("ox-card", { id: "card" });
  const shadowRoot = { host };
  el("div", { classes: ["wrap"], children: [button] });
  button.__root = shadowRoot;
  const out = distillElement(button, { includeComputed: false });
  assert.equal(out.selector, "div.wrap > button.primary");
  assert.equal(out.hostSelector, "#card");
  assert.equal(out.deepSelector, "#card >>> div.wrap > button.primary");
  assert.deepEqual(out.redacted, ["data-auth-token"]);
});

test("m01 groups multi-element steals", () => {
  const out = steal({ captures: [{ tag: "h1", selector: "h1" }, { tag: "p", selector: "p" }] });
  assert.equal(out.group, true);
  assert.equal(out.selectorGroup, "h1, p");
});

test("m01 copy prompt and Alt+Click installer", async () => {
  let copied = "";
  assert.equal(await copyPrompt("hi", { clipboard: { writeText: async (t) => (copied = t) } }), true);
  assert.equal(copied, "hi");
  assert.equal(await copyPrompt("hi", { clipboard: null }), false);

  const listeners = {};
  const doc = {
    addEventListener: (type, fn) => (listeners[type] = fn),
    removeEventListener: (type) => delete listeners[type],
    querySelectorAll: () => [],
  };
  const captured = [];
  const target = el("h2", { classes: ["title"], text: "Hello" });
  const uninstall = installElementStealer(doc, { onCapture: (r) => captured.push(r) });
  const event = (extra) => ({ altKey: true, shiftKey: false, target, preventDefault() {}, stopPropagation() {}, ...extra });
  listeners.click({ ...event(), altKey: false });
  assert.equal(captured.length, 0);
  listeners.click(event());
  assert.equal(captured[0].selector, "h2.title");
  listeners.click(event({ shiftKey: true }));
  listeners.click(event({ shiftKey: true }));
  listeners.keyup({ key: "Alt" });
  assert.equal(captured[1].count, 2);
  uninstall();
  assert.deepEqual(Object.keys(listeners), []);
});

test("m01 redacts credentials in the query of captured addresses", async () => {
  const { redactUrl, isSecretParam } = await import("../src/core/dom-distiller.mjs");
  assert.equal(redactUrl("https://x.org/a?token=abc&page=2#t"), "https://x.org/a?token=[REDACTED]&page=2#t");
  assert.equal(redactUrl("/s?X-Amz-Signature=1&sig=2&q=key"), "/s?X-Amz-Signature=[REDACTED]&sig=[REDACTED]&q=key");
  assert.equal(redactUrl("/plain#a?token=1"), "/plain#a?token=1", "a fragment is not a query");
  assert.equal(isSecretParam("api_key"), true);
  assert.equal(isSecretParam("keyword"), false);
  const { attributes, redacted } = redactAttributes([["href", "/a?session_id=s"], ["title", "token=1"]]);
  assert.deepEqual(attributes, [["href", "/a?session_id=[REDACTED]"], ["title", "token=1"]]);
  assert.deepEqual(redacted, ["href"]);
});

test("a capture's styles become Tailwind classes (utilities, then arbitrary values)", async () => {
  const { toTailwind, steal } = await import("../src/capabilities/m01-element-stealer/index.mjs");
  const tw = toTailwind(steal());
  for (const c of ["flex", "items-center", "justify-between", "gap-[24px]", "p-[32px_48px]", "rounded-[12px]", "font-semibold", "bg-[rgb(9,9,11)]", "text-[length:18px]", "[transition-property:opacity,transform]"]) assert.ok(tw.classes.includes(c), c);
  assert.ok(!tw.className.includes("visible") && !tw.className.includes("none"), "defaults are left out");
  assert.deepEqual(toTailwind([["display", "none"], ["color", "red;}<x"], ["margin", "0px"]]), { classes: ["hidden"], className: "hidden", skipped: ["color"] });
  assert.deepEqual(toTailwind(null).classes, []);
});
