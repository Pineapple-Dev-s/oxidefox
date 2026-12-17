// @ts-check
/**
 * connections-model.mjs — the sidebar's live list of the hosts a page
 * talks to: requests, bytes, whether a host belongs to another site, and
 * what Firefox's own tracking protection calls it.
 *
 * Nothing is recorded unless the panel is open (the webRequest listener is
 * added then and removed when it closes), the list of a tab starts again
 * when it loads a new page, and it is never written to storage.
 */

/** Requests made outside any tab (the browser itself, extensions). */
export const NO_TAB = -1;
/** Hosts kept per tab; past this, new hosts are counted, not listed. */
export const MAX_HOSTS = 300;
/** The heaviest requests kept per tab… */
export const MAX_HEAVY = 10;
/** …and the failed or blocked ones (the newest). */
export const MAX_FAILED = 20;
/** Longest address shown for a request (host and path; the query is never kept). */
export const MAX_PATH_CHARS = 120;
/** The panel asks this often while it is open… */
export const CONNECTIONS_POLL_MS = 2_000;
/** …and recording stops when it has not asked for this long (closed). */
export const CONNECTIONS_IDLE_MS = 10_000;

/**
 * Firefox's classification flags (`urlClassification`) worth naming, most
 * telling first.
 */
const CLASSES = Object.freeze([
  ["fingerprinting", "fingerprinting"],
  ["cryptomining", "cryptomining"],
  ["tracking_social", "social tracker"],
  ["tracking_ad", "ad tracker"],
  ["tracking_analytics", "analytics"],
  ["tracking_content", "tracker"],
  ["tracking", "tracker"],
  ["any_social_tracking", "social tracker"],
  ["any_basic_tracking", "tracker"],
  ["any_strict_tracking", "tracker"],
]);

/** Errors meaning a blocker or Firefox stopped the request. */
const BLOCKED = /^NS_ERROR_(ABORT|TRACKING_URI|FINGERPRINTING_URI|CRYPTOMINING_URI|SOCIALTRACKING_URI|BLOCKED_BY_POLICY|CONTENT_BLOCKED)/;

/**
 * The label Firefox's classification gives a request, or null.
 * @param {{ firstParty?: string[], thirdParty?: string[] } | undefined} classification
 * @returns {string | null}
 */
export function trackerLabel(classification) {
  const flags = new Set([...(classification?.firstParty ?? []), ...(classification?.thirdParty ?? [])]);
  for (const [flag, label] of CLASSES) if (flags.has(flag)) return label;
  return null;
}

/**
 * The site part of a host (`cdn.example.co.uk` → `example.co.uk`), for
 * telling the page's own hosts from other sites'. A short list of two-part
 * suffixes, as in the lookalike guard; an IP address is its own site.
 * @param {string} host
 */
export function siteOf(host) {
  const h = String(host ?? "").toLowerCase().replace(/\.$/, "");
  if (!h.includes(".") || /^[\d.]+$/.test(h) || h.includes(":")) return h;
  const parts = h.split(".");
  const two = parts.slice(-2).join(".");
  const short = /^(co|com|org|net|ac|gov|gouv|asso|ne|or)\.[a-z]{2}$/.test(two);
  return parts.slice(short ? -3 : -2).join(".");
}

/**
 * The host of an address, or "" (data:, blob:, a malformed one).
 * @param {string} url
 */
function hostOf(url) {
  try {
    const u = new URL(String(url ?? ""));
    return /^(https?|wss?|ftp):$/.test(u.protocol) ? u.hostname : "";
  } catch {
    return "";
  }
}

/**
 * What a request is shown as: host and path, never the query or fragment
 * (they can hold tokens), cut to {@link MAX_PATH_CHARS}.
 * @param {string} url
 * @returns {string}
 */
export function requestPath(url) {
  try {
    const u = new URL(String(url ?? ""));
    const text = `${u.hostname}${u.pathname}`;
    return text.length > MAX_PATH_CHARS ? `${text.slice(0, MAX_PATH_CHARS - 1)}…` : text;
  } catch {
    return "";
  }
}

/**
 * Keep `item` in `list` (sorted by `better`, at most `max` long).
 * @template T
 * @param {T[]} list
 * @param {T} item
 * @param {number} max
 * @param {(a: T, b: T) => number} better
 */
function keepTop(list, item, max, better) {
  list.push(item);
  list.sort(better);
  if (list.length > max) list.length = max;
}

/** @typedef {{ requests: number, bytes: number, blocked: number, tracker: string | null }} HostRow */
/** @typedef {{ path: string, type: string, status: number, bytes: number, error?: string }} RequestRow */
/** @typedef {{ page: string, hosts: Map<string, HostRow>, more: number, heavy: RequestRow[], failed: RequestRow[] }} TabConnections */

/**
 * Record one finished (or failed) request in `state`, a Map of tab id →
 * `{ page, hosts: Map, more, heavy, failed }`. A top-level page load starts
 * the tab again.
 * @param {Map<number, TabConnections>} state
 * @param {{ tabId?: number, url?: string, type?: string, statusCode?: number, responseSize?: number, error?: string, urlClassification?: { firstParty?: string[], thirdParty?: string[] } }} details
 * @returns {boolean} whether it was recorded
 */
export function recordConnection(state, details) {
  const host = hostOf(details?.url);
  if (!host) return false;
  const tabId = Number.isInteger(details.tabId) && details.tabId >= 0 ? details.tabId : NO_TAB;
  let entry = state.get(tabId);
  if (details.type === "main_frame" || !entry) {
    entry = { page: details.type === "main_frame" ? host : "", hosts: new Map(), more: 0, heavy: [], failed: [] };
    state.set(tabId, entry);
  }
  // The request itself: among the heaviest, or failed (an HTTP error, or
  // stopped by a blocker or Firefox).
  const bytes = Number.isFinite(details.responseSize) && details.responseSize > 0 ? details.responseSize : 0;
  const status = Number.isInteger(details.statusCode) ? details.statusCode : 0;
  const error = String(details.error ?? "");
  const request = { path: requestPath(details.url), type: String(details.type ?? "other"), status, bytes };
  if (bytes > 0) keepTop(entry.heavy, request, MAX_HEAVY, (a, b) => b.bytes - a.bytes);
  if (status >= 400 || error) {
    entry.failed.unshift({ ...request, error: BLOCKED.test(error) ? "blocked" : error ? error.replace(/^NS_ERROR_/, "").toLowerCase() : "" });
    if (entry.failed.length > MAX_FAILED) entry.failed.length = MAX_FAILED;
  }
  let row = entry.hosts.get(host);
  if (!row) {
    if (entry.hosts.size >= MAX_HOSTS) {
      entry.more += 1;
      return true;
    }
    row = { requests: 0, bytes: 0, blocked: 0, tracker: null };
    entry.hosts.set(host, row);
  }
  row.requests += 1;
  row.bytes += bytes;
  if (BLOCKED.test(String(details.error ?? ""))) row.blocked += 1;
  row.tracker ??= trackerLabel(details.urlClassification);
  return true;
}

/**
 * What the panel shows for one tab: its hosts, the page's own site first,
 * then by number of requests.
 * @param {TabConnections | undefined} entry
 * @returns {{ page: string, more: number, sites: number, trackers: number, rows: ({ host: string, thirdParty: boolean } & HostRow)[], heavy: RequestRow[], failed: RequestRow[] }}
 */
export function connectionRows(entry) {
  const page = entry?.page ?? "";
  const own = page ? siteOf(page) : "";
  const rows = [...(entry?.hosts ?? new Map())].map(([host, r]) => ({ host, thirdParty: Boolean(own) && siteOf(host) !== own, ...r }));
  rows.sort((a, b) => Number(a.thirdParty) - Number(b.thirdParty) || b.requests - a.requests || a.host.localeCompare(b.host));
  return {
    page,
    more: entry?.more ?? 0,
    sites: new Set(rows.map((r) => siteOf(r.host))).size,
    trackers: rows.filter((r) => r.tracker).length,
    rows,
    heavy: [...(entry?.heavy ?? [])],
    failed: [...(entry?.failed ?? [])],
  };
}

/**
 * A byte count for people (`0 B`, `12 KB`, `3.4 MB`).
 * @param {number} bytes
 */
export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1000) return `${n} B`;
  if (n < 1_000_000) return `${Math.round(n / 1000)} KB`;
  return `${(n / 1_000_000).toFixed(1)} MB`;
}
