/**
 * search.mjs — the OxideFox Search page (`pages/search.html?q=…`).
 *
 * Sends the query to every source left on (in parallel, straight from the
 * browser, nothing through OxideFox), merges the answers as they arrive
 * into one de-duplicated list (search-model.mjs), and shows the matching
 * open tabs, bookmarks and history above them.
 */

import { MSG } from "../src/hud/protocol.mjs";
import { normalizeSettings, pickLanguage, withLiveLook, LIVE_LOOK_KEY, onAccent, BANGS, federatedTargets } from "../src/hud/start-model.mjs";
import { SOURCES, FILTERS, SEARCH_STRINGS, SOURCE_TIMEOUT_MS, sourceUrl, parseSource, mergeResults, filterResults, enabledSources, queryOf, highlight, breadcrumb } from "../src/hud/search-model.mjs";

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
    ...highlight(text, query).map((part) => {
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
    from.textContent = r.sources.map((id) => SOURCES.find((x) => x.id === id)?.label ?? id).join(" · ");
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

function paint(s) {
  const shown = filter === "mine" ? [] : filterResults(merged, filter);
  $("results").replaceChildren(...shown.map((r) => row(r, s)));
  $("mine").hidden = !(filter === "all" || filter === "mine") || mine.length === 0;
  $("mine").replaceChildren(...mine.slice(0, filter === "mine" ? 40 : 4).map((r) => row(r, s)));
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
  };
  const url = sourceUrl(id, query, lang);
  if (!url) return;
  const t0 = Date.now();
  set("loading", "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SOURCE_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", headers: { Accept: id === "web" ? "text/html" : "application/json" } });
    if (!response.ok) throw new Error(String(response.status));
    const body = id === "web" ? await response.text() : await response.json();
    if (gen !== generation) return;
    bySource[id] = parseSource(id, body, lang);
    set("ok", `${bySource[id].length} · ${Date.now() - t0} ms`);
  } catch {
    if (gen !== generation) return;
    bySource[id] = [];
    set("error", SEARCH_STRINGS[lang].noAnswer);
  } finally {
    clearTimeout(timer);
    if (gen === generation) done();
  }
}

async function run(lang, enabled) {
  const s = SEARCH_STRINGS[lang];
  generation += 1;
  const gen = generation;
  query = queryOf($("q").value);
  document.title = query ? `${query} — ${s.title}` : s.title;
  bySource = Object.fromEntries(enabled.map((id) => [id, null]));
  merged = [];
  mine = [];
  started = Date.now();
  for (const el of document.querySelectorAll(".state")) {
    el.dataset.state = "";
    el.textContent = "";
  }
  paint(s);
  if (!query) return;
  const refresh = () => {
    const ready = Object.fromEntries(Object.entries(bySource).filter(([, v]) => Array.isArray(v)));
    merged = mergeResults(ready);
    paint(s);
  };
  api?.runtime
    ?.sendMessage?.({ type: MSG.LOCAL_SEARCH, query })
    .then((reply) => {
      if (gen !== generation) return;
      mine = (reply?.results ?? []).filter((r) => /^https?:/.test(r.url));
      paint(s);
    })
    .catch(() => {});
  await Promise.all(enabled.map((id) => ask(id, lang, gen, refresh)));
}

async function main() {
  const settings = normalizeSettings(await managedSettings(), api?.runtime?.getManifest?.().version);
  const lang = pickLanguage(settings.language, api?.i18n?.getUILanguage?.() ?? navigator.language);
  const s = SEARCH_STRINGS[lang];
  const root = document.documentElement;
  root.lang = lang;
  root.dataset.theme = settings.theme;
  root.style.setProperty("--ox-accent", settings.accent);
  root.style.setProperty("--ox-on-accent", onAccent(settings.accent));

  const saved = (await api?.storage?.local?.get(SOURCES_KEY).catch(() => null))?.[SOURCES_KEY];
  let enabled = enabledSources(saved);

  $("q").placeholder = s.placeholder;
  $("q").setAttribute("aria-label", s.title);
  $("go").setAttribute("aria-label", s.title);
  $("sources-title").textContent = s.sources;
  $("engines-title").textContent = s.onEngine;
  $("privacy").textContent = s.privacy;
  $("open-tabs").textContent = s.openTabs;

  $("filters").replaceChildren(
    ...FILTERS.map((id) => {
      const b = document.createElement("button");
      b.type = "button";
      b.role = "tab";
      b.dataset.filter = id;
      b.append(s[id]);
      const count = document.createElement("span");
      count.className = "count";
      b.append(count);
      b.addEventListener("click", () => {
        filter = id;
        paint(s);
      });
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
      label.textContent = source.label;
      const state = document.createElement("span");
      state.className = "state";
      state.dataset.source = source.id;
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

  const go = () => {
    const url = new URL(location.href);
    url.searchParams.set("q", queryOf($("q").value));
    history.replaceState(null, "", url);
    run(lang, enabled).catch(() => {});
    paintEngines();
  };
  $("form").addEventListener("submit", (event) => {
    event.preventDefault();
    go();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "/" && document.activeElement !== $("q")) {
      event.preventDefault();
      $("q").focus();
      $("q").select();
    }
  });

  $("q").value = queryOf(new URLSearchParams(location.search).get("q") ?? "");
  query = queryOf($("q").value);
  paintEngines();
  await run(lang, enabled);
}

main().catch(() => {});
