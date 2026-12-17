// @ts-check
/**
 * json-diff-model.mjs
 *
 * *Compare JSON* (command bar, page `pages/json-diff.html`): two JSON
 * documents, the differences between them as a list of paths (`$.users[2]
 * .name`), each added, removed or changed, with the values before and
 * after. Arrays of objects that all carry a unique `id` are matched by
 * `id` (a reordered list is not a list of changes); other arrays by index.
 * Everything runs in the page; nothing is sent.
 */

/** Differences listed at most (a summary says how many were left out). */
export const MAX_CHANGES = 2000;
/** Characters of a value shown at most. */
export const MAX_PREVIEW = 160;

/**
 * Parse JSON text, or say where it breaks (line and column, from 1).
 * @param {string} text
 * @returns {{ ok: true, value: unknown } | { ok: false, empty?: true, error: string, line?: number, column?: number }}
 */
export function parseJson(text) {
  const source = String(text ?? "");
  if (!source.trim()) return { ok: false, empty: true, error: "empty" };
  try {
    return { ok: true, value: JSON.parse(source) };
  } catch (err) {
    const message = String(err?.message ?? err);
    const lineCol = /line (\d+) column (\d+)/.exec(message);
    if (lineCol) return { ok: false, error: message, line: Number(lineCol[1]), column: Number(lineCol[2]) };
    const position = /position (\d+)/.exec(message);
    if (position) {
      const before = source.slice(0, Number(position[1]));
      const lines = before.split("\n");
      return { ok: false, error: message, line: lines.length, column: lines.at(-1).length + 1 };
    }
    return { ok: false, error: message };
  }
}

/**
 * A path as text: `$`, `$.name`, `$["two words"]`, `$.list[3]`, `$.list[id=7]`.
 * @param {(string | number | { id: unknown })[]} parts
 */
export function pathString(parts) {
  let out = "$";
  for (const p of parts) {
    if (typeof p === "number") out += `[${p}]`;
    else if (p && typeof p === "object") out += `[id=${JSON.stringify(p.id)}]`;
    else if (/^[A-Za-z_$][\w$]*$/.test(String(p))) out += `.${p}`;
    else out += `[${JSON.stringify(p)}]`;
  }
  return out;
}

/** The kind of a JSON value: object, array, string, number, boolean or null. */
export function kindOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

/** Whether every item is an object with an `id` (string or number), all different. */
function byId(list) {
  if (!list.length) return false;
  const seen = new Set();
  for (const item of list) {
    if (kindOf(item) !== "object" || !["string", "number"].includes(typeof item.id) || seen.has(item.id)) return false;
    seen.add(item.id);
  }
  return true;
}

/**
 * The differences from `before` to `after`.
 * @param {unknown} before
 * @param {unknown} after
 * @param {{ max?: number }} [options]
 * @returns {{ changes: { path: string, kind: "added" | "removed" | "changed", before?: unknown, after?: unknown }[], total: number }}
 */
export function diffJson(before, after, { max = MAX_CHANGES } = {}) {
  const changes = [];
  let total = 0;
  const push = (change) => {
    total += 1;
    if (changes.length < max) changes.push(change);
  };
  const walk = (a, b, parts) => {
    const ka = kindOf(a);
    const kb = kindOf(b);
    if (ka !== kb || (ka !== "object" && ka !== "array")) {
      if (!Object.is(a, b)) push({ path: pathString(parts), kind: "changed", before: a, after: b });
      return;
    }
    if (ka === "array") {
      if (byId(a) && byId(b)) {
        const left = new Map(a.map((x) => [x.id, x]));
        const right = new Map(b.map((x) => [x.id, x]));
        for (const [id, x] of left) {
          if (right.has(id)) walk(x, right.get(id), [...parts, { id }]);
          else push({ path: pathString([...parts, { id }]), kind: "removed", before: x });
        }
        for (const [id, x] of right) if (!left.has(id)) push({ path: pathString([...parts, { id }]), kind: "added", after: x });
        return;
      }
      const shared = Math.min(a.length, b.length);
      for (let i = 0; i < shared; i++) walk(a[i], b[i], [...parts, i]);
      for (let i = shared; i < a.length; i++) push({ path: pathString([...parts, i]), kind: "removed", before: a[i] });
      for (let i = shared; i < b.length; i++) push({ path: pathString([...parts, i]), kind: "added", after: b[i] });
      return;
    }
    for (const key of Object.keys(a)) {
      if (Object.hasOwn(b, key)) walk(a[key], b[key], [...parts, key]);
      else push({ path: pathString([...parts, key]), kind: "removed", before: a[key] });
    }
    for (const key of Object.keys(b)) if (!Object.hasOwn(a, key)) push({ path: pathString([...parts, key]), kind: "added", after: b[key] });
  };
  walk(before, after, []);
  return { changes, total };
}

/**
 * A value as short text (JSON, cut at {@link MAX_PREVIEW} characters).
 * @param {unknown} value
 */
export function preview(value) {
  const text = value === undefined ? "" : JSON.stringify(value);
  return text.length > MAX_PREVIEW ? `${text.slice(0, MAX_PREVIEW - 1)}…` : text;
}

/**
 * How many of each kind.
 * @param {{ kind: string }[]} changes
 */
export function countKinds(changes) {
  const counts = { added: 0, removed: 0, changed: 0 };
  for (const c of changes) counts[c.kind] += 1;
  return counts;
}

/**
 * The differences as a plain-text report (to copy into a ticket).
 * @param {{ changes: { path: string, kind: string, before?: unknown, after?: unknown }[], total: number }} diff
 */
export function report(diff) {
  const sign = { added: "+", removed: "-", changed: "~" };
  const lines = diff.changes.map((c) => `${sign[c.kind]} ${c.path}${c.kind === "changed" ? `: ${preview(c.before)} → ${preview(c.after)}` : `: ${preview(c.kind === "added" ? c.after : c.before)}`}`);
  if (diff.total > diff.changes.length) lines.push(`… ${diff.total - diff.changes.length} more`);
  return lines.join("\n");
}

/** Texts of the page. */
export const JSON_DIFF_STRINGS = Object.freeze({
  en: Object.freeze({
    title: "Compare JSON",
    subtitle: "Paste or open two JSON documents. The comparison runs in this page; nothing is sent.",
    left: "Before",
    right: "After",
    open: "Open a file…",
    compare: "Compare",
    swap: "Swap",
    copy: "Copy the report",
    copied: "Copied.",
    same: "The two documents are the same.",
    summary: (c, total) => `${total} difference${total === 1 ? "" : "s"}: ${c.added} added, ${c.removed} removed, ${c.changed} changed`,
    more: (n) => `${n} more not shown`,
    empty: "Paste a JSON document here.",
    broken: (where) => `Not valid JSON${where}`,
    at: (line, column) => ` (line ${line}, column ${column})`,
    added: "added",
    removed: "removed",
    changed: "changed",
    ids: "Lists of objects with an id are matched by id.",
  }),
  fr: Object.freeze({
    title: "Comparer du JSON",
    subtitle: "Collez ou ouvrez deux documents JSON. La comparaison se fait dans cette page ; rien n'est envoyé.",
    left: "Avant",
    right: "Après",
    open: "Ouvrir un fichier…",
    compare: "Comparer",
    swap: "Inverser",
    copy: "Copier le rapport",
    copied: "Copié.",
    same: "Les deux documents sont identiques.",
    // French: 0 and 1 take the singular.
    summary: (c, total) => `${total} différence${total > 1 ? "s" : ""} : ${c.added} ajout${c.added > 1 ? "s" : ""}, ${c.removed} suppression${c.removed > 1 ? "s" : ""}, ${c.changed} modification${c.changed > 1 ? "s" : ""}`,
    more: (n) => `${n} de plus, non affichées`,
    empty: "Collez un document JSON ici.",
    broken: (where) => `JSON invalide${where}`,
    at: (line, column) => ` (ligne ${line}, colonne ${column})`,
    added: "ajouté",
    removed: "supprimé",
    changed: "modifié",
    ids: "Les listes d'objets avec un id sont appariées par id.",
  }),
});
