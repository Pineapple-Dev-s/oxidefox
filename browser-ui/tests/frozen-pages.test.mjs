// T04: the Memory lab's frozen pages (scripts/frozen-pages.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FROZEN_HOSTS, FROZEN_SITES, OFFLINE_CHROMIUM_ARGS, OFFLINE_PREFS, buildManifest, fileFor, serve, siteOrigin, typeOf } from "../../scripts/frozen-pages.mjs";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("the frozen sites are the lab's six everyday sites, in order", () => {
  const e2e = read("scripts/browser-e2e.mjs");
  const bench = e2e.split("const BENCH_SITES = [")[1].split("];")[0];
  assert.deepEqual([...bench.matchAll(/"(https:[^"]+)"/g)].map((m) => m[1]), FROZEN_SITES.map((s) => s.url));
  assert.equal(new Set(FROZEN_SITES.map((s) => s.slug)).size, FROZEN_SITES.length);
});

test("a request never leaves the copy's folder", () => {
  const root = join(tmpdir(), "frozen-root");
  assert.equal(fileFor(root, "/bbc/www.bbc.com/news.html?x=1"), join(root, "bbc", "www.bbc.com", "news.html"));
  assert.equal(fileFor(root, "/mdn/a%40b.css"), join(root, "mdn", "a@b.css"), "wget's @ for ?");
  for (const bad of ["/../etc/passwd", "/a/%2e%2e/%2e%2e/x", "/a/..%2f..%2fx", "/a%5c..%5cx", "relative", "/%zz", "/a%00b"]) assert.equal(fileFor(root, bad), null, bad);
  assert.equal(typeOf("a/b.WOFF2"), "font/woff2");
  assert.equal(typeOf("a/b.css"), "text/css; charset=utf-8");
  assert.equal(typeOf("a/b"), "application/octet-stream");
});

test("the manifest finds each site's entry page in a wget copy, and the copy is served", async () => {
  const dir = mkdtempSync(join(tmpdir(), "frozen-"));
  try {
    const put = (path, text) => {
      mkdirSync(join(dir, ...path.split("/").slice(0, -1)), { recursive: true });
      writeFileSync(join(dir, ...path.split("/")), text);
    };
    put("wikipedia/en.wikipedia.org/wiki/Firefox.html", "<h1>Firefox</h1>");
    put("mdn/developer.mozilla.org/en-US/docs/Web/JavaScript.html", "js");
    put("github/github.com/rust-lang/rust.html", "rust");
    put("rust-lang/www.rust-lang.org/index.html", "rust-lang");
    put("hacker-news/news.ycombinator.com/index.html", "hn");
    put("bbc/www.bbc.com/news.html", "bbc");
    put("bbc/static.files.bbci.co.uk/a@v=1.css", "body{}");
    const manifest = buildManifest(dir);
    assert.deepEqual(manifest.missing, []);
    assert.deepEqual(manifest.sites.map((s) => s.entry), [
      "/wikipedia/en.wikipedia.org/wiki/Firefox.html",
      "/mdn/developer.mozilla.org/en-US/docs/Web/JavaScript.html",
      "/github/github.com/rust-lang/rust.html",
      "/rust-lang/www.rust-lang.org/index.html",
      "/hacker-news/news.ycombinator.com/index.html",
      "/bbc/www.bbc.com/news.html",
    ]);
    rmSync(join(dir, "github"), { recursive: true });
    assert.deepEqual(buildManifest(dir).missing, ["github"]);
    const server = serve(dir, 0);
    await new Promise((r) => server.on("listening", r));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      const page = await fetch(`${base}/bbc/www.bbc.com/news.html`);
      assert.equal(page.status, 200);
      assert.equal(page.headers.get("content-type"), "text/html; charset=utf-8");
      assert.equal(await page.text(), "bbc");
      assert.equal(await (await fetch(`${base}/bbc/static.files.bbci.co.uk/a%40v=1.css`)).text(), "body{}");
      assert.equal((await fetch(`${base}/nothing.html`)).status, 404);
      assert.equal((await fetch(`${base}/bbc/`)).status, 404, "no folder listing");
      assert.equal((await fetch(`${base}/bbc/www.bbc.com/news.html`, { method: "POST" })).status, 400);
    } finally {
      server.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("both kinds of browser are cut off from everything but the copy", () => {
  assert.equal(OFFLINE_PREFS["network.proxy.type"], 1, "manual proxy");
  assert.equal(OFFLINE_PREFS["network.proxy.ssl_port"], 9, "a port that answers nothing");
  assert.equal(OFFLINE_PREFS["network.trr.mode"], 5, "no DNS over HTTPS either");
  assert.deepEqual(OFFLINE_CHROMIUM_ARGS, ["--proxy-server=http://127.0.0.1:9", "--proxy-bypass-list=127.0.0.0/8"]);
  assert.match(OFFLINE_PREFS["network.proxy.no_proxies_on"], /127\.0\.0\.0\/8/, "every site's loopback address bypasses the dead proxy");
  const e2e = read("scripts/browser-e2e.mjs");
  assert.match(e2e, /\.\.\.\(frozen \? OFFLINE_PREFS : \{\}\)/, "OxideFox");
  assert.match(e2e, /\.\.\.\(frozen \? Object\.entries\(OFFLINE_PREFS\) : \[\]\)/, "stock Firefox");
  assert.match(e2e, /\.\.\.\(frozen \? OFFLINE_CHROMIUM_ARGS : \[\]\)/, "Brave, Chrome, Edge");
});

test("the lab serves the pinned copy to the frozen rows only, and a snapshot is never replaced", () => {
  const pin = JSON.parse(read("scripts/frozen-pages.json"));
  assert.match(pin.snapshot, /^[0-9A-Za-z.-]+$/);
  assert.match(pin.sha256, /^([0-9a-f]{64})?$/, "empty until the first copy is made, then its SHA-256");
  const lab = read(".github/workflows/memory-lab.yml");
  assert.equal(lab.split("      - name: Frozen pages\n        if: matrix.row.workload == 'frozen'\n").length, 3, "warm-up and measure jobs");
  assert.match(lab, /\[ "\$got" = "\$pinned" \] \|\| \{ echo "::error/);
  assert.equal(lab.split('node scripts/frozen-pages.mjs serve "$tmp/frozen"').length, 3);
  const rows = JSON.parse(read("scripts/lab-rows.json")).rows.filter((r) => r.workload === "frozen");
  assert.ok(rows.length >= 1 && rows.every((r) => r.manual === true && r.against === "Brave"));
  const freeze = read(".github/workflows/freeze-pages.yml");
  assert.match(freeze, /exists; a snapshot is never replaced/);
  assert.match(freeze, /--prerelease --latest=false/, "never offered as an update (the update checks skip non-version tags too)");
  assert.match(freeze, /--restrict-file-names=windows/, "the lab unpacks it on Windows");
});

test("each frozen site is a site of its own: one loopback address each", async () => {
  assert.equal(new Set(FROZEN_HOSTS).size, FROZEN_SITES.length);
  assert.ok(FROZEN_HOSTS.every((h) => /^127\.0\.0\.[1-9]$/.test(h)));
  assert.equal(siteOrigin(0), "http://127.0.0.1:8765");
  assert.equal(siteOrigin(5, 9000), "http://127.0.0.6:9000");
  const e2e = read("scripts/browser-e2e.mjs");
  assert.match(e2e, /m\.sites\.map\(\(site, i\) => `\$\{siteOrigin\(i, frozenPort\)\}/);
  // Linux answers on the whole 127/8 (Windows too): a second address serves the same copy.
  const dir = mkdtempSync(join(tmpdir(), "frozen-hosts-"));
  writeFileSync(join(dir, "manifest.json"), "{}");
  const server = serve(dir, 0, FROZEN_HOSTS[1]);
  try {
    const ready = await new Promise((resolve) => server.on("listening", () => resolve(true)).on("error", () => resolve(false)));
    if (ready) assert.equal((await fetch(`http://${FROZEN_HOSTS[1]}:${server.address().port}/manifest.json`)).status, 200);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
