// @ts-check
/**
 * reminders.mjs
 *
 * Tabs that come back later ("Remind me") and pages watched for changes,
 * out of background.mjs (JS01): one 10-minute check while there is at
 * least one of either, a notification for each. What is due and how a
 * page is fingerprinted is tools-model.mjs.
 */

import { splitDue, WATCH_LIMITS, pageFingerprint } from "./tools-model.mjs";

/** How often reminders and page watches are checked, while there are any. */
export const REMINDERS_EVERY_MS = 10 * 60_000;

/**
 * @param {any} browser the WebExtension API (or a test fake)
 * @param {{ now?: () => number, timers?: any }} deps
 * @param {{ keys: { reminders: string, watches: string }, fetchImpl: typeof fetch, batteryNow: () => { pauseWatches?: boolean } }} env
 */
export function createReminders(browser, deps, { keys: KEYS, fetchImpl, batteryNow }) {
  /**
   * The fingerprint of a page as fetched without cookies (what changed for
   * everyone, not what changed in your account), or "" when it fails.
   * @param {string} url
   * @returns {Promise<string>}
   */
  async function fetchFingerprint(url) {
    try {
      const response = await fetchImpl(url, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
      return response.ok ? pageFingerprint(await response.text()) : "";
    } catch {
      return "";
    }
  }

  /** @type {any} the reminders and watches check */
  let remindersTimer = null;
  /**
   * Arm the 10-minute reminders and watches check while there is at least
   * one of either; stop it otherwise.
   * @returns {Promise<boolean>} whether it is armed
   */
  async function armReminders() {
    const timers = deps.timers ?? globalThis;
    const got = (await browser.storage?.local?.get?.([KEYS.reminders, KEYS.watches])) ?? {};
    const needed = (got[KEYS.reminders]?.length ?? 0) + (got[KEYS.watches]?.length ?? 0) > 0;
    if (needed && remindersTimer === null) {
      remindersTimer =
        timers.setInterval?.(() => {
          checkReminders().catch(() => 0);
          checkWatches().catch(() => []);
        }, REMINDERS_EVERY_MS) ?? null;
    } else if (!needed && remindersTimer !== null) {
      timers.clearInterval?.(remindersTimer);
      remindersTimer = null;
    }
    return needed;
  }

  /**
   * Reopen the tabs whose reminder is due, with a notification.
   * @returns {Promise<number>} how many came back
   */
  async function checkReminders() {
    /** @type {{ url: string, title?: string, due: number }[]} */
    const list = (await browser.storage.local.get(KEYS.reminders))?.[KEYS.reminders] ?? [];
    const { due, waiting } = splitDue(list, (deps.now ?? Date.now)());
    if (!due.length) return 0;
    await browser.storage.local.set({ [KEYS.reminders]: waiting });
    for (const r of due) await browser.tabs.create({ url: r.url, active: false }).catch(() => {});
    browser.notifications?.create?.(`remind:${Date.now()}`, { type: "basic", title: "OxideFox", message: due.length === 1 ? `Back as promised: ${due[0].title || due[0].url}` : `${due.length} tabs are back as promised.`, iconUrl: browser.runtime.getURL?.("icons/icon.svg") })?.catch?.(() => {});
    return due.length;
  }

  /**
   * Fetch the watched pages not checked for {@link WATCH_LIMITS}.everyMs
   * and say which ones changed.
   * @returns {Promise<string[]>} the addresses that changed
   */
  async function checkWatches() {
    // Battery mode on battery: the watches wait for the mains.
    if (batteryNow().pauseWatches) return [];
    const list = (await browser.storage.local.get(KEYS.watches))?.[KEYS.watches] ?? [];
    const now = (deps.now ?? Date.now)();
    const changed = [];
    const next = [];
    for (const w of list) {
      if (now - (w.checked ?? 0) < WATCH_LIMITS.everyMs) {
        next.push(w);
        continue;
      }
      const fingerprint = await fetchFingerprint(w.url);
      // A failed fetch is not a change.
      if (fingerprint && w.fingerprint && fingerprint !== w.fingerprint) changed.push(w.url);
      next.push({ ...w, fingerprint: fingerprint || w.fingerprint, checked: now, changed: fingerprint && fingerprint !== w.fingerprint ? now : w.changed });
    }
    if (list.length) await browser.storage.local.set({ [KEYS.watches]: next });
    for (const url of changed) {
      const w = list.find((x) => x.url === url);
      browser.notifications?.create?.(`watch:${url}`, { type: "basic", title: "OxideFox", message: `This page changed: ${w?.title || url}`, iconUrl: browser.runtime.getURL?.("icons/icon.svg") })?.catch?.(() => {});
    }
    return changed;
  }

  return { fetchFingerprint, armReminders, checkReminders, checkWatches };
}
