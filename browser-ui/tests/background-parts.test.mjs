// JS01: the parts that left background.mjs, tested on their own with a
// fake `browser` (the background tests still drive them through the hub).

import { test } from "node:test";
import assert from "node:assert/strict";
import { createPageTools, PAGE_TOOLS } from "../src/hud/page-tools.mjs";
import { createConnectionWatch } from "../src/hud/connections-watch.mjs";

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
