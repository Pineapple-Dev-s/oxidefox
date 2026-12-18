/**
 * search.mjs — the OxideFox Search page (`pages/search.html?q=…`).
 *
 * Sends the query to every source left on (in parallel, straight from the
 * browser, nothing through OxideFox), merges the answers as they arrive
 * into one de-duplicated list (search-model.mjs), and shows the matching
 * open tabs, bookmarks and history above them.
 */

import { MSG } from "../src/hud/protocol.mjs";
import { normalizeSettings, pickLanguage, withLiveLook, LIVE_LOOK_KEY, accentProperties, BANGS, federatedTargets, loadCustomBangs } from "../src/hud/start-model.mjs";
import { SOURCES, FILTERS, SEARCH_STRINGS, SOURCE_TIMEOUT_MS, LENSES, sourceUrl, parseSource, mergeResults, filterResults, enabledSources, queryOf, highlight, breadcrumb, parseOperators, sourceQuery, applyOperators, bangUrl, filterFromParam, stepFocus, filterForKey, sourceLabel, lensSources, currentLens, leadAnswer, resultsMarkdown, historyStep } from "../src/hud/search-model.mjs";
import { instantAnswer } from "../src/hud/instant-model.mjs";
import { showUncaughtFailures } from "../src/hud/page-errors.mjs";

showUncaughtFailures(window);

const api = globalThis.browser;
const $ = (id) => document.getElementById(id);
const SOURCES_KEY = "oxidefox.search.sources";
/** The engines offered as links under the sources ("Search on…"). */
const ENGINE_LINKS = ["g", "b", "br", "sp", "q", "eco", "yt", "w", "m"];

/** @type {Record<string, { title: string, url: string, snippet: string, meta?: string }[]>} */
let bySource = {};
let merged = [];
let mine = [];
let filter = "all";
let query = "";
let started = 0;
let generation = 0;
/** @type {ReturnType<typeof parseOperators>} */
let ops = parseOperators("");
/** Merges and repaints after an answer (set by `run`, used by a retry). */
let refresh = () => {};

async function managedSettings() {
  let managed = {};
  try {
    managed = (await api?.storage?.managed?.get(null)) ?? {};
  } catch {
    managed = {};
  }
  const live = await api?.storage?.local?.get(LIVE_LOOK_KEY).catch(() => null);
  return withLiveLook(managed, live?.[LIVE_LOOK_KEY]);
}

/**
 * Text with the query's words in `<mark>`, built node by node (no HTML
 * from the network is ever parsed into the page).
 * @param {HTMLElement} el
 * @param {string} text
 */
function fillHighlighted(el, text) {
  el.replaceChildren(
    ...highlight(text, ops.words || query).map((part) => {
      if (!part.hit) return document.createTextNode(part.text);
      const mark = document.createElement("mark");
      mark.textContent = part.text;
      return mark;
    }),
  );
}

/**
 * One result row.
 * @param {{ title: string, url: string, snippet?: string, meta?: string, sources?: string[], kind?: string, tabId?: number, windowId?: number }} r
 * @param {Record<string, string>} s strings
 * @returns {HTMLLIElement}
 */
function row(r, s) {
  const li = document.createElement("li");
  li.className = "result";
  const crumb = document.createElement("span");
  crumb.className = "crumb";
  crumb.textContent = breadcrumb(r.url);
  const h3 = document.createElement("h3");
  const a = document.createElement("a");
  a.href = r.url;
  a.rel = "noreferrer noopener";
  fillHighlighted(a, r.title);
  if (r.kind) {
    const kind = document.createElement("span");
    kind.className = "kind";
    kind.textContent = s.kinds[r.kind] ?? r.kind;
    h3.append(kind);
    if (r.kind === "tab" && r.tabId !== undefined) {
      a.addEventListener("click", (event) => {
        event.preventDefault();
        api.tabs?.update?.(r.tabId, { active: true }).catch(() => {});
        if (r.windowId !== undefined) api.windows?.update?.(r.windowId, { focused: true }).catch(() => {});
      });
    }
  }
  h3.append(a);
  li.append(crumb, h3);
  if (r.snippet) {
    const p = document.createElement("p");
    p.className = "snippet";
    fillHighlighted(p, r.snippet);
    li.append(p);
  }
  if (r.sources) {
    const meta = document.createElement("div");
    meta.className = "meta";
    const from = document.createElement("span");
    from.className = r.sources.length > 1 ? "from agree" : "from";
    from.textContent = r.sources.map((id) => sourceLabel(id, document.documentElement.lang)).join(" · ");
    meta.append(from);
    if (r.meta) {
      const extra = document.createElement("span");
      extra.textContent = r.meta;
      meta.append(extra);
    }
    li.append(meta);
  }
  return li;
}

/**
 * Draw the results, the summary and the filter chips.
 * @param {Record<string, any>} s strings
 */
function paint(s) {
  const shown = filter === "mine" ? [] : filterResults(merged, filter);
  $("results").replaceChildren(...shown.map((r) => row(r, s)));
  $("mine").hidden = !(filter === "all" || filter === "mine") || mine.length === 0;
  $("mine").replaceChildren(...mine.slice(0, filter === "mine" ? 40 : 4).map((r) => row(r, s)));
  $("panel").setAttribute("aria-labelledby", `tab-${filter}`);
  // "In short": the encyclopedia or MDN page that is the query itself.
  const lead = query && filter === "all" ? leadAnswer(bySource, ops.words || query) : null;
  $("lead").hidden = !lead;
  if (lead) {
    $("lead-kind").textContent = `${s.lead} · ${sourceLabel(lead.source, document.documentElement.lang)}`;
    $("lead-title").textContent = lead.title;
    $("lead-title").href = lead.url;
    $("lead-text").textContent = lead.text;
  }
  const pending = Object.values(bySource).filter((v) => v === null).length;
  const total = shown.length + (filter === "mine" ? mine.length : 0);
  $("summary").textContent = !query ? "" : pending ? s.loading : s.results(merged.length, Date.now() - started);
  $("empty").hidden = !(query && !pending && total === 0 && (filter !== "all" || mine.length === 0));
  $("empty").textContent = s.nothing;
  if (!query) {
    $("empty").hidden = false;
    $("empty").textContent = s.empty;
  }
  for (const button of $("filters").children) {
    const id = button.dataset.filter;
    button.setAttribute("aria-selected", String(id === filter));
    button.tabIndex = id === filter ? 0 : -1;
    const count = button.querySelector(".count");
    const n = id === "mine" ? mine.length : id === "all" ? merged.length + mine.length : filterResults(merged, id).length;
    count.textContent = query && n ? String(n) : "";
  }
}

/**
 * Ask one source, with a time limit; its state shows next to its name.
 * @param {string} id
 * @param {string} lang
 * @param {number} gen
 * @param {() => void} done
 */
async function ask(id, lang, gen, done) {
  const state = document.querySelector(`.state[data-source="${id}"]`);
  const set = (name, text) => {
    if (!state || gen !== generation) return;
    state.dataset.state = name;
    state.textContent = text;
    state.setAttribute("aria-label", `${state.dataset.label}: ${text.trim() || "…"}`);
    // A source that did not answer can be asked again with a click.
    state.disabled = name !== "error";
  };
  const url = sourceUrl(id, sourceQuery(id, query), ops.lang || lang, ops);
  const format = SOURCES.find((x) => x.id === id)?.format ?? (id === "web" ? "text" : "json");
  if (!url) {
    // Nothing left to ask this source (a query of operators only).
    bySource[id] = [];
    set("ok", "0");
    if (gen === generation) done();
    return;
  }
  const t0 = Date.now();
  set("loading", "…");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SOURCE_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", headers: { Accept: format === "text" ? "text/html, application/atom+xml" : "application/json" } });
    // A name lookup (PyPI) that finds nothing answers 404: no result, no error.
    const missing = response.status === 404 && SOURCES.find((x) => x.id === id)?.lookup;
    if (!response.ok && !missing) throw new Error(String(response.status));
    const body = missing ? null : format === "text" ? await response.text() : await response.json();
    if (gen !== generation) return;
    bySource[id] = parseSource(id, body, ops.lang || lang);
    set("ok", `${bySource[id].length} · ${Date.now() - t0} ms`);
  } catch {
    if (gen !== generation) return;
    bySource[id] = [];
    set("error", SEARCH_STRINGS[lang].retry);
  } finally {
    clearTimeout(timer);
    if (gen === generation) done();
  }
}

/**
 * The instant answer (a calculation, a conversion, the time in a city),
 * computed here: nothing is sent for it.
 * @param {Record<string, any>} s strings
 * @param {string} lang
 */
function paintInstant(s, lang) {
  const answer = query ? instantAnswer(query, { lang }) : null;
  $("instant").hidden = !answer;
  if (!answer) return;
  $("instant-kind").textContent = s.instant[answer.kind];
  $("instant-text").textContent = answer.text;
  $("instant-note").textContent = s.offline;
}

/**
 * Ask every source left on and show the answers as they arrive.
 * @param {string} lang
 * @param {string[]} enabled source ids
 */
async function run(lang, enabled) {
  const s = SEARCH_STRINGS[lang];
  generation += 1;
  const gen = generation;
  query = queryOf($("q").value);
  // `!gh tokio`, `rust traits !w`: a shortcut opens that site directly.
  const shortcut = bangUrl(query);
  if (shortcut) {
    // Replaced, not pushed: Back must not land here and leave again.
    location.replace(shortcut);
    return;
  }
  ops = parseOperators(query);
  document.title = query ? `${query} — ${s.title}` : s.title;
  paintInstant(s, lang);
  bySource = Object.fromEntries(enabled.map((id) => [id, null]));
  merged = [];
  mine = [];
  started = Date.now();
  for (const el of document.querySelectorAll(".state")) {
    el.dataset.state = "";
    el.textContent = "";
    el.setAttribute("aria-label", `${el.dataset.label ?? el.dataset.source}: …`);
    el.disabled = true;
  }
  paint(s);
  if (!query) return;
  refresh = () => {
    const ready = Object.fromEntries(Object.entries(bySource).filter(([, v]) => Array.isArray(v)));
    merged = applyOperators(mergeResults(ready), ops);
    paint(s);
  };
  api?.runtime
    ?.sendMessage?.({ type: MSG.LOCAL_SEARCH, query: ops.words || query })
    .then((reply) => {
      if (gen !== generation) return;
      mine = applyOperators((reply?.results ?? []).filter((r) => /^https?:/.test(r.url)), ops);
      paint(s);
    })
    .catch(() => {});
  await Promise.all(enabled.map((id) => ask(id, lang, gen, refresh)));
}

/**
 * The result links in reading order (yours first, then the merged list).
 * @returns {HTMLAnchorElement[]}
 */
function resultLinks() {
  return [...document.querySelectorAll("#mine:not([hidden]) h3 a, #results h3 a")];
}

/**
 * Pick a filter chip, keep it in the address (`&f=code`, shareable) and
 * repaint.
 * @param {string} id
 * @param {Record<string, any>} s strings
 * @param {boolean} [focus] move keyboard focus to the chip
 */
function pickFilter(id, s, focus = false) {
  filter = id;
  const url = new URL(location.href);
  if (id === "all") url.searchParams.delete("f");
  else url.searchParams.set("f", id);
  history.replaceState(null, "", url);
  paint(s);
  if (focus) document.getElementById(`tab-${id}`)?.focus();
}

async function main() {
  const settings = normalizeSettings(await managedSettings(), api?.runtime?.getManifest?.().version);
  await loadCustomBangs(api).catch(() => {});
  const lang = pickLanguage(settings.language, api?.i18n?.getUILanguage?.() ?? navigator.language);
  const s = SEARCH_STRINGS[lang];
  const root = document.documentElement;
  root.lang = lang;
  root.dataset.theme = settings.theme;
  for (const [name, value] of Object.entries(accentProperties(settings.accent))) root.style.setProperty(name, value);

  const saved = (await api?.storage?.local?.get(SOURCES_KEY).catch(() => null))?.[SOURCES_KEY];
  let enabled = enabledSources(saved);

  $("q").placeholder = s.placeholder;
  $("q").setAttribute("aria-label", s.title);
  $("go").setAttribute("aria-label", s.title);
  $("sources-title").textContent = s.sources;
  $("engines-title").textContent = s.onEngine;
  $("privacy").textContent = s.privacy;
  $("open-tabs").textContent = s.openTabs;
  $("copy-markdown").textContent = s.copyMarkdown;

  $("filters").replaceChildren(
    ...FILTERS.map((id) => {
      const b = document.createElement("button");
      b.type = "button";
      b.role = "tab";
      b.id = `tab-${id}`;
      b.setAttribute("aria-controls", "panel");
      b.dataset.filter = id;
      b.append(s[id]);
      const count = document.createElement("span");
      count.className = "count";
      b.append(count);
      b.addEventListener("click", () => pickFilter(id, s));
      return b;
    }),
  );

  $("sources").replaceChildren(
    ...SOURCES.map((source) => {
      const li = document.createElement("li");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.id = `src-${source.id}`;
      box.checked = enabled.includes(source.id);
      const label = document.createElement("label");
      label.htmlFor = box.id;
      label.textContent = sourceLabel(source.id, lang);
      const state = document.createElement("button");
      state.type = "button";
      state.className = "state";
      state.dataset.source = source.id;
      // A source not asked yet has no text: its name keeps the button named.
      state.dataset.label = label.textContent;
      state.setAttribute("aria-label", `${label.textContent}: ${lang.startsWith("fr") ? "pas interrogée" : "not asked"}`);
      state.disabled = true;
      state.addEventListener("click", () => {
        if (state.dataset.state !== "error" || !query) return;
        bySource[source.id] = null;
        const gen = generation;
        ask(source.id, lang, gen, refresh).catch(() => {});
      });
      box.addEventListener("change", async () => {
        const next = SOURCES.map((x) => x.id).filter((id) => document.getElementById(`src-${id}`)?.checked);
        enabled = next.length ? next : enabled;
        if (!next.length) box.checked = true;
        await api?.storage?.local?.set({ [SOURCES_KEY]: enabled }).catch(() => {});
        run(lang, enabled);
      });
      li.append(box, label, state);
      return li;
    }),
  );

  // Lenses: one click ticks a ready-made set of sources.
  const paintLenses = () => {
    const on = currentLens(enabled);
    for (const b of $("lenses").children) b.setAttribute("aria-pressed", String(b.dataset.lens === on));
  };
  $("lenses").setAttribute("aria-label", s.lens);
  $("lenses").replaceChildren(
    ...Object.keys(LENSES).map((id) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "lens";
      b.dataset.lens = id;
      b.textContent = s.lenses[id];
      b.addEventListener("click", async () => {
        enabled = lensSources(id);
        for (const source of SOURCES) document.getElementById(`src-${source.id}`).checked = enabled.includes(source.id);
        await api?.storage?.local?.set({ [SOURCES_KEY]: enabled }).catch(() => {});
        paintLenses();
        run(lang, enabled);
      });
      return b;
    }),
  );
  paintLenses();
  $("sources").addEventListener("change", paintLenses);

  const paintEngines = () => {
    const q = encodeURIComponent(query);
    $("engines").replaceChildren(
      ...ENGINE_LINKS.filter((k) => BANGS[k]).map((k) => {
        const li = document.createElement("li");
        const a = document.createElement("a");
        a.href = BANGS[k].url.replace("{q}", q);
        a.rel = "noreferrer noopener";
        a.textContent = BANGS[k].name;
        a.title = `!${k}`;
        li.append(a);
        return li;
      }),
    );
  };

  $("open-tabs").addEventListener("click", async () => {
    // The default engine and the shortcuts chosen for `!all` (federated).
    const fromEngines = federatedTargets(`!all ${query}`, settings.searchUrl, settings.federated) ?? [];
    const urls = merged.length ? merged.slice(0, 5).map((r) => r.url) : fromEngines;
    for (const url of urls) await api?.tabs?.create?.({ url, active: false }).catch(() => {});
  });

  $("copy-markdown").addEventListener("click", async () => {
    const shown = filter === "mine" ? mine : filterResults(merged, filter);
    if (!shown.length) return;
    try {
      await navigator.clipboard.writeText(resultsMarkdown(shown, query));
      $("copy-note").textContent = s.copied;
    } catch {
      $("copy-note").textContent = "";
    }
  });

  const go = () => {
    const url = new URL(location.href);
    const before = url.searchParams.get("q") ?? "";
    url.searchParams.set("q", queryOf($("q").value));
    if (historyStep(before, $("q").value) === "push") history.pushState(null, "", url);
    else history.replaceState(null, "", url);
    run(lang, enabled).catch(() => {});
    paintEngines();
  };
  // Back and Forward: the search (and filter) of that history entry.
  addEventListener("popstate", () => {
    const params = new URLSearchParams(location.search);
    $("q").value = queryOf(params.get("q") ?? "");
    filter = filterFromParam(params.get("f"));
    run(lang, enabled).catch(() => {});
    paintEngines();
  });
  $("form").addEventListener("submit", (event) => {
    event.preventDefault();
    go();
  });
  // The filter chips are one tab stop; the arrows move between them.
  $("filters").addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, Home: -FILTERS.length, End: FILTERS.length }[event.key];
    if (!step) return;
    event.preventDefault();
    const at = FILTERS.indexOf(filter);
    pickFilter(FILTERS[Math.max(0, Math.min(FILTERS.length - 1, at + step))], s, true);
  });
  document.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const typing = document.activeElement === $("q");
    if (event.key === "/" && !typing) {
      event.preventDefault();
      $("q").focus();
      $("q").select();
      return;
    }
    // Results: down/up (or j/k outside the box), Escape back to the box.
    const links = resultLinks();
    const at = links.indexOf(/** @type {HTMLAnchorElement} */ (document.activeElement));
    const delta = event.key === "ArrowDown" || (!typing && event.key === "j") ? 1 : event.key === "ArrowUp" || (!typing && event.key === "k") ? -1 : 0;
    if (delta && (at >= 0 || (typing && delta > 0))) {
      event.preventDefault();
      const next = stepFocus(at, links.length, delta);
      if (next < 0) $("q").focus();
      else links[next].focus();
      return;
    }
    if (event.key === "Escape" && at >= 0) {
      $("q").focus();
      return;
    }
    const chip = typing ? null : filterForKey(event.key);
    if (chip) pickFilter(chip, s);
  });

  const params = new URLSearchParams(location.search);
  $("q").value = queryOf(params.get("q") ?? "");
  filter = filterFromParam(params.get("f"));
  query = queryOf($("q").value);
  paintEngines();
  await run(lang, enabled);
}

main().catch((error) => {
  // Say so rather than leave a blank page.
  const lang = document.documentElement.lang === "fr" ? "fr" : "en";
  $("empty").hidden = false;
  $("empty").textContent = `${SEARCH_STRINGS[lang].failed} ${error?.message ?? error}`;
});
