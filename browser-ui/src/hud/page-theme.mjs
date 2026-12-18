// @ts-check
/**
 * page-theme.mjs — the profile's theme and accent on a HUD surface (sidebar,
 * DevTools panel, sync wall, the in-page command bar and panels), read
 * from the launcher's managed settings with the look saved in the settings
 * since the browser started on top (`LIVE_LOOK_KEY`), as the start page
 * does. Without a policy (an installed Firefox), the defaults apply.
 */

import { normalizeSettings, accentProperties, withLiveLook, LIVE_LOOK_KEY } from "./start-model.mjs";

/**
 * The profile's look now.
 * @param {any} api the WebExtension `browser` object (may be missing)
 * @returns {Promise<{ theme: string, accent: string }>}
 */
export async function readProfileLook(api) {
  /** @type {Record<string, unknown>} */
  let managed = {};
  try {
    managed = (await api?.storage?.managed?.get(null)) ?? {};
  } catch {
    // No policy, or no managed storage here: defaults.
  }
  /** @type {unknown} */
  let live = null;
  try {
    live = (await api?.storage?.local?.get(LIVE_LOOK_KEY))?.[LIVE_LOOK_KEY];
  } catch {
    // Storage unreadable: the managed look.
  }
  const settings = normalizeSettings(withLiveLook(managed, live), api?.runtime?.getManifest?.().version ?? "");
  return { theme: settings.theme, accent: settings.accent };
}

/**
 * Call `paint` with the profile's look now and again whenever the settings
 * change it (accent or theme saved, without a restart). Returns a function
 * that stops listening.
 * @param {any} api
 * @param {(look: { theme: string, accent: string }) => void} paint
 * @param {{ now?: boolean }} [options] `now: false` when the caller has just painted it
 * @returns {() => void}
 */
export function followProfileLook(api, paint, { now = true } = {}) {
  let stopped = false;
  const refresh = () =>
    readProfileLook(api).then((look) => {
      if (!stopped) paint(look);
    });
  /** @param {Record<string, unknown>} changed @param {string} area */
  const onChanged = (changed, area) => {
    if ((area === "local" && LIVE_LOOK_KEY in changed) || area === "managed") refresh();
  };
  if (now) refresh();
  try {
    api?.storage?.onChanged?.addListener(onChanged);
  } catch {
    // No change events: the look of the moment stays.
  }
  return () => {
    stopped = true;
    try {
      api?.storage?.onChanged?.removeListener(onChanged);
    } catch {
      // Already gone.
    }
  };
}

/**
 * Set `data-theme` and the accent's custom properties on `doc`'s root.
 * @param {Document} doc
 * @param {{ theme: string, accent: string }} look
 */
export function paintPageLook(doc, look) {
  const root = doc.documentElement;
  root.dataset.theme = look.theme;
  for (const [name, value] of Object.entries(accentProperties(look.accent))) root.style.setProperty(name, value);
}

/**
 * Paint the profile's look on `doc` now, and follow it when it changes.
 * @param {Document} doc
 * @param {any} api the WebExtension `browser` object (may be missing)
 * @returns {Promise<{ theme: string, accent: string }>} the first look
 */
export async function applyProfileTheme(doc, api) {
  const look = await readProfileLook(api);
  paintPageLook(doc, look);
  followProfileLook(api, (next) => paintPageLook(doc, next), { now: false });
  return look;
}
