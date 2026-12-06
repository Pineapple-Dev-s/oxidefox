import { test } from "node:test";
import assert from "node:assert/strict";

import { LOCAL_MATCHES, pageScriptMatches, sleepCandidates, sleepMinutes, UNSENT_INPUT_PROBE } from "../src/hud/memory-model.mjs";
import { createBackground } from "../src/hud/background.mjs";

const MIN = 60 * 1000;
const now = 10_000 * MIN;

test("the page loader runs everywhere except in the extreme memory level", () => {
  assert.deepEqual(pageScriptMatches("saver"), ["<all_urls>"]);
  assert.deepEqual(pageScriptMatches(undefined), ["<all_urls>"]);
  assert.deepEqual(pageScriptMatches("extreme"), [...LOCAL_MATCHES]);
  assert.ok(LOCAL_MATCHES.every((m) => /^(\*|https?|file):\/\//.test(m)));
});

test("sleep delays are sane", () => {
  assert.equal(sleepMinutes(30), 30);
  assert.equal(sleepMinutes(0), 0);
  assert.equal(sleepMinutes("x"), 0);
  assert.equal(sleepMinutes(-5), 0);
  assert.equal(sleepMinutes(1e9), 1440);
});

test("only idle background web tabs go to sleep", () => {
  const old = now - 45 * MIN;
  const tabs = [
    { id: 1, url: "https://a.example/", lastAccessed: old },
    { id: 2, url: "https://b.example/", lastAccessed: now - 5 * MIN },
    { id: 3, url: "https://c.example/", lastAccessed: old, active: true },
    { id: 4, url: "https://d.example/", lastAccessed: old, pinned: true },
    { id: 5, url: "https://e.example/", lastAccessed: old, audible: true },
    { id: 6, url: "https://f.example/", lastAccessed: old, discarded: true },
    { id: 7, url: "https://g.example/", lastAccessed: old, sharingState: { camera: true } },
    { id: 8, url: "about:preferences", lastAccessed: old },
    { id: 9, url: "moz-extension://x/pages/start.html", lastAccessed: old },
    { id: 10, url: "https://h.example/", lastAccessed: old, status: "loading" },
    { id: 11, url: "http://localhost:3000/", lastAccessed: old },
  ];
  assert.deepEqual(sleepCandidates(tabs, { now, minutes: 30 }), [1, 11]);
  assert.deepEqual(sleepCandidates(tabs, { now, minutes: 0 }), []);
  const mail = [
    { id: 20, url: "https://mail.example.org/inbox", lastAccessed: old },
    { id: 21, url: "https://app.mail.example.org/", lastAccessed: old },
    { id: 22, url: "https://notmail.example.org/", lastAccessed: old },
    { id: 23, url: "not a url", lastAccessed: old },
  ];
  assert.deepEqual(sleepCandidates(mail, { now, minutes: 30, exceptions: ["mail.example.org"] }), [22], "exceptions and their subdomains stay awake");
});

function fake(managed, unsent = []) {
  const registered = [];
  const discarded = [];
  const intervals = [];
  const browser = {
    runtime: { id: "x", onMessage: { addListener() {} }, onInstalled: { addListener() {} }, getManifest: () => ({ version: "0.6.0" }) },
    storage: {
      local: { get: async () => ({}), set: async () => {} },
      managed: { get: async () => managed },
    },
    contentScripts: { register: async (o) => (registered.push(o), { unregister: async () => {} }) },
    tabs: {
      query: async () => [
        { id: 1, url: "https://a.example/", lastAccessed: now - 60 * MIN },
        { id: 2, url: "https://b.example/", lastAccessed: now - MIN },
      ],
      discard: async (ids) => discarded.push(...ids),
      executeScript: async (id, { code }) => {
        assert.match(code, /defaultValue/);
        if (id === 3) throw new Error("privileged page");
        return [unsent.includes(id)];
      },
    },
  };
  const timers = { setInterval: (f, ms) => intervals.push({ f, ms }), setTimeout: () => 0, clearTimeout() {} };
  const bg = createBackground(browser, { timers, now: () => now, WebSocketImpl: class { close() {} } });
  return { bg, registered, discarded, intervals };
}

test("the background registers the loader and puts idle tabs to sleep", async () => {
  const { bg, registered, discarded } = fake({ memory: "extreme", tabSleepMinutes: 30, sleepExceptions: [] });
  assert.deepEqual(await bg.memorySettings(), { memory: "extreme", tabSleepMinutes: 30, sleepExceptions: [] });
  await bg.registerPageScript("extreme");
  assert.deepEqual(registered[0].matches, [...LOCAL_MATCHES]);
  assert.equal(registered[0].js[0].file, "/src/hud/content-loader.js");
  assert.deepEqual(await bg.sleepTabs(), [], "off until a delay is set");
  bg.setSleepMinutes(30);
  assert.deepEqual(await bg.sleepTabs(), [1]);
  assert.deepEqual(discarded, [1]);
});

test("a tab with unsent text stays awake", async () => {
  const { bg, discarded } = fake({ memory: "saver", tabSleepMinutes: 30, sleepExceptions: [] }, [1]);
  bg.setSleepMinutes(30);
  assert.deepEqual(await bg.sleepTabs(), []);
  assert.deepEqual(discarded, []);
});

test("the unsent-text probe reads typed fields and ignores autofill", () => {
  const page = (fields, active = null) => {
    const document = { querySelectorAll: () => fields, activeElement: active };
    return new Function("document", `return ${UNSENT_INPUT_PROBE};`)(document);
  };
  const field = (value, defaultValue = "", autofill = false) => ({ value, defaultValue, matches: () => autofill });
  assert.equal(page([]), false);
  assert.equal(page([field("Bonjour")]), true);
  assert.equal(page([field("prefilled", "prefilled")]), false, "the page's own value");
  assert.equal(page([field("ana@example.org", "", true)]), false, "auto-filled");
  assert.equal(page([field("   ")]), false);
  assert.equal(page([], { isContentEditable: true, textContent: "Draft" }), true);
});

test("without managed settings the defaults are saver and tabs never sleep", async () => {
  const { bg } = fake(undefined);
  assert.deepEqual(await bg.memorySettings(), { memory: "saver", tabSleepMinutes: 0, sleepExceptions: [] });
});

test("m04 references: any http(s) URL is captured through a background tab", async () => {
  const removed = [];
  const created = [];
  const browser = {
    runtime: { id: "x", onMessage: { addListener() {} } },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    tabs: {
      query: async () => [],
      create: async (o) => (created.push(o), { id: 42 }),
      get: async (id) => ({ id, status: "complete", title: "Reference" }),
      captureTab: async (id) => `data:image/png;base64,${id}`,
      remove: async (id) => removed.push(id),
    },
  };
  const timers = { setTimeout: (f) => (f(), 0), setInterval() {}, clearTimeout() {} };
  const bg = createBackground(browser, { timers, WebSocketImpl: class { close() {} } });
  const r = await bg.captureUrl("https://cross.example/page");
  assert.equal(r.ok, true);
  assert.equal(r.dataUrl, "data:image/png;base64,42");
  assert.deepEqual(created, [{ url: "https://cross.example/page", active: false }]);
  assert.deepEqual(removed, [42], "the temporary tab is closed");
  assert.equal((await bg.captureUrl("javascript:alert(1)")).ok, false);
  assert.equal((await bg.captureUrl("not a url")).ok, false);
});

test("health checks pause while no OxideFox window has the focus", async () => {
  const { bg } = fake({ memory: "saver" });
  assert.equal(await bg.focused(), true, "unknown counts as focused");
  const browser = {
    runtime: { id: "x", onMessage: { addListener() {} } },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    windows: { getLastFocused: async () => ({ focused: false }) },
  };
  const bg2 = createBackground(browser, { timers: { setTimeout: () => 0, clearTimeout() {} }, WebSocketImpl: class { close() {} } });
  assert.equal(await bg2.focused(), false);
  browser.windows.getLastFocused = async () => ({ focused: true });
  assert.equal(await bg2.focused(), true);
});

test(".onion pages go to Tor Browser once and the tab steps back", async () => {
  const { isOnionUrl } = await import("../src/hud/start-model.mjs");
  assert.equal(isOnionUrl("http://abcdef.onion/x"), true);
  assert.equal(isOnionUrl("https://ABC.onion./"), true);
  assert.equal(isOnionUrl("https://onion.example/"), false);
  assert.equal(isOnionUrl("about:blank"), false);
  const calls = [];
  const back = [];
  const browser = {
    runtime: { id: "x", getURL: (p) => p },
    tabs: { goBack: async (id) => back.push(id), create: async () => {} },
    notifications: { create: async () => {} },
  };
  const bg = createBackground(browser, { now: () => 1000, WebSocketImpl: class { close() {} } });
  bg.daemon.call = async (method, params) => (calls.push([method, params]), { result: { opened: true }, via: "daemon" });
  assert.equal(await bg.handleOnion(4, { url: "http://abcdef.onion/" }), true);
  assert.equal(await bg.handleOnion(4, { url: "http://abcdef.onion/" }), false, "once");
  assert.equal(await bg.handleOnion(4, { url: "https://example.org/" }), false);
  assert.deepEqual(calls, [["browser.tor.open", { url: "http://abcdef.onion/" }]]);
  assert.deepEqual(back, [4]);
});

test("a .onion tab without history closes, and a missing Tor Browser is explained in French or English", async () => {
  for (const lang of ["fr-FR", "en-US"]) {
    const removed = [];
    const notes = [];
    const opened = [];
    const browser = {
      runtime: { id: "x", getURL: (p) => p },
      i18n: { getUILanguage: () => lang },
      tabs: {
        // A tab opened straight on the .onion address has nothing to go back to.
        goBack: async () => Promise.reject(new Error("no history")),
        remove: async (id) => removed.push(id),
        create: async (o) => opened.push(o.url),
      },
      notifications: { create: async (id, o) => notes.push([id, o]) },
    };
    const bg = createBackground(browser, { now: () => 5000, WebSocketImpl: class { close() {} } });
    bg.daemon.call = async () => Promise.reject(new Error("Tor Browser is not installed"));
    assert.equal(await bg.handleOnion(7, { url: "http://abcdefghijklmnop.onion/" }), true);
    assert.deepEqual(removed, [7], "the empty tab closes");
    assert.equal(notes.length, 1);
    const [id, note] = notes[0];
    assert.equal(id, "tor:missing");
    if (lang.startsWith("fr")) {
      assert.equal(note.title, "OxideFox : Tor Browser");
      assert.match(note.message, /Impossible d'ouvrir ce site dans Tor Browser .*Installez la version officielle/);
    } else {
      assert.equal(note.title, "OxideFox: Tor Browser");
      assert.match(note.message, /Could not open this site in Tor Browser .*Install the official one/);
    }
    assert.equal(opened.length, 1, "the download page opens");
    assert.match(opened[0], /torproject\.org/);
  }
});
