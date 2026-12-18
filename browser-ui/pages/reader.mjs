// @ts-check
// OxideFox offline reader: a page kept by Read Later (offline-model.mjs),
// shown from the extension's storage without the network. The saved text is
// turned into DOM nodes, never parsed as HTML.

import { normalizeSettings, accentProperties, pickLanguage } from "../src/hud/start-model.mjs";
import { OFFLINE_KEY, READER_STRINGS, parseMarkdown, removeCopy, splitHeader } from "../src/hud/offline-model.mjs";
import { showUncaughtFailures } from "../src/hud/page-errors.mjs";

showUncaughtFailures(window);

const api = globalThis.browser;
/**
 * An element of this page by id (they are all in the HTML).
 * @param {string} id
 * @returns {any}
 */
const $ = (id) => document.getElementById(id);
/** @type {(typeof READER_STRINGS)[keyof typeof READER_STRINGS]} */
let S = READER_STRINGS.en;

/** Inline segments as nodes. */
function inlineNodes(segments) {
  return segments.map((s) => {
    if (s.code) return Object.assign(document.createElement("code"), { textContent: s.text });
    if (s.image) return Object.assign(document.createElement("span"), { className: "image", textContent: S.image(s.text) });
    if (s.href) {
      const a = document.createElement("a");
      a.href = s.href;
      a.rel = "noreferrer noopener";
      a.textContent = s.text;
      return a;
    }
    if (s.strong) return Object.assign(document.createElement("strong"), { textContent: s.text });
    if (s.em) return Object.assign(document.createElement("em"), { textContent: s.text });
    return document.createTextNode(s.text);
  });
}

/** One block as a node. */
function blockNode(block) {
  const make = (tag, ...children) => {
    const node = document.createElement(tag);
    node.append(...children);
    return node;
  };
  switch (block.type) {
    case "heading":
      // The page title is the h1; headings inside start at h2.
      return make(`h${Math.min(6, block.level + 1)}`, ...inlineNodes(block.inline));
    case "p":
      return make("p", ...inlineNodes(block.inline));
    case "hr":
      return document.createElement("hr");
    case "code":
      return make("pre", make("code", block.text));
    case "quote":
      return make("blockquote", ...block.lines.map((line) => make("p", ...inlineNodes(line))));
    case "list":
      return make(
        block.ordered ? "ol" : "ul",
        ...block.items.map((item) => {
          const li = make("li", ...inlineNodes(item.inline));
          if (item.depth) li.className = `depth-${Math.min(2, item.depth)}`;
          return li;
        }),
      );
    case "table":
      return make("table", make("tbody", ...block.rows.map((row, r) => make("tr", ...row.map((cell) => make(r ? "td" : "th", ...inlineNodes(cell)))))));
    default:
      return document.createTextNode("");
  }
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
  S = READER_STRINGS[lang] ?? READER_STRINGS.en;
  root.lang = lang;
  let url = "";
  try {
    url = decodeURIComponent(location.hash.slice(1));
  } catch {
    url = "";
  }
  const copies = (await api?.storage?.local?.get(OFFLINE_KEY).catch(() => ({})))?.[OFFLINE_KEY] ?? {};
  const copy = copies[url];
  $("remove").textContent = S.remove;
  if (!copy) {
    document.title = S.title;
    $("title").textContent = S.title;
    $("status").textContent = S.missing;
    $("remove").hidden = true;
    $("online").hidden = true;
    return;
  }
  const { title, body } = splitHeader(copy.markdown);
  const shown = copy.title || title || url;
  document.title = shown;
  $("title").textContent = shown;
  $("meta").textContent = S.saved(new Date(copy.saved).toLocaleString(lang));
  if (/^(https?|file):/i.test(url)) $("online").href = url;
  $("online").textContent = S.online;
  $("article").replaceChildren(...parseMarkdown(body).map(blockNode));
  $("remove").addEventListener("click", async () => {
    const now = (await api.storage.local.get(OFFLINE_KEY))?.[OFFLINE_KEY] ?? {};
    await api.storage.local.set({ [OFFLINE_KEY]: removeCopy(now, url) });
    $("status").textContent = S.removed;
    $("remove").disabled = true;
  });
}

main();
