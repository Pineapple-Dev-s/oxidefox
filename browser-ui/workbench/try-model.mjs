/**
 * try-model.mjs
 *
 * "Try OxideFox" (browser-ui/workbench/try.html): the browser's own search
 * code, run in any browser with no network: what a query becomes (an
 * instant answer, a bang, operators), how several sources' results are
 * merged and filtered, and whether an address imitates a known site.
 * The results are a fixed sample (the page asks no search engine).
 */

import { instantAnswer } from "../src/hud/instant-model.mjs";
import { applyOperators, bangUrl, mergeResults, parseOperators, sourceLabel } from "../src/hud/search-model.mjs";
import { PHISHED, lookalikeOf } from "../src/hud/guard-model.mjs";

/** The query the sample results answer. */
export const SAMPLE_QUERY = "rust async runtime";

/** Sample results per source, as the real sources return them (shortened). */
export const SAMPLE = Object.freeze({
  web: [
    { title: "Tokio - An asynchronous Rust runtime", url: "https://tokio.rs/", snippet: "Tokio is an asynchronous runtime for the Rust programming language." },
    { title: "Asynchronous Programming in Rust", url: "https://rust-lang.github.io/async-book/", snippet: "The async book: futures, executors, and async/await." },
    { title: "Which async runtime should I use? : r/rust", url: "https://www.reddit.com/r/rust/comments/async_runtime/", snippet: "Tokio, async-std or smol: a discussion." },
    { title: "smol - A small and fast async runtime", url: "https://github.com/smol-rs/smol", snippet: "A small and fast async runtime for Rust." },
    { title: "Async Rust runtimes compared (PDF slides)", url: "https://example.org/talks/async-runtimes.pdf", snippet: "Slides from a talk comparing Tokio, async-std and smol." },
  ],
  github: [
    { title: "tokio-rs/tokio", url: "https://github.com/tokio-rs/tokio?utm_source=search", snippet: "A runtime for writing reliable asynchronous applications with Rust. I/O, networking, scheduling, timers, …" },
    { title: "smol-rs/smol", url: "https://github.com/smol-rs/smol", snippet: "A small and fast async runtime" },
    { title: "async-rs/async-std", url: "https://github.com/async-rs/async-std", snippet: "Async version of the Rust standard library" },
  ],
  stackoverflow: [
    { title: "What is the difference between tokio and async-std?", url: "https://stackoverflow.com/questions/59000000/tokio-vs-async-std", snippet: "Both are executors for futures; Tokio is the most used." },
    { title: "How do I run an async function from main?", url: "https://stackoverflow.com/questions/59000001/async-main", snippet: "Use #[tokio::main] or block_on." },
  ],
  hackernews: [
    { title: "Tokio – An asynchronous Rust runtime", url: "https://tokio.rs", snippet: "312 points · 140 comments" },
    { title: "The State of Async Rust: Runtimes", url: "https://corrode.dev/blog/async/", snippet: "198 points · 120 comments" },
  ],
});

/**
 * What a query becomes in OxideFox: an instant answer (computed here), a
 * bang (the site it would open), or a search with its operators.
 * @param {string} query
 * @param {{ lang?: string, now?: Date }} [options]
 * @returns {{ kind: "empty" } | { kind: "answer", text: string } | { kind: "bang", url: string } | { kind: "search", ops: ReturnType<typeof parseOperators> }}
 */
export function whatItBecomes(query, { lang = "en", now = new Date() } = {}) {
  const q = String(query ?? "").trim();
  if (!q) return { kind: "empty" };
  const answer = instantAnswer(q, { lang, now });
  if (answer) return { kind: "answer", text: answer.text };
  const url = bangUrl(q);
  if (url) return { kind: "bang", url };
  return { kind: "search", ops: parseOperators(q) };
}

/**
 * The sample results merged (reciprocal-rank fusion, one entry per page
 * whatever the source or tracking parameters) and filtered by the
 * operators in `query` (`-site:reddit.com`, `type:pdf`, `-word`…).
 * @param {string} query
 * @param {string} [lang]
 * @returns {{ title: string, url: string, snippet: string, sources: string[], score: number }[]}
 */
export function sampleResults(query, lang = "en") {
  const merged = applyOperators(mergeResults(SAMPLE), parseOperators(query));
  return merged.map((r) => ({ ...r, sources: r.sources.map((s) => sourceLabel(s, lang)) }));
}

/**
 * The known site that an address imitates (as the browser's lookalike
 * guard checks it), or null. Accepts a host or an address.
 * @param {string} address
 * @returns {string | null}
 */
export function imitates(address) {
  let host = String(address ?? "")
    .trim()
    .toLowerCase();
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//.test(host)) host = new URL(host).hostname;
  } catch {
    return null;
  }
  host = host.replace(/[/?#].*$/, "");
  return host ? lookalikeOf(host, PHISHED) : null;
}

/** Texts of the page. */
export const TRY_STRINGS = Object.freeze({
  en: Object.freeze({
    title: "Try OxideFox search",
    subtitle: "The browser's own code, running in this page: nothing is sent anywhere, and the results below are a fixed sample.",
    query: "Type what you would type in the address bar",
    examples: "Try: 10 km in mi · 2^10 * 3 · time in Tokyo · !gh tokio · rust async runtime -site:reddit.com · rust async runtime type:pdf",
    becomes: "What it becomes",
    answer: "Instant answer (computed here, no search)",
    bang: "A bang: this opens",
    search: "A search, sent to several sources at once",
    words: "words:",
    operators: "operators:",
    none: "none",
    results: `Merged results (sample for “${SAMPLE_QUERY}”)`,
    resultsNote: "One line per page even when several sources found it (tracking parameters removed); agreement between sources ranks a page higher. Your operators filter the list.",
    found: "found by",
    guard: "Lookalike guard",
    guardNote: "Type an address: OxideFox warns before you type a password on a site that imitates a known one.",
    host: "Address",
    imitates: "Looks like an imitation of",
    clean: "No imitation of a known site found.",
  }),
  fr: Object.freeze({
    title: "Essayer la recherche OxideFox",
    subtitle: "Le code même du navigateur, qui tourne dans cette page : rien n'est envoyé nulle part, et les résultats ci-dessous sont un échantillon fixe.",
    query: "Tapez ce que vous taperiez dans la barre d'adresse",
    examples: "Essayez : 10 km in mi · 2^10 * 3 · heure à Tokyo · !gh tokio · rust async runtime -site:reddit.com · rust async runtime type:pdf",
    becomes: "Ce que ça devient",
    answer: "Réponse instantanée (calculée ici, sans recherche)",
    bang: "Un bang : ceci ouvre",
    search: "Une recherche, envoyée à plusieurs sources à la fois",
    words: "mots :",
    operators: "opérateurs :",
    none: "aucun",
    results: `Résultats fusionnés (échantillon pour « ${SAMPLE_QUERY} »)`,
    resultsNote: "Une ligne par page même quand plusieurs sources l'ont trouvée (paramètres de pistage retirés) ; l'accord entre sources fait monter une page. Vos opérateurs filtrent la liste.",
    found: "trouvé par",
    guard: "Garde anti-imitation",
    guardNote: "Tapez une adresse : OxideFox prévient avant que vous tapiez un mot de passe sur un site qui en imite un connu.",
    host: "Adresse",
    imitates: "Ressemble à une imitation de",
    clean: "Aucune imitation d'un site connu.",
  }),
});

/**
 * The operators of a search, as short readable chips (`site:x`, `-word`…).
 * @param {ReturnType<typeof parseOperators>} ops
 * @returns {string[]}
 */
export function operatorChips(ops) {
  return [
    ops.site && `site:${ops.site}`,
    ...ops.notSites.map((h) => `-site:${h}`),
    ...ops.exclude.map((w) => `-${w}`),
    ops.type && `type:${ops.type}`,
    ops.after && `after:${ops.after}`,
    ops.lang && `lang:${ops.lang}`,
    ...(ops.phrases ?? []).map((p) => `"${p}"`),
  ].filter(Boolean);
}
