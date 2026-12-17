// Try OxideFox search: the page around try-model.mjs (no network).

import { TRY_STRINGS, imitates, operatorChips, sampleResults, whatItBecomes } from "./try-model.mjs";

const $ = (id) => document.getElementById(id);
let lang = /^fr\b/i.test(navigator.language) ? "fr" : "en";

/** An element with text and children. */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) node.append(c);
  return node;
}

/** Explain what the query becomes, and filter the sample with it. */
function showQuery() {
  const S = TRY_STRINGS[lang];
  const query = $("query").value;
  const it = whatItBecomes(query, { lang });
  const out = [];
  if (it.kind === "answer") out.push(el("p", {}, S.answer), el("p", { class: "answer" }, it.text));
  else if (it.kind === "bang") out.push(el("p", {}, S.bang), el("p", {}, el("a", { href: it.url, rel: "noopener noreferrer" }, it.url)));
  else if (it.kind === "search") {
    const chips = operatorChips(it.ops);
    out.push(
      el("p", {}, S.search),
      el("p", {}, `${S.words} `, el("span", { class: "chip" }, it.ops.words || "—")),
      el("p", {}, `${S.operators} `, ...(chips.length ? chips.map((c) => el("span", { class: "chip" }, c)) : [S.none])),
    );
  }
  $("becomes").replaceChildren(...out);
  const results = sampleResults(it.kind === "search" ? query : "", lang).map((r) =>
    el("li", {}, el("a", { href: r.url, rel: "noopener noreferrer" }, r.title), el("div", { class: "url" }, r.url), el("div", { class: "small" }, r.snippet), el("div", { class: "small muted" }, `${S.found} ${r.sources.join(", ")}`)),
  );
  $("results").replaceChildren(...results);
}

/** Check the address for an imitation. */
function showGuard() {
  const S = TRY_STRINGS[lang];
  const target = imitates($("host").value);
  $("verdict").className = target ? "warn" : "muted";
  $("verdict").textContent = target ? `${S.imitates} ${target}` : S.clean;
}

/** Draw every text in the current language. */
function render() {
  const S = TRY_STRINGS[lang];
  document.documentElement.lang = lang;
  document.title = S.title;
  const text = {
    title: S.title,
    subtitle: S.subtitle,
    "query-label": S.query,
    examples: S.examples,
    "becomes-title": S.becomes,
    "results-title": S.results,
    "results-note": S.resultsNote,
    "guard-title": S.guard,
    "guard-note": S.guardNote,
    "host-label": S.host,
  };
  for (const [id, value] of Object.entries(text)) $(id).textContent = value;
  for (const b of document.querySelectorAll("[data-lang]")) b.setAttribute("aria-pressed", String(b.dataset.lang === lang));
  showQuery();
  showGuard();
}

for (const b of document.querySelectorAll("[data-lang]")) {
  b.addEventListener("click", () => {
    lang = b.dataset.lang;
    render();
  });
}
$("query").addEventListener("input", showQuery);
$("host").addEventListener("input", showGuard);
render();
