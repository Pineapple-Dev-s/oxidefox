/**
 * m03 — Console Error Pipe.
 *
 * Real-time pipe of localhost errors, unhandled rejections, and HTTP 5xx
 * responses to AI agents. Traps are located, truncated, redacted,
 * fingerprinted, and deduplicated so agents receive signal, not repeat noise.
 *
 * The pure pipeline (`createPipe`, `runPipe`, and the helpers they use) is a
 * byte-for-byte twin of
 * `crates/oxidefox-daemon/src/capabilities/m03_console_error_pipe.rs`;
 * `scripts/parity.mjs` checks that both sides return identical JSON.
 * `installConsolePipe` adds the live page hooks on top of it.
 */

import { fnv1a } from "../../core/color.mjs";

/** Messages longer than this (in code points) are truncated. */
export const MAX_MESSAGE = 2000;
/** Default number of fingerprints kept in the dedup LRU. */
export const DEFAULT_CAPACITY = 256;
/** Upper bound for a caller-supplied LRU capacity. */
export const MAX_CAPACITY = 4096;
/** Traps beyond this many in one burst are dropped (backpressure). */
export const MAX_BURST = 1024;

const DELIMITERS = new Set([" ", "\t", "\n", "\r", '"', "'", "`", ",", ";", "(", ")", "<", ">", "[", "]", "&", "{", "}", "?"]);
const WHITESPACE = new Set([" ", "\t", "\n", "\r", "\u000b", "\u000c"]);
const SENSITIVE_FRAGMENTS = ["token", "secret", "password", "passwd", "apikey", "auth", "session", "cookie", "credential", "privatekey"];
const KEY_PREFIXES = ["sk_live_", "sk_test_", "rk_live_", "ghp_", "gho_", "ghs_", "github_pat_", "xoxb-", "xoxp-"];
const URL_SCHEMES = new Set(["http", "https", "ws", "wss", "file", "data", "blob"]);
const REDACTED = "[REDACTED]";

const isAsciiAlnum = (c) => /^[A-Za-z0-9]$/.test(c);
const isAsciiDigit = (c) => c >= "0" && c <= "9";
const isHexDigit = (c) => /^[0-9A-Fa-f]$/.test(c);
const isWordChar = (c) => isAsciiAlnum(c) || c === "_" || c === "-";
const asciiLower = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
const asciiUpper = (s) => s.replace(/[a-z]/g, (c) => c.toUpperCase());

/** Trim the shared ASCII whitespace set from both ends. */
function trimWs(s) {
  const chars = Array.from(s);
  let start = 0;
  let end = chars.length;
  while (start < end && WHITESPACE.has(chars[start])) start += 1;
  while (end > start && WHITESPACE.has(chars[end - 1])) end -= 1;
  return chars.slice(start, end).join("");
}

/** Parse a non-empty run of ASCII digits that fits in a u32, else `null`. */
function parseU32(s) {
  if (!/^[0-9]+$/.test(s)) return null;
  const n = Number(s);
  return n <= 0xffffffff ? n : null;
}

/** Own-property lookup on a plain object; anything else yields `undefined`. */
function field(value, key) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;
}

function strField(value, key) {
  const v = field(value, key);
  return typeof v === "string" ? v : undefined;
}

function numField(value, key) {
  const v = field(value, key);
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return 0;
  return Math.trunc(Math.min(v, 0xffffffff));
}

/**
 * Whether a key name (as in `key=value`) marks a secret.
 * @param {string} key
 * @returns {boolean}
 */
export function isSensitiveKey(key) {
  const squashed = asciiLower(Array.from(key).filter(isAsciiAlnum).join(""));
  return squashed !== "" && SENSITIVE_FRAGMENTS.some((f) => squashed.includes(f));
}

function redactToken(token, prev) {
  const lowerToken = asciiLower(token);
  if (lowerToken === "bearer" || lowerToken === "basic") return token;
  if (prev !== null) {
    const lower = asciiLower(prev);
    if (lower === "bearer" || lower === "basic") return REDACTED;
    if (prev.endsWith(":") || prev.endsWith("=")) {
      if (isSensitiveKey(prev.slice(0, -1))) return REDACTED;
    }
  }
  const eq = token.indexOf("=");
  if (eq > 0 && token.length > eq + 1 && isSensitiveKey(token.slice(0, eq))) {
    return `${token.slice(0, eq)}=${REDACTED}`;
  }
  const colon = token.indexOf(":");
  if (colon > 0) {
    const key = token.slice(0, colon);
    const wordy = /^[A-Za-z_-]+$/.test(key);
    if (wordy && !URL_SCHEMES.has(asciiLower(key)) && token.length > colon + 1 && isSensitiveKey(key)) {
      return `${key}:${REDACTED}`;
    }
  }
  if (/^[A-Za-z0-9._-]+$/.test(token) && token.startsWith("eyJ") && token.split(".").length === 3 && token.length >= 20) {
    return "[REDACTED:jwt]";
  }
  if (KEY_PREFIXES.some((p) => token.startsWith(p) && token.length > p.length)) return "[REDACTED:key]";
  if (/^AKIA[A-Z0-9]{16}$/.test(token)) return "[REDACTED:key]";
  if (token.length >= 32 && !token.startsWith("/") && /^[A-Za-z0-9+/=_-]+$/.test(token)) {
    const digits = (token.match(/[0-9]/g) ?? []).length;
    const letters = (token.match(/[A-Za-z]/g) ?? []).length;
    if (digits >= 6 && letters >= 6) return "[REDACTED:secret]";
  }
  return token;
}

/**
 * Redact secrets from a message, token by token.
 * @param {string} message
 * @returns {{ text: string, count: number }}
 */
export function redact(message) {
  const chars = Array.from(message);
  let text = "";
  let count = 0;
  let prev = null;
  let i = 0;
  while (i < chars.length) {
    if (DELIMITERS.has(chars[i])) {
      text += chars[i];
      i += 1;
      continue;
    }
    const start = i;
    while (i < chars.length && !DELIMITERS.has(chars[i])) i += 1;
    const token = chars.slice(start, i).join("");
    const replaced = redactToken(token, prev);
    if (replaced !== token) count += 1;
    text += replaced;
    prev = token;
  }
  return { text, count };
}

/**
 * Normalize volatile segments (ids, numbers, whitespace) for fingerprinting.
 * @param {string} text
 * @returns {string}
 */
export function normalize(text) {
  const chars = Array.from(text);
  let out = "";
  let i = 0;
  while (i < chars.length) {
    const c = chars[i];
    if (WHITESPACE.has(c)) {
      while (i < chars.length && WHITESPACE.has(chars[i])) i += 1;
      out += " ";
      continue;
    }
    if (!isWordChar(c)) {
      out += c;
      i += 1;
      continue;
    }
    const start = i;
    while (i < chars.length && isWordChar(chars[i])) i += 1;
    const word = chars.slice(start, i);
    const hexish = word.every((ch) => isHexDigit(ch) || ch === "-");
    const hexDigits = word.filter(isHexDigit).length;
    if (hexish && hexDigits >= 8 && word.some(isAsciiDigit)) {
      out += "<id>";
      continue;
    }
    let j = 0;
    while (j < word.length) {
      if (isAsciiDigit(word[j])) {
        while (j < word.length && isAsciiDigit(word[j])) j += 1;
        out += "<n>";
      } else {
        out += word[j];
        j += 1;
      }
    }
  }
  return out.replace(/^ +| +$/g, "");
}

function stripQuery(url) {
  const idx = url.search(/[?#]/);
  return idx === -1 ? url : url.slice(0, idx);
}

/**
 * Stable fingerprint of a (truncated, redacted) trap. Line and column are
 * excluded so rebuilds do not split one error into many.
 * @param {string} level
 * @param {string} message
 * @param {string} source
 * @returns {string} 8-digit FNV-1a hex
 */
export function fingerprint(level, message, source) {
  return fnv1a(`${level}|${normalize(message)}|${normalize(stripQuery(source))}`);
}

/**
 * Parse the first `url:line:column` frame of a V8 or Gecko stack.
 * @param {string} stack
 * @returns {[string, number, number] | null}
 */
export function parseStack(stack) {
  for (const raw of stack.split("\n")) {
    const line = trimWs(raw).replace(/\)+$/, "");
    const c2 = line.lastIndexOf(":");
    if (c2 === -1) continue;
    const rest = line.slice(0, c2);
    const c1 = rest.lastIndexOf(":");
    if (c1 === -1) continue;
    const ln = parseU32(rest.slice(c1 + 1));
    const col = parseU32(line.slice(c2 + 1));
    if (ln === null || col === null) continue;
    const urlPart = rest.slice(0, c1);
    let url;
    if (urlPart.lastIndexOf("(") !== -1) url = urlPart.slice(urlPart.lastIndexOf("(") + 1);
    else if (urlPart.lastIndexOf("@") !== -1) url = urlPart.slice(urlPart.lastIndexOf("@") + 1);
    else url = trimWs(urlPart).replace(/^(at )+/, "");
    url = trimWs(url);
    if (url !== "") return [url, ln, col];
  }
  return null;
}

function originOf(url) {
  const sep = url.indexOf("://");
  if (sep === -1) return null;
  const scheme = url.slice(0, sep);
  if (scheme !== "http" && scheme !== "https") return null;
  const rest = url.slice(sep + 3);
  const end = rest.search(/[/?#]/);
  return `${scheme}://${end === -1 ? rest : rest.slice(0, end)}`;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/**
 * Decode one base64-VLQ source-map segment.
 * @param {string} segment
 * @returns {number[] | null} `null` on invalid input
 */
export function decodeVlq(segment) {
  const values = [];
  let value = 0;
  let shift = 0;
  for (const c of segment) {
    const digit = B64.indexOf(c);
    if (digit === -1 || c.length !== 1) return null;
    value += (digit % 32) * 2 ** shift;
    if (digit >= 32) {
      shift += 5;
      if (shift > 30) return null;
    } else {
      const magnitude = Math.floor(value / 2);
      values.push(value % 2 === 1 ? -magnitude : magnitude);
      value = 0;
      shift = 0;
    }
  }
  return shift === 0 ? values : null;
}

/**
 * Resolve a 1-based generated position through a v3 source map.
 * @param {object} map `{ sources, mappings }`
 * @param {number} line 1-based generated line
 * @param {number} column 1-based generated column
 * @returns {[string, number, number] | null} original source, line, column (1-based)
 */
export function resolveSourceMap(map, line, column) {
  const mappings = strField(map, "mappings");
  const sources = field(map, "sources");
  if (mappings === undefined || !Array.isArray(sources) || line === 0) return null;
  const targetLine = line - 1;
  const targetCol = Math.max(0, column - 1);
  let src = 0;
  let oline = 0;
  let ocol = 0;
  let best = null;
  const lines = mappings.split(";");
  for (let genLine = 0; genLine < lines.length; genLine += 1) {
    let gcol = 0;
    for (const seg of lines[genLine].split(",")) {
      if (seg === "") continue;
      const fields = decodeVlq(seg);
      if (fields === null || fields.length === 0) return null;
      gcol += fields[0];
      if (fields.length >= 4) {
        src += fields[1];
        oline += fields[2];
        ocol += fields[3];
        if (genLine === targetLine && gcol <= targetCol && (best === null || gcol >= best[0])) {
          best = [gcol, src, oline, ocol];
        }
      }
    }
    if (genLine >= targetLine) break;
  }
  if (best === null) return null;
  const [, s, l, c] = best;
  const limit = 0xffffffff - 1;
  if (l < 0 || l > limit || c < 0 || c > limit || s < 0) return null;
  const name = sources[s];
  return typeof name === "string" ? [name, l + 1, c + 1] : null;
}

/** UTF-8 byte comparison, matching the Rust `BTreeMap` key order. */
function byteCompare(a, b) {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  for (let i = 0; i < Math.min(ea.length, eb.length); i += 1) {
    if (ea[i] !== eb[i]) return ea[i] - eb[i];
  }
  return ea.length - eb.length;
}

function findMap(maps, source) {
  if (!maps || typeof maps !== "object" || Array.isArray(maps)) return undefined;
  const bare = stripQuery(source);
  const direct = field(maps, bare);
  if (direct !== undefined) return direct;
  const base = bare.split("/").pop();
  const key = Object.keys(maps)
    .sort(byteCompare)
    .find((k) => stripQuery(k).split("/").pop() === base);
  return key === undefined ? undefined : maps[key];
}

/**
 * Normalize a raw trap into a feed entry (before deduplication).
 * @param {unknown} raw `{ level, message, source, line, column, stack, kind, crossOrigin }`
 * @param {{ pageOrigin?: string, sourceMaps?: object }} [context]
 * @returns {object} ConsoleTrap with `count`, `crossOrigin`, `truncated`, `redactions`, optional `original`
 */
export function buildTrap(raw, { pageOrigin, sourceMaps } = {}) {
  const level = strField(raw, "level") ?? "error";
  let source = strField(raw, "source") ?? "";
  let line = numField(raw, "line");
  let column = numField(raw, "column");
  if (source === "" || line === 0) {
    const stack = strField(raw, "stack");
    const frame = stack === undefined ? null : parseStack(stack);
    if (frame) {
      if (source === "") source = frame[0];
      if (line === 0) [, line, column] = frame;
    }
  }
  const rawChars = Array.from(strField(raw, "message") ?? "");
  const truncated = rawChars.length > MAX_MESSAGE;
  const { text: message, count: redactions } = redact(rawChars.slice(0, MAX_MESSAGE).join(""));
  const kind = strField(raw, "kind") ?? (level === "network" ? "network" : "console");
  const opaque = ["Script error.", "Script error"].includes(trimWs(message));
  const srcOrigin = originOf(source);
  const crossOrigin =
    field(raw, "crossOrigin") === true ||
    opaque ||
    (pageOrigin !== undefined && srcOrigin !== null && pageOrigin.replace(/\/+$/, "") !== srcOrigin);
  const map = findMap(sourceMaps, source);
  const original = map === undefined ? null : resolveSourceMap(map, line, column);
  const trap = {
    kind,
    level,
    message,
    source,
    line,
    column,
    fingerprint: fingerprint(level, message, source),
    count: 1,
    crossOrigin,
    truncated,
    redactions,
  };
  if (original) trap.original = { source: original[0], line: original[1], column: original[2] };
  return trap;
}

/**
 * Turn sniffer records with a 5xx status into raw `network` traps.
 * @param {object[]} records m08 sniffer records (`method`, `url`, `status`)
 * @returns {object[]}
 */
export function networkTraps(records) {
  return records
    .filter((r) => numField(r, "status") >= 500)
    .map((r) => {
      const method = asciiUpper(strField(r, "method") ?? "GET");
      const url = strField(r, "url") ?? "";
      return { kind: "network", level: "network", message: `HTTP ${numField(r, "status")} ${method} ${url}`, source: url };
    });
}

/**
 * Create a stateful dedup pipe: a bounded LRU of fingerprints whose entries
 * point at the first forwarded trap, so repeats bump its `count`.
 * @param {{ capacity?: number, pageOrigin?: string, sourceMaps?: object, seen?: string[] }} [options]
 */
export function createPipe({ capacity = DEFAULT_CAPACITY, pageOrigin, sourceMaps, seen = [] } = {}) {
  /** @type {{ fp: string, trap: object | null }[]} oldest first */
  const lru = seen.map((fp) => ({ fp, trap: null }));
  while (lru.length > capacity) lru.shift();
  const stats = { collapsed: 0, evicted: 0 };
  return {
    stats,
    /**
     * Process one raw trap.
     * @returns {{ forwarded: boolean, trap: object }} the new trap, or the original it collapsed into
     */
    push(raw) {
      const trap = buildTrap(raw, { pageOrigin, sourceMaps });
      const pos = lru.findIndex((e) => e.fp === trap.fingerprint);
      if (pos !== -1) {
        const [entry] = lru.splice(pos, 1);
        if (entry.trap) entry.trap.count += 1;
        lru.push(entry);
        stats.collapsed += 1;
        return { forwarded: false, trap: entry.trap ?? trap };
      }
      lru.push({ fp: trap.fingerprint, trap });
      if (lru.length > capacity) {
        lru.shift();
        stats.evicted += 1;
      }
      return { forwarded: true, trap };
    },
    /** Fingerprints currently remembered, oldest first. */
    fingerprints() {
      return lru.map((e) => e.fp);
    },
  };
}

/** Built-in deterministic burst; mirrors `sample_input()` in Rust. */
export const SAMPLE_INPUT = Object.freeze({
  pageOrigin: "http://localhost:3000",
  traps: [
    { level: "error", message: "TypeError: Cannot read properties of undefined (reading 'map')", source: "http://localhost:3000/static/app.3f9a2b1c.js?v=17", line: 12, column: 4 },
    { level: "error", message: "TypeError: Cannot read properties of undefined (reading 'map')", source: "http://localhost:3000/static/app.3f9a2b1c.js?v=18", line: 14, column: 9 },
    {
      level: "error",
      kind: "rejection",
      message:
        "Unhandled rejection: Error: fetch failed for user 42 with token=sk_live_abcdef123456 Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiI0MiJ9.c2lnbmF0dXJl",
      stack: "Error: fetch failed\n    at loadUser (http://localhost:3000/static/app.js:3:15)\n    at async main (http://localhost:3000/static/app.js:9:2)",
    },
    { level: "warn", message: 'Warning: Each child in a list should have a unique "key" prop.' },
    { level: "error", message: "Script error.", source: "https://cdn.example.com/widget.js" },
  ],
  records: [
    { method: "get", url: "http://localhost:3000/api/users?page=2", status: 503 },
    { method: "GET", url: "http://localhost:3000/api/health", status: 200 },
    { method: "GET", url: "http://localhost:3000/api/users?page=3", status: 503 },
  ],
  sourceMaps: {
    "http://localhost:3000/static/app.js": { version: 3, sources: ["src/api/user.ts"], names: [], mappings: ";;cAyCQ" },
  },
});

/** Args-style lookup: nested `params` first, then the top level; `null` is absent. */
function arg(params, key) {
  const nested = field(params, "params");
  const fromNested = field(nested, key);
  const v = fromNested !== undefined && fromNested !== null ? fromNested : field(params, key);
  return v === null ? undefined : v;
}

/**
 * Run a whole burst through a fresh pipe — the deterministic `execute_sample`.
 * @param {object} [params] `{ trap?, traps?, records?, sourceMaps?, pageOrigin?, capacity?, seen? }`
 * @returns {object}
 */
export function runPipe(params = {}) {
  const hasInput = Array.isArray(arg(params, "traps")) || Array.isArray(arg(params, "records")) || arg(params, "trap") !== undefined;
  const src = hasInput ? params : SAMPLE_INPUT;
  const cap = arg(params, "capacity");
  const capacity = typeof cap === "number" && Number.isFinite(cap) ? Math.trunc(Math.min(Math.max(cap, 1), MAX_CAPACITY)) : DEFAULT_CAPACITY;
  const nonBlank = (v) => (typeof v === "string" && v.trim() !== "" ? v : undefined);
  const pageOrigin = nonBlank(arg(params, "pageOrigin")) ?? nonBlank(arg(src, "pageOrigin"));
  const seenArg = arg(params, "seen");
  const seen = Array.isArray(seenArg) ? seenArg.filter((s) => typeof s === "string") : [];

  const raw = [];
  const single = arg(src, "trap");
  if (single !== undefined) raw.push(single);
  const traps = arg(src, "traps");
  if (Array.isArray(traps)) raw.push(...traps);
  const records = arg(src, "records");
  raw.push(...networkTraps(Array.isArray(records) ? records : []));
  const captured = raw.length;
  const dropped = Math.max(0, captured - MAX_BURST);

  const pipe = createPipe({ capacity, pageOrigin, sourceMaps: arg(src, "sourceMaps"), seen });
  const feed = [];
  let lastDuplicate = false;
  for (const r of raw.slice(0, MAX_BURST)) {
    const { forwarded, trap } = pipe.push(r);
    lastDuplicate = !forwarded;
    if (forwarded) feed.push(trap);
  }
  const first = feed[0];
  let sample = "";
  if (first) {
    if (first.original) sample = `${first.message} at ${first.original.source}:${first.original.line}:${first.original.column}`;
    else if (first.line === 0) sample = first.source === "" ? first.message : `${first.message} at ${first.source}`;
    else sample = `${first.message} at ${first.source}:${first.line}:${first.column}`;
  }
  const out = {
    captured,
    forwarded: feed.length,
    collapsed: pipe.stats.collapsed,
    deduplicated: lastDuplicate,
    dropped,
    evicted: pipe.stats.evicted,
    capacity,
    redactions: feed.reduce((sum, t) => sum + t.redactions, 0),
    feed,
    fingerprints: pipe.fingerprints(),
    sample,
  };
  if (!hasInput) out.notes = ["No traps were supplied; used the built-in deterministic burst."];
  return out;
}

function describeValue(value) {
  if (typeof value === "string") return value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/**
 * Install the live hooks on a page: wrap `console.error`/`console.warn`,
 * listen for `error` and `unhandledrejection`, and (optionally) subscribe to
 * an m08 sniffer for 5xx responses. Forwarded traps are emitted on the event
 * bus as `m03:trap`; collapsed repeats as `m03:repeat`.
 *
 * The pipe is outbound-only: it never evaluates page content.
 *
 * @param {object} [options]
 * @param {object} [options.target=globalThis] window-like object
 * @param {{ emit(topic: string, payload: unknown): void }} [options.bus]
 * @param {{ subscribe(listener: (record: object) => void): () => void }} [options.sniffer] m08 sniffer
 * @param {boolean} [options.warn=true] also capture `console.warn`
 * @param {number} [options.capacity]
 * @param {object} [options.sourceMaps]
 * @param {(trap: object, forwarded: boolean) => void} [options.onTrap]
 * @returns {{ pipe: ReturnType<typeof createPipe>, feed: object[], restore(): void }}
 */
export function installConsolePipe({ target = globalThis, bus, sniffer, warn = true, capacity, sourceMaps, onTrap } = {}) {
  const pageOrigin = typeof target.location?.origin === "string" ? target.location.origin : undefined;
  const pipe = createPipe({ capacity, pageOrigin, sourceMaps });
  const feed = [];
  const cleanups = [];
  let reentrant = false;

  const handle = (raw) => {
    if (reentrant) return;
    reentrant = true;
    try {
      const { forwarded, trap } = pipe.push(raw);
      if (forwarded) {
        feed.push(trap);
        if (feed.length > MAX_BURST) feed.shift();
      }
      bus?.emit(forwarded ? "m03:trap" : "m03:repeat", trap);
      onTrap?.(trap, forwarded);
    } catch {
      // The pipe must never break the page's own error handling.
    } finally {
      reentrant = false;
    }
  };

  const consoleObj = target.console;
  for (const level of warn ? ["error", "warn"] : ["error"]) {
    const original = consoleObj?.[level];
    if (typeof original !== "function") continue;
    consoleObj[level] = function patched(...args) {
      const err = args.find((a) => a instanceof Error);
      handle({ level, message: args.map(describeValue).join(" "), stack: err?.stack });
      return original.apply(this, args);
    };
    cleanups.push(() => {
      consoleObj[level] = original;
    });
  }

  if (typeof target.addEventListener === "function") {
    const onError = (event) => {
      handle({
        level: "error",
        kind: "error",
        message: event.message ?? describeValue(event.error),
        source: event.filename ?? "",
        line: event.lineno ?? 0,
        column: event.colno ?? 0,
        stack: event.error?.stack,
      });
    };
    const onRejection = (event) => {
      const reason = event.reason;
      handle({ level: "error", kind: "rejection", message: `Unhandled rejection: ${describeValue(reason)}`, stack: reason?.stack });
    };
    target.addEventListener("error", onError);
    target.addEventListener("unhandledrejection", onRejection);
    cleanups.push(() => {
      target.removeEventListener?.("error", onError);
      target.removeEventListener?.("unhandledrejection", onRejection);
    });
  }

  if (sniffer && typeof sniffer.subscribe === "function") {
    const unsubscribe = sniffer.subscribe((record) => {
      for (const raw of networkTraps([record])) handle(raw);
    });
    cleanups.push(unsubscribe);
  }

  return {
    pipe,
    feed,
    restore() {
      while (cleanups.length) cleanups.pop()();
    },
  };
}

export default {
  id: "m03",
  name: "Console Error Pipe",
  summary: "Deduplicate localhost errors, unhandled rejections, and 5xx responses into a clean AI feed.",
  keyboardShortcut: "Alt+E",
  targetFiles: [
    "browser-ui/src/capabilities/m03-console-error-pipe/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m03_console_error_pipe.rs",
    "docs/specs/m03.md",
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
    return runPipe(params);
  },
};
