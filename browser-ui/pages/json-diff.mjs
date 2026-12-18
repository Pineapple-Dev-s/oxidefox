// @ts-check
// OxideFox Compare JSON: two documents, their differences (json-diff-model.mjs).
// Everything happens in this page; nothing is sent.

import { normalizeSettings, accentProperties, pickLanguage } from "../src/hud/start-model.mjs";
import { JSON_DIFF_STRINGS, diffJson, parseJson, preview, report } from "../src/hud/json-diff-model.mjs";
import { clipText } from "../src/hud/text.mjs";
import { showUncaughtFailures } from "../src/hud/page-errors.mjs";

showUncaughtFailures(window);

const api = globalThis.browser;
/**
 * An element of this page by id (they are all in the HTML).
 * @param {string} id
 * @returns {any}
 */
const $ = (id) => document.getElementById(id);
/** @type {(typeof JSON_DIFF_STRINGS)[keyof typeof JSON_DIFF_STRINGS]} */
let S = JSON_DIFF_STRINGS.en;
let lastReport = "";

/** Parse one side, showing where it breaks; the value, or `undefined`. */
function side(id) {
  const parsed = parseJson($(id).value);
  const box = $(`${id}-error`);
  if (parsed.ok === false) {
    box.hidden = false;
    box.textContent = parsed.empty ? S.empty : S.broken(parsed.line ? S.at(parsed.line, parsed.column) : "");
    return undefined;
  }
  box.hidden = true;
  box.textContent = "";
  return parsed.value;
}

/** One line of the list. */
function changeItem(change) {
  const li = document.createElement("li");
  li.className = change.kind;
  const kind = document.createElement("span");
  kind.className = "kind";
  kind.textContent = S[change.kind];
  const path = document.createElement("strong");
  // A path 20,000 levels deep is 60,000 characters: the start is enough here
  // (the copied report keeps it whole).
  path.textContent = clipText(change.path, 300);
  const detail = document.createElement("span");
  detail.textContent = change.kind === "changed" ? ` ${preview(change.before)} → ${preview(change.after)}` : ` ${preview(change.kind === "added" ? change.after : change.before)}`;
  li.append(kind, path, detail);
  return li;
}

/** Compare both sides. */
function compare() {
  const left = side("left");
  const right = side("right");
  $("changes").replaceChildren();
  $("more").hidden = true;
  $("copy").disabled = true;
  if (left === undefined || right === undefined) {
    $("summary").textContent = "";
    return;
  }
  const diff = diffJson(left, right);
  lastReport = report(diff);
  $("summary").textContent = diff.total ? S.summary(diff.counts, diff.total) : S.same;
  $("changes").replaceChildren(...diff.changes.map(changeItem));
  if (diff.total > diff.changes.length) {
    $("more").hidden = false;
    $("more").textContent = S.more(diff.total - diff.changes.length);
  }
  $("copy").disabled = diff.total === 0;
}

/** Read a chosen file into a side (text only, at most 20 MB). */
function wireFile(id) {
  $(`${id}-file`).addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      $("summary").textContent = S.tooBig(file.name);
      event.target.value = "";
      return;
    }
    $(id).value = await file.text();
    compare();
  });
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
  S = JSON_DIFF_STRINGS[lang] ?? JSON_DIFF_STRINGS.en;
  root.lang = lang;
  document.title = S.title;
  const text = {
    title: S.title,
    subtitle: S.subtitle,
    "left-label": S.left,
    "right-label": S.right,
    "left-open": S.open,
    "right-open": S.open,
    compare: S.compare,
    swap: S.swap,
    copy: S.copy,
    ids: S.ids,
  };
  for (const [id, value] of Object.entries(text)) $(id).textContent = value;
  $("left").placeholder = S.empty;
  $("right").placeholder = S.empty;
  $("compare").addEventListener("click", compare);
  $("swap").addEventListener("click", () => {
    [$("left").value, $("right").value] = [$("right").value, $("left").value];
    compare();
  });
  $("copy").addEventListener("click", async () => {
    await navigator.clipboard.writeText(lastReport);
    $("summary").textContent = `${$("summary").textContent} — ${S.copied}`;
  });
  for (const id of ["left", "right"]) {
    wireFile(id);
    $(id).addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) compare();
    });
  }
}

main();
