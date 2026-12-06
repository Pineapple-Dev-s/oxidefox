import test from "node:test";
import assert from "node:assert/strict";
import { rankLocal, scoreLocal, openableUrl, LOCAL_LIMIT } from "../src/hud/local-search.mjs";
import { createBackground } from "../src/hud/background.mjs";
import { MSG, planCommand } from "../src/hud/protocol.mjs";

test("local search ranks open tabs, bookmarks and history, one row per address", () => {
  const rows = rankLocal("rust book", {
    tabs: [{ id: 4, windowId: 1, title: "The Rust Programming Language - book", url: "https://doc.rust-lang.org/book/" }],
    bookmarks: [
      { title: "Rust book", url: "https://doc.rust-lang.org/book" },
      { title: "Folder" },
      { title: "rust book trap", url: "javascript:alert(1)" },
    ],
    history: [
      { title: "Rust by Example", url: "https://doc.rust-lang.org/rust-by-example/", visitCount: 50 },
      { title: "The book of Rust tips", url: "https://blog.example/rust", visitCount: 1 },
    ],
  });
  assert.equal(rows[0].kind, "tab", "the open tab wins over its bookmark");
  assert.equal(rows[0].tabId, 4);
  assert.equal(rows.filter((r) => r.url.startsWith("https://doc.rust-lang.org/book")).length, 1);
  assert.ok(rows.every((r) => openableUrl(r.url)), "no javascript: result");
  assert.ok(!rows.some((r) => r.title === "Rust by Example"), "every word must match");
  assert.deepEqual(rankLocal("   ", { tabs: [{ title: "x", url: "https://x.example" }] }), []);
  assert.equal(scoreLocal(["zzz"], "Rust", "https://rust-lang.org"), 0);
  assert.ok(scoreLocal(["rust"], "Rust", "") > scoreLocal(["rust"], "Trusty", ""), "a word start counts more");
  const many = Array.from({ length: 30 }, (_, i) => ({ title: `Docs ${i}`, url: `https://docs.example/${i}` }));
  assert.equal(rankLocal("#docs", { history: many }).length, LOCAL_LIMIT);
});

test("the background gathers local results and opens only safe ones", async () => {
  const created = [];
  const updated = [];
  const browser = {
    runtime: { onMessage: { addListener() {} } },
    tabs: {
      query: async () => [{ id: 9, windowId: 2, index: 0, title: "Mail", url: "https://mail.example/inbox", active: true }],
      create: async (opts) => (created.push(opts), { id: 10 }),
      update: async (id, opts) => (updated.push([id, opts]), { id, windowId: 2 }),
      get: async (id) => ({ id, windowId: 2, index: 0, url: "https://mail.example/inbox" }),
    },
    windows: { update: async () => ({}) },
    bookmarks: { search: async () => [{ title: "Mail archive", url: "https://mail.example/archive" }] },
    history: { search: async () => [{ title: "Mail settings", url: "https://mail.example/settings", visitCount: 3 }] },
  };
  const bg = createBackground(browser, {});
  const reply = await bg.handleMessage({ type: MSG.LOCAL_SEARCH, query: "mail" }, {});
  assert.equal(reply.ok, true);
  assert.deepEqual(reply.results.map((r) => r.kind), ["tab", "bookmark", "history"]);
  assert.ok(planCommand("open-local"));
  const toTab = await bg.runCommand("open-local", { tabId: 9, params: { kind: "tab", tabId: 9 } });
  assert.equal(toTab.ok, true);
  assert.deepEqual(updated[0], [9, { active: true }]);
  const opened = await bg.runCommand("open-local", { tabId: 9, params: { kind: "bookmark", url: "https://mail.example/archive" } });
  assert.equal(opened.ok, true);
  assert.equal(created[0].url, "https://mail.example/archive");
  const refused = await bg.runCommand("open-local", { tabId: 9, params: { kind: "history", url: "javascript:alert(1)" } });
  assert.equal(refused.ok, false);
  assert.equal(created.length, 1);
});
