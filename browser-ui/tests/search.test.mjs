import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { SOURCES, FILTERS, SEARCH_STRINGS, sourceUrl, sourceOrigins, parseSource, parseDuckDuckGo, mergeResults, filterResults, canonicalUrl, enabledSources, queryOf, highlight, breadcrumb, plainText, safeUrl, searchPageQuery, searchPageRedirect, PER_SOURCE, parseOperators, sourceQuery, applyOperators, bangUrl, filterFromParam, stepFocus, filterForKey, sourceLabel, pypiName, LENSES, resultsMarkdown, MARKDOWN_RESULTS, historyStep } from "../src/hud/search-model.mjs";

const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));

test("search: every source has an address, and the CSP allows exactly those hosts", () => {
  const csp = manifest.content_security_policy;
  for (const { id } of SOURCES) {
    const url = sourceUrl(id, "rust async", "fr");
    assert.ok(url?.startsWith("https://"), id);
    assert.ok(url.includes(id === "pypi" ? "/pypi/rust-async/json" : "rust%20async"), id);
  }
  for (const origin of sourceOrigins()) assert.ok(csp.includes(origin), `CSP misses ${origin}`);
  assert.equal(sourceUrl("web", "   "), null);
  assert.equal(sourceUrl("nope", "x"), null);
  assert.match(sourceUrl("wikipedia", "x", "fr"), /^https:\/\/fr\.wikipedia/);
  assert.match(sourceUrl("wikipedia", "x", "en"), /^https:\/\/en\.wikipedia/);
  assert.ok(sourceUrl("web", "x".repeat(1000)).length < 400, "queries are capped");
});

test("search: the strings exist in both languages for every filter", () => {
  for (const lang of ["fr", "en"]) {
    for (const id of FILTERS) assert.ok(SEARCH_STRINGS[lang][id], `${lang}: ${id}`);
    assert.match(SEARCH_STRINGS[lang].results(3, 120), /3/);
  }
});

test("search: DuckDuckGo's HTML is read without ads, links unwrapped", () => {
  const html = `
    <div class="result results_links result--ad"><a class="result__a" href="https://ad.example/">Ad</a></div>
    <div class="result results_links results_links_deep web-result ">
      <div class="links_main links_deep result__body">
        <h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fdoc.rust-lang.org%2Fbook%2F&amp;rut=abc">The <b>Rust</b> Book</a></h2>
        <div class="result__extras"><a class="result__url" href="x">doc.rust-lang.org</a></div>
        <a class="result__snippet" href="x">Learn <b>Rust</b> &amp; async.</a>
      </div>
    </div>
    <div class="result results_links web-result">
      <a class="result__a" href="javascript:alert(1)">Bad</a>
    </div>`;
  const out = parseDuckDuckGo(html);
  assert.deepEqual(out, [{ title: "The Rust Book", url: "https://doc.rust-lang.org/book/", snippet: "Learn Rust & async." }]);
});

test("search: each JSON source is parsed, malformed items skipped", () => {
  const wiki = parseSource("wikipedia", { pages: [{ key: "Rust (langage)", title: "Rust (langage)", excerpt: 'Un <span class="searchmatch">langage</span>' }, { title: "" }] }, "fr");
  assert.equal(wiki.length, 1);
  assert.equal(wiki[0].url, "https://fr.wikipedia.org/wiki/Rust_(langage)");
  assert.equal(wiki[0].snippet, "Un langage");
  const so = parseSource("stackoverflow", { items: [{ title: "How &quot;await&quot;?", link: "https://stackoverflow.com/q/1", tags: ["rust", "async"], answer_count: 2, score: 5, is_answered: true }] }, "en");
  assert.equal(so[0].title, 'How "await"?');
  assert.match(so[0].meta, /✓ 2 answers · 5 votes/);
  const gh = parseSource("github", { items: [{ full_name: "tokio-rs/tokio", html_url: "https://github.com/tokio-rs/tokio", description: "Runtime", language: "Rust", stargazers_count: 28000 }] }, "en");
  assert.match(gh[0].meta, /Rust · ★ 28,000/);
  // French numbers (narrow no-break space as the thousands separator) and
  // regional French (fr-CA) count as French.
  const ghFr = parseSource("github", { items: [{ full_name: "a/b", html_url: "https://github.com/a/b", language: "Rust", stargazers_count: 28000 }] }, "fr-CA");
  assert.match(ghFr[0].meta, /^Rust · ★ 28\s000$/u);
  const soFr = parseSource("stackoverflow", { items: [{ title: "Q", link: "https://stackoverflow.com/q/2", answer_count: 1, score: 2, is_answered: false }] }, "fr-BE");
  assert.equal(soFr[0].meta, "1 réponse · 2 votes");
  assert.equal(sourceLabel("wikipedia", "fr-FR"), "Wikipédia");
  assert.equal(sourceLabel("wikipedia", "en"), "Wikipedia");
  assert.equal(sourceLabel("github", "fr"), "GitHub");
  assert.equal(sourceLabel("unknown", "fr"), "unknown");
  const hn = parseSource("hackernews", { hits: [{ title: "Show HN", url: "", objectID: "42", points: 1, num_comments: 0 }, { story_title: null }] });
  assert.equal(hn.length, 1);
  assert.equal(hn[0].url, "https://news.ycombinator.com/item?id=42");
  const mdn = parseSource("mdn", { documents: [{ title: "fetch()", mdn_url: "/en-US/docs/Web/API/fetch", summary: "Starts a request." }] });
  assert.equal(mdn[0].url, "https://developer.mozilla.org/en-US/docs/Web/API/fetch");
  const npm = parseSource("npm", { objects: [{ package: { name: "left-pad", version: "1.3.0", description: "pad", links: { npm: "https://www.npmjs.com/package/left-pad" } } }] });
  assert.equal(npm[0].meta, "v1.3.0");
  assert.deepEqual(parseSource("github", null), []);
  assert.deepEqual(parseSource("nope", {}), []);
  const many = parseSource("github", { items: Array.from({ length: 30 }, (_, i) => ({ full_name: `a/${i}`, html_url: `https://github.com/a/${i}` })) });
  assert.equal(many.length, PER_SOURCE);
});

test("search: the same page from two sources is one result, ranked higher", () => {
  assert.equal(canonicalUrl("https://www.Example.com/a/?utm_source=x&b=2#top"), canonicalUrl("http://example.com/a?b=2"));
  assert.equal(canonicalUrl("https://m.example.com/x/"), canonicalUrl("https://example.com/x"));
  const merged = mergeResults({
    web: [
      { title: "Other", url: "https://other.example/", snippet: "" },
      { title: "Tokio", url: "https://github.com/tokio-rs/tokio/", snippet: "short" },
    ],
    github: [{ title: "tokio-rs/tokio", url: "https://github.com/tokio-rs/tokio", snippet: "A longer description wins", meta: "★ 1" }],
  });
  assert.equal(merged.length, 2);
  assert.equal(merged[0].title, "Tokio", "found by two sources: first");
  assert.deepEqual(merged[0].sources, ["web", "github"]);
  assert.equal(merged[0].snippet, "A longer description wins");
  assert.equal(merged[0].meta, "★ 1");
  assert.deepEqual(filterResults(merged, "code").map((r) => r.title), ["Tokio"]);
  assert.equal(filterResults(merged, "all").length, 2);
  assert.deepEqual(mergeResults({}), []);
  const twice = mergeResults({
    web: [{ title: "Top", url: "https://top.example/" }],
    hackernews: [
      { title: "Posted", url: "https://posted.example/" },
      { title: "Posted again", url: "https://posted.example/" },
      { title: "And again", url: "https://posted.example/" },
    ],
  });
  assert.equal(twice[0].title, "Top", "one source repeating a page does not outrank the web's first result");
  assert.equal(twice.length, 2);
});

test("search: sources, queries, highlights and crumbs", () => {
  const defaults = SOURCES.filter((s) => !s.optional).map((s) => s.id);
  assert.deepEqual(enabledSources(null), defaults, "the optional sources stay off until ticked");
  assert.deepEqual(defaults, ["web", "wikipedia", "mdn", "stackoverflow", "github", "hackernews", "npm"]);
  assert.deepEqual(enabledSources(["crates", "osm"]), ["crates", "osm"]);
  assert.deepEqual(enabledSources(["github", "nope", "github"]), ["github"]);
  assert.deepEqual(enabledSources([]), defaults, "never zero sources");
  assert.equal(queryOf("!all  rust async "), "rust async");
  assert.equal(queryOf("rust async !all"), "rust async");
  assert.equal(queryOf("plain words"), "plain words");
  assert.deepEqual(highlight("Rust and rusty", "rust"), [
    { text: "Rust", hit: true },
    { text: " and ", hit: false },
    { text: "rust", hit: true },
    { text: "y", hit: false },
  ]);
  assert.deepEqual(highlight("a (b)", "(b"), [{ text: "a ", hit: false }, { text: "(b", hit: true }, { text: ")", hit: false }], "regex characters are literal");
  assert.equal(breadcrumb("https://www.developer.mozilla.org/en-US/docs/Web/API/fetch"), "developer.mozilla.org › en-US › docs › Web");
  assert.equal(plainText("<b>a</b>&nbsp;&lt;b&gt; &#39;x&#x27;"), "a <b> 'x'");
  assert.equal(safeUrl("javascript:alert(1)"), null);
  assert.equal(safeUrl("data:text/html,x"), null);
  assert.equal(safeUrl("https://a.example/"), "https://a.example/");
});

test("search: !all opens OxideFox Search from the start page and the address bar", () => {
  assert.equal(searchPageQuery("!all rust async"), "rust async");
  assert.equal(searchPageQuery("rust async !ALL"), "rust async");
  assert.equal(searchPageQuery("!all"), null);
  assert.equal(searchPageQuery("!w rust"), null);
  const page = "moz-extension://uuid/pages/search.html";
  const ddg = "https://duckduckgo.com/?q={q}";
  assert.equal(searchPageRedirect("https://duckduckgo.com/?q=rust+async+%21all&t=ffab", ddg, page), `${page}?q=rust%20async`);
  // The address `oxidefox search rust async !all` opens (personalize.rs
  // checks it produces exactly this one).
  assert.equal(searchPageRedirect("https://duckduckgo.com/?q=rust%20async%20%21all", ddg, page), `${page}?q=rust%20async`);
  assert.equal(searchPageRedirect("https://duckduckgo.com/?q=rust", ddg, page), null);
  assert.equal(searchPageRedirect("https://duckduckgo.com/about?q=!all+x", ddg, page), null, "only the search page itself");
  assert.equal(searchPageRedirect("https://evil.example/?q=!all+x", ddg, page), null);
  assert.equal(searchPageRedirect("https://www.google.com/search?client=x&q=%21all+chat", "https://www.google.com/search?q={q}", page), `${page}?q=chat`);
  assert.equal(searchPageRedirect("not a url", ddg, page), null);
});

test("search: the page is registered and documented", async () => {
  const html = await readFile(new URL("../pages/search.html", import.meta.url), "utf8");
  assert.match(html, /design\/tokens\.css/);
  assert.match(html, /name="referrer" content="no-referrer"/);
  assert.ok(manifest.web_accessible_resources.includes("pages/search.html"), "the address-bar redirect needs it");
  const page = await readFile(new URL("../pages/search.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(page, /innerHTML|insertAdjacentHTML|DOMParser/, "nothing from the network is parsed as HTML in the page");
  assert.match(page, /credentials: "omit"/, "no cookie goes to a source");
  const privacy = await readFile(new URL("../../docs/PRIVACY.md", import.meta.url), "utf8");
  for (const { host } of SOURCES) assert.ok(privacy.includes(host), `PRIVACY.md lists ${host}`);
});

test("operators: -word and site: filter the merged list, the web source gets them raw", () => {
  const ops = parseOperators("rust -async site:docs.rs traits");
  assert.deepEqual(ops, { words: "rust traits", exclude: ["async"], site: "docs.rs", notSites: [], type: "", after: "", lang: "", phrases: [] });
  assert.equal(sourceQuery("web", "rust -async site:docs.rs"), "rust -async site:docs.rs");
  assert.equal(sourceQuery("github", "rust -async site:docs.rs"), "rust");
  assert.equal(sourceQuery("npm", "site:docs.rs"), "docs.rs");
  assert.equal(sourceQuery("npm", "-only"), "");
  const rows = [
    { url: "https://docs.rs/tokio", title: "tokio", snippet: "An async runtime" },
    { url: "https://docs.rs/serde", title: "serde", snippet: "Serialization" },
    { url: "https://www.docs.rs/rand", title: "rand", snippet: "" },
    { url: "https://github.com/serde-rs/serde", title: "serde", snippet: "" },
    { url: "not a url", title: "x" },
  ];
  assert.deepEqual(applyOperators(rows, ops).map((r) => r.title), ["serde", "rand"]);
  assert.equal(applyOperators(rows, parseOperators("plain words")), rows);
  // A lone "-" or a quoted phrase is a word, not an operator.
  assert.deepEqual(parseOperators('a - "-b"').exclude, []);
});

test("an exact phrase keeps the results that have those words in that order", () => {
  const ops = parseOperators('"borrow checker" rust site:docs.rs "Borrow  Checker"');
  assert.deepEqual(ops.phrases, ["borrow checker"], "folded, once");
  assert.equal(ops.words, '"borrow checker" rust "Borrow  Checker"', "the sources get the quotes");
  assert.equal(ops.site, "docs.rs", "an operator after a phrase still counts");
  assert.equal(sourceQuery("web", '"borrow checker" -x'), '"borrow checker" -x');
  const rows = [
    { url: "https://docs.rs/a", title: "The Borrow-Checker explained", snippet: "" },
    { url: "https://docs.rs/b", title: "Checker for borrow rules", snippet: "words in another order" },
    { url: "https://docs.rs/c", title: "c", snippet: "how the borrow checker works" },
    { url: "https://docs.rs/d", title: "d", snippet: "borrow checkers" },
  ];
  assert.deepEqual(applyOperators(rows, ops).map((r) => r.url.slice(-1)), ["a", "c"], "punctuation folded; whole words only");
  // One quoted word, or empty quotes, filter nothing (a word is matched by the sources already).
  assert.deepEqual(parseOperators('"rust" ""').phrases, []);
  assert.equal(applyOperators(rows, parseOperators('"rust"')), rows);
  // An unclosed quote is a plain word.
  assert.deepEqual(parseOperators('"borrow checker').phrases, []);
});

test("copy as Markdown: a heading, one link per result, nothing unsafe", () => {
  const md = resultsMarkdown(
    [
      { url: "https://docs.rs/tokio?utm_source=x&v=1", title: "Tokio [runtime]", snippet: "  An async\n runtime  " },
      { url: "javascript:alert(1)", title: "bad" },
      { url: "https://en.wikipedia.org/wiki/Rust_(programming_language)", title: "", snippet: "x".repeat(200) },
    ],
    "  rust   async ",
  );
  const lines = md.split("\n");
  assert.equal(lines[0], "## rust async");
  assert.equal(lines[1], "");
  assert.equal(lines[2], "1. [Tokio \\[runtime\\]](https://docs.rs/tokio?v=1) — An async runtime", "tracking removed, brackets escaped");
  assert.match(lines[3], /^2\. \[en\.wikipedia\.org\]\(https:\/\/en\.wikipedia\.org\/wiki\/Rust_%28programming_language%29\) — x{159}…$/, "no title: the host; parentheses encoded; long extract cut");
  assert.ok(!md.includes("javascript:"));
  assert.ok(md.endsWith("\n"));
  const many = Array.from({ length: 15 }, (_, i) => ({ url: `https://s${i}.example/`, title: `r${i}` }));
  assert.equal(resultsMarkdown(many, "q").split("\n").filter((l) => /^\d+\. /.test(l)).length, MARKDOWN_RESULTS);
  assert.equal(resultsMarkdown([], ""), "## Results\n\n");
});

test("a shortcut typed on the search page opens that site; !all stays", () => {
  assert.equal(bangUrl("!gh tokio"), "https://github.com/search?q=tokio");
  assert.match(bangUrl("rust traits !w"), /wikipedia\.org.*rust%20traits/);
  assert.equal(bangUrl("!all rust"), null);
  assert.equal(bangUrl("plain words"), null);
  assert.equal(bangUrl("!nosuchbang words"), null);
});

test("filters: from the address, from keys 1–6", () => {
  assert.equal(filterFromParam("code"), "code");
  assert.equal(filterFromParam("<script>"), "all");
  assert.equal(filterFromParam(null), "all");
  assert.deepEqual(["1", "2", "3", "4", "5", "6"].map(filterForKey), FILTERS);
  assert.equal(filterForKey("7"), null);
  assert.equal(filterForKey("a"), null);
});

test("keyboard: down enters the results, up past the first goes back to the box", () => {
  assert.equal(stepFocus(-1, 3, 1), 0);
  assert.equal(stepFocus(0, 3, 1), 1);
  assert.equal(stepFocus(2, 3, 1), 2);
  assert.equal(stepFocus(0, 3, -1), -1);
  assert.equal(stepFocus(-1, 3, -1), -1);
  assert.equal(stepFocus(-1, 0, 1), -1);
});

test("result counts are singular for one result", () => {
  assert.match(SEARCH_STRINGS.en.results(1, 5), /^1 result ·/);
  assert.match(SEARCH_STRINGS.en.results(2, 5), /^2 results ·/);
  assert.match(SEARCH_STRINGS.fr.results(1, 5), /^1 résultat ·/);
  assert.match(SEARCH_STRINGS.fr.results(3, 5), /^3 résultats ·/);
});

test("PyPI is a name lookup and docs.rs reuses the crates.io answer", () => {
  assert.equal(pypiName("  Fast_API "), "fast-api");
  assert.equal(pypiName("requests"), "requests");
  assert.equal(pypiName("how do I parse json in python today"), null, "a sentence is not a package");
  assert.equal(pypiName("c++"), null);
  assert.equal(sourceUrl("pypi", "zope.interface"), "https://pypi.org/pypi/zope-interface/json");
  assert.equal(sourceUrl("pypi", "what is this?"), null);
  assert.equal(sourceUrl("docsrs", "serde"), sourceUrl("crates", "serde"));
  const pypi = parseSource("pypi", { info: { name: "requests", summary: "Python HTTP for Humans.", version: "2.34.2", requires_python: ">=3.9", package_url: "https://pypi.org/project/requests/", project_urls: { Documentation: "https://requests.readthedocs.io" } } }, "fr");
  assert.deepEqual(pypi.map((r) => [r.title, r.url, r.meta]), [
    ["requests", "https://pypi.org/project/requests/", "v2.34.2 · Python >=3.9"],
    ["requests — documentation", "https://requests.readthedocs.io/", ""],
  ]);
  assert.deepEqual(parseSource("pypi", null, "en"), [], "a 404 lookup is no result");
  assert.deepEqual(parseSource("pypi", { info: { name: "x", project_urls: { Documentation: "javascript:alert(1)" } } }, "en").length, 1);
  const docs = parseSource("docsrs", { crates: [{ name: "tokio", description: "Runtime", max_stable_version: "1.48.0" }] }, "en");
  assert.deepEqual(docs[0], { title: "tokio — docs.rs", url: "https://docs.rs/tokio", snippet: "Runtime", meta: "v1.48.0" });
  assert.ok(LENSES.dev.includes("pypi") && LENSES.dev.includes("docsrs"));
});

test("optional sources: crates.io, arXiv and OpenStreetMap are read", async () => {
  const { parseArxiv } = await import("../src/hud/search-model.mjs");
  const crates = parseSource("crates", { crates: [{ name: "tokio", description: "An event-driven runtime", max_stable_version: "1.48.0", downloads: 1234 }] }, "en");
  assert.deepEqual(crates[0], { title: "tokio", url: "https://crates.io/crates/tokio", snippet: "An event-driven runtime", meta: "v1.48.0 · 1,234 downloads" });
  const atom = `<feed><entry><id>http://arxiv.org/abs/1706.03762v7</id><published>2017-06-12T17:57:34Z</published><title>Attention Is All
    You Need</title><summary>The dominant sequence transduction models &amp; more.</summary><author><name>Ashish Vaswani</name></author><author><name>Noam Shazeer</name></author></entry>
    <entry><id>https://evil.example/x</id><title>x</title></entry></feed>`;
  const papers = parseArxiv(atom);
  assert.equal(papers.length, 1, "only arxiv.org abstracts are kept");
  assert.deepEqual(papers[0], { title: "Attention Is All You Need", url: "https://arxiv.org/abs/1706.03762v7", snippet: "The dominant sequence transduction models & more.", meta: "2017 · Ashish Vaswani, Noam Shazeer" });
  assert.equal(parseSource("arxiv", atom)[0].url, papers[0].url);
  const places = parseSource("osm", [{ osm_type: "node", osm_id: 42, display_name: "Pointe-à-Pitre, Guadeloupe, France", category: "place", type: "town" }, { display_name: "no id" }], "fr");
  assert.deepEqual(places, [{ title: "Pointe-à-Pitre", url: "https://www.openstreetmap.org/node/42", snippet: "Pointe-à-Pitre, Guadeloupe, France", meta: "place · town" }]);
  assert.match(sourceUrl("osm", "x", "fr"), /accept-language=fr/);
});

test("operators: type:, after: and lang: reach the sources that understand them", () => {
  const ops = parseOperators("rust type:pdf after:2024 lang:fr traits");
  assert.deepEqual(ops, { words: "rust traits", exclude: [], site: "", notSites: [], type: "pdf", after: "2024", lang: "fr", phrases: [] });
  assert.equal(sourceQuery("web", "rust type:pdf after:2024 -async"), "rust -async filetype:pdf", "DuckDuckGo gets filetype:, not after:");
  assert.equal(sourceQuery("github", "rust after:2024"), "rust");
  assert.match(sourceUrl("stackoverflow", "rust", "en", ops), /&fromdate=1704067200$/);
  assert.match(sourceUrl("github", "rust", "en", ops), /\+pushed:%3E%3D2024-01-01$/);
  assert.match(sourceUrl("hackernews", "rust", "en", ops), /numericFilters=created_at_i%3E%3D1704067200$/);
  assert.doesNotMatch(sourceUrl("stackoverflow", "rust", "en", {}), /fromdate/);
  assert.equal(parseOperators("after:yesterday").after, "", "a date that cannot be read stays a word");
  const rows = [{ url: "https://a.example/paper.PDF", title: "a" }, { url: "https://a.example/page", title: "b" }];
  assert.deepEqual(applyOperators(rows, parseOperators("x type:pdf")).map((r) => r.title), ["a"]);
});

test("lenses pick known sources, and the current one is recognised", async () => {
  const { lensSources, currentLens } = await import("../src/hud/search-model.mjs");
  const known = new Set(SOURCES.map((s) => s.id));
  for (const [id, list] of Object.entries(LENSES)) {
    for (const s of list) assert.ok(known.has(s), `${id}: ${s}`);
    for (const lang of ["fr", "en"]) assert.ok(SEARCH_STRINGS[lang].lenses[id], `${lang}: ${id}`);
    assert.equal(currentLens([...lensSources(id)].reverse()), id);
  }
  assert.equal(lensSources("nope"), null);
  assert.equal(currentLens(["web"]), "");
});

test("in short: only a page whose title is the query itself", async () => {
  const { leadAnswer } = await import("../src/hud/search-model.mjs");
  const text = "Rust est un langage de programmation compilé multi-paradigme conçu par Mozilla.";
  const by = { web: [], wikipedia: [{ title: "Rust (langage)", url: "https://fr.wikipedia.org/wiki/Rust_(langage)", snippet: text }] };
  assert.deepEqual(leadAnswer(by, "rust"), { title: "Rust (langage)", url: "https://fr.wikipedia.org/wiki/Rust_(langage)", text, source: "wikipedia" });
  assert.equal(leadAnswer(by, "rust async runtime"), null, "a lookalike title is not an answer");
  assert.equal(leadAnswer({ wikipedia: null }, "rust"), null, "a source still loading");
  assert.equal(leadAnswer({ mdn: [{ title: "Array.prototype.map()", url: "https://developer.mozilla.org/x", snippet: "The map() method of Array instances creates a new array populated with results." }] }, "array prototype map").source, "mdn");
});

test("highlights start a word; a two-letter word must be whole", () => {
  const hits = (text, q) => highlight(text, q).filter((p) => p.hit).map((p) => p.text);
  assert.deepEqual(hits("This comprehensive guide, en bref", "100 km/h en mph"), ["en"]);
  assert.deepEqual(hits("asynchronous, Rust and rusty", "rust async"), ["async", "Rust", "rust"]);
  assert.deepEqual(hits("trust me", "rust"), [], "not inside a word");
  assert.deepEqual(hits("Électricité", "élec"), ["Élec"]);
});

test("operators: -site: leaves sites (and their subdomains) out", () => {
  const ops = parseOperators("recette crêpes -site:pinterest.com -site:www.Marmiton.org -sucre");
  assert.deepEqual([ops.words, ops.notSites, ops.exclude], ["recette crêpes", ["pinterest.com", "marmiton.org"], ["sucre"]]);
  assert.equal(sourceQuery("web", "crêpes -site:pinterest.com"), "crêpes -site:pinterest.com", "DuckDuckGo gets it raw");
  assert.equal(sourceQuery("wikipedia", "crêpes -site:pinterest.com"), "crêpes");
  const rows = [{ url: "https://fr.pinterest.com/pin/1" }, { url: "https://www.marmiton.org/r" }, { url: "https://cuisine.example/crepes" }, { url: "https://notpinterest.com/" }];
  assert.deepEqual(applyOperators(rows, ops).map((r) => r.url), ["https://cuisine.example/crepes", "https://notpinterest.com/"]);
});

test("a new search is a history step, so Back brings the previous one back", () => {
  assert.equal(historyStep("rust traits", "tokio"), "push");
  assert.equal(historyStep("rust traits", "rust traits"), "replace", "the same search twice: no extra step");
  assert.equal(historyStep("rust  traits ", "rust traits"), "replace", "spacing does not count");
  assert.equal(historyStep("", "tokio"), "replace", "the first search replaces the empty page");
  assert.equal(historyStep(null, "tokio"), "replace");
});
