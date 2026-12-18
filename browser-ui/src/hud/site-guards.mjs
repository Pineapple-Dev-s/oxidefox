// @ts-check
/**
 * site-guards.mjs
 *
 * What the background page does to keep risky sites in check, out of
 * background.mjs (JS01): a warning when a tab opens a site that imitates
 * one the user visits often (guard-model.mjs), the "first visit" answer
 * the in-page password hint asks for, and bank and webmail pages reopened
 * in their own container (container-model.mjs).
 */

import { lookalikeOf, onSite, passwordSite, PHISHED, visitedBefore } from "./guard-model.mjs";
import { AUTO_CONTAINERS_KEY, CONTAINER_GROUPS, containerMode, isolationFor } from "./container-model.mjs";

const ok = (fields = {}) => ({ ok: true, ...fields });

/**
 * @param {any} browser the WebExtension API (or a test fake)
 * @param {{ now?: () => number }} deps
 */
export function createSiteGuards(browser, deps) {
  /** Sites already warned about in this session (one warning per site). */
  const warnedLookalikes = new Set();
  /** The user's frequent sites, refreshed at most hourly. */
  let frequentSites = { at: 0, domains: [] };

  /**
   * Warn once when a tab opens a site that imitates one the user visits
   * often or a brand phishing kits copy (see guard-model.mjs).
   * @param {string} url
   * @returns {Promise<string | null>} the imitated site, or null
   */
  async function guardLookalike(url) {
    let host = "";
    try {
      const u = new URL(url);
      if (!/^https?:$/.test(u.protocol)) return null;
      host = u.hostname;
    } catch {
      return null;
    }
    if (warnedLookalikes.has(host)) return null;
    const now = (deps.now ?? Date.now)();
    if (now - frequentSites.at > 3600_000) {
      const top = (await browser.topSites?.get?.({ limit: 40 })?.catch?.(() => [])) ?? [];
      const domains = [];
      for (const t of top) {
        try {
          domains.push(new URL(t.url).hostname);
        } catch {
          // Not an address: skipped.
        }
      }
      frequentSites = { at: now, domains };
    }
    const like = lookalikeOf(host, [...frequentSites.domains, ...PHISHED]);
    if (!like) return null;
    warnedLookalikes.add(host);
    const fr = String(browser.i18n?.getUILanguage?.() ?? "").startsWith("fr");
    browser.notifications?.create?.(`lookalike:${host}`, {
      type: "basic",
      title: fr ? "OxideFox : adresse à vérifier" : "OxideFox: check this address",
      message: fr ? `${host} ressemble à ${like}, mais ce n'est pas ce site. Ne tapez ni mot de passe ni carte bancaire sans vérifier.` : `${host} looks like ${like}, but it is not that site. Do not type a password or card number before checking.`,
      iconUrl: browser.runtime.getURL?.("icons/icon.svg"),
    })?.catch?.(() => {});
    return like;
  }

  /** Sites already flagged as new in this session (once per site). */
  const newSitesWarned = new Set();
  /**
   * A password field got focus: is this the first time on this site? Known
   * when one of its pages was visited more than a day ago (history visit
   * times). Never for private windows, an empty history (history off: no
   * way to tell), local or IP addresses, or a site flagged already.
   * @param {{ tab?: { url?: string, incognito?: boolean } }} sender
   */
  async function passwordFirstVisit(sender) {
    const tab = sender?.tab;
    const domain = passwordSite(String(tab?.url ?? ""));
    if (!tab || tab.incognito || !domain || newSitesWarned.has(domain) || !browser.history?.search) return ok({ firstVisit: false });
    const now = (deps.now ?? Date.now)();
    const pages = ((await browser.history.search({ text: domain, startTime: 0, maxResults: 50 })) ?? []).filter((p) => onSite(p.url, domain));
    if (visitedBefore(pages.map((p) => p.lastVisitTime), now)) return ok({ firstVisit: false });
    for (const page of pages.slice(0, 10)) {
      const visits = (await browser.history.getVisits({ url: page.url }).catch(() => [])) ?? [];
      if (visitedBefore(visits.map((v) => v.visitTime), now)) return ok({ firstVisit: false });
    }
    if (!pages.length && !((await browser.history.search({ text: "", startTime: 0, maxResults: 1 })) ?? []).length) return ok({ firstVisit: false });
    newSitesWarned.add(domain);
    return ok({ firstVisit: true, domain });
  }

  let autoContainers = containerMode(undefined);
  /** @type {Record<string, string>} the container of each group, once made */
  const containerStores = {};
  /**
   * The container of a group: the one with its name, or a new one.
   * @param {"bank" | "mail"} group
   * @returns {Promise<string | null>} its cookieStoreId
   */
  async function containerFor(group) {
    if (containerStores[group]) return containerStores[group];
    const ids = browser.contextualIdentities;
    if (!ids) return null;
    const look = CONTAINER_GROUPS[group];
    const name = String(browser.i18n?.getUILanguage?.() ?? "").startsWith("fr") ? look.name.fr : look.name.en;
    const found = (await ids.query({ name }).catch(() => []))?.[0] ?? (await ids.create({ name, color: look.color, icon: look.icon }).catch(() => null));
    if (found?.cookieStoreId) containerStores[group] = found.cookieStoreId;
    return found?.cookieStoreId ?? null;
  }

  /**
   * A bank or webmail page you open yourself is reopened in its container
   * (container-model.mjs says when); everything else goes through.
   * @param {{ url: string, originUrl?: string, cookieStoreId?: string, type?: string, method?: string, incognito?: boolean, tabId?: number }} details
   * @returns {Promise<{ cancel?: boolean }>}
   */
  async function isolateSensitive(details) {
    if (autoContainers === "off" || !(details?.tabId >= 0)) return {};
    const group = isolationFor(details, autoContainers, containerStores);
    if (!group) return {};
    const store = await containerFor(group);
    if (!store || details.cookieStoreId === store) return {};
    const tab = await browser.tabs.get(details.tabId).catch(() => null);
    if (!tab) return {};
    const opened = await browser.tabs.create({ url: details.url, cookieStoreId: store, index: tab.index + 1, windowId: tab.windowId, active: tab.active !== false }).catch(() => null);
    if (!opened) return {};
    // A tab that showed a page keeps it; an empty one (new tab, start page)
    // is replaced by the container's tab.
    if (!/^https?:/.test(String(tab.url ?? ""))) await browser.tabs.remove(tab.id).catch(() => {});
    return { cancel: true };
  }

  /** Read the auto-containers setting, and follow its changes. */
  async function loadAutoContainers() {
    const got = await browser.storage?.local?.get?.(AUTO_CONTAINERS_KEY)?.catch?.(() => ({}));
    autoContainers = containerMode(got?.[AUTO_CONTAINERS_KEY]);
    browser.storage?.onChanged?.addListener?.((changes, area) => {
      if (area === "local" && changes?.[AUTO_CONTAINERS_KEY]) autoContainers = containerMode(changes[AUTO_CONTAINERS_KEY].newValue);
    });
    return autoContainers;
  }

  return { guardLookalike, passwordFirstVisit, containerFor, isolateSensitive, loadAutoContainers };
}
