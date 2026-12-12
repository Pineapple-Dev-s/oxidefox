#!/usr/bin/env node
/**
 * Build the static OxideFox site (the workbench) for GitHub Pages.
 *
 *   node scripts/build-site.mjs [--out _site]
 *
 * The workbench imports the real capability modules, so the site keeps the
 * repository layout for the files it needs:
 *
 *   _site/index.html                  redirect to the workbench
 *   _site/404.html                    same redirect, for stale deep links
 *   _site/.nojekyll                   serve files as-is
 *   _site/browser-ui/workbench/**     the shell, demos, and fixtures
 *   _site/browser-ui/src/**           the capability modules and core
 *   _site/assets/brand/*.svg          logo and diagrams
 *
 * Zero dependencies. The build then checks that every relative `import` and
 * every `src`/`href` in the copied HTML resolves to a copied file, so a broken
 * link fails CI instead of the live site.
 */

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(fileURLToPath(new URL("..", import.meta.url)));
const args = process.argv.slice(2);
const outArg = args.includes("--out") ? args[args.indexOf("--out") + 1] : "_site";
const out = resolve(repo, outArg);

const COPY = ["browser-ui/workbench", "browser-ui/src", "assets/brand"];

if (out === repo || !out.startsWith(repo)) {
  console.error(`build-site: refusing to write to ${out}`);
  process.exit(1);
}
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const dir of COPY) cpSync(join(repo, dir), join(out, dir), { recursive: true });

const redirect = (target) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>OxideFox Workbench</title>
<meta http-equiv="refresh" content="0; url=${target}" />
<link rel="canonical" href="${target}" />
<script>location.replace(${JSON.stringify(target)} + location.hash);</script>
</head>
<body style="background:#09090b;color:#f4f4f6;font-family:system-ui,sans-serif">
<p>Opening the <a href="${target}" style="color:#ff4f00">OxideFox workbench</a>…</p>
</body>
</html>
`;
writeFileSync(join(out, "index.html"), redirect("./browser-ui/workbench/"));
writeFileSync(join(out, "404.html"), redirect("/oxidefox/browser-ui/workbench/"));
writeFileSync(join(out, ".nojekyll"), "");

// --- Link check -------------------------------------------------------------------

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const problems = [];
let files = 0;
let links = 0;
for (const file of walk(out)) {
  files += 1;
  const text = /\.(mjs|html|css)$/.test(file) ? readFileSync(file, "utf8") : null;
  if (text === null) continue;
  const refs = [];
  if (file.endsWith(".mjs")) {
    for (const m of text.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s*["'](\.{1,2}\/[^"']+)["']/g)) refs.push(m[1]);
    for (const m of text.matchAll(/new URL\(\s*["'](\.{1,2}\/[^"']+)["']\s*,\s*import\.meta\.url\s*\)/g)) refs.push(m[1]);
  }
  if (file.endsWith(".html") && !file.endsWith(`${"/"}404.html`)) {
    for (const m of text.matchAll(/\s(?:src|href)="(\.{1,2}\/[^"#?]+|[a-z0-9_-]+\.[a-z]+)"/gi)) refs.push(m[1]);
  }
  for (const ref of refs) {
    links += 1;
    const target = resolve(dirname(file), ref);
    if (!existsSync(target)) problems.push(`${relative(out, file)} → ${ref}`);
  }
}

if (problems.length) {
  console.error(`build-site: ${problems.length} broken link(s):\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`build-site: wrote ${files} files to ${relative(repo, out) || "."} (${links} relative links verified)`);
