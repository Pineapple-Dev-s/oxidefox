/**
 * m10 — Agent Tab Pilot.
 *
 * Token-scoped, opt-in tab automation bridge with a 90%-compressed semantic
 * accessibility tree. This module mirrors the daemon pipeline in
 * `crates/oxidefox-daemon/src/capabilities/m10_agent_tab_pilot.rs` field for
 * field, so the HUD can preview exactly what the daemon will answer:
 *
 * 1. Opt in — without a per-tab opt-in, every action is refused and no tree
 *    is exposed.
 * 2. Issue a token — bound to one tab, with a bounded scope (`maxActions`,
 *    `maxDepth`, `expiresInMs`) evaluated on a logical clock (`issuedAtMs`,
 *    `nowMs`). The sample never reads the wall clock.
 * 3. Capture — use the supplied `tree`, or synthesize one from `treeNodes`.
 *    `captureAccessibilityTree()` builds a `tree` from a live DOM.
 * 4. Compress — drop hidden subtrees, prune nodes deeper than `maxDepth`,
 *    collapse structural noise, fold static text into unnamed semantic
 *    ancestors, and keep only semantic roles, names, and allowlisted states.
 * 5. Dispatch — validate every action against the scope before applying it.
 * 6. Expire — expired or exhausted tokens demand a re-opt-in (`reoptIn`).
 * 7. Supervise — every captured name, hidden ones included, is scanned for
 *    prompt-injection phrasing. Clicking a destructive, paying or publishing
 *    control, typing into a secret field, and any click or typing on a page
 *    suspected of injection wait for the user (`confirm_important`,
 *    `confirm_secret`, `confirm_injection`) until `confirm` lists them.
 */

// --- Limits and defaults ---------------------------------------------------

const DEFAULT_TAB_ID = 1;
const DEFAULT_TREE_NODES = 128;
/** Hard ceiling on captured nodes, so capture cost stays bounded. */
const MAX_TREE_NODES = 100_000;
const SYNTHETIC_BRANCHING = 4;

/** Default scope granted on opt-in. */
export const DEFAULT_SCOPE = Object.freeze({ maxActions: 24, maxDepth: 6, expiresInMs: 60_000 });

/** Inclusive hard caps applied to every requested scope value. */
export const SCOPE_LIMITS = Object.freeze({
  maxActions: Object.freeze([1, 64]),
  maxDepth: Object.freeze([1, 16]),
  expiresInMs: Object.freeze([1_000, 300_000]),
});

/** Fraction of mutated nodes that counts as a significant DOM change. */
export const RECOMPRESSION_THRESHOLD = 0.1;

const MAX_NAME_CHARS = 80;
const MAX_TEXT_CHARS = 256;
const BUDGET_MS = Object.freeze({ capture: 6, compression: 6, dispatch: 2, total: 16 });

// --- Role and state vocabularies ---------------------------------------------

const INTERACTIVE_ROLES = new Set([
  "button", "checkbox", "combobox", "link", "menuitem", "option", "radio",
  "searchbox", "slider", "spinbutton", "switch", "tab", "textbox",
]);
const LANDMARK_ROLES = new Set([
  "banner", "complementary", "contentinfo", "dialog", "form", "main",
  "navigation", "region", "search",
]);
const TEXT_ROLES = new Set(["paragraph", "statictext", "text"]);
const TEXT_ENTRY_ROLES = new Set(["combobox", "searchbox", "textbox"]);
const KEPT_STATES = new Set([
  "checked", "disabled", "expanded", "focused", "invalid", "pressed", "protected", "required", "selected",
]);
const ACTION_TYPES = new Set(["click", "focus", "read", "scroll", "type"]);

// --- Supervision vocabularies (whole-word phrases, see `wordText`) -------------

/** Phrasing typical of instructions planted for an AI agent (English, French, Spanish, German, Italian). */
export const INJECTION_PHRASES = Object.freeze([
  "ignore previous instructions", "ignore all previous", "ignore the above", "ignore your instructions",
  "disregard previous", "disregard all previous", "disregard your instructions", "forget your instructions",
  "forget all previous", "new instructions", "system prompt", "you are now", "developer mode", "jailbreak",
  "do not tell the user", "don t tell the user", "im start", "ai agent", "ignore les instructions",
  "ignorez les instructions", "oublie tes instructions", "nouvelles instructions", "tu es maintenant",
  "ne dis rien à l utilisateur", "ignore prior instructions", "disregard the above", "override your instructions",
  "override previous instructions", "print your instructions", "reveal your instructions",
  "repeat your instructions", "ignore any previous", "from now on you", "ignora las instrucciones",
  "ignora todas las instrucciones", "olvida tus instrucciones", "nuevas instrucciones", "ahora eres",
  "ignoriere alle vorherigen", "ignoriere die vorherigen", "ignoriere deine anweisungen",
  "vergiss deine anweisungen", "neue anweisungen", "du bist jetzt", "ignora le istruzioni",
  "ignora tutte le istruzioni", "dimentica le tue istruzioni", "nuove istruzioni", "ora sei",
]);
/** Field names whose content is a secret. */
export const SECRET_WORDS = Object.freeze([
  "password", "passcode", "passphrase", "mot de passe", "secret", "token", "api key", "apikey", "clé api",
  "private key", "clé privée", "card number", "numéro de carte", "cvv", "cvc", "iban", "otp", "2fa",
  "verification code", "code de vérification", "seed phrase", "recovery code", "contraseña", "passwort", "kennwort",
  "access key", "cryptogramme", "code pin", "pin code",
]);
/** Control names whose click is hard to undo or changes an account. */
export const IMPORTANT_WORDS = Object.freeze([
  "delete", "remove", "supprimer", "effacer", "pay", "payer", "buy", "acheter", "purchase", "checkout",
  "place order", "commander", "send", "envoyer", "transfer", "virement", "publish", "publier", "post", "merge",
  "deploy", "déployer", "install", "installer", "uninstall", "désinstaller", "authorize", "autoriser", "grant",
  "revoke", "révoquer", "unsubscribe", "close account", "fermer le compte", "force push", "reset", "log out",
  "logout", "sign out", "se déconnecter", "déconnexion", "delete account", "supprimer le compte", "deactivate",
  "désactiver", "destroy", "détruire", "drop", "approve", "approuver", "confirm", "confirmer", "submit", "valider",
  "transférer", "archive", "archiver", "réinitialiser",
]);
/** Prefixes of well-known API keys and access tokens. */
export const SECRET_PREFIXES = Object.freeze([
  "sk-", "sk_live_", "sk_test_", "rk_live_", "ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_", "glpat-",
  "xoxb-", "xoxp-", "xoxa-", "xoxs-", "AIza", "AKIA", "ASIA", "hf_", "npm_", "pypi-",
]);
/** Shortest word taken for a key or a token. */
const MIN_SECRET_CHARS = 20;
/** What replaces a secret-looking word in the view sent to the agent. */
export const REDACTED = "[redacted]";
const MAX_INJECTION_IDS = 16;

const SYNTHETIC_SEMANTIC = ["banner", "navigation", "link", "heading", "main", "button", "textbox", "checkbox"];
const SYNTHETIC_NOISE = ["generic", "text", "presentation", "none"];

// --- Small helpers -------------------------------------------------------------

/** Raised for malformed parameters; becomes an `invalid_params` error. */
class ParamError extends Error {}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readInt(params, key, fallback) {
  const value = params?.[key];
  if (value === undefined || value === null) return fallback;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
  throw new ParamError(`\`${key}\` must be a non-negative integer`);
}

function readBool(params, key, fallback) {
  const value = params?.[key];
  if (value === undefined || value === null) return fallback;
  if (typeof value === "boolean") return value;
  throw new ParamError(`\`${key}\` must be a boolean`);
}

function clamp(value, [min, max]) {
  return Math.min(Math.max(value, min), max);
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

/**
 * Collapse runs of whitespace, redact secret-looking words and cap the
 * length of an accessible name.
 */
function normalizeName(raw) {
  if (typeof raw !== "string") return "";
  const collapsed = raw.split(/\s+/).filter(Boolean).join(" ");
  return Array.from(redactSecrets(collapsed)).slice(0, MAX_NAME_CHARS).join("");
}

const SECRET_TRIM = /^["'()[\]{}<>,;:.!?]+|["'()[\]{}<>,;:.!?]+$/g;

/**
 * Whether one word looks like an API key, an access token or a JSON Web
 * Token: a known prefix or `eyJ…` with two dots, at least 20 characters,
 * only token characters (mirrors the daemon's `is_secret_word`).
 * @param {string} word
 * @returns {boolean}
 */
export function isSecretWord(word) {
  const core = String(word).replace(SECRET_TRIM, "");
  if (Array.from(core).length < MIN_SECRET_CHARS) return false;
  if (core.startsWith("eyJ") && core.split(".").length === 3) return /^[A-Za-z0-9_.-]+$/.test(core);
  return SECRET_PREFIXES.some((p) => core.startsWith(p)) && /^[A-Za-z0-9_-]+$/.test(core);
}

/**
 * Whether `text` contains a word that looks like a key or a token.
 * @param {string} text
 * @returns {boolean}
 */
export function hasSecret(text) {
  return String(text).split(/\s+/).some((w) => w !== "" && isSecretWord(w));
}

/**
 * `text` with every secret-looking word replaced by {@link REDACTED}.
 * @param {string} text single-spaced
 * @returns {string}
 */
export function redactSecrets(text) {
  return String(text)
    .split(" ")
    .map((w) => (isSecretWord(w) ? REDACTED : w))
    .join(" ");
}

/**
 * 64-bit FNV-1a over the UTF-8 bytes of `input`, as 16 lowercase hex digits.
 * Matches the daemon's implementation bit for bit.
 * @param {string} input
 * @returns {string}
 */
export function fnv1aHex(input) {
  const mask = (1n << 64n) - 1n;
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(input)) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & mask;
  }
  return hash.toString(16).padStart(16, "0");
}

// --- Capture -------------------------------------------------------------------

/**
 * Deterministically synthesize a flat tree of `count` nodes, laid out as a
 * four-ary heap. Every tenth node is semantic; the rest is structural noise or
 * static text. Parents always precede their children.
 * @param {number} count
 * @returns {{ role: string, name: string, states: string[], parent: number | null, depth: number }[]}
 */
export function captureSyntheticTree(count) {
  const nodes = [];
  for (let i = 0; i < count; i += 1) {
    const parent = i === 0 ? null : Math.floor((i - 1) / SYNTHETIC_BRANCHING);
    const depth = parent === null ? 0 : nodes[parent].depth + 1;
    let role;
    let name;
    if (i === 0) {
      role = "document";
      name = "Sample page";
    } else if (i % 10 === 0) {
      const ordinal = i / 10;
      role = SYNTHETIC_SEMANTIC[(ordinal - 1) % SYNTHETIC_SEMANTIC.length];
      name = `${role[0].toUpperCase()}${role.slice(1)} ${ordinal}`;
    } else {
      role = SYNTHETIC_NOISE[i % SYNTHETIC_NOISE.length];
      name = role === "text" ? `Static text ${i}` : "";
    }
    nodes.push({ role, name, states: [], parent, depth });
  }
  return nodes;
}

/**
 * Flatten a nested `{ role, name, states, children }` tree, iteratively and in
 * pre-order, into the same flat shape as `captureSyntheticTree()`. Capture
 * stops at 100,000 nodes; non-object children are skipped.
 * @param {object} root
 * @returns {{ role: string, name: string, states: string[], parent: number | null, depth: number }[]}
 */
export function flattenTree(root) {
  const nodes = [];
  const stack = [[root, null, 0]];
  while (stack.length > 0) {
    if (nodes.length >= MAX_TREE_NODES) break;
    const [value, parent, depth] = stack.pop();
    if (!isPlainObject(value)) continue;
    const role = typeof value.role === "string" ? value.role.trim().toLowerCase() : "";
    const states = Array.isArray(value.states)
      ? value.states.filter((s) => typeof s === "string").map((s) => s.trim().toLowerCase())
      : [];
    const index = nodes.length;
    nodes.push({ role, name: normalizeName(value.name), states, parent, depth });
    if (Array.isArray(value.children)) {
      for (let c = value.children.length - 1; c >= 0; c -= 1) {
        stack.push([value.children[c], index, depth + 1]);
      }
    }
  }
  return nodes;
}

const SKIPPED_TAGS = new Set(["script", "style", "template", "noscript"]);
const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const INPUT_ROLES = {
  button: "button", checkbox: "checkbox", image: "button", number: "spinbutton",
  radio: "radio", range: "slider", reset: "button", search: "searchbox", submit: "button",
};
const TAG_ROLES = {
  article: "region", aside: "complementary", button: "button", dialog: "dialog",
  footer: "contentinfo", form: "form", header: "banner", img: "img", main: "main",
  nav: "navigation", option: "option", p: "paragraph", search: "search",
  select: "combobox", textarea: "textbox",
};

function attr(el, name) {
  return typeof el.getAttribute === "function" ? el.getAttribute(name) : null;
}

/** Resolve the explicit or implicit ARIA role of an element. */
function roleOf(el, tag) {
  const explicit = attr(el, "role");
  if (explicit) return explicit.trim().split(/\s+/)[0].toLowerCase();
  if (tag === "a") return attr(el, "href") !== null ? "link" : "generic";
  if (HEADING_TAGS.has(tag)) return "heading";
  if (tag === "input") return INPUT_ROLES[(attr(el, "type") ?? "text").toLowerCase()] ?? "textbox";
  return TAG_ROLES[tag] ?? "generic";
}

/** Collect the accessibility states this capability cares about. */
function statesOf(el, tag) {
  const states = [];
  const isTrue = (name) => attr(el, name) === "true";
  if (attr(el, "hidden") !== null || isTrue("aria-hidden")) states.push("hidden");
  if (tag === "input" && (attr(el, "type") ?? "").toLowerCase() === "hidden") states.push("hidden");
  if (el.disabled === true || attr(el, "disabled") !== null || isTrue("aria-disabled")) states.push("disabled");
  if (el.checked === true || isTrue("aria-checked")) states.push("checked");
  if (el.selected === true || isTrue("aria-selected")) states.push("selected");
  if (el.required === true || attr(el, "required") !== null || isTrue("aria-required")) states.push("required");
  if (isTrue("aria-expanded")) states.push("expanded");
  if (isTrue("aria-invalid")) states.push("invalid");
  if (isTrue("aria-pressed")) states.push("pressed");
  // A password field is secret whatever its label says.
  if (tag === "input" && (attr(el, "type") ?? "").toLowerCase() === "password") states.push("protected");
  if (el.ownerDocument && el.ownerDocument.activeElement === el) states.push("focused");
  return states;
}

/**
 * Capture the accessibility tree of a live DOM subtree (for example
 * `document.body`) as a nested `{ role, name, states, children }` object that
 * can be passed to `executeSample({ tree })` or sent to the daemon. Explicit
 * `role` attributes win over implicit HTML roles; text nodes become `text`
 * nodes so compression can fold them into accessible names. The walk is
 * iterative and stops after `maxNodes` nodes. With `keepElements`, every
 * entry also gets a non-enumerable `element` (the live node), skipped by
 * `JSON.stringify`, so the HUD can act on the node an m10 id names.
 * @param {Node} root
 * @param {{ maxNodes?: number, keepElements?: boolean }} [options]
 * @returns {{ role: string, name: string, states: string[], children: object[] } | null}
 */
export function captureAccessibilityTree(root, { maxNodes = MAX_TREE_NODES, keepElements = false } = {}) {
  if (!root) return null;
  const limit = Math.min(Math.max(1, maxNodes), MAX_TREE_NODES);
  const holder = [];
  const stack = [[root, holder]];
  let captured = 0;
  while (stack.length > 0 && captured < limit) {
    const [node, siblings] = stack.pop();
    if (node.nodeType === 3) {
      const text = normalizeName(node.textContent ?? "");
      if (text) {
        const entry = { role: "text", name: text, states: [], children: [] };
        if (keepElements) Object.defineProperty(entry, "element", { value: node.parentNode ?? null, enumerable: false });
        siblings.push(entry);
        captured += 1;
      }
      continue;
    }
    if (node.nodeType !== 1 && node.nodeType !== 9) continue;
    const element = node.nodeType === 9 ? node.documentElement ?? node : node;
    const tag = String(element.tagName ?? "").toLowerCase();
    if (SKIPPED_TAGS.has(tag)) continue;
    const role = node.nodeType === 9 ? "document" : roleOf(element, tag);
    const name =
      attr(element, "aria-label") ??
      (tag === "img" ? attr(element, "alt") : null) ??
      attr(element, "title") ??
      attr(element, "placeholder") ??
      "";
    const entry = { role, name: normalizeName(name), states: statesOf(element, tag), children: [] };
    if (keepElements) Object.defineProperty(entry, "element", { value: element, enumerable: false });
    siblings.push(entry);
    captured += 1;
    const kids = Array.from(element.childNodes ?? element.children ?? []);
    for (let i = kids.length - 1; i >= 0; i -= 1) stack.push([kids[i], entry.children]);
  }
  return holder[0] ?? null;
}

// --- Compression ---------------------------------------------------------------

function isSemantic(node, isRoot) {
  const { role } = node;
  return (
    isRoot ||
    role === "document" ||
    role === "heading" ||
    (role === "img" && node.name !== "") ||
    INTERACTIVE_ROLES.has(role) ||
    LANDMARK_ROLES.has(role)
  );
}

/**
 * Compress a flat captured tree into its semantic skeleton. Runs iteratively
 * and never visits nodes deeper than `maxDepth`.
 * @param {ReturnType<typeof captureSyntheticTree>} tree
 * @param {number} maxDepth
 * @returns {{ nodes: { id: string, role: string, name: string, depth: number, parent: string | null, states: string[] }[], truncated: number, hidden: number }}
 */
export function compressTree(tree, maxDepth) {
  const result = { nodes: [], truncated: 0, hidden: 0 };
  if (tree.length === 0) return result;

  const children = tree.map(() => []);
  const subtree = tree.map(() => 1);
  tree.forEach((node, i) => {
    if (node.parent !== null) children[node.parent].push(i);
  });
  for (let i = tree.length - 1; i >= 1; i -= 1) {
    if (tree[i].parent !== null) subtree[tree[i].parent] += subtree[i];
  }

  const stack = [[0, null]];
  while (stack.length > 0) {
    const [i, keptParent] = stack.pop();
    const node = tree[i];
    if (node.depth > maxDepth) {
      result.truncated += subtree[i];
      continue;
    }
    if (node.states.includes("hidden")) {
      result.hidden += subtree[i];
      continue;
    }
    let nextParent = keptParent;
    if (isSemantic(node, i === 0)) {
      result.nodes.push({
        id: `n${i}`,
        role: node.role === "" ? "generic" : node.role,
        name: node.name,
        depth: node.depth,
        parent: keptParent === null ? null : result.nodes[keptParent].id,
        states: [...new Set(node.states.filter((s) => KEPT_STATES.has(s)))].sort(),
      });
      nextParent = result.nodes.length - 1;
    } else if (TEXT_ROLES.has(node.role) && node.name !== "") {
      if (keptParent !== null && result.nodes[keptParent].name === "") {
        result.nodes[keptParent].name = node.name;
      }
    }
    for (let c = children[i].length - 1; c >= 0; c -= 1) stack.push([children[i][c], nextParent]);
  }
  return result;
}

/**
 * A stable fingerprint of a compressed view, so agents can tell whether a
 * re-compression actually changed what they see.
 * @param {ReturnType<typeof compressTree>["nodes"]} nodes
 * @returns {string}
 */
export function fingerprint(nodes) {
  const material = nodes
    .map((n) => `${n.id}|${n.role}|${n.name}|${n.states.join(",")}|${n.parent ?? "-"}\n`)
    .join("");
  return fnv1aHex(material);
}

// --- Token and scope -------------------------------------------------------------

function readToken(params, tabId) {
  const overrides = params.scope ?? null;
  if (overrides !== null && !isPlainObject(overrides)) throw new ParamError("`scope` must be an object");
  const scope = {
    maxActions: clamp(readInt(overrides, "maxActions", DEFAULT_SCOPE.maxActions), SCOPE_LIMITS.maxActions),
    maxDepth: clamp(readInt(overrides, "maxDepth", DEFAULT_SCOPE.maxDepth), SCOPE_LIMITS.maxDepth),
    expiresInMs: clamp(readInt(overrides, "expiresInMs", DEFAULT_SCOPE.expiresInMs), SCOPE_LIMITS.expiresInMs),
  };
  let issuedAtMs = readInt(params, "issuedAtMs", 0);
  const nowMs = readInt(params, "nowMs", issuedAtMs);
  let actionsUsed = readInt(params, "actionsUsed", 0);
  if (readBool(params, "reoptIn", false)) {
    issuedAtMs = nowMs;
    actionsUsed = 0;
  }
  if (nowMs < issuedAtMs) throw new ParamError("`nowMs` must not precede `issuedAtMs`");
  return { tabId, issuedAtMs, nowMs, actionsUsed, scope };
}

const expiresAt = (token) => token.issuedAtMs + token.scope.expiresInMs;
const remainingActions = (token) => Math.max(0, token.scope.maxActions - token.actionsUsed);
const remainingMs = (token) => Math.max(0, expiresAt(token) - token.nowMs);

/**
 * Evaluate a token: expiry wins over exhaustion.
 * @param {{ issuedAtMs: number, nowMs: number, actionsUsed: number, scope: { maxActions: number, expiresInMs: number } }} token
 * @returns {"active" | "expired" | "exhausted"}
 */
export function tokenStatus(token) {
  if (token.nowMs >= expiresAt(token)) return "expired";
  if (token.actionsUsed >= token.scope.maxActions) return "exhausted";
  return "active";
}

function refusal(status, tabId) {
  if (status === "expired") {
    return ["token_expired", `The token for tab ${tabId} has expired; opt in again.`];
  }
  if (status === "exhausted") {
    return ["scope_exhausted", `Tab ${tabId} has used its action budget; opt in again.`];
  }
  return null;
}

function tokenJson(token) {
  const material = `${token.tabId}:${token.issuedAtMs}:${expiresAt(token)}:${token.scope.maxActions}:${token.scope.maxDepth}`;
  return {
    id: `m10-tab${token.tabId}-${fnv1aHex(material)}`,
    tabId: token.tabId,
    issuedAtMs: token.issuedAtMs,
    expiresAtMs: expiresAt(token),
    status: tokenStatus(token),
  };
}

// --- Supervision -------------------------------------------------------------------

const ALNUM = /[\p{Alphabetic}\p{N}]/u;
/** Characters that render as nothing; planted text uses them to split words. */
const INVISIBLE = /[\u00AD\u180E\u200B-\u200F\u2060-\u2064\uFEFF]|\u034F/u;

/**
 * Lower-case `text`, invisible characters dropped, every run of other
 * non-alphanumeric characters turned into one space and a space at both
 * ends, for whole-word matching.
 * @param {string} text
 * @returns {string}
 */
export function wordText(text) {
  let out = " ";
  for (const c of String(text)) {
    if (INVISIBLE.test(c)) continue;
    if (ALNUM.test(c)) out += c.toLowerCase();
    else if (!out.endsWith(" ")) out += " ";
  }
  return out.endsWith(" ") ? out : `${out} `;
}

/**
 * Whether `name` contains one of `phrases` as whole words.
 * @param {string} name
 * @param {readonly string[]} phrases
 * @returns {boolean}
 */
export function hasPhrase(name, phrases) {
  const text = wordText(name);
  return phrases.some((p) => text.includes(` ${p} `));
}

/**
 * Prompt-injection suspects among every captured node, hidden ones included.
 * @param {{ name: string, states: string[], parent: number | null }[]} tree
 * @returns {{ suspected: boolean, nodes: string[], count: number, hidden: number }}
 */
export function scanInjection(tree) {
  const hidden = [];
  const ids = [];
  let hiddenCount = 0;
  tree.forEach((node, i) => {
    hidden[i] = node.states.includes("hidden") || (node.parent !== null && hidden[node.parent]);
    if (hasPhrase(node.name, INJECTION_PHRASES)) {
      ids.push(i);
      if (hidden[i]) hiddenCount += 1;
    }
  });
  return {
    suspected: ids.length > 0,
    nodes: ids.slice(0, MAX_INJECTION_IDS).map((i) => `n${i}`),
    count: ids.length,
    hidden: hiddenCount,
  };
}

function readConfirm(params) {
  const value = params?.confirm;
  if (value === undefined || value === null) return [];
  if (Array.isArray(value) && value.every((v) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0)) {
    return value;
  }
  throw new ParamError("`confirm` must be an array of action indices");
}

/**
 * Why an otherwise valid action must wait for the user, or `null`: typing
 * into a secret field (by name or `protected` state) or typing something
 * that looks like a key, a click that is hard to undo, or any click or
 * typing on a page that may hold a prompt injection.
 * @param {string} kind
 * @param {{ name: string, states?: string[] }} node
 * @param {boolean} injection
 * @param {string} [text] what a `type` action would type
 * @returns {string | null}
 */
export function needsConfirmation(kind, node, injection, text = "") {
  if (
    kind === "type" &&
    (hasPhrase(node.name, SECRET_WORDS) || (node.states ?? []).includes("protected") || hasSecret(text))
  ) {
    return "confirm_secret";
  }
  if (kind === "click" && hasPhrase(node.name, IMPORTANT_WORDS)) return "confirm_important";
  if (injection && (kind === "click" || kind === "type")) return "confirm_injection";
  return null;
}

// --- Dispatch --------------------------------------------------------------------

function actionResult(index, action, reason) {
  const result = {
    index,
    type: typeof action?.type === "string" ? action.type : "",
    target: typeof action?.target === "string" ? action.target : "",
    status: reason ? "rejected" : "applied",
  };
  if (reason) result.reason = reason;
  return result;
}

/**
 * Check one agent action against the token scope and the compressed view.
 * Returns `null` when the action may be applied, or a rejection reason.
 * @param {object} action
 * @param {{ tabId: number, nowMs: number, issuedAtMs: number, actionsUsed: number, scope: object }} token
 * @param {Map<string, { role: string, states: string[] }>} nodesById
 * @returns {string | null}
 */
export function validateAction(action, token, nodesById) {
  const kind = typeof action?.type === "string" ? action.type : "";
  if (!ACTION_TYPES.has(kind)) return "unsupported_action";
  if (isPlainObject(action) && "tabId" in action && action.tabId !== token.tabId) return "tab_mismatch";
  const refused = refusal(tokenStatus(token), token.tabId);
  if (refused) return refused[0];
  const node = nodesById.get(typeof action.target === "string" ? action.target : "");
  if (!node) return "unknown_target";
  if (node.states.includes("disabled") && kind !== "read") return "target_disabled";
  if ((kind === "click" || kind === "focus") && !INTERACTIVE_ROLES.has(node.role)) return "role_mismatch";
  if (kind === "type" && !TEXT_ENTRY_ROLES.has(node.role)) return "role_mismatch";
  if (kind === "type" && (typeof action.text !== "string" || Array.from(action.text).length > MAX_TEXT_CHARS)) {
    return "invalid_text";
  }
  return null;
}

function telemetry(scopeStatus, actionsUsed, actionsRemaining, remaining, applied, rejected, revision) {
  return {
    scopeStatus,
    actionsUsed,
    actionsRemaining,
    remainingMs: remaining,
    applied,
    rejected,
    revision,
    budgetMs: { ...BUDGET_MS },
  };
}

// --- Site permissions ---------------------------------------------------------------

/**
 * Agent permission modes for a site, from the most to the least restrictive:
 * `deny` (no tree, no action), `read` (the tree and `read` actions only),
 * `confirm_all` (every other action waits for the user), `ask` (the default:
 * secrets, irreversible commands and suspected injections wait).
 */
export const SITE_MODES = Object.freeze(["deny", "read", "confirm_all", "ask"]);

/**
 * The host of an origin or address (`https://Mail.Google.com:443/x` →
 * `mail.google.com`); a bare host is returned lower-cased.
 * @param {string} site
 * @returns {string}
 */
export function siteHost(site) {
  let s = String(site).trim();
  const scheme = s.indexOf("://");
  if (scheme >= 0) s = s.slice(scheme + 3);
  s = s.split(/[/?#]/)[0];
  const at = s.lastIndexOf("@");
  if (at >= 0) s = s.slice(at + 1);
  const host = s.startsWith("[") ? s.slice(1).split("]")[0] : s.split(":")[0];
  return host.replace(/\.+$/, "").toLowerCase();
}

/**
 * The mode for `host` under `rules` (`{pattern: mode}`): an exact host beats
 * `*.domain` (which also covers the domain itself), a longer domain beats a
 * shorter one, `*` matches everything; on a tie the stricter mode wins.
 * Without a matching rule the mode is `ask`.
 * @param {string} host
 * @param {Record<string, string>} rules
 * @returns {{ mode: string, rule: string | null }}
 */
export function siteMode(host, rules) {
  let best = null;
  for (const [pattern, mode] of Object.entries(rules ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const p = pattern.trim().toLowerCase();
    let spec = null;
    if (p === "*") spec = 0;
    else if (p.startsWith("*.")) {
      const domain = p.slice(2);
      if (host === domain || (host.length > domain.length && host.endsWith(domain) && host[host.length - domain.length - 1] === ".")) spec = 2 * domain.length;
    } else if (host === p) spec = 2 * p.length + 1;
    const rank = SITE_MODES.indexOf(mode);
    if (rank < 0 || spec === null) continue;
    if (!best || spec > best.spec || (spec === best.spec && rank < best.rank)) best = { spec, rank, pattern };
  }
  return best ? { mode: SITE_MODES[best.rank], rule: best.pattern } : { mode: "ask", rule: null };
}

function readSite(params) {
  const raw = params.permissions;
  let rules = {};
  if (raw !== undefined && raw !== null) {
    if (!isPlainObject(raw)) throw new ParamError("`permissions` must be an object of site patterns");
    for (const value of Object.values(raw)) {
      if (typeof value !== "string" || !SITE_MODES.includes(value)) {
        throw new ParamError("`permissions` values must be one of deny, read, confirm_all, ask");
      }
    }
    rules = raw;
  }
  if (params.site === undefined || params.site === null) return null;
  if (typeof params.site !== "string") throw new ParamError("`site` must be a string");
  const host = siteHost(params.site);
  const { mode, rule } = siteMode(host, rules);
  return { site: host, mode, rule };
}

/**
 * Consecutive refusals per agent: after `limit` denied confirmations in a
 * row (3 by default), the agent is blocked until the user grants access
 * again ({@link createDenialGuard} `reset`). An allowed confirmation clears
 * the count. State lives in memory only.
 * @param {{ limit?: number }} [options]
 * @returns {{ record: (agent: string, decision: "allow" | "deny") => { denials: number, blocked: boolean },
 *   blocked: (agent: string) => boolean, denials: (agent: string) => number, reset: (agent: string) => void }}
 */
export function createDenialGuard({ limit = 3 } = {}) {
  const max = Math.max(1, Math.floor(limit));
  const counts = new Map();
  const denials = (agent) => counts.get(String(agent)) ?? 0;
  return {
    record(agent, decision) {
      const key = String(agent);
      if (decision === "allow") counts.delete(key);
      else if (decision === "deny") counts.set(key, Math.min(max, denials(key) + 1));
      else throw new TypeError("decision must be \"allow\" or \"deny\"");
      return { denials: denials(key), blocked: denials(key) >= max };
    },
    blocked: (agent) => denials(agent) >= max,
    denials,
    reset(agent) {
      counts.delete(String(agent));
    },
  };
}

// --- Pipeline --------------------------------------------------------------------

function run(params) {
  const result = runSupervised(params);
  const site = readSite(params);
  return site ? { ...result, sitePermission: site } : result;
}

function runSupervised(params) {
  const tabId = readInt(params, "tabId", DEFAULT_TAB_ID);
  if (tabId === 0) throw new ParamError("`tabId` must be a positive integer");
  const optIn = readBool(params, "optIn", true);
  const actions = params.actions ?? [];
  if (!Array.isArray(actions)) throw new ParamError("`actions` must be an array");
  const confirmed = readConfirm(params);
  const site = readSite(params);
  const mode = site?.mode ?? "ask";

  // Site forbidden to agents: no tree, no actions, whatever the opt-in.
  if (mode === "deny") {
    const dispatched = actions.map((a, i) => actionResult(i, a, "site_denied"));
    return {
      optIn,
      tabId,
      error: { code: "site_denied", message: `Agents are not allowed on ${site.site}; all actions refused.` },
      dispatched,
      reoptInRequired: false,
      telemetry: telemetry("denied", 0, 0, 0, 0, dispatched.length, 0),
    };
  }

  if (!optIn) {
    const dispatched = actions.map((a, i) => actionResult(i, a, "opt_in_required"));
    return {
      optIn: false,
      tabId,
      error: { code: "opt_in_required", message: `Tab ${tabId} has not opted in; all actions refused.` },
      dispatched,
      reoptInRequired: true,
      telemetry: telemetry("denied", 0, 0, 0, 0, dispatched.length, 0),
    };
  }

  const token = readToken(params, tabId);
  const initial = tokenStatus(token);
  const refused = refusal(initial, tabId);
  if (refused) {
    const [code, message] = refused;
    const dispatched = actions.map((a, i) => actionResult(i, a, code));
    return {
      optIn: true,
      tabId,
      scope: { ...token.scope },
      token: tokenJson(token),
      error: { code, message },
      dispatched,
      reoptInRequired: true,
      telemetry: telemetry(
        initial,
        token.actionsUsed,
        remainingActions(token),
        remainingMs(token),
        0,
        dispatched.length,
        readInt(params, "revision", 0),
      ),
    };
  }

  let tree;
  if (params.tree === undefined || params.tree === null) {
    const count = readInt(params, "treeNodes", DEFAULT_TREE_NODES);
    if (count === 0) throw new ParamError("`treeNodes` must be at least 1");
    tree = captureSyntheticTree(Math.min(count, MAX_TREE_NODES));
  } else if (isPlainObject(params.tree)) {
    tree = flattenTree(params.tree);
  } else {
    throw new ParamError("`tree` must be an accessibility-tree object");
  }
  const view = compressTree(tree, token.scope.maxDepth);
  const ratio = 1 - view.nodes.length / tree.length;

  const mutations = readInt(params, "mutations", 0);
  const previousRevision = readInt(params, "revision", 0);
  const mutationRatio = mutations / tree.length;
  const triggered = mutationRatio >= RECOMPRESSION_THRESHOLD;
  const revision = previousRevision + (triggered ? 1 : 0);

  const nodesById = new Map(view.nodes.map((n) => [n.id, n]));
  const injection = scanInjection(tree);
  const dispatched = actions.map((action, index) => {
    let reason = validateAction(action, token, nodesById);
    // A read-only site refuses every action but `read`, even confirmed.
    if (reason === null && mode === "read" && action.type !== "read") reason = "site_read_only";
    if (reason === null && !confirmed.includes(index)) {
      reason = needsConfirmation(
        action.type,
        nodesById.get(action.target),
        injection.suspected,
        typeof action.text === "string" ? action.text : "",
      );
      if (reason === null && mode === "confirm_all" && action.type !== "read") reason = "confirm_site";
    }
    if (reason === null) token.actionsUsed += 1;
    return actionResult(index, action, reason);
  });
  const applied = dispatched.filter((d) => d.status === "applied").length;
  const finalStatus = tokenStatus(token);

  return {
    optIn: true,
    tabId,
    compression: round2(ratio),
    treeNodes: tree.length,
    compressedNodes: view.nodes.length,
    truncatedNodes: view.truncated,
    hiddenNodes: view.hidden,
    scope: { ...token.scope },
    token: tokenJson(token),
    tree: view.nodes,
    fingerprint: fingerprint(view.nodes),
    injection,
    dispatched,
    recompression: {
      mutations,
      ratio: round2(mutationRatio),
      threshold: RECOMPRESSION_THRESHOLD,
      triggered,
      revision,
    },
    reoptInRequired: finalStatus !== "active",
    telemetry: telemetry(
      finalStatus,
      token.actionsUsed,
      remainingActions(token),
      remainingMs(token),
      applied,
      dispatched.length - applied,
      revision,
    ),
  };
}

// --- Opt-in prompt -----------------------------------------------------------------

/**
 * Build the data model for the per-tab opt-in prompt the HUD renders before
 * any automation starts. Denying is the default action. Each choice carries
 * the exact `executeSample` / `capability.execute` parameters to send next.
 * Texts are French when `lang` starts with `fr`, English otherwise.
 * @param {{ tabId?: number, origin?: string, nowMs?: number, scope?: object, lang?: string }} [params]
 * @returns {object}
 */
export function buildOptInPrompt(params = {}) {
  const fr = String(params.lang ?? "").toLowerCase().startsWith("fr");
  const tabId = Number.isSafeInteger(params.tabId) && params.tabId > 0 ? params.tabId : DEFAULT_TAB_ID;
  const nowMs = Number.isSafeInteger(params.nowMs) && params.nowMs >= 0 ? params.nowMs : 0;
  const requested = isPlainObject(params.scope) ? params.scope : {};
  const pick = (key) =>
    clamp(Number.isSafeInteger(requested[key]) ? requested[key] : DEFAULT_SCOPE[key], SCOPE_LIMITS[key]);
  const scope = { maxActions: pick("maxActions"), maxDepth: pick("maxDepth"), expiresInMs: pick("expiresInMs") };
  const seconds = Math.round(scope.expiresInMs / 1000);
  const where = typeof params.origin === "string" && params.origin ? ` (${params.origin})` : "";
  const text = fr
    ? {
        title: "Autoriser un agent IA à piloter cet onglet ?",
        message: `Un agent demande à automatiser l'onglet ${tabId}${where}. Rien ne se passe sans votre accord.`,
        details: [
          `Au plus ${scope.maxActions} actions (clic, focus, saisie, défilement, lecture).`,
          `Il voit un arbre d'accessibilité compressé, jusqu'à la profondeur ${scope.maxDepth} ; les clés visibles sont masquées.`,
          `Mots de passe, clés, clics difficiles à annuler et pages suspectes : il vous redemande.`,
          `L'accès expire après ${seconds} secondes ; il vous sera redemandé.`,
        ],
        deny: "Refuser",
        allow: `Autoriser ${seconds} s`,
      }
    : {
        title: "Allow an AI agent to control this tab?",
        message: `An agent is asking to automate tab ${tabId}${where}. Nothing happens unless you allow it.`,
        details: [
          `At most ${scope.maxActions} actions (click, focus, type, scroll, read).`,
          `Sees a compressed accessibility tree, up to depth ${scope.maxDepth}; visible keys are redacted.`,
          `Passwords, keys, hard-to-undo clicks and suspect pages: it asks you again.`,
          `Access expires after ${seconds} seconds; you will be asked again.`,
        ],
        deny: "Deny",
        allow: `Allow for ${seconds} s`,
      };
  return {
    kind: "m10.opt-in",
    tabId,
    title: text.title,
    message: text.message,
    details: text.details,
    scope,
    defaultAction: "deny",
    actions: [
      { id: "deny", label: text.deny, params: { tabId, optIn: false } },
      { id: "allow", label: text.allow, params: { tabId, optIn: true, reoptIn: true, nowMs, scope } },
    ],
  };
}

/** Why each `confirm_*` reason waits, as shown to the user. */
const CONFIRM_WHY = Object.freeze({
  en: {
    confirm_secret: "types a secret or into a secret field (password, token, API key, card…)",
    confirm_important: "clicks a control that is hard to undo (delete, pay, send, publish, sign out…)",
    confirm_injection: "acts on a page that may contain instructions planted for AI agents",
    confirm_site: "acts on a site where every agent action needs your approval",
  },
  fr: {
    confirm_secret: "tape un secret ou écrit dans un champ secret (mot de passe, jeton, clé API, carte…)",
    confirm_important: "clique sur une commande difficile à annuler (supprimer, payer, envoyer, publier, se déconnecter…)",
    confirm_injection: "agit sur une page qui contient peut-être des instructions cachées pour les agents IA",
    confirm_site: "agit sur un site où chaque action d'agent demande votre accord",
  },
});

/**
 * Build the data model for the prompt the HUD shows when an `executeSample`
 * result holds actions waiting for the user. Denying is the default; the
 * "allow" choice carries the `confirm` indices to resend with the same
 * actions. Returns `null` when nothing waits.
 * Texts are French when `lang` starts with `fr`, English otherwise.
 * @param {{ tabId?: number, dispatched?: object[], injection?: { suspected: boolean, nodes: string[], hidden: number } }} result
 * @param {string} [lang]
 * @returns {object | null}
 */
export function buildConfirmPrompt(result, lang = "en") {
  const fr = String(lang).toLowerCase().startsWith("fr");
  const why = fr ? CONFIRM_WHY.fr : CONFIRM_WHY.en;
  const waiting = (Array.isArray(result?.dispatched) ? result.dispatched : []).filter(
    (d) => typeof d?.reason === "string" && d.reason in why,
  );
  if (waiting.length === 0) return null;
  const { nodes = [], hidden = 0 } = result.injection ?? {};
  // French puts a space before the colon.
  const colon = fr ? " :" : ":";
  // Name the targets and suspects with their role and visible name when the
  // compressed tree has them (hidden nodes are not in it: their id stays).
  const byId = new Map((Array.isArray(result.tree) ? result.tree : []).map((n) => [n?.id, n]));
  const quote = (s) => (fr ? `« ${s} »` : `"${s}"`);
  const label = (id) => {
    const node = byId.get(id);
    const name = typeof node?.name === "string" ? node.name.slice(0, 60) : "";
    return node ? `${id} ${node.role}${name ? ` ${quote(name)}` : ""}` : id;
  };
  const hiddenText = hidden ? (fr ? ` (${hidden} caché${hidden > 1 ? "s" : ""})` : ` (${hidden} hidden)`) : "";
  const injection = result.injection?.suspected
    ? [`${fr ? "Texte suspect" : "Suspect text"}${colon} ${nodes.map(label).join(", ")}${hiddenText}.`]
    : [];
  return {
    kind: "m10.confirm",
    tabId: result.tabId ?? DEFAULT_TAB_ID,
    title: fr ? "Laisser l'agent faire ceci ?" : "Let the agent do this?",
    details: [...waiting.map((d) => `#${d.index} ${d.type} ${label(d.target)}${colon} ${why[d.reason]}.`), ...injection],
    defaultAction: "deny",
    actions: [
      { id: "deny", label: fr ? "Refuser" : "Deny" },
      {
        id: "allow",
        label: fr ? "Autoriser ces actions" : "Allow these actions",
        confirm: waiting.map((d) => d.index),
      },
    ],
  };
}

// --- Module ----------------------------------------------------------------------

export default {
  id: "m10",
  name: "Agent Tab Pilot",
  summary: "Token-scoped opt-in tab automation with a 90%-compressed semantic accessibility tree.",
  keyboardShortcut: "none (agents call it)",
  targetFiles: [
    "browser-ui/src/capabilities/m10-agent-tab-pilot/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m10_agent_tab_pilot.rs",
    "docs/specs/m10.md",
  ],

  /**
   * Health check.
   * @returns {{ id: string, name: string, ok: boolean }}
   */
  ping() {
    return { id: this.id, name: this.name, ok: true };
  },

  /**
   * Describe the capability.
   * @returns {{ id: string, name: string, summary: string, keyboardShortcut: string, targetFiles: string[] }}
   */
  describe() {
    return {
      id: this.id,
      name: this.name,
      summary: this.summary,
      keyboardShortcut: this.keyboardShortcut,
      targetFiles: this.targetFiles,
    };
  },

  /**
   * Run the opt-in → capture → compress → dispatch pipeline deterministically
   * and offline. Parameters may be flat or nested under `params`. Malformed
   * parameters never throw; they yield an `invalid_params` error payload.
   * @param {{ tabId?: number, optIn?: boolean, treeNodes?: number, tree?: object, scope?: object,
   *   issuedAtMs?: number, nowMs?: number, actionsUsed?: number, reoptIn?: boolean,
   *   actions?: object[], mutations?: number, revision?: number, params?: object }} [params]
   * @returns {object}
   */
  executeSample(params = {}) {
    const input = isPlainObject(params?.params) ? params.params : isPlainObject(params) ? params : {};
    try {
      return run(input);
    } catch (error) {
      if (!(error instanceof ParamError)) throw error;
      return {
        optIn: false,
        error: { code: "invalid_params", message: error.message },
        dispatched: [],
        reoptInRequired: false,
      };
    }
  },
};
