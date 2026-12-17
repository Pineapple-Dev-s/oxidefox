// @ts-check
/**
 * notes-model.mjs — a note of your own on an address.
 *
 * *Note on This Page* (command bar, or the note icon in the address bar)
 * keeps a short text for the page's address, without its query or anchor:
 * a reminder, a code, why you kept the tab. A page with a note shows the
 * icon in the address bar; hovering it shows the note. Notes stay in
 * `storage.local` and are never sent anywhere.
 */

/** The notes' key in `storage.local`: `{ [noteKey]: { text, at } }`. */
export const NOTES_KEY = "oxidefox:page-notes";
/** At most this many notes (the oldest go first). */
export const MAX_NOTES = 500;
/** At most this many characters per note. */
export const MAX_NOTE_LENGTH = 2000;

/**
 * The address a note belongs to: scheme, host and path, without query,
 * anchor or a trailing slash; null for pages that cannot have one.
 * @param {string} url
 * @returns {string | null}
 */
export function noteKey(url) {
  let u;
  try {
    u = new URL(String(url));
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:" && u.protocol !== "file:") return null;
  const path = u.pathname.replace(/\/+$/, "");
  return `${u.protocol}//${u.host.toLowerCase()}${path}`;
}

/**
 * The note on an address, if any.
 * @param {Record<string, { text: string, at: number }> | undefined} notes
 * @param {string} url
 * @returns {string}
 */
export function noteFor(notes, url) {
  const key = noteKey(url);
  return (key && notes?.[key]?.text) || "";
}

/**
 * The notes with this address's note set (or removed, for an empty text),
 * capped in length and number.
 * @param {Record<string, { text: string, at: number }> | undefined} notes
 * @param {string} url
 * @param {string} text
 * @param {number} now
 * @returns {Record<string, { text: string, at: number }>}
 */
export function withNote(notes, url, text, now) {
  const key = noteKey(url);
  const next = { ...(notes ?? {}) };
  if (!key) return next;
  const clean = String(text ?? "").trim().slice(0, MAX_NOTE_LENGTH);
  if (!clean) {
    delete next[key];
    return next;
  }
  next[key] = { text: clean, at: now };
  const keys = Object.keys(next);
  if (keys.length > MAX_NOTES) {
    keys.sort((a, b) => next[a].at - next[b].at);
    for (const old of keys.slice(0, keys.length - MAX_NOTES)) delete next[old];
  }
  return next;
}

/**
 * The page script that asks for the note (the page's own prompt, so it
 * works on any page without the HUD loaded).
 * @param {string} question
 * @param {string} current
 * @returns {string}
 */
export function notePrompt(question, current) {
  return `prompt(${JSON.stringify(question)}, ${JSON.stringify(current)})`;
}
