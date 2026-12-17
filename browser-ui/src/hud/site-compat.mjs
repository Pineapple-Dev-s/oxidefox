// @ts-check
/**
 * site-compat.mjs
 *
 * Two settings the HUD's background page applies live, as pure helpers:
 *
 * - `ua_compat`: the few sites that refuse Gecko get Chrome's user-agent
 *   string, in the request header and in `navigator.userAgent`, and no other
 *   site does (a shared identity elsewhere would only add a fingerprint).
 * - `history_days`: history older than that many days is erased at start and
 *   then once a day (0 keeps everything).
 */

/** The identity sent to `ua_compat` sites: a current Chrome on Windows. */
export const CHROME_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** How often the history retention runs (once a day). */
export const HISTORY_PRUNE_EVERY_MS = 24 * 60 * 60 * 1000;

/**
 * Match patterns for `hosts` and their subdomains.
 * @param {unknown} hosts
 * @returns {string[]}
 */
export function uaCompatPatterns(hosts) {
  if (!Array.isArray(hosts)) return [];
  const out = [];
  for (const raw of hosts) {
    const host = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) continue;
    out.push(`*://${host}/*`, `*://*.${host}/*`);
  }
  return out;
}

/**
 * The request headers with the User-Agent replaced by `ua`.
 * @param {{ name: string, value?: string }[]} headers
 * @param {string} [ua]
 * @returns {{ name: string, value?: string }[]}
 */
export function withUserAgent(headers, ua = CHROME_UA) {
  const list = Array.isArray(headers) ? headers : [];
  let found = false;
  const out = list.map((h) => {
    if (String(h?.name).toLowerCase() !== "user-agent") return h;
    found = true;
    return { name: h.name, value: ua };
  });
  if (!found) out.push({ name: "User-Agent", value: ua });
  return out;
}

/**
 * Page script (run at document start on `ua_compat` sites) that makes
 * `navigator.userAgent`, `appVersion` and `platform` agree with the header.
 * @param {string} [ua]
 * @returns {string}
 */
export function navigatorOverrideCode(ua = CHROME_UA) {
  const appVersion = ua.replace(/^Mozilla\//, "");
  return `(() => {
  try {
    const proto = window.wrappedJSObject.Navigator.prototype;
    const values = { userAgent: ${JSON.stringify(ua)}, appVersion: ${JSON.stringify(appVersion)}, platform: "Win32", vendor: "Google Inc." };
    for (const [name, value] of Object.entries(values)) {
      Object.defineProperty(proto, name, { get: exportFunction(() => value, window), configurable: true });
    }
  } catch (_) {}
})();`;
}

/**
 * The end of the history range to erase for `days` of retention, or null
 * when everything is kept.
 * @param {unknown} days
 * @param {number} now milliseconds since the epoch
 * @returns {number | null}
 */
export function historyCutoff(days, now) {
  const n = Number(days);
  if (!Number.isInteger(n) || n <= 0) return null;
  return now - n * 24 * 60 * 60 * 1000;
}

/**
 * Downloads to pause so that at most `max` run at once (`max_downloads`):
 * the most recently started ones beyond the limit. Nothing when `max` is 0.
 * @param {{ id: number, startTime?: string }[]} running downloads in progress and not paused
 * @param {unknown} max
 * @returns {number[]} ids to pause
 */
export function downloadsToPause(running, max) {
  const n = Number(max);
  if (!Number.isInteger(n) || n <= 0 || running.length <= n) return [];
  return [...running]
    .sort((a, b) => String(a.startTime ?? "").localeCompare(String(b.startTime ?? "")) || a.id - b.id)
    .slice(n)
    .map((d) => d.id);
}

/**
 * The next waiting download to resume when one finished: the oldest paused
 * by the limiter that still exists and can resume, or null.
 * @param {number[]} queue ids paused by the limiter, oldest first
 * @param {{ id: number, paused?: boolean, canResume?: boolean, state?: string }[]} items their current state
 * @returns {number | null}
 */
export function nextQueuedDownload(queue, items) {
  const byId = new Map(items.map((d) => [d.id, d]));
  for (const id of queue) {
    const d = byId.get(id);
    if (d && d.state === "in_progress" && d.paused && d.canResume !== false) return id;
  }
  return null;
}
