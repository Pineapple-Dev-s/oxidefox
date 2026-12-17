import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SAMPLE, SAMPLE_QUERY, TRY_STRINGS, imitates, operatorChips, sampleResults, whatItBecomes } from "../workbench/try-model.mjs";
import { parseOperators } from "../src/hud/search-model.mjs";

const now = new Date("2026-12-02T12:00:00Z");

test("what a query becomes: an answer, a bang, or a search with operators", () => {
  assert.deepEqual(whatItBecomes("  "), { kind: "empty" });
  assert.deepEqual(whatItBecomes(null), { kind: "empty" });
  assert.deepEqual(whatItBecomes("2^10 * 3", { now }), { kind: "answer", text: "2^10 * 3 = 3,072" });
  assert.equal(whatItBecomes("2^10 * 3", { lang: "fr", now }).text.replace(/\s/g, " "), "2^10 * 3 = 3 072");
  assert.equal(whatItBecomes("time in Tokyo", { now }).kind, "answer");
  assert.match(whatItBecomes("time in Tokyo", { now }).text, /^21:00/);
  assert.deepEqual(whatItBecomes("!gh tokio"), { kind: "bang", url: "https://github.com/search?q=tokio" });
  const s = whatItBecomes("rust async runtime -site:reddit.com type:pdf");
  assert.equal(s.kind, "search");
  assert.equal(s.ops.words, "rust async runtime");
  assert.deepEqual(operatorChips(s.ops), ["-site:reddit.com", "type:pdf"]);
  assert.deepEqual(operatorChips(parseOperators("a site:x.org -b after:2024 lang:fr")), ["site:x.org", "-b", "after:2024", "lang:fr"]);
  assert.deepEqual(operatorChips(parseOperators("plain")), []);
});

test("the sample is merged one line per page, then filtered by the operators", () => {
  const all = sampleResults(SAMPLE_QUERY);
  const total = Object.values(SAMPLE).flat().length;
  assert.equal(all.length, total - 2, "tokio.rs and smol were found twice");
  assert.deepEqual(all[0].sources, ["DuckDuckGo", "GitHub"]);
  assert.ok(all.every((r) => !r.url.includes("utm_")), "tracking parameters removed");
  assert.equal(all.filter((r) => /tokio\.rs/.test(r.url)).length, 1);
  assert.ok(sampleResults(`${SAMPLE_QUERY} -site:reddit.com`).every((r) => !r.url.includes("reddit")));
  assert.equal(sampleResults(`${SAMPLE_QUERY} -site:reddit.com`).length, all.length - 1);
  assert.deepEqual(sampleResults("x type:pdf").map((r) => r.url), ["https://example.org/talks/async-runtimes.pdf"]);
  assert.ok(sampleResults("x site:github.com").every((r) => new URL(r.url).hostname === "github.com"));
});

test("the lookalike guard, on hosts and addresses", () => {
  assert.equal(imitates("paypa1.com"), "paypal.com");
  assert.equal(imitates("https://ameli-remboursement.fr/login?x"), "ameli.fr");
  assert.equal(imitates("RNICROSOFT.COM"), "microsoft.com");
  assert.equal(imitates("github.com/x"), null);
  assert.equal(imitates("example.org"), null);
  assert.equal(imitates(""), null);
  assert.equal(imitates("http://[bad"), null);
});

test("the page: both languages have the same texts, and every text has its element", async () => {
  assert.deepEqual(Object.keys(TRY_STRINGS.fr).sort(), Object.keys(TRY_STRINGS.en).sort());
  const html = await readFile(new URL("../workbench/try.html", import.meta.url), "utf8");
  const page = await readFile(new URL("../workbench/try.mjs", import.meta.url), "utf8");
  for (const id of [...page.matchAll(/\$\("([a-z-]+)"\)/g)].map((m) => m[1])) assert.match(html, new RegExp(`id="${id}"`), id);
  for (const id of [...page.matchAll(/^\s+"?([a-z-]+)"?: S\./gm)].map((m) => m[1])) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.ok(!/fetch\(|XMLHttpRequest|WebSocket/.test(page + (await readFile(new URL("../workbench/try-model.mjs", import.meta.url), "utf8"))), "nothing is sent");
  assert.match(await readFile(new URL("../workbench/index.html", import.meta.url), "utf8"), /href="\.\/try\.html"/);
});
