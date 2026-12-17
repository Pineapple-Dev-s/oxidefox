// @ts-check
/**
 * library-model.mjs
 *
 * The sidebar's Library: a reading list, named sessions, bookmark
 * housekeeping (duplicates, dead links) and an extensions check. Pure
 * helpers; the sidebar does the browser calls.
 */

/** storage.local keys. */
export const LIBRARY_KEYS = Object.freeze({ reading: "oxidefox:reading-list", sessions: "oxidefox:sessions" });

/** Entries kept in the reading list at most. */
export const READING_MAX = 200;

/** Named sessions kept at most. */
export const SESSIONS_MAX = 30;

/** Tabs saved per session at most. */
export const SESSION_TABS_MAX = 100;

/** An extension without an update for this many days is flagged. */
export const STALE_DAYS = 365;

/**
 * Whether `url` can be saved and reopened (web and file addresses).
 * @param {unknown} url
 * @returns {boolean}
 */
export function savableUrl(url) {
  return typeof url === "string" && /^(https?|file):\/\//i.test(url) && url.length < 8192;
}

/**
 * The address a duplicate is recognised by: no fragment, no trailing slash,
 * lower-case scheme and host, `www.` ignored, tracking parameters dropped.
 * @param {string} url
 * @returns {string}
 */
export function bookmarkKey(url) {
  try {
    const u = new URL(url);
    u.hash = "";
    for (const name of [...u.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|mc_eid$)/i.test(name)) u.searchParams.delete(name);
    const host = u.host.toLowerCase().replace(/^www\./, "");
    const path = u.pathname.replace(/\/+$/, "");
    return `${u.protocol}//${host}${path}${u.search}`;
  } catch {
    return String(url ?? "");
  }
}

/**
 * Every bookmark (not folders or separators) of a `bookmarks.getTree()`
 * result, with its folder path.
 * @param {object[]} tree
 * @returns {{ id: string, title: string, url: string, folder: string }[]}
 */
export function flattenBookmarks(tree) {
  const out = [];
  const walk = (nodes, path) => {
    for (const node of nodes ?? []) {
      if (node?.url) out.push({ id: String(node.id), title: String(node.title || node.url), url: node.url, folder: path.join(" / ") });
      if (Array.isArray(node?.children)) walk(node.children, node.title ? [...path, node.title] : path);
    }
  };
  walk(tree, []);
  return out;
}

/**
 * Groups of bookmarks pointing to the same address (two or more each).
 * @param {{ id: string, url: string }[]} bookmarks
 * @returns {{ key: string, items: object[] }[]}
 */
export function duplicateBookmarks(bookmarks) {
  const groups = new Map();
  for (const b of bookmarks ?? []) {
    if (!savableUrl(b?.url)) continue;
    const key = bookmarkKey(b.url);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(b);
  }
  return [...groups.entries()].filter(([, items]) => items.length > 1).map(([key, items]) => ({ key, items }));
}

/**
 * Bookmarks whose check said `dead`, joined with their titles.
 * @param {{ id: string, url: string }[]} bookmarks
 * @param {{ url: string, verdict: string, status: number | null }[]} results
 * @returns {object[]}
 */
export function deadBookmarks(bookmarks, results) {
  const dead = new Map((results ?? []).filter((r) => r?.verdict === "dead").map((r) => [r.url, r]));
  return (bookmarks ?? []).filter((b) => dead.has(b.url)).map((b) => ({ ...b, status: dead.get(b.url).status }));
}

/**
 * The reading list with `tab` added at the top (once per address).
 * @param {object[]} list
 * @param {{ url: string, title?: string }} tab
 * @param {number} now
 * @returns {object[]}
 */
export function addToReadingList(list, tab, now) {
  if (!savableUrl(tab?.url)) return list ?? [];
  const rest = (list ?? []).filter((item) => item.url !== tab.url);
  return [{ url: tab.url, title: String(tab.title || tab.url).slice(0, 300), added: now }, ...rest].slice(0, READING_MAX);
}

/**
 * The reading list without `url`.
 * @param {object[]} list
 * @param {string} url
 * @returns {object[]}
 */
export function removeFromReadingList(list, url) {
  return (list ?? []).filter((item) => item.url !== url);
}

/**
 * The sessions with `name` saved from `tabs` (replacing a session of the
 * same name); pinned state is kept.
 * @param {object[]} sessions
 * @param {string} name
 * @param {{ url: string, title?: string, pinned?: boolean }[]} tabs
 * @param {number} now
 * @returns {object[]}
 */
export function saveSession(sessions, name, tabs, now) {
  const clean = String(name ?? "").trim().slice(0, 80);
  if (!clean) throw new Error("a session needs a name");
  const saved = (tabs ?? [])
    .filter((t) => savableUrl(t?.url))
    .slice(0, SESSION_TABS_MAX)
    .map((t) => ({ url: t.url, title: String(t.title || t.url).slice(0, 300), pinned: Boolean(t.pinned) }));
  if (saved.length === 0) throw new Error("no web page to save in this window");
  const rest = (sessions ?? []).filter((s) => s.name !== clean);
  return [{ name: clean, saved: now, tabs: saved }, ...rest].slice(0, SESSIONS_MAX);
}

/**
 * The tabs of a saved session that may be reopened.
 * @param {{ tabs?: object[] }} session
 * @returns {{ url: string, pinned: boolean }[]}
 */
export function sessionTabs(session) {
  return (session?.tabs ?? []).filter((t) => savableUrl(t?.url)).map((t) => ({ url: t.url, pinned: Boolean(t.pinned) }));
}

/**
 * The sessions with `name` opened at every browser start (only one at a
 * time; `null` turns it off).
 * @param {object[]} sessions
 * @param {string | null} name
 * @returns {object[]}
 */
export function setStartupSession(sessions, name) {
  return (sessions ?? []).map((s) => ({ ...s, startup: s.name === name }));
}

/**
 * The tabs to open at start: the startup session's tabs that are not open
 * already (a restored session may have brought them back).
 * @param {object[]} sessions
 * @param {{ url?: string }[]} openTabs
 * @returns {{ url: string, pinned: boolean }[]}
 */
export function startupTabs(sessions, openTabs) {
  const session = (sessions ?? []).find((s) => s.startup);
  if (!session) return [];
  const open = new Set((openTabs ?? []).map((t) => bookmarkKey(String(t?.url ?? ""))));
  return sessionTabs(session).filter((t) => !open.has(bookmarkKey(t.url)));
}

/** Permissions worth a second look, with what they allow. */
export const RISKY_PERMISSIONS = Object.freeze({
  "<all_urls>": "reads and changes every site",
  nativeMessaging: "talks to programs on this PC",
  proxy: "routes your traffic",
  debugger: "debugs pages",
  management: "manages other extensions",
  webRequestBlocking: "changes requests as they happen",
  cookies: "reads cookies",
  history: "reads your history",
  browsingData: "erases browsing data",
  clipboardRead: "reads the clipboard",
  privacy: "changes privacy settings",
  downloads: "downloads files",
  "downloads.open": "opens downloaded files",
});

/**
 * The risky permissions of one extension (see {@link RISKY_PERMISSIONS}),
 * "every site" folded from any all-hosts pattern.
 * @param {{ permissions?: string[], hostPermissions?: string[] }} addon
 * @returns {string[]}
 */
export function extensionRisks(addon) {
  const all = [...(addon?.permissions ?? []), ...(addon?.hostPermissions ?? [])];
  const out = new Set();
  for (const p of all) {
    if (p === "<all_urls>" || /^(\*|https?):\/\/\*\/\*$/.test(p)) out.add("<all_urls>");
    else if (Object.prototype.hasOwnProperty.call(RISKY_PERMISSIONS, p)) out.add(p);
  }
  return Object.keys(RISKY_PERMISSIONS).filter((p) => out.has(p));
}

/**
 * Each extension with what to tell the user: `stale` (no update on AMO for
 * `days`), `unlisted` (not on addons.mozilla.org: installed by hand or by
 * a program) or `ok`. Themes and OxideFox's own extension are left out.
 * @param {{ id: string, name: string, type?: string, enabled?: boolean, installType?: string, permissions?: string[], hostPermissions?: string[] }[]} addons from management.getAll()
 * @param {{ id: string, listed: boolean, lastUpdated: string | null }[]} info from browser.extensions.info
 * @param {number} now
 * @param {number} [days]
 * @returns {{ id: string, name: string, enabled: boolean, state: "stale" | "unlisted" | "ok" | "unknown", lastUpdated: string | null, installType: string, risks: string[] }[]}
 */
export function extensionReport(addons, info, now, days = STALE_DAYS) {
  const byId = new Map((info ?? []).map((i) => [i.id, i]));
  return (addons ?? [])
    .filter((a) => a?.type === "extension" && a.id !== "oxidefox@oxidefox.dev")
    .map((a) => {
      const found = byId.get(a.id);
      /** @type {"stale" | "unlisted" | "ok" | "unknown"} */
      let state = "unknown";
      if (found && !found.listed) state = "unlisted";
      else if (found?.lastUpdated) {
        const age = (now - Date.parse(found.lastUpdated)) / 86400000;
        state = Number.isFinite(age) && age > days ? "stale" : "ok";
      }
      return { id: a.id, name: String(a.name ?? a.id), enabled: a.enabled !== false, state, lastUpdated: found?.lastUpdated ?? null, installType: String(a.installType ?? "normal"), risks: extensionRisks(a) };
    })
    .sort((x, y) => ["stale", "unlisted", "unknown", "ok"].indexOf(x.state) - ["stale", "unlisted", "unknown", "ok"].indexOf(y.state) || x.name.localeCompare(y.name));
}
