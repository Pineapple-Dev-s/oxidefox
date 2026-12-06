/**
 * local-search.mjs
 *
 * The command bar's local search: open tabs, bookmarks and history in one
 * list, nothing sent anywhere. Pure ranking; the background page gathers
 * the candidates (`tabs.query`, `bookmarks.search`, `history.search`).
 */

/** Rows shown at most. */
export const LOCAL_LIMIT = 8;

/** Order of the kinds when two rows score the same. */
const KIND_RANK = Object.freeze({ tab: 0, bookmark: 1, history: 2 });

/**
 * Whether `url` may be opened from a local result (web, file and FTP
 * addresses; never `javascript:` or `data:`).
 * @param {unknown} url
 * @returns {boolean}
 */
export function openableUrl(url) {
  return typeof url === "string" && /^(https?|file|ftp):\/\//i.test(url) && url.length < 8192;
}

/**
 * How well `text` matches every word of `words` (0: no match). Title words
 * count more than address words; a match at a word start counts more.
 * @param {string[]} words lower-case
 * @param {string} title
 * @param {string} url
 * @returns {number}
 */
export function scoreLocal(words, title, url) {
  const t = String(title ?? "").toLowerCase();
  const u = String(url ?? "").toLowerCase().replace(/^[a-z]+:\/\/(www\.)?/, "");
  let score = 0;
  for (const word of words) {
    const inTitle = t.indexOf(word);
    const inUrl = u.indexOf(word);
    if (inTitle < 0 && inUrl < 0) return 0;
    if (inTitle >= 0) score += inTitle === 0 || /[\s\-_./:([]/.test(t[inTitle - 1]) ? 6 : 3;
    if (inUrl >= 0) score += inUrl === 0 ? 4 : 2;
  }
  return score;
}

/**
 * Open tabs, bookmarks and history matching `query`, best first, one row
 * per address (an open tab wins over its bookmark and history).
 * @param {string} query
 * @param {{ tabs?: object[], bookmarks?: object[], history?: object[] }} sources
 * @param {number} [limit]
 * @returns {{ kind: "tab" | "bookmark" | "history", title: string, url: string, tabId?: number, windowId?: number }[]}
 */
export function rankLocal(query, sources, limit = LOCAL_LIMIT) {
  const words = String(query ?? "")
    .toLowerCase()
    .replace(/^#/, "")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return [];
  const rows = [];
  const add = (kind, item, extra = {}) => {
    const url = String(item?.url ?? "");
    if (!openableUrl(url) && kind !== "tab") return;
    const title = String(item?.title || url);
    const base = scoreLocal(words, title, url);
    if (base === 0) return;
    // An open tab first, then a bookmark; often visited pages a little higher.
    const bonus = kind === "tab" ? 2 : kind === "bookmark" ? 1 : Math.min(1.5, Math.log2(1 + (Number(item?.visitCount) || 0)) / 4);
    rows.push({ kind, title, url, score: base + bonus, ...extra });
  };
  for (const tab of sources?.tabs ?? []) add("tab", tab, { tabId: tab.id, windowId: tab.windowId });
  for (const bookmark of sources?.bookmarks ?? []) if (bookmark?.url) add("bookmark", bookmark);
  for (const entry of sources?.history ?? []) add("history", entry);
  rows.sort((a, b) => b.score - a.score || KIND_RANK[a.kind] - KIND_RANK[b.kind]);
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const key = row.url.replace(/#.*$/, "").replace(/\/$/, "");
    if (seen.has(key)) continue;
    seen.add(key);
    const { score: _score, ...rest } = row;
    out.push(rest);
    if (out.length >= limit) break;
  }
  return out;
}
