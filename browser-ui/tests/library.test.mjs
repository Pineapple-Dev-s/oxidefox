import test from "node:test";
import assert from "node:assert/strict";
import {
  LIBRARY_KEYS,
  READING_MAX,
  addToReadingList,
  bookmarkKey,
  deadBookmarks,
  duplicateBookmarks,
  extensionReport,
  flattenBookmarks,
  removeFromReadingList,
  saveSession,
  sessionTabs,
  setStartupSession,
  startupTabs,
} from "../src/hud/library-model.mjs";
import { createBackground } from "../src/hud/background.mjs";
import { planCommand } from "../src/hud/protocol.mjs";

const tree = [
  {
    id: "root",
    children: [
      { id: "toolbar", title: "Bookmarks Toolbar", children: [{ id: "1", title: "MDN", url: "https://developer.mozilla.org/en-US/" }, { id: "s", type: "separator" }] },
      {
        id: "menu",
        title: "Bookmarks Menu",
        children: [
          { id: "2", title: "MDN again", url: "https://www.developer.mozilla.org/en-US?utm_source=x#top" },
          { id: "3", title: "Rust", url: "https://www.rust-lang.org/" },
          { id: "4", title: "Gone", url: "https://gone.example/page" },
        ],
      },
    ],
  },
];

test("bookmark duplicates ignore www, fragments, trailing slashes and tracking", () => {
  assert.equal(bookmarkKey("https://WWW.Example.org/a/?utm_medium=m&q=1#x"), "https://example.org/a?q=1");
  const flat = flattenBookmarks(tree);
  assert.deepEqual(flat.map((b) => b.id), ["1", "2", "3", "4"]);
  assert.equal(flat[0].folder, "Bookmarks Toolbar");
  const groups = duplicateBookmarks(flat);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].items.map((b) => b.id), ["1", "2"]);
  const dead = deadBookmarks(flat, [{ url: "https://gone.example/page", verdict: "dead", status: 404 }, { url: "https://www.rust-lang.org/", verdict: "ok", status: 200 }]);
  assert.deepEqual(dead.map((b) => [b.id, b.status]), [["4", 404]]);
});

test("the reading list and named sessions keep web pages only", () => {
  let list = addToReadingList([], { url: "https://a.example/", title: "A" }, 1);
  list = addToReadingList(list, { url: "about:config", title: "nope" }, 2);
  list = addToReadingList(list, { url: "https://b.example/", title: "B" }, 3);
  list = addToReadingList(list, { url: "https://a.example/", title: "A" }, 4);
  assert.deepEqual(list.map((i) => i.url), ["https://a.example/", "https://b.example/"]);
  assert.deepEqual(removeFromReadingList(list, "https://a.example/").map((i) => i.url), ["https://b.example/"]);
  let long = [];
  for (let i = 0; i < READING_MAX + 5; i += 1) long = addToReadingList(long, { url: `https://e.example/${i}` }, i);
  assert.equal(long.length, READING_MAX);

  const tabs = [{ url: "https://mail.example/", title: "Mail", pinned: true }, { url: "about:blank" }, { url: "https://docs.example/" }];
  let sessions = saveSession([], " Work ", tabs, 10);
  assert.equal(sessions[0].name, "Work");
  assert.deepEqual(sessionTabs(sessions[0]), [{ url: "https://mail.example/", pinned: true }, { url: "https://docs.example/", pinned: false }]);
  sessions = saveSession(sessions, "Work", [{ url: "https://x.example/" }], 11);
  assert.equal(sessions.length, 1, "the same name replaces");
  assert.throws(() => saveSession(sessions, "  ", tabs, 12), /name/);
  assert.throws(() => saveSession(sessions, "Empty", [{ url: "about:home" }], 12), /no web page/);
  assert.deepEqual(sessionTabs({ tabs: [{ url: "javascript:alert(1)" }] }), []);
});

test("extensions without updates or outside AMO come first", () => {
  const day = 86400000;
  const now = Date.parse("2026-12-01T00:00:00Z");
  const report = extensionReport(
    [
      { id: "oxidefox@oxidefox.dev", name: "OxideFox", type: "extension", enabled: true },
      { id: "uBlock0@raymondhill.net", name: "uBlock Origin", type: "extension", enabled: true, installType: "admin" },
      { id: "old@example", name: "Old", type: "extension", enabled: true },
      { id: "side@example", name: "Side", type: "extension", enabled: false, installType: "sideload" },
      { id: "theme@example", name: "Theme", type: "theme" },
    ],
    [
      { id: "uBlock0@raymondhill.net", listed: true, lastUpdated: new Date(now - 10 * day).toISOString() },
      { id: "old@example", listed: true, lastUpdated: new Date(now - 800 * day).toISOString() },
      { id: "side@example", listed: false, lastUpdated: null },
    ],
    now,
  );
  assert.deepEqual(report.map((x) => [x.name, x.state]), [["Old", "stale"], ["Side", "unlisted"], ["uBlock Origin", "ok"]]);
  assert.equal(report[1].enabled, false);
});

test("Read Later adds the current tab from the command bar", async () => {
  const stored = {};
  const browser = {
    runtime: { onMessage: { addListener() {} } },
    tabs: { get: async (id) => ({ id, url: "https://news.example/story", title: "Story" }), query: async () => [{ id: 3, url: "https://news.example/story", title: "Story" }] },
    storage: { local: { get: async (key) => ({ [key]: stored[key] }), set: async (obj) => Object.assign(stored, obj) } },
  };
  const bg = createBackground(browser, { now: () => 42 });
  const reply = await bg.runCommand("read-later", { tabId: 3 });
  assert.equal(reply.ok, true, JSON.stringify(reply));
  assert.deepEqual(stored[LIBRARY_KEYS.reading], [{ url: "https://news.example/story", title: "Story", added: 42 }]);
  assert.ok(planCommand("open-library"));
  const library = await bg.runCommand("open-library", { tabId: 3 });
  assert.equal(library.panel, "library");
  assert.equal(stored["oxidefox:panel"], "library");
});

test("a session can open at every start, without doubling restored tabs", async () => {
  let sessions = saveSession([], "Daily", [{ url: "https://mail.example/", pinned: true }, { url: "https://agenda.example/" }], 1);
  sessions = saveSession(sessions, "Other", [{ url: "https://other.example/" }], 2);
  assert.deepEqual(startupTabs(sessions, []), [], "none until one is chosen");
  sessions = setStartupSession(sessions, "Daily");
  assert.deepEqual(sessions.filter((s) => s.startup).map((s) => s.name), ["Daily"]);
  assert.deepEqual(startupTabs(sessions, [{ url: "https://www.mail.example" }]), [{ url: "https://agenda.example/", pinned: false }]);
  assert.equal(setStartupSession(sessions, null).some((s) => s.startup), false);

  const created = [];
  const stored = { [LIBRARY_KEYS.sessions]: sessions };
  const browser = {
    runtime: { onMessage: { addListener() {} } },
    tabs: { query: async () => [], create: async (opts) => (created.push(opts), { id: created.length }) },
    storage: { local: { get: async (key) => ({ [key]: stored[key] }), set: async (obj) => Object.assign(stored, obj) } },
  };
  const bg = createBackground(browser, {});
  assert.equal(await bg.openStartupSession(), 2);
  assert.deepEqual(created.map((c) => [c.url, c.pinned]), [["https://mail.example/", true], ["https://agenda.example/", false]]);
});

test("the extension check names the risky permissions, in French too", async () => {
  const { extensionRisks, extensionReport, RISKY_PERMISSIONS } = await import("../src/hud/library-model.mjs");
  const { translateText } = await import("../src/hud/sidebar-i18n.mjs");
  assert.deepEqual(extensionRisks({ permissions: ["storage", "nativeMessaging", "cookies"], hostPermissions: ["*://*/*"] }), ["<all_urls>", "nativeMessaging", "cookies"]);
  assert.deepEqual(extensionRisks({ permissions: ["storage", "tabs"], hostPermissions: ["https://example.org/*"] }), []);
  const [row] = extensionReport([{ id: "a@b", name: "A", type: "extension", permissions: ["proxy"], hostPermissions: [] }], [], Date.now());
  assert.deepEqual(row.risks, ["proxy"]);
  assert.equal(translateText(`Can: ${RISKY_PERMISSIONS.proxy}, ${RISKY_PERMISSIONS.cookies}`, "fr"), "Peut : faire passer votre trafic par ailleurs, lire les cookies");
});
