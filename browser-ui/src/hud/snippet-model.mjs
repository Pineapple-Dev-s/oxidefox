// @ts-check
/**
 * snippet-model.mjs
 *
 * Per-site code snippets (command bar › *Snippets for This Site*, page
 * `pages/snippets.html`): small pieces of CSS or JavaScript you write for a
 * site, run when you ask or, if you tick *Run on every visit*, each time a
 * page of that site loads. Kept in the extension's storage on this
 * computer; never shared, never fetched from anywhere.
 *
 * Pure rules: which sites a pattern covers, which snippets apply to a page,
 * and how the list is kept.
 */

/** `storage.local` key: `Snippet[]`. */
export const SNIPPETS_KEY = "oxidefox:snippets";
/** Snippets kept at most. */
export const MAX_SNIPPETS = 100;
/** Characters of code per snippet at most. */
export const MAX_CODE = 100_000;
/** Snippet kinds. */
export const KINDS = Object.freeze(["css", "js"]);

/**
 * A site pattern, cleaned: `example.com` (that host and its subdomains),
 * `*.example.com` (the same), `localhost:3000`, or `*` (every site). Paths,
 * schemes and spaces are dropped; `null` when it is not a site.
 * @param {string} pattern
 * @returns {string | null}
 */
export function cleanPattern(pattern) {
  let p = String(pattern ?? "")
    .trim()
    .toLowerCase();
  if (p === "*") return "*";
  p = p.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/[/?#].*$/, "").replace(/^\*\./, "");
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/.test(p) || p.startsWith(".") || p.endsWith(".") || p.includes("..")) return null;
  return p;
}

/**
 * Whether `pattern` covers the page at `url` (http and https pages only).
 * @param {string} pattern a cleaned pattern
 * @param {string} url
 */
export function siteMatches(pattern, url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  if (pattern === "*") return true;
  const [host, port] = String(pattern).split(":");
  if (port && u.port !== port) return false;
  const h = u.hostname.toLowerCase();
  return h === host || h.endsWith(`.${host}`);
}

/**
 * A snippet from user input, checked; `{ error }` when it cannot be kept.
 * @param {{ id?: string, name?: string, site?: string, kind?: string, code?: string, auto?: boolean }} input
 * @param {() => string} [makeId]
 * @returns {{ id: string, name: string, site: string, kind: "css" | "js", code: string, auto: boolean } | { error: string }}
 */
export function makeSnippet(input, makeId = () => Math.random().toString(36).slice(2, 10)) {
  const site = cleanPattern(input?.site);
  if (!site) return { error: "The site must be a host such as example.com, *.example.com, localhost:3000 or *" };
  /** @type {"css" | "js" | null} */
  const kind = input?.kind === "css" || input?.kind === "js" ? input.kind : null;
  if (!kind) return { error: "The kind must be CSS or JavaScript" };
  const code = String(input?.code ?? "");
  if (!code.trim()) return { error: "The snippet is empty" };
  if (code.length > MAX_CODE) return { error: "The snippet is longer than 100,000 characters" };
  const name =
    String(input?.name ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80) || `${kind.toUpperCase()} · ${site}`;
  return { id: String(input?.id || makeId()), name, site, kind, code, auto: input?.auto === true };
}

/**
 * The stored list, keeping only well-formed snippets.
 * @param {unknown} stored
 */
export function snippetList(stored) {
  return (Array.isArray(stored) ? stored : []).filter((s) => s && typeof s.id === "string" && typeof s.code === "string" && KINDS.includes(s.kind) && cleanPattern(s.site) === s.site);
}

/**
 * The snippets that apply to `url`; `autoOnly` keeps those that run on
 * every visit.
 * @param {unknown} stored
 * @param {string} url
 * @param {{ autoOnly?: boolean }} [options]
 */
export function snippetsFor(stored, url, { autoOnly = false } = {}) {
  return snippetList(stored).filter((s) => siteMatches(s.site, url) && (!autoOnly || s.auto));
}

/**
 * The list with `snippet` saved (replacing the one with its id, else first),
 * or `{ error }` when the list is full.
 * @param {unknown} stored
 * @param {{ id: string }} snippet
 */
export function saveSnippet(stored, snippet) {
  const list = snippetList(stored);
  const at = list.findIndex((s) => s.id === snippet.id);
  if (at >= 0) return list.map((s, i) => (i === at ? snippet : s));
  if (list.length >= MAX_SNIPPETS) return { error: `At most ${MAX_SNIPPETS} snippets` };
  return [snippet, ...list];
}

/**
 * The list without the snippet `id`.
 * @param {unknown} stored
 * @param {string} id
 */
export function removeSnippet(stored, id) {
  return snippetList(stored).filter((s) => s.id !== id);
}

/**
 * The code a JavaScript snippet runs as: in its own function, so its
 * variables stay its own, with an error reported to the page's console
 * instead of stopping other snippets.
 * @param {{ name: string, code: string }} snippet
 */
export function wrapScript(snippet) {
  return `(() => {\ntry {\n${snippet.code}\n} catch (error) {\nconsole.error(${JSON.stringify(`[OxideFox snippet] ${snippet.name}:`)}, error);\n}\n})();`;
}

/** Texts of the snippets page and panel. */
export const SNIPPET_STRINGS = Object.freeze({
  en: Object.freeze({
    title: "Snippets",
    subtitle: "CSS or JavaScript you write for a site, run when you ask or on every visit. Kept in this browser only; no site can add one.",
    list: "Your snippets",
    none: "No snippet yet.",
    editor: "Snippet",
    name: "Name",
    site: "Site (example.com, *.example.com, localhost:3000, or * for every site)",
    kind: "Kind",
    code: "Code",
    auto: "Run on every visit",
    save: "Save",
    fresh: "New snippet",
    edit: "Edit",
    remove: "Delete",
    saved: "Saved.",
    warning: "A JavaScript snippet can read and change the pages of its site, like an extension. Only paste code you understand.",
    every: "every visit",
  }),
  fr: Object.freeze({
    title: "Extraits de code",
    subtitle: "Du CSS ou du JavaScript que vous écrivez pour un site, lancé à la demande ou à chaque visite. Gardé dans ce navigateur uniquement ; aucun site ne peut en ajouter.",
    list: "Vos extraits",
    none: "Aucun extrait pour l'instant.",
    editor: "Extrait",
    name: "Nom",
    site: "Site (example.com, *.example.com, localhost:3000, ou * pour tous les sites)",
    kind: "Type",
    code: "Code",
    auto: "Lancer à chaque visite",
    save: "Enregistrer",
    fresh: "Nouvel extrait",
    edit: "Modifier",
    remove: "Supprimer",
    saved: "Enregistré.",
    warning: "Un extrait JavaScript peut lire et modifier les pages de son site, comme une extension. Ne collez que du code que vous comprenez.",
    every: "à chaque visite",
  }),
});
