import test from "node:test";
import assert from "node:assert/strict";

import m02, { extract, fitTypeScale, resolveVars, parsePx, scanDocument, renderSwatchesHtml } from "../src/capabilities/m02-skill-extractor/index.mjs";
import { parseColor, toHex, formatOklch, rgbToOklch, oklchToRgb, contrastRatio } from "../src/core/color.mjs";

test("core color math matches the Rust reference vectors", () => {
  assert.equal(formatOklch(rgbToOklch(parseColor("#ff0000"))), "oklch(62.8% 0.258 29.2)");
  assert.equal(formatOklch(rgbToOklch(parseColor("#ff4f00"))), "oklch(67% 0.222 37.4)");
  assert.equal(formatOklch(rgbToOklch(parseColor("#ffffff"))), "oklch(100% 0 0)");
  assert.equal(toHex(parseColor("hsl(120, 100%, 25%)")), "#008000");
  assert.equal(toHex(parseColor("rgb(255 79 0 / 50%)")), "#ff4f0080");
  for (const hex of ["#ff4f00", "#09090b", "#10b981", "#663399"]) {
    const { rgb, clipped } = oklchToRgb(rgbToOklch(parseColor(hex)));
    assert.equal(clipped, false);
    assert.equal(toHex(rgb), hex);
  }
  assert.ok(Math.abs(contrastRatio(parseColor("#000"), parseColor("#fff")) - 21) < 1e-9);
  assert.equal(parseColor("var(--x)"), null);
});

test("m02 sample compiles roles, scheme, and SKILL.md", () => {
  const out = m02.executeSample({});
  assert.ok(Array.isArray(out.palette));
  assert.ok(out.markup.includes("# SKILL"));
  assert.deepEqual(out.colors.slice(0, 3).map((c) => [c.role, c.hex]), [
    ["background", "#09090b"],
    ["foreground", "#f4f4f6"],
    ["accent", "#ff4f00"],
  ]);
  assert.equal(out.scheme, "dark");
  assert.equal(out.typography[0], "Inter");
  assert.equal(out.typeScale.name, "major third");
  assert.equal(out.vaultEntry.kind, "skill");
});

test("m02 falls back to a neutral palette without colors", () => {
  const out = extract({ samples: [] });
  assert.equal(out.fallback, true);
  assert.equal(out.palette.length, 3);
  assert.equal(out.typography[0], "system-ui");
});

test("m02 helpers: variables, sizes, type scale", () => {
  assert.equal(resolveVars("var(--a)", { "--a": "var(--b)", "--b": "#fff" }), "#fff");
  assert.equal(resolveVars("var(--x, 2px)", {}), "2px");
  assert.equal(parsePx("1.5rem"), 24);
  assert.equal(parsePx("0x10"), null);
  assert.deepEqual(fitTypeScale([16, 16, 20, 25, 31.25]).name, "major third");
  assert.equal(fitTypeScale([]).name, "flat");
});

test("m02 scans a live document (read-only, bounded, area-weighted)", () => {
  const style = (o) => ({ visibility: "visible", display: "block", opacity: "1", fontWeight: 400, ...o });
  const node = (tag, rect, cs, text = "") => ({
    tagName: tag.toUpperCase(),
    getBoundingClientRect: () => rect,
    childNodes: text ? [{ nodeType: 3, textContent: text }] : [],
    __cs: cs,
  });
  const body = node("body", { width: 1280, height: 800 }, style({ backgroundColor: "rgb(255, 255, 255)", color: "rgb(17, 17, 17)", fontFamily: "Inter", fontSize: "16px" }), "Hello");
  const hidden = node("div", { width: 10, height: 10 }, style({ display: "none", backgroundColor: "red" }));
  const zero = node("span", { width: 0, height: 0 }, style({}));
  const button = node("button", { width: 128, height: 40 }, style({ backgroundColor: "rgb(255, 79, 0)", color: "rgb(9, 9, 11)", fontFamily: "Inter", fontSize: "14px", fontWeight: 700 }), "Go");
  body.querySelectorAll = () => [hidden, zero, button];
  const rootStyle = Object.assign(["--brand", "color"], { getPropertyValue: (p) => (p === "--brand" ? " #ff4f00 " : "") });
  const view = {
    innerWidth: 1280,
    innerHeight: 800,
    getComputedStyle: (el) => (el === "root" ? rootStyle : el.__cs),
    matchMedia: () => ({ matches: false }),
  };
  const doc = { body, documentElement: "root", defaultView: view, title: "Demo" };
  const scanned = scanDocument(doc);
  assert.equal(scanned.samples.length, 2);
  assert.equal(scanned.samples[0].weight, 10);
  assert.equal(scanned.samples[1].fontWeight, "700");
  assert.deepEqual(scanned.variables, { "--brand": "#ff4f00" });
  assert.equal(scanned.scheme, "light");
  const result = m02.executeSample({ document: doc });
  assert.equal(result.colors[0].role, "background");
  assert.equal(result.scheme, "light");
  assert.ok(renderSwatchesHtml(result).includes('data-role="background"'));
});
