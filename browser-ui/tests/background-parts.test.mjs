// JS01: the parts that left background.mjs, tested on their own with a
// fake `browser` (the background tests still drive them through the hub).

import { test } from "node:test";
import assert from "node:assert/strict";
import { createPageTools, PAGE_TOOLS } from "../src/hud/page-tools.mjs";
import { createConnectionWatch } from "../src/hud/connections-watch.mjs";
import { createSiteGuards } from "../src/hud/site-guards.mjs";
import { createReminders, REMINDERS_EVERY_MS } from "../src/hud/reminders.mjs";
import { AUTO_CONTAINERS_KEY } from "../src/hud/container-model.mjs";

const daemonDown = { call: async () => null };

test("page tools: only their own commands, and a clear refusal off a web page", async () => {
  const tools = createPageTools({}, daemonDown);
  assert.equal(await tools.run("zen-mode", null), undefined, "left to the hub");
  for (const id of ["a11y-check", "fingerprint-check", "page-vitals", "page-to-csv", "screenshot-full"]) {
    const answer = await tools.run(id, { id: 1, url: "about:addons" });
    assert.equal(answer?.ok, false, id);
    assert.match(String(answer?.error), /web page/, id);
  }
  assert.ok(PAGE_TOOLS.includes("verify-download") && PAGE_TOOLS.includes("open-local-clone"));
  assert.equal(new Set(PAGE_TOOLS).size, PAGE_TOOLS.length);
});

test("page tools: forget this site clears the host with and without www, and its history", async () => {
  const calls = [];
  const browser = {
    browsingData: { remove: async (where, what) => calls.push(["remove", where, what]) },
    history: {
      search: async () => [{ url: "https://www.example.org/a" }, { url: "https://example.org/b" }, { url: "https://other.test/" }],
      deleteUrl: async ({ url }) => calls.push(["delete", url]),
    },
    tabs: { reload: async (id) => calls.push(["reload", id]) },
  };
  const answer = await createPageTools(browser, daemonDown).run("forget-site", { id: 7, url: "https://www.example.org/page" });
  assert.equal(answer?.ok, true);
  assert.equal(answer?.history, 2);
  assert.deepEqual(calls[0][1].hostnames.sort(), ["example.org", "www.example.org"]);
  assert.equal(calls[0][2].cookies, true);
  assert.deepEqual(calls.slice(1), [["delete", "https://www.example.org/a"], ["delete", "https://example.org/b"], ["reload", 7]]);
});

test("page tools: the repository opens in github.dev next to the tab; a clone needs the launcher", async () => {
  const opened = [];
  const browser = { tabs: { create: async (props) => opened.push(props) } };
  const tools = createPageTools(browser, daemonDown);
  const answer = await tools.run("open-in-editor", { id: 1, index: 3, url: "https://github.com/rust-lang/rust/blob/master/README.md" });
  assert.equal(answer?.ok, true);
  assert.deepEqual(opened, [{ url: "https://github.dev/rust-lang/rust/blob/master/README.md", index: 4 }]);
  assert.equal((await tools.run("open-in-editor", { url: "https://example.org/" }))?.ok, false);
  const clone = await tools.run("open-local-clone", { id: 1, url: "https://github.com/rust-lang/rust" });
  assert.equal(clone?.ok, false);
  assert.match(String(clone?.error), /launcher/);
});

test("page tools: verify a download refuses when nothing finished or the launcher cannot hash it", async () => {
  const none = { downloads: { search: async () => [] } };
  assert.match(String((await createPageTools(none, daemonDown).run("verify-download", null))?.error), /No finished download/);
  const one = { downloads: { search: async () => [{ id: 1, state: "complete", exists: true, filename: "C:/Users/a/Downloads/tool.zip", endTime: "2026-12-01T10:00:00Z" }] } };
  assert.match(String((await createPageTools(one, daemonDown).run("verify-download", null))?.error), /launcher/);
});

test("connections: recorded only while the panel asks, forgotten when it stops", () => {
  const listeners = new Set();
  const browser = {
    webRequest: {
      onCompleted: { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn) },
    },
  };
  let interval = null;
  const timers = { setInterval: (fn) => ((interval = fn), 1), clearInterval: () => (interval = null) };
  let now = 0;
  const watch = createConnectionWatch(browser, { timers, now: () => now });
  assert.equal(listeners.size, 0, "nothing recorded before the panel asks");
  assert.equal(watch.watch(5).recording, true);
  assert.equal(listeners.size, 1);
  watch.watch(5);
  assert.equal(listeners.size, 1, "one listener, however often it asks");
  now = 10 * 60_000;
  interval?.();
  assert.equal(listeners.size, 0, "stopped by itself once the panel stopped asking");
  assert.equal(interval, null);
});

test("downloads: a cut one resumes once at a time, a finished program is always warned about", async () => {
  const { watchDownloads } = await import("../src/hud/download-watch.mjs");
  const listeners = [];
  const resumed = [];
  const notes = [];
  /** @type {Array<() => void>} */
  const waiting = [];
  const items = {
    1: { id: 1, state: "interrupted", error: "NETWORK_FAILED", canResume: true },
    2: { id: 2, state: "complete", filename: "C:\\Users\\a\\Downloads\\setup.exe", referrer: "https://tools.example/get" },
  };
  const browser = {
    downloads: {
      onChanged: { addListener: (fn) => listeners.push(fn) },
      search: async ({ id }) => [items[id]],
      resume: async (id) => resumed.push(id),
    },
    notifications: { create: async (id, note) => notes.push([id, note]) },
    runtime: { getURL: (path) => `moz-extension://x/${path}` },
    i18n: { getUILanguage: () => "en" },
  };
  watchDownloads(browser, { timers: { setTimeout: (fn) => waiting.push(fn) } }, async () => true);
  assert.equal(listeners.length, 2);
  const fire = async (delta) => {
    for (const fn of listeners) fn(delta);
    await new Promise((r) => setTimeout(r, 0));
  };
  await fire({ id: 1, state: { current: "interrupted" } });
  await fire({ id: 1, state: { current: "interrupted" } });
  assert.equal(waiting.length, 1, "one resume waits at a time");
  waiting.shift()?.();
  assert.deepEqual(resumed, [1]);
  await fire({ id: 2, state: { current: "complete" } });
  assert.equal(notes.length, 1, "warned even with OxideFox in front");
  assert.equal(notes[0][0], "download:2");
  assert.match(notes[0][1].message, /setup\.exe \(from tools\.example\) can change your computer/);
});

test("tab sleep: no timer while nothing may sleep a tab, and never a tab holding unsent text", async () => {
  const { createTabSleep } = await import("../src/hud/tab-sleep.mjs");
  let intervals = 0;
  const discarded = [];
  const browser = {
    storage: { managed: { get: async () => { throw new Error("no policy"); } } },
    tabs: {
      discard: async (ids) => discarded.push(...ids),
      // Tab 2 holds text not sent yet.
      executeScript: async (id) => [id === 2],
    },
  };
  const sleep = createTabSleep(browser, daemonDown, { timers: { setInterval: () => ++intervals } });
  assert.deepEqual(await sleep.memorySettings(), { memory: "saver", tabSleepMinutes: 0, sleepExceptions: [], awakeTabs: 0 }, "the defaults when the policy cannot be read");
  sleep.configure({ tabSleepMinutes: 0, sleepExceptions: [], awakeTabs: 0 });
  assert.equal(intervals, 0, "tab sleep off (the default): the background page never wakes for it");
  assert.deepEqual(await sleep.sleepTabs(), []);
  sleep.configure({ tabSleepMinutes: 30, sleepExceptions: ["mail.example"], awakeTabs: 0 });
  assert.equal(intervals, 1);
  sleep.configure({ tabSleepMinutes: 30, sleepExceptions: [], awakeTabs: 0 });
  assert.equal(intervals, 1, "armed once");
  assert.deepEqual(await sleep.sleepNow([1, 2, 3]), [1, 3]);
  assert.deepEqual(discarded, [1, 3]);
});

test("tab sleep: the page loader follows the memory level, the previous registration dropped", async () => {
  const { createTabSleep } = await import("../src/hud/tab-sleep.mjs");
  const registered = [];
  let dropped = 0;
  const browser = { contentScripts: { register: async (opts) => (registered.push(opts.matches), { unregister: async () => dropped++ }) } };
  const sleep = createTabSleep(browser, daemonDown);
  assert.deepEqual(await sleep.registerPageScript("saver"), ["<all_urls>"]);
  const local = await sleep.registerPageScript("extreme");
  assert.ok(local.length > 0 && !local.includes("<all_urls>"), "extreme: local dev servers only");
  assert.equal(dropped, 1);
  assert.equal(registered.length, 2);
});

test("local recall: an empty query asks nothing; reading memory off keeps nothing on disk", async () => {
  const { createLocalRecall } = await import("../src/hud/local-recall.mjs");
  const asked = [];
  const removed = [];
  const browser = {
    tabs: { query: async () => (asked.push("tabs"), []) },
    bookmarks: { search: async () => (asked.push("bookmarks"), []) },
    history: { search: async () => (asked.push("history"), []) },
    storage: { local: { get: async () => ({}), set: async () => {}, remove: async (key) => removed.push(key) }, onChanged: { addListener: () => {} } },
  };
  const recall = createLocalRecall(browser, { now: () => 0 });
  assert.deepEqual(await recall.localSearch("  #  "), []);
  assert.deepEqual(asked, [], "nothing read for an empty query");
  assert.equal(await recall.loadReadingMemory(), 0, "off by default");
  assert.equal(removed.length, 1, "and nothing remembered stays stored");
  assert.ok(Array.isArray(await recall.localSearch("rust")));
  assert.deepEqual(asked.sort(), ["bookmarks", "bookmarks", "history", "tabs"], "a typo-tolerant second look at the bookmarks when nothing matched");
});

test("agent hub: unblocking an agent needs OxideFox's own engine and its launcher", async () => {
  const { createAgentHub } = await import("../src/hud/agent-hub.mjs");
  const calls = [];
  const make = (secret, via) =>
    createAgentHub({
      browser: { storage: { managed: { get: async () => (secret ? { agentSecret: secret } : {}) } } },
      deps: {},
      daemon: { call: async (method, params) => (calls.push([method, params]), { result: { unblocked: true }, via }) },
      fetchImpl: async () => ({ ok: false }),
      settings: async () => ({ daemonPort: 9477 }),
      hostCall: async (method) => (method === "browser.agent.status" ? { blocked: [] } : { config: {} }),
      activeTab: async () => null,
      sendToPage: async () => ({ ok: false }),
    });
  const stock = await make(null, "daemon").agents({ unblock: "claude" });
  assert.equal(stock.ok, false);
  assert.match(String(stock.error), /own engine/);
  assert.equal(calls.length, 0, "nothing asked without the engine's secret");
  const notMine = await make("not-a-secret", "daemon").agents({ unblock: "claude" });
  assert.equal(notMine.ok, false, "a malformed secret counts as none");
  const secret = "0123456789abcdef0123456789abcdef";
  const offline = await make(secret, "http").agents({ unblock: "claude" });
  assert.match(String(offline.error), /launcher is not running/);
  const done = await make(secret, "daemon").agents({ unblock: "claude" });
  assert.equal(done.ok, true);
  assert.equal(done.unblocked, true);
  assert.deepEqual(calls.at(-1), ["browser.agent.unblock", { secret, agent: "claude" }]);
  const listing = await make(secret, "daemon").agents({});
  assert.deepEqual(listing, { ok: true, status: { blocked: [] }, onlyListed: listing.onlyListed, sites: listing.sites });
});

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    get: async (keys) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => k in data).map((k) => [k, data[k]])),
    set: async (items) => Object.assign(data, items),
  };
}

test("site guards: one warning per look-alike host, never for the real site or a non-web address", async () => {
  const notes = [];
  const browser = {
    topSites: { get: async () => [{ url: "https://www.mybank-example.com/" }] },
    notifications: { create: async (id, n) => notes.push([id, n]) },
    i18n: { getUILanguage: () => "fr-FR" },
    runtime: { getURL: (p) => p },
  };
  const guards = createSiteGuards(browser, { now: () => 1e12 });
  assert.equal(await guards.guardLookalike("about:blank"), null);
  assert.equal(await guards.guardLookalike("not a url"), null);
  assert.equal(await guards.guardLookalike("https://paypal.com/"), null, "the real site");
  const like = await guards.guardLookalike("https://paypa1.com/login");
  assert.equal(like, "paypal.com");
  assert.equal(notes.length, 1);
  assert.match(notes[0][1].message, /ressemble à paypal\.com/);
  assert.equal(await guards.guardLookalike("https://paypa1.com/other"), null, "once per host");
  assert.equal(notes.length, 1);
});

test("site guards: a first visit only for a site with no visit over a day old, never in private", async () => {
  const day = 86_400_000;
  const now = 100 * day;
  let pages = [];
  const browser = { history: { search: async ({ text }) => (text ? pages : [{ url: "https://x.test/" }]), getVisits: async () => [] } };
  const guards = createSiteGuards(browser, { now: () => now });
  const sender = (url, incognito = false) => ({ tab: { url, incognito } });
  assert.deepEqual(await guards.passwordFirstVisit(sender("https://shop.test/login", true)), { ok: true, firstVisit: false });
  pages = [{ url: "https://shop.test/a", lastVisitTime: now - 2 * day }];
  assert.deepEqual(await guards.passwordFirstVisit(sender("https://shop.test/login")), { ok: true, firstVisit: false });
  pages = [{ url: "https://new.test/a", lastVisitTime: now - 1000 }];
  assert.deepEqual(await guards.passwordFirstVisit(sender("https://new.test/login")), { ok: true, firstVisit: true, domain: "new.test" });
  assert.deepEqual(await guards.passwordFirstVisit(sender("https://new.test/login")), { ok: true, firstVisit: false }, "once per site");
});

test("site guards: auto-containers off lets everything through, and the setting is followed live", async () => {
  let listener = null;
  const browser = {
    storage: { local: { get: async () => ({}) }, onChanged: { addListener: (fn) => (listener = fn) } },
    tabs: { get: async () => ((touched = true), null) },
    contextualIdentities: { query: async () => [{ cookieStoreId: "firefox-container-9" }] },
  };
  let touched = false;
  const guards = createSiteGuards(browser, {});
  const mode = await guards.loadAutoContainers();
  assert.equal(typeof mode, "string");
  assert.ok(listener, "follows its changes");
  listener({ [AUTO_CONTAINERS_KEY]: { newValue: "all" } }, "local");
  await guards.isolateSensitive({ url: "https://www.paypal.com/", tabId: 1, type: "main_frame" });
  assert.equal(touched, true, "on: a bank page you open is looked at");
  touched = false;
  listener({ [AUTO_CONTAINERS_KEY]: { newValue: "off" } }, "local");
  assert.deepEqual(await guards.isolateSensitive({ url: "https://www.paypal.com/", tabId: 1, type: "main_frame" }), {});
  assert.equal(touched, false, "off: no tab looked at");
});

test("reminders: due tabs come back once, the check is armed only while there is something to check", async () => {
  const local = memoryStorage({ r: [{ url: "https://a.test/", title: "A", due: 50 }, { url: "https://b.test/", due: 500 }] });
  const opened = [];
  let armed = null;
  const timers = { setInterval: (fn, ms) => ((armed = ms), 9), clearInterval: () => (armed = null) };
  const browser = { storage: { local }, tabs: { create: async (p) => opened.push(p.url) }, notifications: { create: async () => {} }, runtime: {} };
  const keys = { reminders: "r", watches: "w" };
  const rem = createReminders(browser, { now: () => 100, timers }, { keys, fetchImpl: async () => ({ ok: false }), batteryNow: () => ({}) });
  assert.equal(await rem.armReminders(), true);
  assert.equal(armed, REMINDERS_EVERY_MS);
  assert.equal(await rem.checkReminders(), 1);
  assert.deepEqual(opened, ["https://a.test/"]);
  assert.deepEqual(local.data.r.map((x) => x.url), ["https://b.test/"]);
  assert.equal(await rem.checkReminders(), 0, "not twice");
  local.data.r = [];
  assert.equal(await rem.armReminders(), false);
  assert.equal(armed, null, "stopped when nothing is left");
});

test("reminders: a watched page that changed is told once; a failed fetch is not a change; battery waits", async () => {
  const local = memoryStorage({ w: [{ url: "https://news.test/", title: "News", fingerprint: "old", checked: 0 }] });
  const notes = [];
  let body = "<p>new</p>";
  let fetchOk = true;
  let battery = {};
  const browser = { storage: { local }, notifications: { create: async (id) => notes.push(id) }, runtime: {} };
  const fetchImpl = async () => ({ ok: fetchOk, text: async () => body });
  let now = 10 * 86_400_000;
  const rem = createReminders(browser, { now: () => now }, { keys: { reminders: "r", watches: "w" }, fetchImpl, batteryNow: () => battery });
  battery = { pauseWatches: true };
  assert.deepEqual(await rem.checkWatches(), [], "on battery, waits for the mains");
  battery = {};
  assert.deepEqual(await rem.checkWatches(), ["https://news.test/"]);
  assert.deepEqual(notes, ["watch:https://news.test/"]);
  assert.equal(await rem.checkWatches().then((c) => c.length), 0, "checked just now: not fetched again");
  now += 30 * 86_400_000;
  fetchOk = false;
  assert.deepEqual(await rem.checkWatches(), [], "a failed fetch is not a change");
  assert.notEqual(local.data.w[0].fingerprint, "", "the last good fingerprint is kept");
  assert.equal(await rem.fetchFingerprint("https://x.test/"), "");
});
