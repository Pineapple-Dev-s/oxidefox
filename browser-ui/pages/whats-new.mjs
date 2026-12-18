// @ts-check
// OxideFox "What's new": opened once by the background after an update to a
// new feature release (`?from=<previous version>`).

import { RELEASE_NOTES, WHATS_NEW_STRINGS, notesSince } from "../src/hud/whats-new-model.mjs";
import { normalizeSettings, accentProperties, pickLanguage } from "../src/hud/start-model.mjs";
import { showUncaughtFailures } from "../src/hud/page-errors.mjs";

showUncaughtFailures(window);

const api = globalThis.browser;
/**
 * An element of this page by id (they are all in the HTML).
 * @param {string} id
 * @returns {any}
 */
const $ = (id) => document.getElementById(id);

async function main() {
  /** @type {Record<string, unknown>} */
  let managed = {};
  try {
    managed = (await api?.storage?.managed?.get(null)) ?? {};
  } catch {
    // No policy (an installed Firefox): defaults.
  }
  const current = api?.runtime?.getManifest?.().version ?? "";
  const settings = normalizeSettings(managed, current);
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  for (const [name, value] of Object.entries(accentProperties(settings.accent))) root.style.setProperty(name, value);
  const lang = pickLanguage(settings.language, api?.i18n?.getUILanguage?.() ?? navigator.language);
  const w = WHATS_NEW_STRINGS[lang];
  root.lang = lang;
  document.title = w.title;
  $("title").textContent = w.title;
  $("subtitle").textContent = w.subtitle(current);
  $("all").textContent = w.all;
  $("settings").textContent = w.settings;
  $("close").textContent = w.close;

  // `?from=<version>` after an update; `?all` (Settings > About) lists every
  // release; otherwise the latest one.
  const params = new URLSearchParams(location.search);
  const from = params.get("from") ?? "";
  const notes = params.has("all") ? RELEASE_NOTES : from ? notesSince(from, current) : RELEASE_NOTES.slice(0, 1);
  for (const note of notes.length > 0 ? notes : RELEASE_NOTES.slice(0, 1)) {
    const card = document.createElement("section");
    card.className = "card";
    const h2 = document.createElement("h2");
    h2.textContent = w.heading(note.version);
    const list = document.createElement("ul");
    list.className = "news";
    for (const line of note[lang] ?? note.en) {
      const li = document.createElement("li");
      li.textContent = line;
      list.append(li);
    }
    card.append(h2, list);
    $("notes").append(card);
  }
  $("settings").addEventListener("click", () => api?.runtime?.openOptionsPage?.());
  $("close").addEventListener("click", () => {
    location.href = api?.runtime?.getURL?.("pages/start.html") ?? "start.html";
  });
}

main();
