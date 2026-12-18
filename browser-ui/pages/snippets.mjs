// @ts-check
// OxideFox snippets: CSS or JavaScript you write for a site, kept in the
// extension's storage; the background page runs them (snippet-model.mjs).

import { normalizeSettings, accentProperties, pickLanguage } from "../src/hud/start-model.mjs";
import { SNIPPETS_KEY, SNIPPET_STRINGS, makeSnippet, removeSnippet, saveSnippet, snippetList } from "../src/hud/snippet-model.mjs";
import { showUncaughtFailures } from "../src/hud/page-errors.mjs";

showUncaughtFailures(window);

const api = globalThis.browser;
/**
 * An element of this page by id (they are all in the HTML).
 * @param {string} id
 * @returns {any}
 */
const $ = (id) => document.getElementById(id);
/** @type {(typeof SNIPPET_STRINGS)[keyof typeof SNIPPET_STRINGS]} */
let S = SNIPPET_STRINGS.en;
let snippets = [];
let editing = "";

/** Read the stored snippets. */
async function load() {
  snippets = snippetList((await api?.storage?.local?.get(SNIPPETS_KEY).catch(() => null))?.[SNIPPETS_KEY]);
}

/** Store `list`. */
async function store(list) {
  snippets = list;
  await api?.storage?.local?.set({ [SNIPPETS_KEY]: list });
}

/** Show a problem, or hide it (`null`). */
function showError(text) {
  $("error").hidden = !text;
  $("error").textContent = text ?? "";
}

/** Put a snippet (or an empty one for `site`) in the editor. */
function edit(snippet, site = "") {
  editing = snippet?.id ?? "";
  $("name").value = snippet?.name ?? "";
  $("site").value = snippet?.site ?? site;
  $("kind").value = snippet?.kind ?? "css";
  $("auto").checked = snippet?.auto ?? false;
  $("code").value = snippet?.code ?? "";
  $("saved").textContent = "";
  showError(null);
  (snippet ? $("code") : $("site").value ? $("name") : $("site")).focus();
}

/** Draw the list. */
function render() {
  const items = snippets.map((s) => {
    const li = document.createElement("li");
    const what = document.createElement("span");
    what.className = "what";
    what.textContent = `${s.name} — ${s.site}`;
    const kind = document.createElement("span");
    kind.className = "tag";
    kind.textContent = s.kind === "js" ? "JavaScript" : "CSS";
    li.append(what, kind);
    if (s.auto) {
      const auto = document.createElement("span");
      auto.className = "tag";
      auto.textContent = S.every;
      li.append(auto);
    }
    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.textContent = S.edit;
    editButton.setAttribute("aria-label", `${S.edit}: ${s.name}`);
    editButton.addEventListener("click", () => edit(s));
    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.textContent = S.remove;
    removeButton.setAttribute("aria-label", `${S.remove}: ${s.name}`);
    removeButton.addEventListener("click", async () => {
      await store(removeSnippet(snippets, s.id));
      if (editing === s.id) edit(null);
      render();
    });
    li.append(editButton, removeButton);
    return li;
  });
  $("list").replaceChildren(...items);
  $("none").hidden = items.length > 0;
}

/** Save the editor's snippet. */
async function save(event) {
  event.preventDefault();
  const made = makeSnippet({ id: editing, name: $("name").value, site: $("site").value, kind: $("kind").value, code: $("code").value, auto: $("auto").checked });
  if ("error" in made) {
    showError(made.error);
    return;
  }
  const next = saveSnippet(snippets, made);
  if (!Array.isArray(next)) {
    showError(next.error);
    return;
  }
  await store(next);
  editing = made.id;
  $("name").value = made.name;
  $("site").value = made.site;
  showError(null);
  $("saved").textContent = S.saved;
  render();
}

/** Start the page. */
async function main() {
  /** @type {Record<string, unknown>} */
  let managed = {};
  try {
    managed = (await api?.storage?.managed?.get(null)) ?? {};
  } catch {
    // No policy (an installed Firefox): defaults.
  }
  const settings = normalizeSettings(managed, api?.runtime?.getManifest?.().version ?? "");
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  for (const [name, value] of Object.entries(accentProperties(settings.accent))) root.style.setProperty(name, value);
  const lang = pickLanguage(settings.language, api?.i18n?.getUILanguage?.() ?? navigator.language);
  S = SNIPPET_STRINGS[lang] ?? SNIPPET_STRINGS.en;
  root.lang = lang;
  document.title = S.title;
  const text = {
    title: S.title,
    subtitle: S.subtitle,
    "editor-title": S.editor,
    fresh: S.fresh,
    "name-label": S.name,
    "site-label": S.site,
    "kind-label": S.kind,
    "auto-label": S.auto,
    "code-label": S.code,
    warning: S.warning,
    save: S.save,
    "list-title": S.list,
    none: S.none,
  };
  for (const [id, value] of Object.entries(text)) $(id).textContent = value;
  $("form").addEventListener("submit", save);
  $("fresh").addEventListener("click", () => edit(null));
  await load();
  render();
  // Opened from a site (command bar): its first snippet, else a new one for it.
  const site = new URLSearchParams(location.search).get("site") ?? "";
  const mine = snippets.find((s) => s.site === site);
  edit(mine ?? null, site);
}

main();
