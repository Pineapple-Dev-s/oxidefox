import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SNIPPETS_KEY, MAX_SNIPPETS, MAX_CODE, SNIPPET_STRINGS, cleanPattern, siteMatches, makeSnippet, snippetList, snippetsFor, saveSnippet, removeSnippet, wrapScript } from "../src/hud/snippet-model.mjs";
import { createBackground } from "../src/hud/background.mjs";
import { MSG } from "../src/hud/protocol.mjs";
import { translate } from "../src/hud/hud-i18n.mjs";

test("site patterns: hosts, subdomains, ports, every site; nothing else", () => {
  assert.equal(cleanPattern(" Example.COM "), "example.com");
  assert.equal(cleanPattern("https://www.example.com/path?q#x"), "www.example.com");
  assert.equal(cleanPattern("*.example.com"), "example.com");
  assert.equal(cleanPattern("localhost:3000"), "localhost:3000");
  assert.equal(cleanPattern("*"), "*");
  for (const bad of ["", "   ", "exa mple.com", ".example.com", "example.com.", "a..b", "javascript:alert(1)", "localhost:123456", null]) assert.equal(cleanPattern(bad), null, String(bad));
  assert.equal(siteMatches("example.com", "https://example.com/"), true);
  assert.equal(siteMatches("example.com", "https://docs.example.com/x"), true);
  assert.equal(siteMatches("example.com", "https://notexample.com/"), false);
  assert.equal(siteMatches("example.com", "https://example.com.evil.net/"), false);
  assert.equal(siteMatches("localhost:3000", "http://localhost:3000/app"), true);
  assert.equal(siteMatches("localhost:3000", "http://localhost:4000/"), false);
  assert.equal(siteMatches("*", "http://any.test/"), true);
  assert.equal(siteMatches("*", "about:config"), false);
  assert.equal(siteMatches("*", "file:///etc/passwd"), false);
  assert.equal(siteMatches("example.com", "moz-extension://x/pages/start.html"), false);
  assert.equal(siteMatches("example.com", "not a url"), false);
});

test("a snippet is checked before it is kept", () => {
  const id = () => "fixed";
  assert.deepEqual(makeSnippet({ site: "https://Example.com/x", kind: "css", code: "body{}" }, id), { id: "fixed", name: "CSS · example.com", site: "example.com", kind: "css", code: "body{}", auto: false });
  assert.deepEqual(makeSnippet({ id: "a1", name: "  Big   text ", site: "*", kind: "js", code: "x()", auto: true }, id), { id: "a1", name: "Big text", site: "*", kind: "js", code: "x()", auto: true });
  assert.equal(makeSnippet({ site: "*", kind: "js", code: "x", auto: "yes" }).auto, false);
  assert.equal(makeSnippet({ name: "n".repeat(200), site: "*", kind: "css", code: "x" }).name.length, 80);
  assert.match(makeSnippet({ site: "bad site", kind: "css", code: "x" }).error, /site must be a host/);
  assert.match(makeSnippet({ site: "*", kind: "html", code: "x" }).error, /CSS or JavaScript/);
  assert.match(makeSnippet({ site: "*", kind: "css", code: "   " }).error, /empty/);
  assert.match(makeSnippet({ site: "*", kind: "css", code: "x".repeat(MAX_CODE + 1) }).error, /100,000/);
  assert.equal(makeSnippet({ site: "*", kind: "css", code: "x".repeat(MAX_CODE) }).code.length, MAX_CODE);
  assert.match(makeSnippet(null).error, /site/);
  assert.match(makeSnippet({ site: "*", kind: "css", code: "x" }).id, /^[a-z0-9]{1,8}$/);
});

test("the list: well-formed only, per page, saved, replaced, removed, bounded", () => {
  const a = { id: "a", name: "A", site: "example.com", kind: "css", code: "a{}", auto: true };
  const b = { id: "b", name: "B", site: "*", kind: "js", code: "b()", auto: false };
  const junk = [null, { id: 1 }, { id: "c", code: "x", kind: "html", site: "*" }, { id: "d", code: "x", kind: "css", site: "Example.com" }];
  assert.deepEqual(snippetList([a, ...junk, b]), [a, b]);
  assert.deepEqual(snippetList("nope"), []);
  assert.deepEqual(snippetsFor([a, b], "https://www.example.com/"), [a, b]);
  assert.deepEqual(snippetsFor([a, b], "https://www.example.com/", { autoOnly: true }), [a]);
  assert.deepEqual(snippetsFor([a, b], "https://other.test/"), [b]);
  assert.deepEqual(snippetsFor([a, b], "about:blank"), []);
  let list = saveSnippet([], a);
  list = saveSnippet(list, b);
  assert.deepEqual(list.map((s) => s.id), ["b", "a"]);
  list = saveSnippet(list, { ...a, code: "a{color:red}" });
  assert.deepEqual(list.map((s) => [s.id, s.code]), [["b", "b()"], ["a", "a{color:red}"]]);
  assert.deepEqual(saveSnippet(list, { ...b, name: "B2" }).map((s) => s.name), ["B2", "A"]);
  assert.deepEqual(removeSnippet(list, "b").map((s) => s.id), ["a"]);
  assert.deepEqual(removeSnippet(null, "b"), []);
  const full = Array.from({ length: MAX_SNIPPETS }, (_, i) => ({ ...b, id: `s${i}` }));
  assert.match(saveSnippet(full, { ...b, id: "new" }).error, /At most 100 snippets/);
  assert.equal(saveSnippet(full, { ...b, id: "s5", name: "edited" })[5].name, "edited");
});

test("a JavaScript snippet runs in its own function and reports its error", async () => {
  const vm = await import("node:vm");
  const logged = [];
  const context = { console: { error: (...a) => logged.push(a.map(String).join(" ")) }, out: [] };
  vm.runInNewContext(wrapScript({ name: "Mine", code: "const x = 1; out.push(x); throw new Error('boom');" }), context);
  vm.runInNewContext(wrapScript({ name: "Second", code: "const x = 2; out.push(x);" }), context);
  assert.deepEqual([...context.out], [1, 2]);
  assert.equal(logged.length, 1);
  assert.match(logged[0], /^\[OxideFox snippet\] Mine: Error: boom$/);
  assert.match(wrapScript({ name: 'a"b', code: "" }), /"\[OxideFox snippet\] a\\"b:"/);
});

/** A background whose tabs record the CSS and scripts they get. */
function snippetBrowser(stored) {
  const store = { [SNIPPETS_KEY]: stored };
  const ran = [];
  const created = [];
  const listeners = { updated: [], changed: [] };
  const browser = {
    runtime: { id: "x", getURL: (p) => `moz-extension://uuid/${p}`, onMessage: { addListener() {} } },
    storage: {
      local: { get: async (k) => ({ [k]: store[k] }), set: async (o) => Object.assign(store, o) },
      onChanged: { addListener: (f) => listeners.changed.push(f) },
    },
    tabs: {
      query: async () => [{ id: 5, url: "https://www.example.com/a", active: true }],
      get: async (id) => ({ id, url: "https://www.example.com/a" }),
      sendMessage: async () => ({ ok: true }),
      insertCSS: async (id, d) => ran.push(["css", id, d.code, d.cssOrigin]),
      executeScript: async (id, d) => ran.push(["js", id, d.code]),
      create: async (o) => created.push(o.url),
      onUpdated: { addListener: (f) => listeners.updated.push(f) },
      onRemoved: { addListener() {} },
    },
  };
  return { browser, ran, created, listeners };
}
const deps = { timers: { setTimeout: () => 0, clearTimeout() {} }, fetch: async () => Promise.reject(new Error("x")) };
const css = { id: "c", name: "Big text", site: "example.com", kind: "css", code: "body{font-size:20px}", auto: true };
const js = { id: "j", name: "Hide banner", site: "example.com", kind: "js", code: "document.querySelector('.ad')?.remove()", auto: false };
const other = { id: "o", name: "Other", site: "other.test", kind: "css", code: "*{}", auto: true };

test("on every visit: a site's automatic snippets run when its page loads", async () => {
  const { browser, ran, listeners } = snippetBrowser([css, js, other]);
  const bg = createBackground(browser, deps);
  const firstUpdated = listeners.updated.length;
  const firstChanged = listeners.changed.length;
  await bg.install();
  const updated = listeners.updated[firstUpdated];
  const changed = listeners.changed[firstChanged];
  updated(5, { status: "loading" }, { id: 5, url: "https://www.example.com/a" });
  updated(5, { status: "complete" }, { id: 5, url: "https://www.example.com/a" });
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  assert.deepEqual(ran, [["css", 5, "body{font-size:20px}", "author"]]);
  // A change in storage is seen without a restart.
  changed({ [SNIPPETS_KEY]: { newValue: [{ ...js, auto: true }] } }, "local");
  assert.equal(await bg.runAutoSnippets(5, { url: "https://example.com/" }), 1);
  assert.equal(ran.at(-1)[0], "js");
  assert.ok(ran.at(-1)[2].includes("document.querySelector('.ad')?.remove()"));
  changed({ other: {} }, "local");
  changed({ [SNIPPETS_KEY]: {} }, "local");
  assert.equal(await bg.runAutoSnippets(5, { url: "https://example.com/" }), 0);
  assert.equal(await bg.runAutoSnippets(5, { url: "about:blank" }), 0);
});

test("the page's panel lists this site's snippets and runs only those", async () => {
  const { browser, ran, created } = snippetBrowser([css, js, other]);
  const bg = createBackground(browser, deps);
  const page = { tab: { id: 5, url: "https://www.example.com/a" }, url: "https://www.example.com/a" };
  const list = await bg.handleMessage({ type: MSG.SNIPPETS, op: "list" }, page);
  assert.deepEqual(list, { ok: true, snippets: [{ id: "c", name: "Big text", kind: "css", auto: true, site: "example.com" }, { id: "j", name: "Hide banner", kind: "js", auto: false, site: "example.com" }] });
  assert.ok(!JSON.stringify(list).includes("font-size"), "the code stays in the background");
  assert.deepEqual(await bg.handleMessage({ type: MSG.SNIPPETS, op: "run", id: "j" }, page), { ok: true, ran: "Hide banner" });
  assert.equal(ran.at(-1)[0], "js");
  // Another site's snippet is refused here.
  assert.equal((await bg.handleMessage({ type: MSG.SNIPPETS, op: "run", id: "o" }, page)).ok, false);
  assert.equal(ran.length, 1);
  await bg.handleMessage({ type: MSG.SNIPPETS, op: "manage" }, page);
  assert.deepEqual(created, ["moz-extension://uuid/pages/snippets.html?site=www.example.com"]);
  assert.equal((await bg.handleMessage({ type: MSG.SNIPPETS, op: "zap" }, page)).ok, false);
  assert.equal((await bg.handleMessage({ type: MSG.SNIPPETS, op: "list" }, { url: "moz-extension://uuid/pages/x.html" })).ok, false);
  assert.equal((await bg.handleMessage({ type: MSG.SNIPPETS, op: "list" }, {})).ok, false);
  await bg.handleMessage({ type: MSG.SNIPPETS, op: "manage" }, { tab: { id: 6, url: "weird" }, url: "weird" });
  assert.equal(created.at(-1), "moz-extension://uuid/pages/snippets.html");
});

test("the snippets page and panel speak English and French, with the same texts", async () => {
  assert.deepEqual(Object.keys(SNIPPET_STRINGS.fr).sort(), Object.keys(SNIPPET_STRINGS.en).sort());
  for (const [key, value] of Object.entries(SNIPPET_STRINGS.fr)) if (key !== "code") assert.notEqual(value, SNIPPET_STRINGS.en[key], key);
  const html = await readFile(new URL("../pages/snippets.html", import.meta.url), "utf8");
  const page = await readFile(new URL("../pages/snippets.mjs", import.meta.url), "utf8");
  for (const id of [...page.matchAll(/^\s+"?([a-z-]+)"?: S\./gm)].map((m) => m[1])) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.equal(translate("Snippet “Big text” run", "fr"), "Extrait « Big text » lancé");
  assert.equal(translate("Manage snippets", "fr"), "Gérer les extraits");
});
