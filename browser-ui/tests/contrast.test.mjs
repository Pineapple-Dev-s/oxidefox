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

test("W05: an icon drawn as a mask keeps the system's text colour in contrast themes", async () => {
  // Contrast themes paint backgrounds in Canvas: a masked icon's background
  // is its ink, so without a forced-colours rule it vanishes.
  const files = ["pages/start.css", "sidebar/sidebar.css", "pages/settings.css", "src/hud/overlay.mjs"];
  let icons = 0;
  for (const file of files) {
    const css = await readFile(new URL(`../${file}`, import.meta.url), "utf8");
    const forced = [...css.matchAll(/@media \(forced-colors: active\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join("\n");
    // Each rule whose mask is an image (not a fade-out gradient).
    for (const [, selectors] of css.matchAll(/(?:^|\n|\} ?)([^{}\n][^{}]*?)\s*\{[^{}]*?\bmask:\s*(?:url|var)\(/g)) {
      for (const selector of selectors.split(",").map((x) => x.trim())) {
        icons += 1;
        const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        assert.match(forced, new RegExp(`${escaped}[^{]*\\{[^}]*(?:CanvasText|ButtonText)`), `${file}: ${selector} has a masked icon with no forced-colours ink`);
      }
    }
  }
  assert.ok(icons >= 5, `only ${icons} masked icons found`);
  // Status dots too: their state is their background.
  const start = await readFile(new URL("../pages/start.css", import.meta.url), "utf8");
  assert.match(start, /@media \(forced-colors: active\) \{[\s\S]*?\.dot \{\n {4}forced-color-adjust: none;\n {4}background: CanvasText;/);
});

test("Y05: the accent as text reads at 4.5:1 in both themes, whatever the accent", async () => {
  const { accentText, accentProperties, onAccent, contrastRatio, THEME_INK, START_DEFAULTS } = await import("../src/hud/start-model.mjs");
  const { ACCENTS } = await import("../src/hud/welcome-model.mjs");
  const css = await readFile(new URL("../src/design/tokens.css", import.meta.url), "utf8");
  const dark = vars(css.split(':root[data-theme="light"]')[0]);
  const light = { ...dark, ...vars(css.split(':root[data-theme="light"]')[1].split("}")[0]) };
  // The model's palettes are the tokens'.
  assert.deepEqual(THEME_INK.dark, { text: dark.titanium, surfaces: [dark.obsidian, dark.carbon, dark.raised] });
  assert.deepEqual(THEME_INK.light, { text: light.titanium, surfaces: [light.obsidian, light.carbon] });
  // Every preset, and a full wheel of saturated hues, at three lightnesses.
  const hsl = (h, l) => {
    const a = Math.min(l, 1 - l);
    const f = (n) => {
      const k = (n + h / 30) % 12;
      return Math.round((l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255).toString(16).padStart(2, "0");
    };
    return `#${f(0)}${f(8)}${f(4)}`;
  };
  const accents = [...ACCENTS, ...[0.3, 0.5, 0.75].flatMap((l) => Array.from({ length: 36 }, (_, i) => hsl(i * 10, l))), "#ffffff", "#000000"];
  for (const accent of accents) {
    for (const theme of ["dark", "light"]) {
      const text = accentText(accent, theme);
      for (const surface of THEME_INK[theme].surfaces) assert.ok(contrastRatio(text, surface) >= 4.5, `${accent} as text in ${theme}: ${text} on ${surface}`);
    }
  }
  // An accent that already reads is kept as it is.
  assert.equal(accentText("#ff4f00", "dark"), "#ff4f00");
  assert.equal(accentText("#2563eb", "light"), "#2563eb");
  // Text on the accent: whichever of dark or white contrasts more.
  for (const accent of ACCENTS) {
    const on = onAccent(accent);
    const other = on === "#ffffff" ? "#09090b" : "#ffffff";
    assert.ok(contrastRatio(on, accent) >= contrastRatio(other, accent), `${accent}: ${on}`);
    assert.ok(contrastRatio(on, accent) >= 4.5, `${accent}: ${on} at ${contrastRatio(on, accent).toFixed(2)}:1`);
  }
  // The tokens' fallbacks are the default accent's values.
  const props = accentProperties(START_DEFAULTS.accent);
  assert.match(css, new RegExp(`--ox-accent-text: var\\(--ox-accent-text-dark, ${props["--ox-accent-text-dark"]}\\);`));
  assert.equal((css.match(new RegExp(`--ox-accent-text: var\\(--ox-accent-text-light, ${props["--ox-accent-text-light"]}\\);`, "g")) ?? []).length, 2, "light and system light");
});

test("Y05: pages write text in the accent only through --ox-accent-text", async () => {
  const { readdir } = await import("node:fs/promises");
  // Markers and icons are graphics (3:1), not text.
  const graphics = /::marker|\.icon\b/;
  for (const dir of ["pages", "sidebar", "devtools"]) {
    for (const file of (await readdir(new URL(`../${dir}/`, import.meta.url))).filter((f) => f.endsWith(".css"))) {
      const css = await readFile(new URL(`../${dir}/${file}`, import.meta.url), "utf8");
      for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!/(?<![-\w])color:\s*var\(--ox-accent\)/.test(body) || graphics.test(selector)) continue;
        assert.fail(`${dir}/${file} ${selector.trim()}: text in --ox-accent; use --ox-accent-text`);
      }
    }
  }
  // Every page that sets the accent sets all four properties.
  for (const file of (await readdir(new URL("../pages/", import.meta.url))).filter((f) => f.endsWith(".mjs"))) {
    const js = await readFile(new URL(`../pages/${file}`, import.meta.url), "utf8");
    assert.ok(!js.includes('setProperty("--ox-on-accent"'), `${file}: set the accent with accentProperties`);
  }
});

test("Y05: a fixed text colour in a page comes with its own background, at 4.5:1", async () => {
  const { readdir } = await import("node:fs/promises");
  const { contrastRatio } = await import("../src/hud/start-model.mjs");
  const full = (hex) => (hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join("")}` : hex).toLowerCase();
  // Text drawn over a picture or a theme preview, with its own dark veil.
  const veiled = new Set(["pages/start.css .swatch span", "pages/welcome.css .theme-dark", "pages/welcome.css .theme-light", "pages/welcome.css .theme-system"]);
  let checked = 0;
  for (const dir of ["pages", "sidebar", "devtools"]) {
    for (const file of (await readdir(new URL(`../${dir}/`, import.meta.url))).filter((f) => f.endsWith(".css"))) {
      const css = await readFile(new URL(`../${dir}/${file}`, import.meta.url), "utf8");
      for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const text = body.match(/(?<![-\w])color:\s*(#[0-9a-f]{3,6})\b/i);
        if (!text) continue;
        const key = `${dir}/${file} ${selector.trim()}`;
        if (veiled.has(key)) continue;
        const back = body.match(/background(?:-color)?:\s*(#[0-9a-f]{3,6})\b/i);
        assert.ok(back, `${key}: a fixed text colour needs a fixed background (or a --ox-* token)`);
        const ratio = contrastRatio(full(text[1]), full(back[1]));
        assert.ok(ratio >= 4.5, `${key}: ${text[1]} on ${back[1]} is ${ratio.toFixed(2)}:1`);
        checked += 1;
      }
    }
  }
  assert.ok(checked >= 1, "the danger button is checked");
});
