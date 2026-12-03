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
 * @param {{ set: (items: object) => Promise<void> }} area  e.g. `browser.storage.local`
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
  return createVault({ storage: storageShim(storage.local, snapshot), storageKey: VAULT_KEY });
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
