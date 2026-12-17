// @ts-check
/**
 * api-model.mjs
 *
 * Pure rules behind the API sandbox page (`pages/api.html`): the request
 * typed by the user becomes `browser.http.send` parameters (sent by the
 * launcher through curl, outside the browser: no cookies, no session), the
 * answer is shown readably, and the request can be copied as a `curl`
 * command or a `fetch` call. The history keeps the last requests on this
 * computer with their secrets masked.
 */

/** Methods the launcher sends. */
export const API_METHODS = Object.freeze(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

/** `storage.local` key of the history. */
export const API_HISTORY_KEY = "apiSandboxHistory";

/** Requests kept in the history. */
export const API_HISTORY_MAX = 20;

/** Body characters kept per history entry. */
export const API_HISTORY_BODY = 4000;

/** What replaces a secret header value in the history. */
export const MASK = "•••";

/**
 * `Name: value` lines → `[name, value]` pairs. Blank lines and `#` comments
 * are skipped; a line without `:` or with a bad name is reported (1-based).
 * @param {string} text
 * @returns {{ headers: [string, string][], bad: number[] }}
 */
export function parseHeaders(text) {
  const headers = [];
  const bad = [];
  String(text ?? "")
    .split(/\r?\n/)
    .forEach((line, i) => {
      const t = line.trim();
      if (!t || t.startsWith("#")) return;
      const at = t.indexOf(":");
      const name = at > 0 ? t.slice(0, at).trim() : "";
      if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(name)) {
        bad.push(i + 1);
        return;
      }
      headers.push([name, t.slice(at + 1).trim()]);
    });
  return { headers, bad };
}

/**
 * Whether `headers` has `name` (case-insensitive).
 * @param {[string, string][]} headers
 * @param {string} name
 */
export function hasHeader(headers, name) {
  return headers.some(([n]) => n.toLowerCase() === name.toLowerCase());
}

/**
 * Whether `text` is a JSON object or array.
 * @param {string} text
 */
export function looksLikeJson(text) {
  const t = String(text ?? "").trim();
  if (!/^[[{]/.test(t)) return false;
  try {
    JSON.parse(t);
    return true;
  } catch {
    return false;
  }
}

/**
 * The form → `browser.http.send` parameters, or the first problem found.
 * A JSON body without a `Content-Type` gets `application/json`; an address
 * without a scheme gets `https://`.
 * @param {{ method?: string, url?: string, headersText?: string, body?: string, follow?: boolean }} form
 * @returns {{ ok: true, params: { method: string, url: string, headers: [string, string][], body?: string, follow: boolean } } | { ok: false, error: string, line?: number }}
 */
export function buildRequest({ method = "GET", url = "", headersText = "", body = "", follow = false } = {}) {
  const m = String(method).toUpperCase();
  if (!API_METHODS.includes(m)) return { ok: false, error: "method" };
  let address = String(url).trim();
  if (!address) return { ok: false, error: "url" };
  if (!/^[a-z][a-z0-9+.-]*:/i.test(address)) address = `https://${address}`;
  let parsed;
  try {
    parsed = new URL(address);
  } catch {
    return { ok: false, error: "url" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { ok: false, error: "scheme" };
  const { headers, bad } = parseHeaders(headersText);
  if (bad.length > 0) return { ok: false, error: "header", line: bad[0] };
  const text = String(body ?? "");
  if (m === "HEAD" && text) return { ok: false, error: "head-body" };
  if (text && looksLikeJson(text) && !hasHeader(headers, "content-type")) headers.push(["Content-Type", "application/json"]);
  const params = { method: m, url: address, headers, follow: Boolean(follow) };
  if (text) params.body = text;
  return { ok: true, params };
}

/**
 * `value` quoted for a POSIX shell.
 * @param {string} value
 */
export function shellQuote(value) {
  const s = String(value);
  return /^[A-Za-z0-9_\-./:=@%+,]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * The request as a `curl` command (secrets included: it is for the user).
 * @param {{ method: string, url: string, headers: [string, string][], body?: string, follow?: boolean }} params
 */
export function curlCommand(params) {
  const parts = ["curl"];
  if (params.method === "HEAD") parts.push("-I");
  else if (params.method !== "GET") parts.push("-X", params.method);
  if (params.follow) parts.push("-L");
  for (const [name, value] of params.headers ?? []) parts.push("-H", shellQuote(`${name}: ${value}`));
  if (params.body) parts.push("--data-binary", shellQuote(params.body));
  parts.push(shellQuote(params.url));
  return parts.join(" ");
}

/**
 * The request as a JavaScript `fetch` call.
 * @param {{ method: string, url: string, headers: [string, string][], body?: string, follow?: boolean }} params
 */
export function fetchSnippet(params) {
  const init = { method: params.method };
  if ((params.headers ?? []).length > 0) init.headers = Object.fromEntries(params.headers);
  if (params.body) init.body = params.body;
  if (!params.follow) init.redirect = "manual";
  return `const response = await fetch(${JSON.stringify(params.url)}, ${JSON.stringify(init, null, 2)});\nconsole.log(response.status, await response.text());`;
}

/**
 * The value of header `name` in an answer.
 * @param {[string, string][]} headers
 * @param {string} name
 */
export function headerValue(headers, name) {
  const found = (headers ?? []).find(([n]) => String(n).toLowerCase() === name.toLowerCase());
  return found ? found[1] : "";
}

/**
 * The answer's body for display: JSON indented when it is JSON (by its
 * type or its content), as is otherwise.
 * @param {string} body
 * @param {[string, string][]} headers
 * @returns {{ text: string, json: boolean }}
 */
export function prettyBody(body, headers) {
  const text = String(body ?? "");
  const type = headerValue(headers, "content-type").toLowerCase();
  if (/\bjson\b|\+json/.test(type) || looksLikeJson(text)) {
    try {
      return { text: JSON.stringify(JSON.parse(text), null, 2), json: true };
    } catch {
      // Not valid JSON after all: shown as received.
    }
  }
  return { text, json: false };
}

/**
 * The family of a status code, for its colour.
 * @param {number} status
 * @returns {"ok" | "redirect" | "client" | "server" | "info"}
 */
export function statusKind(status) {
  if (status >= 500) return "server";
  if (status >= 400) return "client";
  if (status >= 300) return "redirect";
  if (status >= 200) return "ok";
  return "info";
}

/**
 * A byte count for people (`512 B`, `1.5 KB`, `2.0 MB`).
 * @param {number} bytes
 */
export function formatBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Whether a header carries a secret (its value is masked in the history).
 * @param {string} name
 */
export function secretHeader(name) {
  const n = String(name).toLowerCase();
  return /^(authorization|proxy-authorization|cookie|set-cookie)$/.test(n) || /token|secret|api-?key|password|session|auth/.test(n);
}

/**
 * `params` as kept in the history: secret header values and the address's
 * credentials and secret-looking query values masked, the body cut.
 * @param {{ method: string, url: string, headers: [string, string][], body?: string, follow?: boolean }} params
 */
export function historyEntry(params) {
  let url = params.url;
  try {
    const u = new URL(params.url);
    if (u.username || u.password) {
      u.username = u.username ? MASK : "";
      u.password = u.password ? MASK : "";
    }
    for (const key of [...u.searchParams.keys()]) if (secretHeader(key) || /^(key|sig|signature|code)$/i.test(key)) u.searchParams.set(key, MASK);
    url = u.toString();
  } catch {
    // Kept as typed.
  }
  return {
    method: params.method,
    url,
    headers: (params.headers ?? []).map(([n, v]) => [n, secretHeader(n) ? MASK : v]),
    body: String(params.body ?? "").slice(0, API_HISTORY_BODY),
    follow: Boolean(params.follow),
  };
}

/**
 * The history with `entry` first; the same method and address replace the
 * older one; at most {@link API_HISTORY_MAX}.
 * @param {unknown} history
 * @param {ReturnType<typeof historyEntry>} entry
 */
export function addHistory(history, entry) {
  const list = Array.isArray(history) ? history.filter((e) => e && typeof e.url === "string" && typeof e.method === "string") : [];
  return [entry, ...list.filter((e) => !(e.method === entry.method && e.url === entry.url))].slice(0, API_HISTORY_MAX);
}

/**
 * A history entry back into the form (masked values stay masked: the user
 * types the secret again).
 * @param {ReturnType<typeof historyEntry>} entry
 */
export function formFromEntry(entry) {
  return {
    method: API_METHODS.includes(entry?.method) ? entry.method : "GET",
    url: String(entry?.url ?? ""),
    headersText: (entry?.headers ?? []).map(([n, v]) => `${n}: ${v}`).join("\n"),
    body: String(entry?.body ?? ""),
    follow: Boolean(entry?.follow),
  };
}

/** The page's strings. */
export const API_STRINGS = Object.freeze({
  en: Object.freeze({
    title: "API sandbox",
    subtitle: "Requests sent by OxideFox outside the browser: no cookies, no logged-in session. Nothing is sent to anyone else.",
    method: "Method",
    url: "Address",
    send: "Send",
    sending: "Sending…",
    headers: "Headers (one per line, Name: value)",
    body: "Body",
    follow: "Follow redirects",
    response: "Response",
    responseHeaders: "Response headers",
    history: "Recent requests",
    historyNote: "Kept on this computer, secrets masked.",
    clearHistory: "Clear",
    copyCurl: "Copy as curl",
    copyFetch: "Copy as fetch",
    copyBody: "Copy response",
    copied: "Copied",
    empty: "Send a request to see its answer here.",
    binary: "Binary content (shown as text)",
    truncated: (size) => `Only the first 2 MB of ${size} are shown`,
    stats: (ms, size) => `${ms} ms · ${size}`,
    offline: "The API sandbox needs the OxideFox launcher (it sends the requests).",
    errors: Object.freeze({
      method: "Choose a method.",
      url: "Type a valid address.",
      scheme: "Only http:// and https:// addresses.",
      header: (line) => `Header line ${line}: write Name: value.`,
      "head-body": "A HEAD request has no body.",
    }),
  }),
  fr: Object.freeze({
    title: "Bac à sable d'API",
    subtitle: "Requêtes envoyées par OxideFox hors du navigateur : pas de cookies, pas de session connectée. Rien n'est envoyé à quelqu'un d'autre.",
    method: "Méthode",
    url: "Adresse",
    send: "Envoyer",
    sending: "Envoi…",
    headers: "En-têtes (un par ligne, Nom: valeur)",
    body: "Corps",
    follow: "Suivre les redirections",
    response: "Réponse",
    responseHeaders: "En-têtes de la réponse",
    history: "Requêtes récentes",
    historyNote: "Gardées sur cet ordinateur, secrets masqués.",
    clearHistory: "Effacer",
    copyCurl: "Copier en curl",
    copyFetch: "Copier en fetch",
    copyBody: "Copier la réponse",
    copied: "Copié",
    empty: "Envoyez une requête pour voir sa réponse ici.",
    binary: "Contenu binaire (affiché comme du texte)",
    truncated: (size) => `Seuls les 2 premiers Mo sur ${size} sont affichés`,
    stats: (ms, size) => `${ms} ms · ${size}`,
    offline: "Le bac à sable d'API a besoin du lanceur OxideFox (c'est lui qui envoie les requêtes).",
    errors: Object.freeze({
      method: "Choisissez une méthode.",
      url: "Tapez une adresse valide.",
      scheme: "Seulement des adresses http:// et https://.",
      header: (line) => `Ligne d'en-tête ${line} : écrivez Nom: valeur.`,
      "head-body": "Une requête HEAD n'a pas de corps.",
    }),
  }),
});
