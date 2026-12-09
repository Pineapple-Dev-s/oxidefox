import { test } from "node:test";
import assert from "node:assert/strict";
import { READING_KEY, READING_DAYS_KEY, DWELL_MS, PAGE_TEXT_MAX, READING_BUDGET, READING_MAX_PAGES, readingDays, mayRemember, readingKey, remember, prune } from "../src/hud/reading-model.mjs";
import { rankLocal } from "../src/hud/local-search.mjs";
import { createBackground } from "../src/hud/background.mjs";

const DAY = 86_400_000;

test("reading memory: off by default, never private windows, banks or webmail", () => {
  assert.equal(readingDays(undefined), 0);
  assert.equal(readingDays("7"), 7);
  assert.equal(readingDays(365), 0, "only the offered choices");
  assert.equal(mayRemember({ url: "https://blog.example/post" }, 0), false, "off");
  assert.equal(mayRemember({ url: "https://blog.example/post" }, 7), true);
  assert.equal(mayRemember({ url: "https://blog.example/post", incognito: true }, 7), false, "private window");
  assert.equal(mayRemember({ url: "https://www.boursorama.com/compte" }, 7), false, "a bank");
  assert.equal(mayRemember({ url: "https://mail.google.com/mail/u/0/" }, 7), false, "webmail");
  assert.equal(mayRemember({ url: "about:config" }, 7), false);
  assert.equal(mayRemember({ url: "file:///C:/doc.html" }, 7), false);
  assert.equal(readingKey("https://a.example/x?y=1#part"), "https://a.example/x?y=1");
});

test("reading memory: refreshed per address, expired after the chosen days, within budget", () => {
  let pages = remember([], { url: "https://a.example/post#intro", title: "A", text: "  The  quick\n brown fox " }, 1000, 7);
  assert.deepEqual(pages, [{ url: "https://a.example/post", title: "A", text: "The quick brown fox", at: 1000 }]);
  pages = remember(pages, { url: "https://a.example/post#end", title: "A", text: "jumps" }, 2000, 7);
  assert.equal(pages.length, 1, "one entry per address");
  assert.equal(pages[0].text, "jumps");
  assert.equal(remember([], { url: "https://b.example/", text: "x".repeat(PAGE_TEXT_MAX + 50) }, 1, 7)[0].text.length, PAGE_TEXT_MAX);
  assert.deepEqual(remember(pages, { url: "https://a.example/post", text: "   " }, 3000, 7), [], "an empty page is dropped");
  // Expiry: a page from 7 days ago is gone with "7 days", kept with "30".
  const old = [{ url: "https://old.example/", title: "o", text: "old", at: 0 }];
  assert.deepEqual(prune(old, 7 * DAY, 7), []);
  assert.equal(prune(old, 7 * DAY - 1, 7).length, 1);
  assert.equal(prune(old, 7 * DAY, 30).length, 1);
  assert.deepEqual(prune(old, 1, 0), [], "off empties it");
  // Budget: the oldest go first.
  const big = Array.from({ length: READING_MAX_PAGES + 5 }, (_, i) => ({ url: `https://p${i}.example/`, title: "", text: "t", at: i }));
  const kept = prune(big, 100, 7);
  assert.equal(kept.length, READING_MAX_PAGES);
  assert.equal(kept[0].url, "https://p5.example/");
  const heavy = Array.from({ length: 3 }, (_, i) => ({ url: `https://h${i}.example/`, title: "", text: "x".repeat(READING_BUDGET / 2), at: i }));
  assert.deepEqual(
    prune(heavy, 10, 7).map((p) => p.url),
    ["https://h1.example/", "https://h2.example/"],
  );
});

test("the command bar finds a closed page by a sentence from the reading memory", () => {
  const read = [{ url: "https://recettes.example/far-breton", title: "Far breton", text: "Préchauffer le four à 200 degrés, beurrer le moule, ajouter les pruneaux." }];
  const found = rankLocal("pruneaux moule", { tabs: [], bookmarks: [], history: [], read });
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, "read");
  assert.match(found[0].snippet, /pruneaux/);
  // An open tab or the history with the same address wins.
  const both = rankLocal("far breton", { tabs: [], bookmarks: [], history: [{ url: "https://recettes.example/far-breton", title: "Far breton" }], read });
  assert.deepEqual(both.map((r) => r.kind), ["history"]);
});

test("the background keeps a page read for 20 seconds, and forgets everything when turned off", async () => {
  const store = { [READING_DAYS_KEY]: 7, [READING_KEY]: [{ url: "https://expired.example/", title: "e", text: "e", at: 0 }] };
  const listeners = [];
  const timers = new Map();
  let nextTimer = 1;
  const tabs = { 3: { id: 3, url: "https://blog.example/rust#top", title: "Rust", status: "complete" } };
  const browser = {
    runtime: { getURL: (p) => p },
    storage: {
      local: {
        get: async (k) => Object.fromEntries((Array.isArray(k) ? k : [k]).map((key) => [key, store[key]])),
        set: async (o) => Object.assign(store, o),
        remove: async (k) => delete store[k],
      },
      onChanged: { addListener: (f) => listeners.push(f) },
    },
    tabs: { get: async (id) => tabs[id] ?? null, executeScript: async () => ["Ownership and borrowing, explained."] },
  };
  const fakeTimers = { setTimeout: (f, ms) => (timers.set(nextTimer, { f, ms }), nextTimer++), clearTimeout: (id) => timers.delete(id), setInterval() {} };
  const bg = createBackground(browser, { timers: fakeTimers, now: () => 30 * DAY });
  assert.equal(await bg.loadReadingMemory(), 7);
  assert.equal(store[READING_KEY], undefined, "the expired page was dropped at start");
  // Loaded, then left before 20 s: nothing kept.
  bg.watchReading(3, { status: "complete" }, tabs[3]);
  assert.equal([...timers.values()][0].ms, DWELL_MS);
  bg.watchReading(3, { url: "https://blog.example/other" }, tabs[3]);
  assert.equal(timers.size, 0, "navigating away cancels");
  // Loaded and kept open: kept.
  bg.watchReading(3, { status: "complete" }, tabs[3]);
  [...timers.values()][0].f();
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(store[READING_KEY], [{ url: "https://blog.example/rust", title: "Rust", text: "Ownership and borrowing, explained.", at: 30 * DAY }]);
  // A private window is never read.
  timers.clear();
  bg.watchReading(4, { status: "complete" }, { url: "https://blog.example/secret", incognito: true });
  assert.equal(timers.size, 0);
  // The command bar finds it.
  const found = await bg.localSearch("borrowing");
  assert.equal(found[0]?.kind, "read");
  // Turned off: erased at once.
  for (const f of listeners) f({ [READING_DAYS_KEY]: { newValue: 0 } }, "local");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(store[READING_KEY], undefined);
  assert.equal(await bg.rememberTab(3, "https://blog.example/rust"), false, "off: nothing is read");
});
