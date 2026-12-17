import test from "node:test";
import assert from "node:assert/strict";

import { forgetTargets, onHosts, tableToCsv, fileNameFor, TABLE_PROBE, VITALS_PROBE, vitalsVerdict, fullPagePlan, MAX_CAPTURE, tomorrowAt, splitDue, pageFingerprint, isDistraction } from "../src/hud/tools-model.mjs";
import { createBackground } from "../src/hud/background.mjs";

test("forget this site: the host and its www twin, web pages only", () => {
  assert.deepEqual(forgetTargets("https://www.example.org/a"), { host: "example.org", hostnames: ["www.example.org", "example.org"] });
  assert.deepEqual(forgetTargets("http://news.example.org/"), { host: "news.example.org", hostnames: ["news.example.org", "www.news.example.org"] });
  assert.deepEqual(forgetTargets("http://127.0.0.1:8080/").hostnames, ["127.0.0.1"]);
  assert.equal(forgetTargets("about:config"), null);
  assert.equal(forgetTargets("file:///C:/x.html"), null);
  assert.ok(onHosts("https://example.org/x", ["example.org"]));
  assert.ok(!onHosts("https://notexample.org/x", ["example.org"]));
});

test("CSV: quoting, line breaks and no formula planted by a page", () => {
  assert.equal(tableToCsv([["Nom", "Prix"], ["Café, grand", "2,50"], ['Dit "oui"', "-3"], ["=HYPERLINK(\"x\")", "+1+1"], ["@SUM(A1)", "a\nb"]]), 'Nom,Prix\r\n"Café, grand","2,50"\r\n"Dit ""oui""",-3\r\n"\'=HYPERLINK(""x"")",\'+1+1\r\n\'@SUM(A1),"a\nb"');
  assert.equal(tableToCsv(null), "");
  assert.equal(fileNameFor("Résultats 2026: <final>", "csv"), "Resultats 2026 final.csv");
  assert.equal(fileNameFor("", "png"), "oxidefox.png");
  assert.doesNotThrow(() => new Function(`return ${TABLE_PROBE}`), "the page probe parses");
  assert.doesNotThrow(() => new Function(`return ${VITALS_PROBE}`));
});

test("page speed: Google's thresholds, missing figures left out", () => {
  const v = vitalsVerdict({ lcp: 1900, cls: 0.3, fcp: 2000, ttfb: null }, "fr");
  assert.deepEqual(v.ratings, { lcp: "good", cls: "poor", fcp: "needs-work", ttfb: null });
  assert.equal(v.line, "LCP 1.90 s (bon) · CLS 0.3 (mauvais) · FCP 2.00 s (à améliorer)");
  assert.equal(vitalsVerdict({}, "en").line, "Nothing measured on this page.");
});

test("full-page capture: the whole page, scaled under Gecko's canvas limit", () => {
  assert.deepEqual(fullPagePlan({ width: 1280, height: 3000 }, 2), { rect: { x: 0, y: 0, width: 1280, height: 3000 }, scale: 2 });
  const tall = fullPagePlan({ width: 1280, height: 40000 }, 1);
  assert.ok(tall.rect.height * tall.scale <= MAX_CAPTURE);
  assert.equal(fullPagePlan({ width: 0, height: 10 }), null);
});

test("reminders: tomorrow at nine, and the due ones split out", () => {
  const now = new Date(2026, 11, 2, 22, 30).getTime();
  const due = new Date(tomorrowAt(now));
  assert.deepEqual([due.getDate(), due.getHours(), due.getMinutes()], [3, 9, 0]);
  const { due: ready, waiting } = splitDue([{ url: "a", due: now - 1 }, { url: "b", due: now + 1 }, { url: "c" }], now);
  assert.deepEqual(ready.map((r) => r.url), ["a"]);
  assert.deepEqual(waiting.map((r) => r.url), ["b"]);
});

test("page watch: the visible text counts, scripts and clocks do not", () => {
  const a = pageFingerprint("<html><script>var t=Date.now()</script><p>Price: 20 €</p><span>12:30</span></html>");
  assert.equal(a, pageFingerprint("<html><script>var t=42</script><p>Price:  20 €</p><span>12:31:05</span></html>"));
  assert.notEqual(a, pageFingerprint("<p>Price: 18 €</p>"));
  assert.match(a, /^[0-9a-f]{8}:\d+$/);
});

test("distractions: the site and its subdomains", () => {
  assert.ok(isDistraction("https://www.youtube.com/watch?v=x"));
  assert.ok(isDistraction("https://old.reddit.com/"));
  assert.ok(!isDistraction("https://notyoutube.com/"));
  assert.ok(!isDistraction("not a url"));
});

function fakeBrowser(state = {}) {
  const store = { ...(state.store ?? {}) };
  const calls = { removed: [], deleted: [], created: [], notes: [], downloads: [], closed: [], reloaded: [] };
  const browser = {
    runtime: { id: "x", onMessage: { addListener() {} }, onInstalled: { addListener() {} }, getManifest: () => ({ version: "0.12.0" }), getURL: (p) => `moz-extension://x/${p}` },
    i18n: { getUILanguage: () => "en" },
    storage: { local: { get: async (k) => ({ [k]: store[k] }), set: async (o) => Object.assign(store, o) }, managed: { get: async () => ({}) } },
    browsingData: { remove: async (opts, what) => calls.removed.push({ opts, what }) },
    history: { search: async () => [{ url: "https://example.org/a" }, { url: "https://www.example.org/b" }, { url: "https://other.org/" }], deleteUrl: async ({ url }) => calls.deleted.push(url) },
    tabs: {
      query: async () => [state.tab],
      get: async () => state.tab,
      reload: async (id) => calls.reloaded.push(id),
      remove: async (id) => calls.closed.push(id),
      create: async (o) => calls.created.push(o.url),
      executeScript: async (id, { code }) => [state.script?.(code) ?? null],
      captureTab: async () => "data:image/png;base64,AAAA",
    },
    downloads: { download: async (o) => (calls.downloads.push(o.filename), 7) },
    notifications: { create: async (id, o) => calls.notes.push(o.message) },
  };
  const bg = createBackground(browser, { now: () => state.now ?? Date.UTC(2026, 11, 2, 12), timers: { setInterval() {}, setTimeout: () => 0, clearTimeout() {} }, WebSocketImpl: class { close() {} }, fetch: state.fetch });
  return { bg, store, calls };
}

test("Forget This Site clears the site's data and history, then reloads", async () => {
  const tab = { id: 5, url: "https://www.example.org/page", title: "Example", windowId: 1 };
  const { bg, calls } = fakeBrowser({ tab });
  const reply = await bg.runCommand("forget-site", { tabId: 5 });
  assert.equal(reply.ok, true, JSON.stringify(reply));
  assert.deepEqual(calls.removed[0].opts.hostnames, ["www.example.org", "example.org"]);
  assert.equal(calls.removed[0].what.cookies, true);
  assert.deepEqual(calls.deleted, ["https://example.org/a", "https://www.example.org/b"], "other sites keep their history");
  assert.deepEqual(calls.reloaded, [5]);
});

test("Table to CSV downloads the page's table; Page Speed reads the timeline", async () => {
  const tab = { id: 6, url: "https://stats.example/", title: "Stats", windowId: 1 };
  const { bg, calls } = fakeBrowser({ tab, script: (code) => (code.includes("querySelectorAll(\"table\")") ? { caption: "Population", rows: [["a", "b"], ["1", "2"]], tables: 1 } : code.includes("PerformanceObserver") ? { lcp: 1200, cls: 0.01, fcp: 800, ttfb: 90 } : null) });
  globalThis.URL.createObjectURL ??= () => "blob:x";
  globalThis.URL.revokeObjectURL ??= () => {};
  const csv = await bg.runCommand("page-to-csv", { tabId: 6 });
  assert.equal(csv.ok, true, JSON.stringify(csv));
  assert.equal(csv.result?.rows ?? csv.rows, 2);
  assert.deepEqual(calls.downloads, ["Population.csv"]);
  const speed = await bg.runCommand("page-vitals", { tabId: 6 });
  assert.match(JSON.stringify(speed), /LCP 1\.20 s \(good\)/);
});

test("Remind Me Tomorrow closes the tab and brings it back when due", async () => {
  const tab = { id: 8, url: "https://read.example/long", title: "Long read", windowId: 1 };
  const state = { tab, now: Date.UTC(2026, 11, 2, 12) };
  const { bg, store, calls } = fakeBrowser(state);
  const reply = await bg.runCommand("remind-tomorrow", { tabId: 8 });
  assert.equal(reply.ok, true, JSON.stringify(reply));
  assert.deepEqual(calls.closed, [8]);
  assert.equal(store["oxidefox:reminders"].length, 1);
  assert.equal(await bg.checkReminders(), 0, "not yet");
  state.now += 2 * 24 * 3600 * 1000;
  assert.equal(await bg.checkReminders(), 1);
  assert.deepEqual(calls.created, ["https://read.example/long"]);
  assert.deepEqual(store["oxidefox:reminders"], []);
});

test("Watch This Page notices a change, ignores a failed fetch, and toggles off", async () => {
  const tab = { id: 9, url: "https://shop.example/item", title: "Item", windowId: 1 };
  let body = "<p>Price 20</p>";
  let up = true;
  const state = { tab, now: Date.UTC(2026, 11, 2, 12), fetch: async (url, init) => (assert.equal(init.credentials, "omit"), up ? { ok: true, text: async () => body } : Promise.reject(new Error("offline"))) };
  const { bg, store, calls } = fakeBrowser(state);
  assert.equal((await bg.runCommand("watch-page", { tabId: 9 })).ok, true);
  state.now += 7 * 3600 * 1000;
  assert.deepEqual(await bg.checkWatches(), [], "unchanged");
  up = false;
  state.now += 7 * 3600 * 1000;
  assert.deepEqual(await bg.checkWatches(), [], "a failed fetch is not a change");
  up = true;
  body = "<p>Price 18</p>";
  state.now += 7 * 3600 * 1000;
  assert.deepEqual(await bg.checkWatches(), ["https://shop.example/item"]);
  assert.match(calls.notes.at(-1), /This page changed: Item/);
  await bg.runCommand("watch-page", { tabId: 9 });
  assert.deepEqual(store["oxidefox:watches"], [], "running it again stops watching");
});

test("Zen focus blocks distracting sites only while it runs", () => {
  const { bg } = fakeBrowser({ tab: null });
  assert.equal(bg.focusGuard({ url: "https://www.youtube.com/" }), undefined, "no focus run");
  bg.startFocus();
  assert.deepEqual(bg.focusGuard({ url: "https://www.youtube.com/" }), { cancel: true });
  assert.equal(bg.focusGuard({ url: "https://docs.rs/" }), undefined);
  bg.stopFocus();
  assert.equal(bg.focusGuard({ url: "https://www.youtube.com/" }), undefined);
});
