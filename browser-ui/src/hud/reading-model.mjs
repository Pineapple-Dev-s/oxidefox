// @ts-check
/**
 * reading-model.mjs — the reading memory: the text of pages you actually
 * read, kept on this computer for a few days so the command bar finds a page
 * by a sentence you remember, after its tab is closed.
 *
 * Off by default. Never kept: private windows, banks and webmail, pages left
 * before `DWELL_MS`, anything but http(s). Pages expire after the chosen
 * number of days and the whole memory stays under `READING_BUDGET`
 * characters (oldest first out).
 */
import { containerGroupOf } from "./container-model.mjs";

/** storage.local key of the remembered pages. */
export const READING_KEY = "oxidefox:reading-memory";
/** storage.local key of the setting (days kept, 0 = off). */
export const READING_DAYS_KEY = "oxidefox:reading-days";
/** The choices offered in Settings, in days (0 = off, the default). */
export const READING_CHOICES = Object.freeze([0, 1, 7, 30]);
/** A page is remembered once it stayed open this long. */
export const DWELL_MS = 20_000;
/** Characters kept from one page. */
export const PAGE_TEXT_MAX = 20_000;
/** Characters kept in all (about 6 MB in storage at most). */
export const READING_BUDGET = 3_000_000;
/** Pages kept at most. */
export const READING_MAX_PAGES = 400;

const DAY_MS = 86_400_000;

/**
 * The setting as stored, made safe (anything unknown is off).
 * @param {unknown} value
 * @returns {number}
 */
export function readingDays(value) {
  const n = Number(value);
  return READING_CHOICES.includes(n) ? n : 0;
}

/**
 * Whether a tab's page may be remembered.
 * @param {{ url?: string, incognito?: boolean }} tab
 * @param {number} days the setting
 * @returns {boolean}
 */
export function mayRemember(tab, days) {
  if (!(days > 0) || !tab || tab.incognito) return false;
  const url = String(tab.url ?? "");
  if (!/^https?:\/\//.test(url)) return false;
  // Banks and webmail are never kept, whatever the container setting.
  return containerGroupOf(url, "all") === null;
}

/**
 * The address a page is remembered under: without its anchor, so reading
 * two sections of one article keeps one entry.
 * @param {string} url
 * @returns {string}
 */
export function readingKey(url) {
  return String(url ?? "").replace(/#.*$/, "");
}

/**
 * The memory with one page added (or refreshed), then pruned.
 * @param {{ url: string, title: string, text: string, at: number }[]} pages
 * @param {{ url: string, title?: string, text: string }} page
 * @param {number} now
 * @param {number} days
 * @returns {{ url: string, title: string, text: string, at: number }[]}
 */
export function remember(pages, page, now, days) {
  const url = readingKey(page.url);
  const text = String(page.text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, PAGE_TEXT_MAX);
  const rest = (Array.isArray(pages) ? pages : []).filter((p) => p && p.url !== url);
  if (!text) return prune(rest, now, days);
  return prune([...rest, { url, title: String(page.title || url).slice(0, 300), text, at: now }], now, days);
}

/**
 * Expired pages dropped, then the oldest until the memory fits the budget.
 * @param {{ url: string, title: string, text: string, at: number }[]} pages
 * @param {number} now
 * @param {number} days 0 empties the memory
 * @returns {{ url: string, title: string, text: string, at: number }[]}
 */
export function prune(pages, now, days) {
  if (!(days > 0)) return [];
  const fresh = (Array.isArray(pages) ? pages : []).filter((p) => p && typeof p.text === "string" && now - Number(p.at) < days * DAY_MS).sort((a, b) => a.at - b.at);
  let total = fresh.reduce((sum, p) => sum + p.text.length, 0);
  while (fresh.length > READING_MAX_PAGES || total > READING_BUDGET) total -= fresh.shift().text.length;
  return fresh;
}
