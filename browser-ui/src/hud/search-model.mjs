/**
 * search-model.mjs — OxideFox Search: one query sent to several open
 * sources at once, their answers merged into a single, de-duplicated list.
 *
 * Pure functions only (no DOM, no network): `pages/search.mjs` fetches,
 * this module builds the request URLs, parses each answer and merges them.
 * Every source works without an account or an API key, and the query is
 * sent only to the sources the user leaves on.
 */

import { parseBang } from "./start-model.mjs";

/** Results kept per source. */
export const PER_SOURCE = 8;
/** Results the merged list shows at most. */
export const MAX_MERGED = 40;
/** A source slower than this is shown as "no answer" (ms). */
export const SOURCE_TIMEOUT_MS = 6000;

/**
 * The sources, in display order. `kind` groups them in the filter chips;
 * `weight` scales their rank in the merged list (general web results lead,
 * a specialised source wins when several agree on a page).
 * @type {readonly { id: string, label: string, kind: "web" | "code" | "docs" | "talk", weight: number, host: string, dev: boolean }[]}
 */
export const SOURCES = Object.freeze([
  { id: "web", label: "DuckDuckGo", kind: "web", weight: 1.0, host: "html.duckduckgo.com", dev: false },
  { id: "wikipedia", label: "Wikipedia", kind: "docs", weight: 0.9, host: "wikipedia.org", dev: false },
  { id: "mdn", label: "MDN", kind: "docs", weight: 0.85, host: "developer.mozilla.org", dev: true },
  { id: "stackoverflow", label: "Stack Overflow", kind: "talk", weight: 0.8, host: "api.stackexchange.com", dev: true },
  { id: "github", label: "GitHub", kind: "code", weight: 0.8, host: "api.github.com", dev: true },
  { id: "hackernews", label: "Hacker News", kind: "talk", weight: 0.6, host: "hn.algolia.com", dev: false },
  { id: "npm", label: "npm", kind: "code", weight: 0.6, host: "registry.npmjs.org", dev: true },
]);

/** The filter chips: `all`, then one per kind, then the local results. */
export const FILTERS = Object.freeze(["all", "web", "docs", "code", "talk", "mine"]);

/** Page strings. */
export const SEARCH_STRINGS = Object.freeze({
  en: {
    title: "OxideFox Search",
    placeholder: "Search the web, docs, code and your own tabs",
    all: "All",
    web: "Web",
    docs: "Docs",
    code: "Code",
    talk: "Discussions",
    mine: "Yours",
    sources: "Sources",
    noAnswer: "no answer",
    loading: "Searching…",
    nothing: "Nothing found. Try other words, or another source.",
    empty: "Type a question, an error message, a package or a page you visited.",
    openTabs: "Open the top 5 in tabs",
    onEngine: "Search on",
    privacy: "Your words go only to the sources ticked here, straight from this browser. Nothing goes to OxideFox.",
    results: (n, ms) => `${n} ${n === 1 ? "result" : "results"} · ${ms} ms`,
    retry: "no answer · retry",
    failed: "The page could not start:",
    alsoIn: "also in",
    yours: "Open tab · bookmark · history",
    kinds: { tab: "Tab", bookmark: "Bookmark", history: "History" },
  },
  fr: {
    title: "Recherche OxideFox",
    placeholder: "Chercher sur le web, dans la doc, le code et vos onglets",
    all: "Tout",
    web: "Web",
    docs: "Docs",
    code: "Code",
    talk: "Discussions",
    mine: "À vous",
    sources: "Sources",
    noAnswer: "pas de réponse",
    loading: "Recherche…",
    nothing: "Rien trouvé. Essayez d'autres mots ou une autre source.",
    empty: "Tapez une question, un message d'erreur, un paquet ou une page déjà vue.",
    openTabs: "Ouvrir les 5 premiers dans des onglets",
    onEngine: "Chercher sur",
    privacy: "Vos mots ne partent que vers les sources cochées ici, directement depuis ce navigateur. Rien ne passe par OxideFox.",
    results: (n, ms) => `${n} ${n <= 1 ? "résultat" : "résultats"} · ${ms} ms`,
    retry: "pas de réponse · relancer",
    failed: "La page n'a pas pu démarrer :",
    alsoIn: "aussi dans",
    yours: "Onglet ouvert · favori · historique",
    kinds: { tab: "Onglet", bookmark: "Favori", history: "Historique" },
  },
});

/**
 * The address that asks source `id` about `query`.
 * @param {string} id one of `SOURCES`
 * @param {string} query
 * @param {string} [lang] the interface language (`fr`, `en`…)
 * @returns {string | null}
 */
export function sourceUrl(id, query, lang = "en") {
  const q = encodeURIComponent(String(query ?? "").trim().slice(0, 300));
  if (!q) return null;
  const fr = /^fr\b/i.test(String(lang));
  switch (id) {
    case "web":
      return `https://html.duckduckgo.com/html/?q=${q}&kl=${fr ? "fr-fr" : "wt-wt"}`;
    case "wikipedia":
      return `https://${fr ? "fr" : "en"}.wikipedia.org/w/rest.php/v1/search/page?q=${q}&limit=${PER_SOURCE}`;
    case "mdn":
      return `https://developer.mozilla.org/api/v1/search?q=${q}&locale=${fr ? "fr" : "en-US"}&size=${PER_SOURCE}`;
    case "stackoverflow":
      return `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&site=stackoverflow&pagesize=${PER_SOURCE}&q=${q}`;
    case "github":
      return `https://api.github.com/search/repositories?per_page=${PER_SOURCE}&q=${q}`;
    case "hackernews":
      return `https://hn.algolia.com/api/v1/search?hitsPerPage=${PER_SOURCE}&query=${q}`;
    case "npm":
      return `https://registry.npmjs.org/-/v1/search?size=${PER_SOURCE}&text=${q}`;
    default:
      return null;
  }
}

/** Source names that read differently in French. */
const SOURCE_LABELS_FR = { wikipedia: "Wikipédia" };

/**
 * The name of a source as the interface shows it.
 * @param {string} id
 * @param {string} [lang]
 * @returns {string}
 */
export function sourceLabel(id, lang = "en") {
  if (/^fr\b/i.test(String(lang)) && SOURCE_LABELS_FR[id]) return SOURCE_LABELS_FR[id];
  return SOURCES.find((s) => s.id === id)?.label ?? String(id);
}

/**
 * The `connect-src` hosts the search page needs (the manifest's CSP lists
 * them; a test keeps both in step).
 * @returns {string[]}
 */
export function sourceOrigins() {
  return ["https://html.duckduckgo.com", "https://*.wikipedia.org", "https://developer.mozilla.org", "https://api.stackexchange.com", "https://api.github.com", "https://hn.algolia.com", "https://registry.npmjs.org"];
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", "#x27": "'", hellip: "…", mdash: "—", ndash: "–" };

/**
 * Plain text from an HTML fragment: tags removed, entities decoded, spaces
 * collapsed.
 * @param {string} html
 * @returns {string}
 */
export function plainText(html) {
  return String(html ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (all, name) => {
      const key = name.toLowerCase();
      if (ENTITIES[key] !== undefined) return ENTITIES[key];
      if (key.startsWith("#x")) return String.fromCodePoint(parseInt(key.slice(2), 16) || 32);
      if (key.startsWith("#")) return String.fromCodePoint(Number(key.slice(1)) || 32);
      return all;
    })
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A safe `http(s)` address, or null (no `javascript:`, no `data:`).
 * @param {unknown} url
 * @returns {string | null}
 */
export function safeUrl(url) {
  try {
    const u = new URL(String(url ?? ""));
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

/** Query parameters that only track the click, removed before comparing. */
const TRACKING = /^(utm_|fbclid$|gclid$|msclkid$|mc_|ref$|ref_src$|igshid$|si$)/i;

/**
 * The key two results share when they are the same page: no scheme, no
 * `www.`, no `m.` (mobile Wikipedia), no fragment, no trailing slash, no
 * tracking parameters, lower-case host.
 * @param {string} url
 * @returns {string}
 */
export function canonicalUrl(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^(www|m)\./, "");
    const params = [...u.searchParams].filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const query = params.length ? `?${new URLSearchParams(params)}` : "";
    const path = decodeURIComponent(u.pathname).replace(/\/+$/, "") || "";
    return `${host}${path}${query}`;
  } catch {
    return String(url ?? "");
  }
}

/**
 * DuckDuckGo's HTML results (`html.duckduckgo.com/html`): organic results
 * only (ads are skipped), each link unwrapped from DuckDuckGo's redirect.
 * @param {string} html
 * @returns {{ title: string, url: string, snippet: string }[]}
 */
export function parseDuckDuckGo(html) {
  const out = [];
  // One block per result: from a `<div class="result …">` to the next one
  // (the link and snippet sit in nested elements).
  const blocks = String(html ?? "").split(/(?=<div[^>]*\bclass="(?:[^"]*\s)?result[\s"])/);
  for (const block of blocks) {
    const cls = /^<div[^>]*\bclass="([^"]*)"/.exec(block)?.[1]?.split(/\s+/) ?? [];
    if (!cls.includes("result") || cls.includes("result--ad")) continue;
    const link = /<a[^>]+class="[^"]*\bresult__a\b[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(block) ?? /<a[^>]+href="([^"]+)"[^>]+class="[^"]*\bresult__a\b[^"]*"[^>]*>([\s\S]*?)<\/a>/.exec(block);
    if (!link) continue;
    let href = plainText(link[1]);
    if (href.startsWith("//")) href = `https:${href}`;
    try {
      const u = new URL(href, "https://duckduckgo.com");
      if (u.hostname.endsWith("duckduckgo.com") && u.searchParams.has("uddg")) href = u.searchParams.get("uddg");
      else href = u.href;
    } catch {
      continue;
    }
    const url = safeUrl(href);
    if (!url || /duckduckgo\.com\/y\.js/.test(url)) continue;
    const snippet = /class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|td)>/.exec(block);
    out.push({ title: plainText(link[2]), url, snippet: snippet ? plainText(snippet[1]) : "" });
    if (out.length >= PER_SOURCE) break;
  }
  return out;
}

/**
 * The answer of source `id` (JSON already parsed, or HTML text for `web`)
 * as `{ title, url, snippet, meta }` results; anything malformed is skipped.
 * @param {string} id
 * @param {unknown} body
 * @param {string} [lang]
 * @returns {{ title: string, url: string, snippet: string, meta?: string }[]}
 */
export function parseSource(id, body, lang = "en") {
  const fr = /^fr\b/i.test(String(lang));
  const list = (value) => (Array.isArray(value) ? value : []);
  const keep = (items) =>
    items
      .map((r) => ({ ...r, url: safeUrl(r.url), title: plainText(r.title).slice(0, 200), snippet: plainText(r.snippet).slice(0, 400) }))
      .filter((r) => r.url && r.title)
      .slice(0, PER_SOURCE);
  const count = (n, one, many) => `${Number(n) || 0} ${Number(n) === 1 ? one : many}`;
  switch (id) {
    case "web":
      return keep(parseDuckDuckGo(typeof body === "string" ? body : ""));
    case "wikipedia":
      return keep(
        list(body?.pages).map((p) => ({
          title: p?.title,
          url: `https://${fr ? "fr" : "en"}.wikipedia.org/wiki/${encodeURIComponent(String(p?.key ?? "").replace(/ /g, "_"))}`,
          snippet: p?.excerpt || p?.description || "",
          meta: p?.description ?? "",
          thumb: safeUrl(p?.thumbnail?.url ? (String(p.thumbnail.url).startsWith("//") ? `https:${p.thumbnail.url}` : p.thumbnail.url) : null),
        })),
      );
    case "mdn":
      return keep(list(body?.documents).map((d) => ({ title: d?.title, url: `https://developer.mozilla.org${String(d?.mdn_url ?? "")}`, snippet: d?.summary ?? "" })));
    case "stackoverflow":
      return keep(
        list(body?.items).map((q) => ({
          title: q?.title,
          url: q?.link,
          snippet: list(q?.tags).slice(0, 5).join(" · "),
          meta: `${q?.is_answered ? "✓ " : ""}${count(q?.answer_count, fr ? "réponse" : "answer", fr ? "réponses" : "answers")} · ${count(q?.score, "vote", "votes")}`,
        })),
      );
    case "github":
      return keep(
        list(body?.items).map((r) => ({
          title: r?.full_name,
          url: r?.html_url,
          snippet: r?.description ?? "",
          meta: [r?.language, r?.stargazers_count !== undefined ? `★ ${Number(r.stargazers_count).toLocaleString(fr ? "fr-FR" : "en-US")}` : null].filter(Boolean).join(" · "),
        })),
      );
    case "hackernews":
      return keep(
        list(body?.hits)
          .filter((h) => h?.title || h?.story_title)
          .map((h) => ({
            title: h?.title ?? h?.story_title,
            url: h?.url || `https://news.ycombinator.com/item?id=${encodeURIComponent(String(h?.objectID ?? ""))}`,
            snippet: "",
            meta: `${count(h?.points, "point", "points")} · ${count(h?.num_comments, fr ? "commentaire" : "comment", fr ? "commentaires" : "comments")}`,
          })),
      );
    case "npm":
      return keep(
        list(body?.objects).map((o) => ({
          title: o?.package?.name,
          url: o?.package?.links?.npm ?? `https://www.npmjs.com/package/${encodeURIComponent(String(o?.package?.name ?? ""))}`,
          snippet: o?.package?.description ?? "",
          meta: o?.package?.version ? `v${o.package.version}` : "",
        })),
      );
    default:
      return [];
  }
}

/**
 * One list out of several, by reciprocal-rank fusion: each source gives a
 * result `weight / (k + rank)`; a page found by several sources adds their
 * scores (and remembers all of them), so agreement ranks it higher. The
 * first source's title and snippet are kept, a longer snippet wins.
 * @param {Record<string, { title: string, url: string, snippet: string, meta?: string }[]>} bySource
 * @param {Record<string, number>} [weights] defaults to `SOURCES`' weights
 * @param {number} [k] the fusion constant (60 in the literature; smaller trusts the top ranks more)
 * @returns {{ title: string, url: string, snippet: string, meta: string, sources: string[], score: number, thumb?: string }[]}
 */
export function mergeResults(bySource, weights = Object.fromEntries(SOURCES.map((s) => [s.id, s.weight])), k = 20) {
  const merged = new Map();
  for (const [source, results] of Object.entries(bySource ?? {})) {
    const weight = weights[source] ?? 0.5;
    // A page a source lists twice (the same article posted twice on Hacker
    // News) counts once, at its best rank: only agreement between sources
    // lifts a result.
    const counted = new Set();
    (results ?? []).forEach((r, rank) => {
      if (!r?.url) return;
      const key = canonicalUrl(r.url);
      if (counted.has(key)) return;
      counted.add(key);
      const score = weight / (k + rank + 1);
      const seen = merged.get(key);
      if (!seen) {
        merged.set(key, { title: r.title, url: r.url, snippet: r.snippet ?? "", meta: r.meta ?? "", sources: [source], score, ...(r.thumb ? { thumb: r.thumb } : {}) });
        return;
      }
      seen.score += score;
      if (!seen.sources.includes(source)) seen.sources.push(source);
      if ((r.snippet ?? "").length > seen.snippet.length) seen.snippet = r.snippet;
      if (!seen.meta && r.meta) seen.meta = r.meta;
      if (!seen.thumb && r.thumb) seen.thumb = r.thumb;
    });
  }
  return [...merged.values()].sort((a, b) => b.score - a.score || (a.title < b.title ? -1 : 1)).slice(0, MAX_MERGED);
}

/**
 * The merged results a filter chip shows.
 * @param {{ sources: string[] }[]} results
 * @param {string} filter one of `FILTERS` (`mine` is handled by the page)
 * @returns {{ sources: string[] }[]}
 */
export function filterResults(results, filter) {
  if (!filter || filter === "all") return results;
  const ids = new Set(SOURCES.filter((s) => s.kind === filter).map((s) => s.id));
  return results.filter((r) => r.sources.some((s) => ids.has(s)));
}

/**
 * The sources to ask: the saved choice, else all of them (the developer
 * sources too: OxideFox is a browser for people who build the web).
 * @param {unknown} saved an array of source ids
 * @returns {string[]}
 */
export function enabledSources(saved) {
  const known = new Set(SOURCES.map((s) => s.id));
  const list = Array.isArray(saved) ? saved.filter((id) => known.has(id)) : null;
  return list && list.length ? [...new Set(list)] : SOURCES.map((s) => s.id);
}

/**
 * The query of a search-page address (`search.html?q=…`), or the words
 * after `!all` typed anywhere else.
 * @param {string} input
 * @returns {string}
 */
export function queryOf(input) {
  const text = String(input ?? "").trim();
  const bang = /^!all\s+(.+)$/i.exec(text) ?? /^(.+?)\s+!all$/i.exec(text);
  return (bang ? bang[1] : text).trim().slice(0, 300);
}

/**
 * Words of the query highlighted in a text: the text cut into
 * `{ text, hit }` runs, for the page to wrap the hits in `<mark>`.
 * @param {string} text
 * @param {string} query
 * @returns {{ text: string, hit: boolean }[]}
 */
export function highlight(text, query) {
  const words = [...new Set(String(query ?? "").toLowerCase().split(/\s+/).filter((w) => w.length >= 2))].map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const value = String(text ?? "");
  if (!words.length || !value) return [{ text: value, hit: false }];
  const re = new RegExp(`(${words.join("|")})`, "gi");
  return value
    .split(re)
    .filter((part) => part !== "")
    .map((part) => ({ text: part, hit: words.some((w) => new RegExp(`^${w}$`, "i").test(part)) }));
}

/**
 * A short, readable form of an address for under the title:
 * `developer.mozilla.org › docs › Web › API`.
 * @param {string} url
 * @returns {string}
 */
export function breadcrumb(url) {
  try {
    const u = new URL(url);
    const parts = decodeURIComponent(u.pathname)
      .split("/")
      .filter(Boolean)
      .slice(0, 3)
      .map((p) => (p.length > 28 ? `${p.slice(0, 27)}…` : p));
    return [u.hostname.replace(/^www\./, ""), ...parts].join(" › ");
  } catch {
    return String(url ?? "");
  }
}

/**
 * The OxideFox Search query typed as `!all <words>` (or `<words> !all`),
 * or null for any other input.
 * @param {string} input
 * @returns {string | null}
 */
export function searchPageQuery(input) {
  const text = String(input ?? "").trim();
  const match = /^!all\s+(.+)$/i.exec(text) ?? /^(.+?)\s+!all$/i.exec(text);
  const query = match?.[1]?.trim();
  return query ? query.slice(0, 300) : null;
}

/**
 * The address-bar side of `!all`: a search sent to the default engine
 * (`searchUrl`, a template with `{q}`) whose words are an `!all` search,
 * turned into the OxideFox Search page; null for anything else.
 * @param {string} url the address being loaded
 * @param {string} searchUrl
 * @param {string} pageUrl the extension's `pages/search.html`
 * @returns {string | null}
 */
export function searchPageRedirect(url, searchUrl, pageUrl) {
  try {
    const target = new URL(url);
    const template = new URL(String(searchUrl ?? "").replace("{q}", "OXQ"));
    if (target.origin !== template.origin || target.pathname !== template.pathname) return null;
    const param = [...template.searchParams].find(([, v]) => v === "OXQ")?.[0];
    if (!param) return null;
    const query = searchPageQuery(target.searchParams.get(param) ?? "");
    return query ? `${pageUrl}?q=${encodeURIComponent(query)}` : null;
  } catch {
    return null;
  }
}

/**
 * The operators of a query: `-word` leaves out the results that mention a
 * word, `site:host` keeps one site. DuckDuckGo understands them itself; the
 * other sources get the plain words and the merged list is filtered here.
 * @param {string} query
 * @returns {{ words: string, exclude: string[], site: string }}
 */
export function parseOperators(query) {
  const exclude = [];
  let site = "";
  const words = [];
  for (const token of String(query ?? "").split(/\s+/).filter(Boolean)) {
    const minus = /^-([^\s"-][^\s"]*)$/.exec(token);
    const host = /^site:([a-z0-9.-]+\.[a-z]{2,})$/i.exec(token);
    if (minus) exclude.push(minus[1].toLowerCase());
    else if (host && !site) site = host[1].toLowerCase().replace(/^www\./, "");
    else words.push(token);
  }
  return { words: words.join(" "), exclude, site };
}

/**
 * The words sent to source `id`: the whole query to the web source (which
 * knows the operators), the words alone to the others.
 * @param {string} id
 * @param {string} query
 * @returns {string}
 */
export function sourceQuery(id, query) {
  if (id === "web") return String(query ?? "").trim();
  const { words, site } = parseOperators(query);
  return words || site;
}

/**
 * Results with the operators applied (see {@link parseOperators}).
 * @template {{ url: string, title?: string, snippet?: string }} T
 * @param {T[]} results
 * @param {{ exclude: string[], site: string }} ops
 * @returns {T[]}
 */
export function applyOperators(results, ops) {
  if (!ops.exclude.length && !ops.site) return results;
  return results.filter((r) => {
    let host = "";
    try {
      host = new URL(r.url).hostname.toLowerCase();
    } catch {
      return false;
    }
    if (ops.site && host !== ops.site && !host.endsWith(`.${ops.site}`)) return false;
    const text = `${r.title ?? ""} ${r.snippet ?? ""} ${r.url}`.toLowerCase();
    return !ops.exclude.some((w) => text.includes(w));
  });
}

/**
 * The site to open when the query is a shortcut such as `!gh tokio` or
 * `rust traits !w` (`!all` stays on this page), or null.
 * @param {string} query
 * @returns {string | null}
 */
export function bangUrl(query) {
  const bang = parseBang(String(query ?? "").trim());
  return bang && bang.query ? bang.url.replace("{q}", encodeURIComponent(bang.query)) : null;
}

/**
 * The filter named in the page address (`&f=code`), or `all`.
 * @param {string | null} value
 * @returns {string}
 */
export function filterFromParam(value) {
  return FILTERS.includes(String(value)) ? String(value) : "all";
}

/**
 * Where keyboard focus goes among `count` results: `delta` 1 for the next,
 * -1 for the previous, from `current` (-1 when no result has focus).
 * @param {number} current
 * @param {number} count
 * @param {number} delta
 * @returns {number} the index to focus, or -1 to go back to the search box
 */
export function stepFocus(current, count, delta) {
  if (count <= 0) return -1;
  if (current < 0) return delta > 0 ? 0 : -1;
  const next = current + delta;
  if (next < 0) return -1;
  return Math.min(next, count - 1);
}

/**
 * The filter shortcut for a key: `1` to `6` pick the chips in order.
 * @param {string} key
 * @returns {string | null}
 */
export function filterForKey(key) {
  const n = /^[1-9]$/.test(key) ? Number(key) : 0;
  return FILTERS[n - 1] ?? null;
}
