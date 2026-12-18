import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  movePin,
  bangTarget,
  cleanNote,
  MAX_NOTE_CHARS,
  parseBang,
  KEY_SHEET,
  shortcutKeys,
  opensKeySheet,
  START_DEFAULTS,
  normalizeSettings,
  resolveInput,
  pickLanguage,
  greeting,
  compareVersions,
  newerRelease,
  updateSize,
  withLiveLook,
  profileChoices,
  searchWithUrl,
  SEARCH_WITH,
  BANGS,
  KEYWORDS,
  TIPS,
  tipOfTheDay,
  recentDownloads,
  LIVE_KEYS,
  downloadText,
  onAccent,
  tiles,
  STRINGS, normalizeLook, backgroundCss, fitWithin, BACKGROUNDS, LOOK_DEFAULTS, MAX_IMAGE_CHARS, recentClosed, diskNotice, rememberSearch, MAX_SEARCHES, searchSuggestions, MAX_SUGGESTIONS, themeAt, clockNotice, CLOCK_FLOOR, SECTION_ORDER, normalizeOrder, moveSection } from "../src/hud/start-model.mjs";

test("settings: defaults, valid overrides, invalid values dropped", () => {
  assert.deepEqual(normalizeSettings(undefined, "0.4.0"), { ...START_DEFAULTS, version: "0.4.0" });
  const s = normalizeSettings({
    theme: "light",
    accent: "#00AAFF",
    homepage: "https://example.org/",
    searchName: "Qwant",
    searchUrl: "https://www.qwant.com/?q={q}",
    checkUpdates: false,
    version: "v0.4.0-preview.1",
  });
  assert.equal(s.theme, "light");
  assert.equal(s.accent, "#00aaff");
  assert.equal(s.homepage, "https://example.org/");
  assert.equal(s.searchUrl, "https://www.qwant.com/?q={q}");
  assert.equal(s.checkUpdates, false);
  assert.equal(s.version, "v0.4.0-preview.1");
  const bad = normalizeSettings({ theme: "neon", accent: "red", homepage: "javascript:alert(1)", searchUrl: "https://x.example/search", checkUpdates: "yes" });
  assert.equal(bad.theme, "dark");
  assert.equal(bad.accent, START_DEFAULTS.accent);
  assert.equal(bad.homepage, "start");
  assert.equal(bad.searchUrl, START_DEFAULTS.searchUrl, "a template without {q} is refused");
  assert.equal(bad.checkUpdates, true);
});

test("omnibox: URLs and domains open, everything else is searched", () => {
  const ddg = START_DEFAULTS.searchUrl;
  assert.equal(resolveInput("   ", ddg), null);
  assert.equal(resolveInput("https://mozilla.org/a?b=1"), "https://mozilla.org/a?b=1");
  assert.equal(resolveInput("github.com/Pineapple-Dev-s"), "https://github.com/Pineapple-Dev-s");
  assert.equal(resolveInput("localhost:3000/app"), "http://localhost:3000/app");
  assert.equal(resolveInput("192.168.1.10:8080"), "http://192.168.1.10:8080");
  assert.equal(resolveInput("about:config"), "about:config");
  assert.equal(resolveInput("météo à Pointe-à-Pitre"), "https://duckduckgo.com/?q=m%C3%A9t%C3%A9o%20%C3%A0%20Pointe-%C3%A0-Pitre");
  assert.equal(resolveInput("3.14"), "https://duckduckgo.com/?q=3.14", "numbers are searched");
  assert.equal(resolveInput("rust lang", "https://www.qwant.com/?q={q}"), "https://www.qwant.com/?q=rust%20lang");
});

test("language and greeting", () => {
  assert.equal(pickLanguage("auto", "fr-FR"), "fr");
  assert.equal(pickLanguage("auto", "en-US"), "en");
  assert.equal(pickLanguage("fr", "en-US"), "fr");
  assert.equal(pickLanguage("de", "fr"), "en");
  assert.equal(greeting(new Date(2026, 11, 2, 8), "fr"), "Bonjour");
  assert.equal(greeting(new Date(2026, 11, 2, 20), "fr"), "Bonsoir");
  assert.equal(greeting(new Date(2026, 11, 2, 2), "en"), "Good night");
  assert.deepEqual(Object.keys(STRINGS.fr).sort(), Object.keys(STRINGS.en).sort(), "both languages have every string");
});

test("versions: semver with pre-releases", () => {
  assert.ok(compareVersions("v0.4.0", "0.3.9") > 0);
  assert.ok(compareVersions("v0.4.0-preview.1", "v0.4.0") < 0);
  assert.ok(compareVersions("v0.4.0-preview.10", "v0.4.0-preview.2") > 0);
  assert.equal(compareVersions("v1.0.0", "1.0"), 0);
  assert.ok(compareVersions("garbage", "0.0.1") < 0);
});

test("update notice: newer releases only, pre-releases for preview builds", () => {
  const feed = [
    { tag_name: "v0.5.0-preview.1", prerelease: true, html_url: "https://g/5p1" },
    { tag_name: "v0.4.0", prerelease: false, html_url: "https://g/4" },
    { tag_name: "v0.9.0", draft: true },
    { tag_name: "nightly" },
  ];
  assert.deepEqual(newerRelease(feed, "v0.4.0-preview.1"), { tag: "v0.5.0-preview.1", url: "https://g/5p1", security: false, highlights: [] });
  assert.equal(newerRelease(feed, "0.4.0"), null, "stable builds ignore pre-releases");
  assert.deepEqual(newerRelease(feed, "0.3.0"), { tag: "v0.4.0", url: "https://g/4", security: false, highlights: [] });
  assert.equal(newerRelease({ message: "rate limited" }, "0.1.0"), null);
  assert.deepEqual(newerRelease(feed, "v0.4.0-preview.1", "stable"), { tag: "v0.4.0", url: "https://g/4", security: false, highlights: [] }, "the stable channel skips previews");
});

test("update notice: highlights and security fixes come from the release notes", async () => {
  const { releaseHighlights, fixesSecurity } = await import("../src/hud/start-model.mjs");
  const body = "## Nouveautés\n\n- **Moteur** : Firefox 140.0.2 ([MFSA 2026-41](https://mozilla.org/x))\n* `oxidefox dev` lists containers\n  - nested item\ntext\n-\n- third\n";
  assert.deepEqual(releaseHighlights(body, 3), ["Moteur : Firefox 140.0.2 (MFSA 2026-41)", "oxidefox dev lists containers", "nested item"]);
  assert.equal(releaseHighlights(`- ${"x".repeat(200)}`)[0].length, 140);
  assert.deepEqual(releaseHighlights(null), []);
  assert.equal(fixesSecurity("Engine update: fixes CVE-2026-1234"), true);
  assert.equal(fixesSecurity("Correctif de sécurité du moteur"), true);
  assert.equal(fixesSecurity("See SECURITY.md; security levels are faster"), false);
  assert.equal(fixesSecurity("Faster start page"), false);
  assert.equal(fixesSecurity(undefined), false);
  const feed = [{ tag_name: "v1.0.0", html_url: "https://g/1", body: "- Security fix: engine 140.0.2\n- New look" }];
  assert.deepEqual(newerRelease(feed, "0.9.0"), { tag: "v1.0.0", url: "https://g/1", security: true, highlights: ["Security fix: engine 140.0.2", "New look"] });
});

test("federated search: !all opens the engine and the chosen shortcuts, six at most", async () => {
  const { federatedTargets, FEDERATED_MAX, normalizeSettings } = await import("../src/hud/start-model.mjs");
  const engine = "https://duckduckgo.com/?q={q}";
  const urls = federatedTargets("!all rust async", engine, ["w", "gh", "w", "nope", "crates"]);
  assert.equal(urls[0], "https://duckduckgo.com/?q=rust%20async");
  assert.equal(urls.length, 4, "duplicates and unknown shortcuts are skipped");
  assert.ok(urls[3].startsWith("https://crates.io/"), "keyword engines work too");
  assert.equal(federatedTargets("rust async !ALL", engine, [])[0], "https://duckduckgo.com/?q=rust%20async");
  assert.equal(federatedTargets("rust async", engine), null);
  assert.equal(federatedTargets("!all", engine), null);
  assert.equal(federatedTargets("!all x", engine, ["w", "we", "yt", "gh", "m", "mdn", "so"]).length, FEDERATED_MAX);
  assert.deepEqual(normalizeSettings({ federatedEngines: ["gh", "bad key", 3, "so"] }).federated, ["gh", "so"]);
  assert.deepEqual(normalizeSettings({}).federated, ["w", "gh", "so", "mdn", "yt"]);
});

test("update size and download progress", () => {
  const feed = [{ tag_name: "v0.7.0", assets: [{ name: "OxideFox-v0.7.0-windows-x64.zip", size: 90 << 20 }, { name: "OxideFox-v0.7.0-linux-x64.tar.gz", size: 80 << 20 }] }];
  assert.equal(updateSize(feed, "v0.7.0", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"), 90 << 20);
  assert.equal(updateSize(feed, "v0.7.0", "Mozilla/5.0 (X11; Linux x86_64)"), 80 << 20);
  assert.equal(updateSize(feed, "v0.7.0", "Mozilla/5.0 (Macintosh)"), 0);
  assert.equal(updateSize(feed, "v0.8.0", "Windows"), 0);
  assert.equal(updateSize(null, "v0.7.0", "Windows"), 0);
  assert.equal(downloadText("Téléchargement…", { percent: 41.6 }), "Téléchargement… 42 %");
  assert.equal(downloadText("Téléchargement…", null), "Téléchargement…");
  assert.equal(downloadText("x", { percent: 130 }), "x 100 %");
});

test("accent contrast matches the Rust side", () => {
  assert.equal(onAccent("#ff4f00"), "#09090b");
  assert.equal(onAccent("#1e3a8a"), "#ffffff");
  assert.equal(onAccent("nope"), "#09090b");
});

test("top-site tiles: http(s), one per host, safe favicons", () => {
  const list = tiles([
    { url: "https://www.youtube.com/", title: "YouTube", favicon: "data:image/png;base64,AA" },
    { url: "https://www.youtube.com/feed", title: "dup" },
    { url: "javascript:alert(1)", title: "x" },
    { url: "file:///etc/passwd" },
    { url: "http://localhost:3000/", favicon: "javascript:x" },
    { url: "not a url" },
    { url: "https://tracker.example/", favicon: "https://tracker.example/favicon.ico?u=1" },
  ]);
  assert.deepEqual(list.map((t) => t.host), ["youtube.com", "localhost:3000", "tracker.example"]);
  assert.equal(list[2].favicon, null, "an icon address would contact the site: a letter instead");
  assert.equal(tiles([{ url: "https://a.example/", favicon: "data:text/html,<b>" }])[0].favicon, null, "not an image");
  assert.equal(tiles([{ url: "https://a.example/", favicon: "data:image/svg+xml;base64,AA" }])[0].favicon, "data:image/svg+xml;base64,AA");
  assert.equal(list[0].favicon, "data:image/png;base64,AA");
  assert.equal(list[1].favicon, null);
  assert.equal(list[1].title, "localhost:3000");
  assert.equal(tiles(Array.from({ length: 20 }, (_, i) => ({ url: `https://s${i}.example/` })), 8).length, 8);
});

test("manifest wires the start page as new tab and home page", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.chrome_url_overrides.newtab, "pages/start.html");
  assert.equal(manifest.chrome_settings_overrides.homepage, "pages/start.html?home=1");
  assert.ok(manifest.permissions.includes("topSites"));
  const html = readFileSync(new URL("../pages/start.html", import.meta.url), "utf8");
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/.test(html), "no inline scripts (extension CSP)");
  for (const id of ["search", "sites", "daemon", "update", "open-hud", "open-wall", "open-private", "open-settings"]) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
});

test("pins: typed addresses, merge with top sites, hidden hosts, replacement", async () => {
  const { makePin, mergeTiles, addPin, MAX_PINS } = await import("../src/hud/start-model.mjs");
  assert.deepEqual(makePin("example.org"), { url: "https://example.org/", title: "example.org" });
  assert.deepEqual(makePin("http://www.site.fr/a", " Mon site "), { url: "http://www.site.fr/a", title: "Mon site" });
  assert.equal(makePin("not a url"), null);
  assert.equal(makePin("javascript:alert(1)"), null);
  assert.equal(makePin("intranet"), null);
  assert.ok(makePin("localhost:3000"));

  const top = [
    { url: "https://www.youtube.com/", title: "YouTube" },
    { url: "https://example.org/", title: "Example" },
    { url: "https://news.site/", title: "News" },
  ];
  const merged = mergeTiles([{ url: "https://example.org/x", title: "Pinned example" }], top, ["news.site"]);
  assert.deepEqual(
    merged.map((t) => [t.title, t.pinned]),
    [
      ["Pinned example", true],
      ["YouTube", false],
    ],
  );
  let pins = [];
  for (let i = 0; i < MAX_PINS + 3; i += 1) pins = addPin(pins, { url: `https://s${i}.org/`, title: `s${i}` });
  assert.equal(pins.length, MAX_PINS);
  pins = addPin(pins, { url: "https://s5.org/new", title: "again" });
  assert.equal(pins.filter((p) => p.url.includes("s5.org")).length, 1);
  assert.equal(pins.at(-1).title, "again");
});

test("start-page look: validation, photo fallback and CSS", () => {
  assert.deepEqual(normalizeLook(null), LOOK_DEFAULTS);
  assert.deepEqual(normalizeLook({ background: "plaid", blur: "yes", showSites: false }), { ...LOOK_DEFAULTS, showSites: false });
  // A photo background needs a usable photo.
  assert.equal(normalizeLook({ background: "image" }).background, "accent");
  assert.equal(normalizeLook({ background: "image", image: "javascript:alert(1)" }).image, "");
  assert.equal(normalizeLook({ background: "image", image: "data:image/svg+xml;base64,PHN2Zz4=" }).image, "", "no SVG");
  assert.equal(normalizeLook({ background: "image", image: 'data:image/png;base64,AA") , url("https://x' }).image, "", "no CSS break-out");
  const big = "data:image/jpeg;base64," + "A".repeat(MAX_IMAGE_CHARS);
  assert.equal(normalizeLook({ background: "image", image: big }).background, "accent", "too large");
  const photo = normalizeLook({ background: "image", image: "data:image/jpeg;base64,/9j/AA==", dim: false });
  assert.equal(photo.background, "image");
  assert.equal(backgroundCss(photo), 'url("data:image/jpeg;base64,/9j/AA==") center / cover no-repeat fixed');
  assert.match(backgroundCss({ ...photo, dim: true }), /^linear-gradient\(/);
  assert.equal(backgroundCss(normalizeLook({})), "", "accent keeps the stylesheet base colour");
  assert.equal(backgroundCss(normalizeLook({ background: "none" })), "none");
  for (const id of ["aurora", "sunset", "ocean", "forest", "ember"]) assert.match(BACKGROUNDS[id], /gradient/);
  assert.deepEqual(fitWithin(4000, 3000), { width: 1920, height: 1440 });
  assert.deepEqual(fitWithin(800, 600), { width: 800, height: 600 }, "never scaled up");
  assert.deepEqual(fitWithin(1000, 4000, 1000), { width: 250, height: 1000 });
});

test("recently closed: web pages only, windows counted, limited", () => {
  const sessions = [
    { lastModified: 9, tab: { sessionId: "t1", url: "https://www.lemonde.fr/article", title: "Le Monde" } },
    { lastModified: 8, tab: { sessionId: "t2", url: "moz-extension://abc/pages/start.html", title: "OxideFox" } },
    { lastModified: 7, window: { sessionId: "w1", tabs: [{ url: "about:blank" }, { url: "https://github.com/", title: "GitHub" }, { url: "http://localhost:3000/" }] } },
    { lastModified: 6, window: { sessionId: "w2", tabs: [{ url: "about:config" }] } },
    { lastModified: 5, tab: { sessionId: "t3", url: "https://example.org/", title: "" } },
    { lastModified: 4, tab: { url: "https://no-id.example/" } },
  ];
  assert.deepEqual(recentClosed(sessions), [
    { sessionId: "t1", kind: "tab", title: "Le Monde", host: "lemonde.fr", count: 1 },
    { sessionId: "w1", kind: "window", title: "GitHub", host: "github.com", count: 2 },
    { sessionId: "t3", kind: "tab", title: "example.org", host: "example.org", count: 1 },
  ]);
  assert.equal(recentClosed(sessions, 1).length, 1);
  assert.deepEqual(recentClosed(undefined), []);
  assert.equal(normalizeLook({ showRecent: false }).showRecent, false);
});

test("key sheet: same groups in every language, keys split for display", () => {
  assert.equal(KEY_SHEET.fr.length, KEY_SHEET.en.length);
  KEY_SHEET.fr.forEach((group, i) => assert.equal(group.rows.length, KEY_SHEET.en[i].rows.length));
  assert.deepEqual(shortcutKeys("Ctrl+Maj+T"), ["Ctrl", "Maj", "T"]);
  assert.deepEqual(shortcutKeys("Ctrl++"), ["Ctrl", "+"]);
  assert.deepEqual(shortcutKeys("Ctrl+T", true), ["⌘", "T"]);
  assert.deepEqual(shortcutKeys("Alt+K", true), ["Alt", "K"]);
  assert.deepEqual(shortcutKeys("?"), ["?"]);
});

test("key sheet: '?' opens it, but not while typing", () => {
  const body = { tagName: "BODY" };
  assert.equal(opensKeySheet({ key: "?" }, body), true);
  assert.equal(opensKeySheet({ key: "?" }, { tagName: "INPUT" }), false);
  assert.equal(opensKeySheet({ key: "?" }, { tagName: "DIV", isContentEditable: true }), false);
  assert.equal(opensKeySheet({ key: "?", ctrlKey: true }, body), false);
  assert.equal(opensKeySheet({ key: "/" }, body), false);
});

test("bangs search another site, before or after the words", () => {
  assert.equal(resolveInput("!w Pointe-à-Pitre"), "https://fr.wikipedia.org/w/index.php?search=Pointe-%C3%A0-Pitre");
  assert.equal(resolveInput("rust traits !GH"), "https://github.com/search?q=rust%20traits");
  assert.equal(resolveInput("!yt  lofi  "), "https://www.youtube.com/results?search_query=lofi");
  // Unknown bangs and lone bangs are plain searches.
  assert.equal(parseBang("!nope cats"), null);
  assert.equal(parseBang("!w"), null);
  assert.equal(resolveInput("!nope cats", "https://s.example/?q={q}"), "https://s.example/?q=!nope%20cats");
  // A URL is never mistaken for a bang.
  assert.equal(resolveInput("https://example.org/!w x"), "https://example.org/!w x");
});

test("notepad: off by default, notes are trimmed and bounded", () => {
  assert.equal(normalizeLook({}).showNotes, false);
  assert.equal(normalizeLook({ showNotes: true }).showNotes, true);
  assert.equal(cleanNote("courses\n- pain\n  \n"), "courses\n- pain");
  assert.equal(cleanNote(42), "");
  assert.equal(cleanNote("x".repeat(MAX_NOTE_CHARS + 10)).length, MAX_NOTE_CHARS);
});

test("bang chip: shown as soon as a known bang is typed", () => {
  assert.equal(bangTarget("!yt"), "YouTube");
  assert.equal(bangTarget("rust traits !GH"), "GitHub");
  assert.equal(bangTarget("!w Guadeloupe"), "Wikipédia");
  assert.equal(bangTarget("!y"), null);
  assert.equal(bangTarget("hello!w"), null);
  assert.equal(bangTarget(""), null);
});

test("pins: move keeps the others in order, clamps, ignores unknown URLs", () => {
  const pins = ["a", "b", "c", "d"].map((x) => ({ url: `https://${x}.example/`, title: x }));
  const titles = (list) => list.map((p) => p.title).join("");
  assert.equal(titles(movePin(pins, "https://d.example/", 0)), "dabc");
  assert.equal(titles(movePin(pins, "https://a.example/", 2)), "bcad");
  assert.equal(titles(movePin(pins, "https://b.example/", -5)), "bacd");
  assert.equal(titles(movePin(pins, "https://b.example/", 99)), "acdb");
  assert.equal(titles(movePin(pins, "https://zzz.example/", 0)), "abcd");
  assert.equal(titles(pins), "abcd", "the input is not mutated");
});

test("help: the problem report link carries the version and the system, nothing else", async () => {
  const { reportUrl, osFamily, ISSUES_URL, HELP } = await import("../src/hud/help-model.mjs");
  const url = new URL(reportUrl({ version: "0.9.0", engine: "140.0", os: osFamily("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0)"), lang: "fr" }));
  assert.equal(`${url.origin}${url.pathname}`, ISSUES_URL);
  const body = url.searchParams.get("body");
  assert.match(body, /OxideFox 0\.9\.0 · Gecko 140\.0 · Windows$/);
  assert.match(body, /Ce qui se passe/);
  assert.equal(url.searchParams.get("labels"), "bug");
  // Whatever is passed in, no address or markup can ride along.
  const sneaky = new URL(reportUrl({ version: "<img src=x>https://evil/?q=secret", os: "Linux" })).searchParams.get("body");
  assert.doesNotMatch(sneaky, /https:|<img|\?q=/);
  assert.equal(osFamily("Mozilla/5.0 (Macintosh; Intel Mac OS X 14.0)"), "macOS");
  assert.equal(osFamily("Mozilla/5.0 (X11; Linux x86_64)"), "Linux");
  for (const lang of ["fr", "en"]) assert.ok(HELP[lang].report && HELP[lang].reportHint);
});

test("help: both languages have the same sections, search folds accents", async () => {
  const { HELP, filterHelp } = await import("../src/hud/help-model.mjs");
  const ids = (lang) => HELP[lang].sections.map((s) => s.id);
  assert.deepEqual(ids("fr"), ids("en"));
  assert.equal(filterHelp(HELP.fr.sections, "").length, HELP.fr.sections.length);
  const hits = filterHelp(HELP.fr.sections, "donnees");
  assert.ok(hits.some((s) => s.id === "data"), "« données » found without its accent");
  assert.deepEqual(filterHelp(HELP.en.sections, "zzzz-nothing"), []);
});

test("the live look overrides the managed accent and theme, valid values only", () => {
  const managed = { accent: "#ff4f00", theme: "dark", language: "fr" };
  assert.deepEqual(withLiveLook(managed, { accent: "#2563EB", theme: "light" }), { accent: "#2563EB", theme: "light", language: "fr" });
  assert.deepEqual(withLiveLook(managed, { accent: "red", theme: "neon" }), managed);
  assert.deepEqual(withLiveLook(managed, null), managed);
  assert.deepEqual(withLiveLook(null, { theme: "system" }), { theme: "system" });
  assert.deepEqual([...LIVE_KEYS], ["accent", "theme"]);
});

test("tip of the day: same all day, both languages aligned", () => {
  assert.equal(TIPS.fr.length, TIPS.en.length);
  assert.ok(TIPS.fr.some((t) => t.includes("!all")) && TIPS.en.some((t) => t.includes("!all")), "a tip shows OxideFox Search");
  // A new tip every day until the list comes round again (no repeat in a cycle).
  const seen = new Set();
  for (let d = 0; d < TIPS.en.length; d++) seen.add(tipOfTheDay("en", new Date(2026, 0, 1 + d, 12)));
  assert.equal(seen.size, TIPS.en.length);
  const morning = new Date(2026, 11, 2, 8, 0);
  const evening = new Date(2026, 11, 2, 22, 0);
  const tomorrow = new Date(2026, 11, 3, 8, 0);
  assert.equal(tipOfTheDay("fr", morning), tipOfTheDay("fr", evening));
  assert.notEqual(tipOfTheDay("fr", morning), tipOfTheDay("fr", tomorrow));
  assert.equal(TIPS.en.indexOf(tipOfTheDay("en", morning)), TIPS.fr.indexOf(tipOfTheDay("fr", morning)));
});

test("recent downloads: complete files only, newest first", () => {
  const items = [
    { id: 1, state: "complete", filename: "C:\\Users\\a\\Downloads\\old.pdf", url: "https://www.example.com/old.pdf", endTime: "2026-12-01T10:00:00Z" },
    { id: 2, state: "in_progress", filename: "/home/a/big.iso", url: "https://x.org/big.iso" },
    { id: 3, state: "complete", filename: "/home/a/new.zip", url: "https://github.com/new.zip", endTime: "2026-12-02T10:00:00Z", exists: false },
  ];
  assert.deepEqual(recentDownloads(items), [
    { id: 3, name: "new.zip", host: "github.com", exists: false },
    { id: 1, name: "old.pdf", host: "example.com", exists: true },
  ]);
  assert.deepEqual(recentDownloads(null), []);
});

test("search with: a menu entry and a selection give the engine's results page", () => {
  assert.equal(searchWithUrl("search-with:w", "  Pointe-à-Pitre\n carnaval "), "https://fr.wikipedia.org/w/index.php?search=Pointe-%C3%A0-Pitre%20carnaval");
  assert.equal(searchWithUrl("search-with:w", "   "), null);
  assert.equal(searchWithUrl("search-with:nope", "x"), null);
  assert.equal(searchWithUrl("steal-element", "x"), null);
  for (const key of SEARCH_WITH) assert.ok(BANGS[key], key);
});

test("profile switch: the other profiles, the main one when on an extra profile", () => {
  assert.deepEqual(profileChoices({ current: null, users: ["Perso", "Travail"] }), ["Perso", "Travail"]);
  assert.deepEqual(profileChoices({ current: "travail", users: ["Perso", "Travail"] }), ["default", "Perso"]);
  assert.deepEqual(profileChoices({ current: null, users: [] }), []);
  assert.deepEqual(profileChoices(null), []);
});

test("the start page warns when the profile's disk is nearly full", () => {
  assert.equal(diskNotice({ freeBytes: 50e9, low: false, critical: false }, STRINGS.en), "");
  assert.equal(diskNotice({ freeBytes: null, low: false }, STRINGS.en), "");
  assert.equal(diskNotice(null, STRINGS.fr), "");
  assert.match(diskNotice({ freeBytes: 600 * 1048576, low: true, critical: false }, STRINGS.fr), /presque plein \(600 Mo libres\)/);
  assert.match(diskNotice({ freeBytes: 2.5 * 1024 ** 3, low: true, critical: false }, STRINGS.fr), /\(2,5 Go libres\)/);
  assert.match(diskNotice({ freeBytes: 2.5 * 1024 ** 3, low: true, critical: false }, STRINGS.en), /\(2\.5 GB free\)/);
  assert.match(diskNotice({ freeBytes: 80 * 1048576, low: true, critical: true }, STRINGS.en), /^Disk full \(80 MB free\)/);
});

test("start-page searches are remembered newest first, without duplicates", () => {
  assert.deepEqual(rememberSearch(undefined, "  rust book "), ["rust book"]);
  assert.deepEqual(rememberSearch(["rust book", "météo"], "Météo"), ["Météo", "rust book"]);
  assert.deepEqual(rememberSearch(["a", 3, "", "b"], ""), ["a", "b"]);
  const many = Array.from({ length: 40 }, (_, i) => `q${i}`);
  const kept = rememberSearch(many, "new");
  assert.equal(kept.length, MAX_SEARCHES);
  assert.equal(kept[0], "new");
  assert.equal(normalizeLook({}).searchHistory, true);
  assert.equal(normalizeLook({ searchHistory: false }).searchHistory, false);
  assert.equal(normalizeLook({ tileSize: "large" }).tileSize, "large");
  assert.equal(normalizeLook({ tileSize: "huge" }).tileSize, "medium");
  assert.equal(normalizeLook({}).siteList, false);
  assert.equal(normalizeLook({ siteList: true }).siteList, true);
  assert.equal(normalizeLook({}).themeByHour, false);
  assert.deepEqual([0, 6, 7, 12, 18, 19, 23].map(themeAt), ["dark", "dark", "light", "light", "light", "dark", "dark"]);
});

test("a wrong system clock gets a notice", () => {
  const now = Date.UTC(2026, 11, 2, 12);
  for (const s of [STRINGS.fr, STRINGS.en]) {
    assert.equal(clockNotice(now, "Wed, 02 Dec 2026 11:00:00 GMT", s), "");
    assert.equal(clockNotice(now, null, s), "");
    assert.equal(clockNotice(now, "not a date", s), "");
    assert.equal(clockNotice(now, "Fri, 04 Dec 2026 12:00:00 GMT", s), s.clockWrong);
    assert.equal(clockNotice(CLOCK_FLOOR - 1, null, s), s.clockWrong);
    assert.ok(s.clockWrong.length > 40);
  }
});

test("every bang is listed in both shortcut sheets and points to HTTPS", () => {
  for (const lang of ["fr", "en"]) {
    const text = KEY_SHEET[lang].flatMap((g) => g.rows.map(([combo]) => combo)).join(" ");
    for (const key of Object.keys(BANGS)) {
      assert.match(text, new RegExp(`!${key}(?![a-z])`), `${lang}: !${key}`);
    }
  }
  for (const { url } of [...Object.values(BANGS), ...Object.values(KEYWORDS)]) {
    assert.ok(url.startsWith("https://") && url.includes("{q}"), url);
  }
});

test("@ keyword engines work in the start-page box", () => {
  assert.equal(resolveInput("@crates serde json"), "https://crates.io/search?q=serde%20json");
  assert.equal(resolveInput("@STD vec"), "https://doc.rust-lang.org/std/?search=vec");
  assert.deepEqual(parseBang("@osv lodash"), { url: KEYWORDS.osv.url, query: "lodash" });
  // An unknown keyword is an ordinary search.
  assert.equal(parseBang("@nope x"), null);
  assert.equal(resolveInput("!caniuse :has"), "https://caniuse.com/?search=%3Ahas");
});

test("help: up to date with what 0.9 does, in both languages", async () => {
  const { HELP } = await import("../src/hud/help-model.mjs");
  for (const lang of ["fr", "en"]) {
    const text = (id) => {
      const section = HELP[lang].sections.find((s) => s.id === id);
      assert.ok(section, `${lang}: ${id}`);
      return section.body.flat().join(" ");
    };
    assert.doesNotMatch(text("tabs"), /30 minutes/, "tabs no longer sleep by default");
    assert.match(text("privacy"), /Global Privacy Control/);
    assert.match(text("privacy"), /Quad9/);
    for (const key of Object.keys(KEYWORDS)) assert.ok(text("search").includes(`@${key} (`), `${lang}: @${key}`);
    for (const key of Object.keys(BANGS)) assert.ok(text("search").includes(`!${key}`), `${lang}: !${key}`);
    assert.match(text("ai"), /(journal|log)/i);
    assert.match(text("limits"), /(1 Go|1 GB)/);
    assert.match(text("trouble"), /(100 %|100%)/);
    assert.match(text("agents"), /Ctrl\+(Maj|Shift)\+K/);
  }
});

test("no @ keyword hides one of Firefox's own (@google, @bing, @tabs…)", () => {
  const firefox = ["google", "bing", "duckduckgo", "wikipedia", "amazon", "ebay", "ecosia", "qwant", "perplexity", "history", "bookmarks", "tabs", "actions"];
  for (const key of Object.keys(KEYWORDS)) assert.ok(!firefox.includes(key), `@${key}`);
  for (const key of Object.keys(KEYWORDS)) assert.match(key, /^[a-z][a-z0-9]*$/, `@${key} is one plain word`);
});

test("search suggestions come from this computer, without duplicates", () => {
  const results = [
    { title: "Rust book", url: "https://doc.rust-lang.org/book/" },
    { title: "Settings", url: "about:preferences" },
    { title: "Rust book again", url: "https://doc.rust-lang.org/book/" },
  ];
  assert.deepEqual(searchSuggestions("rust", ["rust lifetimes", "python"], results), [
    { value: "rust lifetimes", label: "rust lifetimes" },
    { value: "https://doc.rust-lang.org/book/", label: "Rust book" },
  ]);
  assert.deepEqual(searchSuggestions("r", [], results), [], "too short");
  assert.deepEqual(searchSuggestions("!gh rust", [], results), [], "a ! shortcut");
  const many = Array.from({ length: 20 }, (_, i) => ({ title: `t${i}`, url: `https://e.example/${i}` }));
  assert.equal(searchSuggestions("example", [], many).length, MAX_SUGGESTIONS);
});

test("pinned sites file into folders, grouped where the first one was", async () => {
  const { setPinFolder, groupTiles, cleanFolder, mergeTiles } = await import("../src/hud/start-model.mjs");
  assert.equal(cleanFolder("  Dev   tools  "), "Dev tools");
  assert.equal(cleanFolder(42), "");
  assert.equal(cleanFolder("x".repeat(40)).length, 24);
  let pins = [
    { url: "https://github.com/", title: "GitHub" },
    { url: "https://lemonde.fr/", title: "Le Monde" },
    { url: "https://docs.rs/", title: "docs.rs" },
  ];
  pins = setPinFolder(pins, "https://github.com/", "Dev");
  pins = setPinFolder(pins, "https://docs.rs/", "dev");
  assert.equal(pins[0].folder, "Dev");
  const list = mergeTiles(pins, [{ url: "https://example.org/", title: "Example" }]);
  const grouped = groupTiles(list);
  assert.equal(grouped.length, 3, "folder, Le Monde, Example");
  assert.equal(grouped[0].folder, "Dev");
  assert.deepEqual(grouped[0].tiles.map((t) => t.title), ["GitHub", "docs.rs"]);
  assert.equal(grouped[1].title, "Le Monde");
  pins = setPinFolder(pins, "https://github.com/", "");
  assert.equal("folder" in pins[0], false, "an empty name takes the pin out");
});

test("the start-page layout exports and imports safely", async () => {
  const { layoutFile, readLayout, LAYOUT_FORMAT } = await import("../src/hud/start-model.mjs");
  const file = layoutFile(
    { pins: [{ url: "https://github.com/", title: "GitHub", folder: "Dev" }, { url: "javascript:alert(1)", title: "bad" }], hidden: ["example.org", "<script>"], look: { background: "ocean", tileSize: "large" } },
    new Date("2026-12-02T10:00:00Z"),
  );
  assert.equal(file.format, LAYOUT_FORMAT);
  assert.equal(file.exported, "2026-12-02T10:00:00.000Z");
  assert.deepEqual(file.pins, [{ url: "https://github.com/", title: "GitHub", folder: "Dev" }]);
  assert.deepEqual(file.hidden, ["example.org"]);
  assert.equal("notes" in file, false);
  const back = readLayout(JSON.stringify(file));
  assert.equal(back.ok, true);
  assert.equal(back.layout.look.background, "ocean");
  assert.equal(back.layout.look.tileSize, "large");
  assert.equal(readLayout("{").ok, false);
  assert.equal(readLayout(JSON.stringify({ format: "other" })).ok, false);
  assert.match(readLayout(JSON.stringify({ format: LAYOUT_FORMAT, version: 9 })).reason, /version 9/);
});

test("OxideFox wallpapers: packaged files, small pictures in the panel, light theme on Dunes", async () => {
  const { WALLPAPER_THUMBS, LIGHT_BACKGROUNDS, themeOn } = await import("../src/hud/start-model.mjs");
  const { existsSync, statSync, readFileSync } = await import("node:fs");
  // URL objects, not .pathname strings ("/D:/a/…" on Windows).
  const ui = (file) => new URL(`../${file}`, import.meta.url);
  for (const id of Object.keys(WALLPAPER_THUMBS)) {
    const full = BACKGROUNDS[id].match(/url\("\/(wallpapers\/[a-z]+\.jpg)"\)/)?.[1];
    const thumb = WALLPAPER_THUMBS[id].match(/url\("\/(wallpapers\/[a-z]+-thumb\.jpg)"\)/)?.[1];
    assert.ok(full && existsSync(ui(full)), `${id}: full image`);
    assert.ok(thumb && existsSync(ui(thumb)), `${id}: thumbnail`);
    assert.ok(statSync(ui(full)).size < 250_000, `${id}: under 250 KB`);
    assert.ok(statSync(ui(thumb)).size < 12_000, `${id}: thumbnail under 12 KB`);
    assert.equal(normalizeLook({ background: id }).background, id, "a valid choice");
    for (const lang of ["fr", "en"]) assert.ok(STRINGS[lang].backgrounds[id], `${id} named in ${lang}`);
  }
  assert.deepEqual(LIGHT_BACKGROUNDS, ["dune"]);
  assert.equal(themeOn("dune", "dark"), "light");
  assert.equal(themeOn("oxide", "light"), "light", "a dark wallpaper keeps the chosen theme (light text comes from on-photo)");
  assert.equal(themeOn("accent", "dark"), "dark");
  // The release packages them.
  for (const file of ["scripts/stage-release.mjs", "scripts/package-browser.py"]) {
    assert.match(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8"), /HUD_RUNTIME = \[[^\]]*"wallpapers"/, file);
  }
});

test("start-page sections can be reordered; the stored order is cleaned", () => {
  assert.deepEqual(normalizeLook(null).order, [...SECTION_ORDER]);
  assert.deepEqual(normalizeOrder(["tools", "sites", "tools", "evil", 3]), ["tools", "sites", "recent", "notes"]);
  assert.deepEqual(normalizeOrder("nope"), ["sites", "recent", "notes", "tools"]);
  assert.deepEqual(normalizeLook({ order: ["notes"] }).order, ["notes", "sites", "recent", "tools"]);
  assert.deepEqual(moveSection(SECTION_ORDER, "tools", -1), ["sites", "recent", "tools", "notes"]);
  assert.deepEqual(moveSection(SECTION_ORDER, "sites", 1), ["recent", "sites", "notes", "tools"]);
  assert.deepEqual(moveSection(SECTION_ORDER, "sites", -1), [...SECTION_ORDER], "already first");
  assert.deepEqual(moveSection(SECTION_ORDER, "tools", 1), [...SECTION_ORDER], "already last");
  assert.deepEqual(moveSection(SECTION_ORDER, "nope", 1), [...SECTION_ORDER]);
  assert.deepEqual(moveSection(SECTION_ORDER, "recent", 5), ["sites", "notes", "recent", "tools"], "one place at a time");
  assert.deepEqual(moveSection(SECTION_ORDER, "recent", 0), [...SECTION_ORDER]);
  // The exported layout keeps the order.
  assert.deepEqual(normalizeLook(JSON.parse(JSON.stringify(normalizeLook({ order: ["tools"] })))).order[0], "tools");
  for (const lang of ["fr", "en"]) for (const key of ["order", "moveUp", "moveDown"]) assert.equal(typeof STRINGS[lang][key], "string");
});

test("H11: the start page's clock wakes once a minute, on the minute, and sleeps while hidden", async () => {
  const { msToNextMinute } = await import("../src/hud/start-model.mjs");
  assert.equal(msToNextMinute(Date.UTC(2026, 11, 17, 9, 30, 0, 0)), 60_050);
  assert.equal(msToNextMinute(Date.UTC(2026, 11, 17, 9, 30, 59, 990)), 60);
  assert.equal(msToNextMinute(Date.UTC(2026, 11, 17, 9, 30, 15, 0)), 45_050);
  const { readFile } = await import("node:fs/promises");
  const page = await readFile(new URL("../pages/start.mjs", import.meta.url), "utf8");
  assert.ok(!page.includes("setInterval("), "no fixed-pace timer on the start page");
  const clock = page.slice(page.indexOf("function runClock("), page.indexOf("function runClock(") + 800);
  assert.match(clock, /if \(document\.hidden\) return;/);
  assert.match(clock, /addEventListener\("visibilitychange", tick\)/);
});
test("H11: frosted panes only over a photo, where the blur shows", async () => {
  const { readFileSync } = await import("node:fs");
  const { backgroundCss, BACKGROUNDS, LOOK_DEFAULTS } = await import("../src/hud/start-model.mjs");
  const photo = (background) => /url\(/.test(backgroundCss({ ...LOOK_DEFAULTS, background, image: "data:image/png;base64,AA==" }));
  assert.equal(photo(LOOK_DEFAULTS.background), false, "the default gradient: no blur passes");
  for (const id of ["oxide", "bloom", "dune", "image"]) assert.equal(photo(id), true, id);
  for (const id of ["accent", "none", "aurora", "sunset", "ocean", "forest", "ember"]) assert.equal(photo(id), false, id);
  assert.ok(Object.keys(BACKGROUNDS).length >= 11);
  const page = readFileSync(new URL("../pages/start.mjs", import.meta.url), "utf8");
  assert.match(page, /root\.classList\.toggle\("photo-bg", \/url\\\(\/\.test\(css\)\);/);
  const css = readFileSync(new URL("../pages/start.css", import.meta.url), "utf8");
  const rule = /:root:not\(\.photo-bg\) :is\(([^)]*)\) \{\n {2}backdrop-filter: none;\n\}/.exec(css);
  assert.ok(rule, "the rule that drops them");
  assert.ok(rule[1].includes(".tiles .letter"), "one pane per tile was the costliest");
  assert.ok(!rule[1].includes(".customize") && !rule[1].includes(".notice"), "what can sit over other content keeps its blur");
});

test("the redesigned HUD: sidebar in the profile's accent, no blur, controls in the page's font", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  const sidebarCss = read("sidebar/sidebar.css");
  assert.ok(!/backdrop-filter/.test(sidebarCss), "the sidebar header is solid (H11, H12)");
  assert.match(sidebarCss, /input,\nselect,\ntextarea \{[^}]*font: inherit;/, "fields use the page's font");
  assert.match(sidebarCss, /input:is\(\[type="checkbox"\], \[type="radio"\]\) \{[^}]*width: 15px;/, "check boxes keep their own size");
  for (const page of ["sidebar/sidebar.mjs", "devtools/panel.mjs", "pages/sync-wall.mjs"]) assert.match(read(page), /applyProfileTheme\(document, /, `${page} wears the profile's theme and accent`);
  const startCss = read("pages/start.css");
  assert.match(startCss, /\.tiles \{[^}]*justify-content: center;/, "tiles sit in centred rows");
  assert.match(startCss, /#search-form button\[type="submit"\]::before \{[^}]*mask:/, "the arrow is drawn, not a font glyph");
});

test("HUD pages take the profile's theme and accent from the managed settings", async () => {
  const { applyProfileTheme } = await import("../src/hud/page-theme.mjs");
  const props = {};
  const doc = { documentElement: { dataset: {}, style: { setProperty: (k, v) => (props[k] = v) } } };
  const api = { storage: { managed: { get: async () => ({ theme: "light", accent: "#10b981" }) } }, runtime: { getManifest: () => ({ version: "0.14.0" }) } };
  const got = await applyProfileTheme(doc, api);
  assert.equal(doc.documentElement.dataset.theme, "light");
  assert.equal(props["--ox-accent"], "#10b981");
  assert.ok(props["--ox-on-accent"] && props["--ox-accent-text-light"] && props["--ox-accent-text-dark"]);
  assert.equal(got.accent, "#10b981");
  // No policy (managed storage throws): the defaults, no error.
  const bare = { documentElement: { dataset: {}, style: { setProperty() {} } } };
  await applyProfileTheme(bare, { storage: { managed: { get: async () => { throw new Error("no policy"); } } } });
  assert.ok(bare.documentElement.dataset.theme);
});

test("a tile without an icon shows a real letter, never half an emoji or a markup sign", async () => {
  const { tileInitial } = await import("../src/hud/start-model.mjs");
  assert.equal(tileInitial("GitHub", "github.com"), "G");
  assert.equal(tileInitial("🦊 Firefox Add-ons", "addons.mozilla.org"), "F");
  assert.equal(tileInitial("<b>Shop</b>", "shop.test"), "B");
  assert.equal(tileInitial("  ", "élan.fr"), "É");
  assert.equal(tileInitial("", "123.test"), "1");
  assert.equal(tileInitial("🦊🦊", "—"), "?");
  assert.equal(tileInitial(null, undefined), "?");
});

test("cut text never keeps half an emoji", async () => {
  const { clipText } = await import("../src/hud/text.mjs");
  assert.equal(clipText("short", 10), "short");
  assert.equal(clipText("abcdef", 4), "abc…");
  const cut = clipText(`${"a".repeat(138)}🦊🦊🦊`, 140);
  assert.equal(cut, `${"a".repeat(138)}🦊…`);
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(cut), "no lone high surrogate");
  assert.equal(clipText("🦊🦊", 2), "🦊🦊", "two emoji are two characters, not four");
  assert.equal(clipText(null, 5), "");
});

test("HUD pages follow the look saved in the settings at once, as the start page does", async () => {
  const { applyProfileTheme, followProfileLook } = await import("../src/hud/page-theme.mjs");
  const { LIVE_LOOK_KEY } = await import("../src/hud/start-model.mjs");
  const props = {};
  const doc = { documentElement: { dataset: {}, style: { setProperty: (k, v) => (props[k] = v) } } };
  const store = { [LIVE_LOOK_KEY]: { accent: "#3b82f6" } };
  const listeners = [];
  const api = {
    storage: {
      managed: { get: async () => ({ theme: "dark", accent: "#10b981" }) },
      local: { get: async (k) => ({ [k]: store[k] }) },
      onChanged: { addListener: (f) => listeners.push(f), removeListener: (f) => listeners.splice(listeners.indexOf(f), 1) },
    },
  };
  // The live accent wins over the policy's (the launcher writes it at the next start).
  assert.equal((await applyProfileTheme(doc, api)).accent, "#3b82f6");
  assert.equal(props["--ox-accent"], "#3b82f6");
  // Saved again in the settings: repainted without a reload.
  store[LIVE_LOOK_KEY] = { accent: "#e11d48", theme: "light" };
  listeners.forEach((f) => f({ [LIVE_LOOK_KEY]: { newValue: store[LIVE_LOOK_KEY] } }, "local"));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(props["--ox-accent"], "#e11d48");
  assert.equal(doc.documentElement.dataset.theme, "light");
  // Other keys do not wake it; a stopped follower stops listening.
  const seen = [];
  const stop = followProfileLook(api, (look) => seen.push(look.accent));
  await new Promise((r) => setTimeout(r, 0));
  listeners.forEach((f) => f({ other: {} }, "local"));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(seen, ["#e11d48"]);
  stop();
  assert.equal(listeners.length, 1, "only the page's own follower is left");
  // Junk in storage: the policy's look.
  store[LIVE_LOOK_KEY] = { accent: "red; background: url(x)", theme: 42 };
  const got = [];
  followProfileLook(api, (look) => got.push(look));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(got, [{ theme: "dark", accent: "#10b981" }]);
});

test("the in-page command bar and panels wear the profile's accent and theme", async () => {
  const { OVERLAY_CSS, createOverlay } = await import("../src/hud/overlay.mjs");
  // No fixed orange left outside the fall-backs of the accent variables.
  const withoutFallbacks = OVERLAY_CSS.replace(/var\(--oxhud-[a-z-]+, #[0-9a-f]{6}\)/g, "");
  for (const orange of ["#ff5a1f", "#ff8f66", "#c2410c", "#9a3412", "#ff7040", "#ad3a0b", "#ff4f00", "%23ff5a1f", "%23c2410c"]) assert.ok(!withoutFallbacks.includes(orange), orange);
  // Paper for a light profile, the system's choice otherwise, never light for a dark profile.
  assert.match(OVERLAY_CSS, /\.root\.theme-light \.bar \{/);
  assert.match(OVERLAY_CSS, /@media \(prefers-color-scheme: light\) \{\s*\.root:not\(\.theme-dark\) \{/);
  // setLook paints the root, before or after it exists.
  const el = (tag) => {
    const node = { tag, children: [], attrs: {}, props: {}, classes: new Set(), isConnected: true };
    node.style = { setProperty: (k, v) => (node.props[k] = v) };
    node.classList = { toggle: (c, on) => (on ? node.classes.add(c) : node.classes.delete(c)), add: (c) => node.classes.add(c) };
    node.setAttribute = (k, v) => (node.attrs[k] = v);
    node.append = (...c) => node.children.push(...c);
    node.attachShadow = () => (node.shadow = el("#shadow"));
    node.addEventListener = () => {};
    node.remove = () => {};
    return node;
  };
  const doc = { createElement: el, createTextNode: (t) => ({ t }), documentElement: el("html"), defaultView: {} };
  const ui = createOverlay(doc);
  ui.setLook({ theme: "light", accent: "#3b82f6" });
  ui.toast("hi", "info", 1);
  const shadowRoot = doc.documentElement.children[0].shadow.children.find((n) => n.className === "root");
  assert.ok(shadowRoot, "the root exists");
  assert.equal(shadowRoot.props["--oxhud-accent"], "#3b82f6");
  assert.ok(shadowRoot.props["--oxhud-on-accent"] && shadowRoot.props["--oxhud-accent-text-light"]);
  assert.ok(shadowRoot.classes.has("theme-light"));
  ui.setLook({ theme: "system", accent: "#10b981" });
  assert.ok(!shadowRoot.classes.has("theme-light") && !shadowRoot.classes.has("theme-dark"));
  assert.equal(shadowRoot.props["--oxhud-accent"], "#10b981");
});
