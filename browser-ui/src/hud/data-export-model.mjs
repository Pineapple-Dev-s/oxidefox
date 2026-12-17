// @ts-check
/**
 * data-export-model.mjs — "Export my OxideFox data": everything OxideFox's
 * own interface keeps in the extension's storage (start-page pins, folders
 * and look, notepad, page notes, snippets, macros, your bangs, reading
 * memory, watched pages, reminders, prompt vault, settings…) in one readable
 * JSON file, and the import that puts it back on another PC.
 *
 * The browser's own data (bookmarks, passwords, history, cookies,
 * extensions) is in the profile: `oxidefox backup export --full` packs that.
 *
 * Pure: no browser API here; the settings page reads and writes the storage.
 */

/** `format` of an export file. */
export const EXPORT_FORMAT = "oxidefox-data";
/** Version of the file layout. */
export const EXPORT_VERSION = 1;
/** Largest file accepted by the import, in characters. */
export const MAX_IMPORT_CHARS = 20 * 1024 * 1024;

/** Why a file over {@link MAX_IMPORT_CHARS} is refused. */
export const IMPORT_TOO_BIG = "The file is too big (20 MB at most).";

/** Keys never exported: state of this session or this PC only. */
export const TRANSIENT_KEYS = Object.freeze([
  "oxidefox:panel",
  "oxidefox:restore-windows",
  "oxidefox:hud:presenting",
  "oxidefox.liveLook",
  "oxidefox.start.update",
  "oxidefox.recentCommands",
  // Pictures of pages an agent acted on: they stay on this PC.
  "oxidefox:agent-shots",
]);

/**
 * Keys exported only when asked: your contact details (form filling) and the
 * API sandbox's history, whose requests may carry tokens in their headers.
 */
export const SENSITIVE_KEYS = Object.freeze({
  "oxidefox:my-details": "details",
  apiSandboxHistory: "apiHistory",
});

/** Names shown for the known keys, in the summary before an import. */
export const KEY_LABELS = Object.freeze({
  "oxidefox:start:pins": "Pinned sites and folders",
  "oxidefox:start:hidden": "Hidden sites",
  "oxidefox:start:look": "Start page look",
  "oxidefox:start:notes": "Notepad",
  "oxidefox:start:searches": "Recent searches",
  "oxidefox:reading-list": "Reading list",
  "oxidefox:offline-copies": "Offline copies (reading list)",
  "oxidefox:agent-shots:on": "Pictures in the agent log (switch)",
  "oxidefox:sessions": "Saved sessions",
  "oxidefox:page-notes": "Page notes",
  "oxidefox:snippets": "Code snippets",
  "oxidefox:macros": "Macros",
  "oxidefox:bangs": "Your bangs",
  "oxidefox:reading-memory": "Reading memory",
  "oxidefox:reading-days": "Reading days",
  "oxidefox:watches": "Watched pages",
  "oxidefox:reminders": "Reminders",
  "oxidefox:usage": "Tool use counts",
  "oxidefox:m09:vault": "Prompt vault",
  "oxidefox:settings": "HUD settings",
  "oxidefox:hud:off": "Sites without the HUD",
  "oxidefox:auto-containers": "Automatic containers",
  "oxidefox:captures": "Captures",
  "oxidefox:battery-mode": "Battery mode",
  "oxidefox:welcomed": "Welcome page seen",
  "oxidefox.search.sources": "Search sources",
  "oxidefox:my-details": "Your details (form filling)",
  apiSandboxHistory: "API sandbox history",
});

/** A storage key an import may write. */
const KEY_SHAPE = /^[A-Za-z0-9.:_-]{1,80}$/;

/**
 * Whether `key` belongs to OxideFox's interface (the extension shares its
 * storage with nothing else, but a stray key is left out rather than guessed).
 * @param {string} key
 * @returns {boolean}
 */
export function isOxideFoxKey(key) {
  const k = String(key);
  return KEY_SHAPE.test(k) && (k.startsWith("oxidefox") || k in KEY_LABELS);
}

/**
 * The export file's object for a storage snapshot.
 * @param {Record<string, unknown>} all `browser.storage.local.get(null)`
 * @param {{ details?: boolean, apiHistory?: boolean, now?: number, version?: string }} [options]
 * @returns {{ format: string, version: number, exported: string, oxidefox: string, items: Record<string, unknown>, left: string[] }}
 */
export function buildExport(all, options = {}) {
  /** @type {Record<string, unknown>} */
  const items = {};
  const left = [];
  for (const [key, value] of Object.entries(all ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!isOxideFoxKey(key) || TRANSIENT_KEYS.includes(key) || value === undefined) continue;
    const optIn = SENSITIVE_KEYS[key];
    if (optIn && !options[optIn]) {
      left.push(key);
      continue;
    }
    items[key] = value;
  }
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exported: new Date(options.now ?? Date.now()).toISOString(),
    oxidefox: String(options.version ?? ""),
    items,
    left,
  };
}

/**
 * How many entries a stored value holds, for the summary: list length, map
 * size, or 1.
 * @param {unknown} value
 * @returns {number}
 */
export function entryCount(value) {
  if (Array.isArray(value)) return value.length;
  if (value && typeof value === "object") return Object.keys(value).length;
  return value === null || value === "" ? 0 : 1;
}

/**
 * One line per key: its name and how many entries, known keys first.
 * @param {Record<string, unknown>} items
 * @returns {{ key: string, label: string, count: number }[]}
 */
export function summarize(items) {
  return Object.entries(items ?? {})
    .map(([key, value]) => ({ key, label: KEY_LABELS[key] ?? key, count: entryCount(value) }))
    .sort((a, b) => Number(!(a.key in KEY_LABELS)) - Number(!(b.key in KEY_LABELS)) || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
}

/**
 * Read an export file: the items to write, or why it is refused. Only
 * OxideFox's keys are taken; transient ones and anything else are dropped
 * and counted.
 * @param {string} text
 * @returns {{ ok: true, items: Record<string, unknown>, dropped: number, exported: string } | { ok: false, error: string }}
 */
export function parseImport(text) {
  const raw = String(text ?? "");
  if (raw.length > MAX_IMPORT_CHARS) return { ok: false, error: IMPORT_TOO_BIG };
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: "This is not an OxideFox data file (not JSON)." };
  }
  if (!data || typeof data !== "object" || data.format !== EXPORT_FORMAT) return { ok: false, error: "This is not an OxideFox data file." };
  if (!Number.isInteger(data.version) || data.version > EXPORT_VERSION) return { ok: false, error: "This file comes from a newer OxideFox: update first." };
  if (!data.items || typeof data.items !== "object" || Array.isArray(data.items)) return { ok: false, error: "The file has no data." };
  /** @type {Record<string, unknown>} */
  const items = {};
  let dropped = 0;
  for (const [key, value] of Object.entries(data.items)) {
    if (isOxideFoxKey(key) && !TRANSIENT_KEYS.includes(key) && value !== undefined) items[key] = value;
    else dropped += 1;
  }
  if (!Object.keys(items).length) return { ok: false, error: "The file has no OxideFox data." };
  return { ok: true, items, dropped, exported: typeof data.exported === "string" ? data.exported : "" };
}

/**
 * The file name of an export: `oxidefox-data-2026-12-02.json`.
 * @param {number} [now]
 * @returns {string}
 */
export function exportFileName(now = Date.now()) {
  return `oxidefox-data-${new Date(now).toISOString().slice(0, 10)}.json`;
}
