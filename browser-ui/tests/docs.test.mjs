// Documentation hygiene: every relative link in the Markdown files points
// to a file or folder that exists (external links are not fetched: the
// tests run offline).

import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, access } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SKIP = new Set([".git", "node_modules", "target", ".arena"]);

async function markdownFiles(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await markdownFiles(path)));
    else if (entry.name.endsWith(".md")) out.push(path);
  }
  return out;
}

/**
 * Relative link targets of a Markdown text, outside code blocks and spans.
 * @param {string} text
 */
export function relativeLinks(text) {
  const prose = text.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
  const links = [];
  for (const [, target] of prose.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    if (/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(target)) continue;
    const path = decodeURIComponent(target.split("#")[0]);
    if (path) links.push(path);
  }
  return links;
}

test("relative links are found, external ones and code are ignored", () => {
  const md = "See [the API](docs/API.md#errors), [site](https://x.org) and [top](#top).\n`[no](missing.md)`\n```\n[no](gone.md)\n```\n![logo](branding/logo%20big.svg)";
  assert.deepEqual(relativeLinks(md), ["docs/API.md", "branding/logo big.svg"]);
});

test("no dead relative link in the documentation", async () => {
  const dead = [];
  for (const file of await markdownFiles(ROOT)) {
    const text = await readFile(file, "utf8");
    for (const link of relativeLinks(text)) {
      const target = link.startsWith("/") ? join(ROOT, link) : join(dirname(file), link);
      try {
        await access(target);
      } catch {
        dead.push(`${file.slice(ROOT.length + 1)} → ${link}`);
      }
    }
  }
  assert.deepEqual(dead, []);
});

test("the CHANGELOG has a section for the current version", async () => {
  const cargo = await readFile(join(ROOT, "Cargo.toml"), "utf8");
  const version = cargo.match(/^version = "([^"]+)"/m)[1];
  const changelog = await readFile(join(ROOT, "CHANGELOG.md"), "utf8");
  assert.match(changelog, /^## Unreleased$/m, "an Unreleased section collects the next changes");
  assert.ok(changelog.includes(`\n## ${version}`), `a "## ${version}" section`);
});
