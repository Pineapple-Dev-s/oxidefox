#!/usr/bin/env node
/**
 * browser-e2e.mjs — run the real browser headless and prove the HUD is alive.
 *
 *   node scripts/browser-e2e.mjs --launcher target/release/oxidefox \
 *     [--gecko /usr/bin/firefox] [--addon auto|rdp|profile] [--daemon-port 9477]
 *     [--timeout 120]
 *
 * Starts `oxidefox launch` on a throwaway profile and a free RDP port with
 * `--headless`, then polls the daemon's `GET /health` until the HUD's
 * background page — running inside the real Gecko engine — has opened its
 * WebSocket (`clients.extension >= 1`; the daemon classifies clients by their
 * `moz-extension://` Origin). That single signal covers the engine start, the
 * profile, the add-on install (profile proxy or RDP), the extension's
 * background page booting, and the WebSocket handshake. It then sends an RPC
 * through the daemon as a final liveness check and tears everything down.
 *
 * With `--screenshots <dir>` it also drives Gecko over Marionette (Firefox's
 * automation protocol, spoken here in plain Node): it opens a new tab and
 * checks that the OxideFox start page answers, reads the settings through
 * the daemon (`browser.config.get`, as the settings page does), and saves
 * PNG screenshots of the start page, the settings page, a web page and the
 * whole browser window. On the web page it checks that
 * `navigator.globalPrivacyControl` is true and, from the browser chrome,
 * that Gecko runs with the Strict protection prefs (GPC, strict tracking
 * protection, partitioned cookies, fingerprinting protection).
 *
 * With `--memory-bench` (Linux) it skips the tour: it opens the same six
 * real sites in tabs over Marionette, lets them settle and prints the
 * proportional memory of the whole process tree. `--memory standard|saver|
 * extreme` picks the level, so one run per level compares OxideFox with the
 * stock engine settings (`standard`). `--adblock on` keeps uBlock Origin as
 * users get it (installed by policy; the run waits for it), with the Maximum
 * lists unless `--blocker standard` asks for uBlock's defaults (`--blocker
 * lite`: uBlock Origin Lite instead, as `blocker = "lite"`). It then
 * measures the memory after Gecko's "Minimize memory usage" with every tab awake, then
 * puts the background tabs to sleep, as `tab_sleep` does, and measures again.
 * `--workload mixed20` opens the reference scenario instead: twenty tabs
 * mixing development (docs, repositories, registries) and everyday sites
 * (news, video, maps, a sign-in page), all kept loaded. `--workload browse`
 * follows two links in each of six tabs (the back-forward cache counts).
 * `--profile-dir <dir>` keeps the profile in `<dir>` and leaves it there,
 * so a second run measures a warm start (uBlock's lists already compiled,
 * caches filled); `--run-label <text>` tags its lines ("2nd launch").
 * `--settle <s>` measures the same tabs again `<s>` seconds later, untouched;
 * `--settle-at <s>` takes that figure `<s>` seconds after the browser started
 * instead (the memory lab: the same moment for both browsers); `--quick`
 * only prepares a profile (sites loaded, then quit); `--lab` leaves out the
 * figures the lab does not read (heap-minimize, slept tabs);
 * `--workload frozen` measures the six sites from the frozen copy served by
 * scripts/frozen-pages.mjs, every other address cut off (T04).
 * `--speedometer N` (with `--memory-bench`) runs Speedometer 3.1, N
 * iterations, instead of the sites and prints its score (T05), named after
 * the memory level or `--speed-label <name>`. `--hud-cost` (with
 * `--memory-bench`) measures five start pages and the HUD sidebar instead.
 * `--memory-report` adds Gecko's memory reporters (where the megabytes go);
 * `--pref name=value` (repeatable) sets one more Gecko pref for the run;
 * `--blocker-id <id>` waits for another blocker add-on than uBlock Origin.
 * `--compare <binary> [--compare-name Chrome]` measures another browser on
 * the same workload, headless, the same way, for a like-for-like comparison
 * (Linux): Chromium-based ones (Chrome, Edge, Brave) through their DevTools
 * port, and stock Firefox (a binary named `firefox`, or `--compare-kind
 * gecko`) with a fresh profile and its own defaults, the sites given on the
 * command line.
 * `--site-check` (Linux) opens the hundred popular sites of scripts/sites.mjs
 * one by one instead, with or without uBlock (`--adblock`), and prints what
 * each page shows; `node scripts/sites.mjs` judges the log. `--site-shard
 * i/n` checks only every n-th site from the i-th (n jobs side by side).
 */

import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { request, createServer as createHttpServer } from "node:http";
import { closeSync, existsSync, mkdtempSync, openSync, rmSync, writeFileSync, mkdirSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { A11Y_AUDIT } from "../browser-ui/src/hud/a11y-model.mjs";
import { missingLocales, promisedLocales } from "./langpacks.mjs";
import { TOP_SITES, SITE_PROBE, siteVerdict } from "./sites.mjs";
import { exposedListeners, firstWindowSeconds, procCpuBreakdown, windowsTreeCpuSeconds, windowsTreeFromRows } from "./memory-lab.mjs";
import { FINGERPRINT_PROBE, fingerprintVerdict } from "../browser-ui/src/hud/tools-model.mjs";
import { addressesFromLog, documentedHosts, hostsFromLog, inventoryRestMs, remoteEnds, treePids, unexplainedEnds, unknownHosts } from "./network-inventory.mjs";
import { hotspotLine, threadHotspots } from "./gecko-profile.mjs";
import { FROZEN_PORT, FROZEN_SITES, OFFLINE_CHROMIUM_ARGS, OFFLINE_PREFS, siteOrigin } from "./frozen-pages.mjs";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const launcher = opt("launcher", null);
const gecko = opt("gecko", null);
const addon = opt("addon", "auto");
const timeoutMs = Number(opt("timeout", "120")) * 1000;
const shotsDir = opt("screenshots", null);
const expectStart = args.includes("--expect-start-page");
// --site-check: the popular sites of scripts/sites.mjs, each loaded and
// probed (error page, blank page, bot wall), instead of the memory figures.
const siteCheck = args.includes("--site-check");
// --site-shard i/n: only every n-th site from the i-th (0-based), so that n
// jobs side by side cover the list in a fraction of the time.
const siteShard = /^(\d+)\/(\d+)$/.exec(opt("site-shard", "0/1"));
if (!siteShard || Number(siteShard[1]) >= Number(siteShard[2])) {
  console.error("browser-e2e: --site-shard must be i/n with 0 <= i < n");
  process.exit(2);
}
const shardSites = TOP_SITES.filter((_, i) => i % Number(siteShard[2]) === Number(siteShard[1]));
const memoryBench = args.includes("--memory-bench") || siteCheck;
// --engine-checks: what only the real engine can prove (HTTPS-Only
// exceptions written by the engine script, prefs as Gecko read them, the
// content sandbox, software rendering, uBlock's lists, HTTP/3, a crashed
// tab and a crashed engine coming back).
const engineChecks = args.includes("--engine-checks");
// The one site listed in https_exceptions during --engine-checks.
const E2E_HTTP_HOST = "oxidefox-e2e.test";
const memoryLevel = opt("memory", null);
const benchAdblock = opt("adblock", "off") === "on";
const benchBlocker = opt("blocker", null);
// --blocker-id <add-on id>: the blocker the run waits for, when an
// administrator's policy (admin-policies.json) installs another one than
// uBlock Origin (uBlock Origin Lite, to measure it). Its background page is
// not awaited: an event page sleeps when it has nothing to do.
const blockerId = opt("blocker-id", benchBlocker === "lite" ? "uBOLiteRedux@raymondhill.net" : "uBlock0@raymondhill.net");
// --pref name=value (repeatable): an extra Gecko pref for this run, to
// measure one change at a time (true/false and integers are typed).
const extraPrefs = Object.fromEntries(
  args.flatMap((a, i) => (a === "--pref" && args[i + 1]?.includes("=") ? [args[i + 1]] : [])).map((pair) => {
    const [name, ...rest] = pair.split("=");
    const raw = rest.join("=");
    const value = raw === "true" ? true : raw === "false" ? false : /^-?\d+$/.test(raw) ? Number(raw) : raw;
    return [name, value];
  }),
);
// --memory-report: also print Gecko's memory reporters (about:memory),
// summed by process kind and by subsystem, with uBlock and the HUD named.
const memoryReport = args.includes("--memory-report");
// --speedometer N: with --memory-bench, run Speedometer 3.1 (N iterations)
// instead of the sites, and print its score (T05: the speed-lab workflow
// compares the memory levels on the same engine).
const speedometer = Number.parseInt(opt("speedometer", "0"), 10) || 0;
// --hud-cost: with --memory-bench, measure what OxideFox's own pages cost
// instead of the sites: five start pages opened (H11), then the HUD
// sidebar open against closed (H12), each figure against the idle one.
const hudCost = args.includes("--hud-cost");
// --settle <seconds>: measure once more that long after the first figure,
// nothing touched in between (what memory looks like once things calm down).
const settleSeconds = Number(opt("settle", "0")) || 0;
// --settle-at <seconds>: the settled figure that long after the browser
// started instead (the same moment for every browser, however long its
// sites took to load); printed as "settled N s later" like --settle.
const settleAt = Number(opt("settle-at", "0")) || 0;
// --quick: only prepare a profile (warm-up): the sites loaded, then quit,
// with none of the waits or extra figures.
const quick = args.includes("--quick");
// --lab: the memory lab's run: the figures it reads and nothing else (no
// heap-minimize, no slept tabs, a 10 s idle-CPU window).
const lab = args.includes("--lab") || quick;
// --tour-part a|b|c|d|e: a fifth of the screenshot tour, so five browsers
// run the parts side by side (CI: every job under two minutes, even on a
// slow runner). a = start page, customize, settings, welcome, what's new;
// b = accessibility audit, API sandbox, web page, prefs, window; c = macros;
// d = tool pages; e = OxideFox Search (headers, instant answer, !all) and
// the agent on a real tab.
const tourPart = opt("tour-part", "all");
if (!["a", "b", "c", "d", "e", "all"].includes(tourPart)) {
  console.error("browser-e2e: --tour-part must be a, b, c, d, e or all");
  process.exit(2);
}
const partA = tourPart === "a" || tourPart === "all";
const partB = tourPart === "b" || tourPart === "all";
const partC = tourPart === "c" || tourPart === "all";
const partD = tourPart === "d" || tourPart === "all";
const partE = tourPart === "e" || tourPart === "all";
// --parallel-load: open the workload's tabs all at once and wait until
// every one has loaded (60 s at most, 30 s with --lab), instead of one
// after the other; with --workload browse, every chain of links in its own
// tab at the same time. The CI memory bench and the memory lab use it, in
// both browsers (every job under two minutes).
const parallelLoad = args.includes("--parallel-load");
// --trim-wait: with the twenty-site workload, also wait for the launcher's
// automatic trim (140 s after the start) and print the figure after it
// (left out of CI, where every job stays under two minutes).
const trimWait = args.includes("--trim-wait");
// --trim off|quiet: how the launcher's Windows trimmer chooses (a
// memory-lab lever, passed as OXIDEFOX_TRIM): off, or only the background
// processes that also rest. Without it, the shipped behaviour (every
// background process).
const trimMode = opt("trim", null);
if (trimMode && !["off", "always", "quiet"].includes(trimMode)) {
  console.error(`browser-e2e: --trim takes off, always or quiet, not ${trimMode}`);
  process.exit(2);
}
// Seconds since the script started, for the phase timings in the log.
const t0 = Date.now();
const mark = (phase) => console.log(`browser-e2e: time ${phase} at ${((Date.now() - t0) / 1000).toFixed(1)} s`);
/**
 * How long to wait for the settled figure, in ms (0: no settled figure).
 * @param {number} startedAt when the browser was started (Date.now())
 * @returns {number}
 */
const settleWait = (startedAt) => (quick ? 0 : settleAt > 0 ? Math.max(1, startedAt + settleAt * 1000 - Date.now()) : settleSeconds * 1000);
if (benchBlocker && !["standard", "max", "lite"].includes(benchBlocker)) {
  console.error(`browser-e2e: --blocker must be standard, max or lite, not ${benchBlocker}`);
  process.exit(2);
}
/**
 * The only settings a stock Firefox gets in the comparison: its first-run
 * pages off, so that no welcome or privacy-notice tab is measured too.
 * @type {[string, string | boolean][]}
 */
const FIRST_RUN_OFF = [
  ["browser.aboutwelcome.enabled", false],
  ["datareporting.policy.firstRunURL", ""],
  ["browser.shell.checkDefaultBrowser", false],
  ["browser.startup.homepage_override.mstone", "ignore"],
];

/** Width and height of every headless browser window measured here. */
const HEADLESS_SIZE = [1366, 768];

/** The memory benchmark's workload: six everyday sites, one per tab. */
const BENCH_SITES = [
  "https://en.wikipedia.org/wiki/Firefox",
  "https://developer.mozilla.org/en-US/docs/Web/JavaScript",
  "https://github.com/rust-lang/rust",
  "https://www.rust-lang.org/",
  "https://news.ycombinator.com/",
  "https://www.bbc.com/news",
];
/**
 * The reference scenario for the memory goal (under 1 GB, not promised):
 * twenty mixed tabs, development and everyday, none signed in.
 */
const MIXED_20 = [
  ...BENCH_SITES,
  "https://www.youtube.com/",
  "https://www.openstreetmap.org/#map=12/16.2650/-61.5510",
  "https://stackoverflow.com/questions/tagged/rust",
  "https://docs.rs/tokio/latest/tokio/",
  "https://crates.io/crates/serde",
  "https://www.npmjs.com/package/react",
  "https://docs.python.org/3/library/asyncio.html",
  "https://www.lemonde.fr/",
  "https://accounts.google.com/",
  "https://github.com/microsoft/vscode/issues",
  "https://learn.microsoft.com/en-us/windows/",
  "https://www.reddit.com/r/rust/",
  "https://caniuse.com/",
  "https://hub.docker.com/_/postgres",
];
/**
 * Browsing, not only opening: six tabs, and in each one two more pages
 * reached from the first (one on the same site, one elsewhere), as when you
 * follow links. Pages left behind may stay in memory for the Back button
 * (the back-forward cache): opening tabs alone never measures that.
 */
const BROWSE = [
  ["https://en.wikipedia.org/wiki/Firefox", "https://en.wikipedia.org/wiki/Gecko_(software)", "https://www.mozilla.org/en-US/firefox/"],
  ["https://developer.mozilla.org/en-US/docs/Web/JavaScript", "https://developer.mozilla.org/en-US/docs/Web/CSS", "https://web.dev/"],
  ["https://github.com/rust-lang/rust", "https://github.com/rust-lang/rust/issues", "https://doc.rust-lang.org/book/"],
  ["https://news.ycombinator.com/", "https://news.ycombinator.com/newest", "https://lobste.rs/"],
  ["https://www.bbc.com/news", "https://www.bbc.com/sport", "https://www.theguardian.com/international"],
  ["https://stackoverflow.com/questions/tagged/rust", "https://docs.rs/serde/latest/serde/", "https://crates.io/crates/serde"],
];
const workloadName = opt("workload", "six");
/**
 * `--workload frozen` (T04): the six sites from the frozen copy that
 * scripts/frozen-pages.mjs serves on 127.0.0.1 to 127.0.0.6, one address per site (its manifest names each
 * entry page); every other address is cut off in both browsers.
 */
const frozen = workloadName === "frozen";
const frozenBase = `http://127.0.0.1:${opt("frozen-port", String(FROZEN_PORT))}`;
const frozenPort = Number(opt("frozen-port", String(FROZEN_PORT)));
// Each site from its own loopback address (its own site, as on the web).
const frozenPages = frozen ? await fetch(`${frozenBase}/manifest.json`).then((r) => r.json()).then((m) => m.sites.map((site, i) => `${siteOrigin(i, frozenPort)}${site.entry.split("/").map(encodeURIComponent).join("/")}`), (err) => {
  console.error(`browser-e2e: no frozen copy at ${frozenBase} (${err.message}); start: node scripts/frozen-pages.mjs serve <dir>`);
  process.exit(2);
}) : [];
if (frozen && frozenPages.length !== FROZEN_SITES.length) console.log(`browser-e2e: the frozen copy has ${frozenPages.length} of ${FROZEN_SITES.length} sites`);
const workload = frozen ? frozenPages : workloadName === "mixed20" ? MIXED_20 : workloadName === "browse" ? BROWSE.map((chain) => chain[0]) : BENCH_SITES;
/** The pages visited after `url` in its tab (only with --workload browse). */
const followUps = (url) => (workloadName === "browse" ? (BROWSE.find((chain) => chain[0] === url) ?? []).slice(1) : []);

/**
 * An HTTP request to a local DevTools endpoint; resolves to the parsed JSON
 * answer, or null.
 * @param {number} port
 * @param {string} path
 * @param {string} [method]
 */
const devtoolsRequest = (port, path, method = "GET") =>
  new Promise((resolve) => {
    const req = request({ host: "127.0.0.1", port, path, method, timeout: 5000 }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => {
        try {
          resolve(JSON.parse(body));
        } catch {
          resolve(null);
        }
      });
    });
    req.on("error", () => resolve(null));
    req.on("timeout", () => req.destroy());
    req.end();
  });

/**
 * Navigate a Chromium page (a DevTools target) to `url` in the same tab, as
 * a followed link does, and wait for its load event (15 s at most).
 * @param {string} wsUrl the target's webSocketDebuggerUrl
 * @param {string} url
 */
const devtoolsNavigate = (wsUrl, url) =>
  new Promise((resolve) => {
    let ws;
    const done = (value) => {
      clearTimeout(timer);
      try {
        ws?.close();
      } catch {
        /* closed */
      }
      resolve(value);
    };
    const timer = setTimeout(() => done(false), 15000);
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      done(false);
      return;
    }
    ws.onopen = () => {
      ws.send(JSON.stringify({ id: 1, method: "Page.enable" }));
      ws.send(JSON.stringify({ id: 2, method: "Page.navigate", params: { url } }));
    };
    ws.onmessage = (event) => {
      try {
        if (JSON.parse(String(event.data)).method === "Page.loadEventFired") done(true);
      } catch {
        /* not JSON */
      }
    };
    ws.onerror = () => done(false);
  });

const compareBinary = opt("compare", null);
if (!launcher && !compareBinary) {
  console.error("usage: browser-e2e.mjs --launcher <oxidefox> [--gecko <firefox>] [--addon auto|rdp|profile]");
  process.exit(2);
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

// The daemon's client token (daemon_token, on by default), written by the
// launcher next to the settings at each launch; set once the config file
// is known.
let daemonTokenFile = null;
const daemonToken = () => {
  try {
    return daemonTokenFile ? readFileSync(daemonTokenFile, "utf8").trim() : "";
  } catch {
    return "";
  }
};
const rpc = (port, method, params = null, timeout = 5000) =>
  new Promise((resolve) => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
    const token = daemonToken();
    const req = request(
      { host: "127.0.0.1", port, path: "/rpc", method: "POST", timeout, headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body), ...(token ? { Authorization: `Bearer ${token}` } : {}) } },
      (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => {
          try {
            resolve(JSON.parse(text));
          } catch {
            resolve(null);
          }
        });
      },
    );
    req.on("error", () => resolve(null));
    req.on("timeout", () => req.destroy());
    req.end(body);
  });

/** A minimal Marionette client: `len:json` frames, `[0, id, name, params]` commands. */
class Marionette {
  static async open(port, deadline) {
    while (Date.now() < deadline) {
      try {
        const m = new Marionette();
        await m._connect(port);
        return m;
      } catch {
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    throw new Error(`Marionette did not answer on port ${port}`);
  }
  _connect(port) {
    return new Promise((resolve, reject) => {
      this.buf = Buffer.alloc(0);
      this.waiters = [];
      this.id = 0;
      this.sock = connect(port, "127.0.0.1");
      this.sock.on("error", reject);
      this.sock.on("data", (chunk) => {
        this.buf = Buffer.concat([this.buf, chunk]);
        for (;;) {
          const colon = this.buf.indexOf(58);
          if (colon < 0) break;
          const len = Number(this.buf.subarray(0, colon).toString());
          if (this.buf.length < colon + 1 + len) break;
          const msg = JSON.parse(this.buf.subarray(colon + 1, colon + 1 + len).toString());
          this.buf = this.buf.subarray(colon + 1 + len);
          const w = this.waiters.shift();
          if (w) w(msg);
        }
      });
      this.waiters.push(() => resolve());
    });
  }
  send(name, params = {}) {
    const id = ++this.id;
    const body = Buffer.from(JSON.stringify([0, id, name, params]));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${name} timed out`)), 30000);
      this.waiters.push((msg) => {
        clearTimeout(timer);
        if (msg[2]) reject(new Error(`${name}: ${msg[2].error ?? ""} ${msg[2].message ?? ""}`));
        else resolve(msg[3]);
      });
      this.sock.write(`${body.length}:`);
      this.sock.write(body);
    });
  }
  close() {
    this.sock?.destroy();
  }
}

/**
 * Chrome-context script: Gecko's memory reporters from every process (what
 * about:memory shows), as resident-unique MB per process kind and the 36
 * largest subsystems ("kind path=MB"). Pages are reduced to their site,
 * extensions to their name (uBlock, HUD), and each process's
 * heap-unclassified is computed as about:memory does.
 */
const MEMORY_REPORT = `
  const mgr = Cc["@mozilla.org/memory-reporter-manager;1"].getService(Ci.nsIMemoryReporterManager);
  const names = {};
  for (const id of ["uBlock0@raymondhill.net", "oxidefox@oxidefox.dev"]) {
    const host = WebExtensionPolicy.getByID(id)?.mozExtensionHostname;
    if (host) names[host] = id.startsWith("uBlock") ? "uBlock" : "HUD";
  }
  const kindOf = (process) => {
    const p = String(process || "Main Process").replace(/ \\(pid \\d+\\)$/, "");
    return p.startsWith("webIsolated=") ? "webIsolated" : p;
  };
  const resident = {};
  const counts = {};
  // Each web process's resident memory by its site (C02: which tab is the
  // large one when six-site runs land 100 MB apart).
  const tabs = {};
  const sums = {};
  const heapAllocated = {};
  const heapExplicit = {};
  // Memory each extension holds, in its own process and in the pages (its
  // content scripts), by the reporters whose path names its host.
  const addons = {};
  const hosts = Object.keys(names);
  return new Promise((resolve) => {
    mgr.getReports(
      (process, path, kind, units, amount) => {
        if (units !== Ci.nsIMemoryReporter.UNITS_BYTES) return;
        const pk = kindOf(process);
        const pid = process || "main";
        if (path === "resident-unique") {
          resident[pk] = (resident[pk] || 0) + amount;
          counts[pk] = (counts[pk] || 0) + 1;
          const named = String(process || "").replace(/ \\(pid \\d+\\)$/, "");
          if (named.startsWith("web") && named.includes("=")) {
            const site = named.slice(named.indexOf("=") + 1).replace("https://", "").replace("http://", "");
            tabs[site] = (tabs[site] || 0) + amount;
          }
          return;
        }
        if (path === "heap-allocated") {
          heapAllocated[pid] = [pk, amount];
          return;
        }
        if (path.startsWith("gfx/webrender/textures/")) {
          const k = pk + " webrender-textures/" + path.slice(23);
          sums[k] = (sums[k] || 0) + amount;
          return;
        }
        if (!path.startsWith("explicit/")) return;
        const host = hosts.find((h) => path.includes(h));
        if (host) {
          const where = names[host] + (pk === "extension" ? " own process" : pk === "Main Process" ? " main process" : " in pages");
          addons[where] = (addons[where] || 0) + amount;
        }
        if (kind === Ci.nsIMemoryReporter.KIND_HEAP) heapExplicit[pid] = (heapExplicit[pid] || 0) + amount;
        const parts = path.split("/");
        let key;
        if (parts[1] === "window-objects") {
          const top = /top\\(([^,)]*)/.exec(path)?.[1] ?? parts[2];
          // about:memory writes the slashes of a URL as backslashes. An
          // extension page keeps its path (background, start page…).
          const site = top.replace(/^moz-extension:[\\\\/]{2}([^\\\\/]+)([^?#]*).*/, (m, h, page) => "ext:" + (names[h] || h.slice(0, 8)) + page.replace(/\\\\/g, "/")).replace(/^https?:[\\\\/]{2}([^\\\\/]+).*/, "$1");
          key = "window/" + site;
        } else if (parts[1] === "js-non-window" && parts[2] === "zones") {
          // zones/zone(0x…)/<what>: the address dropped.
          key = "js-zones/" + (parts[4] || "other");
        } else if (parts[1] === "workers" && parts[3]) {
          // workers/workers(chrome)/worker(<script>, 0x…): the script named.
          key = "worker/" + (/^worker\\(([^,]*)/.exec(parts[3])?.[1] ?? parts[3]).replace(/\\\\/g, "/").slice(-60);
        } else if ((parts[1] === "js-non-window" && parts[2] === "runtime") || (parts[1] === "gfx" && parts[2] === "webrender")) {
          key = parts.slice(1, 5).join("/");
        } else {
          key = parts.slice(1, 3).join("/");
        }
        const k = pk + " " + key;
        sums[k] = (sums[k] || 0) + amount;
      },
      null,
      () => {
        for (const [pid, [pk, amount]] of Object.entries(heapAllocated)) {
          const k = pk + " heap-unclassified";
          sums[k] = (sums[k] || 0) + Math.max(0, amount - (heapExplicit[pid] || 0));
        }
        const mb = (n) => Math.round(n / 104857.6) / 10;
        const processes = Object.fromEntries(Object.entries(resident).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k + " x" + counts[k], mb(v)]));
        const top = Object.entries(sums).sort((a, b) => b[1] - a[1]).slice(0, 36).map(([k, v]) => k + "=" + mb(v));
        const sites = Object.fromEntries(Object.entries(tabs).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => [k, mb(v)]));
        resolve({ processes, top, sites, addons: Object.fromEntries(Object.entries(addons).map(([k, v]) => [k, mb(v)])) });
      },
      null,
      false,
    );
  });`;

/**
 * Chrome-context script: why uBlock Origin's background page is not running
 * (its start reason, Gecko's start-up promises resolved or not after 2 s,
 * and the add-on's state).
 */
const UBLOCK_BACKGROUND_DIAGNOSIS = `
  const id = "uBlock0@raymondhill.net";
  const settled = (promise) => Promise.race([Promise.resolve(promise).then(() => "resolved", (e) => "rejected: " + e), new Promise((r) => setTimeout(() => r("pending"), 2000))]);
  return (async () => {
    const policy = WebExtensionPolicy.getByID(id);
    const extension = policy?.extension;
    const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
    let sessionRestored = "unknown";
    for (const url of ["moz-src:///browser/components/sessionstore/SessionStore.sys.mjs", "resource:///modules/sessionstore/SessionStore.sys.mjs"]) {
      try {
        sessionRestored = await settled(ChromeUtils.importESModule(url).SessionStore.promiseAllWindowsRestored);
        break;
      } catch (e) {
        sessionRestored = "error: " + String(e).slice(0, 80);
      }
    }
    const addon = await ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs").AddonManager.getAddonByID(id);
    return {
      policyActive: policy?.active ?? null,
      backgroundState: extension?.backgroundState ?? null,
      startupReason: extension?.startupReason ?? null,
      persistentBackground: extension?.persistentBackground ?? null,
      hasShutdown: extension?.hasShutdown ?? null,
      browserPainted: await settled(ExtensionParent.browserPaintedPromise),
      browserStartup: await settled(ExtensionParent.browserStartupPromise),
      sessionRestored,
      addon: addon ? { isActive: addon.isActive, userDisabled: addon.userDisabled, appDisabled: addon.appDisabled, signedState: addon.signedState, version: addon.version } : null,
      windows: Services.wm.getEnumerator("navigator:browser").hasMoreElements(),
      uuid: policy?.mozExtensionHostname ?? null,
      errors: Services.console.getMessageArray().filter((m) => m instanceof Ci.nsIScriptError && !(m.flags & Ci.nsIScriptError.warningFlag) && /uBlock|raymondhill|background|extension/i.test(m.errorMessage + " " + m.sourceName)).slice(-6).map((m) => (m.errorMessage + " @ " + m.sourceName).slice(0, 220)),
    };
  })();`;

/** A tiny local site for the macro recorder: a form and the page it sends to. */
async function formSite() {
  const server = createHttpServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    if (url.pathname === "/ua") {
      // View as Device: the identification this request carried.
      res.end(`<!doctype html><title>UA</title><p id="ua">${String(req.headers["user-agent"] ?? "").replace(/[<>&]/g, "")}</p>`);
      return;
    }
    if (url.pathname === "/done") {
      res.end(`<!doctype html><title>Done</title><h1 id="done">${url.searchParams.get("name") === "Ada" ? "Thanks Ada" : "Thanks"}</h1><p>Your order of the blue teapot is confirmed for Tuesday.</p>`);
      return;
    }
    res.end('<!doctype html><title>Form</title><form action="/done"><label for="name">Name</label> <input id="name" name="name"> <input type="checkbox" id="agree" name="agree"><label for="agree">I agree</label> <button id="go">Send</button></form>');
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: server.address().port, close: () => server.close() };
}

/**
 * OxideFox's own tool pages in the real engine (informational): *Compare
 * JSON* finds the one change between two documents (lists matched by id);
 * a CSS snippet saved on *Snippets* for the local site, "on every visit",
 * styles that site's next page; then it is deleted.
 * @param {object} m the Marionette client
 * @param {string} startUrl the start page (moz-extension://…/pages/start.html)
 */
async function pagesProbe(m, startUrl) {
  const out = {};
  if (!startUrl.startsWith("moz-extension://")) return { skipped: "no extension pages" };
  const page = (name) => startUrl.replace(/pages\/start\.html.*/, `pages/${name}`);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const run = async (script) => (await m.send("WebDriver:ExecuteScript", { script, args: [] }).catch(() => null))?.value ?? null;
  await m.send("WebDriver:Navigate", { url: page("json-diff.html") }).catch(() => {});
  await wait(1200);
  await run(`document.getElementById("left").value = '{"users":[{"id":1,"name":"Ada"},{"id":2}],"v":1}';
document.getElementById("right").value = '{"users":[{"id":2},{"id":1,"name":"Ada King"}],"v":1}';
document.getElementById("compare").click(); return true;`);
  await wait(500);
  out.jsonDiff = await run('return { summary: document.getElementById("summary").textContent, first: document.querySelector("#changes li")?.textContent ?? "" };');
  out.jsonDiffOk = /^1 diff/.test(String(out.jsonDiff?.summary ?? "")) && String(out.jsonDiff?.first ?? "").includes("$.users[id=1].name");
  const site = await formSite();
  try {
    await m.send("WebDriver:Navigate", { url: page("snippets.html") }).catch(() => {});
    await wait(1200);
    await run(`document.getElementById("name").value = "e2e";
document.getElementById("site").value = "127.0.0.1:${site.port}";
document.getElementById("kind").value = "css";
document.getElementById("auto").checked = true;
document.getElementById("code").value = "#name { outline: 3px solid rgb(1, 2, 3) !important; }";
document.getElementById("save").click(); return true;`);
    await wait(800);
    out.saved = await run('return document.querySelectorAll("#list li").length;');
    await m.send("WebDriver:Navigate", { url: `http://127.0.0.1:${site.port}/form` }).catch(() => {});
    let color = "";
    for (let i = 0; i < 10 && color !== "rgb(1, 2, 3)"; i++) {
      await wait(500);
      color = String((await run('const n = document.getElementById("name"); return n ? getComputedStyle(n).outlineColor : "";')) ?? "");
    }
    out.snippetColor = color;
    out.snippetOk = color === "rgb(1, 2, 3)";
    // Leave the profile as it was.
    await m.send("WebDriver:Navigate", { url: page("snippets.html") }).catch(() => {});
    await wait(1000);
    await run('const b = [...document.querySelectorAll("#list button")].at(-1); if (b) b.click(); return true;');
    await wait(500);
    // The annotator: the command captures a real tab, the page gets it once.
    // WebDriver waits for a returned promise; the script body itself is not async.
    out.annotate = await run(`return (async () => {
const t = await browser.tabs.create({ url: "http://127.0.0.1:${site.port}/form", active: true });
await new Promise((r) => setTimeout(r, 1500));
const reply = await browser.runtime.sendMessage({ type: "oxidefox:run", command: "annotate-screenshot", tabId: t.id });
let view = null;
for (let i = 0; i < 20 && !(view && view.document.getElementById("canvas").width > 16); i++) {
  await new Promise((r) => setTimeout(r, 300));
  view = browser.extension.getViews({ type: "tab" }).find((w) => w.location.pathname.endsWith("/annotate.html")) ?? null;
}
const canvas = view?.document.getElementById("canvas");
const out = { ok: reply?.ok ?? false, error: reply?.error ?? "", width: canvas?.width ?? 0, height: canvas?.height ?? 0, address: view?.location.hash ?? null, tools: view ? view.document.querySelectorAll("#tools button").length : 0 };
view?.close();
await browser.tabs.remove(t.id).catch(() => {});
return out;
})();`);
    out.annotateOk = out.annotate?.ok === true && out.annotate.width > 100 && out.annotate.height > 100 && out.annotate.address === "" && out.annotate.tools === 5;
    // View as Device: the page opens in a Pixel 8 window whose requests say
    // Android; the tab it came from keeps the PC's identification.
    out.device = await run(`return (async () => {
const t = await browser.tabs.create({ url: "http://127.0.0.1:${site.port}/ua", active: true });
await new Promise((r) => setTimeout(r, 1200));
const reply = await browser.runtime.sendMessage({ type: "oxidefox:run", command: "view-as-device", tabId: t.id, params: { device: "pixel-8" } });
let seen = null;
if (reply?.windowId) {
  const win = await browser.windows.get(reply.windowId, { populate: true });
  for (let i = 0; i < 10 && !seen?.ua; i++) {
    await new Promise((r) => setTimeout(r, 400));
    seen = (await browser.tabs.executeScript(win.tabs[0].id, { code: "({ ua: document.getElementById('ua')?.textContent ?? '', width: innerWidth, height: innerHeight })" }).catch(() => [null]))[0];
  }
  await browser.windows.remove(reply.windowId).catch(() => {});
}
await browser.tabs.reload(t.id);
await new Promise((r) => setTimeout(r, 800));
const own = (await browser.tabs.executeScript(t.id, { code: "document.getElementById('ua')?.textContent ?? ''" }).catch(() => [""]))[0];
await browser.tabs.remove(t.id).catch(() => {});
return { ok: reply?.ok ?? false, error: reply?.error ?? "", fitted: reply?.fitted ?? null, ua: seen?.ua ?? "", width: seen?.width ?? 0, height: seen?.height ?? 0, own };
})();`);
    out.deviceOk = out.device?.ok === true && /Android 14; Mobile/.test(String(out.device.ua)) && !/Android/.test(String(out.device.own)) && String(out.device.own).length > 0;
  } finally {
    site.close();
  }
  return out;
}

/**
 * The macro recorder in the real engine, driven like a user: Ctrl+K,
 * "macros", Enter starts a recording; real (trusted) typing and clicks fill
 * and send a local form; the recording goes on in the next page and is
 * saved; then the macro is played on a fresh form and must send it again
 * with the same values. Informational: never fails the run.
 */
async function macroProbe(m, startUrl = "") {
  const out = { recorded: null, replayed: null };
  const site = await formSite();
  const base = `http://127.0.0.1:${site.port}`;
  const KEY = { ctrl: "\uE009", shift: "\uE008", enter: "\uE007", tab: "\uE004" };
  const press = (...chords) =>
    m.send("WebDriver:PerformActions", {
      actions: [{ type: "key", id: "keyboard", actions: chords.flatMap((chord) => [...chord.map((value) => ({ type: "keyDown", value })), ...[...chord].reverse().map((value) => ({ type: "keyUp", value })), { type: "pause", duration: 60 }]) }],
    });
  const typeText = (text) => press(...[...text].map((c) => [c]));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const element = async (css) => {
    const found = await m.send("WebDriver:FindElement", { using: "css selector", value: css });
    const ref = found?.value ?? found;
    return Object.values(ref)[0];
  };
  const here = async () => String((await m.send("WebDriver:GetCurrentURL").catch(() => null))?.value ?? "");
  const macros = async () => {
    await press([KEY.ctrl, "k"]);
    await wait(500);
    await typeText("macros");
    await press([KEY.enter]);
    await wait(1200);
  };
  try {
    await m.send("WebDriver:Navigate", { url: `${base}/form` });
    await wait(2500);
    await macros();
    await press([KEY.enter]); // Record (focused)
    await wait(800);
    const name = await element("#name");
    await m.send("WebDriver:ElementClick", { id: name });
    await m.send("WebDriver:ElementSendKeys", { id: name, text: "Ada" });
    await m.send("WebDriver:ElementClick", { id: await element("#agree") });
    await m.send("WebDriver:ElementClick", { id: await element("#go") });
    await wait(2500);
    out.recorded = await here();
    await macros(); // the recording panel again
    await press([KEY.enter]); // Stop and save (focused)
    await wait(1000);
    // A fresh form; the list panel focuses Record: Shift+Tab ×3 reaches Play.
    await m.send("WebDriver:Navigate", { url: `${base}/form` });
    await wait(2500);
    await macros();
    await press([KEY.shift, KEY.tab], [KEY.shift, KEY.tab], [KEY.shift, KEY.tab]);
    await press([KEY.enter]);
    for (let i = 0; i < 20 && !(await here()).includes("/done"); i++) await wait(500);
    await wait(1000);
    out.replayed = await here();
    out.thanks = String((await m.send("WebDriver:ExecuteScript", { script: 'return document.getElementById("done")?.textContent ?? null;', args: [] }).catch(() => null))?.value ?? "");
    // Fill This Form Step by Step: the panel's field takes the typing, Enter
    // fills the page's field; the form must not be sent.
    await m.send("WebDriver:Navigate", { url: `${base}/form` });
    await wait(2500);
    await press([KEY.ctrl, "k"]);
    await wait(500);
    await typeText("form step");
    await press([KEY.enter]);
    await wait(1200);
    await typeText("Grace");
    await press([KEY.enter]);
    await wait(1000);
    out.formSteps = (await m.send("WebDriver:ExecuteScript", { script: 'return { value: document.getElementById("name").value, path: location.pathname };', args: [] }).catch(() => null))?.value ?? null;
    // Ask your tabs, without AI: a second tab holds the answer; the
    // sidebar page (in the first tab) finds its passage on the PC.
    if (startUrl.startsWith("moz-extension://")) {
      const first = (await m.send("WebDriver:GetWindowHandle"))?.value;
      const opened = await m.send("WebDriver:NewWindow", { type: "tab" });
      const second = opened?.value?.handle ?? opened?.handle;
      await m.send("WebDriver:SwitchToWindow", { handle: second });
      await m.send("WebDriver:Navigate", { url: `${base}/done?name=Ada` });
      await wait(1500);
      await m.send("WebDriver:SwitchToWindow", { handle: first });
      await m.send("WebDriver:Navigate", { url: startUrl.replace(/pages\/start\.html.*/, "sidebar/sidebar.html") });
      await wait(2500);
      await m.send("WebDriver:ExecuteScript", {
        script: `const box = [...document.querySelectorAll("label")].find((l) => /All tabs|Tous les onglets/.test(l.textContent))?.querySelector("input");
          if (!box) return false;
          box.checked = true;
          const area = [...document.querySelectorAll("textarea")].find((t) => /Your question|Votre question/.test(t.placeholder));
          area.value = "When is the blue teapot order?";
          [...document.querySelectorAll("button")].find((b) => /^(Ask|Demander)$/.test(b.textContent.trim())).click();
          return true;`,
        args: [],
      });
      let answer = null;
      for (let i = 0; i < 12 && !answer; i++) {
        await wait(500);
        answer = (await m.send("WebDriver:ExecuteScript", { script: 'return document.querySelector(".ai-local")?.textContent ?? null;', args: [] }).catch(() => null))?.value ?? null;
      }
      out.askTabs = answer ? String(answer).slice(0, 300) : null;
      await m.send("WebDriver:SwitchToWindow", { handle: second });
      await m.send("WebDriver:CloseWindow").catch(() => {});
      await m.send("WebDriver:SwitchToWindow", { handle: first });
    }
  } catch (err) {
    out.error = err.message.trim().slice(0, 200);
  } finally {
    await m.send("WebDriver:ReleaseActions").catch(() => {});
    site.close();
  }
  const strip = (u) => String(u ?? "").replace(base, "");
  out.recorded = strip(out.recorded);
  out.replayed = strip(out.replayed);
  out.ok = /\/done\?name=Ada&agree=on/.test(out.recorded) && /\/done\?name=Ada&agree=on/.test(out.replayed) && out.thanks === "Thanks Ada";
  out.formOk = out.formSteps?.value === "Grace" && out.formSteps?.path === "/form";
  out.askTabsOk = /blue teapot is confirmed for Tuesday/.test(String(out.askTabs ?? ""));
  return out;
}

/** Content script: accept the HUD's agent prompt when Marionette can reach it. */
const CLICK_ALLOW = `
const host = document.querySelector("oxidefox-hud");
if (!host) return "no-hud";
let root = null;
try { root = host.openOrClosedShadowRoot; } catch { root = null; }
if (!root) return "closed";
const button = [...root.querySelectorAll("button")].find((b) => /^(Allow|Autoriser)/.test(b.textContent.trim()));
if (!button) return "no-button";
button.click();
return "clicked";
`;

/**
 * Agents on real tabs, in the real engine: an agent asks to read a page it
 * opens; the HUD must pick the request up (managed secret, long poll), open
 * the tab and show its prompt. Marionette accepts the prompt when it can
 * reach the HUD's closed shadow root; otherwise the request times out, which
 * still proves the path up to the prompt. Informational: never fails the run.
 */
async function agentProbe(m, daemon) {
  const out = { tab: false, clicks: [] };
  out.before = (await rpc(daemon, "browser.agent.status"))?.result ?? null;
  const url = "https://example.org/?oxidefox-agent-e2e";
  let reply = null;
  const act = rpc(daemon, "browser.agent.act", { agent: "e2e", open: url, actions: [{ type: "read", target: "n1" }], timeoutMs: 10000 }, 20000).then((r) => (reply = r));
  const deadline = Date.now() + 12000;
  while (reply === null && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));
    const got = await m.send("WebDriver:GetWindowHandles").catch(() => null);
    const handles = Array.isArray(got) ? got : Array.isArray(got?.value) ? got.value : [];
    for (const handle of handles) {
      await m.send("WebDriver:SwitchToWindow", { handle }).catch(() => {});
      const here = await m.send("WebDriver:GetCurrentURL").catch(() => null);
      if (!String(here?.value ?? here ?? "").includes("oxidefox-agent-e2e")) continue;
      out.tab = true;
      const clicked = await m.send("WebDriver:ExecuteScript", { script: CLICK_ALLOW, args: [] }).catch((err) => ({ value: `error: ${err.message.trim().slice(0, 80)}` }));
      const value = String(clicked?.value ?? clicked);
      if (out.clicks.at(-1) !== value) out.clicks.push(value);
      break;
    }
  }
  await act;
  const result = reply?.result;
  out.reply = result ? { ok: result.ok, error: result.error, optIn: result.optIn, reads: result.reads?.length ?? 0, denied: result.denied, allowed: result.allowed, injection: result.injection?.suspected ?? null } : (reply?.error ?? null);
  out.after = (await rpc(daemon, "browser.agent.status"))?.result ?? null;
  return out;
}

/**
 * S03 in the real engine: an outside program (this script, holding the
 * token) asks to open OxideFox's data folder; the launcher must hold the
 * call until the user decides, the HUD must open its confirmation window,
 * and Refuse must answer -32018 (nothing opens).
 * @param {Marionette} m
 * @param {number} daemon
 */
async function confirmProbe(m, daemon) {
  const out = { before: null, maxPending: 0, window: false, method: null, clicked: null, closed: null, code: null, urls: [] };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const status = async () => (await rpc(daemon, "browser.agent.status"))?.result ?? null;
  out.before = await status();
  const home = await m.send("WebDriver:GetWindowHandle").catch(() => null);
  // Every browser window's address, from the chrome (popups included).
  const windowUrls = async () => {
    try {
      await m.send("Marionette:SetContext", { value: "chrome" });
      const got = await m.send("WebDriver:ExecuteScript", { script: 'return [...Services.wm.getEnumerator("navigator:browser")].map((w) => String(w.gBrowser?.selectedBrowser?.currentURI?.spec ?? ""));', args: [] });
      return Array.isArray(got?.value) ? got.value : Array.isArray(got) ? got : [];
    } catch {
      return [];
    } finally {
      await m.send("Marionette:SetContext", { value: "content" }).catch(() => {});
    }
  };
  let reply = null;
  const call = rpc(daemon, "browser.folder.open", { which: "data" }, 70000).then((r) => (reply = r));
  const deadline = Date.now() + 25000;
  while (reply === null && out.clicked === null && out.closed === null && Date.now() < deadline) {
    await sleep(1000);
    out.maxPending = Math.max(out.maxPending, Number((await status())?.pending ?? 0));
    const urls = await windowUrls();
    for (const u of urls) if (!out.urls.includes(u) && out.urls.length < 6) out.urls.push(u.slice(0, 90));
    const confirmUrl = urls.find((u) => u.includes("/pages/confirm.html"));
    if (!confirmUrl) continue;
    out.window = true;
    out.method = new URL(confirmUrl).searchParams.get("m");
    // Refuse the way a user does: the button, in the page.
    const got = await m.send("WebDriver:GetWindowHandles").catch(() => null);
    const handles = Array.isArray(got) ? got : Array.isArray(got?.value) ? got.value : [];
    for (const handle of handles) {
      await m.send("WebDriver:SwitchToWindow", { handle }).catch(() => {});
      const here = String((await m.send("WebDriver:GetCurrentURL").catch(() => null))?.value ?? "");
      if (!here.includes("/pages/confirm.html")) continue;
      const clicked = await m.send("WebDriver:ExecuteScript", { script: 'const b = document.getElementById("refuse"); if (!b) return "no-button"; b.click(); return "clicked";', args: [] }).catch((err) => ({ value: `error: ${err.message.trim().slice(0, 80)}` }));
      out.clicked = String(clicked?.value ?? clicked);
      break;
    }
    // Not reachable from content: close the window (refuses too).
    if (out.clicked !== "clicked") {
      try {
        await m.send("Marionette:SetContext", { value: "chrome" });
        const closed = await m.send("WebDriver:ExecuteScript", { script: 'for (const w of Services.wm.getEnumerator("navigator:browser")) if (String(w.gBrowser?.selectedBrowser?.currentURI?.spec ?? "").includes("/pages/confirm.html")) { w.close(); return true; } return false;', args: [] });
        out.closed = Boolean(closed?.value ?? closed);
      } catch (err) {
        out.closed = `error: ${err.message.trim().slice(0, 80)}`;
      } finally {
        await m.send("Marionette:SetContext", { value: "content" }).catch(() => {});
      }
    }
  }
  await Promise.race([call, sleep(15000)]);
  out.code = reply?.error?.code ?? (reply?.result ? "result" : null);
  out.ok = out.window && out.method === "browser.folder.open" && out.code === -32018;
  const handle = typeof home === "string" ? home : home?.value;
  if (handle) await m.send("WebDriver:SwitchToWindow", { handle }).catch(() => {});
  return out;
}

/** Speedometer 3.1, the version the lab measures (browserbench.org). */
const SPEEDOMETER_URL = "https://browserbench.org/Speedometer3.1/";

/**
 * H11/H12: what OxideFox's own pages cost, in private memory against the
 * idle figure just before: five start pages (moz-extension, one shared
 * process) and the HUD sidebar open against closed. Each figure is taken
 * 8 s after the change, then the change is undone.
 * @param {(script: string) => Promise<any>} run runs a script in the browser's chrome
 * @param {number} pid the launcher's process (its tree is measured)
 * @param {((when: string) => Promise<void>) | null} [report] Gecko's memory
 *   report (--memory-report): where the megabytes of the start pages go
 */
async function measureHudCost(run, pid, report = null) {
  const settle = () => new Promise((r) => setTimeout(r, 8000));
  const mb = () => treeMemory(pid)?.privateMb ?? null;
  // Start-up work (uBlock's lists, the first collections) settles first:
  // the first CI run took the idle figure too early (614 MB, then 518 with
  // five more pages).
  await new Promise((r) => setTimeout(r, 30000));
  const idle = mb();
  if (report) await report("hud-cost idle");
  const opened = await run(`
    // BROWSER_NEW_TAB_URL: the start page a new tab opens. The first runs
    // opened "about:newtab", which is Firefox's own new tab (Activity
    // Stream, 72 MB in a privileged process), not OxideFox's.
    window.oxideFoxStarts = Array.from({ length: 5 }, () => gBrowser.addTrustedTab(window.BROWSER_NEW_TAB_URL ?? "about:newtab", { inBackground: false }));
    return new Promise((resolve) => {
      const t0 = Date.now();
      const check = () => {
        // Loaded: no longer busy and past about:blank.
        const done = window.oxideFoxStarts.filter((t) => !t.hasAttribute("busy") && t.linkedBrowser.currentURI?.spec !== "about:blank").length;
        if (done === 5 || Date.now() - t0 > 15000) resolve({ done, spec: String(window.oxideFoxStarts[0]?.linkedBrowser.currentURI?.spec ?? "").slice(0, 60) });
        else setTimeout(check, 50);
      };
      check();
    });`).catch((err) => `error: ${String(err?.message ?? err).split("\n")[0]}`);
  await settle();
  const withStarts = mb();
  if (report) await report("hud-cost with 5 start pages");
  await run("for (const t of window.oxideFoxStarts ?? []) gBrowser.removeTab(t); return true;").catch(() => false);
  await settle();
  const before = mb();
  // The HUD's sidebar (extension id oxidefox@oxidefox.dev): Gecko names its
  // command after the id with every other character than letters and
  // digits turned into "_".
  const sidebar = await run(`
    const id = "oxidefox_oxidefox_dev-sidebar-action";
    const ui = window.SidebarController ?? window.SidebarUI;
    if (!ui?.show) return "no sidebar API";
    return Promise.resolve(ui.show(id)).then(() => (ui.isOpen ? ui.currentID ?? "open" : "not open"), (e) => "error: " + e);`).catch((err) => `error: ${String(err?.message ?? err).split("\n")[0]}`);
  await settle();
  const withSidebar = mb();
  if (report) await report("hud-cost sidebar open");
  await run("const ui = window.SidebarController ?? window.SidebarUI; ui?.hide?.(); return true;").catch(() => false);
  const per = (a, b, n = 1) => (a === null || b === null ? null : Math.round((a - b) / n));
  const loaded = typeof opened === "object" && opened ? opened.done : 0;
  return {
    idleMb: idle,
    startPages: opened,
    startPagesMb: withStarts,
    perStartPageMb: loaded > 0 ? per(withStarts, idle, loaded) : null,
    sidebar,
    sidebarClosedMb: before,
    sidebarOpenMb: withSidebar,
    sidebarMb: String(sidebar).startsWith("oxidefox") ? per(withSidebar, before) : null,
  };
}

/**
 * Run Speedometer in a tab of its own, in front, and read its score: the
 * page's own summary (`#result-number`, `± #confidence-number`) once
 * `benchmarkClient` has results. About 20 s an iteration on a CI runner.
 * @param {Marionette} m
 * @param {number} iterations
 * @returns {Promise<{ score: number | null, delta: number | null, iterations: number, seconds: number, error?: string }>}
 */
async function runSpeedometer(m, iterations) {
  const started = Date.now();
  const out = { score: null, delta: null, iterations, seconds: 0 };
  try {
    await m.send("Marionette:SetContext", { value: "content" });
    const { handle } = await m.send("WebDriver:NewWindow", { type: "tab" });
    await m.send("WebDriver:SwitchToWindow", { handle, focus: true });
    await m.send("WebDriver:Navigate", { url: `${SPEEDOMETER_URL}?startAutomatically&iterationCount=${iterations}` });
    const deadline = Date.now() + Math.max(120, iterations * 60) * 1000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 5000));
      const state = (
        await m
          .send("WebDriver:ExecuteScript", {
            script: 'const c = (window.wrappedJSObject || window).benchmarkClient; return { done: Boolean(c && c._hasResults), valid: document.getElementById("summary")?.className === "valid", score: document.getElementById("result-number")?.textContent ?? "", delta: document.getElementById("confidence-number")?.textContent ?? "" };',
            args: [],
          })
          .catch((err) => ({ value: { error: err.message.trim().split("\n")[0] } }))
      ).value;
      if (state?.error) out.error = state.error;
      if (!state?.done) continue;
      if (state.valid) {
        out.score = Number.parseFloat(state.score);
        out.delta = Number.parseFloat(String(state.delta).replace(/[^\d.]/g, "")) || null;
        if (!Number.isFinite(out.score)) out.score = null;
        delete out.error;
      } else out.error = `invalid run (${state.score})`;
      break;
    }
    if (out.score === null && !out.error) out.error = "no result in time";
  } catch (err) {
    out.error = String(err?.message ?? err).split("\n")[0];
  }
  out.seconds = Math.round((Date.now() - started) / 1000);
  return out;
}

async function tour(port, daemon = null) {
  const results = { startPage: false, settings: false, hiddenOk: true, panels: [], shots: [] };
  mkdirSync(shotsDir, { recursive: true });
  const m = await Marionette.open(port, Date.now() + 60000);
  try {
    await m.send("WebDriver:NewSession", { capabilities: { alwaysMatch: { acceptInsecureCerts: true } } });
    await m.send("WebDriver:SetWindowRect", { width: 1366, height: 860 }).catch(() => {});
    const shot = async (name) => {
      await new Promise((r) => setTimeout(r, 700));
      let value;
      try {
        ({ value } = await m.send("WebDriver:TakeScreenshot", { full: false }));
      } catch (err) {
        // Privileged page: capture the whole browser window instead.
        console.log(`browser-e2e: ${name}: content screenshot refused (${err.message.trim()}), capturing the window`);
        await m.send("Marionette:SetContext", { value: "chrome" });
        ({ value } = await m.send("WebDriver:TakeScreenshot", { full: false }));
        await m.send("Marionette:SetContext", { value: "content" });
      }
      writeFileSync(join(shotsDir, `${name}.png`), Buffer.from(value, "base64"));
      results.shots.push(name);
    };
    // The new tab page must be the HUD's start page (chrome_url_overrides):
    // ask the browser chrome which URL a new tab opens, then load it.
    let startUrl = "";
    let chrome = true;
    try {
      await m.send("Marionette:SetContext", { value: "chrome" });
      for (let i = 0; i < 15 && !startUrl.startsWith("moz-extension://"); i += 1) {
        startUrl = String(
          (
            await m.send("WebDriver:ExecuteScript", {
              script: 'const { AboutNewTab } = ChromeUtils.importESModule("resource:///modules/AboutNewTab.sys.mjs"); return AboutNewTab.newTabURL;',
              args: [],
            })
          ).value ?? "",
        );
        if (!startUrl.startsWith("moz-extension://")) await new Promise((r) => setTimeout(r, 2000));
      }
      // On a fresh profile the HUD opens its welcome page by itself
      // (runtime.onInstalled, reason "install"); required when the start
      // page is expected.
      await new Promise((r) => setTimeout(r, 1500));
      const tabs = (
        await m.send("WebDriver:ExecuteScript", {
          script: "return [...gBrowser.tabs].map((t) => t.linkedBrowser.currentURI.spec);",
          args: [],
        })
      ).value;
      results.welcomeAuto = Array.isArray(tabs) && tabs.some((u) => String(u).includes("/pages/welcome.html"));
      console.log(`browser-e2e: open tabs ${JSON.stringify(tabs)}; welcome opened by itself: ${results.welcomeAuto}`);
      await m.send("Marionette:SetContext", { value: "content" });
    } catch (err) {
      chrome = false;
      console.log(`browser-e2e: chrome context unavailable (${err.message.trim()}); using the fixed HUD UUID`);
      await m.send("Marionette:SetContext", { value: "content" }).catch(() => {});
      startUrl = `moz-extension://${HUD_UUID}/pages/start.html`;
    }
    if (startUrl) await m.send("WebDriver:Navigate", { url: startUrl }).catch(() => {});
    await new Promise((r) => setTimeout(r, 1500));
    let title = "";
    try {
      title = (await m.send("WebDriver:GetTitle")).value;
    } catch (err) {
      if (!chrome) throw err;
      // Privileged page: read the title from the browser chrome instead.
      await m.send("Marionette:SetContext", { value: "chrome" });
      title = (await m.send("WebDriver:ExecuteScript", { script: "return gBrowser.selectedBrowser.contentTitle;", args: [] })).value;
      await m.send("Marionette:SetContext", { value: "content" });
    }
    results.startPage = startUrl.startsWith("moz-extension://") && startUrl.includes("/pages/start.html") && title === "OxideFox";
    console.log(`browser-e2e: new tab → ${startUrl || "(default)"} ("${title}")`);
    if (partA) await shot("01-start-page");
    mark("start page");
    // Page script helper: returns null when the page refuses inspection.
    const run = async (script) => {
      try {
        return (await m.send("WebDriver:ExecuteScript", { script, args: [] })).value;
      } catch (err) {
        console.log(`browser-e2e: script refused (${err.message.trim()})`);
        return null;
      }
    };
    // Regression guard: an element marked `hidden` must never be visible
    // (a component `display` rule once showed an empty update pill).
    const strayHidden = 'return [...document.querySelectorAll("[hidden]")].filter((e) => getComputedStyle(e).display !== "none").map((e) => e.id || e.className)';
    const stray = await run(strayHidden);
    if (Array.isArray(stray) && stray.length > 0) {
      results.hiddenOk = false;
      console.error(`browser-e2e: hidden elements are visible on the start page: ${stray.join(", ")}`);
    }
    // The Customize panel with a background preset, then back to the defaults.
    const opened = partA
      ? await run(
          'document.getElementById("customize").click(); document.querySelector(".swatch-aurora")?.click(); return document.getElementById("look").open && document.documentElement.classList.contains("custom-bg");',
        )
      : false;
    if (opened) {
      results.panels.push("customize");
      await shot("05-customize");
      await run('document.getElementById("look-reset").click(); document.getElementById("look").close(); return true;');
    }
    if (partA && startUrl.startsWith("moz-extension://")) {
      await m.send("WebDriver:Navigate", { url: startUrl.replace(/pages\/start\.html.*/, "pages/settings.html") });
      // The page fills in as the launcher answers: wait (up to 12 s) for its
      // last sections instead of a fixed 2 s, which a slow runner missed.
      for (let waited = 0; waited < 12000; waited += 500) {
        await new Promise((r) => setTimeout(r, 500));
        const ready = await m.send("WebDriver:ExecuteScript", { script: 'return !!document.getElementById("backups") && document.querySelectorAll("#jump a").length > 3;', args: [] }).catch(() => null);
        if (ready?.value === true && waited >= 1500) break;
      }
      let rows = 0;
      try {
        rows = (await m.send("WebDriver:ExecuteScript", { script: "return document.querySelectorAll('.row').length", args: [] })).value;
      } catch (err) {
        console.log(`browser-e2e: could not inspect the settings page (${err.message.trim()})`);
      }
      results.settings = rows >= 10;
      console.log(`browser-e2e: settings page shows ${rows} settings`);
      await shot("02-settings");
      const extras = await run(
        'window.scrollTo(0, document.body.scrollHeight); return { backups: !!document.getElementById("backups"), update: !!document.getElementById("update-now"), defaultBrowser: !!document.getElementById("make-default"), profiles: !!document.getElementById("profile-name"), jump: document.querySelectorAll("#jump a").length > 3 };',
      );
      if (extras) {
        for (const [name, present] of Object.entries(extras)) if (present) results.panels.push(name);
        console.log(`browser-e2e: settings extras ${JSON.stringify(extras)}`);
        await shot("06-settings-system");
      }
      // W05: the same page in the light theme, then in a contrast theme
      // (what Windows' high contrast gives; ui.useAccessibilityTheme is
      // Gecko's own switch for it), as screenshots in the tour's artifact.
      await run('document.documentElement.dataset.theme = "light"; window.scrollTo(0, 0); return true;');
      await shot("11-settings-light");
      const accessibilityTheme = async (on) => {
        try {
          await m.send("Marionette:SetContext", { value: "chrome" });
          await m.send("WebDriver:ExecuteScript", { script: on ? 'Services.prefs.setIntPref("ui.useAccessibilityTheme", 1); return true;' : 'Services.prefs.clearUserPref("ui.useAccessibilityTheme"); return true;', args: [] });
        } catch (err) {
          console.log(`browser-e2e: contrast theme switch refused (${err.message.trim()})`);
        } finally {
          await m.send("Marionette:SetContext", { value: "content" }).catch(() => {});
        }
      };
      await accessibilityTheme(true);
      await new Promise((r) => setTimeout(r, 1000));
      results.forcedColors = (await run('return matchMedia("(forced-colors: active)").matches;')) === true;
      console.log(`browser-e2e: contrast theme (forced colours) ${results.forcedColors ? "active" : "not active"} on the settings page`);
      if (results.forcedColors) await shot("12-settings-forced-colors");
      await accessibilityTheme(false);
      // The first-run welcome page, with the launcher's choices.
      await m.send("WebDriver:Navigate", { url: startUrl.replace(/pages\/start\.html.*/, "pages/welcome.html") }).catch(() => {});
      await new Promise((r) => setTimeout(r, 2000));
      const welcome = await run('return { look: !document.getElementById("look-card").hidden, search: !document.getElementById("search-card").hidden, engines: document.querySelectorAll("#engines button").length };');
      console.log(`browser-e2e: welcome page ${JSON.stringify(welcome)}`);
      if (welcome?.look && welcome.engines > 0) results.panels.push("welcome");
      await shot("07-welcome");
      // The page shown once after an update to a new feature release.
      await m.send("WebDriver:Navigate", { url: startUrl.replace(/pages\/start\.html.*/, "pages/whats-new.html?from=0.3.0") }).catch(() => {});
      await new Promise((r) => setTimeout(r, 1000));
      const news = await run('return document.querySelectorAll("#notes .news li").length;');
      // m01 profile: the capture path (distillElement) inside a 120 Hz
      // requestAnimationFrame loop, in the real engine. One capture per
      // frame on a synthetic page of 400 elements; the budget is 8.3 ms.
      try {
        const { value } = await m.send("WebDriver:ExecuteAsyncScript", {
          script: RAF_PROFILE,
          args: [],
          scriptTimeout: 30000,
        });
        results.rafCapture = value;
        console.log(`browser-e2e: m01 capture under a RAF loop ${JSON.stringify(value)}`);
      } catch (err) {
        console.log(`browser-e2e: m01 RAF profile unavailable (${err.message.trim()})`);
      }
      console.log(`browser-e2e: what's new page lists ${news} items`);
      if (news > 0) results.panels.push("whatsNew");
      await shot("08-whats-new");
      mark("part a");
    }
    if (partE && startUrl.startsWith("moz-extension://")) {
      // OxideFox Search: every source asked from the real engine (the
      // runner's network), one merged list; then `!all` typed as an engine
      // search must land on the same page.
      // Its requests carry no cookie and no referrer: Wikipedia is visited
      // first (it sets a cookie), then the browser records the headers of
      // every request the HUD's pages send during the search.
      let headersWatched = false;
      if (chrome) {
        await m.send("WebDriver:Navigate", { url: "https://en.wikipedia.org/wiki/Rust_(programming_language)" }).catch(() => {});
        await new Promise((r) => setTimeout(r, 2000));
        try {
          await m.send("Marionette:SetContext", { value: "chrome" });
          await m.send("WebDriver:ExecuteScript", {
            script: `const seen = [];
              const observer = { observe(subject) {
                try {
                  const ch = subject.QueryInterface(Ci.nsIHttpChannel);
                  if (ch.loadInfo?.loadingPrincipal?.addonId !== "oxidefox@oxidefox.dev") return;
                  // The web only: not the HUD talking to its own daemon.
                  if (/^(127\\.0\\.0\\.1|localhost|::1)$/.test(ch.URI.host)) return;
                  const has = (name) => { try { return Boolean(ch.getRequestHeader(name)); } catch { return false; } };
                  seen.push({ host: ch.URI.host, cookie: has("Cookie"), referer: has("Referer") });
                } catch {}
              } };
              Services.obs.addObserver(observer, "http-on-modify-request");
              window.oxideFoxHeaders = { seen, observer };
              return true;`,
            args: [],
          });
          headersWatched = true;
        } catch (err) {
          console.log(`browser-e2e: search headers not watched (${err.message.trim()})`);
        }
        await m.send("Marionette:SetContext", { value: "content" }).catch(() => {});
      }
      await m.send("WebDriver:Navigate", { url: startUrl.replace(/pages\/start\.html.*/, "pages/search.html?q=rust%20async%20runtime") }).catch(() => {});
      // Until every source asked has answered (8 s at most).
      for (let waited = 0; waited < 8000; waited += 500) {
        await new Promise((r) => setTimeout(r, 500));
        const pending = await run('const s = [...document.querySelectorAll(".state")].filter((e) => e.dataset.state && e.dataset.state !== "idle"); return s.length > 0 && s.every((e) => !/^(loading|pending|asking)$/.test(e.dataset.state)) && document.querySelectorAll("#results .result").length > 0 ? 0 : 1;');
        if (pending === 0 && waited >= 1500) break;
      }
      if (headersWatched) {
        try {
          await m.send("Marionette:SetContext", { value: "chrome" });
          const { value } = await m.send("WebDriver:ExecuteScript", {
            script: `const w = window.oxideFoxHeaders;
              Services.obs.removeObserver(w.observer, "http-on-modify-request");
              const wikiCookies = Services.cookies.getCookiesFromHost("en.wikipedia.org", {}).length + Services.cookies.getCookiesFromHost(".wikipedia.org", {}).length;
              return { requests: w.seen.length, hosts: [...new Set(w.seen.map((r) => r.host))], withCookie: w.seen.filter((r) => r.cookie).map((r) => r.host), withReferer: w.seen.filter((r) => r.referer).map((r) => r.host), wikiCookies };`,
            args: [],
          });
          results.searchHeaders = value;
          console.log(`browser-e2e: search requests and their headers ${JSON.stringify(value)}`);
        } catch (err) {
          console.log(`browser-e2e: search headers unreadable (${err.message.trim()})`);
        }
        await m.send("Marionette:SetContext", { value: "content" }).catch(() => {});
      }
      const search = await run('return { results: document.querySelectorAll("#results .result").length, mine: document.querySelectorAll("#mine .result").length, sources: Object.fromEntries([...document.querySelectorAll(".state")].map((s) => [s.dataset.source, s.dataset.state + " " + s.textContent])), agree: document.querySelectorAll("#results .from.agree").length };');
      console.log(`browser-e2e: search page ${JSON.stringify(search)}`);
      if (search?.results > 0) results.panels.push("search");
      await shot("09-search");
      // An instant answer, computed in the page (nothing sent for it).
      await m.send("WebDriver:Navigate", { url: startUrl.replace(/pages\/start\.html.*/, "pages/search.html?q=10%20km%20in%20mi") }).catch(() => {});
      await new Promise((r) => setTimeout(r, 1500));
      const instant = await run('const el = document.getElementById("instant"); return el && !el.hidden ? document.getElementById("instant-text").textContent : null;');
      console.log(`browser-e2e: instant answer ${JSON.stringify(instant)}`);
      if (/6[.,]213712/.test(String(instant))) results.panels.push("instant");
      await m.send("WebDriver:Navigate", { url: "https://duckduckgo.com/?q=rust+async+%21all" }).catch(() => {});
      await new Promise((r) => setTimeout(r, 2500));
      const landed = await run("return location.href;");
      console.log(`browser-e2e: "!all" in the address bar lands on ${String(landed).replace(/^moz-extension:\/\/[^/]+/, "moz-extension://…")}`);
      mark("part e");
    }
    if (partB && startUrl.startsWith("moz-extension://")) {
      // Accessibility audit of every OxideFox page in the real engine.
      results.a11y = {};
      for (const page of ["pages/start.html", "pages/settings.html", "pages/welcome.html", "pages/whats-new.html?from=0.3.0", "pages/help.html", "pages/search.html?q=a11y", "pages/api.html", "sidebar/sidebar.html"]) {
        await m.send("WebDriver:Navigate", { url: startUrl.replace(/pages\/start\.html.*/, page) }).catch(() => {});
        // The pages name their controls once their settings are read (the
        // language): audited again for up to 4 s before a problem counts.
        let problems = null;
        for (let tries = 0; tries < 6; tries += 1) {
          await new Promise((r) => setTimeout(r, 700));
          problems = await run(A11Y_AUDIT);
          if (!Array.isArray(problems) || problems.length === 0) break;
        }
        if (Array.isArray(problems)) results.a11y[page.split("?")[0]] = problems;
      }
      console.log(`browser-e2e: accessibility audit ${JSON.stringify(results.a11y)}`);
      // API sandbox: a real request from the page, through the background,
      // the daemon and curl, to the daemon's own liveness probe.
      if (daemon) {
        results.apiSandboxTried = true;
        await m.send("WebDriver:Navigate", { url: startUrl.replace(/pages\/start\.html.*/, "pages/api.html") }).catch(() => {});
        await new Promise((r) => setTimeout(r, 1200));
        await run(`document.getElementById("url").value = "http://127.0.0.1:${daemon}/health"; document.getElementById("send").click(); return true;`);
        let sandbox = null;
        for (let i = 0; i < 20 && !/^200\b/.test(String(sandbox?.status ?? "")); i++) {
          await new Promise((r) => setTimeout(r, 500));
          sandbox = await run('const s = document.getElementById("status"); return { status: s.hidden ? "" : s.textContent, error: document.getElementById("error").textContent, history: document.querySelectorAll("#history li").length };');
        }
        console.log(`browser-e2e: API sandbox ${JSON.stringify(sandbox)}`);
        if (/^200\b/.test(String(sandbox?.status ?? "")) && sandbox.history > 0) results.panels.push("apiSandbox");
        await shot("10-api-sandbox");
      }
      await m.send("WebDriver:Navigate", { url: startUrl.replace(/pages\/start\.html.*/, "pages/settings.html") }).catch(() => {});
      await new Promise((r) => setTimeout(r, 1500));
      const strayInSettings = await run(strayHidden);
      if (Array.isArray(strayInSettings) && strayInSettings.length > 0) {
        results.hiddenOk = false;
        console.error(`browser-e2e: hidden elements are visible on the settings page: ${strayInSettings.join(", ")}`);
      }
    }
    if (!partB && !partC && !partD && !partE) return results;
    mark("audit and sandbox");
    if (partB) {
      await m.send("WebDriver:Navigate", { url: "https://example.org/" }).catch(() => {});
      await shot("03-web-page");
      // Global Privacy Control, as a web page sees it.
      results.gpcPage = await run("return navigator.globalPrivacyControl === true;");
    }
    if (partE && daemon) {
      try {
        results.agent = await agentProbe(m, daemon);
        console.log(`browser-e2e: agent on a real tab ${JSON.stringify(results.agent)}`);
        if (process.env.GITHUB_ACTIONS) console.log(`::notice title=Agent on a real tab (real engine)::${JSON.stringify(results.agent).slice(0, 1500).replace(/[\r\n%]/g, " ")}`);
      } catch (err) {
        console.log(`browser-e2e: agent probe unavailable (${err.message.trim()})`);
      }
      // S03 (seen passing on CI at 6613cf1): an outside program's act call
      // waits for the user's window; refusing it there answers -32018.
      const confirm = await confirmProbe(m, daemon).catch((err) => ({ ok: false, error: err.message.trim().slice(0, 120) }));
      results.confirm = confirm;
      console.log(`browser-e2e: outside program confirmation ${JSON.stringify(confirm)}`);
      if (process.env.GITHUB_ACTIONS) console.log(`::notice title=Outside program confirmation (real engine)::${JSON.stringify(confirm).replace(/[\r\n%]/g, " ")}`);
    }
    // The macro recorder, record then replay (informational).
    if (partC) results.macro = await macroProbe(m, startUrl).catch((err) => ({ ok: false, error: err.message }));
    if (partC) console.log(`browser-e2e: macro recorder ${JSON.stringify(results.macro)}`);
    if (partC && process.env.GITHUB_ACTIONS) console.log(`::notice title=Macro recorder (real engine)::${JSON.stringify(results.macro).replace(/[\r\n%]/g, " ")}`);
    if (results.macro?.ok) results.panels.push("macros");
    if (results.macro?.formOk) results.panels.push("formSteps");
    if (results.macro?.askTabsOk) results.panels.push("askTabs");
    if (partD) results.pages = await pagesProbe(m, startUrl).catch((err) => ({ error: err.message }));
    if (partD) console.log(`browser-e2e: tool pages ${JSON.stringify(results.pages)}`);
    if (partD && process.env.GITHUB_ACTIONS) console.log(`::notice title=Tool pages (real engine)::${JSON.stringify(results.pages).replace(/[\r\n%]/g, " ")}`);
    if (results.pages?.jsonDiffOk) results.panels.push("jsonDiff");
    if (results.pages?.snippetOk) results.panels.push("snippets");
    if (results.pages?.annotateOk) results.panels.push("annotate");
    if (results.pages?.deviceOk) results.panels.push("device");
    if (partD && chrome && process.platform === "win32") {
      // A download keeps where it came from (Windows' Mark of the Web), so
      // Windows warns before a downloaded program runs.
      await m.send("Marionette:SetContext", { value: "chrome" });
      results.downloadZone = await m.send("WebDriver:ExecuteScript", { script: DOWNLOAD_ZONE, args: [] }).then((r) => r.value, (err) => ({ error: String(err?.message ?? err).split("\n")[0] }));
      await m.send("Marionette:SetContext", { value: "content" });
      console.log(`browser-e2e: downloaded .exe zone ${JSON.stringify(results.downloadZone)}`);
    }
    if (partB && chrome) {
      // The protection prefs the profile was written with, as Gecko read them.
      await m.send("Marionette:SetContext", { value: "chrome" });
      results.prefs = await run(PROTECTION_PREFS);
      await m.send("Marionette:SetContext", { value: "content" });
    }
    if (partB) console.log(`browser-e2e: navigator.globalPrivacyControl ${results.gpcPage}; protection prefs ${JSON.stringify(results.prefs ?? null)}`);
    if (partB && chrome) {
      await m.send("Marionette:SetContext", { value: "chrome" });
      await shot("04-browser-window");
    }
  } finally {
    m.close();
  }
  return results;
}

/**
 * Chrome script: the CPU time (ns) used so far by every Gecko process and
 * each of its threads, keyed "pid|kind" and "pid|kind|thread|tid"; kind is
 * "main", or the content type and its site ("webIsolated=https://…").
 */
const PROC_CPU = `
return ChromeUtils.requestProcInfo().then((info) => {
  const out = { processes: {}, threads: {} };
  const add = (p, kind) => {
    out.processes[p.pid + "|" + kind] = Number(p.cpuTime) || 0;
    for (const t of p.threads ?? []) out.threads[p.pid + "|" + kind + "|" + (t.name || "?") + "|" + t.tid] = Number(t.cpuTime) || 0;
  };
  add(info, "main");
  for (const c of info.children ?? []) add(c, String(c.type) + (c.origin ? "=" + c.origin : ""));
  return out;
});
`;

/**
 * Chrome script (Windows): download a web page under a program's name
 * (never run) through Gecko's own download code, then read the
 * `Zone.Identifier` stream Gecko writes next to it: what makes Windows
 * (SmartScreen, the Attachment Manager) warn before a downloaded `.exe`,
 * `.msi`, `.bat` or `.ps1` opens.
 */
const DOWNLOAD_ZONE = `
return (async () => {
  const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
  const target = PathUtils.join(PathUtils.tempDir, "oxidefox-zone-check.exe");
  await IOUtils.remove(target, { ignoreAbsent: true });
  try {
    const download = await Downloads.createDownload({ source: { url: "https://example.org/" }, target });
    await download.start();
  } catch (err) {
    return { downloaded: false, error: String(err?.message ?? err).slice(0, 200) };
  }
  let zone = null;
  try {
    zone = (await IOUtils.readUTF8(target + ":Zone.Identifier")).trim();
  } catch (err) {
    zone = "unreadable: " + String(err?.message ?? err).slice(0, 120);
  }
  await IOUtils.remove(target, { ignoreAbsent: true });
  return { downloaded: true, zone };
})();
`;

/** Chrome script: what the engine itself reports (prefs, sandbox, graphics, policies). */
const ENGINE_FACTS = `
const done = arguments[arguments.length - 1];
(async () => {
  const p = Services.prefs;
  const read = (name) => {
    switch (p.getPrefType(name)) {
      case p.PREF_BOOL: return p.getBoolPref(name);
      case p.PREF_INT: return p.getIntPref(name);
      case p.PREF_STRING: return p.getStringPref(name);
      default: return null;
    }
  };
  const out = { prefs: {} };
  for (const name of ["taskbar.grouping.useprofile", "signon.management.page.breach-alerts.enabled", "signon.management.page.vulnerable-passwords.enabled", "browser.urlbar.quickactions.enabled", "privacy.fingerprintingProtection.overrides", "media.hardwaremediakeys.enabled", "widget.windows.mica", "identity.fxaccounts.enabled", "security.sandbox.content.level", "network.http.http3.enable", "security.tls.enable_kyber", "network.dns.echconfig.enabled", "oxidefox.https_exceptions", "oxidefox.autoconfig", "browser.tabs.hoverPreview.enabled", "browser.tabs.hoverPreview.showThumbnails", "sidebar.verticalTabs", "image.animation_mode", "dom.security.https_only_mode", "dom.security.https_first", "dom.security.https_only_mode_send_http_background_request"]) out.prefs[name] = read(name);
  const perms = Services.perms;
  const principal = (url) => Services.scriptSecurityManager.createContentPrincipal(Services.io.newURI(url), {});
  out.httpsException = perms.testPermissionFromPrincipal(principal("http://${E2E_HTTP_HOST}"), "https-only-load-insecure");
  out.httpsOther = perms.testPermissionFromPrincipal(principal("http://not-listed.test"), "https-only-load-insecure");
  // K03: the content sandbox level as the engine set it, and nobody else.
  out.sandboxDefault = p.getDefaultBranch("").getPrefType("security.sandbox.content.level") ? p.getDefaultBranch("").getIntPref("security.sandbox.content.level") : null;
  out.sandboxUserSet = p.prefHasUserValue("security.sandbox.content.level");
  // E02c: Firefox's thumbnail helper kept from starting with the trimmer.
  out.thumbnailsHelper = [...Services.catMan.enumerateCategory("browser-window-idle-tasks")].some((e) => /\\/BrowserThumbnails\\.sys\\.mjs$/.test(e.entry));
  out.thumbnailsHelperOff = read("oxidefox.thumbnails_helper_off");
  try {
    const { Troubleshoot } = ChromeUtils.importESModule("resource://gre/modules/Troubleshoot.sys.mjs");
    const snap = await Troubleshoot.snapshot();
    out.sandbox = snap.sandbox ? { contentLevel: snap.sandbox.effectiveContentSandboxLevel ?? null, seccomp: snap.sandbox.hasSeccompBPF ?? null, userNamespaces: snap.sandbox.hasUserNamespaces ?? null } : null;
    out.graphics = snap.graphics ? { compositor: snap.graphics.windowLayerManagerType ?? null, webgl: snap.graphics.webgl1Renderer ?? null, gpu: (snap.graphics.adapterDescription ?? "") || null } : null;
  } catch (error) {
    out.troubleshoot = String(error);
  }
  try {
    const active = Services.policies.getActivePolicies();
    const ublock = active?.["3rdparty"]?.Extensions?.["uBlock0@raymondhill.net"];
    out.ublockPolicy = ublock ? { lists: ublock.toOverwrite?.filterLists ?? null } : null;
  } catch (error) {
    out.ublockPolicy = String(error);
  }
  return out;
})().then(done, (e) => done({ error: String(e) }));
`;

/**
 * Copy a fake password the way about:logins does and check that the
 * clipboard guard (AutoConfig window actor) empties the clipboard.
 * @param {Marionette} m
 * @param {(script: string, asyncScript?: boolean) => Promise<unknown>} chrome
 * @returns {Promise<object>}
 */
async function clipboardGuardCheck(m, chrome) {
  const secret = `oxidefox-e2e-${Date.now()}`;
  const installed = await chrome('return Services.prefs.getDefaultBranch("").getBoolPref("oxidefox.clipboard.guard", false);');
  if (!installed) return { installed };
  const read = `try {
      const t = Cc["@mozilla.org/widget/transferable;1"].createInstance(Ci.nsITransferable);
      t.init(null);
      t.addDataFlavor("text/plain");
      Services.clipboard.getData(t, Ci.nsIClipboard.kGlobalClipboard);
      const data = {};
      t.getTransferData("text/plain", data);
      return data.value.QueryInterface(Ci.nsISupportsString).data;
    } catch (err) {
      return "";
    }`;
  await chrome(`Services.prefs.setIntPref("oxidefox.clipboard.clear_secs", 2);
    Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(${JSON.stringify(secret)});
    return true;`);
  const { handle } = await m.send("WebDriver:NewWindow", { type: "tab" });
  await m.send("WebDriver:SwitchToWindow", { handle, focus: true });
  await m.send("WebDriver:Navigate", { url: "about:logins" });
  await m.send("WebDriver:ExecuteScript", {
    script: `document.dispatchEvent(new CustomEvent("AboutLoginsCopyLoginDetail", { bubbles: true, detail: ${JSON.stringify(secret)} })); return true;`,
    args: [],
  });
  const before = await chrome(read);
  await new Promise((r) => setTimeout(r, 4500));
  const after = await chrome(read);
  const clears = await chrome('return Services.prefs.getDefaultBranch("").getIntPref("oxidefox.clipboard.clears", -1);');
  await chrome('Services.prefs.clearUserPref("oxidefox.clipboard.clear_secs"); return true;');
  await m.send("WebDriver:CloseWindow", {}).catch(() => {});
  const handles = await m.send("WebDriver:GetWindowHandles", {}).catch(() => null);
  const first = Array.isArray(handles) ? handles[0] : handles?.value?.[0];
  if (first) await m.send("WebDriver:SwitchToWindow", { handle: first, focus: true }).catch(() => {});
  return { installed, secret, copied: before === secret, after, cleared: after !== secret, clears };
}

/**
 * --site-check: every popular site in a tab of its own, probed, then closed
 * (a hundred sites at once would measure memory, not breakage).
 * @param {Marionette} m
 * @param {string} label
 * @returns {Promise<Record<string, number>>} the verdicts counted
 */
async function checkSites(m, label) {
  // 15 s per page at most: a page still loading then but already drawn
  // counts as working (siteVerdict), one that shows nothing as blank.
  await m.send("WebDriver:SetTimeouts", { pageLoad: 15000, script: 10000 }).catch(() => {});
  const counts = { ok: 0, blank: 0, error: 0, wall: 0 };
  for (const url of shardSites) {
    const { handle } = await m.send("WebDriver:NewWindow", { type: "tab" });
    await m.send("WebDriver:SwitchToWindow", { handle, focus: true });
    const t0 = Date.now();
    let error = "";
    await m.send("WebDriver:Navigate", { url }).catch((err) => (error = String(err?.message ?? err).trim().split("\n")[0].slice(0, 160)));
    // Let late scripts draw the page (and a broken one stay blank).
    await new Promise((r) => setTimeout(r, 2500));
    const probe = await m
      .send("WebDriver:ExecuteScript", { script: SITE_PROBE, args: [] })
      .then((r) => r?.value ?? null)
      .catch(() => null);
    const verdict = siteVerdict(probe, error);
    counts[verdict] += 1;
    console.log(`browser-e2e: site-check ${label} ${url} ${JSON.stringify({ verdict, ms: Date.now() - t0, error: error || undefined, probe })}`);
    await m.send("WebDriver:CloseWindow", {}).catch(() => {});
    const handles = await m.send("WebDriver:GetWindowHandles", {}).catch(() => null);
    const first = Array.isArray(handles) ? handles[0] : handles?.value?.[0];
    if (first) await m.send("WebDriver:SwitchToWindow", { handle: first, focus: true }).catch(() => {});
  }
  console.log(`browser-e2e: site-check ${label} done ${JSON.stringify(counts)}`);
  return counts;
}

/**
 * Chrome script (async): the tab preview opened on the current tab shows its
 * memory line (engine script). Without the line, it says why: the panel's
 * state, the engine script's own reason (`oxidefox.tab_memory.last`), the
 * tab's processes and whether Gecko reports a memory figure for them.
 */
const TAB_MEMORY_CHECK = `
  const resolve = arguments[arguments.length - 1];
  const d = Services.prefs.getDefaultBranch("");
  const panel = document.getElementById("tab-preview-panel");
  const installed = d.getBoolPref("oxidefox.tab_memory", false);
  if (!panel || !installed) return resolve({ installed, panel: Boolean(panel) });
  // A web page in a tab of its own (a blank tab is a page of the browser,
  // with no content process), once its process is there.
  const tab = gBrowser.addTrustedTab("https://example.com/", { inBackground: false });
  const t0 = Date.now();
  let opened = 0;
  const look = async () => {
    if (!opened) {
      const ready = gBrowser.getTabPids(tab).length > 0 && !tab.hasAttribute("busy");
      if (!ready && Date.now() - t0 < 15000) return setTimeout(look, 250);
      opened = Date.now();
      panel.openPopup(tab, "bottomleft topleft");
    }
    const line = panel.querySelector(".oxidefox-tab-memory")?.textContent ?? null;
    if (/^(Memory|Mémoire)/.test(line ?? "") || Date.now() - opened > 8000) {
      const out = { installed, line, shown: d.getIntPref("oxidefox.tab_memory.shown", 0), last: d.getStringPref("oxidefox.tab_memory.last", "?"), state: panel.state };
      if (!line) {
        try {
          out.url = String(tab.linkedBrowser?.currentURI?.spec ?? "").slice(0, 80);
          out.anchor = panel.anchorNode?.localName ?? null;
          out.pids = gBrowser.getTabPids(tab);
          const info = await ChromeUtils.requestProcInfo();
          out.children = info.children.length;
          out.memory = info.children.filter((c) => out.pids.includes(c.pid)).map((c) => [c.pid, c.memory]);
        } catch (error) {
          out.error = String(error);
        }
      }
      panel.hidePopup();
      gBrowser.removeTab(tab);
      resolve(out);
    } else setTimeout(look, 200);
  };
  look();
`;

/**
 * Chrome script (async): open a bank's page as a typed address would, then
 * look for it in a container named Bank (or Banque) for up to 10 s.
 */
const BANK_CONTAINER_CHECK = `
  const resolve = arguments[arguments.length - 1];
  // Gecko moved the module to moz-src:/// (MOZ_SRC_FILES); older engines
  // still have it under resource://gre/modules/.
  const load = (url) => {
    try {
      return ChromeUtils.importESModule(url).ContextualIdentityService;
    } catch {
      return null;
    }
  };
  const ContextualIdentityService =
    load("moz-src:///toolkit/components/contextualidentity/ContextualIdentityService.sys.mjs") ?? load("resource://gre/modules/ContextualIdentityService.sys.mjs");
  if (!ContextualIdentityService) return resolve({ error: "ContextualIdentityService not found" });
  const before = gBrowser.tabs.length;
  gBrowser.addTrustedTab("https://www.labanquepostale.fr/", { inBackground: false });
  const t0 = Date.now();
  const look = () => {
    const names = ContextualIdentityService.getPublicIdentities().filter((i) => i.name).map((i) => [i.userContextId, i.name]);
    const bank = names.find(([, name]) => name === "Bank" || name === "Banque");
    const tab = bank && gBrowser.tabs.find((t) => t.userContextId === bank[0]);
    if (tab || Date.now() - t0 > 10000) {
      const result = { isolated: Boolean(tab), container: bank ? bank[1] : null, containers: names.map(([, n]) => n), tabs: [before, gBrowser.tabs.length] };
      if (tab) gBrowser.removeTab(tab);
      for (const t of [...gBrowser.tabs]) if (t.linkedBrowser.currentURI?.spec?.includes("labanquepostale")) gBrowser.removeTab(t);
      resolve(result);
    } else setTimeout(look, 250);
  };
  look();
`;

/** Chrome script: the engine script's toolbar work and the remote-change locks. */
const ENGINE_SCRIPT_CHECK = `
const done = arguments[arguments.length - 1];
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const d = Services.prefs.getDefaultBranch("");
  const out = {
    rolloutsAllowedByPolicy: Services.policies.isAllowed("NimbusRollouts"),
    rolloutsPref: Services.prefs.getBoolPref("nimbus.rollouts.enabled", true),
    lnaBlockTrackers: Services.prefs.getBoolPref("network.lna.block_trackers", false),
    firefoxView: CustomizableUI.getPlacementOfWidget("firefox-view-button"),
    // Firefox's own AI features (AIControls policy): blocked, translations kept.
    aiDefault: d.getStringPref("browser.ai.control.default", ""),
    aiChatbot: d.getStringPref("browser.ai.control.sidebarChatbot", ""),
    aiChatEnabled: d.getBoolPref("browser.ml.chat.enabled", true),
    aiTranslations: d.getStringPref("browser.ai.control.translations", ""),
  };
  // Separate search bar: oxidefox.search_bar on, then off again.
  out.searchBefore = CustomizableUI.getPlacementOfWidget("search-container");
  Services.prefs.setBoolPref("oxidefox.search_bar", true);
  await sleep(400);
  out.searchShown = CustomizableUI.getPlacementOfWidget("search-container");
  out.urlbar = CustomizableUI.getPlacementOfWidget("urlbar-container");
  Services.prefs.setBoolPref("oxidefox.search_bar", false);
  await sleep(400);
  out.searchAfter = CustomizableUI.getPlacementOfWidget("search-container");
  Services.prefs.clearUserPref("oxidefox.search_bar");
  // Background trim: the window loses focus (as when another program comes
  // to the front), background_secs is 1 s here.
  out.trimsBefore = d.getIntPref("oxidefox.memory.trims", -1);
  out.requestsBefore = d.getIntPref("oxidefox.memory.background_requests", -1);
  Services.prefs.setIntPref("oxidefox.memory.background_secs", 1);
  window.dispatchEvent(new Event("deactivate"));
  await sleep(2500);
  out.requestsAfter = d.getIntPref("oxidefox.memory.background_requests", -1);
  out.trimsAfter = d.getIntPref("oxidefox.memory.trims", -1);
  out.lastTrim = d.getStringPref("oxidefox.memory.last_trim", "");
  window.dispatchEvent(new Event("activate"));
  Services.prefs.clearUserPref("oxidefox.memory.background_secs");
  return out;
})().then(done, (e) => done({ error: String(e) }));
`;

/**
 * What {@link ENGINE_SCRIPT_CHECK} found wrong.
 * @param {Record<string, any> | null | undefined} r
 * @returns {string[]}
 */
function engineScriptProblems(r) {
  if (!r || r.error) return [`engine script check failed: ${r?.error ?? "no answer"}`];
  const problems = [];
  if (r.rolloutsAllowedByPolicy !== false) problems.push("Mozilla's remote rollouts are not blocked by policy (DisableRemoteImprovements)");
  if (r.rolloutsPref !== false) problems.push("nimbus.rollouts.enabled is not false");
  if (r.aiDefault !== "blocked" || r.aiChatbot !== "blocked" || r.aiChatEnabled !== false) problems.push(`Firefox's AI features are not blocked by the AIControls policy (default ${r.aiDefault}, chatbot ${r.aiChatbot}, chat ${r.aiChatEnabled})`);
  if (r.firefoxView) problems.push(`the Firefox View button is still in the toolbar (${JSON.stringify(r.firefoxView)})`);
  if (r.aiTranslations !== "available") problems.push(`local page translation should stay available (${r.aiTranslations})`);
  if (r.lnaBlockTrackers !== true) problems.push("trackers may reach the local network (network.lna.block_trackers is not true)");
  if (r.searchShown?.area !== "nav-bar") problems.push(`oxidefox.search_bar did not put the search box in the toolbar (${JSON.stringify(r.searchShown)})`);
  else if (r.urlbar?.area === "nav-bar" && r.searchShown.position !== r.urlbar.position + 1) problems.push("the search box is not right of the address bar");
  if (r.searchAfter) problems.push("the search box stayed after oxidefox.search_bar was turned off");
  if (r.requestsAfter !== r.requestsBefore + 1) problems.push(`no background trim was due after the window lost focus (${r.requestsBefore} -> ${r.requestsAfter})`);
  else if (r.trimsBefore === 0 && (r.trimsAfter !== 1 || r.lastTrim !== "background")) problems.push(`the background trim did not run (${r.trimsAfter} passes, last ${r.lastTrim})`);
  return problems;
}

/**
 * Load a site with an expired certificate and an unknown host; report the
 * error pages Gecko shows and their wording in English and French.
 * @param {Marionette} m
 * @param {(script: string, asyncScript?: boolean) => Promise<unknown>} chrome
 * @returns {Promise<object>}
 */
async function errorPagesCheck(m, chrome) {
  const wording = await chrome(`
    const say = (locale) => {
      try {
        const l10n = new Localization(["toolkit/neterror/netError.ftl", "branding/brand.ftl"], true, undefined, [locale]);
        return {
          expired: l10n.formatValueSync("certerror-expired-cert-intro", { hostname: "expired.badssl.com" }),
          dns: l10n.formatValueSync("neterror-dns-not-found-title"),
        };
      } catch (err) {
        return { error: String(err.message ?? err) };
      }
    };
    return { en: say("en-US"), fr: say("fr") };`).catch((err) => ({ error: String(err.message ?? err) }));
  const visit = async (url) => {
    const { handle } = await m.send("WebDriver:NewWindow", { type: "tab" });
    await m.send("WebDriver:SwitchToWindow", { handle, focus: true });
    const navigation = await m.send("WebDriver:Navigate", { url }).then(() => "loaded", (err) => String(err.message ?? err).trim().slice(0, 120));
    await new Promise((r) => setTimeout(r, 1500));
    const page = await m
      .send("WebDriver:ExecuteScript", { script: "return { uri: document.documentURI.slice(0, 160), title: document.title };", args: [] })
      .then((r) => r.value, (err) => ({ error: String(err.message ?? err).slice(0, 120) }));
    await m.send("WebDriver:CloseWindow", {}).catch(() => {});
    const handles = await m.send("WebDriver:GetWindowHandles", {}).catch(() => null);
    const first = Array.isArray(handles) ? handles[0] : handles?.value?.[0];
    if (first) await m.send("WebDriver:SwitchToWindow", { handle: first, focus: true }).catch(() => {});
    return { navigation, ...page };
  };
  // The engine checks run with acceptInsecureCerts (local test server); a
  // session without it sees certificate errors as a user does.
  await m.send("WebDriver:DeleteSession", {});
  await m.send("WebDriver:NewSession", { capabilities: { alwaysMatch: { acceptInsecureCerts: false } } });
  let expired;
  let unknown;
  try {
    expired = await visit("https://expired.badssl.com/");
    unknown = await visit("http://oxidefox-e2e.invalid/");
  } finally {
    await m.send("WebDriver:DeleteSession", {}).catch(() => {});
    await m.send("WebDriver:NewSession", { capabilities: { alwaysMatch: { acceptInsecureCerts: true } } });
  }
  return {
    expired,
    unknown,
    expiredWarned: String(expired.uri ?? "").startsWith("about:certerror"),
    unknownExplained: String(unknown.uri ?? "").startsWith("about:neterror"),
    wording,
  };
}

/**
 * The checks of --engine-checks; returns the failures (an informational
 * line is printed for everything measured).
 * @param {number} port Marionette
 * @param {number} daemon daemon port
 * @param {number} pid launcher process (memory tree)
 * @returns {Promise<string[]>}
 */
async function runEngineChecks(port, daemon, pid) {
  const failures = [];
  const m = await Marionette.open(port, Date.now() + 60000);
  const chrome = async (script, asyncScript = false) => {
    await m.send("Marionette:SetContext", { value: "chrome" });
    try {
      return (await m.send(asyncScript ? "WebDriver:ExecuteAsyncScript" : "WebDriver:ExecuteScript", { script, args: [] })).value;
    } finally {
      await m.send("Marionette:SetContext", { value: "content" });
    }
  };
  try {
    await m.send("WebDriver:NewSession", { capabilities: { alwaysMatch: { acceptInsecureCerts: true } } });
    const facts = await chrome(ENGINE_FACTS, true);
    console.log(`browser-e2e: engine facts ${JSON.stringify(facts)}`);
    // Tab previews on hover (vertical tabs included): Gecko's own panel,
    // with a thumbnail except at Ultra-light.
    // Animated images play once from Saver up (memory lab rounds 22-24).
    if (facts?.prefs && (memoryLevel ?? "saver") !== "standard" && facts.prefs["image.animation_mode"] !== "once") failures.push(`animated images still loop at ${memoryLevel ?? "saver"} (${JSON.stringify(facts.prefs["image.animation_mode"])})`);
    // K03: Gecko's Windows content sandbox (9 in firefox.js on Mozilla's
    // main branch) is never lowered, by a default or by a user value.
    if (facts?.prefs && process.platform === "win32" && (facts.sandboxUserSet || !(facts.prefs["security.sandbox.content.level"] >= 8) || facts.sandboxDefault !== facts.prefs["security.sandbox.content.level"])) failures.push(`content sandbox ${JSON.stringify({ level: facts.prefs["security.sandbox.content.level"], default: facts.sandboxDefault, userSet: facts.sandboxUserSet })}, expected Gecko's own Windows level (8 or more)`);
    // E02c: no thumbnail helper (top-site lookups after each page load) when thumbnails are off.
    if (facts && (memoryLevel ?? "saver") !== "standard" && facts.thumbnailsHelper !== false) failures.push(`Firefox's thumbnail helper still starts at ${memoryLevel ?? "saver"} (${JSON.stringify({ helper: facts.thumbnailsHelper, off: facts.thumbnailsHelperOff })})`);
    if (facts?.prefs && facts.prefs["browser.tabs.hoverPreview.enabled"] !== true) failures.push(`tab previews on hover are off (${JSON.stringify(facts.prefs["browser.tabs.hoverPreview.enabled"])})`);
    // A web page must not drive the daemon: POST /rpc (CORS and no-cors),
    // a WebSocket, and the token-less line protocol never reach a method.
    // Each tries traps.push; none of them may land in traps.recent.
    if (daemon) {
      const site = await formSite();
      try {
        await m.send("WebDriver:Navigate", { url: `http://127.0.0.1:${site.port}/form` }).catch(() => {});
        const probe = `page-probe-${Date.now()}`;
        const tried = (
          await m
            .send("WebDriver:ExecuteAsyncScript", {
              script: `const done = arguments[arguments.length - 1];
(async () => {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "traps.push", params: { trap: { level: "error", message: "${probe}" } } });
  const url = "http://127.0.0.1:${daemon}/rpc";
  const out = {};
  try { out.cors = (await fetch(url, { method: "POST", body, headers: { "Content-Type": "text/plain" } })).status; } catch (e) { out.cors = "blocked"; }
  try { await fetch(url, { method: "POST", body, mode: "no-cors" }); out.noCors = "sent"; } catch (e) { out.noCors = "blocked"; }
  out.ws = await new Promise((resolve) => {
    let ws;
    try { ws = new WebSocket("ws://127.0.0.1:${daemon}/"); } catch (e) { resolve("blocked"); return; }
    const t = setTimeout(() => resolve("timeout"), 3000);
    ws.onopen = () => { ws.send(body); setTimeout(() => { clearTimeout(t); resolve("open"); }, 500); };
    ws.onerror = () => { clearTimeout(t); resolve("refused"); };
  });
  done(out);
})();`,
              args: [],
            })
            .catch((err) => ({ value: { error: String(err?.message ?? err).split("\n")[0] } }))
        ).value;
        await new Promise((r) => setTimeout(r, 800));
        const recent = await rpc(daemon, "traps.recent", {});
        const landed = JSON.stringify(recent ?? "").includes(probe);
        console.log(`browser-e2e: web page against the daemon ${JSON.stringify({ tried, landed, answered: Boolean(recent?.result) })}`);
        if (landed) failures.push(`a web page reached the daemon's methods (${JSON.stringify(tried)})`);
        if (!recent?.result) failures.push(`the daemon did not answer the test's own token-bearing call (${JSON.stringify(recent)})`);
      } finally {
        site.close();
      }
      // Without the token, the line protocol answers ping and nothing else.
      const line = await new Promise((resolve) => {
        const sock = connect({ host: "127.0.0.1", port: daemon }, () => sock.write('{"jsonrpc":"2.0","id":1,"method":"health.status"}\n'));
        let text = "";
        sock.setTimeout(3000, () => sock.destroy());
        sock.on("data", (c) => (text += c));
        sock.on("close", () => resolve(text));
        sock.on("error", () => resolve(text));
      });
      console.log(`browser-e2e: token-less line client ${line.trim().slice(0, 200)}`);
      if (!line.includes("-32001")) failures.push(`a token-less local program got an answer from the daemon (${line.trim().slice(0, 120)})`);
      // Even with the token, a script may not weaken a protection: only the HUD may.
      const weaken = await rpc(daemon, "browser.config.set", { values: { adblock: false } });
      console.log(`browser-e2e: token-holding script turning ad blocking off ${JSON.stringify(weaken?.error ?? weaken?.result ?? null).slice(0, 200)}`);
      if (weaken?.error?.code !== -32017) failures.push(`a script holding the token could turn ad blocking off (${JSON.stringify(weaken).slice(0, 160)})`);
    }
    // The bundled language packs: French must be available to the whole
    // browser, DevTools included (their strings ship in the language pack).
    const l10n = await chrome(`
      const available = Services.locale.availableLocales;
      const devtools = (locale) => {
        try {
          return new Localization(["devtools/client/toolbox.ftl"], true, undefined, [locale]).formatValueSync("toolbox-meatball-menu-dock-bottom-label");
        } catch (err) {
          return "error: " + err.message;
        }
      };
      return { available, current: Services.locale.appLocaleAsBCP47, devtoolsEn: devtools("en-US"), devtoolsFr: devtools("fr") };`).catch((err) => ({ error: String(err.message ?? err) }));
    console.log(`browser-e2e: language packs ${JSON.stringify(l10n)}`);
    // English alone fails too: it once passed unnoticed when
    // Mozilla had not published the language packs of a dot release.
    if (Array.isArray(l10n?.available)) {
      // Q01: every language the settings offer (the bundled packs and English).
      const missing = missingLocales(l10n.available, promisedLocales(readFileSync(new URL("./package-browser.py", import.meta.url), "utf8")));
      if (missing.length) failures.push(`languages promised but missing from the engine: ${missing.join(", ")} (it has ${l10n.available.join(", ")})`);
      if (!l10n.available.includes("fr")) failures.push(`French is not among the engine's languages (${l10n.available.join(", ")})`);
      else if (typeof l10n.devtoolsEn === "string" && l10n.devtoolsEn && !String(l10n.devtoolsEn).startsWith("error") && l10n.devtoolsFr === l10n.devtoolsEn) failures.push(`DevTools are not translated in French (${l10n.devtoolsFr})`);
    }
    // Clipboard guard: a password copied from about:logins leaves the
    // clipboard after oxidefox.clipboard.clear_secs (2 s here), and only if
    // the clipboard still holds it.
    const guard = await clipboardGuardCheck(m, chrome).catch((err) => ({ error: String(err.message ?? err) }));
    console.log(`browser-e2e: clipboard guard ${JSON.stringify(guard)}`);
    if (guard?.installed && guard.after === guard.secret) failures.push("a password copied from about:logins was still in the clipboard after the guard's delay");
    // Tab memory in the tab preview (engine script): a hover opens Gecko's
    // panel; here the panel is opened directly on a tab showing a web page,
    // and the line must give a figure.
    const tabMemory = await chrome(TAB_MEMORY_CHECK, true).catch((err) => ({ error: String(err.message ?? err) }));
    console.log(`browser-e2e: tab memory ${JSON.stringify(tabMemory)}`);
    if (process.env.GITHUB_ACTIONS) console.log(`::notice title=Tab memory in the tab preview (real engine)::${JSON.stringify(tabMemory).replace(/[\r\n%]/g, " ")}`);
    if (tabMemory?.installed && !/^(Memory|Mémoire) ?: [\d\s.,\u202f\u00a0]+ (MB|Mo)/u.test(String(tabMemory.line ?? ""))) failures.push(`the tab preview did not show the tab's memory (${JSON.stringify(tabMemory)})`);
    // Banks in their own container: a bank opened from the browser itself
    // (no page started it) must come back in the "Bank" container.
    const bank = await chrome(BANK_CONTAINER_CHECK, true).catch((err) => ({ error: String(err.message ?? err) }));
    console.log(`browser-e2e: bank container ${JSON.stringify(bank)}`);
    if (bank && !bank.error && !bank.isolated) failures.push(`a bank opened from the browser did not move to the Bank container (${JSON.stringify(bank)})`);
    // What a web page can read about the user (the command bar's
    // fingerprint check), as the real engine answers it at Strict.
    await m.send("WebDriver:Navigate", { url: "https://example.com/" }).catch(() => {});
    const seen = await m
      .send("WebDriver:ExecuteScript", { script: `return ${FINGERPRINT_PROBE};`, args: [] })
      .then((r) => r?.value ?? null)
      .catch((err) => ({ error: String(err?.message ?? err).split("\n")[0] }));
    const fingerprintLine = fingerprintVerdict(seen?.error ? null : seen, "en").line;
    console.log(`browser-e2e: fingerprint ${JSON.stringify(seen)} → ${fingerprintLine}`);
    if (process.env.GITHUB_ACTIONS) console.log(`::notice title=What a page can read (real engine)::${fingerprintLine.replace(/[\r\n%]/g, " ")}`);
    if (!seen || seen.error || !["randomized", "exact", "blocked"].includes(seen.canvas)) failures.push(`the fingerprint probe did not run on a web page (${JSON.stringify(seen)})`);
    // Engine script: the separate search bar placed and removed live, a
    // memory pass when OxideFox goes to the background, Mozilla's remote
    // rollouts and trackers' local-network access blocked.
    if (facts?.prefs?.["oxidefox.autoconfig"] === true) {
      const engineScript = await chrome(ENGINE_SCRIPT_CHECK, true).catch((err) => ({ error: String(err.message ?? err) }));
      console.log(`browser-e2e: engine script ${JSON.stringify(engineScript)}`);
      failures.push(...engineScriptProblems(engineScript));
    }
    if (facts?.httpsException !== 1) failures.push(`HTTPS-Only exception for ${E2E_HTTP_HOST} is ${facts?.httpsException}, expected 1 (allow)`);
    // K07: HTTPS-Only by default (https_only), HTTPS-First under it, and
    // no plain-HTTP probe sent beside the upgraded request.
    const https = facts?.prefs ? ["dom.security.https_only_mode", "dom.security.https_first", "dom.security.https_only_mode_send_http_background_request"].map((n) => facts.prefs[n]) : null;
    if (https && JSON.stringify(https) !== "[true,true,false]") failures.push(`HTTPS defaults ${JSON.stringify(https)} (https_only_mode, https_first, send_http_background_request), expected [true,true,false]`);
    if (facts?.httpsOther !== 0) failures.push(`a site outside https_exceptions has permission ${facts?.httpsOther}`);
    if (facts?.prefs?.["taskbar.grouping.useprofile"] !== true) failures.push("taskbar.grouping.useprofile is not on");
    if (facts?.prefs?.["signon.management.page.breach-alerts.enabled"] !== true) failures.push("breach alerts are off");
    if (facts?.prefs?.["identity.fxaccounts.enabled"] !== false) failures.push("Firefox accounts are on although sync is off");
    const level = facts?.sandbox?.contentLevel;
    if (typeof level === "number" && level < 4) failures.push(`content sandbox level ${level} is below 4`);
    console.log(`browser-e2e: content sandbox level ${level ?? "?"} (${process.platform}); compositor ${facts?.graphics?.compositor ?? "?"} on a machine without GPU`);

    // uBlock Origin: installed by policy, given OxideFox's lists, and blocking.
    let ublock = false;
    for (let i = 0; i < 40 && !ublock; i += 1) {
      ublock = await chrome(`return ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs").AddonManager.getAddonByID("uBlock0@raymondhill.net").then((a) => Boolean(a?.isActive));`).catch(() => false);
      if (!ublock) await new Promise((r) => setTimeout(r, 1500));
    }
    const lists = Array.isArray(facts?.ublockPolicy?.lists) ? facts.ublockPolicy.lists : [];
    console.log(`browser-e2e: uBlock Origin ${ublock ? "active" : "not installed (offline?)"}; ${lists.length} lists handed over by policy (${lists.slice(0, 6).join(", ")}…)`);
    if (ublock) {
      // Its Mozilla signature, and the engine script's check of it.
      const signature = await chrome(`const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
        return AddonManager.getAddonByID("uBlock0@raymondhill.net").then((a) => ({ state: a?.signedState, signed: AddonManager.SIGNEDSTATE_SIGNED, checked: Services.prefs.getIntPref("oxidefox.extensions.checked", -1), off: Services.prefs.getStringPref("oxidefox.extensions.unsigned_disabled", "?"), updates: a?.applyBackgroundUpdates, never: AddonManager.AUTOUPDATE_DISABLE, checks: Services.prefs.getBoolPref("extensions.update.enabled", false), autoDefault: Services.prefs.getBoolPref("extensions.update.autoUpdateDefault", false) }));`).catch((err) => ({ error: String(err?.message ?? err) }));
      console.log(`browser-e2e: extension signatures ${JSON.stringify(signature)}`);
      if (!(signature?.state >= signature?.signed)) failures.push(`uBlock Origin's signature state is ${signature?.state ?? signature?.error}, expected signed`);
      if (!(signature?.checked >= 1)) failures.push(`the engine script checked ${signature?.checked} extension signatures, expected at least uBlock's`);
      if (signature?.off !== "") failures.push(`extensions turned off as unsigned: ${signature?.off}`);
      // K06: the bundled copy only serves the first start; updates come
      // from addons.mozilla.org (signed), never frozen at the bundled version.
      if (signature && !signature.error && (signature.updates === signature.never || !signature.checks || !signature.autoDefault)) failures.push(`uBlock Origin's automatic updates are off (${JSON.stringify({ updates: signature.updates, checks: signature.checks, autoDefault: signature.autoDefault })})`);
      if (!lists.includes("user-filters") || !lists.includes("ublock-annoyances")) failures.push("uBlock's managed lists lack user-filters or the annoyances list (blocker: max)");
      // The first start downloads and compiles about 30 lists: give uBlock
      // up to two minutes before calling the ad requests a failure.
      // The probes run in the page itself (an inline script), so their
      // requests belong to the tab as real ads' would. Script files such as
      // adsbygoogle.js are no probe (uBlock answers them with a harmless
      // stand-in, which "loads"), nor is ad.doubleclick.net/ddm/trackclk
      // (click-tracking links, excepted so that links keep working). Several
      // well-known ad servers are fetched; at least one must be refused.
      // example.org is the control (the network works).
      const AD_PROBES = [
        "https://googleads.g.doubleclick.net/pagead/id",
        "https://ad.doubleclick.net/ddm/ad/oxidefox-e2e",
        "https://pagead2.googlesyndication.com/pagead/gen_204?id=oxidefox-e2e",
        "https://adservice.google.com/adsid/integrator.js?domain=example.com",
        "https://ads.pubmatic.com/AdServer/js/pwt/oxidefox-e2e.js",
      ];
      const adProbe = `const done = arguments[arguments.length - 1];
        const root = document.documentElement;
        delete root.dataset.adProbe;
        delete root.dataset.controlProbe;
        const s = document.createElement("script");
        s.textContent = 'Promise.all(' + JSON.stringify(${JSON.stringify(AD_PROBES)}) + '.map((u) => fetch(u + (u.includes("?") ? "&" : "?") + "t=" + Date.now(), { mode: "no-cors", cache: "no-store" }).then(() => "loaded", () => "blocked"))).then((r) => { document.documentElement.dataset.adProbe = r.join(","); });'
          + 'fetch("https://example.org/?" + Date.now(), { mode: "no-cors", cache: "no-store" }).then(() => { document.documentElement.dataset.controlProbe = "ok"; }, () => { document.documentElement.dataset.controlProbe = "offline"; });';
        document.head.appendChild(s);
        const started = Date.now();
        const poll = () => {
          if (root.dataset.adProbe && root.dataset.controlProbe) return done(root.dataset.controlProbe === "ok" ? root.dataset.adProbe : "unknown (network down)");
          if (Date.now() - started > 15000) return done("timed out");
          setTimeout(poll, 100);
        };
        poll();`;
      // uBlock may answer an ad request with a harmless local stand-in
      // (a redirect, so that pages cannot tell it was blocked): the page then
      // sees it "load". The chrome side records which hosts really answered
      // over the network; a "loaded" probe whose host never answered was
      // neutralized by uBlock.
      await chrome(`
        globalThis.__oxfReached = new Set();
        globalThis.__oxfObserver = { observe(subject) { try { globalThis.__oxfReached.add(subject.QueryInterface(Ci.nsIHttpChannel).URI.host); } catch (_) {} } };
        Services.obs.addObserver(globalThis.__oxfObserver, "http-on-examine-response");
        Services.obs.addObserver(globalThis.__oxfObserver, "http-on-examine-cached-response");
        return true;`).catch(() => false);
      const reachedHosts = async () => new Set(await chrome(`const out = [...(globalThis.__oxfReached ?? [])]; globalThis.__oxfReached?.clear(); return out;`).catch(() => []));
      const neutralize = (raw, reached) =>
        raw.split(",").map((v, i) => (v === "loaded" && AD_PROBES[i] && !reached.has(new URL(AD_PROBES[i]).hostname) ? "neutralized" : v)).join(",");
      let verdicts = "";
      const adStart = Date.now();
      const blockedCount = () => verdicts.split(",").filter((v) => v === "blocked" || v === "neutralized").length;
      const anyBlocked = () => blockedCount() > 0;
      // Lists compile one after another: wait for most probes to be refused.
      while (blockedCount() < 3 && Date.now() - adStart < 120000) {
        await new Promise((r) => setTimeout(r, 8000));
        await m.send("WebDriver:Navigate", { url: "https://example.com/" }).catch(() => {});
        await reachedHosts();
        verdicts = await m.send("WebDriver:ExecuteAsyncScript", { script: adProbe, args: [] }).then((r) => String(r.value), (e) => `error: ${e.message}`);
        verdicts = neutralize(verdicts, await reachedHosts());
      }
      await chrome(`Services.obs.removeObserver(globalThis.__oxfObserver, "http-on-examine-response"); Services.obs.removeObserver(globalThis.__oxfObserver, "http-on-examine-cached-response"); return true;`).catch(() => false);
      const each = verdicts.split(",");
      const report = each.length === AD_PROBES.length ? AD_PROBES.map((u, i) => `${new URL(u).hostname}: ${each[i]}`).join("; ") : verdicts;
      console.log(`browser-e2e: ad requests (after ${Math.round((Date.now() - adStart) / 1000)} s): ${report}`);
      if (each.length === AD_PROBES.length && !anyBlocked()) failures.push("uBlock Origin let every ad request through");
    }

    // HTTP/3: the first load learns the QUIC endpoint (Alt-Svc or the DNS
    // HTTPS record); after closing the pooled connections the next load
    // can use h3. Informational: CI networks may drop UDP.
    const protocols = [];
    for (let i = 0; i < 3; i += 1) {
      await m.send("WebDriver:Navigate", { url: "https://cloudflare-quic.com/" }).catch(() => {});
      const proto = await m.send("WebDriver:ExecuteScript", { script: `return performance.getEntriesByType("navigation")[0]?.nextHopProtocol ?? null;`, args: [] }).then((r) => r.value, () => null);
      protocols.push(proto);
      await chrome(`Services.obs.notifyObservers(null, "net:prune-all-connections"); return true;`).catch(() => false);
      await new Promise((r) => setTimeout(r, 1500));
    }
    console.log(`browser-e2e: HTTP/3 measured: navigation protocols ${JSON.stringify(protocols)}${protocols.includes("h3") ? " (QUIC works)" : " (no h3: UDP blocked or no QUIC endpoint learnt)"}`);

    // A crashed tab: its content process is killed; the browser, the daemon
    // and the HUD survive, and the tab comes back.
    const crash = { crashed: false, revived: false };
    try {
      await chrome(`
        const tab = gBrowser.addTrustedTab("https://example.org/");
        gBrowser.selectedTab = tab;
        tab.setAttribute("oxidefox-e2e-crash", "1");
        return true;`);
      let osPid = null;
      for (let i = 0; i < 40 && !osPid; i += 1) {
        await new Promise((r) => setTimeout(r, 500));
        osPid = await chrome(`
          const tab = gBrowser.tabs.find((t) => t.getAttribute("oxidefox-e2e-crash") === "1");
          const b = tab?.linkedBrowser;
          if (!b || b.webProgress?.isLoadingDocument || !b.currentURI?.spec.startsWith("https://example.org")) return null;
          return b.browsingContext?.currentWindowGlobal?.osPid ?? b.frameLoader?.remoteTab?.osPid ?? null;`).catch(() => null);
      }
      crash.pid = osPid;
      if (osPid && osPid > 0) {
        try {
          process.kill(osPid, "SIGKILL");
        } catch (err) {
          crash.killError = String(err.message ?? err);
        }
        for (let i = 0; i < 30 && !crash.crashed; i += 1) {
          await new Promise((r) => setTimeout(r, 500));
          crash.crashed = await chrome(`return Boolean(gBrowser.tabs.find((t) => t.getAttribute("oxidefox-e2e-crash") === "1")?.hasAttribute("crashed"));`).catch(() => false);
        }
        if (crash.crashed) {
          await chrome(`
            const tab = gBrowser.tabs.find((t) => t.getAttribute("oxidefox-e2e-crash") === "1");
            // The browser window's own SessionStore (what the crashed-tab
            // page's "Restore" button calls); a plain reload otherwise.
            const store = typeof SessionStore === "undefined" ? window.SessionStore : SessionStore;
            if (store?.reviveCrashedTab) store.reviveCrashedTab(tab);
            else gBrowser.reloadTab(tab);
            return true;`).catch((err) => (crash.reviveError = String(err.message ?? err).split("\n")[0]));
          const revivedCheck = `
              const tab = gBrowser.tabs.find((t) => t.getAttribute("oxidefox-e2e-crash") === "1");
              const spec = tab?.linkedBrowser.currentURI.spec ?? "";
              return { ok: Boolean(tab && !tab.hasAttribute("crashed") && spec.startsWith("https://example.org") && !tab.linkedBrowser.webProgress.isLoadingDocument), spec };`;
          for (let i = 0; i < 30 && !crash.revived; i += 1) {
            await new Promise((r) => setTimeout(r, 500));
            const state = await chrome(revivedCheck).catch(() => null);
            crash.revived = Boolean(state?.ok);
            crash.url = state?.spec;
            // Halfway, the way a user would: reload the tab (the button of
            // the crashed-tab page when the session copy is unavailable).
            if (i === 14 && !crash.revived) {
              crash.reloaded = await chrome(`
                const tab = gBrowser.tabs.find((t) => t.getAttribute("oxidefox-e2e-crash") === "1");
                gBrowser.selectedTab = tab;
                tab.linkedBrowser.loadURI(Services.io.newURI("https://example.org/"), { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
                return true;`).catch((err) => String(err.message ?? err).split("\n")[0]);
            }
          }
        }
      }
      await chrome(`const tab = gBrowser.tabs.find((t) => t.getAttribute("oxidefox-e2e-crash") === "1"); if (tab) gBrowser.removeTab(tab); return true;`).catch(() => false);
    } catch (err) {
      crash.error = String(err.message ?? err).split("\n")[0];
    }
    const healthAfter = await health(daemon);
    console.log(`browser-e2e: crashed tab ${JSON.stringify(crash)}; daemon after it ${healthAfter ? "answers" : "silent"}, HUD clients ${healthAfter?.clients?.extension ?? 0}`);
    if (!healthAfter) failures.push("the daemon stopped answering after a tab crash");
    if (crash.crashed && !crash.revived) failures.push("a crashed tab did not come back");
    console.log(`browser-e2e: memory after the engine checks ${JSON.stringify(treeMemory(pid))}`);
    // Last, as it starts a new Marionette session: error pages.
    // Error pages: an expired certificate and an unknown host must stop on
    // Gecko's explanatory pages (about:certerror / about:neterror), in
    // French too.
    const errorPages = await errorPagesCheck(m, chrome).catch((err) => ({ error: String(err.message ?? err) }));
    console.log(`browser-e2e: error pages ${JSON.stringify(errorPages)}`);
    if (errorPages?.expired?.uri?.startsWith("https://expired.badssl.com")) failures.push("a site with an expired certificate loaded without a warning");
    for (const [lang, said] of Object.entries(errorPages?.wording ?? {})) {
      if (typeof said?.expired === "string" && /\bFirefox\b/.test(said.expired)) failures.push(`the ${lang} error pages still name Firefox: ${said.expired.slice(0, 80)}`);
    }
  } finally {
    m.close();
  }
  return failures;
}


/** Chrome script: the protection prefs that Strict (the default) sets. */
const PROTECTION_PREFS = `
const p = Services.prefs;
const read = (name) => {
  switch (p.getPrefType(name)) {
    case p.PREF_BOOL: return p.getBoolPref(name);
    case p.PREF_INT: return p.getIntPref(name);
    case p.PREF_STRING: return p.getStringPref(name);
    default: return null;
  }
};
return {
  gpc: read("privacy.globalprivacycontrol.enabled"),
  category: read("browser.contentblocking.category"),
  cookies: read("network.cookie.cookieBehavior"),
  fingerprinting: read("privacy.fingerprintingProtection"),
  memoryCache: read("browser.cache.memory.capacity"),
  // The launcher's memory trimmer (AutoConfig, memory saver/extreme).
  autoconfig: read("oxidefox.autoconfig"),
  trims: read("oxidefox.memory.trims"),
};
`;

/**
 * Whether the prefs read by {@link PROTECTION_PREFS} match the Strict
 * default (GPC on, strict tracking protection, partitioned cookies).
 * @param {Record<string, unknown> | null | undefined} prefs
 * @returns {boolean}
 */
function strictPrefsOk(prefs) {
  return prefs?.gpc === true && prefs?.category === "strict" && prefs?.cookies === 5 && prefs?.fingerprinting === true;
}

/** Async page script for the m01 RAF profile (runs in an extension page). */
const RAF_PROFILE = `
const done = arguments[arguments.length - 1];
(async () => {
  const { distillElement, captureToPrompt } = await import(browser.runtime.getURL("src/core/dom-distiller.mjs"));
  const host = document.createElement("section");
  host.style.cssText = "position:fixed;inset:0;opacity:0;pointer-events:none";
  for (let i = 0; i < 100; i += 1) {
    const card = document.createElement("article");
    card.className = "card hero-" + (i % 7) + " css-1x2y" + i;
    card.dataset.testid = "card-" + i;
    card.style.transition = "transform 200ms ease";
    card.innerHTML = '<h3 class="title">Card ' + i + '</h3><p class="body">Text <a href="#a' + i + '">link</a></p><svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
    host.appendChild(card);
  }
  document.body.appendChild(host);
  const targets = [...host.querySelectorAll("article, h3, a, circle")];
  const times = [];
  const gaps = [];
  let last = 0;
  let frame = 0;
  await new Promise((resolve) => {
    const tick = (t) => {
      if (last) gaps.push(t - last);
      last = t;
      const start = performance.now();
      captureToPrompt(distillElement(targets[frame % targets.length]));
      times.push(performance.now() - start);
      frame += 1;
      if (frame < 240) requestAnimationFrame(tick);
      else resolve();
    };
    requestAnimationFrame(tick);
  });
  host.remove();
  const pct = (list, p) => { const s = [...list].sort((a, b) => a - b); return +s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(3); };
  done({ frames: frame, elements: targets.length, captureP50Ms: pct(times, 0.5), captureP95Ms: pct(times, 0.95), captureMaxMs: +Math.max(...times).toFixed(3), frameP95Ms: pct(gaps, 0.95), withinBudget: pct(times, 0.95) < 8.3 });
})().catch((err) => done({ error: String(err) }));
`;

/**
 * Memory of the browser's process tree (Linux): the processes of the
 * launcher's process group, with their proportional set size (shared pages
 * split between the processes that map them, so the sum is honest).
 * @param {number} pgid
 * @returns {{ processes: number, pssMb: number, rssMb: number } | null}
 */
function treeMemory(pgid, descendants = false) {
  if (process.platform === "win32") return windowsTreeMemory(pgid);
  if (process.platform !== "linux") return null;
  let processes = 0;
  let pss = 0;
  let rss = 0;
  let cpu = 0;
  // With `descendants`, every process below `pgid` counts too, whatever its
  // process group (some Chromium builds start their renderers in another).
  const parents = new Map();
  const groups = new Map();
  // CPU time (user + system, clock ticks) of every process, read on the way.
  const ticks = new Map();
  for (const pid of readdirSync("/proc").filter((p) => /^\d+$/.test(p))) {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      parents.set(Number(pid), Number(fields[1]));
      groups.set(Number(pid), Number(fields[2]));
      ticks.set(Number(pid), Number(fields[11]) + Number(fields[12]));
    } catch {
      /* the process exited */
    }
  }
  const below = (pid) => {
    for (let at = pid, hops = 0; at > 1 && hops < 64; at = parents.get(at) ?? 0, hops += 1) if (at === pgid) return true;
    return false;
  };
  // A process behind Chromium's setuid sandbox (Edge, Brave on the CI
  // runners) is not "dumpable": its program and memory map are unreadable to
  // the user who started it. With `descendants` only (other browsers), they
  // are read through `sudo -n` when it is allowed (CI); OxideFox's own
  // processes never need it.
  const privileged = (args) => {
    try {
      return execFileSync("sudo", ["-n", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 });
    } catch {
      return "";
    }
  };
  const readable = (path, read, sudoArgs) => {
    try {
      return read(path);
    } catch (err) {
      if (descendants && err?.code === "EACCES") return privileged(sudoArgs).trim();
      throw err;
    }
  };
  const exe = (pid) => {
    try {
      return readable(`/proc/${pid}/exe`, readlinkSync, ["readlink", `/proc/${pid}/exe`]);
    } catch {
      return "";
    }
  };
  // Brave re-parents its zygote (and so every renderer) away from the main
  // process: with `descendants`, any process run from the same program
  // folder as one below `pgid` counts too (nothing else runs it in CI).
  const folders = new Set();
  // Only a browser's own folder (/opt/brave.com/brave, /opt/microsoft/msedge),
  // never /usr/bin.
  if (descendants) for (const pid of parents.keys()) if (below(pid) && /\/(brave|chrome|chromium|msedge)[^/]*$/i.test(exe(pid))) folders.add(exe(pid).replace(/\/[^/]*$/, ""));
  for (const shared of ["/usr/bin", "/bin", "/usr/local/bin", "/usr/sbin"]) folders.delete(shared);
  folders.delete("");
  const ours = (pid) => {
    if (groups.get(pid) === pgid) return true;
    if (!descendants) return false;
    return below(pid) || folders.has(exe(pid).replace(/\/[^/]*$/, ""));
  };
  for (const pid of parents.keys()) {
    try {
      if (!ours(pid)) continue;
      const rollup = readable(`/proc/${pid}/smaps_rollup`, (path) => readFileSync(path, "utf8"), ["cat", `/proc/${pid}/smaps_rollup`]);
      if (!rollup) continue;
      pss += Number(/^Pss:\s+(\d+)/m.exec(rollup)?.[1] ?? 0);
      rss += Number(/^Rss:\s+(\d+)/m.exec(rollup)?.[1] ?? 0);
      cpu += ticks.get(pid) ?? 0;
      processes += 1;
    } catch {
      /* the process exited, or is not ours */
    }
  }
  // USER_HZ is 100 on every Linux CI runner. Not enumerable: the printed
  // figures stay as they were; idleCpu() reads it.
  const usage = { processes, pssMb: Math.round(pss / 1024), rssMb: Math.round(rss / 1024) };
  Object.defineProperty(usage, "cpuSeconds", { value: cpu / 100, enumerable: false });
  return usage;
}

/**
 * The share of one CPU core the browser's processes use while nothing
 * happens (the tabs loaded and settled, nobody touching anything), over
 * `seconds`: timers, animations, background work. Linux and Windows (on
 * Windows, a process that exits during the window takes its CPU time with
 * it: the figure can only be lower than the truth); null elsewhere.
 * @param {() => ({ cpuSeconds?: number } | null)} measure
 * @param {number} seconds
 * @param {number} [rootPid] the browser's root process (Windows)
 * @returns {Promise<number | null>}
 */
async function idleCpu(measure, seconds = 20, rootPid = 0) {
  // Windows: one light query of every process's CPU time (the memory
  // counters are not needed here).
  if (process.platform === "win32") measure = () => windowsTreeCpu(rootPid);
  const before = measure();
  if (!Number.isFinite(before?.cpuSeconds)) return null;
  const t0 = Date.now();
  await new Promise((r) => setTimeout(r, seconds * 1000));
  const after = measure();
  if (!Number.isFinite(after?.cpuSeconds)) return null;
  return Math.max(0, ((after.cpuSeconds - before.cpuSeconds) / ((Date.now() - t0) / 1000)) * 100);
}

/**
 * Windows: the remote ends (`address port`) of the TCP connections held by
 * `rootPid` and every process below it, from one PowerShell call; `null`
 * when Windows would not say.
 * @param {number} rootPid
 * @returns {string[] | null}
 */
function windowsConnections(rootPid) {
  if (process.platform !== "win32") return null;
  try {
    const script = "$p = @(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId); $c = @(Get-NetTCPConnection -State Established,SynSent -ErrorAction SilentlyContinue | Select-Object OwningProcess,RemoteAddress,RemotePort); ConvertTo-Json -Compress -Depth 3 @{ p = $p; c = $c }";
    const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", timeout: 30000, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
    const { p, c } = JSON.parse(out);
    return remoteEnds([c ?? []].flat(), treePids([p ?? []].flat(), rootPid));
  } catch {
    return null;
  }
}

/**
 * Windows: the CPU time used so far by `rootPid` and every process below
 * it, from one `Win32_Process` query (no memory counters), for idleCpu().
 * @param {number} rootPid
 * @returns {{ cpuSeconds: number } | null}
 */
function windowsTreeCpu(rootPid) {
  try {
    const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,KernelModeTime,UserModeTime | ConvertTo-Json -Compress"], { encoding: "utf8", timeout: 60000, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
    const seconds = windowsTreeCpuSeconds([JSON.parse(out)].flat(), rootPid);
    return seconds === null ? null : { cpuSeconds: seconds };
  } catch {
    return null;
  }
}

/**
 * The memory of a process and everything it started, on Windows: the
 * *private working set* of each (what Task Manager shows as "Memory"), plus
 * the working set (shared pages counted in every process, as RSS) and the
 * commit (private bytes: what a trimmed working set still holds). There is
 * no PSS on Windows; the private working set is the honest equivalent for
 * comparing browsers. One query to Windows' performance counters gives the
 * parent of every process and its memory, so the tree is followed even
 * through a parent that has exited (the launcher, a broker).
 * @param {number} rootPid
 * @returns {{ processes: number, privateMb: number, workingSetMb: number, commitMb: number, largest?: string[] } | null}
 */
function windowsTreeMemory(rootPid) {
  let rows;
  try {
    const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Select-Object IDProcess,CreatingProcessID,WorkingSetPrivate,WorkingSet,PrivateBytes | ConvertTo-Json -Compress"], { encoding: "utf8", timeout: 120000, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
    rows = JSON.parse(out);
  } catch {
    return null;
  }
  // Command lines, to tell the main process, tabs, GPU… apart in "largest".
  const commands = new Map();
  try {
    const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_Process | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress"], { encoding: "utf8", timeout: 120000, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
    for (const p of [JSON.parse(out)].flat()) if (p?.ProcessId > 0 && p.CommandLine) commands.set(p.ProcessId, String(p.CommandLine));
  } catch {
    // Without them the totals are still right.
  }
  return windowsTreeFromRows(Array.isArray(rows) ? rows : [rows], rootPid, commands);
}

/**
 * Windows: the TCP ports the process tree below `rootPid` listens on, and
 * those beyond the loopback interface (see exposedListeners), or null when
 * PowerShell cannot tell.
 * @param {number} rootPid
 * @returns {{ listening: number, exposed: string[] } | null}
 */
function windowsListeners(rootPid) {
  try {
    const script = "$p = @(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name); $l = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Select-Object LocalAddress,LocalPort,OwningProcess); ConvertTo-Json -Compress -Depth 3 @{ p = $p; l = $l }";
    const out = JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", timeout: 60000, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }));
    return exposedListeners([out.p ?? []].flat(), [out.l ?? []].flat(), rootPid);
  } catch {
    return null;
  }
}

/**
 * CPU time used so far by the browser's process tree (Linux), in seconds:
 * user + system time of the processes of the launcher's process group.
 * @param {number} pgid
 * @returns {number | null}
 */
function treeCpuSeconds(pgid) {
  if (process.platform !== "linux") return null;
  let ticks = 0;
  for (const pid of readdirSync("/proc").filter((p) => /^\d+$/.test(p))) {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      if (Number(fields[2]) !== pgid) continue;
      ticks += Number(fields[11]) + Number(fields[12]);
    } catch {
      /* the process exited, or is not ours */
    }
  }
  // USER_HZ is 100 on every Linux CI runner.
  return ticks / 100;
}

const health = (port) =>
  new Promise((resolve) => {
    const req = request({ host: "127.0.0.1", port, path: "/health", timeout: 2000 }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => {
        try {
          resolve(JSON.parse(body));
        } catch {
          resolve(null);
        }
      });
    });
    req.on("error", () => resolve(null));
    req.on("timeout", () => req.destroy());
    req.end();
  });

if (compareBinary && opt("compare-kind", /firefox[^/\\]*$/i.test(compareBinary) ? "gecko" : "chromium") === "gecko") {
  // Stock Firefox on the same sites, the way OxideFox is measured: a fresh
  // profile with Firefox's own defaults (no OxideFox setting, no blocker),
  // driven by Marionette — each site in a new tab, loaded one after the
  // other — then 15 s to settle and the proportional memory of its process
  // group. Only the first-run pages are off (no extra tab is counted) and
  // Marionette listens on a free port.
  const name = opt("compare-name", "Firefox");
  // --profile-dir keeps the profile between runs (the memory lab's used
  // profile), never the previous run's tabs nor its lock.
  const keptDir = opt("profile-dir", null);
  if (keptDir) {
    mkdirSync(keptDir, { recursive: true });
    for (const file of ["sessionstore.jsonlz4", "sessionstore-backups", "parent.lock", "lock"]) rmSync(join(keptDir, file), { recursive: true, force: true });
  }
  const dir = keptDir ?? mkdtempSync(join(tmpdir(), "oxidefox-compare-"));
  const compareLabel = opt("run-label", "");
  const tag = `${name}${compareLabel ? ` [${compareLabel}]` : ""}`;
  // A kept profile has been stopped by force (taskkill) before: without
  // the first two, stock Firefox may hold its start on the "safe mode?"
  // question after a few such stops, which headless never answers (T03:
  // "did not start", the process still running), or restore the last tabs;
  // the third keeps an update from being applied or downloaded during the
  // measure. All three are what Mozilla's own test harness sets; none
  // changes memory.
  const harness = [["toolkit.startup.max_resumed_crashes", -1], ["browser.sessionstore.resume_from_crash", false], ["app.update.disabledForTesting", true]];
  let version = "";
  try {
    version = execFileSync(compareBinary, ["--version"], { encoding: "utf8", timeout: 20000 }).trim();
  } catch {
    version = "";
  }
  // Its error output goes to a file read back if it does not start.
  const errFile = join(tmpdir(), `oxidefox-compare-${process.pid}.err`);
  const errFd = openSync(errFile, "w");
  let other = null;
  let otherStartedAt = 0;
  const startOther = async () => {
    const port = await freePort();
    const prefs = [...FIRST_RUN_OFF, ["marionette.port", port], ...harness, ...(frozen ? Object.entries(OFFLINE_PREFS) : [])];
    writeFileSync(join(dir, "user.js"), prefs.map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join("\n") + "\n");
    otherStartedAt = Date.now();
    other = spawn(compareBinary, ["-headless", "-no-remote", "-profile", dir, "-marionette"], { stdio: ["ignore", errFd, errFd], detached: true, env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1", MOZ_HEADLESS: "1", MOZ_HEADLESS_WIDTH: String(HEADLESS_SIZE[0]), MOZ_HEADLESS_HEIGHT: String(HEADLESS_SIZE[1]) } });
    return Marionette.open(port, Date.now() + 45000).catch(() => null);
  };
  const stopOther = () => {
    try {
      if (process.platform === "win32") execFileSync("taskkill", ["/PID", String(other.pid), "/T", "/F"], { stdio: "ignore" });
      else process.kill(-other.pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  };
  let code = 1;
  // `--version` can time out on a busy runner while the browser itself
  // starts fine (T03): Marionette is tried either way, and the session
  // gives the version then. About one start in six never opened Marionette
  // on the runner (the process alive, nothing printed): a second start,
  // after stopping the first, is the measure then, and the log says so.
  let m = await startOther();
  if (!m) {
    console.log(`browser-e2e: memory-bench ${tag}: no Marionette after 45 s (exit ${other.exitCode ?? "none, still running"}); starting it again`);
    stopOther();
    await new Promise((r) => setTimeout(r, 2000));
    for (const file of ["parent.lock", "lock"]) rmSync(join(dir, file), { force: true });
    m = await startOther();
  }
  if (m) {
    const session = await m.send("WebDriver:NewSession", { capabilities: { alwaysMatch: { acceptInsecureCerts: true } } });
    const caps = session?.capabilities ?? session?.value?.capabilities ?? {};
    version ||= caps.browserVersion ? `Mozilla Firefox ${caps.browserVersion} (from the session)` : "unknown version";
    console.log(`browser-e2e: memory-bench ${name} is ${version}`);
    // Every tab opened at once, as OxideFox and the Chromium browsers are in
    // the memory lab (no chain of links to follow in these workloads). Stock
    // Firefox lets Marionette into its chrome only with
    // MOZ_REMOTE_ALLOW_SYSTEM_ACCESS (set above); refused, the tabs open one
    // by one instead, and the log says so.
    let together = false;
    if (parallelLoad && !workload.some((url) => followUps(url).length)) {
      try {
        await m.send("Marionette:SetContext", { value: "chrome" });
        await m.send("WebDriver:ExecuteScript", {
          script: "const w = Services.wm.getMostRecentWindow('navigator:browser'); for (const url of arguments[0]) w.gBrowser.addTrustedTab(url, { inBackground: true }); return true;",
          args: [workload],
        });
        together = true;
        console.log(`browser-e2e: memory-bench ${tag}: ${workload.length} tabs opened together`);
      } catch (err) {
        console.log(`browser-e2e: memory-bench ${tag}: tabs not opened together, one by one instead (${String(err?.message ?? err).trim().slice(0, 200)})`);
      }
      await m.send("Marionette:SetContext", { value: "content" }).catch(() => {});
    }
    if (!together) {
      for (const url of workload) {
        const { handle } = await m.send("WebDriver:NewWindow", { type: "tab" });
        await m.send("WebDriver:SwitchToWindow", { handle, focus: true });
        await m.send("WebDriver:Navigate", { url }).catch((err) => console.log(`browser-e2e: ${url}: ${String(err?.message ?? err).trim()}`));
        for (const page of followUps(url)) await m.send("WebDriver:Navigate", { url: page }).catch((err) => console.log(`browser-e2e: ${page}: ${String(err?.message ?? err).trim()}`));
      }
    }
    await new Promise((r) => setTimeout(r, quick ? 3000 : 15000));
    const handles = await m.send("WebDriver:GetWindowHandles").catch(() => null);
    const tabs = (Array.isArray(handles) ? handles : (handles?.value ?? [])).length;
    const usage = treeMemory(other.pid, true);
    console.log(`browser-e2e: memory-bench ${tag} ${workload.length} sites (${tabs} tabs) ${JSON.stringify(usage)}`);
    // The settled figure and idle CPU, as for the other browsers (T03).
    const wait = settleWait(otherStartedAt);
    if (wait > 0) {
      const firstAt = Date.now();
      await new Promise((r) => setTimeout(r, wait));
      console.log(`browser-e2e: memory-bench ${tag} ${workload.length} sites, settled ${Math.round((Date.now() - firstAt) / 1000)} s later ${JSON.stringify(treeMemory(other.pid, true))}`);
      const cpu = await idleCpu(() => treeMemory(other.pid, true), lab ? 15 : 20, other.pid);
      if (cpu !== null) console.log(`browser-e2e: memory-bench ${tag} ${workload.length} sites, idle CPU ${cpu.toFixed(1)}% of one core`);
    }
    m.close();
    if (usage.processes < workload.length / 2) console.log(`browser-e2e: memory-bench ${name}: only ${usage.processes} processes for ${workload.length} sites; do not compare this figure`);
    code = 0;
  } else {
    console.error(`browser-e2e: memory-bench ${name} did not start (${compareBinary})`);
    // Why: its version, whether it exited, what it printed, and which
    // other Gecko processes were running (OxideFox's engine is a
    // firefox.exe too).
    const printed = (() => {
      try {
        return readFileSync(errFile, "utf8").trim().split(/\r?\n/).slice(-6).join(" | ").slice(0, 600);
      } catch {
        return "";
      }
    })();
    console.error(`browser-e2e: memory-bench ${name} diagnosis: version "${version}", exit ${other.exitCode ?? "none (still running)"}, printed: ${printed || "nothing"}`);
    if (process.platform === "win32") {
      try {
        const procs = execFileSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"name='firefox.exe'\" | ForEach-Object { \"$($_.ProcessId) <- $($_.ParentProcessId): $($_.CommandLine)\" }"], { encoding: "utf8", timeout: 20000 });
        for (const line of procs.trim().split(/\r?\n/).filter((l) => !/-contentproc|-isForBrowser/.test(l)).slice(0, 6)) console.error(`browser-e2e: memory-bench ${name} diagnosis: running ${line.trim().slice(0, 300)}`);
      } catch {
        /* no process list */
      }
    }
  }
  closeSync(errFd);
  stopOther();
  await new Promise((r) => setTimeout(r, 1500));
  if (!keptDir) rmSync(dir, { recursive: true, force: true });
  process.exit(code);
}

if (compareBinary) {
  // Another browser on the same sites: one tab each, 15 s to settle, then
  // the proportional memory of its process tree.
  const name = opt("compare-name", "chromium");
  const port = await freePort();
  // --profile-dir keeps the profile between runs (a warm second launch).
  const keptDir = opt("profile-dir", null);
  if (keptDir) mkdirSync(keptDir, { recursive: true });
  // A kept profile keeps its caches and lists, never the previous run's
  // tabs: restored, they would be measured on top of the workload.
  // Nor the lock of the browser that last used it (a profile carried to
  // another machine, the memory lab: "in use by another computer").
  if (keptDir) for (const name of ["Default/Sessions", "Default/Current Session", "Default/Current Tabs", "Default/Last Session", "Default/Last Tabs", "SingletonLock", "SingletonCookie", "SingletonSocket"]) rmSync(join(keptDir, name), { recursive: true, force: true });
  const dir = keptDir ?? mkdtempSync(join(tmpdir(), "oxidefox-compare-"));
  const compareLabel = opt("run-label", "");
  // --password-store=basic: no desktop keyring to wait for (Edge asks for one).
  // Chromium's headless window is 800 × 600 by default: the same size as
  // OxideFox's instead (more pixels, more memory to draw them).
  const otherStartedAt = Date.now();
  const other = spawn(compareBinary, ["--headless=new", `--window-size=${HEADLESS_SIZE.join(",")}`, "--no-first-run", "--no-default-browser-check", "--disable-sync", "--password-store=basic", `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, ...(frozen ? OFFLINE_CHROMIUM_ARGS : []), "about:blank"], { stdio: ["ignore", "ignore", "pipe"], detached: true });
  // The end of what it printed, shown if it does not start.
  let said = "";
  other.stderr.on("data", (chunk) => (said = `${said}${chunk}`.slice(-1500)));
  let ready = null;
  for (let i = 0; i < 120 && !ready; i += 1) {
    await new Promise((r) => setTimeout(r, 500));
    ready = await devtoolsRequest(port, "/json/version");
  }
  let code = 1;
  if (ready) {
    console.log(`browser-e2e: memory-bench ${name} is ${ready.Browser}`);
    // Its memory with nothing open yet, as OxideFox's "idle" (3 s after the
    // start, one blank tab).
    if (!quick) {
      await new Promise((r) => setTimeout(r, 3000));
      console.log(`browser-e2e: memory-bench ${name}${compareLabel ? ` [${compareLabel}]` : ""} start-up: idle ${JSON.stringify(treeMemory(other.pid, true))}`);
    }
    // One chain of pages per tab: the first page, 4 s to load, then the
    // "links" in the same tab. The tabs are always opened one request after
    // the other (/json/new answers at once; requests sent together lose
    // tabs: 12 of 21 in the lab); with --parallel-load the chains then
    // follow their links at the same time.
    const follow = async (url, target) => {
      const next = followUps(url);
      if (next.length && target?.webSocketDebuggerUrl) {
        await new Promise((r) => setTimeout(r, 4000));
        for (const page of next) await devtoolsNavigate(target.webSocketDebuggerUrl, page);
      }
    };
    if (parallelLoad) {
      const targets = [];
      for (const url of workload) targets.push(await devtoolsRequest(port, `/json/new?${encodeURI(url)}`, "PUT"));
      await Promise.all(workload.map((url, i) => follow(url, targets[i])));
    } else {
      for (const url of workload) await follow(url, await devtoolsRequest(port, `/json/new?${encodeURI(url)}`, "PUT"));
    }
    await new Promise((r) => setTimeout(r, quick ? 3000 : 15000));
    const tabs = ((await devtoolsRequest(port, "/json/list")) ?? []).filter((t) => t.type === "page").length;
    const usage = treeMemory(other.pid, true);
    console.log(`browser-e2e: memory-bench ${name}${compareLabel ? ` [${compareLabel}]` : ""} ${workload.length} sites (${tabs} tabs) ${JSON.stringify(usage)}`);
    const wait = settleWait(otherStartedAt);
    if (wait > 0) {
      const firstAt = Date.now();
      await new Promise((r) => setTimeout(r, wait));
      console.log(`browser-e2e: memory-bench ${name}${compareLabel ? ` [${compareLabel}]` : ""} ${workload.length} sites, settled ${Math.round((Date.now() - firstAt) / 1000)} s later ${JSON.stringify(treeMemory(other.pid, true))}`);
      const cpu = await idleCpu(() => treeMemory(other.pid, true), lab ? 15 : 20, other.pid);
      if (cpu !== null) console.log(`browser-e2e: memory-bench ${name}${compareLabel ? ` [${compareLabel}]` : ""} ${workload.length} sites, idle CPU ${cpu.toFixed(1)}% of one core`);
    }
    if (usage && usage.processes < Math.min(tabs, workload.length) / 2) console.log(`browser-e2e: memory-bench ${name}: only ${usage.processes} processes for ${tabs} tabs; its renderers are probably not all counted, do not compare this figure`);
    code = 0;
  } else {
    console.error(`browser-e2e: memory-bench ${name} did not start (${compareBinary}; exit ${other.exitCode}): ${said.replace(/\s+/g, " ").trim().slice(-600)}`);
  }
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/PID", String(other.pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-other.pid, "SIGTERM");
  } catch {
    /* already gone */
  }
  await new Promise((r) => setTimeout(r, 1500));
  if (!keptDir) rmSync(dir, { recursive: true, force: true });
  process.exit(code);
}

// The HUD learns a non-default daemon port only from enterprise policies,
// which a system Firefox does not read from the profile: default to 9477.
const daemonPort = Number(opt("daemon-port", "9477"));
let rdpPort = await freePort();
while (rdpPort === daemonPort) rdpPort = await freePort();
const marionettePort = shotsDir || memoryBench || engineChecks ? await freePort() : null;
const HUD_ID = "oxidefox@oxidefox.dev";
const HUD_UUID = "0f0e0d0c-0b0a-4908-8706-050403020100";
// --gui: start the double-click entry point (OxideFox.exe) exactly as a
// user does — no subcommand, no flags but the engine's — on a throwaway
// data folder (LOCALAPPDATA / XDG_DATA_HOME), with the ports in config.json.
const gui = args.includes("--gui");
const dataHome = gui ? mkdtempSync(join(tmpdir(), "oxidefox-home-")) : null;
const dataRoot = gui ? join(dataHome, process.platform === "win32" ? "OxideFox" : "oxidefox") : null;
if (gui) mkdirSync(dataRoot, { recursive: true });
const fixedProfile = gui ? null : opt("profile-dir", null);
const runLabel = opt("run-label", "");
if (fixedProfile) mkdirSync(fixedProfile, { recursive: true });
// The same for OxideFox's kept profile: no tab from the previous run comes
// back (the workload alone is measured, as for the other browsers).
if (fixedProfile) for (const name of ["sessionstore.jsonlz4", "sessionstore-backups"]) rmSync(join(fixedProfile, name), { recursive: true, force: true });
const profile = gui ? join(dataRoot, "profile") : (fixedProfile ?? mkdtempSync(join(tmpdir(), "oxidefox-e2e-")));
const configFile = gui ? join(dataRoot, "config.json") : join(profile + "-config.json");
daemonTokenFile = join(dirname(configFile), "daemon-token.txt");
// A config exercising the personalisation path; Marionette's "recommended
// prefs" are turned off so the test sees the profile exactly as users do.
writeFileSync(
  configFile,
  JSON.stringify({
    theme: "dark",
    accent: "#10b981",
    adblock: (memoryBench && benchAdblock) || engineChecks,
    ...(engineChecks ? { https_exceptions: E2E_HTTP_HOST } : {}),
    shortcuts: false,
    check_updates: false,
    ...(gui ? { daemon_port: daemonPort, rdp_port: rdpPort } : {}),
    ...(memoryLevel ? { memory: memoryLevel } : {}),
    ...(benchBlocker ? { blocker: benchBlocker } : {}),
    prefs: marionettePort
      ? {
          "marionette.port": marionettePort,
          "remote.prefs.recommended": false,
          // A fixed moz-extension:// UUID, so content pages can be opened
          // even when chrome-context scripts are not allowed. Only on a new
          // profile: written at every start, it would also wipe the UUIDs
          // Gecko gave the other extensions (uBlock Origin) on the first.
          ...(existsSync(join(profile, "prefs.js")) ? {} : { "extensions.webextensions.uuids": JSON.stringify({ [HUD_ID]: HUD_UUID }) }),
          ...(frozen ? OFFLINE_PREFS : {}),
          ...extraPrefs,
        }
      : { ...(frozen ? OFFLINE_PREFS : {}), ...extraPrefs },
  }),
);

const launchArgs = gui ? [] : ["launch", "--profile", profile, "--config", configFile, "--daemon-port", String(daemonPort), "--rdp-port", String(rdpPort), "--addon", addon];
if (gecko && !gui) launchArgs.push("--gecko", gecko);
launchArgs.push(...(gui ? [] : ["--"]), "--headless");
// Gecko 138+ also wants --remote-allow-system-access for chrome-context
// scripts; older engines ignore the unknown flag.
if (marionettePort) launchArgs.push("--marionette", "--remote-allow-system-access");
launchArgs.push("about:blank");

// Windows double-click run: Gecko logs every host name it resolves, so the
// servers the browser contacts by itself (no page open) can be checked
// against docs/PRIVACY.md.
const networkLog = gui && process.platform === "win32" ? join(dataHome, "net.log") : null;
console.log(`browser-e2e: ${launcher} ${launchArgs.join(" ")}`);
const launchedAt = Date.now();
const child = spawn(launcher, launchArgs, {
  stdio: ["ignore", "inherit", "inherit"],
  detached: process.platform !== "win32",
  // Gecko 138+: Marionette needs system access for chrome-context scripts
  // and for privileged (moz-extension://) pages.
  // The headless window is 1366 × 768 (Gecko's default, made explicit):
  // the other browsers are measured at the same size, as what is drawn
  // grows with the window.
  env: { ...process.env, ...(gui ? { LOCALAPPDATA: dataHome, XDG_DATA_HOME: dataHome } : {}), ...(networkLog ? { MOZ_LOG: "timestamp,sync,nsHostResolver:5", MOZ_LOG_FILE: networkLog } : {}), MOZ_HEADLESS: "1", MOZ_HEADLESS_WIDTH: String(HEADLESS_SIZE[0]), MOZ_HEADLESS_HEIGHT: String(HEADLESS_SIZE[1]), ...(trimMode ? { OXIDEFOX_TRIM: trimMode } : {}), ...(marionettePort ? { MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" } : {}) },
});
let exited = null;
child.on("exit", (code) => (exited = code));

const stop = () => {
  if (exited !== null) return;
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-child.pid, "SIGTERM");
  } catch {
    /* already gone */
  }
};

let ok = false;
let last = null;
let startupSeconds = null;
let idleMemory = null;
const started = Date.now();
try {
  while (Date.now() - started < timeoutMs) {
    // A quarter of a second between checks: the start-up time is measured
    // to that precision (the memory gate budgets it).
    await new Promise((r) => setTimeout(r, 250));
    if (exited !== null) {
      console.error(`browser-e2e: the launcher exited early (code ${exited})`);
      break;
    }
    last = await health(daemonPort);
    if (last?.clients?.extension >= 1) {
      ok = true;
      break;
    }
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  startupSeconds = seconds;
  if (ok) {
    console.log(`browser-e2e: the HUD connected to the daemon from inside Gecko after ${seconds}s`);
    console.log(`browser-e2e: health ${JSON.stringify(last)}`);
    const snapshot = await rpc(daemonPort, "browser.config.get");
    const accent = snapshot?.result?.config?.accent;
    console.log(`browser-e2e: browser.config.get → accent ${accent}, ${snapshot?.result?.keys?.length ?? 0} keys`);
    // Idle memory once the start-up work has settled (memory: saver).
    await new Promise((r) => setTimeout(r, 3000));
    const memory = treeMemory(child.pid);
    idleMemory = memory;
    if (memory) console.log(`browser-e2e: memory at idle ${JSON.stringify(memory)} (daemon ${last?.memory_mb ?? "?"} MB)`);
    // Idle CPU: the share of one core the whole tree uses over 10 s with
    // only the start page open (timers, the HUD, the daemon).
    // Not in the tour or the engine checks: the double-click run and the
    // system-Firefox run measure it (each CI job stays under two minutes).
    const cpuBefore = lab || shotsDir || engineChecks ? null : treeCpuSeconds(child.pid);
    if (cpuBefore !== null) {
      await new Promise((r) => setTimeout(r, 10000));
      const percent = ((treeCpuSeconds(child.pid) - cpuBefore) / 10) * 100;
      // Right after the start: on a new profile uBlock compiles its lists
      // then. The figure once settled is the --settle one (idle CPU).
      console.log(`browser-e2e: CPU in the 10 s after start-up ${percent.toFixed(1)}% of one core`);
    }
    // Windows: nothing in the browser's process tree (launcher, daemon,
    // engine) listens beyond the loopback interface, so no port is open to
    // the network and Windows Firewall never has to ask. In the double-click
    // run (what users start), the one with time to spare.
    if (process.platform === "win32" && gui) {
      const ports = windowsListeners(child.pid);
      if (ports) {
        console.log(`browser-e2e: listening ports ${ports.listening}, beyond loopback: ${ports.exposed.length ? ports.exposed.join(", ") : "none"}`);
        if (ports.exposed.length) {
          console.error(`browser-e2e: a port is open to the network: ${ports.exposed.join(", ")}`);
          ok = false;
        }
      }
    }
    // What the browser contacted by itself, at rest for a minute with no
    // page open (ten minutes in the weekly run; docs/PRIVACY.md lists every
    // such server).
    if (networkLog) {
      // Meanwhile, every 5 s, the TCP connections the browser's processes
      // hold: one straight to an IP address never shows in the DNS log.
      const restUntil = launchedAt + inventoryRestMs(process.env.OXIDEFOX_INVENTORY_SECONDS);
      const ends = new Set();
      let samples = 0;
      while (Date.now() < restUntil) {
        const seen = windowsConnections(child.pid);
        if (seen) {
          samples += 1;
          for (const end of seen) ends.add(end);
        }
        const wait = Math.min(5000, restUntil - Date.now());
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      }
      const files = readdirSync(dataHome).filter((f) => f.startsWith("net.log"));
      const text = files.map((f) => readFileSync(join(dataHome, f), "utf8")).join("\n");
      const hosts = hostsFromLog(text);
      // V01: each remote end, named by the lookup that gave its address.
      const resolved = addressesFromLog(text);
      const direct = unexplainedEnds([...ends], resolved);
      const named = [...ends].map((end) => `${resolved.get(end.split(" ")[0]) ?? "?"} (${end})`);
      console.log(`browser-e2e: network connections at rest (${samples} samples, every 5 s): ${named.join(", ") || "none open when sampled"}`);
      if (process.env.GITHUB_ACTIONS) console.log(`::notice title=Connections at rest (${samples} samples)::${named.join(", ").slice(0, 1500) || "none open when sampled"}${direct.length ? ` · NOT from a resolved name: ${direct.join(", ")}` : ""}`);
      // A connection no resolved name explains fails, like an undocumented
      // name (seen clean on CI at d59838e: 12 connections, all named).
      if (direct.length) {
        console.error(`browser-e2e: the browser connected straight to IP addresses no lookup gave: ${direct.join(", ")}`);
        ok = false;
      }
      const unknown = unknownHosts(hosts, documentedHosts(readFileSync(new URL("../docs/PRIVACY.md", import.meta.url), "utf8")));
      console.log(`browser-e2e: network inventory after ${Math.round((Date.now() - launchedAt) / 1000)} s at rest (${files.length} log files, ${text.length} characters, ${(text.match(/nsHostResolver/g) ?? []).length} resolver lines): ${hosts.join(", ") || "no host resolved"}`);
      if (!files.length) console.log("browser-e2e: network inventory unavailable: Gecko wrote no DNS log");
      if (unknown.length) {
        console.error(`browser-e2e: the browser contacted servers docs/PRIVACY.md does not list: ${unknown.join(", ")}`);
        ok = false;
      }
    }
    // The shared daemon state: an error trap goes in, an agent reads it back.
    await rpc(daemonPort, "traps.push", { trap: { level: "error", message: "e2e probe token=sk_live_0123456789ab" } });
    const traps = await rpc(daemonPort, "traps.recent", {});
    const probe = traps?.result?.traps?.at?.(-1)?.message ?? "";
    console.log(`browser-e2e: traps.recent → ${JSON.stringify(probe)}`);
    if (!probe.includes("[REDACTED]")) {
      console.error("browser-e2e: the daemon's trap log did not redact or return the probe");
      ok = false;
    }
    if (accent !== "#10b981") {
      console.error("browser-e2e: the launcher's settings methods did not answer as expected");
      ok = false;
    }
    if (ok && memoryBench) {
      try {
        const m = await Marionette.open(marionettePort, Date.now() + 60000);
        await m.send("WebDriver:NewSession", { capabilities: { alwaysMatch: { acceptInsecureCerts: true } } });
        const chromeScript = async (script) => {
          await m.send("Marionette:SetContext", { value: "chrome" });
          try {
            return (await m.send("WebDriver:ExecuteScript", { script, args: [] })).value;
          } finally {
            await m.send("Marionette:SetContext", { value: "content" });
          }
        };
        // Time to the first window: Gecko's own start-up timestamps (the
        // process start and the first paint of the first window), and the
        // same paint counted from the launcher's start (the launcher's work
        // before Gecko included).
        // (Gecko names the paint firstPaint2 in recent versions.)
        const firstPaint = await chromeScript("const i = Services.startup.getStartupInfo(); const t = (d) => (d instanceof Date ? d.getTime() : null); return { process: t(i.process), firstPaint: t(i.firstPaint2) ?? t(i.firstPaint), keys: Object.keys(i).filter((k) => i[k] instanceof Date).join(' ') };").catch((err) => ({ error: String(err?.message ?? err).split("\n")[0] }));
        const shown = firstWindowSeconds(firstPaint, launchedAt);
        if (shown) console.log(`browser-e2e: memory-bench start-up: first window painted ${shown.fromProcess} s after Gecko started, ${shown.fromLauncher} s after the launcher started`);
        else console.log(`browser-e2e: memory-bench start-up: no first-paint time from Gecko ${JSON.stringify(firstPaint)}`);
        /**
         * Gecko's memory reporters, printed as memory-report lines.
         * @param {string} when
         * @param {boolean} [short] only the add-ons line
         */
        const printMemoryReport = async (when, short = false) => {
          const report = await chromeScript(MEMORY_REPORT).catch((err) => ({ error: String(err?.message ?? err).split("\n")[0] }));
          if (report?.error) {
            console.log(`browser-e2e: memory-report ${when} unavailable: ${report.error}`);
            return;
          }
          if (short) {
            console.log(`browser-e2e: memory-report ${when}: addons (explicit MB) ${JSON.stringify(report.addons ?? {})}`);
            return;
          }
          console.log(`browser-e2e: memory-report ${when}: processes (resident unique MB) ${JSON.stringify(report.processes)}`);
          console.log(`browser-e2e: memory-report ${when}: addons (explicit MB) ${JSON.stringify(report.addons ?? {})}`);
          console.log(`browser-e2e: memory-report ${when}: tabs (resident unique MB) ${JSON.stringify(report.sites ?? {})}`);
          for (let i = 0; i < report.top.length; i += 12) console.log(`browser-e2e: memory-report ${when}: top ${i + 1}-${i + 12} (MB) ${report.top.slice(i, i + 12).join(" · ")}`);
        };
        if (benchAdblock) {
          // uBlock Origin is installed from addons.mozilla.org by policy.
          let ready = false;
          for (let i = 0; i < 40 && !ready; i += 1) {
            ready = await chromeScript(`return ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs").AddonManager.getAddonByID(${JSON.stringify(blockerId)}).then((a) => Boolean(a?.isActive));`).catch(() => false);
            if (!ready) await new Promise((r) => setTimeout(r, 1500));
          }
          console.log(`browser-e2e: ${blockerId === "uBlock0@raymondhill.net" ? "uBlock Origin" : blockerId} ${ready ? "active" : "not installed (offline?)"}`);
          if (benchBlocker === "lite") {
            // blocker = "lite" removes uBlock Origin: never two blockers.
            const both = await chromeScript('return ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs").AddonManager.getAddonByID("uBlock0@raymondhill.net").then((a) => Boolean(a));').catch(() => "unknown");
            console.log(`browser-e2e: uBlock Origin also installed beside uBlock Origin Lite: ${both}`);
          }
          // Enabled is not enough: its background page must run (Gecko
          // starts it only once the session is restored, at a later start).
          const benchLabel = `${memoryLevel ?? "saver"}${runLabel ? ` [${runLabel}]` : ""}`;
          let background = "none";
          const waitedFrom = Date.now();
          for (let i = 0; i < 30 && ready && blockerId === "uBlock0@raymondhill.net" && background !== "running"; i += 1) {
            background = await chromeScript('return WebExtensionPolicy.getByID("uBlock0@raymondhill.net")?.extension?.backgroundState ?? "none";').catch(() => "unknown");
            if (background !== "running") await new Promise((r) => setTimeout(r, 1000));
          }
          if (ready && blockerId === "uBlock0@raymondhill.net") console.log(`browser-e2e: memory-bench ${benchLabel} uBlock background ${background} after ${((Date.now() - waitedFrom) / 1000).toFixed(0)} s`);
          if (ready && blockerId === "uBlock0@raymondhill.net" && background !== "running") {
            // Why: the start-up promises Gecko waits on before starting a
            // persistent background page at a later start.
            const why = await chromeScript(UBLOCK_BACKGROUND_DIAGNOSIS).catch((err) => ({ error: String(err?.message ?? err).split("\n")[0] }));
            console.log(`browser-e2e: memory-bench ${benchLabel} uBlock background diagnosis ${JSON.stringify(why)}`);
          }
          await new Promise((r) => setTimeout(r, 3000));
          if (memoryReport) await printMemoryReport(`${benchLabel} before the sites`);
        }
        if (speedometer) {
          const label = `${opt("speed-label", memoryLevel ?? "saver")}${runLabel ? ` [${runLabel}]` : ""}`;
          const result = await runSpeedometer(m, speedometer);
          console.log(`browser-e2e: speedometer ${label} ${JSON.stringify(result)}`);
          if (result.score === null) ok = false;
        } else if (hudCost) {
          console.log(`browser-e2e: hud-cost ${JSON.stringify(await measureHudCost(chromeScript, child.pid, memoryReport ? (when) => printMemoryReport(when) : null))}`);
        } else if (siteCheck) {
          const counts = await checkSites(m, `sites${benchAdblock ? "+ublock" : ""}`);
          if (counts.ok === 0) ok = false;
        } else {
          // How long a new tab (the OxideFox start page) takes to open.
          const newTabMs = await chromeScript(`
            const t0 = performance.now();
            // The page a new tab opens (OxideFox's start page, an extension
            // page): "about:newtab" itself would load Firefox's own new tab
            // (Activity Stream, in a privileged process of its own), which
            // OxideFox users never see.
            const tab = gBrowser.addTrustedTab(window.BROWSER_NEW_TAB_URL ?? "about:newtab");
            return new Promise((resolve) => {
              // The page runs in another process: done when the tab stops
              // being busy with the start page loaded (10 s at most).
              const check = () => {
                const ms = performance.now() - t0;
                const loaded = !tab.hasAttribute("busy") && tab.linkedBrowser.currentURI?.spec !== "about:blank";
                if (loaded || ms > 10000) {
                  gBrowser.removeTab(tab);
                  resolve(loaded ? Math.round(ms) : null);
                } else setTimeout(check, 10);
              };
              check();
            });`).catch((err) => `error: ${String(err?.message ?? err).split("\n")[0]}`);
          console.log(`browser-e2e: new tab (start page) ready in ${newTabMs} ms`);
          if (parallelLoad) {
            // Every tab at once, the last one in front (as the sequential
            // order leaves it), then until none is still loading (60 s at
            // most, 30 s in the lab). With chains of links (browse), each
            // tab goes to its next page once it has loaded and rested 1.5 s,
            // as the sequential order follows them.
            // (Marionette's script time-out is 30 s: polled from here.)
            const chains = workload.map((url) => followUps(url));
            const opened = await chromeScript(`
              window.oxideFoxBench = ${JSON.stringify(workload)}.map((url) => gBrowser.addTrustedTab(url, { inBackground: true }));
              window.oxideFoxChains = ${JSON.stringify(chains)};
              window.oxideFoxNextAt = window.oxideFoxBench.map(() => Date.now() + 1500);
              gBrowser.selectedTab = window.oxideFoxBench.at(-1);
              return window.oxideFoxBench.length;`).catch((err) => `error: ${String(err?.message ?? err).split("\n")[0]}`);
            const STEP = `
              const system = Services.scriptSecurityManager.getSystemPrincipal();
              let pending = 0;
              window.oxideFoxBench.forEach((tab, i) => {
                const rest = window.oxideFoxChains[i];
                if (tab.hasAttribute("busy") || Date.now() < window.oxideFoxNextAt[i]) return void (pending += 1);
                if (!rest.length) return;
                const url = rest.shift();
                const browser = tab.linkedBrowser;
                if (typeof browser.fixupAndLoadURIString === "function") browser.fixupAndLoadURIString(url, { triggeringPrincipal: system });
                else browser.loadURI(Services.io.newURI(url), { triggeringPrincipal: system });
                window.oxideFoxNextAt[i] = Date.now() + 1500;
                pending += 1;
              });
              return pending;`;
            const loadStart = Date.now();
            const loadCap = lab ? 30000 : 60000;
            let busy = null;
            while (Date.now() - loadStart < loadCap) {
              await new Promise((r) => setTimeout(r, 500));
              busy = await chromeScript(STEP).catch(() => null);
              if (busy === 0) break;
            }
            // Where each tab ended (a chain cut short by the cap shows here).
            const ended = await chromeScript("return window.oxideFoxBench.map((t) => t.linkedBrowser.currentURI?.spec ?? '');").catch(() => []);
            const lastPages = workload.map((url) => [url, ...followUps(url)].at(-1));
            const atLast = Array.isArray(ended) ? ended.filter((spec, i) => spec.split("#")[0].replace(/\/$/, "") === lastPages[i].replace(/\/$/, "") || spec.startsWith(lastPages[i])).length : null;
            const loadedIn = { opened, seconds: Math.round((Date.now() - loadStart) / 1000), busy, atLastPage: atLast };
            console.log(`browser-e2e: ${workload.length} tabs opened together, loaded ${JSON.stringify(loadedIn)}`);
            await new Promise((r) => setTimeout(r, quick ? 3000 : 10000));
          } else {
            for (const url of workload) {
              const { handle } = await m.send("WebDriver:NewWindow", { type: "tab" });
              await m.send("WebDriver:SwitchToWindow", { handle, focus: true });
              await m.send("WebDriver:Navigate", { url }).catch((err) => console.log(`browser-e2e: ${url}: ${err.message.trim()}`));
              for (const page of followUps(url)) await m.send("WebDriver:Navigate", { url: page }).catch((err) => console.log(`browser-e2e: ${page}: ${err.message.trim()}`));
            }
            await new Promise((r) => setTimeout(r, quick ? 3000 : 15000));
          }
          const usage = treeMemory(child.pid);
          const label = `${memoryLevel ?? "saver"}${benchAdblock ? `+ublock${benchBlocker === "standard" ? "(standard lists)" : ""}` : ""}${runLabel ? ` [${runLabel}]` : ""}`;
          console.log(`browser-e2e: memory-bench ${label} start-up: HUD connected after ${startupSeconds} s, idle ${JSON.stringify(idleMemory)}`);
          console.log(`browser-e2e: memory-bench ${label} ${workload.length} sites ${JSON.stringify(usage)}`);
          if (memoryReport) await printMemoryReport(`${label} with ${workload.length} sites`);
          const wait = settleWait(launchedAt);
          if (wait > 0) {
            const firstAt = Date.now();
            await new Promise((r) => setTimeout(r, wait));
            console.log(`browser-e2e: memory-bench ${label} ${workload.length} sites, settled ${Math.round((Date.now() - firstAt) / 1000)} s later ${JSON.stringify(treeMemory(child.pid))}`);
            // Gecko's own view of the same idle window: CPU time of each
            // process (by kind and site) and of each thread, to know what
            // runs while nothing happens.
            const procBefore = await chromeScript(PROC_CPU).catch(() => null);
            const procT0 = Date.now();
            const cpu = await idleCpu(() => treeMemory(child.pid), lab ? 15 : 20, child.pid);
            const procAfter = await chromeScript(PROC_CPU).catch(() => null);
            if (cpu !== null) console.log(`browser-e2e: memory-bench ${label} ${workload.length} sites, idle CPU ${cpu.toFixed(1)}% of one core`);
            const breakdown = procBefore && procAfter ? procCpuBreakdown(procBefore, procAfter, (Date.now() - procT0) / 1000) : null;
            if (breakdown) {
              const fmt = (rows) => rows.map(([name, pct]) => `${name} ${pct.toFixed(1)}%`).join(" · ");
              console.log(`browser-e2e: memory-report ${label} settled: idle CPU by process ${fmt(breakdown.processes)}`);
              console.log(`browser-e2e: memory-report ${label} settled: idle CPU by thread ${fmt(breakdown.threads)}`);
            }
            // E02: what the main threads run in that idle time. The Gecko
            // profiler (no symbols: Gecko's labels and JS functions) samples
            // every process's main thread for 12 s right after the CPU
            // figure, so it does not weigh on it (every lab run).
            if (lab) {
              const started = await chromeScript('Services.profiler.StartProfiler(1 << 22, 10, ["js", "cpu"], ["GeckoMain"]); return Services.profiler.IsActive();').catch((err) => `error: ${String(err?.message ?? err).split("\n")[0]}`);
              if (started === true) {
                await new Promise((r) => setTimeout(r, 12000));
                const raw = await chromeScript(`return (async () => {
                  const p = await Services.profiler.getProfileDataAsync();
                  Services.profiler.StopProfiler();
                  const main = (prof) => (prof?.threads ?? []).filter((t) => t.name === "GeckoMain");
                  const kids = (p.processes ?? []).map((x) => (typeof x === "string" ? JSON.parse(x) : x));
                  const keep = (t, name) => ({ name, stringTable: t.stringTable ?? t.stringArray, samples: t.samples, stackTable: t.stackTable, frameTable: t.frameTable });
                  return JSON.stringify([...main(p).map((t) => keep(t, "main")), ...kids.flatMap((k) => main(k).map((t) => keep(t, String(t.processName ?? t.processType ?? "child") + (t.pid ? " " + t.pid : ""))))]);
                })();`).catch((err) => `error: ${String(err?.message ?? err).split("\n")[0]}`);
                let threads = null;
                try {
                  threads = JSON.parse(raw);
                } catch {
                  console.log(`browser-e2e: memory-report ${label} settled: profile unavailable (${String(raw).slice(0, 160)})`);
                }
                if (Array.isArray(threads)) {
                  // The parent first, then the busiest children.
                  const ranked = threads.map((t) => [t.name, threadHotspots(t, 6)]).sort((a, b) => (a[0] === "main" ? -1 : b[0] === "main" ? 1 : b[1].samples - a[1].samples));
                  for (const [name, spots] of ranked.slice(0, 3)) console.log(`browser-e2e: memory-report ${label} settled: profile ${hotspotLine(name, spots)}`);
                }
              } else {
                await chromeScript("Services.profiler.StopProfiler(); return true;").catch(() => false);
                console.log(`browser-e2e: memory-report ${label} settled: profile unavailable (${String(started).slice(0, 160)})`);
              }
            }
            // Which automatic memory passes ran by then, and the last one.
            const passes = await chromeScript('const d = Services.prefs.getDefaultBranch(""); return d.getIntPref("oxidefox.memory.trims", -1) + " " + d.getStringPref("oxidefox.memory.last_trim", "");').catch(() => "");
            if (passes) console.log(`browser-e2e: memory-bench ${label} memory passes once settled: ${passes}`);
            // The memory prefs the browser really runs with (the lab compares
            // one change at a time: this shows the change, and the shipped
            // level, took).
            const livePrefs = await chromeScript('const p = Services.prefs; const r = (n) => { const t = p.getPrefType(n); return t === p.PREF_BOOL ? p.getBoolPref(n) : t === p.PREF_INT ? p.getIntPref(n) : t === p.PREF_STRING ? p.getStringPref(n) : null; }; const o = {}; for (const n of ["image.animation_mode", "dom.ipc.keepProcessesAlive.privilegedabout", "layout.frame_rate", "browser.cache.memory.capacity", "image.mem.surfacecache.min_expiration_ms", "ui.prefersReducedMotion", "browser.sessionhistory.max_total_viewers", "dom.timeout.background_budget_regeneration_rate", "javascript.options.mem.gc_low_frequency_heap_growth", "services.settings.worker_idle_max_milliseconds"]) o[n] = r(n); return JSON.stringify(o);').catch(() => "");
            if (livePrefs) console.log(`browser-e2e: memory-report ${label} settled: prefs ${livePrefs}`);
            // R02: which Remote Settings collections this profile synced, and
            // how long ago (each one leaves a last_check pref; read locally,
            // nothing is asked of the server).
            const synced = memoryReport ? await chromeScript('const now = Math.round(Date.now() / 1000); const p = Services.prefs; return p.getChildList("services.settings.").filter((n) => n.endsWith(".last_check")).map((n) => [n.slice(18, -11), now - p.getIntPref(n, 0)]).sort((a, b) => a[1] - b[1]).map(([c, age]) => c + " " + age + "s").join(", ");').catch(() => "") : "";
            if (synced) console.log(`browser-e2e: memory-report ${label} settled: remote settings synced (age) ${synced}`);
            // R04: the system modules loaded by now (the shared system realm
            // holds them all), with the ones OxideFox may not need picked out;
            // R08: what the session costs (its JSON in memory, the file on
            // disk). Read locally, once settled.
            const modules = memoryReport ? await chromeScript(`const all = [...(Cu.loadedESModules ?? []), ...(Cu.loadedJSModules ?? [])];
              const idle = /pocket|nimbus|asrouter|messagingsystem|normandy|shopping|discoverypane|topsites|newtab|activitystream|quicksuggest|contentrelevancy|ml\\/|genai|translations|sidebar.*review|feature-callout|spotlight|screenshots|webcompat-reporter/i;
              const short = (u) => u.replace(/^resource:\\/\\/(gre)?\\/?(modules\\/)?|^chrome:\\/\\//, "").replace(/\\.sys\\.mjs$|\\.jsm$|\\.mjs$/, "");
              const picked = all.filter((u) => idle.test(u)).map(short);
              const family = (n) => (n.match(idle)?.[0] ?? "other").toLowerCase().replace(/\\/$/, "");
              const groups = new Map();
              for (const n of picked) groups.set(family(n), [...(groups.get(family(n)) ?? []), n.split("/").pop()]);
              const ranked = [...groups].sort((a, b) => b[1].length - a[1].length);
              return all.length + " loaded; worth a look " + picked.length + ": " + ranked.map(([g, names]) => g + " " + names.length).join(", ") + " | " + ranked.map(([g, names]) => g + ": " + names.sort().join(" ")).join("; ");`).catch((err) => `unavailable (${String(err?.message ?? err).split("\n")[0].slice(0, 120)})`) : "";
            if (modules) console.log(`browser-e2e: memory-report ${label} settled: system modules ${modules}`);
            const session = memoryReport ? await chromeScript(`return (async () => {
              // A browser window has it already; else from where this Gecko keeps it.
              const load = (u) => { try { return ChromeUtils.importESModule(u).SessionStore; } catch { return null; } };
              const SessionStore = globalThis.SessionStore ?? load("moz-src:///browser/components/sessionstore/SessionStore.sys.mjs") ?? load("resource:///modules/sessionstore/SessionStore.sys.mjs");
              const state = SessionStore.getBrowserState();
              let file = -1;
              try { file = (await IOUtils.stat(PathUtils.join(PathUtils.profileDir, "sessionstore-backups", "recovery.jsonlz4"))).size; } catch {}
              const tabs = JSON.parse(state).windows.reduce((n, w) => n + w.tabs.length, 0);
              return "state " + Math.round(state.length / 1024) + " kB for " + tabs + " tabs, recovery.jsonlz4 " + (file < 0 ? "not written yet" : Math.round(file / 1024) + " kB");
            })();`).catch((err) => `unavailable (${String(err?.message ?? err).split("\n")[0].slice(0, 120)})`) : "";
            if (session) console.log(`browser-e2e: memory-report ${label} settled: session ${session}`);
            if (memoryReport) await printMemoryReport(`${label} settled`);
            // U01: uBlock Origin's page is 43 or 78 MB from one job to the
            // next. After every figure of the run (the lab closes the
            // browser next), a full GC and CC tells garbage (lists just
            // compiled) from memory it keeps.
            if (memoryReport && lab) {
              const collected = await chromeScript('Cc["@mozilla.org/memory-reporter-manager;1"].getService(Ci.nsIMemoryReporterManager).minimizeMemoryUsage(() => {}); return true;').catch(() => false);
              if (collected) {
                await new Promise((r) => setTimeout(r, 8000));
                await printMemoryReport(`${label} settled, after GC`, true);
              }
            }
          }
          // With --trim-wait, the reference workload also waits for the
          // launcher's automatic trim (AutoConfig, 30 s after the start, then never twice within
          // 10 minutes) by 140 s, every tab still loaded.
          if (workload === MIXED_20 && !lab && trimWait) {
            const due = launchedAt + 140000 - Date.now();
            if (due > 0) await new Promise((r) => setTimeout(r, due));
            const trims = await chromeScript('return Services.prefs.getDefaultBranch("").getIntPref("oxidefox.memory.trims", -1);').catch(() => -1);
            console.log(`browser-e2e: memory-bench ${label} after the automatic trim (${trims} passes), all awake ${JSON.stringify(treeMemory(child.pid))}`);
          }
          // Every tab still awake, after Gecko's "Minimize memory usage"
          // (about:memory): what a heap-minimize pass could give back.
          const minimized = !lab && await chromeScript('Cc["@mozilla.org/memory-reporter-manager;1"].getService(Ci.nsIMemoryReporterManager).minimizeMemoryUsage(() => {}); return true;').catch(() => false);
          if (minimized) {
            await new Promise((r) => setTimeout(r, 8000));
            console.log(`browser-e2e: memory-bench ${label} after heap-minimize, all awake ${JSON.stringify(treeMemory(child.pid))}`);
          }
          // Sleeping tabs: discard every background tab, as tabs.discard does.
          const slept = lab ? null : await chromeScript("let n = 0; for (const t of gBrowser.tabs) if (!t.selected && !t.pinned) { gBrowser.discardBrowser(t); n += 1; } return n;").catch(() => null);
          if (slept !== null) {
            await new Promise((r) => setTimeout(r, 8000));
            console.log(`browser-e2e: memory-bench ${label} after ${slept} tabs slept ${JSON.stringify(treeMemory(child.pid))}`);
          }
        }
        m.close();
      } catch (err) {
        console.error(`browser-e2e: memory benchmark failed: ${err.message}`);
        ok = false;
      }
    } else if (ok && engineChecks) {
      try {
        const failures = await runEngineChecks(marionettePort, daemonPort, child.pid);
        for (const failure of failures) console.error(`browser-e2e: engine check failed: ${failure}`);
        if (failures.length) ok = false;
      } catch (err) {
        console.error(`browser-e2e: engine checks failed: ${err.message}`);
        ok = false;
      }
    } else if (ok && marionettePort) {
      try {
        const t = await tour(marionettePort, daemonPort);
        console.log(`browser-e2e: screenshots ${t.shots.join(", ")} in ${shotsDir}`);
        if (!t.startPage) console.error("browser-e2e: the new tab is not the OxideFox start page");
        if (partA && !t.settings) console.error("browser-e2e: the settings page did not render its settings");
        console.log(`browser-e2e: panels ${t.panels.join(", ") || "(none)"}`);
        if (t.rafCapture?.withinBudget === false) console.error("browser-e2e: m01 captures exceed the 120 Hz frame budget (p95 ≥ 8.3 ms)");
        const after = treeMemory(child.pid);
        if (after) console.log(`browser-e2e: memory after the tour ${JSON.stringify(after)}`);
        // Part a: through the launcher, the settings page must offer the
        // backups and the welcome page its choices; part e: search and
        // instant answers work, without cookies or referrers.
        const leaks = t.searchHeaders ? [...t.searchHeaders.withCookie, ...t.searchHeaders.withReferer] : [];
        if (partA) {
          if (!t.panels.includes("backups")) console.error("browser-e2e: the settings page shows no profile backups section");
          if (!t.panels.includes("welcome")) console.error("browser-e2e: the welcome page did not offer the launcher's choices");
          if (t.welcomeAuto === false) console.error("browser-e2e: the welcome page did not open by itself on the fresh profile");
        }
        if (partE) {
          if (!t.panels.includes("instant")) console.error("browser-e2e: the search page gave no instant answer for a unit conversion");
          // Only a wrong answer fails: no record means the check could not run.
          if (leaks.length) console.error(`browser-e2e: OxideFox Search sent a cookie or a referrer to ${leaks.join(", ")}`);
          if (t.searchHeaders && t.searchHeaders.requests === 0) console.error("browser-e2e: no OxideFox Search request was recorded");
        }
        const a11yProblems = Object.entries(t.a11y ?? {}).filter(([, list]) => list.length > 0);
        for (const [page, list] of a11yProblems) console.error(`browser-e2e: accessibility problems on ${page}: ${list.join(", ")}`);
        // A null answer means the check could not run (no chrome context or
        // a refused script); only a wrong answer fails.
        const gpcOk = !partB || t.gpcPage !== false;
        const prefsOk = !partB || t.prefs == null || strictPrefsOk(t.prefs);
        if (partB && t.apiSandboxTried && !t.panels.includes("apiSandbox")) console.error("browser-e2e: the API sandbox did not get the daemon's /health through the launcher");
        if (!gpcOk) console.error("browser-e2e: navigator.globalPrivacyControl is not true on a web page");
        if (!prefsOk) console.error(`browser-e2e: the Strict protection prefs are not in effect: ${JSON.stringify(t.prefs)}`);
        const aOk = !partA || (t.settings && t.panels.includes("backups") && t.panels.includes("welcome") && t.welcomeAuto !== false);
        // S03: only a wrong answer fails (the call went through without the
        // window, or the refused window did not refuse); a window not found
        // in time is a warning.
        const confirmWrong = partE && t.confirm && (t.confirm.code === "result" || (t.confirm.clicked === "clicked" && t.confirm.code !== -32018));
        if (confirmWrong) console.error(`browser-e2e: an outside program's act call was not stopped by the confirmation window: ${JSON.stringify(t.confirm)}`);
        else if (partE && t.confirm && !t.confirm.ok && process.env.GITHUB_ACTIONS) console.log(`::warning title=Outside program confirmation::the window could not be checked this time: ${JSON.stringify(t.confirm).replace(/[\r\n%]/g, " ")}`);
        const eOk = !partE || (t.panels.includes("instant") && leaks.length === 0 && t.searchHeaders?.requests !== 0 && !confirmWrong);
        // Windows: a download that went through must carry the Internet zone
        // (ZoneId=3); a download the network refused proves nothing either way.
        const zoneOk = !t.downloadZone?.downloaded || /ZoneId=3\b/.test(String(t.downloadZone.zone));
        if (!zoneOk) console.error(`browser-e2e: a downloaded .exe has no Internet zone mark (Windows would not warn before it runs): ${JSON.stringify(t.downloadZone)}`);
        const bOk = !partB || (gpcOk && prefsOk && (!t.apiSandboxTried || t.panels.includes("apiSandbox")) && a11yProblems.length === 0);
        if (expectStart && !(t.startPage && t.hiddenOk && aOk && bOk && eOk && zoneOk)) ok = false;
      } catch (err) {
        console.error(`browser-e2e: Marionette tour failed: ${err.message}`);
        if (expectStart) ok = false;
      }
    }
  } else {
    console.error(`browser-e2e: no extension client after ${seconds}s; last health: ${JSON.stringify(last)}`);
  }
} finally {
  stop();
  await new Promise((r) => setTimeout(r, 1500));
  try {
    if (gui && !ok) {
      // The entry point logs to the data folder, not to the console.
      try {
        console.error(`browser-e2e: launch.log\n${readFileSync(join(dataRoot, "launch.log"), "utf8")}`);
      } catch {
        console.error("browser-e2e: no launch.log was written");
      }
    }
    if (!fixedProfile) rmSync(gui ? dataHome : profile, { recursive: true, force: true });
    rmSync(configFile, { force: true });
  } catch {
    /* Windows may keep files locked briefly */
  }
}

console.log(ok ? "browser-e2e: PASS" : "browser-e2e: FAIL");
process.exit(ok ? 0 : 1);
