// Documentation hygiene: every relative link in the Markdown files points
// to a file or folder that exists (external links are not fetched: the
// tests run offline).

import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, access } from "node:fs/promises";
import { readFileSync } from "node:fs";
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

/**
 * The anchors GitHub gives a Markdown file's headings (`## Run the browser`
 * → `run-the-browser`, repeats numbered), plus explicit `id`/`name`s.
 * @param {string} text
 * @returns {Set<string>}
 */
export function headingAnchors(text) {
  const out = new Set();
  const seen = new Map();
  for (const line of text.replace(/```[\s\S]*?```/g, "").split("\n")) {
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (!heading) continue;
    const slug = heading[1]
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/<[^>]+>/g, "")
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .replace(/\s/g, "-");
    const n = seen.get(slug) ?? 0;
    seen.set(slug, n + 1);
    out.add(n ? `${slug}-${n}` : slug);
  }
  for (const [, id] of text.matchAll(/\b(?:id|name)="([^"]+)"/g)) out.add(id);
  return out;
}

test("heading anchors follow GitHub's rules", () => {
  const anchors = headingAnchors("# OxideFox\n## Run the browser\n## `oxidefox doctor` — checks\n## Run the browser\n```\n## not a heading\n```\n<a id=\"top\"></a>");
  assert.deepEqual([...anchors].sort(), ["oxidefox", "oxidefox-doctor--checks", "run-the-browser", "run-the-browser-1", "top"]);
});

test("every #section a documentation link points to exists", async () => {
  const dead = [];
  const cache = new Map();
  for (const file of await markdownFiles(ROOT)) {
    const prose = (await readFile(file, "utf8")).replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
    for (const [, target] of prose.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target) || !target.includes("#")) continue;
      const [path, anchor] = target.split("#");
      const md = path ? join(dirname(file), decodeURIComponent(path)) : file;
      if (!md.endsWith(".md")) continue;
      if (!cache.has(md)) cache.set(md, headingAnchors(await readFile(md, "utf8")));
      if (!cache.get(md).has(decodeURIComponent(anchor).toLowerCase())) dead.push(`${file.slice(ROOT.length + 1)} → ${target}`);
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

test("docs/USAGE.md documents every settings key and every CLI command, and the README links to it", async () => {
  const readme = await readFile(join(ROOT, "docs/USAGE.md"), "utf8");
  assert.match(await readFile(join(ROOT, "README.md"), "utf8"), /\]\(docs\/USAGE\.md/);
  const config = await readFile(join(ROOT, "crates/oxidefox-cli/src/config.rs"), "utf8");
  const keys = [...config.matchAll(/KeyDoc \{\s*key: "([a-z_]+)"/g)].map((m) => m[1]);
  assert.ok(keys.length >= 40, `${keys.length} keys found`);
  const missingKeys = keys.filter((k) => !readme.includes(`\`${k}\``));
  assert.deepEqual(missingKeys, [], "keys missing from docs/USAGE.md");
  const main = await readFile(join(ROOT, "crates/oxidefox-cli/src/main.rs"), "utf8");
  const commands = [...main.matchAll(/^ {8}"([a-z-]+)" => (?:commands::)?cmd_/gm)].map((m) => m[1]);
  assert.ok(commands.length >= 25, `${commands.length} commands found`);
  const missing = commands.filter((c) => !new RegExp(`oxidefox(?:-cli)? ${c}\\b`).test(readme));
  assert.deepEqual(missing, [], "commands missing from docs/USAGE.md");
});

test("the self-critique is regenerated for every version", () => {
  const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
  const cargo = read("Cargo.toml").match(/^version = "([^"]+)"/m)[1];
  const title = read("docs/AUTOCRITIQUE.md").split("\n")[0];
  assert.equal(title, `# Autocritique d'OxideFox — ${cargo}`, "bump the version, then regenerate docs/AUTOCRITIQUE.md");
  // Its counts add up.
  const m = read("docs/AUTOCRITIQUE.md").match(/(\d+) points, dont (\d+) faits\*\* \(cochés\) et \*\*(\d+) encore ouverts/);
  assert.ok(m, "the summary line is present");
  assert.equal(Number(m[2]) + Number(m[3]), Number(m[1]));
});

test("the release checklist carries the release-notes model with the new-defaults bullet", () => {
  const text = readFileSync(new URL("../../CONTRIBUTING.md", import.meta.url), "utf8");
  assert.match(text, /\*\*Releasing, step by step:\*\*/);
  assert.match(text, /pour adopter les\s+nouveaux défauts/);
  assert.match(text, /KNOWN_ISSUES\.md/);
});

test("docs/openrpc.json is generated from API.md and lists every browser method the launcher routes", async () => {
  const { openrpc } = await import("../../scripts/openrpc.mjs");
  const version = /\nversion\s*=\s*"([^"]+)"/.exec(readFileSync(join(ROOT, "Cargo.toml"), "utf8"))[1];
  const doc = openrpc(readFileSync(join(ROOT, "docs/API.md"), "utf8"), version);
  assert.equal(readFileSync(join(ROOT, "docs/openrpc.json"), "utf8"), `${JSON.stringify(doc, null, 2)}\n`, "stale: run node scripts/openrpc.mjs");
  const names = new Set(doc.methods.map((m) => m.name));
  const routed = [...readFileSync(join(ROOT, "crates/oxidefox-cli/src/browser_host.rs"), "utf8").matchAll(/"(browser\.[a-z.]+)" =>/g)].map((m) => m[1]);
  for (const name of routed) assert.ok(names.has(name), `${name} missing from API.md`);
  for (const name of ["ping", "health.status", "capability.execute", "vault.upsert", "traps.push"]) assert.ok(names.has(name), name);
});

test("every start-page bang is in the usage guide", async () => {
  const { BANGS } = await import("../src/hud/start-model.mjs");
  const usage = readFileSync(new URL("../../docs/USAGE.md", import.meta.url), "utf8");
  const missing = Object.keys(BANGS).filter((k) => !usage.includes(`\`!${k}\``));
  assert.deepEqual(missing, []);
});

test("the unlimited self-critique's counts match its ticked items", () => {
  const text = readFileSync(join(ROOT, "docs/AUTOCRITIQUE-SANS-LIMITE.fr.md"), "utf8");
  const items = text.match(/^- \[[ x]\] \*\*/gm) ?? [];
  const ticked = text.match(/^- \[x\] \*\*/gm) ?? [];
  const p0 = text.match(/^- \[[ x]\] \*\*\w+\*\* \[P0\]/gm) ?? [];
  const p0done = text.match(/^- \[x\] \*\*\w+\*\* \[P0\]/gm) ?? [];
  const m = text.match(/\*\*(\d+) points : (\d+) faits \(cochés\), (\d+) encore ouverts\. Urgents \(P0\) : (\d+), dont (\d+) faits\.\*\*/);
  assert.ok(m, "the count line is missing");
  assert.deepEqual(m.slice(1).map(Number), [items.length, ticked.length, items.length - ticked.length, p0.length, p0done.length]);
  // A ticked item says what proves it.
  for (const line of text.split("\n").filter((l) => l.startsWith("- [x] "))) assert.match(line, /\*\*Fait/, line.slice(0, 60));
});

test("the Windows measurement script uses the lab's own sites", () => {
  const e2e = readFileSync(join(ROOT, "scripts/browser-e2e.mjs"), "utf8");
  const ps1 = readFileSync(join(ROOT, "scripts/measure-windows.ps1"), "utf8");
  const urls = (text) => [...text.matchAll(/"(https:[^"]+)"/g)].map((m) => m[1]);
  const block = (text, start, end) => text.slice(text.indexOf(start), text.indexOf(end, text.indexOf(start)));
  const six = urls(block(e2e, "const BENCH_SITES = [", "];"));
  const twenty = urls(block(e2e, "const MIXED_20 = [", "];"));
  assert.equal(six.length, 6);
  assert.equal(twenty.length, 14, "the twenty are the six plus fourteen");
  assert.deepEqual(urls(block(ps1, "$SixSites = @(", ")")), six);
  assert.deepEqual(urls(block(ps1, "$TwentySites = $SixSites + @(", ")")), twenty);
  // Fresh profiles only, never the user's own.
  assert.match(ps1, /OXIDEFOX_HOME = \$temp/);
  assert.match(ps1, /--user-data-dir=/);
  assert.match(readFileSync(join(ROOT, "README.md"), "utf8"), /docs\/MEASURE-WINDOWS\.md/);
});

test("nothing claims a built-in AI model or a built-in MCP server", async () => {
  // The assistant sends text to the provider the user chose (or a local
  // server); the MCP server is an example script the user runs.
  // The site (GitHub Pages) is the workbench.
  const files = ["README.md", "SECURITY.md", "docs/USAGE.md", "docs/GUIDE.fr.md", "docs/PRIVACY.md", "docs/PRIVACY.fr.md", "docs/API.md", "examples/README.md", "browser-ui/workbench/index.html"];
  const hud = (await readdir(join(ROOT, "browser-ui/src/hud"))).filter((f) => f.endsWith(".mjs")).map((f) => `browser-ui/src/hud/${f}`);
  const pages = (await readdir(join(ROOT, "browser-ui/pages"))).filter((f) => /\.(html|mjs)$/.test(f)).map((f) => `browser-ui/pages/${f}`);
  // The site's own scripts and the sidebar panels too.
  for (const dir of ["browser-ui/workbench", "browser-ui/sidebar"]) {
    pages.push(...(await readdir(join(ROOT, dir))).filter((f) => /\.(html|mjs)$/.test(f)).map((f) => `${dir}/${f}`));
  }
  const forbidden = /built[- ]in (ai|llm|model|assistant|mcp)|ai assistant built in|(assistant|modèle) (ia |d'ia )?intégré|ia intégrée|serveur mcp intégré|embedded (llm|model)|mcp server built in/i;
  const found = [];
  for (const file of [...files, ...hud, ...pages]) {
    const text = readFileSync(join(ROOT, file), "utf8");
    for (const [i, line] of text.split("\n").entries()) if (forbidden.test(line)) found.push(`${file}:${i + 1}: ${line.trim().slice(0, 120)}`);
  }
  assert.deepEqual(found, []);
});
