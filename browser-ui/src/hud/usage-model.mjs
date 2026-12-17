// @ts-check
/**
 * usage-model.mjs — how often each OxideFox tool (m01–m15) was used,
 * counted on this PC only. Nothing is sent: Settings shows the counts, and
 * the user may copy them into a bug report or a discussion if they want to.
 * Without such figures each tool has to justify its place some other way.
 *
 * Pure: the background page stores the counts, the settings page shows them.
 */

/** `storage.local` key of the counts. */
export const USAGE_KEY = "oxidefox:usage";

/** The tools counted. */
export const TOOL_SLOTS = Object.freeze(Array.from({ length: 15 }, (_, i) => `m${String(i + 1).padStart(2, "0")}`));

/** The Settings row's words, by language. */
export const USAGE_TEXT = Object.freeze({
  en: Object.freeze({
    title: "Tool use (counted on this PC only)",
    hint: "Nothing is sent. Copy the counts if you want to share them, in an issue for example.",
    copy: "Copy",
    copied: "Copied: paste it wherever you want to share it.",
  }),
  fr: Object.freeze({
    title: "Usage des outils (compté sur ce PC seulement)",
    hint: "Rien n'est envoyé. Copiez les chiffres si vous voulez les partager, dans un ticket par exemple.",
    copy: "Copier",
    copied: "Copié : collez-le où vous voulez le partager.",
  }),
});

/** Most uses counted for one tool (a runaway loop cannot grow it forever). */
export const MAX_USES = 1_000_000;

/**
 * A day as `YYYY-MM-DD` (UTC), or `""` for a bad time.
 * @param {number} ms
 * @returns {string}
 */
export function dayOf(ms) {
  const date = new Date(Number(ms));
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : "";
}

/**
 * The stored counts, cleaned: only known tools, whole positive counts and
 * `YYYY-MM-DD` days.
 * @param {unknown} stored
 * @returns {Record<string, { uses: number, first: string, last: string }>}
 */
export function cleanUsage(stored) {
  /** @type {Record<string, { uses: number, first: string, last: string }>} */
  const out = {};
  const source = stored && typeof stored === "object" ? stored : {};
  const day = (value) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "");
  for (const slot of TOOL_SLOTS) {
    const entry = source[slot];
    const uses = Number(entry?.uses);
    if (!Number.isInteger(uses) || uses < 1) continue;
    out[slot] = { uses: Math.min(uses, MAX_USES), first: day(entry.first), last: day(entry.last) };
  }
  return out;
}

/**
 * The counts after one use of `slot` at `now` (unknown slots change nothing).
 * @param {unknown} stored
 * @param {string} slot
 * @param {number} now
 * @returns {Record<string, { uses: number, first: string, last: string }>}
 */
export function recordUse(stored, slot, now) {
  const counts = cleanUsage(stored);
  if (!TOOL_SLOTS.includes(slot)) return counts;
  const today = dayOf(now);
  const before = counts[slot];
  counts[slot] = {
    uses: Math.min((before?.uses ?? 0) + 1, MAX_USES),
    first: before?.first || today,
    last: today,
  };
  return counts;
}

/**
 * One row per tool, the most used first (ties in slot order); unused tools
 * last with 0 uses.
 * @param {unknown} stored
 * @returns {{ slot: string, uses: number, first: string, last: string }[]}
 */
export function usageRows(stored) {
  const counts = cleanUsage(stored);
  return TOOL_SLOTS.map((slot) => ({ slot, uses: 0, first: "", last: "", ...counts[slot] })).sort(
    (a, b) => b.uses - a.uses || (a.slot < b.slot ? -1 : 1),
  );
}

/**
 * The one-line summary shown in Settings.
 * @param {unknown} stored
 * @param {"en" | "fr"} [lang]
 * @returns {string}
 */
export function usageSummary(stored, lang = "en") {
  const rows = usageRows(stored);
  const used = rows.filter((r) => r.uses > 0);
  const fr = lang === "fr";
  if (!used.length) return fr ? "Aucun outil utilisé pour l'instant." : "No tool used yet.";
  const top = used
    .slice(0, 3)
    .map((r) => `${r.slot} ×${r.uses}`)
    .join(", ");
  const unused = rows.length - used.length;
  return fr ? `${top} · ${unused} jamais utilisé${unused > 1 ? "s" : ""}` : `${top} · ${unused} never used`;
}

/**
 * The text the user may copy and share: every count, and what it is.
 * @param {unknown} stored
 * @param {string} [version]
 * @returns {string}
 */
export function shareText(stored, version = "") {
  const rows = usageRows(stored);
  const used = rows.filter((r) => r.uses > 0);
  const never = rows.filter((r) => r.uses === 0).map((r) => r.slot);
  const lines = [`OxideFox ${version || "?"} tool use, counted on this PC (nothing is sent automatically):`];
  for (const r of used) lines.push(`${r.slot}: ${r.uses} (since ${r.first || "?"}, last ${r.last || "?"})`);
  lines.push(`never used: ${never.length ? never.join(", ") : "none"}`);
  return lines.join("\n");
}
