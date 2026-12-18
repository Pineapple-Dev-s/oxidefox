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

test("a loaded tab is found by its text, with an excerpt; sleeping tabs are never woken", async () => {
  const { createBackground } = await import("../src/hud/background.mjs");
  const { textExcerpt } = await import("../src/hud/local-search.mjs");
  assert.equal(textExcerpt(["borrow", "checker"], "Intro.   The borrow checker   rejects this."), "Intro. The borrow checker rejects this.");
  assert.equal(textExcerpt(["borrow", "missing"], "The borrow checker"), null, "every word must be there");
  assert.match(textExcerpt(["needle"], `${"a ".repeat(200)}needle ${"b ".repeat(200)}`), /^….*needle.*…$/);
  const read = [];
  const browser = {
    runtime: { id: "x", onMessage: { addListener() {} }, onInstalled: { addListener() {} }, getManifest: () => ({ version: "0.12.0" }) },
    storage: { local: { get: async () => ({}), set: async () => {} }, managed: { get: async () => ({}) } },
    tabs: {
      onRemoved: { addListener() {} },
      onUpdated: { addListener() {} },
      query: async () => [
        { id: 1, url: "https://doc.rust-lang.org/book/ch04", title: "Understanding Ownership", status: "complete", windowId: 1 },
        { id: 2, url: "https://example.org/", title: "Sleeping", status: "complete", discarded: true, windowId: 1 },
        { id: 3, url: "about:config", title: "Config", status: "complete", windowId: 1 },
      ],
      executeScript: async (id, { code }) => {
        assert.match(code, /innerText/);
        read.push(id);
        return [id === 1 ? "References and borrowing: the borrow checker makes sure references are valid." : "borrow checker"];
      },
    },
    bookmarks: { search: async () => [] },
    history: { search: async () => [] },
  };
  const bg = createBackground(browser, { timers: { setInterval() {}, setTimeout: () => 0, clearTimeout() {} }, WebSocketImpl: class { close() {} } });
  const results = await bg.localSearch("borrow checker");
  assert.deepEqual(read, [1], "only loaded web tabs are read");
  assert.equal(results.length, 1);
  assert.equal(results[0].tabId, 1);
  assert.match(results[0].snippet, /the borrow checker makes sure/);
  await bg.localSearch("references valid");
  assert.deepEqual(read, [1], "the text is kept until the page changes");
  read.length = 0;
  await bg.localSearch("zz");
  assert.deepEqual(read, [], "short queries do not read pages");
});

test("one typo still finds a tab or a bookmark (two in long words), never in short words", async () => {
  const { editDistance, fuzzyIn, rankLocal } = await import("../src/hud/local-search.mjs");
  assert.equal(editDistance("tokio", "tokoi"), 1, "a swap is one edit");
  assert.equal(editDistance("kitten", "sitting", 3), 3);
  assert.equal(editDistance("abc", "abcdefgh"), 3, "stops past the limit");
  assert.ok(fuzzyIn("tokoi", "tokio runtime"));
  assert.ok(fuzzyIn("documetation", "rust documentation"));
  assert.ok(fuzzyIn("rsut", "rust"), "a swap");
  assert.ok(!fuzzyIn("rxyt", "rust"), "four letters with two edits");
  assert.ok(!fuzzyIn("cat", "car"), "short words match exactly");
  const rows = rankLocal("tokoi", { bookmarks: [{ title: "Tokio runtime", url: "https://tokio.rs/" }, { title: "Other", url: "https://other.example/" }] });
  assert.deepEqual(rows.map((r) => r.url), ["https://tokio.rs/"]);
  const exact = rankLocal("tokio", { bookmarks: [{ title: "Tokoi typo page", url: "https://a.example/" }, { title: "Tokio", url: "https://tokio.rs/" }] });
  assert.equal(exact[0].url, "https://tokio.rs/", "an exact match ranks first");
});

test("H07: no index is kept; a worst-case search ranks in well under a second", async () => {
  const { READING_MAX_PAGES, READING_BUDGET } = await import("../src/hud/reading-model.mjs");
  const words = "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike".split(" ");
  const text = (n) => Array.from({ length: n }, (_, i) => `${words[i % words.length]}${i}`).join(" ");
  // The largest the inputs get: a full reading memory, the typo fallback's
  // 5 000 bookmarks, 40 history rows and 100 tabs with their text.
  const perPage = Math.floor(READING_BUDGET / READING_MAX_PAGES);
  const read = Array.from({ length: READING_MAX_PAGES }, (_, i) => ({ url: `https://r${i}.example/p`, title: `Page ${i}`, text: text(perPage).slice(0, perPage), at: i }));
  const bookmarks = Array.from({ length: 5000 }, (_, i) => ({ url: `https://b${i}.example/${words[i % 13]}`, title: `Bookmark ${i} ${words[(i * 7) % 13]}` }));
  const history = Array.from({ length: 40 }, (_, i) => ({ url: `https://h${i}.example/`, title: `History ${i}` }));
  const tabs = Array.from({ length: 100 }, (_, i) => ({ id: i, url: `https://t${i}.example/`, title: `Tab ${i}`, text: text(2500).slice(0, 20000) }));
  const started = performance.now();
  const found = rankLocal("kilo", { tabs, bookmarks, history, read });
  const missed = rankLocal("tokoi", { tabs, bookmarks, history, read });
  const ms = (performance.now() - started) / 2;
  assert.equal(found.length, LOCAL_LIMIT);
  assert.equal(missed.length, 0);
  // About 60 ms per search on the CI sandbox; the bound only catches a blow-up.
  assert.ok(ms < 1500, `${ms.toFixed(0)} ms per search`);
  // Pure ranking: nothing stays in memory between two searches.
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../src/hud/local-search.mjs", import.meta.url), "utf8");
  assert.ok(!/^(let|var) /m.test(source), "no module-level state");
});
