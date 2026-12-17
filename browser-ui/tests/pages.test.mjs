// The extension's HTML pages: what the manifest's content security policy
// and accessibility rely on, checked file by file.

import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const UI = fileURLToPath(new URL("..", import.meta.url));
// The workbench is a public demo site, not a page of the extension.
const DIRS = ["background", "devtools", "pages", "sidebar"];

/**
 * Every extension page, as [name, html].
 * @returns {Promise<[string, string][]>}
 */
async function pages() {
  const out = [];
  for (const dir of DIRS) {
    for (const name of await readdir(join(UI, dir))) {
      if (name.endsWith(".html")) out.push([`${dir}/${name}`, await readFile(join(UI, dir, name), "utf8")]);
    }
  }
  return out;
}

test("no inline script or event handler: the CSP (script-src 'self') would block them", async () => {
  const manifest = JSON.parse(await readFile(join(UI, "manifest.json"), "utf8"));
  assert.match(manifest.content_security_policy, /script-src 'self';/);
  assert.doesNotMatch(manifest.content_security_policy, /unsafe-inline|unsafe-eval/);
  const list = await pages();
  assert.ok(list.length >= 10);
  for (const [name, html] of list) {
    for (const [tag] of html.matchAll(/<script\b[^>]*>/gi)) assert.match(tag, /\bsrc="/, `${name}: inline <script>`);
    assert.doesNotMatch(html, /<[a-z][^>]*\son[a-z]+\s*=/i, `${name}: inline event handler`);
    assert.doesNotMatch(html, /javascript:/i, `${name}: javascript: URL`);
  }
});

test("every page declares a language, a title and a viewport; every image has alt text", async () => {
  for (const [name, html] of await pages()) {
    assert.match(html, /<html[^>]*\blang="[a-z]{2}/, `${name}: <html lang>`);
    if (name.startsWith("background/")) continue;
    assert.match(html, /<title>[^<]+<\/title>/, `${name}: <title>`);
    assert.match(html, /<meta charset="utf-8"/i, `${name}: charset`);
    for (const [img] of html.matchAll(/<img\b[^>]*>/gi)) assert.match(img, /\balt="/, `${name}: ${img} needs alt (empty when decorative)`);
    for (const [svg] of html.matchAll(/<svg\b[^>]*>/gi)) assert.match(svg, /aria-hidden="true"|role="img"/, `${name}: ${svg} is decorative (aria-hidden) or labelled (role=img)`);
  }
});

test("buttons that hold only an icon carry a label", async () => {
  for (const [name, html] of await pages()) {
    for (const [button, inner] of html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/gi)) {
      const text = inner.replace(/<svg[\s\S]*?<\/svg>/gi, "").replace(/<[^>]+>/g, "").trim();
      if (text) continue;
      // Empty in the HTML: the label comes from aria-label, title or the script (by id).
      assert.match(button, /aria-label="|title="|\bid="/, `${name}: ${button.slice(0, 80)}`);
    }
  }
});

test("Y04: no script animates past the reduced-motion preference", async () => {
  const { readdir } = await import("node:fs/promises");
  const offenders = [];
  for (const dir of ["pages", "sidebar", "src/hud"]) {
    for (const file of (await readdir(join(UI, dir))).filter((f) => f.endsWith(".mjs"))) {
      const code = await readFile(join(UI, dir, file), "utf8");
      // CSS cannot stop these: element.animate() and smooth scrolling
      // asked by a script.
      for (const [i, line] of code.split("\n").entries()) {
        if (/\.animate\(|behavior: "smooth"/.test(line) && !/prefers-reduced-motion|still \?/.test(line + code.split("\n")[i - 1])) offenders.push(`${dir}/${file}:${i + 1}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test("reduced motion stops every animation on every page", async () => {
  const tokens = await readFile(join(UI, "src/design/tokens.css"), "utf8");
  const rule = /@media \(prefers-reduced-motion: reduce\) \{\s*\*,\s*\*::before,\s*\*::after \{[^}]*animation-duration: 0\.01ms !important;[^}]*transition-duration: 0\.01ms !important;/;
  assert.match(tokens, rule);
  for (const [name, html] of await pages()) {
    if (name.startsWith("background/") || name === "devtools/devtools.html") continue;
    assert.match(html, /design\/tokens\.css/, `${name} loads the design tokens (and their reduced-motion rule)`);
  }
});
