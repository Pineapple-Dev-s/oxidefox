import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { OFFLINE_KEY, OFFLINE_LIMITS, READER_STRINGS, addCopy, parseInline, parseMarkdown, readerUrl, removeCopy, splitHeader } from "../src/hud/offline-model.mjs";
import { createBackground } from "../src/hud/background.mjs";
import { LIBRARY_KEYS } from "../src/hud/library-model.mjs";
import { KEY_LABELS } from "../src/hud/data-export-model.mjs";

test("copies are kept newest first, within the limits", () => {
  let copies = addCopy({}, { url: "https://a.test/", title: "A", markdown: "# A\n\nText" }, 1);
  assert.deepEqual(copies, { "https://a.test/": { title: "A", markdown: "# A\n\nText", saved: 1 } });
  copies = addCopy(copies, { url: "https://b.test/", markdown: "B" }, 2);
  assert.equal(copies["https://b.test/"].title, "https://b.test/", "the address when there is no title");
  copies = addCopy(copies, { url: "https://a.test/", title: "A2", markdown: "new" }, 3);
  assert.deepEqual(Object.keys(copies), ["https://a.test/", "https://b.test/"]);
  assert.equal(copies["https://a.test/"].markdown, "new", "replaced");
  assert.deepEqual(addCopy(copies, { url: "https://a.test/", markdown: "   " }, 4), { "https://b.test/": copies["https://b.test/"] }, "an empty text drops the old copy");
  assert.deepEqual(addCopy({}, { url: "javascript:alert(1)", markdown: "x" }, 1), {});
  assert.deepEqual(addCopy({}, { url: "about:blank", markdown: "x" }, 1), {});
  assert.equal(addCopy({}, { url: "file:///home/me/a.html", markdown: "x" }, 1)["file:///home/me/a.html"].markdown, "x");
  assert.equal(addCopy({}, { url: "https://a.test/", markdown: "x".repeat(OFFLINE_LIMITS.chars + 9) }, 1)["https://a.test/"].markdown.length, OFFLINE_LIMITS.chars);
  assert.equal(addCopy({}, { url: "https://a.test/", title: "t".repeat(400), markdown: "x" }, 1)["https://a.test/"].title.length, 300);
  assert.deepEqual(addCopy(null, null, 1), {});
  let many = {};
  for (let i = 0; i < OFFLINE_LIMITS.copies + 5; i++) many = addCopy(many, { url: `https://s.test/${i}`, markdown: "x" }, i);
  assert.equal(Object.keys(many).length, OFFLINE_LIMITS.copies);
  assert.ok(!("https://s.test/0" in many) && "https://s.test/64" in many, "the oldest go");
  let big = {};
  const chunk = "y".repeat(OFFLINE_LIMITS.chars);
  for (let i = 0; i < 40; i++) big = addCopy(big, { url: `https://b.test/${i}`, markdown: chunk }, i);
  const total = Object.values(big).reduce((n, c) => n + c.markdown.length, 0);
  assert.ok(total <= OFFLINE_LIMITS.total, `${total}`);
  assert.equal(Object.keys(big).length, Math.floor(OFFLINE_LIMITS.total / OFFLINE_LIMITS.chars));
  assert.deepEqual(removeCopy({ a: 1, b: 2 }, "a"), { b: 2 });
  assert.deepEqual(removeCopy(null, "a"), {});
  assert.equal(readerUrl((p) => `moz-extension://x/${p}`, "https://a.test/?q=1#h"), "moz-extension://x/pages/reader.html#https%3A%2F%2Fa.test%2F%3Fq%3D1%23h");
});

test("inline Markdown becomes plain segments; only web and mail links stay links", () => {
  assert.deepEqual(parseInline("Use `npm i` then [docs](https://d.test/a%28b%29) and **now**, _really_ *yes*."), [
    { text: "Use " },
    { text: "npm i", code: true },
    { text: " then " },
    { text: "docs", href: "https://d.test/a(b)" },
    { text: " and " },
    { text: "now", strong: true },
    { text: ", " },
    { text: "really", em: true },
    { text: " " },
    { text: "yes", em: true },
    { text: "." },
  ]);
  assert.deepEqual(parseInline("[x](javascript:alert(1))"), [{ text: "x" }, { text: ")" }]);
  assert.deepEqual(parseInline("[x](data:text/html,hi)"), [{ text: "x" }]);
  assert.deepEqual(parseInline("[mail](mailto:a@b.test)"), [{ text: "mail", href: "mailto:a@b.test" }]);
  assert.deepEqual(parseInline("[bad](https://a.test/%E0%A4%A)"), [{ text: "bad", href: "https://a.test/%E0%A4%A" }], "a broken escape stays as written");
  assert.deepEqual(parseInline("![A cat](https://c.test/cat.png)"), [{ text: "A cat", image: true }]);
  assert.deepEqual(parseInline("![](https://c.test/x.png)"), [{ text: "image", image: true }]);
  assert.deepEqual(parseInline("snake_case_name and 2*3*4"), [{ text: "snake_case_name and 2*3*4" }], "no italics inside words");
  assert.deepEqual(parseInline("<img src=x onerror=alert(1)>"), [{ text: "<img src=x onerror=alert(1)>" }], "HTML is text");
  assert.deepEqual(parseInline(""), []);
  assert.deepEqual(parseInline(null), []);
});

test("blocks: headings, lists, quotes, code, tables, rules", () => {
  const md = ["## Steps", "", "Intro line", "continues.", "", "- one", "  - nested", "- two", "1. first", "", "> quoted", "> more", "", "```js", "const a = 1;", "", "x();", "```", "", "| Name | Age |", "| --- | --- |", "| Ada \\| L | 36 |", "", "---", "####### seven is text"].join("\n");
  const blocks = parseMarkdown(md);
  assert.deepEqual(
    blocks.map((b) => b.type),
    ["heading", "p", "list", "list", "quote", "code", "table", "hr", "p"],
  );
  assert.deepEqual(blocks[0], { type: "heading", level: 2, inline: [{ text: "Steps" }] });
  assert.deepEqual(blocks[1].inline, [{ text: "Intro line continues." }]);
  assert.deepEqual(blocks[2], { type: "list", ordered: false, items: [{ depth: 0, inline: [{ text: "one" }] }, { depth: 1, inline: [{ text: "nested" }] }, { depth: 0, inline: [{ text: "two" }] }] });
  assert.equal(blocks[3].ordered, true);
  assert.equal(blocks[4].lines.length, 2);
  assert.deepEqual(blocks[5], { type: "code", lang: "js", text: "const a = 1;\n\nx();" });
  assert.deepEqual(blocks[6].rows, [[[{ text: "Name" }], [{ text: "Age" }]], [[{ text: "Ada | L" }], [{ text: "36" }]]]);
  assert.deepEqual(parseMarkdown("```\nunclosed <b>"), [{ type: "code", lang: "", text: "unclosed <b>" }]);
  assert.deepEqual(parseMarkdown("a\r\nb"), [{ type: "p", inline: [{ text: "a b" }] }]);
  assert.deepEqual(parseMarkdown(""), []);
  assert.deepEqual(parseMarkdown("1. a\n- b").map((b) => b.type), ["list", "list"], "an unordered list after an ordered one is a new list");
  assert.deepEqual(splitHeader("# Tea\n\nSource: <https://tea.test/>\n\nBody"), { title: "Tea", source: "https://tea.test/", body: "Body" });
  assert.deepEqual(splitHeader("Just text"), { title: "", source: "", body: "Just text" });
});

test("Read Later keeps an offline copy of the page's main text", async () => {
  const stored = {};
  const told = [];
  const browser = {
    runtime: { id: "x", getURL: (p) => p, onMessage: { addListener() {} } },
    storage: { local: { get: async (k) => ({ [k]: stored[k] }), set: async (items) => Object.assign(stored, items) } },
    tabs: {
      query: async () => [],
      get: async (id) => ({ id, title: "Tea guide", url: "https://tea.test/guide" }),
      sendMessage: async (id, message) => (told.push(message.action), { ok: true, markdown: "# Tea guide\n\nSteep at 80 °C." }),
    },
  };
  const bg = createBackground(browser, { now: () => 42, timers: { setTimeout: () => 0, clearTimeout() {} }, fetch: async () => Promise.reject(new Error("x")) });
  const result = await bg.runCommand("read-later", { tabId: 1 });
  assert.equal(result.ok, true);
  assert.equal(result.offline, true);
  assert.match(result.hint, /offline copy kept/);
  assert.deepEqual(told, ["page-markdown"]);
  assert.equal(stored[LIBRARY_KEYS.reading][0].url, "https://tea.test/guide");
  assert.deepEqual(stored[OFFLINE_KEY], { "https://tea.test/guide": { title: "Tea guide", markdown: "# Tea guide\n\nSteep at 80 °C.", saved: 42 } });
  // A page that cannot be read still goes to the list.
  browser.tabs.sendMessage = async () => ({ ok: false, error: "no" });
  browser.tabs.get = async (id) => ({ id, title: "Other", url: "https://other.test/" });
  const second = await bg.runCommand("read-later", { tabId: 2 });
  assert.equal(second.ok, true);
  assert.equal(second.offline, false);
  assert.equal(stored[LIBRARY_KEYS.reading].length, 2);
  assert.ok(!("https://other.test/" in stored[OFFLINE_KEY]));
});

test("the reader and the Library: no HTML parsing, both languages, data export knows the keys", () => {
  const reader = readFileSync(new URL("../pages/reader.mjs", import.meta.url), "utf8");
  assert.ok(!/innerHTML|insertAdjacentHTML|DOMParser|document\.write|fetch\(/.test(reader), "built from nodes, nothing fetched");
  assert.match(reader, /rel = "noreferrer noopener"/);
  const library = readFileSync(new URL("../sidebar/library.mjs", import.meta.url), "utf8");
  assert.match(library, /readerUrl\(browser\.runtime\.getURL, item\.url\)/);
  assert.match(library, /removeCopy\(await copies\(\), url\)/, "removing an entry removes its copy");
  assert.deepEqual(Object.keys(READER_STRINGS.fr).sort(), Object.keys(READER_STRINGS.en).sort());
  for (const lang of ["en", "fr"]) assert.match(READER_STRINGS[lang].image("cat"), /cat/);
  for (const key of [OFFLINE_KEY, LIBRARY_KEYS.reading, LIBRARY_KEYS.sessions]) assert.ok(key in KEY_LABELS, key);
});
