/**
 * m14 — Dev Test Armory.
 *
 * Offline deterministic form filler, JWT/cookie inspector, UUIDv7/ULID
 * generator, and a `HEX↔OKLCH` lab.
 *
 * The pure tools ({@link armory} and the helpers it uses) are byte-for-byte
 * twins of `crates/oxidefox-daemon/src/capabilities/m14_dev_test_armory.rs`,
 * checked by `scripts/parity.mjs`:
 *
 * - **Randomness** is `mulberry32` seeded with the FNV-1a hash of a seed
 *   string; every form field draws from its own `seed|name` stream.
 * - **Time** is the `timestamp` parameter (Unix ms), never the clock. The
 *   live {@link createIdGenerator} feeds the real clock into the same
 *   monotonic algorithm.
 * - **JWTs are decoded, never verified** (`verified` is always `false`).
 * - **Offline:** nothing here touches the network or persists data.
 *
 * Live helpers: {@link fillForm} fills a real `<form>` and fires
 * `input`/`change` events; {@link inspectDocumentCookies} parses
 * `document.cookie`.
 */

import { fnv1a, formatNumber, formatOklch, parseColor, parseColorFull, rgbToOklch, roundTo, toHex } from "../../core/color.mjs";

/** Default seed for every generator. */
export const DEFAULT_SEED = "oxidefox";
/** Default timestamp (Unix ms): 2024-12-07T19:57:59.773Z. */
export const DEFAULT_TIMESTAMP = 0x0193a2b34c5d;
/** Largest timestamp a UUIDv7/ULID can hold (48 bits). */
export const MAX_TIMESTAMP = 2 ** 48 - 1;
/** At most this many ids are generated per call. */
export const MAX_IDS = 32;

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const SAMPLE_JWT =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzQyIiwibmFtZSI6IkFkYSBMb3ZlbGFjZSIsInJvbGUiOiJhZG1pbiIsImlhdCI6MTczMzYwMDAwMCwiZXhwIjoxNzMzNjAzNjAwfQ.AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
const SAMPLE_COOKIE = 'theme=dark; session_id=abc123; theme=light; "quoted"=x; lang=fr%2DGP; flag';
const SAMPLE_SET_COOKIES = [
  "__Host-sid=xyz; Path=/; Secure; HttpOnly; SameSite=Lax",
  "tracker=1; SameSite=None; Domain=.Example.com; Max-Age=3600; Foo",
];
const WS = new Set([" ", "\t", "\n", "\r", "\u000b", "\u000c"]);

const asciiLower = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
const asciiUpper = (s) => s.replace(/[a-z]/g, (c) => c.toUpperCase());
const pad = (n, w) => String(n).padStart(w, "0");

function trimWs(s) {
  const chars = Array.from(s);
  let a = 0;
  let b = chars.length;
  while (a < b && WS.has(chars[a])) a += 1;
  while (b > a && WS.has(chars[b - 1])) b -= 1;
  return chars.slice(a, b).join("");
}

function field(value, key) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;
}
const finite = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v) => (typeof v === "string" ? v : undefined);
/** Args-style lookup: nested `params` first, then the top level; `null` is absent. */
function arg(params, key) {
  const nested = field(params, "params");
  const fromNested = field(nested, key);
  const v = fromNested !== undefined && fromNested !== null ? fromNested : field(params, key);
  return v === null ? undefined : v;
}

const utf8 = new TextEncoder();
function decodeUtf8(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

// --- Deterministic randomness --------------------------------------------------

/** `mulberry32`: a tiny 32-bit PRNG with identical Rust and JS implementations. */
export class Rng {
  /** @param {string} seed hashed with FNV-1a */
  constructor(seed) {
    this.s = parseInt(fnv1a(seed), 16) >>> 0;
  }

  /** @returns {number} the next unsigned 32-bit output */
  next() {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  /** @returns {number} a value in `0..n` */
  below(n) {
    return this.next() % n;
  }

  /** @returns {number[]} `n` bytes, big-endian per 32-bit draw */
  bytes(n) {
    const out = [];
    while (out.length < n) {
      const v = this.next();
      for (const b of [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]) if (out.length < n) out.push(b);
    }
    return out;
  }
}

// --- Dates -------------------------------------------------------------------

function civilFromDays(days) {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return [yoe + era * 400 + (m <= 2 ? 1 : 0), m, d];
}

function ymd(days) {
  const [y, m, d] = civilFromDays(days);
  return `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`;
}

/**
 * ISO-8601 UTC for a Unix-ms instant, or `null` outside years 0–9999.
 * @param {number} ms
 * @returns {string | null}
 */
export function isoMs(ms) {
  if (!Number.isFinite(ms)) return null;
  const t = Math.floor(ms);
  if (t < -62167219200000 || t > 253402300799999) return null;
  const days = Math.floor(t / 86400000);
  const rem = t - days * 86400000;
  return `${ymd(days)}T${pad(Math.floor(rem / 3600000), 2)}:${pad(Math.floor(rem / 60000) % 60, 2)}:${pad(Math.floor(rem / 1000) % 60, 2)}.${pad(rem % 1000, 3)}Z`;
}

// --- UUIDv7 / ULID -------------------------------------------------------------

function uuidString(bytes) {
  const hex = bytes.map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function ulidString(ts, random) {
  const out = new Array(26).fill("0");
  let t = ts;
  for (let i = 9; i >= 0; i -= 1) {
    out[i] = CROCKFORD[t % 32];
    t = Math.floor(t / 32);
  }
  let acc = 0;
  let bits = 0;
  let pos = 10;
  for (const b of random) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out[pos] = CROCKFORD[(acc >> bits) & 31];
      pos += 1;
    }
    acc &= (1 << bits) - 1;
  }
  return out.join("");
}

function tsBytes(t) {
  return [5, 4, 3, 2, 1, 0].map((k) => Math.floor(t / 2 ** (8 * k)) % 256);
}

/**
 * Stateful monotonic UUIDv7/ULID generator shared by the deterministic sample
 * and the live tool. Same-millisecond ids increment a counter; a clock that
 * goes backwards reuses the last timestamp (counted in `skewCorrections`).
 * @param {Rng} rng
 */
function idState(rng) {
  return { rng, last: null, counter: 0, skew: 0, lastUlid: null, random: [] };
}

function nextUuid(st, t0) {
  let t = t0;
  if (st.last !== null && t < st.last) {
    st.skew += 1;
    t = st.last;
  }
  if (t === st.last) {
    st.counter += 1;
    if (st.counter > 0xfff) {
      t = Math.min(t + 1, MAX_TIMESTAMP);
      st.counter = st.rng.next() & 0x7ff;
    }
  } else {
    st.counter = st.rng.next() & 0x7ff;
  }
  st.last = t;
  const b = [...tsBytes(t), 0x70 | ((st.counter >> 8) & 0x0f), st.counter & 0xff, ...st.rng.bytes(8)];
  b[8] = (b[8] & 0x3f) | 0x80;
  return uuidString(b);
}

function nextUlid(st, t0) {
  let t = st.lastUlid === null ? t0 : Math.max(t0, st.lastUlid);
  if (t === st.lastUlid) {
    let carry = true;
    for (let i = st.random.length - 1; i >= 0 && carry; i -= 1) {
      const v = st.random[i] + 1;
      st.random[i] = v & 255;
      carry = v > 255;
    }
    if (carry) {
      t = Math.min(t + 1, MAX_TIMESTAMP);
      st.random = st.rng.bytes(10);
    }
  } else {
    st.random = st.rng.bytes(10);
  }
  st.lastUlid = t;
  return ulidString(t, st.random);
}

/**
 * Generate monotonic UUIDv7s and ULIDs for a timestamp sequence.
 * @param {string} seed
 * @param {number[]} timestamps Unix ms
 * @returns {{ uuidv7: string[], ulid: string[], skewCorrections: number }}
 */
export function generateIds(seed, timestamps) {
  const st = idState(new Rng(`${seed}|ids`));
  const uuidv7 = timestamps.map((t) => nextUuid(st, t));
  const ulid = timestamps.map((t) => nextUlid(st, t));
  return { uuidv7, ulid, skewCorrections: st.skew };
}

/**
 * Live id generator using the real clock (or an injected one).
 * @param {{ now?: () => number, seed?: string }} [options]
 * @returns {{ uuidv7: () => string, ulid: () => string }}
 */
export function createIdGenerator({ now = () => Date.now(), seed } = {}) {
  const entropy = seed ?? `${now()}|${Math.random()}`;
  const st = idState(new Rng(entropy));
  const ts = () => Math.min(Math.max(0, Math.floor(now())), MAX_TIMESTAMP);
  return { uuidv7: () => nextUuid(st, ts()), ulid: () => nextUlid(st, ts()) };
}

function idsSection(a, seed, timestamp) {
  const list = arg(a, "timestamps");
  let timestamps;
  if (Array.isArray(list)) {
    timestamps = list
      .map(finite)
      .filter((n) => n !== undefined && n >= 0 && n <= MAX_TIMESTAMP)
      .map(Math.floor)
      .slice(0, MAX_IDS);
  } else {
    const c = finite(arg(a, "count"));
    const count = c === undefined ? 3 : Math.trunc(Math.min(Math.max(c, 1), MAX_IDS));
    timestamps = new Array(count).fill(timestamp);
  }
  const { uuidv7, ulid, skewCorrections } = generateIds(seed, timestamps);
  return { timestamp, iso: isoMs(timestamp), uuidv7, ulid, skewCorrections };
}

// --- JWT -----------------------------------------------------------------------

/**
 * Lenient base64url (also accepts `+` and `/`) decoding; padding optional.
 * @param {string} input
 * @returns {Uint8Array | null}
 */
export function base64urlDecode(input) {
  const s = input.replace(/=+$/, "");
  if (s.length % 4 === 1) return null;
  const out = [];
  let acc = 0;
  let bits = 0;
  for (const c of s) {
    let v;
    if (c >= "A" && c <= "Z") v = c.charCodeAt(0) - 65;
    else if (c >= "a" && c <= "z") v = c.charCodeAt(0) - 97 + 26;
    else if (c >= "0" && c <= "9") v = c.charCodeAt(0) - 48 + 52;
    else if (c === "-" || c === "+") v = 62;
    else if (c === "_" || c === "/") v = 63;
    else return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 255);
      acc &= (1 << bits) - 1;
    }
  }
  return Uint8Array.from(out);
}

function decodeSegment(segment, label) {
  const bytes = base64urlDecode(segment);
  if (!bytes) throw new Error(`${label} is not valid base64url.`);
  const text = decodeUtf8(bytes);
  if (text === null) throw new Error(`${label} is not valid UTF-8.`);
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    value = null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} is not a JSON object.`);
  return value;
}

/**
 * Decode (never verify) a JWT, judging time claims against `now` (Unix s).
 * @param {string} token optionally prefixed with `Bearer `
 * @param {number} now
 * @returns {object}
 */
export function decodeJwt(token, now) {
  let t = trimWs(token);
  if (asciiLower(t.slice(0, 7)) === "bearer ") t = trimWs(t.slice(7));
  const error = (msg) => ({ valid: false, verified: false, error: msg });
  const parts = t.split(".");
  if (parts.length !== 3) return error(`Expected 3 dot-separated segments (header.payload.signature), found ${parts.length}.`);
  let header;
  let payload;
  try {
    header = decodeSegment(parts[0], "Header");
    payload = decodeSegment(parts[1], "Payload");
  } catch (e) {
    return error(e.message);
  }
  const signature = base64urlDecode(parts[2]);
  if (!signature) return error("Signature is not valid base64url.");
  const alg = str(header.alg) ?? "";
  const claim = (k) => finite(field(payload, k));
  const isoClaim = (k) => {
    const v = claim(k);
    return v === undefined ? null : isoMs(v * 1000);
  };
  const exp = claim("exp");
  const nbf = claim("nbf");
  let status;
  if (nbf !== undefined && nbf > now) status = "not-yet-valid";
  else if (exp !== undefined && exp <= now) status = "expired";
  else if (exp !== undefined) status = "active";
  else status = "no-expiry";
  const isNone = asciiLower(alg) === "none" || alg === "";
  const warnings = [];
  if (isNone) warnings.push("Unsigned token (alg: none); anyone can forge it.");
  if (exp === undefined) warnings.push("No exp claim; the token never expires.");
  if (signature.length === 0 && !isNone) warnings.push(`The header says ${alg} but the signature is empty.`);
  return {
    valid: true,
    verified: false,
    header,
    payload,
    algorithm: alg,
    signatureBytes: signature.length,
    status,
    issuedAt: isoClaim("iat"),
    expiresAt: isoClaim("exp"),
    notBefore: isoClaim("nbf"),
    expiresIn: exp === undefined ? null : roundTo(exp - now, 0),
    warnings,
  };
}

// --- Cookies -------------------------------------------------------------------

const SEPARATORS = ' ()<>@,;:\\"/[]?={}';
function isTokenChar(c) {
  const code = c.codePointAt(0);
  return code > 31 && code < 127 && !SEPARATORS.includes(c);
}

/**
 * Percent-decode to UTF-8; `null` when nothing is encoded or bytes are invalid.
 * @param {string} value
 * @returns {string | null}
 */
export function percentDecode(value) {
  if (!value.includes("%")) return null;
  const bytes = utf8.encode(value);
  const out = [];
  const isHex = (b) => (b >= 48 && b <= 57) || (b >= 65 && b <= 70) || (b >= 97 && b <= 102);
  for (let i = 0; i < bytes.length; ) {
    if (bytes[i] === 37 && i + 2 < bytes.length && isHex(bytes[i + 1]) && isHex(bytes[i + 2])) {
      out.push(parseInt(String.fromCharCode(bytes[i + 1], bytes[i + 2]), 16));
      i += 3;
    } else {
      out.push(bytes[i]);
      i += 1;
    }
  }
  const decoded = decodeUtf8(Uint8Array.from(out));
  return decoded !== null && decoded !== value ? decoded : null;
}

function looksLike(value) {
  if (value.startsWith("eyJ") && value.split(".").length === 3) return "jwt";
  if (/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(value)) return "uuid";
  return null;
}

function isSensitiveCookie(name) {
  const lower = asciiLower(name);
  return ["session", "token", "auth", "jwt", "csrf", "xsrf"].some((f) => lower.includes(f)) || lower === "sid" || lower.endsWith("-sid") || lower.endsWith("_sid");
}

function splitPair(segment) {
  const i = segment.indexOf("=");
  const eq = i !== -1;
  const name = trimWs(eq ? segment.slice(0, i) : "");
  let value = trimWs(eq ? segment.slice(i + 1) : segment);
  const quoted = value.length >= 2 && value.startsWith('"') && value.endsWith('"');
  if (quoted) value = value.slice(1, -1);
  return { name, value, quoted, eq };
}

function cookieJson(name, value, quoted) {
  return { name, value, quoted, decoded: percentDecode(value), sensitive: isSensitiveCookie(name), looksLike: looksLike(value) };
}

function nameAnomaly(name) {
  return name !== "" && !Array.from(name).every(isTokenChar)
    ? [`Cookie name "${name}" contains characters outside the RFC 6265 token set.`]
    : [];
}

/**
 * Parse a `Cookie` request header leniently.
 * @param {string} header
 * @returns {{ cookies: object[], anomalies: string[] }}
 */
export function parseCookieHeader(header) {
  const cookies = [];
  const anomalies = [];
  const seen = [];
  for (const raw of header.split(";")) {
    const segment = trimWs(raw);
    if (segment === "") continue;
    const { name, value, quoted, eq } = splitPair(segment);
    if (!eq) anomalies.push(`Segment "${segment}" has no '='; browsers treat it as a nameless value.`);
    anomalies.push(...nameAnomaly(name));
    if (name !== "" && seen.includes(name)) anomalies.push(`Duplicate cookie "${name}"; servers usually read the first.`);
    seen.push(name);
    cookies.push(cookieJson(name, value, quoted));
  }
  return { cookies, anomalies };
}

/**
 * Parse one `Set-Cookie` header leniently and flag policy problems.
 * @param {string} line
 * @returns {object}
 */
export function parseSetCookie(line) {
  const [head, ...rest] = line.split(";");
  const first = trimWs(head ?? "");
  const { name, value, quoted, eq } = splitPair(first);
  const anomalies = [];
  if (!eq) anomalies.push(`"${first}" has no '='; browsers treat it as a nameless value.`);
  anomalies.push(...nameAnomaly(name));
  const attrs = { path: null, domain: null, expires: null, maxAge: null, secure: false, httpOnly: false, sameSite: null, partitioned: false };
  for (const raw of rest) {
    const seg = trimWs(raw);
    if (seg === "") continue;
    const i = seg.indexOf("=");
    const key = i === -1 ? seg : seg.slice(0, i);
    const val = i === -1 ? "" : trimWs(seg.slice(i + 1));
    switch (asciiLower(trimWs(key))) {
      case "path":
        attrs.path = val;
        break;
      case "domain":
        attrs.domain = asciiLower(val.replace(/^\.+/, ""));
        break;
      case "expires":
        attrs.expires = val;
        break;
      case "max-age": {
        const digits = val.startsWith("-") ? val.slice(1) : val;
        if (/^[0-9]+$/.test(digits)) {
          const v = val.startsWith("-") ? -Number(digits) : Number(digits);
          attrs.maxAge = v === 0 ? 0 : v;
        } else anomalies.push(`Invalid Max-Age "${val}".`);
        break;
      }
      case "secure":
        attrs.secure = true;
        break;
      case "httponly":
        attrs.httpOnly = true;
        break;
      case "partitioned":
        attrs.partitioned = true;
        break;
      case "samesite": {
        const v = asciiLower(val);
        if (v === "strict") attrs.sameSite = "Strict";
        else if (v === "lax") attrs.sameSite = "Lax";
        else if (v === "none") attrs.sameSite = "None";
        else anomalies.push(`Invalid SameSite "${val}".`);
        break;
      }
      default:
        anomalies.push(`Unknown attribute "${trimWs(key)}".`);
    }
  }
  if (attrs.sameSite === "None" && !attrs.secure) anomalies.push("SameSite=None requires Secure; browsers reject this cookie.");
  if (attrs.sameSite === null) anomalies.push("No SameSite attribute; browsers default to Lax.");
  if (name.startsWith("__Secure-") && !attrs.secure) anomalies.push("The __Secure- prefix requires the Secure attribute.");
  if (name.startsWith("__Host-") && (!attrs.secure || attrs.path !== "/" || attrs.domain !== null)) {
    anomalies.push("The __Host- prefix requires Secure, Path=/, and no Domain.");
  }
  if (attrs.partitioned && !attrs.secure) anomalies.push("Partitioned cookies require Secure.");
  return { ...cookieJson(name, value, quoted), attributes: attrs, anomalies };
}

function cookiesSection(a) {
  const header = str(arg(a, "cookie"));
  const setArg = arg(a, "setCookie");
  const set = Array.isArray(setArg) ? setArg.filter((s) => typeof s === "string") : undefined;
  const useSample = header === undefined && set === undefined;
  const parsed = parseCookieHeader(useSample ? SAMPLE_COOKIE : header ?? "");
  return {
    cookies: parsed.cookies,
    anomalies: parsed.anomalies,
    setCookies: (useSample ? SAMPLE_SET_COOKIES : set ?? []).map(parseSetCookie),
  };
}

/**
 * Parse the live page's `document.cookie` (HttpOnly cookies are invisible to
 * scripts by design).
 * @param {Document} [doc]
 */
export function inspectDocumentCookies(doc = globalThis.document) {
  return parseCookieHeader(String(doc?.cookie ?? ""));
}

// --- Form filler -------------------------------------------------------------

const FIRST = ["Ada", "Grace", "Alan", "Linus", "Margaret", "Dennis", "Barbara", "Ken", "Radia", "Tim", "Hedy", "Edsger"];
const LAST = ["Lovelace", "Hopper", "Turing", "Torvalds", "Hamilton", "Ritchie", "Liskov", "Thompson", "Perlman", "Berners-Lee", "Lamarr", "Dijkstra"];
const CITIES = ["Pointe-à-Pitre", "Lyon", "Montréal", "Berlin", "Tokyo", "Austin", "Lisbon", "Nairobi"];
const COUNTRIES = ["Guadeloupe", "France", "Canada", "Germany", "Japan", "United States", "Portugal", "Kenya"];
const STREETS = ["Rue des Abymes", "Market Street", "Hauptstraße", "Sakura-dori", "Avenue Foch", "Elm Street"];
const COMPANIES = ["Oxide Labs", "Fox & Co", "Acme Rust", "Pineapple Dev"];
/** French data (`locale: "fr"`): names, cities, streets and phone numbers as French forms expect them. */
const FR = Object.freeze({
  first: ["Camille", "Léa", "Hugo", "Manon", "Louis", "Chloé", "Gabriel", "Inès", "Jules", "Maëlys", "Nathan", "Océane"],
  last: ["Martin", "Bernard", "Dubois", "Thomas", "Robert", "Richard", "Petit", "Durand", "Leroy", "Moreau", "Laurent", "Lefèvre"],
  cities: ["Pointe-à-Pitre", "Les Abymes", "Paris", "Lyon", "Marseille", "Toulouse", "Bordeaux", "Lille", "Nantes", "Fort-de-France"],
  postal: ["97110", "97139", "75011", "69003", "13006", "31000", "33000", "59000", "44000", "97200"],
  streets: ["rue de la République", "rue Victor Hugo", "allée des Lilas", "boulevard Pasteur", "avenue du Général de Gaulle", "rue Jean Jaurès"],
  companies: ["Atelier Dubois SARL", "Caraïbes Numérique SAS", "Boulangerie Martin", "Renard & Fils"],
});
/** French field hints, checked before the English ones when `locale` is `"fr"` ("prénom" before "nom"). */
const HINTS_FR = [
  ["naissance", "date"], ["courriel", "email"], ["mail", "email"], ["portable", "tel"], ["prénom", "firstName"], ["prenom", "firstName"],
  ["nom de famille", "lastName"], ["raison sociale", "company"], ["société", "company"], ["entreprise", "company"],
  ["jeton", "apiKey"], ["clé d'api", "apiKey"], ["clé api", "apiKey"], ["code postal", "postalCode"], ["ville", "city"], ["commune", "city"], ["pays", "country"], ["adresse", "street"], ["nom", "lastName"],
];
/** Strip accents for e-mail addresses ("Léa" → "lea"). */
const plain = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const WORDS = ["lorem", "ipsum", "dolor", "sit", "amet", "consectetur", "adipiscing", "elit", "sed", "do", "eiusmod", "tempor"];
const EXPLICIT_KINDS = ["email", "tel", "url", "number", "range", "date", "time", "datetime-local", "month", "password", "checkbox", "radio", "color"];
const SKIPPED_KINDS = ["hidden", "file", "submit", "button", "reset", "image"];
const HINTS = [
  ["email", "email"], ["phone", "tel"], ["mobile", "tel"], ["tel", "tel"], ["password", "password"],
  ["first", "firstName"], ["given", "firstName"], ["last", "lastName"], ["surname", "lastName"], ["family", "lastName"],
  ["company", "company"], ["organization", "company"], ["name", "fullName"], ["zip", "postalCode"], ["postal", "postalCode"],
  ["city", "city"], ["country", "country"], ["address", "street"], ["street", "street"],
];

/** Hints of an API key or token field: filled with an obvious placeholder. */
const SECRET_HINTS = ["api key", "api_key", "apikey", "api-key", "token", "secret"];

/**
 * Infer what a field wants from its type, then from name/label/placeholder.
 * @param {string} fieldType
 * @param {string} hint
 * @param {"en" | "fr"} [locale] `"fr"` also reads French labels ("Prénom", "Ville").
 * @returns {string}
 */
export function fieldKind(fieldType, hint, locale = "en") {
  const t = asciiLower(fieldType);
  if (SKIPPED_KINDS.includes(t)) return "skip";
  if (t === "select" || t === "select-one") return "select";
  if (t === "textarea") return "paragraph";
  if (EXPLICIT_KINDS.includes(t)) return t;
  const h = asciiLower(hint);
  if (locale === "fr") for (const [needle, kind] of HINTS_FR) if (h.toLowerCase().includes(needle)) return kind;
  if (h.includes("birth") || h.includes("dob")) return "date";
  if (h.includes("website") || h.includes("url")) return "url";
  if (SECRET_HINTS.some((n) => h.includes(n))) return "apiKey";
  for (const [needle, kind] of HINTS) if (h.includes(needle)) return kind;
  return "text";
}

const pick = (rng, list) => list[rng.below(list.length)];
function capitalizeWords(rng, n) {
  const s = Array.from({ length: n }, () => pick(rng, WORDS)).join(" ");
  return s === "" ? s : asciiUpper(s[0]) + s.slice(1);
}

function fillValueFr(kind, rng) {
  switch (kind) {
    case "firstName":
      return pick(rng, FR.first);
    case "lastName":
      return pick(rng, FR.last);
    case "fullName":
      return `${pick(rng, FR.first)} ${pick(rng, FR.last)}`;
    case "email":
      return `${plain(pick(rng, FR.first)).toLowerCase()}.${plain(pick(rng, FR.last)).toLowerCase()}+${rng.below(1000)}@exemple.test`;
    case "tel": {
      const pairs = Array.from({ length: 4 }, () => pad(rng.below(100), 2));
      return `0${6 + rng.below(2)} ${pairs.join(" ")}`;
    }
    case "postalCode":
      return pick(rng, FR.postal);
    case "city":
      return pick(rng, FR.cities);
    case "country":
      return "France";
    case "street":
      return `${1 + rng.below(120)} ${pick(rng, FR.streets)}`;
    case "company":
      return pick(rng, FR.companies);
    default:
      return undefined;
  }
}

function fillValue(kind, f, rng, locale = "en") {
  if (locale === "fr") {
    const value = fillValueFr(kind, rng);
    if (value !== undefined) return value;
  }
  const num = (k) => finite(field(f, k));
  switch (kind) {
    case "firstName":
      return pick(rng, FIRST);
    case "lastName":
      return pick(rng, LAST);
    case "fullName": {
      const first = pick(rng, FIRST);
      return `${first} ${pick(rng, LAST)}`;
    }
    case "email": {
      const first = asciiLower(pick(rng, FIRST));
      const last = asciiLower(pick(rng, LAST));
      return `${first}.${last}+${rng.below(1000)}@example.test`;
    }
    case "tel":
      return `+1-555-01${pad(rng.below(100), 2)}`;
    case "url":
      return `https://example.test/${pick(rng, WORDS)}`;
    case "postalCode":
      return pad(10000 + rng.below(90000), 5);
    case "city":
      return pick(rng, CITIES);
    case "country":
      return pick(rng, COUNTRIES);
    case "street": {
      const n = 1 + rng.below(250);
      return `${n} ${pick(rng, STREETS)}`;
    }
    case "company":
      return pick(rng, COMPANIES);
    case "number":
    case "range": {
      let lo = num("min") ?? 0;
      let hi = num("max") ?? 100;
      if (lo > hi) [lo, hi] = [hi, lo];
      const clo = Math.ceil(lo);
      const fhi = Math.floor(hi);
      if (fhi < clo) return lo;
      // Scale a 32-bit draw onto the span so wide ranges stay uniform.
      const unit = rng.next() / 4294967296;
      return clo + Math.floor(unit * (fhi - clo + 1));
    }
    case "date":
      return ymd(7305 + rng.below(12000));
    case "time": {
      const h = rng.below(24);
      return `${pad(h, 2)}:${pad(rng.below(60), 2)}`;
    }
    case "datetime-local": {
      const d = ymd(7305 + rng.below(12000));
      const h = rng.below(24);
      return `${d}T${pad(h, 2)}:${pad(rng.below(60), 2)}`;
    }
    case "month":
      return ymd(7305 + rng.below(12000)).slice(0, 7);
    case "apiKey":
      // Low entropy and self-describing on purpose: secret scanners and
      // reviewers never mistake it for a leaked credential.
      return `EXAMPLE-NOT-A-REAL-KEY-${pad(rng.below(10000), 4)}`;
    case "password": {
      const ALL = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_";
      const p = Array.from({ length: 16 }, () => ALL[rng.below(ALL.length)]);
      p[0] = "ABCDEFGHJKLMNPQRSTUVWXYZ"[rng.below(24)];
      p[1] = "abcdefghijkmnopqrstuvwxyz"[rng.below(25)];
      p[2] = "23456789"[rng.below(8)];
      p[3] = "!@#$%^&*-_"[rng.below(10)];
      return p.join("");
    }
    case "checkbox":
      return field(f, "required") === true || rng.below(2) === 0;
    case "radio":
    case "select": {
      const opts = field(f, "options");
      const options = Array.isArray(opts) ? opts.filter((o) => typeof o === "string") : [];
      return options.length === 0 ? null : options[rng.below(options.length)];
    }
    case "color":
      return `#${(rng.next() & 0xffffff).toString(16).padStart(6, "0")}`;
    case "paragraph":
      return `${capitalizeWords(rng, 8)}.`;
    default:
      return capitalizeWords(rng, 2);
  }
}

/**
 * Fill form field descriptors deterministically.
 * @param {string} seed
 * @param {object[]} fields `{ name, type, id?, label?, placeholder?, required?, options?, min?, max?, maxLength? }`
 * @param {{ locale?: "en" | "fr" }} [options] `"fr"`: French labels ("Prénom", "Code postal") and French data.
 * @returns {{ filled: number, skipped: number, fields: { name: string, kind: string, value: unknown }[], notes: string[] }}
 */
export function fillFields(seed, fields, { locale = "en" } = {}) {
  const out = [];
  const notes = [];
  let filled = 0;
  let skipped = 0;
  fields.forEach((f, i) => {
    const text = (k) => str(field(f, k)) ?? "";
    const name = text("name");
    const type = text("type") || "text";
    const kind = fieldKind(type, `${name} ${text("id")} ${text("label")} ${text("placeholder")}`, locale);
    const key = name === "" ? `#${i}` : name;
    if (kind === "skip") {
      skipped += 1;
      return;
    }
    let value = fillValue(kind, f, new Rng(`${seed}|${key}`), locale);
    const max = finite(field(f, "maxLength"));
    if (typeof value === "string" && max !== undefined && max >= 0) {
      value = Array.from(value).slice(0, Math.floor(max)).join("").replace(/ +$/, "");
    }
    if (value === null) notes.push(`Field "${key}" has no options to choose from.`);
    else filled += 1;
    out.push({ name: key, kind, value });
  });
  if (fields.length === 0) notes.push("The form has no fillable inputs.");
  return { filled, skipped, fields: out, notes };
}

const SAMPLE_FIELDS = [
  { name: "fullName", type: "text", label: "Full name" },
  { name: "email", type: "email", required: true },
  { name: "phone", type: "tel" },
  { name: "dob", type: "text", label: "Date of birth" },
  { name: "plan", type: "select", options: ["Hobby", "Pro", "Team"] },
  { name: "seats", type: "number", min: 1, max: 50 },
  { name: "terms", type: "checkbox", required: true },
  { name: "bio", type: "textarea", maxLength: 40 },
  { name: "csrf", type: "hidden" },
];

/**
 * Fill a live `<form>` deterministically and fire `input`/`change` events so
 * frameworks notice. Read-only fields and disabled controls are left alone.
 * French pages (`<html lang="fr">`) get French data unless `locale` says otherwise.
 * @param {HTMLFormElement} form
 * @param {{ seed?: string, locale?: "en" | "fr" }} [options]
 * @returns {ReturnType<typeof fillFields>}
 */
export function fillForm(form, { seed = DEFAULT_SEED, locale } = {}) {
  const lang = locale ?? (String(form?.ownerDocument?.documentElement?.lang ?? "").toLowerCase().startsWith("fr") ? "fr" : "en");
  const controls = [...(form?.elements ?? [])].filter((el) => !el.disabled && !el.readOnly && el.name !== undefined);
  const seenRadio = new Set();
  const groups = [];
  for (const el of controls) {
    const type = asciiLower(el.type ?? el.tagName ?? "text");
    if (type === "radio") {
      if (seenRadio.has(el.name)) continue;
      seenRadio.add(el.name);
    }
    const label = el.labels?.[0]?.textContent ?? el.getAttribute?.("aria-label") ?? "";
    const descriptor = { name: el.name ?? "", type, id: el.id ?? "", label, placeholder: el.placeholder ?? "", required: el.required === true };
    if (type === "radio") descriptor.options = controls.filter((c) => c.type === "radio" && c.name === el.name).map((c) => c.value);
    if (type === "select-one" || type === "select") descriptor.options = [...(el.options ?? [])].map((o) => o.value).filter((v) => v !== "");
    if (el.min !== undefined && el.min !== "") descriptor.min = Number(el.min);
    if (el.max !== undefined && el.max !== "") descriptor.max = Number(el.max);
    if (typeof el.maxLength === "number" && el.maxLength >= 0) descriptor.maxLength = el.maxLength;
    groups.push([el, descriptor]);
  }
  const result = fillFields(seed, groups.map(([, d]) => d), { locale: lang });
  const fire = (el) => {
    for (const type of ["input", "change"]) {
      const Ev = el.ownerDocument?.defaultView?.Event ?? globalThis.Event;
      if (typeof Ev === "function" && typeof el.dispatchEvent === "function") el.dispatchEvent(new Ev(type, { bubbles: true }));
    }
  };
  let r = 0;
  for (const [el, d] of groups) {
    if (fieldKind(d.type, `${d.name} ${d.id} ${d.label} ${d.placeholder}`, lang) === "skip") continue;
    const { value } = result.fields[r++];
    if (value === null) continue;
    if (d.type === "checkbox") el.checked = value === true;
    else if (d.type === "radio") {
      for (const c of controls) if (c.type === "radio" && c.name === el.name) c.checked = c.value === value;
    } else el.value = String(value);
    fire(el);
  }
  return result;
}

// --- HEX ↔ OKLCH ---------------------------------------------------------------

/**
 * `oklch()` with enough precision (L 0.001 %, C 0.00001, H 0.01°, alpha
 * 0.0001) to round-trip every 8-bit sRGB color.
 * @param {{ l: number, c: number, h: number, alpha?: number }} c
 * @returns {string}
 */
export function formatOklchPrecise(c) {
  const base = `oklch(${formatNumber(c.l * 100, 3)}% ${formatNumber(c.c, 5)} ${formatNumber(c.h, 2)}`;
  const alpha = c.alpha ?? 1;
  return alpha < 1 ? `${base} / ${formatNumber(alpha, 4)})` : `${base})`;
}

/**
 * Validate and convert a hex color to OKLCH. `oklch` is the compact display
 * form; `oklchPrecise` round-trips losslessly (`roundTrip`, `lossless`).
 * @param {string} input
 * @returns {object}
 */
export function hexToOklch(input) {
  const trimmed = trimWs(input);
  const digits = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  const wellFormed = [3, 4, 6, 8].includes(digits.length) && /^[0-9A-Fa-f]+$/.test(digits);
  const rgb = wellFormed ? parseColor(`#${digits}`) : null;
  if (!rgb) {
    return { input, valid: false, error: `Invalid hex color "${input}": expected #rgb, #rgba, #rrggbb, or #rrggbbaa.` };
  }
  const hex = toHex(rgb);
  const o = rgbToOklch(rgb);
  const oklch = formatOklch(o);
  const precise = formatOklchPrecise(o);
  const back = parseColor(precise);
  const roundTrip = back ? toHex(back) : "";
  const display = parseColor(oklch);
  return {
    input,
    valid: true,
    hex,
    oklch,
    oklchPrecise: precise,
    l: roundTo(o.l, 4),
    c: roundTo(o.c, 4),
    h: roundTo(o.h, 2),
    roundTrip,
    lossless: roundTrip === hex,
    displayRoundTrip: display ? toHex(display) : "",
  };
}

/**
 * Convert an `oklch()` color to hex, flagging gamut clipping.
 * @param {string} input
 * @returns {object}
 */
export function oklchToHex(input) {
  const trimmed = trimWs(input);
  const isOklch = trimmed.length > 6 && asciiLower(trimmed.slice(0, 6)) === "oklch(";
  const parsed = isOklch ? parseColorFull(trimmed) : null;
  if (!parsed) return { input, valid: false, error: `Invalid OKLCH color "${input}": expected oklch(L% C H).` };
  return { input, valid: true, hex: toHex(parsed.rgb), clipped: parsed.clipped };
}

// --- Entry point -----------------------------------------------------------------

/**
 * Run every tool deterministically — the `execute_sample` payload.
 * @param {object} [params] `{ seed?, timestamp?, now?, count?, timestamps?, jwt?, cookie?, setCookie?, form?, fields?, hex?, oklch? }`
 * @returns {object}
 */
export function armory(params = {}) {
  const seed = str(arg(params, "seed")) ?? DEFAULT_SEED;
  const ts = finite(arg(params, "timestamp"));
  const timestamp = ts !== undefined && ts >= 0 && ts <= MAX_TIMESTAMP ? Math.floor(ts) : DEFAULT_TIMESTAMP;
  const now = finite(arg(params, "now")) ?? timestamp / 1000;

  const ids = idsSection(params, seed, timestamp);
  const jwtArg = str(arg(params, "jwt"));
  const jwt = decodeJwt(jwtArg !== undefined && jwtArg.trim() !== "" ? jwtArg : SAMPLE_JWT, now);
  const cookies = cookiesSection(params);
  const formFields = field(arg(params, "form"), "fields");
  const topFields = arg(params, "fields");
  const fields = Array.isArray(formFields) ? formFields : Array.isArray(topFields) ? topFields : SAMPLE_FIELDS;
  const form = fillFields(seed, fields);
  const color = hexToOklch(str(arg(params, "hex")) ?? "#ff4f00");

  const out = {
    uuid: ids.uuidv7[0] ?? null,
    ulid: ids.ulid[0] ?? null,
    hexToOklch: color.oklch ?? null,
    tools: 4,
    seed,
    offline: true,
    ids,
    jwt,
    cookies,
    form,
    color,
  };
  const oklch = str(arg(params, "oklch"));
  if (oklch !== undefined) out.oklchToHex = oklchToHex(oklch);
  return out;
}

export default {
  id: "m14",
  name: "Dev Test Armory",
  summary: "Offline deterministic form filler, JWT/cookie inspector, UUIDv7/ULID generator, and a HEX↔OKLCH lab.",
  keyboardShortcut: "Alt+K (command bar)",
  targetFiles: [
    "browser-ui/src/capabilities/m14-dev-test-armory/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m14_dev_test_armory.rs",
    "docs/specs/m14.md",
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
    return armory(params);
  },
};
