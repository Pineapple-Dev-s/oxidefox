// @ts-check
/**
 * vault-store.mjs
 *
 * A synchronous `Storage`-shaped view over `browser.storage.local`, so the
 * m09 vault (which expects `getItem`/`setItem`) persists into the extension's
 * own storage — never into the visited site's `localStorage`.
 */

import { createVault } from "../capabilities/m09-skills-prompt-vault/index.mjs";

/** The single storage key holding the vault's user entries, pins, recents. */
export const VAULT_KEY = "oxidefox:m09:vault";

/**
 * Build a Storage shim from a snapshot; writes go through to `area`.
 * @param {{ set: (items: object) => Promise<void>, remove?: (key: string) => Promise<void> }} area  e.g. `browser.storage.local`
 * @param {Record<string, string>} snapshot
 * @returns {{ getItem(key: string): string | null, setItem(key: string, value: string): void, removeItem(key: string): void }}
 */
export function storageShim(area, snapshot = {}) {
  const data = { ...snapshot };
  return {
    getItem: (key) => (typeof data[key] === "string" ? data[key] : null),
    setItem(key, value) {
      data[key] = String(value);
      area.set({ [key]: data[key] })?.catch?.(() => {});
    },
    removeItem(key) {
      delete data[key];
      area.remove?.(key)?.catch?.(() => {});
    },
  };
}

/**
 * Open the shared HUD vault.
 * @param {{ local: { get: (key: string) => Promise<object>, set: (items: object) => Promise<void> } }} storage  `browser.storage`
 */
export async function openVault(storage) {
  const snapshot = (await storage.local.get(VAULT_KEY)) ?? {};
  // The shim is the part of Storage the vault uses.
  return createVault({ storage: /** @type {Storage} */ (/** @type {unknown} */ (storageShim(storage.local, snapshot))), storageKey: VAULT_KEY });
}

/**
 * Turn an m02 extraction into a vault entry (the m02 → m09 wiring).
 * @param {{ markup: string }} result  An m02 `extract` result.
 * @param {string} origin  Where the skill was extracted.
 * @returns {{ name: string, kind: "skill", tags: string[], body: string }}
 */
export function skillEntry(result, origin) {
  let host = "page";
  try {
    host = new URL(origin).host || host;
  } catch {
    // keep the generic name
  }
  return { name: `Design skill — ${host}`, kind: "skill", tags: ["design", "m02", host], body: String(result?.markup ?? "") };
}

/** The `format` tag of an exported vault file. */
export const VAULT_FORMAT = "oxidefox-vault";

/**
 * The user's own vault entries (built-in ones excluded), from the stored
 * `VAULT_KEY` value.
 * @param {unknown} stored  the raw `storage.local` value (a JSON string)
 * @returns {object[]}
 */
export function userEntries(stored) {
  try {
    const saved = typeof stored === "string" ? JSON.parse(stored) : null;
    return Array.isArray(saved?.entries) ? saved.entries.filter((e) => e && typeof e === "object") : [];
  } catch {
    return [];
  }
}

/**
 * The document "Export" saves: the user's entries, tagged and dated.
 * @param {unknown} stored  the raw `storage.local` value
 * @param {Date} [now]
 */
export function exportVault(stored, now = new Date()) {
  return { format: VAULT_FORMAT, version: 1, exported: now.toISOString(), entries: userEntries(stored) };
}

/**
 * The user's entries as `SKILL.md` files (one folder per entry, YAML front
 * matter with `name` and `description`), the layout agent tools load skills
 * from. Folder names are unique, lowercase slugs.
 * @param {unknown} stored  the raw `storage.local` value
 * @returns {{ path: string, text: string }[]}
 */
export function skillFiles(stored) {
  const used = new Set();
  return userEntries(stored).map((entry, i) => {
    const name = String(entry.name ?? "").trim() || `entry-${i + 1}`;
    const base =
      name
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 60) || `entry-${i + 1}`;
    let slug = base;
    for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
    used.add(slug);
    const body = String(entry.body ?? "").trim();
    const firstLine = body.split("\n").find((l) => l.trim() && !l.startsWith("#"))?.trim() ?? "";
    const tags = Array.isArray(entry.tags) ? entry.tags.filter((t) => typeof t === "string") : [];
    const description = (firstLine || [entry.kind, ...tags].filter(Boolean).join(", ") || name).replace(/\s+/g, " ").slice(0, 200);
    const yaml = (s) => JSON.stringify(s);
    const front = [`name: ${yaml(slug)}`, `description: ${yaml(description)}`];
    if (entry.kind) front.push(`kind: ${yaml(String(entry.kind))}`);
    if (tags.length) front.push(`tags: [${tags.map(yaml).join(", ")}]`);
    const heading = body.startsWith("# ") ? "" : `# ${name}\n\n`;
    return { path: `${slug}/SKILL.md`, text: `---\n${front.join("\n")}\n---\n\n${heading}${body}\n` };
  });
}

/**
 * The entries in an imported file: an exported vault, a bare array of
 * entries, or a single entry. Throws on a file that is none of these.
 * @param {string} text
 * @returns {object[]}
 */
export function entriesToImport(text) {
  const doc = JSON.parse(text);
  if (Array.isArray(doc)) return doc;
  if (doc && typeof doc === "object" && Array.isArray(doc.entries)) return doc.entries;
  if (doc && typeof doc === "object" && typeof doc.name === "string") return [doc];
  throw new Error("not a vault file");
}

/**
 * Validate the vault editor's form (sidebar) into an entry, the same rules
 * as the vault itself: a name, a kind (skill, rule or snippet), a body;
 * tags are comma-separated, lower-cased and deduplicated.
 * @param {{ name?: string, kind?: string, tags?: string, body?: string }} form
 * @returns {{ ok: true, entry: { name: string, kind: string, tags: string[], body: string } } | { ok: false, error: string }}
 */
export function vaultDraft(form = {}) {
  const name = String(form.name ?? "").replace(/\s+/g, " ").trim();
  if (!name) return { ok: false, error: "Give the entry a name." };
  if ([...name].length > 200) return { ok: false, error: "The name is longer than 200 characters." };
  const kind = String(form.kind ?? "").trim().toLowerCase();
  if (!["skill", "rule", "snippet"].includes(kind)) return { ok: false, error: "Pick a kind: skill, rule or snippet." };
  const body = String(form.body ?? "");
  if (!body.trim()) return { ok: false, error: "Write the text of the entry." };
  if ([...body].length > 65536) return { ok: false, error: "The text is longer than 65,536 characters." };
  const tags = [];
  for (const raw of String(form.tags ?? "").split(",")) {
    const tag = raw.trim().toLowerCase().replace(/\s+/g, "-");
    if (tag && !tags.includes(tag)) tags.push(tag);
  }
  if (tags.length > 16) return { ok: false, error: "Keep at most 16 tags." };
  return { ok: true, entry: { name, kind, tags, body } };
}
