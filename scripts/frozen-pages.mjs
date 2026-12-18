#!/usr/bin/env node
/**
 * frozen-pages.mjs — the Memory lab's frozen pages (T04). Real sites change
 * from one day to the next (articles, adverts, A/B tests): the main noise of
 * a memory figure. This keeps one copy of the six everyday sites, made once
 * by .github/workflows/freeze-pages.yml (wget: each page with what it needs
 * to display), kept as a release asset pinned by its SHA-256 in
 * scripts/frozen-pages.json, and served on the loopback to both browsers of
 * a lab job while every other address is cut off. The same bytes, run after
 * run: the browser is measured, not the sites. Each site has its own
 * loopback address (127.0.0.1 to 127.0.0.6, see siteOrigin), so that it is
 * a site of its own for both browsers' process models, as on the web.
 *
 *   node scripts/frozen-pages.mjs manifest <dir>       after wget: <dir>/manifest.json
 *   node scripts/frozen-pages.mjs serve <dir> [port]   serve <dir> on 127.0.0.1-6
 */

import { createServer } from "node:http";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** The six everyday sites of the lab (browser-e2e's BENCH_SITES), by folder. */
export const FROZEN_SITES = Object.freeze([
  { slug: "wikipedia", url: "https://en.wikipedia.org/wiki/Firefox" },
  { slug: "mdn", url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript" },
  { slug: "github", url: "https://github.com/rust-lang/rust" },
  { slug: "rust-lang", url: "https://www.rust-lang.org/" },
  { slug: "hacker-news", url: "https://news.ycombinator.com/" },
  { slug: "bbc", url: "https://www.bbc.com/news" },
]);

/** Where the lab serves the copy. */
export const FROZEN_PORT = 8765;

/** The loopback addresses the copy is served on, one per site. */
export const FROZEN_HOSTS = Object.freeze(FROZEN_SITES.map((_, i) => `127.0.0.${i + 1}`));

/**
 * The origin of the i-th site: the first run of the lab served all six
 * from 127.0.0.1, one site for Fission (four shared processes instead of
 * six) and for Chromium, which is not how the web is browsed.
 * @param {number} i
 * @param {number} [port]
 * @returns {string}
 */
export function siteOrigin(i, port = FROZEN_PORT) {
  return `http://${FROZEN_HOSTS[i] ?? FROZEN_HOSTS[0]}:${port}`;
}

/**
 * Proxy settings that cut every address off but the loopback (never sent
 * through the proxy, also named in no_proxies_on for the whole 127/8), and
 * port 9 answers nothing.
 */
export const OFFLINE_PREFS = Object.freeze({
  "network.proxy.no_proxies_on": "localhost, 127.0.0.0/8",
  "network.proxy.type": 1,
  "network.proxy.http": "127.0.0.1",
  "network.proxy.http_port": 9,
  "network.proxy.ssl": "127.0.0.1",
  "network.proxy.ssl_port": 9,
  "network.proxy.socks_remote_dns": true,
  "network.trr.mode": 5,
});

/** The same for Chromium browsers (the loopback is never proxied either). */
export const OFFLINE_CHROMIUM_ARGS = Object.freeze(["--proxy-server=http://127.0.0.1:9", "--proxy-bypass-list=127.0.0.0/8"]);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
};

/**
 * The media type of a file served from the copy, by its extension.
 * @param {string} path
 * @returns {string}
 */
export function typeOf(path) {
  return TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";
}

/**
 * The file a request path names inside `root`, or null when it leaves the
 * folder (`..`, an encoded separator) or is not a path at all.
 * @param {string} root an absolute folder
 * @param {string} urlPath the request's path, query string included
 * @returns {string | null}
 */
export function fileFor(root, urlPath) {
  let path;
  try {
    path = decodeURIComponent(String(urlPath).split(/[?#]/)[0]);
  } catch {
    return null;
  }
  if (!path.startsWith("/") || path.includes("\0") || path.includes("\\")) return null;
  const file = resolve(root, `.${path}`);
  const inside = relative(root, file);
  if (inside.startsWith("..") || inside.split(sep).includes("..")) return null;
  return file;
}

/**
 * Each site's entry page in a wget copy: under `<dir>/<slug>/`, the HTML
 * file of the page's own host whose path matches the address best (wget
 * names it after the address, `.html` added, `?` turned into `@`).
 * @param {string} dir
 * @returns {{ snapshot?: string, sites: { slug: string, url: string, entry: string }[], missing: string[] }}
 */
export function buildManifest(dir) {
  const sites = [];
  const missing = [];
  for (const { slug, url } of FROZEN_SITES) {
    const { host, pathname } = new URL(url);
    const base = join(dir, slug, host);
    const want = pathname.replace(/\/$/, "/index").replace(/^\//, "");
    const candidates = [`${want}.html`, `${want}/index.html`, want, "index.html"];
    const found = candidates.find((c) => existsSync(join(base, c)) && statSync(join(base, c)).isFile());
    if (found) sites.push({ slug, url, entry: `/${slug}/${host}/${found}`.split(sep).join("/") });
    else missing.push(slug);
  }
  return { sites, missing };
}

/**
 * Count the files and bytes of a folder.
 * @param {string} dir
 * @returns {{ files: number, bytes: number }}
 */
export function folderSize(dir) {
  let files = 0;
  let bytes = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    files += 1;
    bytes += statSync(join(entry.parentPath ?? entry.path, entry.name)).size;
  }
  return { files, bytes };
}

/**
 * Serve `dir` on one loopback address: files only (no listing), GET and HEAD.
 * @param {string} dir
 * @param {number} port
 * @param {string} [host]
 * @returns {import("node:http").Server}
 */
export function serve(dir, port, host = "127.0.0.1") {
  const root = resolve(dir);
  const server = createServer((req, res) => {
    const file = req.method === "GET" || req.method === "HEAD" ? fileFor(root, req.url ?? "/") : null;
    if (!file || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(file ? 404 : 400, { "Content-Type": "text/plain" });
      return void res.end("not in the frozen copy\n");
    }
    const body = readFileSync(file);
    res.writeHead(200, { "Content-Type": typeOf(file), "Content-Length": body.length });
    res.end(req.method === "HEAD" ? undefined : body);
  });
  server.listen(port, host);
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, dir, port] = process.argv.slice(2);
  if (command === "manifest" && dir) {
    const manifest = buildManifest(dir);
    writeFileSync(join(dir, "manifest.json"), `${JSON.stringify({ sites: manifest.sites }, null, 2)}\n`);
    const { files, bytes } = folderSize(dir);
    console.log(`frozen pages: ${manifest.sites.length} of ${FROZEN_SITES.length} sites, ${files} files, ${(bytes / 1048576).toFixed(1)} MB`);
    if (manifest.missing.length) {
      console.error(`frozen pages: no entry page for ${manifest.missing.join(", ")}`);
      process.exit(1);
    }
  } else if (command === "serve" && dir) {
    const p = Number(port) || FROZEN_PORT;
    for (const host of FROZEN_HOSTS) {
      serve(dir, p, host)
        .on("listening", () => console.log(`frozen pages: http://${host}:${p}/ serves ${resolve(dir)}`))
        .on("error", (err) => console.error(`frozen pages: ${host}:${p}: ${err.message}`));
    }
  } else {
    console.error("usage: frozen-pages.mjs manifest <dir> | serve <dir> [port]");
    process.exit(2);
  }
}
