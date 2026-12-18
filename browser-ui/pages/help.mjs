// @ts-check
// OxideFox help page (F1): offline help in French or English, searchable.

import { HELP, filterHelp, osFamily, reportUrl } from "../src/hud/help-model.mjs";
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

/** Render the sections matching the search box. */
function render(help) {
  const shown = filterHelp(help.sections, $("q").value);
  const toc = $("toc");
  toc.replaceChildren();
  const box = $("sections");
  box.replaceChildren();
  for (const section of shown) {
    const link = document.createElement("a");
    link.href = `#${section.id}`;
    link.textContent = section.title;
    toc.append(link);
    const card = document.createElement("section");
    card.className = "card";
    card.id = section.id;
    const h2 = document.createElement("h2");
    h2.textContent = section.title;
    card.append(h2);
    for (const part of section.body) {
      if (Array.isArray(part)) {
        const list = document.createElement("ul");
        for (const item of part) {
          const li = document.createElement("li");
          li.textContent = item;
          list.append(li);
        }
        card.append(list);
      } else {
        const p = document.createElement("p");
        p.textContent = part;
        card.append(p);
      }
    }
    box.append(card);
  }
  $("none").hidden = shown.length > 0;
}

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
  const help = HELP[lang] ?? HELP.en;
  root.lang = lang;
  document.title = help.title;
  $("title").textContent = help.title;
  $("subtitle").textContent = help.subtitle;
  $("q").placeholder = help.search;
  $("q").setAttribute("aria-label", help.search);
  $("none").textContent = help.noMatch;
  const report = $("report");
  report.textContent = help.report;
  report.title = help.reportHint;
  const engine = (navigator.userAgent.match(/rv:([\d.]+)/) ?? [])[1];
  report.href = reportUrl({ version: settings.version, engine, os: osFamily(navigator.userAgent), lang });
  $("q").addEventListener("input", () => render(help));
  render(help);
  const wanted = location.hash.slice(1);
  if (wanted) document.getElementById(wanted)?.scrollIntoView();
  else $("q").focus();
}

main();
