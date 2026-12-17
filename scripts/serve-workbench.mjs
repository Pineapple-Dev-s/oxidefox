#!/usr/bin/env node
/**
 * Serve the OxideFox workbench over http with zero dependencies.
 *
 *   node scripts/serve-workbench.mjs [--port 8000] [--host 0.0.0.0] [--root <dir>]
 *
 * By default it serves the repository root (the workbench imports the real
 * modules from `browser-ui/src` and the brand assets from `assets/brand`), and
 * `/` redirects to the workbench. Pass `--root _site` to preview the output of
 * `scripts/build-site.mjs`. Only files under the root are served; dotfiles and
 * path traversal are refused.
 */

import { createServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const root = resolve(repoRoot, opt("root", "."));
const port = Number(opt("port", process.env.PORT ?? 8000));
const host = opt("host", process.env.HOST ?? "0.0.0.0");
const entry = root === repoRoot ? "/browser-ui/workbench/" : "/";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

/**
 * Map a request path to a file under `root`, or `null` when it is outside the
 * root, hidden, or missing. Directories resolve to their `index.html`.
 * @param {string} urlPath
 * @returns {string | null}
 */
export function resolveFile(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split("?")[0].split("#")[0]);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const rel = normalize(decoded).replace(/^([/\\])+/, "");
  if (rel.split(/[/\\]/).some((part) => part.startsWith(".") && part !== "")) return null;
  const full = join(root, rel);
  if (full !== root && !full.startsWith(root + sep)) return null;
  try {
    const st = statSync(full);
    if (st.isDirectory()) {
      const index = join(full, "index.html");
      return statSync(index).isFile() ? index : null;
    }
    return st.isFile() ? full : null;
  } catch {
    return null;
  }
}

const server = createServer((req, res) => {
  const url = req.url ?? "/";
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }
  if (url === "/" && entry !== "/") {
    res.writeHead(302, { Location: entry }).end();
    return;
  }
  const path = url.split("?")[0];
  if (path.endsWith("/workbench") || (path !== "/" && !extname(path) && !path.endsWith("/") && resolveFile(`${path}/`))) {
    res.writeHead(301, { Location: `${path}/` }).end();
    return;
  }
  const file = resolveFile(url);
  if (!file) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
    return;
  }
  res.writeHead(200, {
    "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
  });
  if (req.method === "HEAD") res.end();
  else createReadStream(file).pipe(res);
});

server.listen(port, host, () => {
  const shown = host === "0.0.0.0" ? "localhost" : host;
  console.log(`OxideFox workbench: http://${shown}:${port}${entry}  (serving ${root})`);
});
