import test from "node:test";
import assert from "node:assert/strict";
import { uaCompatPatterns, withUserAgent, navigatorOverrideCode, historyCutoff, downloadsToPause, nextQueuedDownload, CHROME_UA } from "../src/hud/site-compat.mjs";
import { createBackground } from "../src/hud/background.mjs";

test("Chrome's identity goes to the listed sites and their subdomains only", () => {
  assert.deepEqual(uaCompatPatterns(["Bank.example", "bad host", "localhost", 3]), ["*://bank.example/*", "*://*.bank.example/*"]);
  assert.deepEqual(uaCompatPatterns(null), []);
  const headers = withUserAgent([{ name: "Accept", value: "*/*" }, { name: "user-agent", value: "Firefox" }]);
  assert.deepEqual(headers, [{ name: "Accept", value: "*/*" }, { name: "user-agent", value: CHROME_UA }]);
  assert.deepEqual(withUserAgent([]), [{ name: "User-Agent", value: CHROME_UA }]);
  const code = navigatorOverrideCode();
  assert.match(code, /Chrome\/\d+/);
  assert.match(code, /exportFunction/);
  assert.doesNotThrow(() => new Function(code), "valid JavaScript");
});

test("history retention erases only what is older than the chosen days", async () => {
  const day = 24 * 60 * 60 * 1000;
  assert.equal(historyCutoff(0, 10 * day), null);
  assert.equal(historyCutoff("x", 10 * day), null);
  assert.equal(historyCutoff(3, 10 * day), 7 * day);
  const calls = [];
  const browser = {
    runtime: { onMessage: { addListener() {} } },
    history: { deleteRange: async (range) => calls.push(range) },
    storage: { managed: { get: async () => ({ historyDays: 30, uaCompat: ["web.example"] }) } },
  };
  const bg = createBackground(browser, { now: () => 40 * day });
  assert.deepEqual(await bg.siteSettings(), { historyDays: 30, uaCompat: ["web.example"], maxDownloads: 0 });
  assert.equal(await bg.pruneHistory(30), true);
  assert.deepEqual(calls, [{ startTime: 0, endTime: 10 * day }]);
  assert.equal(await bg.pruneHistory(0), false);
});

test("the user-agent listener and page script are registered for the listed sites", async () => {
  const listeners = [];
  const scripts = [];
  const browser = {
    runtime: { onMessage: { addListener() {} } },
    webRequest: { onBeforeSendHeaders: { addListener: (fn, filter, extra) => listeners.push({ fn, filter, extra }) } },
    contentScripts: { register: async (opts) => (scripts.push(opts), { unregister: async () => {} }) },
  };
  const bg = createBackground(browser, {});
  assert.deepEqual(await bg.applyUaCompat([]), []);
  assert.equal(listeners.length, 0, "nothing without sites");
  const urls = await bg.applyUaCompat(["web.example"]);
  assert.deepEqual(urls, ["*://web.example/*", "*://*.web.example/*"]);
  assert.deepEqual(listeners[0].extra, ["blocking", "requestHeaders"]);
  assert.equal(listeners[0].fn({ requestHeaders: [{ name: "User-Agent", value: "x" }] }).requestHeaders[0].value, CHROME_UA);
  assert.equal(scripts[0].runAt, "document_start");
});

test("max_downloads pauses the newest downloads and resumes the oldest waiting one", () => {
  const running = [
    { id: 3, startTime: "2026-12-02T10:00:03Z" },
    { id: 1, startTime: "2026-12-02T10:00:01Z" },
    { id: 2, startTime: "2026-12-02T10:00:02Z" },
  ];
  assert.deepEqual(downloadsToPause(running, 2), [3]);
  assert.deepEqual(downloadsToPause(running, 3), []);
  assert.deepEqual(downloadsToPause(running, 0), [], "0: no limit");
  assert.deepEqual(downloadsToPause(running, "x"), []);
  const items = [
    { id: 7, state: "in_progress", paused: true, canResume: false },
    { id: 8, state: "in_progress", paused: true, canResume: true },
    { id: 9, state: "complete", paused: false },
  ];
  assert.equal(nextQueuedDownload([9, 7, 8], items), 8, "skips ended and unresumable ones");
  assert.equal(nextQueuedDownload([5], items), null);
});
