// @ts-check
/**
 * devtools-bridge.mjs
 *
 * Pure helpers for the DevTools panel: HAR entries → m08 `NetworkRecord`s,
 * and the page-world console hook used by m03 (installed with
 * `devtools.inspectedWindow.eval`, which runs in the page's own realm and is
 * not subject to the page's CSP).
 */

import { REDACTED, redactHeaders } from "../capabilities/m08-network-to-code/index.mjs";
import { redactUrl } from "../core/dom-distiller.mjs";

/** Largest response body kept per request, in characters. */
export const MAX_BODY_CHARS = 262144;

/**
 * Convert a HAR header list to a plain object (last value wins).
 * @param {{ name: string, value: string }[] | undefined} list
 * @returns {Record<string, string>}
 */
export function headerObject(list) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const { name, value } of list ?? []) {
    if (typeof name === "string") out[name.toLowerCase()] = String(value ?? "");
  }
  return out;
}

/**
 * Build an m08 `NetworkRecord` from a HAR entry and its response body.
 * @param {any} har  A HAR 1.2 entry (`devtools.network.onRequestFinished`).
 * @param {number} seq  Capture order, from 1.
 * @param {string | null} body  Response text (`request.getContent()`), if any.
 * @returns {object}
 */
export function harToRecord(har, seq, body) {
  const responseHeaders = headerObject(har?.response?.headers);
  const contentType = har?.response?.content?.mimeType ?? responseHeaders["content-type"] ?? "";
  const text = typeof body === "string" ? body : null;
  return {
    seq,
    source: "fetch",
    method: String(har?.request?.method ?? "GET").toUpperCase(),
    url: String(har?.request?.url ?? ""),
    status: Number(har?.response?.status ?? 0),
    content_type: String(contentType),
    latency_ms: Math.round(Number(har?.time ?? 0)),
    request_body: String(har?.request?.postData?.text ?? ""),
    response_body: text !== null && text.length <= MAX_BODY_CHARS ? text : null,
    request_headers: redactHeaders(headerObject(har?.request?.headers)),
    response_headers: redactHeaders(responseHeaders),
  };
}

/**
 * Whether a record looks like a JSON API response worth turning into code.
 * @param {{ content_type: string, status: number }} record
 * @returns {boolean}
 */
export function isJsonRecord(record) {
  return /\bjson\b/i.test(record.content_type) && record.status >= 200 && record.status < 300;
}

/**
 * Page-world source that hooks `console.error`/`console.warn`, `error`, and
 * `unhandledrejection`, buffering raw traps in `window.__oxidefoxTraps`.
 * Idempotent; returns `"attached"` or `"already attached"`.
 */
export const CONSOLE_HOOK_SOURCE = `(() => {
  if (window.__oxidefoxHooked) return "already attached";
  window.__oxidefoxHooked = true;
  const buffer = (window.__oxidefoxTraps = window.__oxidefoxTraps || []);
  const push = (raw) => { if (buffer.length < 500) buffer.push(raw); };
  const describe = (v) => {
    if (v instanceof Error) return v.name + ": " + v.message;
    if (typeof v === "string") return v;
    try { return JSON.stringify(v); } catch (e) { return String(v); }
  };
  for (const level of ["error", "warn"]) {
    const original = console[level];
    console[level] = function (...args) {
      try {
        const err = args.find((a) => a instanceof Error);
        push({ level, message: args.map(describe).join(" ").slice(0, 4000), stack: err && err.stack });
      } catch (e) {}
      return original.apply(this, args);
    };
  }
  window.addEventListener("error", (e) => push({ level: "error", kind: "uncaught", message: String(e.message || "Script error"), stack: e.error && e.error.stack, source: e.filename, line: e.lineno, column: e.colno }));
  window.addEventListener("unhandledrejection", (e) => push({ level: "error", kind: "unhandledrejection", message: describe(e.reason), stack: e.reason && e.reason.stack }));
  return "attached";
})()`;

/** The console drain's fastest and slowest pace, in milliseconds. */
export const DRAIN_MS = Object.freeze({ min: 1000, max: 8000 });

/**
 * The wait before the next drain: back to 1 s as soon as the page logs an
 * error, doubling up to 8 s while it is quiet, so a DevTools window left
 * open on a calm page evaluates in it 8 times less often (H14).
 * @param {number} previous  the last wait
 * @param {number} drained  traps the last drain brought back
 * @returns {number}
 */
export function nextDrainDelay(previous, drained) {
  if (drained > 0 || !(previous >= DRAIN_MS.min)) return DRAIN_MS.min;
  return Math.min(previous * 2, DRAIN_MS.max);
}

/** Page-world source that drains the trap buffer as a JSON string. */
export const DRAIN_SOURCE = `(() => { const t = window.__oxidefoxTraps || []; window.__oxidefoxTraps = []; return JSON.stringify(t); })()`;

/** Request headers a replay leaves out: set by the browser, not the page. */
const BROWSER_HEADERS = /^(host|connection|content-length|accept-encoding|user-agent|referer|origin|cookie|te|priority|upgrade-insecure-requests|sec-.*|:.*)$/i;

/**
 * Commands that replay a captured request: a `curl` line (POSIX shell
 * quoting) and a `fetch` call. Headers the browser sets itself are left
 * out, and redacted ones (tokens, cookies, credential query parameters such
 * as `?api_key=`) are listed in a comment so the user adds them by hand.
 * DevTools records arrive unredacted, so the address is redacted here too.
 * @param {{ method: string, url: string, request_body?: string, request_headers?: Record<string, string> }} record
 * @returns {{ curl: string, fetch: string, redacted: string[] }}
 */
export function replayCommands(record) {
  const method = String(record?.method ?? "GET").toUpperCase();
  const url = redactUrl(String(record?.url ?? ""));
  const body = String(record?.request_body ?? "");
  const headers = Object.entries(record?.request_headers ?? {}).filter(([name]) => !BROWSER_HEADERS.test(name));
  const redacted = headers.filter(([, value]) => value === REDACTED).map(([name]) => name);
  const query = url.includes("?") ? url.slice(url.indexOf("?") + 1).split("#")[0] : "";
  for (const pair of query.split("&")) {
    if (pair.endsWith(`=${REDACTED}`)) redacted.push(`?${pair.slice(0, pair.indexOf("="))}`);
  }
  const kept = headers.filter(([, value]) => value !== REDACTED);
  const sh = (text) => `'${String(text).replace(/'/g, "'\\''")}'`;
  const curl = [`curl ${method === "GET" ? "" : `-X ${method} `}${sh(url)}`]
    .concat(kept.map(([name, value]) => `  -H ${sh(`${name}: ${value}`)}`))
    .concat(body ? [`  --data-raw ${sh(body)}`] : [])
    .join(" \\\n");
  const init = [`method: ${JSON.stringify(method)}`];
  if (kept.length) init.push(`headers: ${JSON.stringify(Object.fromEntries(kept))}`);
  if (body) init.push(`body: ${JSON.stringify(body)}`);
  const fetch = `const res = await fetch(${JSON.stringify(url)}, { ${init.join(", ")} });\nconst data = await res.json();`;
  const note = redacted.length ? `# Redacted, add by hand: ${redacted.join(", ")}\n` : "";
  return { curl: `${note}${curl}`, fetch: `${note.replace(/^#/, "//")}${fetch}`, redacted };
}
