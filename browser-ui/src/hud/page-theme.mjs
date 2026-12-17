// @ts-check
/**
 * page-theme.mjs — the profile's theme and accent on a HUD page (sidebar,
 * DevTools panel, sync wall), read from the launcher's managed settings
 * as the other pages do. Without a policy (an installed Firefox), the
 * defaults apply.
 */

import { normalizeSettings, accentProperties } from "./start-model.mjs";

/**
 * Set `data-theme` and the accent's custom properties on `doc`'s root.
 * @param {Document} doc
 * @param {any} api the WebExtension `browser` object (may be missing)
 * @returns {Promise<{ theme: string, accent: string }>}
 */
export async function applyProfileTheme(doc, api) {
  /** @type {Record<string, unknown>} */
  let managed = {};
  try {
    managed = (await api?.storage?.managed?.get(null)) ?? {};
  } catch {
    // No policy: defaults.
  }
  const settings = normalizeSettings(managed, api?.runtime?.getManifest?.().version ?? "");
  const root = doc.documentElement;
  root.dataset.theme = settings.theme;
  for (const [name, value] of Object.entries(accentProperties(settings.accent))) root.style.setProperty(name, value);
  return { theme: settings.theme, accent: settings.accent };
}
