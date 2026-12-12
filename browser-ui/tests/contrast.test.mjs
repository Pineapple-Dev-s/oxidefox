import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/**
 * The colour variables of one block of tokens.css.
 * @param {string} block
 * @returns {Record<string, string>}
 */
function vars(block) {
  return Object.fromEntries([...block.matchAll(/--ox-([a-z-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map((m) => [m[1], m[2].toLowerCase()]));
}

/**
 * WCAG 2 relative luminance of `#rrggbb`.
 * @param {string} hex
 * @returns {number}
 */
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * WCAG 2 contrast ratio between two colours.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("every text colour of the design tokens reads at 4.5:1 on both surfaces, dark and light", async () => {
  const css = await readFile(new URL("../src/design/tokens.css", import.meta.url), "utf8");
  const dark = vars(css.split(":root[data-theme=\"light\"]")[0]);
  const light = { ...dark, ...vars(css.split(":root[data-theme=\"light\"]")[1].split("}")[0]) };
  const system = { ...dark, ...vars(css.split(":root[data-theme=\"system\"]")[1].split("}")[0]) };
  assert.deepEqual(light, system, "the light theme and the system light theme use the same colours");
  // Text sizes down to 12px use these (WCAG AA for normal text).
  for (const [name, palette] of [["dark", dark], ["light", light]]) {
    for (const text of ["titanium", "muted", "faint", "amber", "green", "red"]) {
      for (const surface of ["obsidian", "carbon"]) {
        const ratio = contrast(palette[text], palette[surface]);
        assert.ok(ratio >= 4.5, `${name}: --ox-${text} on --ox-${surface} is ${ratio.toFixed(2)}:1`);
      }
    }
  }
  assert.ok(contrast("#ffffff", dark.rust) < 4.5 && contrast("#09090b", dark.rust) >= 4.5, "text on the rust accent is dark (onAccent)");
});

test("no fixed text colour that ignores the theme in the sidebar", async () => {
  const css = await readFile(new URL("../sidebar/sidebar.css", import.meta.url), "utf8");
  const fixed = [...css.matchAll(/(?<![-\w])color:\s*(#[0-9a-f]{3,6})/gi)].map((m) => m[1]);
  assert.deepEqual(fixed, [], "use a --ox-* token so the light theme keeps its contrast");
});

test("contrast themes (forced colours): every page marks the selection with a system colour", async () => {
  const read = (p) => readFile(new URL(`../${p}`, import.meta.url), "utf8");
  const tokens = await read("src/design/tokens.css");
  const forced = tokens.slice(tokens.indexOf("@media (forced-colors: active)"));
  for (const state of ['[aria-selected="true"]', '[aria-pressed="true"]', '[aria-checked="true"]', '[aria-current="page"]']) assert.ok(forced.includes(state), `${state} has no forced-colours outline`);
  assert.match(forced, /outline: 2px solid Highlight/);
  // Every page loads tokens.css, so the rule reaches each of them.
  const { readdir } = await import("node:fs/promises");
  for (const page of (await readdir(new URL("../pages/", import.meta.url))).filter((f) => f.endsWith(".html"))) {
    assert.match(await read(`pages/${page}`), /tokens\.css/, `${page} does not load tokens.css`);
  }
  // The command bar (inside web pages, without tokens.css) has its own.
  assert.match(await read("src/hud/overlay.mjs"), /@media \(forced-colors: active\) \{\n {2}\.bar li\.active, ul\.list li\.active \{ outline: 2px solid Highlight/);
});
