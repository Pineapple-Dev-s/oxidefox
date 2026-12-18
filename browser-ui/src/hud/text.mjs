// @ts-check
/**
 * text.mjs — cutting text for display without breaking a character.
 */

/**
 * `text` cut to at most `max` characters, the last one an ellipsis, by
 * code point: `slice` on UTF-16 could keep half of an emoji (a lone
 * surrogate shows as a replacement box in a tooltip or a list).
 * @param {unknown} text
 * @param {number} max at least 1
 * @returns {string}
 */
export function clipText(text, max) {
  const s = String(text ?? "");
  if (s.length <= max) return s;
  const chars = Array.from(s);
  if (chars.length <= max) return s;
  return `${chars.slice(0, Math.max(0, max - 1)).join("")}…`;
}
