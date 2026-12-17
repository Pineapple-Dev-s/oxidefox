// @ts-check
// Pictures for the agent log (opt-in): after an AI agent's request ran in a
// tab, a small JPEG of that tab is kept in the extension's storage, next to
// the log the launcher writes. Off by default; never for a private window;
// only the site is noted, never the address; 30 pictures at most.

/** Storage key of the pictures (newest first). */
export const AGENT_SHOTS_KEY = "oxidefox:agent-shots";
/** Storage key of the switch (`true` to keep pictures). */
export const AGENT_SHOTS_ON_KEY = "oxidefox:agent-shots:on";

/** Limits: pictures kept, width in pixels, JPEG quality, bytes per picture. */
export const AGENT_SHOT_LIMITS = Object.freeze({ count: 30, width: 480, quality: 55, bytes: 90000 });

/**
 * The capture scale for a tab `width` pixels wide (never enlarged).
 * @param {number} width
 * @returns {number}
 */
export function shotScale(width) {
  const w = Number(width);
  if (!Number.isFinite(w) || w <= 0) return 0.375;
  return Math.min(1, Math.round((AGENT_SHOT_LIMITS.width / w) * 1000) / 1000);
}

/**
 * The site of an address (host only), or "".
 * @param {string} url
 * @returns {string}
 */
export function siteOf(url) {
  try {
    const parsed = new URL(String(url ?? ""));
    return /^https?:$/.test(parsed.protocol) ? parsed.hostname : "";
  } catch {
    return "";
  }
}

/**
 * Whether a tab may be pictured: switch on, not private, a web page.
 * @param {{ incognito?: boolean, url?: string } | null} tab
 * @param {boolean} on
 * @returns {boolean}
 */
export function mayPicture(tab, on) {
  return on === true && Boolean(tab) && tab.incognito !== true && siteOf(tab.url) !== "";
}

/**
 * The list with a new picture first. Only a JPEG data URL under the size
 * limit is kept; the oldest go past the count.
 * @param {unknown} list
 * @param {{ time: number, agent: string, url: string, actions: number, dataUrl: string }} shot
 * @returns {Array<{ time: number, agent: string, site: string, actions: number, dataUrl: string }>}
 */
export function addShot(list, shot) {
  const kept = Array.isArray(list) ? list.filter((s) => s && typeof s.dataUrl === "string") : [];
  const dataUrl = String(shot?.dataUrl ?? "");
  if (!dataUrl.startsWith("data:image/jpeg;base64,") || dataUrl.length > AGENT_SHOT_LIMITS.bytes) return kept.slice(0, AGENT_SHOT_LIMITS.count);
  const entry = {
    time: Number(shot.time) || 0,
    agent: String(shot.agent ?? "agent").slice(0, 80),
    site: siteOf(shot.url),
    actions: Math.max(0, Math.trunc(Number(shot.actions) || 0)),
    dataUrl,
  };
  return [entry, ...kept].slice(0, AGENT_SHOT_LIMITS.count);
}

/**
 * The caption under a picture.
 * @param {{ time: number, agent: string, site: string, actions: number }} shot
 * @param {"en" | "fr"} lang
 * @returns {string}
 */
export function shotCaption(shot, lang) {
  const fr = lang === "fr";
  const when = new Date(Number(shot?.time) || 0).toLocaleString(fr ? "fr" : "en", { dateStyle: "short", timeStyle: "medium" });
  const n = Math.max(0, Number(shot?.actions) || 0);
  const actions = fr ? `${n} action${n > 1 ? "s" : ""}` : `${n} action${n === 1 ? "" : "s"}`;
  return `${when} · ${shot?.agent ?? "agent"} · ${shot?.site || "?"} · ${actions}`;
}
