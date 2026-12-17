/**
 * m11 — Raycast Command Bar.
 *
 * A zero-dependency, <10 ms `Cmd+K` fuzzy command bar. Commands include an
 * origin nuke, a loopback port scanner, theme/DPR toggles, and dispatchers for
 * the other capability slots.
 *
 * This module mirrors `crates/oxidefox-daemon/src/capabilities/m11_raycast_command_bar.rs`
 * exactly: the same registry, scoring function, ranking, state machine, and
 * command effects. The only difference is key casing in the output (camelCase
 * here, snake_case in the daemon). `executeSample` is deterministic and
 * offline: it never touches the network, the DOM, or the wall clock.
 */

/** Upper bound for one match-and-render cycle, in milliseconds. */
const BUDGET_MS = 10;

/** Modeled cost of one dynamic-programming cell, in nanoseconds (pessimistic). */
const NANOS_PER_CELL = 50;

/** Maximum number of ports a single scan may probe. */
const MAX_SCAN_PORTS = 1024;

/** Ports probed when the caller does not supply a list. */
const DEFAULT_SCAN_PORTS = Object.freeze([3000, 3001, 4200, 5000, 5173, 5432, 6379, 8000, 8080, 8888, 9229]);

/** Ports the deterministic fixture probe reports as open by default. */
const FIXTURE_OPEN_PORTS = Object.freeze([3000, 5173, 9229]);

/** Origin targeted by the origin nuke when the caller does not supply one. */
const DEFAULT_ORIGIN = "http://localhost:3000";

/** Storage buckets cleared by the origin nuke. */
const NUKED_STORAGE = Object.freeze([
  "cookies",
  "localStorage",
  "sessionStorage",
  "indexedDB",
  "cacheStorage",
  "serviceWorkers",
]);

/** Device-pixel-ratio steps cycled by the DPR toggle. */
const DPR_STEPS = Object.freeze([1, 2, 3]);

/** The Gecko preference that overrides the device pixel ratio. */
const DPR_PREF = "layout.css.devPixelsPerPx";

/** The Gecko preference that overrides `prefers-color-scheme` for content. */
const THEME_PREF = "layout.css.prefers-color-scheme.content-override";

const SERVICE_LABELS = Object.freeze({
  3000: "Node / React dev server",
  3001: "Node dev server (alternate)",
  3306: "MySQL",
  4200: "Angular CLI",
  5000: "Flask / generic dev server",
  5173: "Vite",
  5432: "PostgreSQL",
  6379: "Redis",
  8000: "Django / Python HTTP",
  8080: "HTTP alternate",
  8888: "Jupyter",
  9229: "Node.js inspector",
  27017: "MongoDB",
});

/**
 * @typedef {Object} Command
 * @property {string} id Stable, kebab-case identifier; the string the matcher scores.
 * @property {string} title Human-readable title rendered in the bar.
 * @property {"power"|"display"|"capability"|"browser"} category Rendering group.
 * @property {{ type: string, target?: string }} action Effect produced on execution.
 */

const cmd = (id, title, category, action) => Object.freeze({ id, title, category, action: Object.freeze(action) });
const slot = (id, title, target) => cmd(id, title, "capability", { type: "slot", target });
const browser = (id, title, target) => cmd(id, title, "browser", { type: "browser", target });

/**
 * The command registry. Order matters: it is the tie-breaker for equal scores
 * and the display order for an empty query.
 * @type {readonly Command[]}
 */
export const COMMANDS = Object.freeze([
  cmd("nuke-origin", "Nuke Localhost Origin", "power", { type: "nuke-origin" }),
  cmd("scan-ports", "Scan Local Ports", "power", { type: "scan-ports" }),
  cmd("toggle-theme", "Toggle Theme", "display", { type: "toggle-theme" }),
  cmd("toggle-dpr", "Toggle Device Pixel Ratio", "display", { type: "toggle-dpr" }),
  slot("steal-element", "Steal Element", "m01"),
  slot("extract-skill", "Extract Skill", "m02"),
  slot("pipe-console", "Pipe Console Errors", "m03"),
  slot("onion-skin", "Onion Skin Split", "m04"),
  slot("tweak-vibe", "Tweak Visual Vibe", "m05"),
  slot("sync-wall", "Responsive Sync Wall", "m06"),
  slot("shader-radar", "WebGL Shader Radar", "m07"),
  slot("network-to-code", "Network to Code", "m08"),
  slot("open-vault", "Open Prompt Vault", "m09"),
  slot("pilot-tabs", "Agent Tab Pilot", "m10"),
  slot("slop-xray", "Anti-Slop X-Ray", "m12"),
  slot("git-workspaces", "Git Repo Workspaces", "m13"),
  slot("test-armory", "Dev Test Armory", "m14"),
  slot("zen-mode", "Vertical Zen Mode", "m15"),
  browser("hard-reload", "Hard Reload (Bypass Cache)", "reload-bypass-cache"),
  browser("copy-url", "Copy Page URL", "copy-url"),
  browser("clear-console", "Clear Console", "clear-console"),
  browser("toggle-devtools", "Toggle DevTools", "toggle-devtools"),
  browser("screenshot", "Screenshot Viewport", "screenshot-viewport"),
  browser("open-settings", "Open Settings", "open-settings"),
]);

const COMMAND_IDS = Object.freeze(COMMANDS.map((c) => c.id));

// ---------------------------------------------------------------------------
// Fuzzy matching
// ---------------------------------------------------------------------------

const SEPARATORS = new Set(["-", "_", " ", ".", "/", ":"]);

/** @param {string} c */
const isSeparator = (c) => SEPARATORS.has(c);

/** A query space matches any separator; everything else matches literally. */
const charsMatch = (q, c) => q === c || (q === " " && isSeparator(c));

/** Accented Latin letters → their base letter, one code point for one. */
const BASE_LETTERS = Object.freeze({ à: "a", á: "a", â: "a", ã: "a", ä: "a", å: "a", ç: "c", è: "e", é: "e", ê: "e", ë: "e", ì: "i", í: "i", î: "i", ï: "i", ñ: "n", ò: "o", ó: "o", ô: "o", õ: "o", ö: "o", ø: "o", ù: "u", ú: "u", û: "u", ü: "u", ý: "y", ÿ: "y" });

/**
 * Lowercase a string into an array of Unicode code points, accents folded
 * ("Écran" matches "ecran"); positions still line up with the original.
 */
const fold = (text) => Array.from(String(text).toLowerCase(), (c) => BASE_LETTERS[c] ?? c);

/**
 * Score folded code-point arrays. See {@link fuzzyScore} for the rules.
 * @param {string[]} q
 * @param {string[]} c
 * @returns {{ score: number, positions: number[] } | null}
 */
function scoreFolded(q, c) {
  if (q.length === 0) return { score: 0, positions: [] };
  if (q.length > c.length) return null;
  const n = c.length;
  // best[i * n + j]: best score for q[0..=i] with q[i] matched at c[j] (-1 = impossible).
  // from[i * n + j]: where q[i - 1] sits in that optimal alignment.
  const best = new Int32Array(q.length * n).fill(-1);
  const from = new Int32Array(q.length * n);
  for (let i = 0; i < q.length; i++) {
    // Best non-adjacent predecessor seen so far.
    let gapScore = -1;
    let gapPos = -1;
    for (let j = 0; j < n; j++) {
      if (i > 0 && j >= 2) {
        const s = best[(i - 1) * n + j - 2];
        if (s >= 0 && s > gapScore) {
          gapScore = s;
          gapPos = j - 2;
        }
      }
      if (!charsMatch(q[i], c[j])) continue;
      const base = 1 + (j === 0 || isSeparator(c[j - 1]) ? 1 : 0);
      if (i === 0) {
        best[j] = base;
        continue;
      }
      const adjacent = j >= 1 ? best[(i - 1) * n + j - 1] : -1;
      const adjacentScore = adjacent >= 0 ? adjacent + 1 : -1;
      // Prefer the adjacent predecessor on ties, exactly like the daemon.
      if (adjacentScore >= 0 && adjacentScore >= gapScore) {
        best[i * n + j] = base + adjacentScore;
        from[i * n + j] = j - 1;
      } else if (gapScore >= 0) {
        best[i * n + j] = base + gapScore;
        from[i * n + j] = gapPos;
      }
    }
  }
  const last = q.length - 1;
  let score = -1;
  let end = -1;
  for (let j = 0; j < n; j++) {
    const s = best[last * n + j];
    if (s > score) {
      score = s;
      end = j;
    }
  }
  if (score < 0) return null;
  const positions = new Array(q.length);
  for (let i = q.length - 1, j = end; i >= 0; i--) {
    positions[i] = j;
    if (i > 0) j = from[i * n + j];
  }
  return { score, positions };
}

/**
 * Score `query` as a case-insensitive subsequence of `candidate`.
 *
 * Every matched character earns 1 point, plus 1 if it starts a word (index 0
 * or right after a separator), plus 1 if it immediately follows the previously
 * matched character. The best alignment is found by dynamic programming.
 *
 * @param {string} query
 * @param {string} candidate
 * @returns {{ score: number, positions: number[] } | null} `null` when there is no match.
 */
export function fuzzyScore(query, candidate) {
  return scoreFolded(fold(query), fold(candidate));
}

/**
 * Rank candidates against a query. Surrounding whitespace in the query is
 * ignored; an empty query lists every candidate, unranked, in input order.
 * Matches are sorted by descending score, ties broken by candidate order.
 *
 * @param {string} query
 * @param {readonly string[]} candidates
 * @returns {{ matches: { index: number, score: number, positions: number[] }[], cells: number }}
 *   The ranked matches and the number of DP cells evaluated (for telemetry).
 */
export function rank(query, candidates) {
  const q = fold(String(query ?? "").trim());
  let cells = 0;
  const matches = [];
  candidates.forEach((candidate, index) => {
    const c = fold(candidate);
    if (q.length > 0 && q.length <= c.length) cells += q.length * c.length;
    const scored = scoreFolded(q, c);
    if (scored) matches.push({ index, score: scored.score, positions: scored.positions });
  });
  matches.sort((a, b) => b.score - a.score || a.index - b.index);
  return { matches, cells };
}

/**
 * Fuzzy-match a list of command identifiers against a query.
 * @param {string} query
 * @param {readonly string[]} commands
 * @returns {{ command: string, score: number, positions: number[] }[]}
 */
export function fuzzyMatch(query, commands) {
  return rank(query, commands).matches.map(({ index, score, positions }) => ({
    command: commands[index],
    score,
    positions,
  }));
}

/**
 * Modeled match latency in milliseconds (50 ns per DP cell, rounded up to the
 * microsecond). Deterministic, so samples are reproducible.
 * @param {number} cells
 * @returns {number}
 */
export function modeledLatencyMs(cells) {
  return Math.ceil((cells * NANOS_PER_CELL) / 1000) / 1000;
}

/**
 * The empty-state message shown when nothing matches.
 * @param {string} query
 * @returns {string}
 */
export function emptyStateMessage(query) {
  return `No commands match "${String(query).trim()}". Try fewer characters, or press Escape to close.`;
}

// ---------------------------------------------------------------------------
// Bar state machine
// ---------------------------------------------------------------------------

/**
 * Whether a key is the open/close chord. Accepts a chord string (`"Cmd+K"`,
 * `"Ctrl+K"`, `"Meta+K"`, `"Mod+K"`) or a `KeyboardEvent`-like object, in
 * which case exactly one of Meta/Ctrl must be held, without Alt or Shift.
 *
 * @param {string | { key: string, metaKey?: boolean, ctrlKey?: boolean, altKey?: boolean, shiftKey?: boolean }} key
 * @returns {boolean}
 */
export function isToggleChord(key) {
  if (key && typeof key === "object") {
    const mod = Boolean(key.metaKey) !== Boolean(key.ctrlKey);
    return mod && !key.altKey && !key.shiftKey && String(key.key).toLowerCase() === "k";
  }
  const normalized = String(key).replace(/\s+/g, "").toLowerCase();
  return ["cmd+k", "ctrl+k", "meta+k", "mod+k"].includes(normalized);
}

/**
 * The command bar's open/close and keyboard-navigation state machine.
 * Key names follow DOM `KeyboardEvent.key`.
 */
export class CommandBar {
  /**
   * @param {readonly Command[]} [commands] Registry to match against.
   */
  constructor(commands = COMMANDS) {
    this.commands = commands;
    this._ids = commands.map((c) => c.id);
    this.close();
  }

  _refresh() {
    const { matches, cells } = rank(this.query, this._ids);
    this.matches = matches;
    this.cells = cells;
    this.active = 0;
  }

  /** Show the bar with an empty query and the full command list. */
  open() {
    this.isOpen = true;
    this.query = "";
    this._refresh();
  }

  /** Hide the bar and reset its state. */
  close() {
    this.isOpen = false;
    this.query = "";
    this.active = 0;
    this.matches = [];
    this.cells = 0;
  }

  /**
   * Replace the query and re-rank. Ignored while the bar is closed.
   * @param {string} query
   */
  setQuery(query) {
    if (!this.isOpen) return;
    this.query = String(query);
    this._refresh();
  }

  /** @returns {{ index: number, score: number, positions: number[] } | undefined} */
  activeMatch() {
    return this.matches[this.active];
  }

  /** @returns {boolean} Whether the empty-state message should be shown. */
  isEmptyState() {
    return this.isOpen && this.matches.length === 0;
  }

  /**
   * Feed one key. Arrow keys wrap, `Home`/`End` jump, `Enter` confirms,
   * `Escape` closes, `Backspace` deletes, and any other single-character key
   * is appended to the query.
   *
   * @param {string | { key: string, metaKey?: boolean, ctrlKey?: boolean, altKey?: boolean, shiftKey?: boolean }} input
   * @returns {{ type: "ignored" } | { type: "updated" } | { type: "execute", index: number, command: Command }}
   */
  press(input) {
    if (isToggleChord(input)) {
      if (this.isOpen) this.close();
      else this.open();
      return { type: "updated" };
    }
    if (!this.isOpen) return { type: "ignored" };
    const key = typeof input === "object" && input ? String(input.key) : String(input);
    const len = this.matches.length;
    const navigation = ["ArrowDown", "ArrowUp", "Home", "End"];
    if (navigation.includes(key) && len === 0) return { type: "ignored" };
    switch (key) {
      case "Escape":
        this.close();
        break;
      case "ArrowDown":
        this.active = (this.active + 1) % len;
        break;
      case "ArrowUp":
        this.active = (this.active + len - 1) % len;
        break;
      case "Home":
        this.active = 0;
        break;
      case "End":
        this.active = len - 1;
        break;
      case "Enter": {
        const match = this.activeMatch();
        if (!match) return { type: "ignored" };
        this.close();
        return { type: "execute", index: match.index, command: this.commands[match.index] };
      }
      case "Backspace": {
        if (this.query.length === 0) return { type: "ignored" };
        this.query = Array.from(this.query).slice(0, -1).join("");
        this._refresh();
        break;
      }
      default:
        if (Array.from(key).length !== 1) return { type: "ignored" };
        this.query += key;
        this._refresh();
    }
    return { type: "updated" };
  }

  /** @returns {CommandBar} An independent copy of the current state. */
  snapshot() {
    const copy = Object.create(CommandBar.prototype);
    Object.assign(copy, this, { matches: this.matches.map((m) => ({ ...m, positions: [...m.positions] })) });
    return copy;
  }
}

/**
 * Build a render model: one entry per visible match with highlight segments.
 * @param {CommandBar} bar
 * @returns {{ items: { command: string, title: string, category: string, active: boolean, segments: { text: string, match: boolean }[] }[], emptyState: string | null }}
 */
export function renderModel(bar) {
  const items = bar.matches.map((m, i) => {
    const command = bar.commands[m.index];
    const chars = Array.from(command.id);
    const hit = new Set(m.positions);
    const segments = [];
    chars.forEach((ch, j) => {
      const match = hit.has(j);
      const last = segments[segments.length - 1];
      if (last && last.match === match) last.text += ch;
      else segments.push({ text: ch, match });
    });
    return { command: command.id, title: command.title, category: command.category, active: i === bar.active, segments };
  });
  return { items, emptyState: bar.isEmptyState() ? emptyStateMessage(bar.query) : null };
}

/**
 * Bind a command bar to `keydown` events on any `EventTarget` (a document, a
 * window, or a test double). While the bar is open, handled keys have their
 * default action prevented. Real match latency is measured with `now` and
 * surfaced as `bar.telemetry`.
 *
 * @param {EventTarget} target
 * @param {{ bar?: CommandBar, onExecute?: (command: Command) => void, onChange?: (bar: CommandBar) => void, now?: () => number }} [options]
 * @returns {{ bar: CommandBar, detach: () => void }}
 */
export function attachCommandBar(target, options = {}) {
  const bar = options.bar ?? new CommandBar();
  const now = options.now ?? (() => globalThis.performance?.now() ?? 0);
  bar.telemetry = { lastMatchMs: 0, budgetMs: BUDGET_MS, withinBudget: true };
  const listener = (event) => {
    const started = now();
    const outcome = bar.press(event);
    const elapsed = now() - started;
    if (outcome.type === "ignored") return;
    event.preventDefault?.();
    bar.telemetry = { lastMatchMs: elapsed, budgetMs: BUDGET_MS, withinBudget: elapsed < BUDGET_MS };
    if (outcome.type === "execute") options.onExecute?.(outcome.command);
    options.onChange?.(bar);
  };
  target.addEventListener("keydown", listener);
  return { bar, detach: () => target.removeEventListener("keydown", listener) };
}

// ---------------------------------------------------------------------------
// Command effects
// ---------------------------------------------------------------------------

/** Whether `text` is a decimal IPv4 octet (0–255, at most three digits). */
const isOctet = (text) => /^\d{1,3}$/.test(text) && Number(text) <= 255;

/** Whether `host` (lowercased, IPv6 without brackets) is a loopback host. */
function isLoopbackHost(host) {
  if (host === "localhost" || host.endsWith(".localhost") || host === "::1") return true;
  const octets = host.split(".");
  return octets.length === 4 && octets[0] === "127" && octets.every(isOctet);
}

/**
 * Parse and normalize an `http(s)` origin, accepting only loopback hosts
 * (`localhost`, `*.localhost`, `127.0.0.0/8`, `[::1]`). The default port is
 * elided; paths, queries, and fragments are discarded; credentials are rejected.
 *
 * @param {string} input
 * @returns {{ ok: true, origin: string } | { ok: false, error: string }}
 */
export function parseLoopbackOrigin(input) {
  const trimmed = String(input).trim();
  const lower = trimmed.toLowerCase();
  const fail = (error) => ({ ok: false, error });
  let scheme;
  let rest;
  let defaultPort;
  if (lower.startsWith("http://")) [scheme, rest, defaultPort] = ["http", lower.slice(7), 80];
  else if (lower.startsWith("https://")) [scheme, rest, defaultPort] = ["https", lower.slice(8), 443];
  else return fail(`unsupported origin "${trimmed}": expected http:// or https://`);
  const authority = rest.split(/[/?#]/)[0];
  if (authority.includes("@")) return fail("origins with credentials are rejected");
  let host;
  let port = null;
  if (authority.startsWith("[")) {
    const close = authority.indexOf("]");
    if (close < 0) return fail(`malformed IPv6 origin "${trimmed}"`);
    host = authority.slice(1, close);
    const tail = authority.slice(close + 1);
    if (tail.startsWith(":")) port = tail.slice(1);
    else if (tail !== "") return fail(`malformed IPv6 origin "${trimmed}"`);
  } else {
    const colon = authority.lastIndexOf(":");
    if (colon >= 0) [host, port] = [authority.slice(0, colon), authority.slice(colon + 1)];
    else host = authority;
  }
  if (!host) return fail(`origin "${trimmed}" has no host`);
  let portNumber = null;
  if (port !== null) {
    portNumber = /^\d{1,5}$/.test(port) ? Number(port) : NaN;
    if (!(portNumber >= 1 && portNumber <= 65535)) return fail(`invalid port in origin "${trimmed}"`);
  }
  if (!isLoopbackHost(host)) {
    return fail(
      `refusing to nuke non-loopback origin "${trimmed}"; allowed hosts are ` +
        "localhost, *.localhost, 127.0.0.0/8, and [::1]",
    );
  }
  const displayHost = host.includes(":") ? `[${host}]` : host;
  const suffix = portNumber !== null && portNumber !== defaultPort ? `:${portNumber}` : "";
  return { ok: true, origin: `${scheme}://${displayHost}${suffix}` };
}

/** Split values into valid ports and rejected values. */
function parsePorts(values) {
  const ports = [];
  const rejected = [];
  for (const value of values) {
    if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 65535) ports.push(value);
    else rejected.push(value);
  }
  return { ports, rejected };
}

/**
 * Validate a requested port list: keep integers in 1–65535, sort, de-duplicate,
 * and cap at 1024 ports. Anything other than an array falls back to the
 * default development ports.
 *
 * @param {unknown} requested
 * @returns {{ ports: number[], rejected: unknown[], truncated: boolean }}
 */
export function planPortScan(requested) {
  const { ports, rejected } = Array.isArray(requested)
    ? parsePorts(requested)
    : { ports: [...DEFAULT_SCAN_PORTS], rejected: [] };
  const unique = [...new Set(ports)].sort((a, b) => a - b);
  return { ports: unique.slice(0, MAX_SCAN_PORTS), rejected, truncated: unique.length > MAX_SCAN_PORTS };
}

/**
 * Run a scan plan against a probe and return the open ports in order. The
 * probe only ever receives ports; the host is always `127.0.0.1`.
 *
 * @param {{ ports: number[] }} plan
 * @param {(port: number) => boolean} isOpen
 * @returns {number[]}
 */
export function scanPorts(plan, isOpen) {
  return plan.ports.filter((port) => isOpen(port));
}

/**
 * A best-effort label for a well-known development port.
 * @param {number} port
 * @returns {string}
 */
export function serviceLabel(port) {
  return SERVICE_LABELS[port] ?? "unknown";
}

/**
 * Toggle the effective color scheme. `system` is treated as light (the CSS
 * initial value of `prefers-color-scheme`), so toggling it yields dark.
 *
 * @param {string} current
 * @returns {{ ok: true, from: string, to: string } | { ok: false, error: string }}
 */
export function nextTheme(current) {
  const normalized = String(current).trim().toLowerCase();
  const table = { dark: "light", light: "dark", system: "dark" };
  if (!Object.hasOwn(table, normalized)) {
    return { ok: false, error: `unknown theme "${normalized}": expected dark, light, or system` };
  }
  return { ok: true, from: normalized, to: table[normalized] };
}

/**
 * Cycle the device pixel ratio through 1 → 2 → 3 → 1. Off-step values snap
 * upward to the next step.
 *
 * @param {number} current
 * @returns {{ ok: true, to: number } | { ok: false, error: string }}
 */
export function nextDpr(current) {
  if (typeof current !== "number" || !Number.isFinite(current) || current <= 0) {
    return { ok: false, error: "dpr must be a positive, finite number" };
  }
  return { ok: true, to: DPR_STEPS.find((step) => step > current + 1e-9) ?? DPR_STEPS[0] };
}

const stringParam = (params, key, fallback) => (typeof params[key] === "string" ? params[key] : fallback);

/**
 * Execute a command deterministically. Optional context is read from
 * `params`: `origin` (nuke), `ports` and `open` (port scan, via a fixture
 * probe), `theme`, and `dpr`.
 *
 * @param {Command} command
 * @param {object} [params]
 * @returns {object} `{ command, ok, ... }` on success or `{ command, ok: false, error }`.
 */
export function executeCommand(command, params = {}) {
  const ok = (fields) => ({ command: command.id, ok: true, ...fields });
  const fail = (error) => ({ command: command.id, ok: false, error });
  switch (command.action.type) {
    case "nuke-origin": {
      const parsed = parseLoopbackOrigin(stringParam(params, "origin", DEFAULT_ORIGIN));
      if (!parsed.ok) return fail(parsed.error);
      return ok({
        origin: parsed.origin,
        cleared: [...NUKED_STORAGE],
        blastRadius:
          `Clears client-side state for ${parsed.origin} only. Other origins, ` +
          "history, bookmarks, and saved passwords are untouched.",
      });
    }
    case "scan-ports": {
      const plan = planPortScan(params.ports);
      const fixture = Array.isArray(params.open) ? parsePorts(params.open).ports : FIXTURE_OPEN_PORTS;
      const open = scanPorts(plan, (port) => fixture.includes(port));
      return ok({
        host: "127.0.0.1",
        scanned: plan.ports,
        open: open.map((port) => ({ port, service: serviceLabel(port) })),
        closed: plan.ports.length - open.length,
        rejected: plan.rejected,
        truncated: plan.truncated,
      });
    }
    case "toggle-theme": {
      const next = nextTheme(stringParam(params, "theme", "dark"));
      if (!next.ok) return fail(next.error);
      return ok({ from: next.from, to: next.to, pref: THEME_PREF, value: next.to === "dark" ? 0 : 1 });
    }
    case "toggle-dpr": {
      if (params.dpr !== undefined && typeof params.dpr !== "number") return fail("dpr must be a number");
      const from = params.dpr ?? 1;
      const next = nextDpr(from);
      if (!next.ok) return fail(next.error);
      return ok({ from, to: next.to, pref: DPR_PREF, value: next.to.toFixed(1) });
    }
    case "slot":
      return ok({ kind: "slot", target: command.action.target, dispatch: "capability.execute" });
    case "browser":
      return ok({ kind: "browser", target: command.action.target });
    default:
      return fail(`unknown action "${command.action.type}"`);
  }
}

// ---------------------------------------------------------------------------
// Sample
// ---------------------------------------------------------------------------

/**
 * Open the bar, type `query`, replay `keys`, and report the visible state.
 * When a key executes a command, the reported view is the one the user saw
 * when confirming it, and `executed` carries the command's effect.
 *
 * @param {{ query?: string, keys?: string[], origin?: string, ports?: number[], open?: number[], theme?: string, dpr?: number }} [params]
 * @returns {object}
 */
function runBar(params = {}) {
  const p = params && typeof params === "object" ? params : {};
  const bar = new CommandBar();
  bar.press("Cmd+K");
  bar.setQuery(stringParam(p, "query", ""));

  let view = bar.snapshot();
  let executed = null;
  for (const key of Array.isArray(p.keys) ? p.keys : []) {
    if (typeof key !== "string") continue;
    const before = bar.snapshot();
    const outcome = bar.press(key);
    if (outcome.type === "execute") {
      view = before;
      executed = executeCommand(outcome.command, p);
    } else {
      view = bar.snapshot();
    }
  }

  const latencyMs = modeledLatencyMs(view.cells);
  const active = view.activeMatch();
  return {
    latencyMs,
    commands: COMMANDS.length,
    fuzzy: true,
    query: view.query,
    open: view.isOpen,
    matched: view.matches.map((m) => ({
      command: COMMANDS[m.index].id,
      title: COMMANDS[m.index].title,
      category: COMMANDS[m.index].category,
      score: m.score,
      positions: m.positions,
    })),
    emptyState: view.isEmptyState() ? emptyStateMessage(view.query) : null,
    active: active ? view.active : null,
    activeCommand: active ? COMMANDS[active.index].id : null,
    executed,
    telemetry: {
      cells: view.cells,
      latencyMs,
      budgetMs: BUDGET_MS,
      withinBudget: latencyMs < BUDGET_MS,
      model: "50 ns per DP cell",
    },
  };
}

export default {
  id: "m11",
  name: "Raycast Command Bar",
  summary: "A zero-dependency Cmd+K fuzzy command bar with origin nuke, port scanner, and toggles.",
  keyboardShortcut: "Cmd+K",
  targetFiles: [
    "browser-ui/src/capabilities/m11-raycast-command-bar/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m11_raycast_command_bar.rs",
    "docs/specs/m11.md",
  ],

  /**
   * Health check.
   * @returns {{ id: string, name: string, ok: boolean }}
   */
  ping() {
    return { id: this.id, name: this.name, ok: true };
  },

  /**
   * Describe this capability and the commands it exposes.
   * @returns {{ id: string, name: string, summary: string, keyboardShortcut: string, targetFiles: string[], commands: { id: string, title: string, category: string }[] }}
   */
  describe() {
    return {
      id: this.id,
      name: this.name,
      summary: this.summary,
      keyboardShortcut: this.keyboardShortcut,
      targetFiles: this.targetFiles,
      commands: COMMANDS.map(({ id, title, category }) => ({ id, title, category })),
    };
  },

  /**
   * Run a deterministic, offline command-bar session.
   * @param {{ query?: string, keys?: string[], origin?: string, ports?: number[], open?: number[], theme?: string, dpr?: number }} [params]
   * @returns {object} The spec's `capability.execute` payload (camelCase keys).
   */
  executeSample(params = {}) {
    return runBar(params);
  },
};

export { COMMAND_IDS };
