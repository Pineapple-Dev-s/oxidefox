// @ts-check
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
const KIND_RANK = Object.freeze({ tab: 0, bookmark: 1, history: 2, read: 3 });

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
 * Edit distance between two short words, counting a swap of two neighbour
 * letters as one edit (optimal string alignment); stops early past `max`.
 * @param {string} a
 * @param {string} b
 * @param {number} max
 * @returns {number}
 */
export function editDistance(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i += 1) {
    rows[i] = [i];
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, rows[i - 2][j - 2] + 1);
      rows[i][j] = d;
      best = Math.min(best, d);
    }
    if (best > max) return max + 1;
  }
  return rows[a.length][b.length];
}

/**
 * Whether a query word is a typo of a word of `title`: one edit for words
 * of 4 to 7 letters, two from 8. Shorter words must match exactly.
 * @param {string} word lower-case
 * @param {string} title lower-case
 * @returns {boolean}
 */
export function fuzzyIn(word, title) {
  if (word.length < 4) return false;
  const max = word.length >= 8 ? 2 : 1;
  return title.split(/[^\p{L}\p{N}]+/u).some((w) => w.length >= 3 && editDistance(word, w.slice(0, word.length + max), max) <= max);
}

/**
 * How well `text` matches every word of `words` (0: no match). Title words
 * count more than address words; a match at a word start counts more; a
 * word with one typo (two in long words) still matches the title, for less.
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
    if (inTitle < 0 && inUrl < 0) {
      if (!fuzzyIn(word, t)) return 0;
      score += 1.5;
      continue;
    }
    if (inTitle >= 0) score += inTitle === 0 || /[\s\-_./:([]/.test(t[inTitle - 1]) ? 6 : 3;
    if (inUrl >= 0) score += inUrl === 0 ? 4 : 2;
  }
  return score;
}

/** Characters kept around a match in a tab's text. */
export const EXCERPT_WIDTH = 160;

/**
 * Whether every word is in a tab's text, and a short excerpt around the
 * first one (for under the title).
 * @param {string[]} words lower-case
 * @param {string} text the page's visible text
 * @returns {string | null}
 */
export function textExcerpt(words, text) {
  const value = String(text ?? "").replace(/\s+/g, " ");
  if (!value || !words.length) return null;
  const lower = value.toLowerCase();
  let first = -1;
  for (const word of words) {
    const at = lower.indexOf(word);
    if (at < 0) return null;
    if (first < 0 || at < first) first = at;
  }
  const start = Math.max(0, first - Math.floor(EXCERPT_WIDTH / 3));
  const end = Math.min(value.length, start + EXCERPT_WIDTH);
  return `${start > 0 ? "…" : ""}${value.slice(start, end).trim()}${end < value.length ? "…" : ""}`;
}

/**
 * Open tabs, bookmarks and history matching `query`, best first, one row
 * per address (an open tab wins over its bookmark and history).
 * @param {string} query
 * @param {{ tabs?: object[], bookmarks?: object[], history?: object[], read?: object[] }} sources
 *   (a tab may carry `text`, its visible text, to be found by its content;
 *   `read` are pages of the reading memory, with their text)
 * @param {number} [limit]
 * @returns {{ kind: "tab" | "bookmark" | "history" | "read", title: string, url: string, tabId?: number, windowId?: number, snippet?: string }[]}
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
    let base = scoreLocal(words, title, url);
    let more = extra;
    // An open tab whose text holds every word (read only from loaded
    // tabs, see background.mjs) ranks below a title match, with an excerpt.
    if (base === 0 && (kind === "tab" || kind === "read") && typeof item?.text === "string") {
      const snippet = textExcerpt(words, item.text);
      if (snippet) {
        base = words.length * 1.5;
        more = { ...extra, snippet };
      }
    }
    if (base === 0) return;
    // An open tab first, then a bookmark; often visited pages a little higher.
    const bonus = kind === "tab" ? 2 : kind === "bookmark" ? 1 : Math.min(1.5, Math.log2(1 + (Number(item?.visitCount) || 0)) / 4);
    rows.push({ kind, title, url, score: base + bonus, ...more });
  };
  for (const tab of sources?.tabs ?? []) add("tab", tab, { tabId: tab.id, windowId: tab.windowId });
  for (const bookmark of sources?.bookmarks ?? []) if (bookmark?.url) add("bookmark", bookmark);
  for (const entry of sources?.history ?? []) add("history", entry);
  for (const page of sources?.read ?? []) add("read", page);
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
