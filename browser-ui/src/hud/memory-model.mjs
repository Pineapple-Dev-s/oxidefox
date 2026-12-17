// @ts-check
/**
 * memory-model.mjs
 *
 * Pure rules behind the HUD's memory savings, unit-tested in Node:
 *
 * - **Sleeping tabs**: background tabs unused for `tab_sleep` minutes are
 *   discarded (`tabs.discard`): their page leaves memory and reloads on
 *   click, with its scroll position and form data restored by Gecko. A tab
 *   where something was typed and not sent (see {@link UNSENT_INPUT_PROBE})
 *   stays awake: rich editors and script-built forms are not restored.
 * - **Where the page script runs**: the HUD's tiny loader is registered for
 *   every site, except in the `extreme` memory level where it only runs on
 *   local dev servers (elsewhere the HUD is injected on demand, by its
 *   keyboard shortcuts and menu entries).
 */

/**
 * Code run in a sleep candidate (`tabs.executeScript`): `true` when the page
 * holds text the user typed and has not sent — a text field whose value
 * differs from the page's own, ignoring what the browser auto-filled, or a
 * focused rich-text editor with content.
 */
export const UNSENT_INPUT_PROBE = `(() => {
  const fields = document.querySelectorAll("textarea, input:not([type]), input[type=text], input[type=email], input[type=search], input[type=url], input[type=tel], input[type=number]");
  for (const el of fields) {
    let filled = false;
    try { filled = el.matches(":autofill"); } catch {}
    if (!filled && el.value.trim() && el.value !== el.defaultValue) return true;
  }
  const active = document.activeElement;
  return Boolean(active && active.isContentEditable && active.textContent.trim());
})()`;

/** Match patterns of local dev servers (ports are ignored by patterns). */
export const LOCAL_MATCHES = Object.freeze([
  "http://localhost/*",
  "https://localhost/*",
  "http://127.0.0.1/*",
  "https://127.0.0.1/*",
  "*://*.localhost/*",
  "file:///*",
]);

/** How often the background looks for tabs to put to sleep. */
export const SLEEP_CHECK_MS = 60 * 1000;

/**
 * The match patterns the HUD page loader is registered for.
 * @param {unknown} memory  The `memory` setting (`standard`, `saver`, `extreme`).
 * @returns {string[]}
 */
export function pageScriptMatches(memory) {
  return memory === "extreme" ? [...LOCAL_MATCHES] : ["<all_urls>"];
}

/**
 * Minutes before a background tab sleeps, from the managed setting.
 * @param {unknown} value  `tabSleepMinutes` (0 or absent: never)
 * @returns {number}
 */
export function sleepMinutes(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), 24 * 60) : 0;
}

/**
 * Whether a tab shares the camera, the microphone or the screen.
 * @param {{ sharingState?: { camera?: boolean, microphone?: boolean, screen?: unknown } }} tab
 */
function sharing(tab) {
  const s = tab.sharingState;
  return Boolean(s && (s.camera || s.microphone || s.screen));
}

/**
 * The tabs to put to sleep now: web pages in the background for at least
 * `minutes`, never the active, pinned, audible, sharing, loading or already
 * sleeping ones, nor the sites listed in `exceptions` (host names; their
 * subdomains are kept too).
 * @param {Array<{ id: number, url?: string, active?: boolean, pinned?: boolean, audible?: boolean, discarded?: boolean, status?: string, lastAccessed?: number, sharingState?: object }>} tabs
 * @param {{ now: number, minutes: number, exceptions?: string[] }} options
 * @returns {number[]} tab ids
 */
export function sleepCandidates(tabs, { now, minutes, exceptions = [] }) {
  if (!(minutes > 0)) return [];
  const before = now - minutes * 60 * 1000;
  return (tabs ?? []).filter((t) => canSleep(t, exceptions) && t.lastAccessed <= before).map((t) => t.id);
}

/**
 * Whether a tab may be put to sleep at all: a web page in the background,
 * not pinned, playing, sharing, loading or already asleep, nor on a site
 * listed in `exceptions`.
 * @param {{ id?: number, url?: string, active?: boolean, pinned?: boolean, audible?: boolean, discarded?: boolean, status?: string, lastAccessed?: number, sharingState?: object }} t
 * @param {string[]} exceptions
 * @returns {boolean}
 */
function canSleep(t, exceptions) {
  let host = "";
  try {
    host = new URL(String(t?.url ?? "")).hostname.toLowerCase();
  } catch {
    host = "";
  }
  const kept = host !== "" && exceptions.some((e) => typeof e === "string" && e && (host === e || host.endsWith(`.${e}`)));
  return (
    typeof t?.id === "number" &&
    /^(https?|file):/.test(String(t.url ?? "")) &&
    !t.active &&
    !t.pinned &&
    !t.audible &&
    !t.discarded &&
    t.status !== "loading" &&
    !sharing(t) &&
    typeof t.lastAccessed === "number" &&
    !kept
  );
}

/**
 * The memory budget (`awake_tabs`): when more than `limit` web pages are
 * loaded, the least recently used tabs that may sleep, oldest first, enough
 * to come back under the limit (fewer when the others must stay awake).
 * @param {Array<object>} tabs every tab (awake or not)
 * @param {{ limit: number, exceptions?: string[] }} options
 * @returns {number[]} tab ids
 */
export function overBudget(tabs, { limit, exceptions = [] }) {
  if (!(limit > 0)) return [];
  const awake = (tabs ?? []).filter((t) => typeof t?.id === "number" && !t.discarded && /^(https?|file):/.test(String(t.url ?? "")));
  const extra = awake.length - limit;
  if (extra <= 0) return [];
  return awake
    .filter((t) => canSleep(t, exceptions))
    .sort((a, b) => a.lastAccessed - b.lastAccessed)
    .slice(0, extra)
    .map((t) => t.id);
}

/**
 * The tab budget from the managed setting.
 * @param {unknown} value  `awakeTabs` (0 or absent: no limit)
 * @returns {number}
 */
export function awakeLimit(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 2 ? Math.min(Math.round(n), 500) : 0;
}
