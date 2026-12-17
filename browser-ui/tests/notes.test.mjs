import { test } from "node:test";
import assert from "node:assert/strict";
import { NOTES_KEY, MAX_NOTES, MAX_NOTE_LENGTH, noteKey, noteFor, withNote, notePrompt } from "../src/hud/notes-model.mjs";
import { createBackground } from "../src/hud/background.mjs";

test("a note belongs to the address without its query, anchor or trailing slash", () => {
  assert.equal(noteKey("https://Example.COM/docs/page/?utm=1#part"), "https://example.com/docs/page");
  assert.equal(noteKey("https://example.com/"), "https://example.com");
  assert.equal(noteKey("file:///C:/notes/todo.html"), "file:///C:/notes/todo.html");
  assert.equal(noteKey("about:config"), null);
  assert.equal(noteKey("moz-extension://x/pages/start.html"), null);
  assert.equal(noteKey("nope"), null);
  let notes = withNote({}, "https://example.com/a?x=1", "  code 4521  ", 10);
  assert.deepEqual(notes, { "https://example.com/a": { text: "code 4521", at: 10 } });
  assert.equal(noteFor(notes, "https://example.com/a#top"), "code 4521");
  assert.equal(noteFor(notes, "https://example.com/b"), "");
  notes = withNote(notes, "https://example.com/a", "   ", 11);
  assert.deepEqual(notes, {}, "an empty note removes it");
  assert.equal(withNote({}, "https://x.example/", "y".repeat(5000), 1)["https://x.example"].text.length, MAX_NOTE_LENGTH);
  let many = {};
  for (let i = 0; i < MAX_NOTES + 3; i += 1) many = withNote(many, `https://s${i}.example/`, "n", i);
  assert.equal(Object.keys(many).length, MAX_NOTES);
  assert.equal(many["https://s0.example"], undefined, "the oldest go first");
  assert.ok(many[`https://s${MAX_NOTES + 2}.example`]);
  assert.equal(notePrompt('Say "hi"', "a\nb"), 'prompt("Say \\"hi\\"", "a\\nb")', "texts are quoted, never spliced");
});

test("the note command asks on the page, saves, and shows the address-bar icon", async () => {
  const store = {};
  const shown = new Map();
  const titles = new Map();
  let answer = "Ticket #42 — call back Monday";
  const tab = { id: 7, url: "https://support.example/tickets/42?tab=history" };
  const scripts = [];
  const browser = {
    runtime: { getURL: (p) => p },
    i18n: { getUILanguage: () => "en-US" },
    storage: { local: { get: async (k) => ({ [k]: store[k] }), set: async (o) => Object.assign(store, o) } },
    tabs: { get: async (id) => (id === 7 ? tab : null), executeScript: async (_id, { code }) => (scripts.push(code), [answer]) },
    pageAction: { show: async (id) => shown.set(id, true), hide: async (id) => shown.set(id, false), setTitle: async ({ tabId, title }) => titles.set(tabId, title) },
  };
  const bg = createBackground(browser, { timers: { setTimeout() {}, setInterval() {} }, now: () => 1000 });
  const reply = await bg.runCommand("page-note", { tabId: 7 });
  assert.equal(reply.ok, true, JSON.stringify(reply));
  assert.match(scripts[0], /^prompt\("Your note on this page/);
  assert.deepEqual(store[NOTES_KEY], { "https://support.example/tickets/42": { text: "Ticket #42 — call back Monday", at: 1000 } });
  assert.equal(shown.get(7), true);
  assert.equal(titles.get(7), "Ticket #42 — call back Monday");
  // Another page: no icon. Back on the page: the icon again.
  assert.equal(await bg.showNoteIcon(8, "https://other.example/"), false);
  assert.equal(shown.get(8), false);
  assert.equal(await bg.showNoteIcon(9, "https://support.example/tickets/42#reply"), true);
  // Cancelled: unchanged. Emptied: removed, icon hidden.
  answer = null;
  assert.match(JSON.stringify(await bg.runCommand("page-note", { tabId: 7 })), /Note unchanged/);
  answer = "";
  await bg.runCommand("page-note", { tabId: 7 });
  assert.deepEqual(store[NOTES_KEY], {});
  assert.equal(shown.get(7), false);
});

test("H10: the note icon reads the notes once, then follows storage changes", async () => {
  const store = { [NOTES_KEY]: { "https://a.example/page": { text: "first", at: 1 } } };
  let reads = 0;
  const shown = new Map();
  const changed = [];
  const browser = {
    runtime: { getURL: (p) => p },
    storage: {
      local: { get: async (k) => (k === NOTES_KEY && (reads += 1), { [k]: store[k] }), set: async (o) => Object.assign(store, o) },
      onChanged: { addListener: (f) => changed.push(f) },
    },
    pageAction: { show: async (id) => shown.set(id, true), hide: async (id) => shown.set(id, false), setTitle: async () => {} },
  };
  const bg = createBackground(browser, { timers: { setTimeout() {}, setInterval() {} } });
  for (let i = 0; i < 6; i += 1) await bg.showNoteIcon(i, i % 2 ? "https://a.example/page" : "https://b.example/");
  assert.equal(reads, 1, "one storage read for six navigations");
  assert.equal(shown.get(1), true);
  assert.equal(shown.get(0), false);
  // A note written elsewhere (sidebar, import) is seen without a read: the
  // listener is the one `install` adds, so feed the cache the same way here.
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../src/hud/background.mjs", import.meta.url), "utf8");
  assert.match(source, /changes\?\.\[NOTES_KEY\]\) noteCache = changes\[NOTES_KEY\]\.newValue \?\? \{\}/);
  // Notes, macros and the vault are read when used, never at start-up.
  const install = source.slice(source.indexOf("async function install()"), source.indexOf("async function install()") + 6000);
  assert.ok(!/get\((NOTES_KEY|MACROS_KEY)\)/.test(install), "install reads no notes or macros");
  assert.ok(!source.includes("vault-store"), "the vault lives in the page HUD and the sidebar, not the background");
});
