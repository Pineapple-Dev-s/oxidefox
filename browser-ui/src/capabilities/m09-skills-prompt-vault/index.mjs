/**
 * m09 — Skills Prompt Vault.
 *
 * A sub-2 ms Rust-indexed vault for `SKILL.md`, system rules, and reusable UI
 * snippets, opened with `Cmd+Shift+S`.
 *
 * The pure pipeline ({@link lookup}, {@link Vault}, {@link search}) is a
 * byte-for-byte twin of
 * `crates/oxidefox-daemon/src/capabilities/m09_skills_prompt_vault.rs`,
 * checked by `scripts/parity.mjs`. Entry names and tags are tokenized into a
 * character trie; queries rank `exact` > `prefix` > `token` (trie) >
 * `substring` > `fuzzy`. An empty query lists pinned, recent, and recently
 * updated entries, and a miss returns a "did you mean" suggestion.
 *
 * {@link createVault} is the live vault: it measures real lookup latency,
 * swaps in a freshly built index on every write (readers never see a
 * half-built trie), tracks pins and recent entries, inserts snippets as plain
 * text, and installs the `Cmd+Shift+S` / `Ctrl+Shift+S` shortcut. Vault
 * contents stay local: persistence is opt-in through a `Storage` you pass.
 */

import { roundTo } from "../../core/color.mjs";

/** Lookup budget in milliseconds. */
export const BUDGET_MS = 2;
/** At most this many user entries are accepted per call. */
export const MAX_ENTRIES = 5000;
/** Names longer than this are rejected. */
export const MAX_NAME = 200;
/** Bodies longer than this (in characters) are truncated. */
export const MAX_BODY = 65536;
/** At most this many tags are kept per entry. */
export const MAX_TAGS = 16;
/** Default result count. */
export const DEFAULT_LIMIT = 8;
/** Maximum result count. */
export const MAX_LIMIT = 50;

const KINDS = ["skill", "rule", "snippet"];

/** The built-in vault, shared byte-for-byte with the Rust module. */
const BUILTIN_VAULT = Object.freeze([
  {
    "name": "button.md",
    "kind": "snippet",
    "tags": [
      "ui",
      "button",
      "component"
    ],
    "pinned": true,
    "updated": "2024-11-30",
    "body": "# Button\n\nAccessible button with a 44px target and a visible focus ring.\n\n```html\n<button class=\"btn\" type=\"button\">Save changes</button>\n```\n\n```css\n.btn { min-height: 44px; padding: 0 16px; border-radius: 8px; }\n.btn:focus-visible { outline: 2px solid oklch(67% 0.222 37.4); outline-offset: 2px; }\n```"
  },
  {
    "name": "button-group.md",
    "kind": "snippet",
    "tags": [
      "ui",
      "button",
      "toolbar"
    ],
    "updated": "2024-10-02",
    "body": "# Button group\n\nA segmented control: one `role=\"group\"` wrapper with an accessible label and joined borders."
  },
  {
    "name": "icon-button.md",
    "kind": "snippet",
    "tags": [
      "ui",
      "button",
      "icon",
      "a11y"
    ],
    "updated": "2024-11-12",
    "body": "# Icon button\n\nIcon-only buttons need an `aria-label` and a 44px hit area even when the icon is 16px."
  },
  {
    "name": "card.md",
    "kind": "snippet",
    "tags": [
      "ui",
      "layout",
      "surface"
    ],
    "updated": "2024-09-18",
    "body": "# Card\n\nA surface with one heading, body copy, and at most one primary action. Use the surface color, not a shadow, for depth in dark mode."
  },
  {
    "name": "modal-dialog.md",
    "kind": "snippet",
    "tags": [
      "ui",
      "dialog",
      "focus-trap",
      "a11y"
    ],
    "updated": "2024-11-02",
    "body": "# Modal dialog\n\nUse the native `<dialog>` element with `showModal()`. Return focus to the trigger on close and close on Escape."
  },
  {
    "name": "form-field.md",
    "kind": "snippet",
    "tags": [
      "ui",
      "form",
      "input",
      "validation"
    ],
    "updated": "2024-10-21",
    "body": "# Form field\n\nLabel above the input, hint below it, and an error linked with `aria-describedby`. Never use the placeholder as the label."
  },
  {
    "name": "toast.md",
    "kind": "snippet",
    "tags": [
      "ui",
      "feedback",
      "notification"
    ],
    "updated": "2024-08-30",
    "body": "# Toast\n\nPolite live region (`role=\"status\"`), auto-dismiss after 5 s unless hovered or focused, and never for errors that need action."
  },
  {
    "name": "oxidefox-design-system.md",
    "kind": "skill",
    "tags": [
      "design-system",
      "oklch",
      "dark",
      "tokens"
    ],
    "pinned": true,
    "updated": "2024-12-01",
    "body": "---\nname: oxidefox-design-system\ndescription: OxideFox UI tokens.\n---\n\n# SKILL — oxidefox design system\n\nBackground `oklch(14.1% 0.004 285.8)`, foreground `oklch(96.8% 0.003 286.4)`, accent `oklch(67% 0.222 37.4)`. 4px spacing grid, 8px radius."
  },
  {
    "name": "accessibility-audit.md",
    "kind": "skill",
    "tags": [
      "a11y",
      "wcag",
      "contrast",
      "audit"
    ],
    "updated": "2024-11-20",
    "body": "# SKILL — accessibility audit\n\nCheck WCAG 2.2 AA: 4.5:1 text contrast, 24px minimum targets, visible focus, labelled controls, and no keyboard traps."
  },
  {
    "name": "react-component.md",
    "kind": "skill",
    "tags": [
      "react",
      "component",
      "typescript"
    ],
    "updated": "2024-10-11",
    "body": "# SKILL — React component\n\nFunction components with typed props, no default exports, colocated tests, and styles from design tokens only."
  },
  {
    "name": "tailwind-to-oklch.md",
    "kind": "skill",
    "tags": [
      "tailwind",
      "oklch",
      "color",
      "migration"
    ],
    "updated": "2024-09-05",
    "body": "# SKILL — Tailwind to OKLCH\n\nReplace hex palette entries with OKLCH equivalents and keep a hex fallback only for tooling."
  },
  {
    "name": "no-placeholder-copy.md",
    "kind": "rule",
    "tags": [
      "copy",
      "anti-slop",
      "content"
    ],
    "updated": "2024-11-25",
    "body": "# Rule — no placeholder copy\n\nNever ship lorem ipsum, \"Click here\", or \"Coming soon\". Write the real sentence or leave the slot out."
  },
  {
    "name": "oklch-only-colors.md",
    "kind": "rule",
    "tags": [
      "color",
      "oklch",
      "design-system"
    ],
    "pinned": true,
    "updated": "2024-11-28",
    "body": "# Rule — OKLCH only\n\nEvery color in source CSS is written as `oklch(L% C H)`. Hex appears only in generated tooling output."
  },
  {
    "name": "focus-visible.md",
    "kind": "rule",
    "tags": [
      "a11y",
      "focus",
      "keyboard"
    ],
    "updated": "2024-10-30",
    "body": "# Rule — focus visible\n\nNever remove outlines without a `:focus-visible` replacement of at least 2px with 3:1 contrast."
  },
  {
    "name": "spacing-scale.md",
    "kind": "rule",
    "tags": [
      "layout",
      "spacing",
      "tokens"
    ],
    "updated": "2024-09-27",
    "body": "# Rule — spacing scale\n\nUse only 4, 8, 12, 16, 24, 32, 48, and 64px. Odd values need a comment explaining why."
  },
  {
    "name": "commit-messages.md",
    "kind": "rule",
    "tags": [
      "git",
      "workflow"
    ],
    "updated": "2024-08-12",
    "body": "# Rule — commit messages\n\nConventional commits: `type(scope): summary` in the imperative, at most 72 characters."
  }
]);

// --- Helpers mirroring the Rust ASCII semantics --------------------------------

const isWs = (c) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\u000b" || c === "\f";
const asciiLower = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
const charCount = (s) => [...s].length;

function squash(s) {
  const words = [];
  let cur = "";
  for (const c of s) {
    if (isWs(c)) {
      if (cur) words.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  if (cur) words.push(cur);
  return words.join(" ");
}

/** Compare strings by Unicode code points (Rust `str` order). */
function cmpStr(a, b) {
  if (a === b) return 0;
  const x = [...a];
  const y = [...b];
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i += 1) {
    const d = x[i].codePointAt(0) - y[i].codePointAt(0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return x.length === y.length ? 0 : x.length < y.length ? -1 : 1;
}

function field(value, key) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;
}
const finite = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v) => (typeof v === "string" ? v : undefined);
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** Args-style lookup: nested `params` first, then the top level; `null` is absent. */
function arg(params, key) {
  const nested = field(params, "params");
  const fromNested = field(nested, key);
  const v = fromNested !== undefined && fromNested !== null ? fromNested : field(params, key);
  return v === null ? undefined : v;
}
const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);

/**
 * Lower-case and whitespace-normalize a string (ASCII rules only).
 * @param {string} s
 * @returns {string}
 */
export function normalize(s) {
  return asciiLower(squash(s));
}

const isSeparator = (c) => c.codePointAt(0) < 128 && !/[A-Za-z0-9]/.test(c);

/**
 * Split into lower-case tokens with their starting code-point offsets. ASCII
 * punctuation separates tokens, so characters such as `*`, `(`, or `\` are
 * inert rather than special.
 * @param {string} s
 * @returns {[string, number][]}
 */
export function tokensWithOffsets(s) {
  const out = [];
  let cur = "";
  let start = 0;
  let i = 0;
  for (const c of s) {
    if (isSeparator(c)) {
      if (cur) out.push([cur, start]);
      cur = "";
    } else {
      if (!cur) start = i;
      cur += asciiLower(c);
    }
    i += 1;
  }
  if (cur) out.push([cur, start]);
  return out;
}

/**
 * Lower-case tokens of a string.
 * @param {string} s
 * @returns {string[]}
 */
export function tokens(s) {
  return tokensWithOffsets(s).map(([t]) => t);
}

const stem = (nameLower) => (nameLower.endsWith(".md") ? nameLower.slice(0, -3) : nameLower);

/**
 * Optimal-string-alignment edit distance over code points. With `max`,
 * stops as soon as the distance must exceed it and returns `max + 1` (a
 * length gap above `max` alone proves it).
 * @param {string} a
 * @param {string} b
 * @param {number} [max]
 * @returns {number}
 */
export function editDistance(a, b, max = Infinity) {
  const x = [...a];
  const y = [...b];
  if (Math.abs(x.length - y.length) > max) return max + 1;
  // Three rolling rows (the transposition looks two rows back).
  let older = new Array(y.length + 1).fill(0);
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  let cur = new Array(y.length + 1).fill(0);
  for (let i = 1; i <= x.length; i += 1) {
    cur[0] = i;
    let rowMin = i;
    for (let j = 1; j <= y.length; j += 1) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      let best = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) best = Math.min(best, older[j - 2] + 1);
      cur[j] = best;
      if (best < rowMin) rowMin = best;
    }
    if (rowMin > max) return max + 1;
    [older, prev, cur] = [prev, cur, older];
  }
  return prev[y.length];
}

// --- Entries ---------------------------------------------------------------------

/**
 * A vault entry.
 * @typedef {{ name: string, kind: "skill" | "rule" | "snippet", tags: string[], body: string, pinned: boolean, updated: string }} Entry
 */

/**
 * Validate a raw entry (or an `m02` result carrying `vaultEntry`).
 * @param {unknown} input
 * @returns {{ ok: true, entry: Entry, warnings: string[] } | { ok: false, reason: string }}
 */
export function entryFromJson(input) {
  const inner = field(input, "vaultEntry");
  const raw = isObject(inner) ? inner : input;
  if (!isObject(raw)) return { ok: false, reason: "it is not an object" };
  const text = (k) => str(field(raw, k));
  const name = squash(text("name") ?? "");
  if (!name) return { ok: false, reason: "it has no name" };
  if (charCount(name) > MAX_NAME) return { ok: false, reason: `its name is longer than ${MAX_NAME} characters` };
  const kind = text("kind") === undefined ? "" : normalize(text("kind"));
  if (!KINDS.includes(kind)) return { ok: false, reason: `kind "${kind}" is not one of skill, rule, snippet` };
  const warnings = [];
  let tags = [];
  for (const t of strings(field(raw, "tags"))) {
    const n = normalize(t);
    if (n && !tags.includes(n)) tags.push(n);
  }
  if (tags.length > MAX_TAGS) {
    warnings.push(`"${name}" keeps only its first ${MAX_TAGS} tags.`);
    tags = tags.slice(0, MAX_TAGS);
  }
  let body = text("body") ?? "";
  if (charCount(body) > MAX_BODY) {
    body = [...body].slice(0, MAX_BODY).join("");
    warnings.push(`The body of "${name}" was truncated to ${MAX_BODY} characters.`);
  }
  const pinned = field(raw, "pinned");
  return {
    ok: true,
    entry: { name, kind, tags, body, pinned: typeof pinned === "boolean" ? pinned : false, updated: text("updated") ?? "" },
    warnings,
  };
}

/**
 * The built-in vault entries (fresh copies).
 * @returns {Entry[]}
 */
export function builtinEntries() {
  return BUILTIN_VAULT.map(entryFromJson)
    .filter((r) => r.ok)
    .map((r) => r.entry);
}

// --- Trie index ------------------------------------------------------------------

/** A character trie over entry tokens; each node remembers the entries owning a token ending there. */
export class Trie {
  constructor() {
    /** @type {{ children: Map<string, number>, owners: Set<number> }[]} */
    this.nodes = [{ children: new Map(), owners: new Set() }];
    this.words = 0;
  }

  /**
   * Index every entry's name and tag tokens.
   * @param {Entry[]} entries
   * @returns {Trie}
   */
  static build(entries) {
    const trie = new Trie();
    entries.forEach((e, id) => {
      for (const t of tokens(e.name)) trie.insert(t, id);
      for (const tag of e.tags) for (const t of tokens(tag)) trie.insert(t, id);
    });
    return trie;
  }

  /** @param {string} token @param {number} id */
  insert(token, id) {
    let at = 0;
    for (const c of token) {
      let next = this.nodes[at].children.get(c);
      if (next === undefined) {
        this.nodes.push({ children: new Map(), owners: new Set() });
        next = this.nodes.length - 1;
        this.nodes[at].children.set(c, next);
      }
      at = next;
    }
    if (this.nodes[at].owners.size === 0) this.words += 1;
    this.nodes[at].owners.add(id);
  }

  /**
   * Entries owning a token that starts with `prefix`, plus nodes visited.
   * @param {string} prefix
   * @returns {[Set<number>, number]}
   */
  prefix(prefix) {
    let at = 0;
    let visited = 1;
    for (const c of prefix) {
      const next = this.nodes[at].children.get(c);
      if (next === undefined) return [new Set(), visited];
      at = next;
      visited += 1;
    }
    const out = new Set();
    const stack = [at];
    while (stack.length) {
      const n = stack.pop();
      visited += 1;
      for (const id of this.nodes[n].owners) out.add(id);
      for (const child of this.nodes[n].children.values()) stack.push(child);
    }
    return [out, visited];
  }
}

/** An indexed vault. Later entries replace earlier ones with the same name (case-insensitive) in place. */
export class Vault {
  /** @param {Entry[]} entries */
  constructor(entries = []) {
    const merged = [];
    for (const e of entries) {
      const key = asciiLower(e.name);
      const i = merged.findIndex((m) => asciiLower(m.name) === key);
      if (i >= 0) merged[i] = e;
      else merged.push(e);
    }
    this.entries = merged;
    this.trie = Trie.build(merged);
    // Lower-case names and their tokens, computed once (every search reads
    // them for every entry).
    this.names = merged.map((e) => asciiLower(e.name));
    this.nameTokens = merged.map((e) => tokensWithOffsets(e.name));
  }
}

// --- Ranking ---------------------------------------------------------------------

/**
 * Greedy fuzzy match: query characters in order.
 * @param {string} query
 * @param {string} candidate
 * @returns {[number, number[]] | null} the score and matched code-point positions
 */
export function fuzzyMatch(query, candidate) {
  const q = [...query].filter((c) => !isWs(c));
  if (!q.length) return null;
  const cand = [...candidate];
  const positions = [];
  let score = 0;
  let j = 0;
  let last = null;
  for (let i = 0; i < cand.length; i += 1) {
    if (j === q.length) break;
    if (cand[i] !== q[j]) continue;
    score += 1;
    if (i > 0 && last === i - 1) score += 4;
    if (i === 0 || isSeparator(cand[i - 1])) score += 3;
    if (last !== null) score -= Math.min(i - last - 1, 4);
    positions.push(i);
    last = i;
    j += 1;
  }
  return j === q.length ? [score, positions] : null;
}

function spans(positions) {
  const out = [];
  for (const p of positions) {
    const lastSpan = out[out.length - 1];
    if (lastSpan && lastSpan[1] === p) lastSpan[1] = p + 1;
    else out.push([p, p + 1]);
  }
  return out;
}

function mergeSpans(list) {
  const sorted = [...list].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [];
  for (const [a, b] of sorted) {
    const lastSpan = out[out.length - 1];
    if (lastSpan && a <= lastSpan[1]) lastSpan[1] = Math.max(lastSpan[1], b);
    else out.push([a, b]);
  }
  return out;
}

function clip(text) {
  const chars = [...text];
  return chars.length > 80 ? `${chars.slice(0, 79).join("")}…` : text;
}

/**
 * The first prose line of a body (frontmatter, headings, and code fences
 * skipped; the first heading is the fallback), at most 80 characters.
 * @param {string} body
 * @returns {string}
 */
export function preview(body) {
  const lines = body.split("\n");
  const bare = (l) => l.replace(/\r+$/, "");
  let i = 0;
  if (bare(lines[0]) === "---") {
    i = 1;
    while (i < lines.length && bare(lines[i]) !== "---") i += 1;
    i += 1;
  }
  let heading = null;
  for (const line of lines.slice(i)) {
    const text = squash(line);
    if (!text || text.startsWith("```")) continue;
    if (text.startsWith("#")) {
      if (heading === null) heading = squash(text.replace(/^#+/, ""));
      continue;
    }
    return clip(text);
  }
  return clip(heading ?? "");
}

function rankEntry(e, id, q, qtokens, tokenHits, nameL, nameTokens) {
  const qlen = charCount(q);
  const nlen = charCount(nameL);
  const hit = (tier, score, label, highlights) => ({ id, tier, score, label, highlights });
  if (stem(nameL) === q || nameL === q) return hit(4, 0, "exact", [[0, qlen]]);
  if (nameL.startsWith(q)) return hit(3, -nlen, "prefix", [[0, qlen]]);
  if (tokenHits.has(id)) {
    let inName = 0;
    const marks = [];
    for (const qt of qtokens) {
      const found = nameTokens.find(([t]) => t.startsWith(qt));
      if (found) {
        inName += 1;
        marks.push([found[1], found[1] + charCount(qt)]);
      }
    }
    return hit(2, inName * 100 - nlen, "token", mergeSpans(marks));
  }
  const idx = nameL.indexOf(q);
  if (idx >= 0) {
    const start = charCount(nameL.slice(0, idx));
    return hit(1, -start * 10 - nlen, "substring", [[start, start + qlen]]);
  }
  if (e.tags.some((t) => t.includes(q))) return hit(1, -1000 - nlen, "substring", []);
  if (qlen >= 2) {
    const fuzzy = fuzzyMatch(q, nameL);
    if (fuzzy) return hit(0, fuzzy[0], "fuzzy", spans(fuzzy[1]));
  }
  return null;
}

function kindFilter(q) {
  for (const k of KINDS) {
    if (q.startsWith(`${k}:`)) return [k, squash(q.slice(k.length + 1))];
  }
  return [null, q];
}

function isPinned(e, query) {
  const key = asciiLower(e.name);
  const listed = (list) => list.some((n) => asciiLower(n) === key);
  return (e.pinned || listed(query.pinned)) && !listed(query.unpinned);
}

/**
 * Query options.
 * @typedef {{ text: string, kind?: string | null, limit?: number, pinned?: string[], unpinned?: string[], recent?: string[] }} Query
 */

/**
 * Run a query against an indexed vault.
 * @param {Vault} vault
 * @param {Query} options
 * @param {string[]} [warnings]
 * @returns {object} `{ latencyMs, budgetMs, entries, index, query, filter, entry, results, total, truncated, suggestion, message, kinds, trie, warnings }`
 */
export function search(vault, options, warnings = []) {
  const query = {
    text: options.text ?? "",
    kind: options.kind ?? null,
    limit: options.limit ?? DEFAULT_LIMIT,
    pinned: options.pinned ?? [],
    unpinned: options.unpinned ?? [],
    recent: options.recent ?? [],
  };
  const [prefixKind, q] = kindFilter(normalize(query.text));
  const kind = prefixKind ?? query.kind;
  const limit = Math.min(Math.max(query.limit, 1), MAX_LIMIT);
  const { entries } = vault;
  const names = vault.names ?? entries.map((e) => asciiLower(e.name));
  const nameTokens = vault.nameTokens ?? entries.map((e) => tokensWithOffsets(e.name));
  const inKind = (e) => kind === null || e.kind === kind;
  let visited = 0;
  let scanned = 0;
  let ordered = [];
  let suggestion = null;
  let message = null;

  if (!q) {
    const seen = new Set();
    entries.forEach((e, id) => {
      scanned += 1;
      if (inKind(e) && isPinned(e, query) && !seen.has(id)) {
        seen.add(id);
        ordered.push([id, "pinned", 0, []]);
      }
    });
    for (const name of query.recent) {
      const key = asciiLower(name);
      const id = names.indexOf(key);
      if (id >= 0 && inKind(entries[id]) && !seen.has(id)) {
        seen.add(id);
        ordered.push([id, "recent", 0, []]);
      }
    }
    const latest = entries.map((_, id) => id).filter((id) => inKind(entries[id]) && !seen.has(id));
    latest.sort(
      (a, b) =>
        cmpStr(entries[b].updated, entries[a].updated) ||
        cmpStr(names[a], names[b]) ||
        a - b,
    );
    for (const id of latest) ordered.push([id, "latest", 0, []]);
  } else {
    const qtokens = tokens(q);
    let tokenHits = null;
    for (const qt of qtokens) {
      const [ids, v] = vault.trie.prefix(qt);
      visited += v;
      tokenHits = tokenHits === null ? ids : new Set([...tokenHits].filter((id) => ids.has(id)));
    }
    tokenHits ??= new Set();
    const hits = [];
    entries.forEach((e, id) => {
      if (!inKind(e)) return;
      scanned += 1;
      const h = rankEntry(e, id, q, qtokens, tokenHits, names[id], nameTokens[id]);
      if (h) hits.push([h, isPinned(e, query), names[id]]);
    });
    hits.sort(
      ([a, pa, na], [b, pb, nb]) =>
        b.tier - a.tier || b.score - a.score || Number(pb) - Number(pa) || cmpStr(na, nb) || a.id - b.id,
    );
    ordered = hits.map(([h]) => [h.id, h.label, h.score, h.highlights]);
    if (!ordered.length) {
      const qlen = charCount(q);
      let best = null;
      const tried = new Set();
      const consider = (cand) => {
        if (tried.has(cand)) return;
        tried.add(cand);
        const d = editDistance(q, cand, 2);
        if (d <= 2 && d < qlen && (best === null || d < best[0])) best = [d, cand];
      };
      entries.forEach((e, id) => {
        if (!inKind(e)) return;
        consider(stem(names[id]));
        for (const [t] of nameTokens[id]) consider(t);
        for (const tag of e.tags) consider(tag);
      });
      message = best
        ? `No entries match "${q}". Did you mean "${best[1]}"?`
        : `No entries match "${q}". Try a shorter query or filter by kind (skill:, rule:, snippet:).`;
      suggestion = best ? best[1] : null;
    }
  }

  const total = ordered.length;
  ordered = ordered.slice(0, limit);
  const results = ordered.map(([id, label, score, highlights]) => {
    const e = entries[id];
    return {
      name: e.name,
      kind: e.kind,
      tags: [...e.tags],
      pinned: isPinned(e, query),
      match: label,
      score,
      highlights,
      preview: preview(e.body),
    };
  });
  const top = ordered[0];
  const entry = top
    ? (() => {
        const e = entries[top[0]];
        return {
          name: e.name,
          kind: e.kind,
          tags: [...e.tags],
          body: e.body,
          pinned: isPinned(e, query),
          updated: e.updated,
          match: top[1],
        };
      })()
    : null;
  const kinds = {};
  for (const k of KINDS) kinds[k] = entries.filter((e) => e.kind === k).length;
  const latency = roundTo(0.05 + visited * 0.0002 + scanned * 0.0004, 3);
  const allWarnings = [...warnings];
  if (latency >= BUDGET_MS) {
    allWarnings.push(`Estimated lookup cost ${latency} ms exceeds the ${BUDGET_MS} ms budget.`);
  }
  return {
    latencyMs: latency,
    budgetMs: BUDGET_MS,
    entries: entries.length,
    index: "rust-trie",
    query: query.text,
    filter: kind,
    entry,
    results,
    total,
    truncated: total > limit,
    suggestion,
    message,
    kinds,
    trie: { nodes: vault.trie.nodes.length, words: vault.trie.words, visited },
    warnings: allWarnings,
  };
}

/**
 * Entry point for `executeSample`: build the vault from the built-in entries
 * plus `entries`, then run `query`.
 *
 * @param {{ query?: string, entries?: object[], builtin?: boolean, kind?: string, limit?: number,
 *   pinned?: string[], unpinned?: string[], recent?: string[] }} [params]
 * @returns {object}
 */
export function lookup(params = {}) {
  const warnings = [];
  const entries = arg(params, "builtin") === false ? [] : builtinEntries();
  const list = arg(params, "entries");
  if (Array.isArray(list)) {
    if (list.length > MAX_ENTRIES) {
      warnings.push(`Only the first ${MAX_ENTRIES} of ${list.length} entries were indexed.`);
    }
    list.slice(0, MAX_ENTRIES).forEach((raw, i) => {
      const r = entryFromJson(raw);
      if (r.ok) {
        warnings.push(...r.warnings);
        entries.push(r.entry);
      } else {
        warnings.push(`Entry #${i} was skipped: ${r.reason}.`);
      }
    });
  }
  const vault = new Vault(entries);
  let kind = str(arg(params, "kind"));
  if (kind !== undefined) {
    kind = normalize(kind);
    if (!KINDS.includes(kind)) {
      warnings.push(`Unknown kind filter "${kind}"; expected skill, rule, or snippet.`);
      kind = null;
    }
  }
  const n = finite(arg(params, "limit"));
  const limit = n === undefined ? DEFAULT_LIMIT : Math.floor(Math.min(Math.max(n, 1), MAX_LIMIT));
  return search(
    vault,
    {
      text: str(arg(params, "query")) ?? "button",
      kind: kind ?? null,
      limit,
      pinned: strings(arg(params, "pinned")),
      unpinned: strings(arg(params, "unpinned")),
      recent: strings(arg(params, "recent")),
    },
    warnings,
  );
}

// --- Live vault ------------------------------------------------------------------

/**
 * Insert text at the caret of an `<input>`, `<textarea>`, or contenteditable
 * element. The snippet is inserted as plain text and never executed.
 * @param {HTMLElement} target
 * @param {string} text
 * @returns {boolean} whether the text was inserted
 */
export function insertText(target, text) {
  if (!target) return false;
  if (typeof target.value === "string") {
    const start = target.selectionStart ?? target.value.length;
    const end = target.selectionEnd ?? start;
    if (typeof target.setRangeText === "function") target.setRangeText(text, start, end, "end");
    else target.value = target.value.slice(0, start) + text + target.value.slice(end);
  } else if (target.isContentEditable && target.ownerDocument) {
    const doc = target.ownerDocument;
    const selection = doc.getSelection?.();
    const node = doc.createTextNode(text);
    if (selection && selection.rangeCount && target.contains(selection.anchorNode)) {
      const range = selection.getRangeAt(0);
      range.deleteContents();
      range.insertNode(node);
    } else {
      target.appendChild(node);
    }
  } else {
    return false;
  }
  target.dispatchEvent?.(new Event("input", { bubbles: true }));
  return true;
}

/**
 * Create a live vault.
 *
 * @param {{
 *   entries?: object[], builtin?: boolean, storage?: Storage | null, storageKey?: string,
 *   now?: () => number, maxRecent?: number,
 * }} [options] `storage` persists user entries, pins, and recents locally
 *   (nothing is ever sent anywhere); `now` defaults to `performance.now`.
 */
export function createVault(options = {}) {
  const storage = options.storage ?? null;
  const storageKey = options.storageKey ?? "oxidefox:m09:vault";
  const now = options.now ?? (() => globalThis.performance?.now?.() ?? Date.now());
  const maxRecent = options.maxRecent ?? 20;
  let user = [];
  let pinned = [];
  let unpinned = [];
  let recent = [];

  if (storage) {
    try {
      const saved = JSON.parse(storage.getItem(storageKey) ?? "null");
      if (saved) {
        user = Array.isArray(saved.entries) ? saved.entries : [];
        pinned = strings(saved.pinned);
        unpinned = strings(saved.unpinned);
        recent = strings(saved.recent);
      }
    } catch {
      /* corrupt storage starts an empty vault */
    }
  }
  for (const raw of options.entries ?? []) {
    const r = entryFromJson(raw);
    if (r.ok) user.push(r.entry);
  }

  const build = () =>
    new Vault([
      ...(options.builtin === false ? [] : builtinEntries()),
      ...user.map(entryFromJson).filter((r) => r.ok).map((r) => r.entry),
    ]);
  // Copy-on-write: writers build a new index, then swap the reference.
  let vault = build();

  const save = () => {
    if (!storage) return;
    try {
      storage.setItem(storageKey, JSON.stringify({ entries: user, pinned, unpinned, recent }));
    } catch {
      /* quota errors must never break the page */
    }
  };
  const write = (fn) => {
    fn();
    vault = build();
    save();
  };
  const same = (a, b) => asciiLower(a) === asciiLower(b);
  const touch = (name) => {
    recent = [name, ...recent.filter((n) => !same(n, name))].slice(0, maxRecent);
    save();
  };

  return {
    /**
     * Search with real latency measurement.
     * @param {string} text
     * @param {{ kind?: string, limit?: number }} [opts]
     */
    search(text, opts = {}) {
      const started = now();
      const out = search(vault, { text, kind: opts.kind ?? null, limit: opts.limit ?? DEFAULT_LIMIT, pinned, unpinned, recent });
      const measured = now() - started;
      return { ...out, measuredMs: roundTo(Math.max(measured, 0), 3), withinBudget: measured < BUDGET_MS };
    },
    /** Add or replace an entry; returns the validation result. */
    add(raw) {
      const r = entryFromJson(raw);
      if (r.ok) write(() => user.push(r.entry));
      return r;
    },
    /** Remove a user entry by name; returns whether it existed. */
    remove(name) {
      const before = user.length;
      write(() => {
        user = user.filter((e) => !same(String(e?.name ?? ""), name));
      });
      return user.length !== before;
    },
    /** Pin an entry. */
    pin(name) {
      write(() => {
        unpinned = unpinned.filter((n) => !same(n, name));
        if (!pinned.some((n) => same(n, name))) pinned.push(name);
      });
    },
    /** Unpin an entry (including built-in pins). */
    unpin(name) {
      write(() => {
        pinned = pinned.filter((n) => !same(n, name));
        if (!unpinned.some((n) => same(n, name))) unpinned.push(name);
      });
    },
    /** Get an entry by name and mark it as recently used. */
    get(name) {
      const e = vault.entries.find((x) => same(x.name, name)) ?? null;
      if (e) touch(e.name);
      return e ? { ...e, tags: [...e.tags] } : null;
    },
    /** Insert an entry's body into a text field as plain text. */
    insertSnippet(target, name) {
      const e = vault.entries.find((x) => same(x.name, name));
      if (!e || !insertText(target, e.body)) return false;
      touch(e.name);
      return true;
    },
    /** Number of indexed entries. */
    get size() {
      return vault.entries.length;
    },
  };
}

/**
 * Install the `Cmd+Shift+S` (macOS) / `Ctrl+Shift+S` shortcut.
 * @param {Document} doc
 * @param {(event: KeyboardEvent) => void} onOpen
 * @returns {() => void} uninstall function
 */
export function installVaultShortcut(doc, onOpen) {
  const onKeyDown = (event) => {
    if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && String(event.key).toLowerCase() === "s") {
      event.preventDefault();
      try {
        onOpen(event);
      } catch {
        /* consumer errors must never break the page */
      }
    }
  };
  doc.addEventListener("keydown", onKeyDown, true);
  return () => doc.removeEventListener("keydown", onKeyDown, true);
}

export default {
  id: "m09",
  name: "Skills Prompt Vault",
  summary: "A sub-2ms Rust-indexed vault for SKILL.md, system rules, and reusable UI snippets.",
  keyboardShortcut: "Cmd+Shift+S",
  targetFiles: [
    "browser-ui/src/capabilities/m09-skills-prompt-vault/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m09_skills_prompt_vault.rs",
    "docs/specs/m09.md",
  ],

  ping() {
    return { id: this.id, name: this.name, ok: true };
  },

  describe() {
    return {
      id: this.id,
      name: this.name,
      summary: this.summary,
      keyboardShortcut: this.keyboardShortcut,
      targetFiles: this.targetFiles,
    };
  },

  executeSample(params = {}) {
    return lookup(params);
  },
};
