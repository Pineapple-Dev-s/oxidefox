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

import { clipText } from "./text.mjs";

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
 *
 * Walked with an explicit stack, not recursion: a file nested 20,000 levels
 * deep (which `JSON.parse` accepts) overflowed the call stack, and every
 * level copied the path so far. A path is now a linked list, made into text
 * only for the changes that are kept.
 * @param {unknown} before
 * @param {unknown} after
 * @param {{ max?: number }} [options]
 * @returns {{ changes: { path: string, kind: "added" | "removed" | "changed", before?: unknown, after?: unknown }[], total: number, counts: { added: number, removed: number, changed: number } }}
 */
export function diffJson(before, after, { max = MAX_CHANGES } = {}) {
  /** @typedef {{ up: At, part: string | number | { id: unknown } } | null} At */
  /** @type {{ path: string, kind: "added" | "removed" | "changed", before?: unknown, after?: unknown }[]} */
  const changes = [];
  let total = 0;
  // Of every difference, also those past `max` (the summary said "5000
  // differences: 1200 added, 800 removed" when the kinds of the 2000 shown
  // were counted against the total).
  const counts = { added: 0, removed: 0, changed: 0 };
  /** @param {At} at */
  const pathOf = (at) => {
    const parts = [];
    for (let n = at; n; n = n.up) parts.push(n.part);
    return pathString(parts.reverse());
  };
  /** @typedef {{ walk: true, a: any, b: any, at: At } | { walk: false, kind: "added" | "removed" | "changed", at: At, before?: unknown, after?: unknown }} Task */
  /** @type {Task[]} */
  const stack = [{ walk: true, a: before, b: after, at: null }];
  while (stack.length) {
    const task = /** @type {Task} */ (stack.pop());
    if (task.walk === false) {
      total += 1;
      counts[task.kind] += 1;
      if (changes.length < max) {
        const { kind, at, ...values } = task;
        changes.push({ path: pathOf(at), kind, ...("before" in values ? { before: values.before } : {}), ...("after" in values ? { after: values.after } : {}) });
      }
      continue;
    }
    const { a, b, at } = task;
    const ka = kindOf(a);
    const kb = kindOf(b);
    if (ka !== kb || (ka !== "object" && ka !== "array")) {
      if (!Object.is(a, b)) stack.push({ walk: false, kind: "changed", at, before: a, after: b });
      continue;
    }
    /** @type {Task[]} in order; pushed reversed so the first comes out first */
    const next = [];
    /** @param {string | number | { id: unknown }} part */
    const child = (part) => ({ up: at, part });
    if (ka === "array") {
      if (byId(a) && byId(b)) {
        const left = new Map(a.map((x) => [x.id, x]));
        const right = new Map(b.map((x) => [x.id, x]));
        for (const [id, x] of left) {
          if (right.has(id)) next.push({ walk: true, a: x, b: right.get(id), at: child({ id }) });
          else next.push({ walk: false, kind: "removed", at: child({ id }), before: x });
        }
        for (const [id, x] of right) if (!left.has(id)) next.push({ walk: false, kind: "added", at: child({ id }), after: x });
      } else {
        const shared = Math.min(a.length, b.length);
        for (let i = 0; i < shared; i++) next.push({ walk: true, a: a[i], b: b[i], at: child(i) });
        for (let i = shared; i < a.length; i++) next.push({ walk: false, kind: "removed", at: child(i), before: a[i] });
        for (let i = shared; i < b.length; i++) next.push({ walk: false, kind: "added", at: child(i), after: b[i] });
      }
    } else {
      for (const key of Object.keys(a)) {
        if (Object.hasOwn(b, key)) next.push({ walk: true, a: a[key], b: b[key], at: child(key) });
        else next.push({ walk: false, kind: "removed", at: child(key), before: a[key] });
      }
      for (const key of Object.keys(b)) if (!Object.hasOwn(a, key)) next.push({ walk: false, kind: "added", at: child(key), after: b[key] });
    }
    for (let i = next.length - 1; i >= 0; i--) stack.push(next[i]);
  }
  return { changes, total, counts };
}

/**
 * The start of `value` as JSON: the same text as `JSON.stringify` for a
 * parsed value, stopped once it is longer than `limit` characters, so a
 * removed 50 MB branch is not written out in full to show 160 characters
 * (nor overflows the stack when it is deeply nested).
 * @param {unknown} value
 * @param {number} limit
 * @returns {string}
 */
export function jsonStart(value, limit) {
  let out = "";
  /** @param {string} text @returns {boolean} whether there is room for more */
  const emit = (text) => {
    out += text;
    return out.length <= limit;
  };
  /** @param {unknown} v @returns {boolean} */
  const go = (v) => {
    if (typeof v === "string") return emit(JSON.stringify(v.length > limit ? v.slice(0, limit + 1) : v));
    if (v === null || typeof v !== "object") return emit(JSON.stringify(v) ?? "null");
    if (Array.isArray(v)) {
      if (!emit("[")) return false;
      for (let i = 0; i < v.length; i++) if ((i && !emit(",")) || !go(v[i])) return false;
      return emit("]");
    }
    if (!emit("{")) return false;
    let first = true;
    for (const key in v) {
      if (!Object.hasOwn(v, key)) continue;
      if ((!first && !emit(",")) || !emit(`${JSON.stringify(key)}:`) || !go(/** @type {Record<string, unknown>} */ (v)[key])) return false;
      first = false;
    }
    return emit("}");
  };
  go(value);
  return out;
}

/**
 * A value as short text (JSON, cut at {@link MAX_PREVIEW} characters).
 * @param {unknown} value
 */
export function preview(value) {
  const text = value === undefined ? "" : jsonStart(value, MAX_PREVIEW);
  return clipText(text, MAX_PREVIEW);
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
    tooBig: (name) => `${name} is larger than 20 MB: paste a smaller part of it.`,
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
    tooBig: (name) => `${name} dépasse 20 Mo : collez-en une partie plus petite.`,
  }),
});
