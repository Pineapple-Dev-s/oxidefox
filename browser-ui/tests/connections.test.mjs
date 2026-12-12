import test from "node:test";
import assert from "node:assert/strict";
import { NO_TAB, MAX_HOSTS, MAX_HEAVY, MAX_FAILED, MAX_PATH_CHARS, CONNECTIONS_IDLE_MS, CONNECTIONS_POLL_MS, trackerLabel, siteOf, recordConnection, connectionRows, formatBytes, requestPath } from "../src/hud/connections-model.mjs";
import { createBackground } from "../src/hud/background.mjs";
import { MSG } from "../src/hud/protocol.mjs";
import { translateText } from "../src/hud/sidebar-i18n.mjs";

test("connections: per tab, a new page starts again, other sites and Firefox's tracker classes are named", () => {
  assert.equal(siteOf("cdn.example.co.uk"), "example.co.uk");
  assert.equal(siteOf("www.impots.gouv.fr"), "impots.gouv.fr");
  assert.equal(siteOf("static.lemonde.fr"), "lemonde.fr");
  assert.equal(siteOf("192.168.1.10"), "192.168.1.10");
  assert.equal(siteOf("localhost"), "localhost");
  assert.equal(trackerLabel({ thirdParty: ["tracking_ad", "fingerprinting"] }), "fingerprinting", "the most telling first");
  assert.equal(trackerLabel({ firstParty: ["tracking_analytics"] }), "analytics");
  assert.equal(trackerLabel({ thirdParty: ["any_social_tracking"] }), "social tracker");
  assert.equal(trackerLabel({}), null);
  assert.equal(trackerLabel(undefined), null);

  const state = new Map();
  assert.equal(recordConnection(state, { tabId: 4, url: "data:text/plain,x", type: "image" }), false, "no host, nothing recorded");
  recordConnection(state, { tabId: 4, url: "https://www.news.example/", type: "main_frame", responseSize: 50_000 });
  recordConnection(state, { tabId: 4, url: "https://img.news.example/a.jpg", type: "image", responseSize: 2_000 });
  recordConnection(state, { tabId: 4, url: "https://ads.tracker.example/p.js", type: "script", urlClassification: { firstParty: [], thirdParty: ["tracking_ad"] } });
  recordConnection(state, { tabId: 4, url: "https://ads.tracker.example/q.js", type: "script", error: "NS_ERROR_ABORT" });
  recordConnection(state, { tabId: 4, url: "https://ads.tracker.example/r.js", type: "script", error: "NS_ERROR_NET_TIMEOUT" });
  recordConnection(state, { tabId: -1, url: "https://aus5.mozilla.org/update", type: "xmlhttprequest" });
  recordConnection(state, { url: "https://ext.example/x", type: "xmlhttprequest" });
  const view = connectionRows(state.get(4));
  assert.equal(view.page, "www.news.example");
  assert.deepEqual(view.rows.map((r) => [r.host, r.thirdParty, r.requests]), [["img.news.example", false, 1], ["www.news.example", false, 1], ["ads.tracker.example", true, 3]], "the page's own site first, then by requests");
  const ads = view.rows.find((r) => r.host === "ads.tracker.example");
  assert.equal(ads.blocked, 1, "an abort counts as blocked, a timeout does not");
  assert.equal(ads.tracker, "ad tracker", "kept from the first classified request");
  assert.equal(view.rows.find((r) => r.host === "www.news.example").bytes, 50_000);
  assert.equal(view.sites, 2);
  assert.equal(view.trackers, 1);
  assert.deepEqual(connectionRows(state.get(NO_TAB)).rows.map((r) => r.host), ["aus5.mozilla.org", "ext.example"], "no tab, or none given: outside tabs");
  assert.equal(connectionRows(state.get(NO_TAB)).rows[0].thirdParty, false, "outside tabs there is no page to compare with");
  // A new page in the tab starts its list again.
  recordConnection(state, { tabId: 4, url: "https://other.example/", type: "main_frame" });
  assert.deepEqual(connectionRows(state.get(4)).rows.map((r) => r.host), ["other.example"]);
  // A list starts from a sub-resource when the page load was not seen.
  recordConnection(state, { tabId: 8, url: "https://late.example/app.js", type: "script" });
  assert.equal(connectionRows(state.get(8)).page, "");
  assert.equal(connectionRows(state.get(8)).rows[0].thirdParty, false);
  // Tab 0 is a tab; an id that is not a whole number is outside tabs.
  assert.equal(recordConnection(state, { tabId: 0, url: "https://zero.example/", type: "main_frame" }), true);
  assert.equal(connectionRows(state.get(0)).page, "zero.example");
  recordConnection(state, { tabId: "5", url: "https://string.example/", type: "image" });
  recordConnection(state, { tabId: 2.5, url: "https://half.example/", type: "image" });
  assert.equal(state.has("5"), false);
  assert.ok(state.get(NO_TAB).hosts.has("string.example") && state.get(NO_TAB).hosts.has("half.example"));
  // Odd sizes are not added.
  recordConnection(state, { tabId: 0, url: "https://zero.example/a", type: "image", responseSize: -1 });
  recordConnection(state, { tabId: 0, url: "https://zero.example/b", type: "image", responseSize: Infinity });
  recordConnection(state, { tabId: 0, url: "https://zero.example/c", type: "image", responseSize: 10 });
  assert.equal(state.get(0).hosts.get("zero.example").bytes, 10);
  // Bounded.
  for (let i = 0; i < MAX_HOSTS; i += 1) recordConnection(state, { tabId: 9, url: `https://h${i}.example/`, type: "image" });
  for (let i = MAX_HOSTS; i < MAX_HOSTS + 5; i += 1) assert.equal(recordConnection(state, { tabId: 9, url: `https://h${i}.example/`, type: "image" }), true, "counted past the cap");
  assert.equal(state.get(9).hosts.size, MAX_HOSTS);
  assert.equal(connectionRows(state.get(9)).more, 5);
  recordConnection(state, { tabId: 9, url: "https://h0.example/again", type: "image" });
  assert.equal(state.get(9).hosts.get("h0.example").requests, 2, "a listed host still counts past the cap");
  assert.deepEqual(connectionRows(undefined), { page: "", more: 0, sites: 0, trackers: 0, rows: [], heavy: [], failed: [] });
  assert.deepEqual([0, 999, 1000, 12_499, 3_400_000].map(formatBytes), ["0 B", "999 B", "1 KB", "12 KB", "3.4 MB"]);
  assert.equal(translateText("3 requests · 12 KB · 1 blocked", "fr"), "3 requêtes · 12 Ko · 1 bloquée");
  assert.equal(translateText("1 request · 3.4 MB", "fr"), "1 requête · 3,4 Mo");
  assert.equal(translateText("This tab: 3 hosts, 2 sites, 1 from other sites, 1 classed as trackers by Firefox.", "fr"), "Cet onglet : 3 hôtes, 2 sites, 1 d'autres sites, 1 classés traqueurs par Firefox.");
});

test("connections: recorded only while the panel asks, never for a web page, and forgotten when it stops", async () => {
  let now = 1_000_000;
  const added = [];
  const removed = [];
  const intervals = [];
  const cleared = [];
  const event = () => ({ addListener: (f, filter) => added.push({ f, filter }), removeListener: (f) => removed.push(f) });
  const browser = {
    runtime: { getURL: (p) => `moz-extension://uuid/${p}`, getManifest: () => ({ version: "0.11.0" }) },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    tabs: { query: async () => [] },
    webRequest: { onCompleted: event(), onErrorOccurred: event() },
  };
  const timers = { setTimeout: () => 0, clearTimeout() {}, setInterval: (f, ms) => (intervals.push({ f, ms }), intervals.length), clearInterval: (id) => cleared.push(id) };
  const bg = createBackground(browser, { timers, now: () => now, fetch: async () => Promise.reject(new Error("off")), WebSocketImpl: class { close() {} } });
  const page = { tab: { id: 3, url: "https://evil.example/" }, url: "https://evil.example/" };
  const sidebar = { url: "moz-extension://uuid/sidebar/sidebar.html" };
  assert.equal(added.length, 0, "nothing listens before the panel opens");
  const refused = await bg.handleMessage({ type: MSG.CONNECTIONS, tabId: 3 }, page);
  assert.equal(refused.ok, false);
  assert.equal(added.length, 0, "a web page cannot start it");
  assert.equal((await bg.handleMessage({ type: MSG.CONNECTIONS_STOP }, page)).ok, false);

  const first = await bg.handleMessage({ type: MSG.CONNECTIONS, tabId: 3 }, sidebar);
  assert.equal(first.ok, true);
  assert.equal(first.recording, true);
  assert.equal(added.length, 2, "finished and failed requests");
  assert.deepEqual(added[0].filter, { urls: ["<all_urls>"] });
  added[0].f({ tabId: 3, url: "https://shop.example/", type: "main_frame" });
  added[1].f({ tabId: 3, url: "https://px.ads.example/t.gif", type: "image", error: "NS_ERROR_ABORT" });
  added[0].f({ tabId: -1, url: "https://firefox.settings.services.mozilla.com/v1/", type: "xmlhttprequest" });
  const second = await bg.handleMessage({ type: MSG.CONNECTIONS, tabId: 3 }, sidebar);
  assert.equal(added.length, 2, "asking again adds no second listener");
  assert.deepEqual(second.tab.rows.map((r) => [r.host, r.thirdParty, r.blocked]), [["shop.example", false, 0], ["px.ads.example", true, 1]]);
  assert.deepEqual(second.outside.rows.map((r) => r.host), ["firefox.settings.services.mozilla.com"]);
  // Closed without a word (sidebar shut): stops after the idle time.
  const watchdog = intervals.find((i) => i.ms === CONNECTIONS_IDLE_MS);
  now += CONNECTIONS_IDLE_MS - 1;
  watchdog.f();
  assert.equal(removed.length, 0, "still asked recently");
  now += 2;
  watchdog.f();
  assert.deepEqual(removed, [added[0].f, added[1].f], "both listeners removed");
  assert.equal(cleared.length, 1);
  const after = await bg.handleMessage({ type: MSG.CONNECTIONS, tabId: 3 }, sidebar);
  assert.deepEqual(after.tab.rows, [], "what was recorded is forgotten");
  assert.equal(added.length, 4, "opened again: listening again");
  assert.equal((await bg.handleMessage({ type: MSG.CONNECTIONS_STOP }, sidebar)).ok, true);
  assert.equal(removed.length, 4, "closing the panel stops at once");
});

function fakeDocument() {
  const doc = {
    visibilityState: "visible",
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text), children: [] }),
    createElement(tag) {
      const node = {
        nodeType: 1,
        tagName: tag.toUpperCase(),
        children: [],
        attrs: {},
        listeners: {},
        open: false,
        className: "",
        style: { setProperty() {} },
        ownerDocument: doc,
        _text: null,
        get textContent() {
          return this._text ?? this.children.map((c) => c.textContent).join("");
        },
        set textContent(v) {
          this._text = String(v);
          this.children = [];
        },
        setAttribute(k, v) {
          this.attrs[k] = v;
        },
        addEventListener(type, fn) {
          (this.listeners[type] ??= []).push(fn);
        },
        append(...kids) {
          this._text = null;
          this.children.push(...kids);
        },
        replaceChildren(...kids) {
          this._text = null;
          this.children = kids;
        },
      };
      return node;
    },
  };
  return doc;
}
const all = (node) => [node, ...(node.children ?? []).flatMap(all)];
const settle = () => new Promise((r) => setTimeout(r, 0));

test("the Connections panel asks every 2 s only while open and visible, and stops when closed", async () => {
  const { mountConnections } = await import("../sidebar/connections.mjs");
  const doc = fakeDocument();
  const root = doc.createElement("section");
  const sent = [];
  const reloaded = [];
  const send = async (message) => {
    sent.push(message);
    if (message.type !== MSG.CONNECTIONS) return { ok: true };
    return {
      ok: true,
      tab: { page: "shop.example", more: 2, sites: 2, trackers: 1, heavy: [{ path: "shop.example/hero.jpg", type: "image", status: 200, bytes: 900_000 }], failed: [{ path: "px.ads.example/p.gif", type: "image", status: 0, bytes: 0, error: "blocked" }], rows: [{ host: "shop.example", thirdParty: false, requests: 4, bytes: 120_000, blocked: 0, tracker: null }, { host: "px.ads.example", thirdParty: true, requests: 1, bytes: 0, blocked: 1, tracker: "ad tracker" }] },
      outside: { page: "", more: 0, sites: 0, trackers: 0, rows: [] },
    };
  };
  const browser = { tabs: { query: async () => [{ id: 3 }], reload: async (id) => reloaded.push(id) } };
  const intervals = [];
  const cleared = [];
  const timers = { setInterval: (f, ms) => (intervals.push({ f, ms }), 7), clearInterval: (id) => cleared.push(id) };
  mountConnections(root, { send, browser, timers });
  const details = all(root).find((n) => n.tagName === "DETAILS");
  assert.equal(details.open, false, "closed by default");
  assert.equal(sent.length, 0, "closed: nothing asked, so nothing recorded");
  details.open = true;
  details.listeners.toggle[0]();
  await settle();
  assert.deepEqual(sent.at(-1), { type: MSG.CONNECTIONS, tabId: 3 });
  assert.equal(intervals.length, 1);
  assert.equal(intervals[0].ms, CONNECTIONS_POLL_MS);
  const text = root.textContent;
  assert.match(text, /shop\.example: 2 hosts, 2 sites, 1 from other sites, 1 classed as trackers by Firefox\./);
  assert.match(text, /px\.ads\.exampleother sitead tracker1 request · 0 B · 1 blocked/);
  assert.match(text, /4 requests · 120 KB/);
  assert.match(text, /and 2 more requests to other hosts/);
  assert.match(text, /Heaviest requests/);
  assert.match(text, /shop\.example\/hero\.jpgimage · HTTP 200 · 900 KB/);
  assert.match(text, /px\.ads\.example\/p\.gifimage · blocked/);
  assert.match(text, /None since the panel opened\./);
  doc.visibilityState = "hidden";
  const before = sent.length;
  intervals[0].f();
  await settle();
  assert.equal(sent.length, before, "a hidden sidebar does not ask");
  doc.visibilityState = "visible";
  intervals[0].f();
  await settle();
  assert.equal(sent.length, before + 1);
  const reload = all(root).find((n) => n.tagName === "BUTTON");
  await reload.listeners.click[0]();
  assert.deepEqual(reloaded, [3]);
  details.open = false;
  details.listeners.toggle[0]();
  assert.deepEqual(cleared, [7]);
  assert.deepEqual(sent.at(-1), { type: MSG.CONNECTIONS_STOP });
});

test("the inspector: the heaviest requests and the failed ones, never the query", () => {
  assert.equal(requestPath("https://shop.test/a/b.js?token=secret#x"), "shop.test/a/b.js");
  assert.equal(requestPath("nope"), "");
  const long = requestPath(`https://shop.test/${"p".repeat(300)}`);
  assert.equal(long.length, MAX_PATH_CHARS);
  assert.ok(long.endsWith("…"));
  assert.equal(requestPath(`https://a.test/${"p".repeat(MAX_PATH_CHARS - 7)}`).length, MAX_PATH_CHARS, "exactly the limit is kept whole");
  assert.ok(!requestPath(`https://a.test/${"p".repeat(MAX_PATH_CHARS - 7)}`).endsWith("…"));
  const state = new Map();
  recordConnection(state, { tabId: 1, type: "main_frame", url: "https://shop.test/", statusCode: 200, responseSize: 5000 });
  for (let i = 0; i < MAX_HEAVY + 5; i++) recordConnection(state, { tabId: 1, type: "image", url: `https://cdn.shop.test/${i}.jpg?sig=abc`, statusCode: 200, responseSize: 1000 * (i + 1) });
  recordConnection(state, { tabId: 1, type: "script", url: "https://shop.test/x.js", statusCode: 200, responseSize: 0 });
  recordConnection(state, { tabId: 1, type: "xmlhttprequest", url: "https://api.shop.test/cart?id=9", statusCode: 404, responseSize: 120 });
  recordConnection(state, { tabId: 1, type: "script", url: "https://px.ads.test/t.js", error: "NS_ERROR_TRACKING_URI" });
  recordConnection(state, { tabId: 1, type: "image", url: "https://down.test/a.png", error: "NS_ERROR_NET_TIMEOUT" });
  recordConnection(state, { tabId: 1, type: "image", url: "https://e.test/500", statusCode: 500, responseSize: 0 });
  recordConnection(state, { tabId: 1, type: "image", url: "https://e.test/399", statusCode: 399, responseSize: 0 });
  recordConnection(state, { tabId: 1, type: "image", url: "https://e.test/400", statusCode: 400, responseSize: 0 });
  const view = connectionRows(state.get(1));
  assert.equal(view.heavy.length, MAX_HEAVY);
  assert.deepEqual(view.heavy[0], { path: "cdn.shop.test/14.jpg", type: "image", status: 200, bytes: 15000 });
  assert.ok(view.heavy.every((r, i) => i === 0 || view.heavy[i - 1].bytes >= r.bytes), "heaviest first");
  assert.ok(!JSON.stringify(view).includes("sig=") && !JSON.stringify(view).includes("id=9"), "no query anywhere");
  assert.deepEqual(
    view.failed.map((r) => [r.path, r.status, r.error]),
    [
      ["e.test/400", 400, ""],
      ["e.test/500", 500, ""],
      ["down.test/a.png", 0, "net_timeout"],
      ["px.ads.test/t.js", 0, "blocked"],
      ["api.shop.test/cart", 404, ""],
    ],
    "newest first; 399 is not a failure",
  );
  assert.equal(state.get(1).hosts.get("cdn.shop.test").bytes, 120_000, "host bytes still add up");
  for (let i = 0; i < MAX_FAILED + 3; i++) recordConnection(state, { tabId: 1, type: "image", url: `https://e.test/${i}`, statusCode: 404 });
  assert.equal(connectionRows(state.get(1)).failed.length, MAX_FAILED);
  recordConnection(state, { tabId: 1, type: "main_frame", url: "https://next.test/", statusCode: 200, responseSize: 10 });
  assert.equal(connectionRows(state.get(1)).failed.length, 0, "a new page starts again");
  assert.deepEqual(connectionRows(undefined).heavy, []);
  assert.deepEqual(recordConnection(new Map(), { tabId: 2, url: "https://a.test/", type: "image" }) && [], []);
  const empty = new Map();
  recordConnection(empty, { tabId: 2, url: "https://a.test/", type: undefined, statusCode: 404 });
  assert.equal(connectionRows(empty.get(2)).failed[0].type, "other");
  // Past MAX_HOSTS the request is still inspected.
  const full = new Map();
  for (let i = 0; i <= MAX_HOSTS; i++) recordConnection(full, { tabId: 3, type: "image", url: `https://h${i}.test/`, statusCode: 200, responseSize: 1 });
  recordConnection(full, { tabId: 3, type: "image", url: "https://late.test/big", statusCode: 200, responseSize: 99_999 });
  assert.equal(connectionRows(full.get(3)).heavy[0].path, "late.test/big");
  assert.equal(translateText("image · HTTP 404 · blocked", "fr"), "image · HTTP 404 · bloquée");
  assert.equal(translateText("script · blocked · 3 KB", "fr"), "script · bloquée · 3 KB");
  assert.equal(translateText("Heaviest requests", "fr"), "Requêtes les plus lourdes");
  assert.equal(translateText("image · HTTP 404 · blocked", "en"), "image · HTTP 404 · blocked");
});
