// @ts-check
/**
 * local-recall.mjs
 *
 * The command bar's local search and the reading memory, out of
 * background.mjs (JS01): open tabs (with their visible text, read once and
 * kept in a bounded cache), bookmarks, history and the pages remembered by
 * the reading memory. Nothing here leaves the computer. Ranking is
 * local-search.mjs; what may be remembered is reading-model.mjs.
 */

import { rankLocal } from "./local-search.mjs";
import { READING_KEY, READING_DAYS_KEY, DWELL_MS, PAGE_TEXT_MAX, readingDays, mayRemember, readingKey, remember, prune } from "./reading-model.mjs";

/**
 * Local search and reading memory.
 * @param {any} browser the WebExtension API (or a test fake)
 * @param {{ timers?: any, now?: () => number }} [deps]
 */
export function createLocalRecall(browser, deps = {}) {
  /**
   * Open tabs, bookmarks and history matching `query` (the command bar's
   * local search; nothing leaves the computer).
   * @param {string} query
   */
  async function localSearch(query) {
    const text = String(query ?? "").trim().replace(/^#/, "").trim().slice(0, 200);
    if (!text) return [];
    const [tabs, bookmarks, history] = await Promise.all([
      browser.tabs?.query?.({})?.catch?.(() => []) ?? [],
      browser.bookmarks?.search?.(text)?.catch?.(() => []) ?? [],
      browser.history?.search?.({ text, maxResults: 40, startTime: 0 })?.catch?.(() => []) ?? [],
    ]);
    if (text.length >= 3) await withTabText(tabs);
    const read = text.length >= 3 && readDays > 0 ? ((await browser.storage?.local?.get?.(READING_KEY)?.catch?.(() => ({})))?.[READING_KEY] ?? []) : [];
    let found = rankLocal(text, { tabs, bookmarks, history, read });
    // Nothing found, maybe a typo ("tokoi"): the bookmarks are searched with
    // tolerance (Firefox's own search needs the exact letters).
    if (found.length === 0 && /\S{4,}/.test(text)) {
      const all = (await browser.bookmarks?.search?.({})?.catch?.(() => [])) ?? [];
      found = rankLocal(text, { tabs, bookmarks: all.slice(0, 5000), history });
    }
    return found;
  }

  /** Days the reading memory keeps a page (0 = off, the default). */
  let readDays = 0;
  /** Reading-memory timers, by tab id: a page is kept after `DWELL_MS`. */
  const readTimers = new Map();

  /**
   * Load the reading-memory setting, follow its changes, and drop expired
   * pages (all of them when it is off).
   * @returns {Promise<number>} the days kept
   */
  async function loadReadingMemory() {
    const got = await browser.storage?.local?.get?.([READING_DAYS_KEY, READING_KEY])?.catch?.(() => ({}));
    readDays = readingDays(got?.[READING_DAYS_KEY]);
    await keepReading(prune(got?.[READING_KEY] ?? [], (deps.now ?? Date.now)(), readDays));
    browser.storage?.onChanged?.addListener?.((changes, area) => {
      if (area !== "local" || !changes?.[READING_DAYS_KEY]) return;
      readDays = readingDays(changes[READING_DAYS_KEY].newValue);
      if (readDays === 0) {
        for (const timer of readTimers.values()) (deps.timers ?? globalThis).clearTimeout(timer);
        readTimers.clear();
        browser.storage.local.remove(READING_KEY).catch(() => {});
      }
    });
    return readDays;
  }

  /**
   * Save the remembered pages (the key removed when there are none).
   * @param {object[]} pages
   */
  async function keepReading(pages) {
    if (pages.length) await browser.storage?.local?.set?.({ [READING_KEY]: pages })?.catch?.(() => {});
    else await browser.storage?.local?.remove?.(READING_KEY)?.catch?.(() => {});
  }

  /**
   * A tab finished loading or changed: keep its page once it has stayed
   * open `DWELL_MS`, if the reading memory is on and the page may be kept.
   * @param {number} tabId
   * @param {{ url?: string, status?: string }} change
   * @param {{ url?: string, incognito?: boolean }} tab
   */
  function watchReading(tabId, change, tab) {
    const timers = deps.timers ?? globalThis;
    if (change?.url || change?.status === "loading") {
      timers.clearTimeout(readTimers.get(tabId));
      readTimers.delete(tabId);
    }
    if (change?.status !== "complete" || !mayRemember(tab, readDays)) return;
    timers.clearTimeout(readTimers.get(tabId));
    const url = readingKey(tab.url);
    readTimers.set(
      tabId,
      timers.setTimeout(() => {
        readTimers.delete(tabId);
        rememberTab(tabId, url).catch(() => false);
      }, DWELL_MS),
    );
  }

  /**
   * Read and keep a tab's page, if it still shows `url`.
   * @param {number} tabId
   * @param {string} url
   * @returns {Promise<boolean>} whether the page was kept
   */
  async function rememberTab(tabId, url) {
    const tab = await browser.tabs.get(tabId).catch(() => null);
    if (!tab || tab.discarded || readingKey(tab.url) !== url || !mayRemember(tab, readDays)) return false;
    const [text] = (await browser.tabs.executeScript(tabId, { code: `(document.body ? document.body.innerText : "").slice(0, ${PAGE_TEXT_MAX})` }).catch(() => [null])) ?? [null];
    if (typeof text !== "string" || !text.trim()) return false;
    const pages = (await browser.storage.local.get(READING_KEY).catch(() => ({})))?.[READING_KEY] ?? [];
    await keepReading(remember(pages, { url: tab.url, title: tab.title, text }, (deps.now ?? Date.now)(), readDays));
    return true;
  }

  /** Visible text of loaded tabs, by tab id, for finding a tab by its content. */
  const tabText = new Map();
  /** Characters kept in `tabText` at most (about 3 MB), oldest dropped first. */
  const TAB_TEXT_BUDGET = 1_500_000;
  /** Characters read from one page at most. */
  const TAB_TEXT_MAX = 100_000;
  browser.tabs?.onRemoved?.addListener((id) => tabText.delete(id));
  browser.tabs?.onUpdated?.addListener((id, change) => {
    if (change.url || change.status === "loading" || change.discarded) tabText.delete(id);
  });

  /**
   * Give each loaded web tab its visible text (`tab.text`), read once and
   * kept until the page changes. A sleeping (discarded) tab is never woken
   * for this, and the text never leaves the browser.
   * @param {object[]} tabs
   */
  async function withTabText(tabs) {
    const readable = tabs.filter((t) => !t.discarded && t.status === "complete" && /^https?:/.test(t.url ?? "")).slice(0, 40);
    await Promise.all(
      readable.map(async (tab) => {
        const known = tabText.get(tab.id);
        if (known && known.url === tab.url) {
          tab.text = known.text;
          return;
        }
        const read = browser.tabs.executeScript(tab.id, { code: `(document.body ? document.body.innerText : "").slice(0, ${TAB_TEXT_MAX})`, runAt: "document_idle" });
        const timeout = new Promise((resolve) => (deps.timers ?? globalThis).setTimeout(() => resolve(null), 800));
        const result = await Promise.race([read, timeout]).catch(() => null);
        const value = Array.isArray(result) && typeof result[0] === "string" ? result[0] : null;
        if (value === null) return;
        tab.text = value;
        tabText.delete(tab.id);
        tabText.set(tab.id, { url: tab.url, text: value });
      }),
    );
    let total = 0;
    for (const entry of tabText.values()) total += entry.text.length;
    for (const [id, entry] of tabText) {
      if (total <= TAB_TEXT_BUDGET) break;
      total -= entry.text.length;
      tabText.delete(id);
    }
  }

  /**
   * A tab closed: its reading timer goes.
   * @param {number} tabId
   */
  function forgetTab(tabId) {
    (deps.timers ?? globalThis).clearTimeout(readTimers.get(tabId));
    readTimers.delete(tabId);
  }

  return { localSearch, loadReadingMemory, watchReading, rememberTab, forgetTab };
}
