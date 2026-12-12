// A small reference bench for the merged ranking of OxideFox Search: for a
// few typical queries, the answers each source gave (kept here, so the test
// runs offline) and hand-judged relevance (2 = the page to open, 1 = useful).
// The merged list must beat every single source on nDCG@10, and must not
// fall below its recorded level: a change to the fusion that ranks worse
// fails here.
import test from "node:test";
import assert from "node:assert/strict";

import { mergeResults } from "../src/hud/search-model.mjs";

const r = (url, title = url) => ({ url, title, snippet: "" });

const BENCH = [
  {
    query: "tokio spawn blocking",
    judged: { "https://docs.rs/tokio/latest/tokio/task/fn.spawn_blocking.html": 2, "https://stackoverflow.com/questions/1": 1, "https://tokio.rs/tokio/tutorial/spawning": 1, "https://github.com/tokio-rs/tokio": 1 },
    bySource: {
      web: [r("https://tokio.rs/tokio/tutorial/spawning"), r("https://www.reddit.com/r/rust/x"), r("https://docs.rs/tokio/latest/tokio/task/fn.spawn_blocking.html"), r("https://medium.com/x")],
      stackoverflow: [r("https://stackoverflow.com/questions/1"), r("https://stackoverflow.com/questions/2")],
      github: [r("https://github.com/tokio-rs/tokio"), r("https://github.com/x/blocking")],
      hackernews: [r("https://news.ycombinator.com/item?id=9")],
    },
  },
  {
    query: "array map javascript",
    judged: { "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map": 2, "https://www.w3schools.com/jsref/jsref_map.asp": 1, "https://stackoverflow.com/questions/10": 1 },
    bySource: {
      web: [r("https://www.w3schools.com/jsref/jsref_map.asp"), r("https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map?utm_source=x"), r("https://www.geeksforgeeks.org/x")],
      mdn: [r("https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map"), r("https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Map")],
      stackoverflow: [r("https://stackoverflow.com/questions/10")],
      npm: [r("https://www.npmjs.com/package/array-map")],
    },
  },
  {
    query: "guadeloupe",
    judged: { "https://fr.wikipedia.org/wiki/Guadeloupe": 2, "https://www.guadeloupe-tourisme.com/": 1, "https://www.openstreetmap.org/relation/1": 1 },
    bySource: {
      web: [r("https://www.guadeloupe-tourisme.com/"), r("https://fr.wikipedia.org/wiki/Guadeloupe"), r("https://www.booking.com/x")],
      wikipedia: [r("https://fr.wikipedia.org/wiki/Guadeloupe"), r("https://fr.wikipedia.org/wiki/Basse-Terre")],
      hackernews: [r("https://example.com/hn-guadeloupe")],
    },
  },
  {
    query: "serde rename field",
    judged: { "https://serde.rs/field-attrs.html": 2, "https://stackoverflow.com/questions/20": 1, "https://github.com/serde-rs/serde": 1 },
    bySource: {
      web: [r("https://serde.rs/field-attrs.html"), r("https://stackoverflow.com/questions/20"), r("https://users.rust-lang.org/x")],
      stackoverflow: [r("https://stackoverflow.com/questions/20"), r("https://stackoverflow.com/questions/21")],
      github: [r("https://github.com/serde-rs/serde"), r("https://github.com/x/serde-rename")],
      npm: [r("https://www.npmjs.com/package/serde")],
    },
  },
];

/**
 * nDCG@k of a ranked list of URLs against graded judgements.
 * @param {string[]} urls
 * @param {Record<string, number>} judged
 * @param {number} k
 */
function ndcg(urls, judged, k = 10) {
  const key = (u) => u.replace(/[?#].*$/, "").replace(/\/$/, "");
  const gains = Object.fromEntries(Object.entries(judged).map(([u, g]) => [key(u), g]));
  const seen = new Set();
  let dcg = 0;
  urls.slice(0, k).forEach((u, i) => {
    const g = seen.has(key(u)) ? 0 : (gains[key(u)] ?? 0);
    seen.add(key(u));
    dcg += (2 ** g - 1) / Math.log2(i + 2);
  });
  const ideal = Object.values(judged)
    .sort((a, b) => b - a)
    .slice(0, k)
    .reduce((sum, g, i) => sum + (2 ** g - 1) / Math.log2(i + 2), 0);
  return ideal ? dcg / ideal : 0;
}

test("search quality: the merged list beats the best single source on average (nDCG@10)", () => {
  let mergedSum = 0;
  let bestSingleSum = 0;
  for (const { judged, bySource } of BENCH) {
    mergedSum += ndcg(mergeResults(bySource).map((x) => x.url), judged);
    bestSingleSum += Math.max(...Object.values(bySource).map((list) => ndcg(list.map((x) => x.url), judged)));
  }
  const mean = mergedSum / BENCH.length;
  const best = bestSingleSum / BENCH.length;
  // Recorded when the bench was written: merged 0.842, best single source
  // 0.720. Known weak spot: "serde rename field", where Stack Overflow and
  // the web agree on a question and lift it above the official page (0.805
  // merged against 0.879 for the web alone). A fusion change that ranks
  // worse fails here; one that ranks better should raise the floor.
  assert.ok(mean >= 0.84, `mean nDCG@10 ${mean.toFixed(3)} fell below 0.84`);
  assert.ok(mean - best >= 0.1, `fusion ${mean.toFixed(3)} adds too little over the best source ${best.toFixed(3)}`);
});

test("merged links lose their tracking parameters, nothing else", async () => {
  const { cleanUrl } = await import("../src/hud/search-model.mjs");
  const merged = mergeResults({ web: [{ url: "https://developer.mozilla.org/x?utm_source=a&utm_medium=b", title: "x" }] });
  assert.equal(merged[0].url, "https://developer.mozilla.org/x");
  assert.equal(cleanUrl("https://a.example/p?id=3&fbclid=z&gclid=y#top"), "https://a.example/p?id=3#top");
  assert.equal(cleanUrl("https://github.com/o/r/blob/x?ref=main"), "https://github.com/o/r/blob/x?ref=main", "ref is kept");
  assert.equal(cleanUrl("https://youtu.be/abc?si=XYZ&t=30"), "https://youtu.be/abc?t=30");
  assert.equal(cleanUrl("https://example.org/?si=keep"), "https://example.org/?si=keep", "si only on YouTube");
  assert.equal(cleanUrl("https://example.org/a?utm_source=x"), "https://example.org/a");
  assert.equal(cleanUrl("not a url"), "not a url");
});
