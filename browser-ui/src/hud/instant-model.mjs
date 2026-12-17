// @ts-check
/**
 * instant-model.mjs — answers OxideFox Search gives at once, without
 * sending the query anywhere: arithmetic, unit conversions and the time
 * in another city.
 *
 * Pure functions only. The calculator is a small recursive-descent parser
 * (never `eval`), so a query can only ever compute numbers.
 */

/** Answers longer than this many characters are not computed. */
const MAX_INPUT = 120;

const FUNCTIONS = Object.freeze({
  sqrt: Math.sqrt,
  racine: Math.sqrt,
  abs: Math.abs,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  ln: Math.log,
  log: Math.log10,
  exp: Math.exp,
  round: Math.round,
  arrondi: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
});
const CONSTANTS = Object.freeze({ pi: Math.PI, π: Math.PI, e: Math.E, tau: 2 * Math.PI });

/**
 * The tokens of an arithmetic expression, or null when something else is
 * in it. A decimal comma is read as a point (`2,5 * 4`).
 * @param {string} text
 * @returns {(number | string)[] | null}
 */
function tokenize(text) {
  const tokens = [];
  const re = /\s*(?:(\d+(?:[.,]\d+)?(?:e[+-]?\d+)?|[.,]\d+)|([a-zπ]+)|(\*\*|[-+*/^%()×÷x]))/giy;
  let at = 0;
  const source = text.trim();
  while (at < source.length) {
    re.lastIndex = at;
    const m = re.exec(source);
    if (!m || m.index !== at) return null;
    at = re.lastIndex;
    if (m[1] !== undefined) tokens.push(Number(m[1].replace(",", ".")));
    else if (m[2] !== undefined) {
      const name = m[2].toLowerCase();
      if (name === "x") tokens.push("*");
      else if (name in FUNCTIONS || name in CONSTANTS) tokens.push(name);
      else return null;
    } else tokens.push({ "×": "*", x: "*", X: "*", "÷": "/", "**": "^" }[m[3]] ?? m[3]);
    at = re.lastIndex;
    // Trailing spaces.
    while (source[at] === " ") at += 1;
  }
  return tokens;
}

/**
 * The value of an arithmetic expression, or null.
 * Grammar: sum := product (("+"|"-") product)* ; product := unary
 * (("*"|"/"|"%") unary)* ; unary := "-" unary | power ; power := atom
 * ("^" unary)? ; atom := number | constant | function atom | "(" sum ")".
 * So `-2^2` is -4 and `2^-1` is 0.5, as in mathematics.
 * @param {string} text
 * @returns {number | null}
 */
export function evaluate(text) {
  if (typeof text !== "string" || text.length > MAX_INPUT) return null;
  const tokens = tokenize(text.replace(/^=\s*/, ""));
  if (!tokens || !tokens.length) return null;
  let i = 0;
  let depth = 0;
  // Set when the last product ended in a percentage: `100 + 20%` is 120.
  let percent = false;
  const peek = () => tokens[i];
  const sum = () => {
    let v = product();
    while (peek() === "+" || peek() === "-") {
      const plus = tokens[i++] === "+";
      let r = product();
      if (percent) r *= v;
      v = plus ? v + r : v - r;
    }
    return v;
  };
  const product = () => {
    percent = false;
    let v = unary();
    for (;;) {
      const op = peek();
      if (op === "*" || op === "/" || op === "%") {
        i += 1;
        // `50 %` at the end (or before `+`) is a percentage, not a modulo.
        if (op === "%" && (i >= tokens.length || ["+", "-", ")", "*", "/"].includes(String(tokens[i])))) {
          v /= 100;
          percent = true;
          continue;
        }
        percent = false;
        const r = unary();
        v = op === "*" ? v * r : op === "/" ? v / r : v % r;
      } else if (typeof op === "number" || op === "(" || (typeof op === "string" && (op in FUNCTIONS || op in CONSTANTS))) {
        // Implicit product: `2pi`, `3(4+1)`.
        percent = false;
        v *= power();
      } else return v;
    }
  };
  const power = () => {
    const base = atom();
    if (peek() === "^") {
      i += 1;
      return base ** unary();
    }
    return base;
  };
  const unary = () => {
    if (peek() === "-") {
      i += 1;
      return -unary();
    }
    if (peek() === "+") {
      i += 1;
      return unary();
    }
    return power();
  };
  const atom = () => {
    const t = tokens[i++];
    if (typeof t === "number") return t;
    if (t === "(") {
      depth += 1;
      if (depth > 32) throw new Error("deep");
      const v = sum();
      if (tokens[i++] !== ")") throw new Error("paren");
      depth -= 1;
      return v;
    }
    if (typeof t === "string" && t in CONSTANTS) return CONSTANTS[t];
    if (typeof t === "string" && t in FUNCTIONS) return FUNCTIONS[t](atom());
    throw new Error("token");
  };
  try {
    const v = sum();
    return i === tokens.length && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

/**
 * A number written for people: up to 10 significant digits (7 for a
 * conversion, which is already rounded by its factors), the decimal
 * separator of the language, no `0.30000000000000004`.
 * @param {number} n
 * @param {string} [lang]
 * @param {number} [digits] significant digits kept
 * @returns {string}
 */
export function formatNumber(n, lang = "en", digits = 10) {
  const locale = /^fr\b/i.test(String(lang)) ? "fr-FR" : "en-US";
  if (n !== 0 && (Math.abs(n) >= 1e15 || Math.abs(n) < 1e-6)) return n.toExponential(6).replace(/\.?0+e/, "e");
  return new Intl.NumberFormat(locale, { maximumSignificantDigits: digits }).format(Number(n.toPrecision(12)));
}

/**
 * Units by kind, each with its factor to the kind's base unit. Temperatures
 * are handled apart (they have an offset).
 */
const UNITS = Object.freeze({
  length: { m: 1, km: 1000, cm: 0.01, mm: 0.001, µm: 1e-6, mi: 1609.344, yd: 0.9144, ft: 0.3048, in: 0.0254, nmi: 1852 },
  mass: { kg: 1, g: 0.001, mg: 1e-6, t: 1000, lb: 0.45359237, oz: 0.028349523125, st: 6.35029318 },
  volume: { l: 1, ml: 0.001, cl: 0.01, dl: 0.1, m3: 1000, gal: 3.785411784, qt: 0.946352946, pt: 0.473176473, floz: 0.0295735295625, cup: 0.2365882365 },
  speed: { "m/s": 1, "km/h": 1 / 3.6, mph: 0.44704, kn: 0.514444 },
  area: { m2: 1, km2: 1e6, cm2: 1e-4, ha: 1e4, acre: 4046.8564224, ft2: 0.09290304 },
  time: { s: 1, ms: 0.001, min: 60, h: 3600, d: 86400, wk: 604800, yr: 31557600 },
  data: { b: 1, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4, bit: 0.125 },
});

/** Other ways to write a unit (French included), lower case. */
const ALIASES = Object.freeze({
  metre: "m", metres: "m", meter: "m", meters: "m", mètre: "m", mètres: "m",
  kilometre: "km", kilometres: "km", kilometer: "km", kilometers: "km", kilomètre: "km", kilomètres: "km",
  centimetre: "cm", centimetres: "cm", centimètres: "cm", centimeters: "cm", millimetre: "mm", millimètres: "mm", millimeters: "mm",
  mile: "mi", miles: "mi", yard: "yd", yards: "yd", foot: "ft", feet: "ft", pied: "ft", pieds: "ft", inch: "in", inches: "in", pouce: "in", pouces: "in", '"': "in",
  kilo: "kg", kilos: "kg", kilogramme: "kg", kilogrammes: "kg", kilogram: "kg", kilograms: "kg", gramme: "g", grammes: "g", gram: "g", grams: "g",
  tonne: "t", tonnes: "t", ton: "t", pound: "lb", pounds: "lb", lbs: "lb", livre: "lb", livres: "lb", ounce: "oz", ounces: "oz", once: "oz", onces: "oz", stone: "st",
  litre: "l", litres: "l", liter: "l", liters: "l", gallon: "gal", gallons: "gal", "fl oz": "floz", "m³": "m3", tasse: "cup", cups: "cup",
  kmh: "km/h", "kph": "km/h", "km/s": null, noeud: "kn", noeuds: "kn", nœud: "kn", nœuds: "kn", knot: "kn", knots: "kn",
  "m²": "m2", "km²": "km2", "cm²": "cm2", hectare: "ha", hectares: "ha", acres: "acre", "ft²": "ft2",
  sec: "s", seconde: "s", secondes: "s", second: "s", seconds: "s", minute: "min", minutes: "min", heure: "h", heures: "h", hour: "h", hours: "h",
  jour: "d", jours: "d", j: "d", day: "d", days: "d", semaine: "wk", semaines: "wk", week: "wk", weeks: "wk", an: "yr", ans: "yr", année: "yr", années: "yr", year: "yr", years: "yr",
  octet: "b", octets: "b", byte: "b", bytes: "b", o: "b", ko: "kb", mo: "mb", go: "gb", to: "tb", kio: "kib", mio: "mib", gio: "gib", tio: "tib", bits: "bit",
  "°c": "c", celsius: "c", "°f": "f", fahrenheit: "f", kelvin: "k", "°k": "k",
});

/**
 * A unit's canonical name and kind, or null.
 * @param {string} word
 * @returns {{ unit: string, kind: string } | null}
 */
function unitOf(word) {
  const w = String(word ?? "").toLowerCase();
  const unit = Object.prototype.hasOwnProperty.call(ALIASES, w) ? ALIASES[w] : w;
  if (!unit) return null;
  if (["c", "f", "k"].includes(unit)) return { unit, kind: "temperature" };
  for (const [kind, table] of Object.entries(UNITS)) if (Object.prototype.hasOwnProperty.call(table, unit)) return { unit, kind };
  return null;
}

/**
 * A temperature in another scale.
 * @param {number} v
 * @param {string} from `c`, `f` or `k`
 * @param {string} to
 * @returns {number}
 */
function temperature(v, from, to) {
  const c = from === "c" ? v : from === "f" ? ((v - 32) * 5) / 9 : v - 273.15;
  return to === "c" ? c : to === "f" ? (c * 9) / 5 + 32 : c + 273.15;
}

/** How a unit is written in the answer. */
const DISPLAY = Object.freeze({ c: "°C", f: "°F", k: "K", b: "B", kb: "kB", mb: "MB", gb: "GB", tb: "TB", kib: "KiB", mib: "MiB", gib: "GiB", tib: "TiB", l: "L", ml: "mL", cl: "cL", dl: "dL", m2: "m²", km2: "km²", cm2: "cm²", ft2: "ft²", m3: "m³", floz: "fl oz", wk: "wk", yr: "yr" });
const DISPLAY_FR = Object.freeze({ b: "o", kb: "ko", mb: "Mo", gb: "Go", tb: "To", kib: "Kio", mib: "Mio", gib: "Gio", tib: "Tio", d: "j", wk: "sem.", yr: "an", cup: "tasse" });

/**
 * `10 km en miles`, `72 °F in C`, `1,5 Go en Mo`: the converted value, or
 * null.
 * @param {string} query
 * @param {string} [lang]
 * @returns {{ value: number, from: string, to: string, text: string } | null}
 */
export function convert(query, lang = "en") {
  const m = /^\s*(-?\d+(?:[.,]\d+)?|[.,]\d+)\s*(fl oz|[a-zà-ÿµ°²³"/]+)\s+(?:en|in|to|vers|=|->|→|=>)\s+(fl oz|[a-zà-ÿµ°²³"/]+)\s*$/i.exec(String(query ?? "").slice(0, MAX_INPUT));
  if (!m) return null;
  const from = unitOf(m[2]);
  const to = unitOf(m[3]);
  if (!from || !to || from.kind !== to.kind || from.unit === to.unit) return null;
  const v = Number(m[1].replace(",", "."));
  const value = from.kind === "temperature" ? temperature(v, from.unit, to.unit) : (v * UNITS[from.kind][from.unit]) / UNITS[to.kind][to.unit];
  const fr = /^fr\b/i.test(String(lang));
  const show = (u) => (fr && DISPLAY_FR[u]) || DISPLAY[u] || u;
  return { value, from: show(from.unit), to: show(to.unit), text: `${formatNumber(v, lang)} ${show(from.unit)} = ${formatNumber(value, lang, 7)} ${show(to.unit)}` };
}

/** Cities (and a few countries) and their time zone, names folded to ASCII. */
export const CITIES = Object.freeze({
  paris: "Europe/Paris", london: "Europe/London", londres: "Europe/London", berlin: "Europe/Berlin", madrid: "Europe/Madrid", rome: "Europe/Rome",
  bruxelles: "Europe/Brussels", brussels: "Europe/Brussels", geneve: "Europe/Zurich", zurich: "Europe/Zurich", amsterdam: "Europe/Amsterdam", lisbonne: "Europe/Lisbon", lisbon: "Europe/Lisbon",
  moscou: "Europe/Moscow", moscow: "Europe/Moscow", istanbul: "Europe/Istanbul", athenes: "Europe/Athens", athens: "Europe/Athens", kiev: "Europe/Kyiv", kyiv: "Europe/Kyiv",
  "new york": "America/New_York", "new-york": "America/New_York", nyc: "America/New_York", montreal: "America/Toronto", toronto: "America/Toronto", quebec: "America/Toronto",
  chicago: "America/Chicago", denver: "America/Denver", "los angeles": "America/Los_Angeles", "san francisco": "America/Los_Angeles", seattle: "America/Los_Angeles", vancouver: "America/Vancouver",
  mexico: "America/Mexico_City", "sao paulo": "America/Sao_Paulo", "rio": "America/Sao_Paulo", "buenos aires": "America/Argentina/Buenos_Aires", bogota: "America/Bogota", lima: "America/Lima",
  guadeloupe: "America/Guadeloupe", "pointe-a-pitre": "America/Guadeloupe", "les abymes": "America/Guadeloupe", martinique: "America/Martinique", "fort-de-france": "America/Martinique",
  guyane: "America/Cayenne", cayenne: "America/Cayenne", haiti: "America/Port-au-Prince", "port-au-prince": "America/Port-au-Prince", reunion: "Indian/Reunion", "la reunion": "Indian/Reunion", "saint-denis": "Indian/Reunion",
  mayotte: "Indian/Mayotte", tahiti: "Pacific/Tahiti", papeete: "Pacific/Tahiti", noumea: "Pacific/Noumea", "nouvelle-caledonie": "Pacific/Noumea",
  dakar: "Africa/Dakar", abidjan: "Africa/Abidjan", casablanca: "Africa/Casablanca", alger: "Africa/Algiers", algiers: "Africa/Algiers", tunis: "Africa/Tunis", "le caire": "Africa/Cairo", cairo: "Africa/Cairo",
  lagos: "Africa/Lagos", kinshasa: "Africa/Kinshasa", nairobi: "Africa/Nairobi", johannesburg: "Africa/Johannesburg",
  dubai: "Asia/Dubai", "tel aviv": "Asia/Jerusalem", jerusalem: "Asia/Jerusalem", delhi: "Asia/Kolkata", "new delhi": "Asia/Kolkata", mumbai: "Asia/Kolkata", bangalore: "Asia/Kolkata",
  bangkok: "Asia/Bangkok", singapore: "Asia/Singapore", singapour: "Asia/Singapore", "hong kong": "Asia/Hong_Kong", shanghai: "Asia/Shanghai", pekin: "Asia/Shanghai", beijing: "Asia/Shanghai",
  seoul: "Asia/Seoul", tokyo: "Asia/Tokyo", osaka: "Asia/Tokyo", taipei: "Asia/Taipei", manille: "Asia/Manila", manila: "Asia/Manila", jakarta: "Asia/Jakarta",
  sydney: "Australia/Sydney", melbourne: "Australia/Melbourne", perth: "Australia/Perth", auckland: "Pacific/Auckland", honolulu: "Pacific/Honolulu", utc: "UTC", gmt: "UTC",
});

/**
 * A name folded for lookup: lower case, accents removed, spaces collapsed.
 * @param {string} s
 * @returns {string}
 */
function fold(s) {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * `heure à Tokyo`, `time in new york`, `quelle heure est-il à Dakar`: the
 * time there now, or null.
 * @param {string} query
 * @param {Date} now
 * @param {string} [lang]
 * @returns {{ city: string, zone: string, time: string, text: string } | null}
 */
export function timeIn(query, now, lang = "en") {
  const q = fold(query).replace(/[?!.]+$/, "");
  const m = /^(?:quelle heure (?:est-il|il est) |heure |l'heure |time |what time is it |current time )(?:a |à |au |aux |en |in |at )?(.+)$/.exec(q) ?? /^(.+?) (?:heure|time)$/.exec(q);
  if (!m) return null;
  const city = m[1].replace(/^(?:a|à|in|at|en) /, "").trim();
  const zone = CITIES[city];
  if (!zone) return null;
  const fr = /^fr\b/i.test(String(lang));
  const locale = fr ? "fr-FR" : "en-GB";
  const time = new Intl.DateTimeFormat(locale, { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(now);
  const day = new Intl.DateTimeFormat(locale, { timeZone: zone, weekday: "long", day: "numeric", month: "long" }).format(now);
  const offset = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" }).formatToParts(now).find((p) => p.type === "timeZoneName")?.value ?? "";
  // The name as typed (accents kept) when it can be found, else capitalised.
  const typed = String(query).normalize("NFC").trim().replace(/[?!.\s]+$/, "").slice(-city.length);
  const name = fold(typed) === city ? typed.charAt(0).toUpperCase() + typed.slice(1) : city.replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase());
  return { city: name, zone, time, text: `${time} — ${day} (${name}, ${offset.replace("GMT", "UTC")})` };
}

/**
 * The instant answer for a query, or null: a time, a conversion or a
 * calculation (checked in that order; a plain number is not an answer).
 * @param {string} query
 * @param {{ lang?: string, now?: Date }} [options]
 * @returns {{ kind: "time" | "convert" | "calc", text: string, value?: string } | null}
 */
export function instantAnswer(query, { lang = "en", now = new Date() } = {}) {
  const q = String(query ?? "").trim();
  if (!q || q.length > MAX_INPUT) return null;
  const t = timeIn(q, now, lang);
  if (t) return { kind: "time", text: t.text, value: t.time };
  const c = convert(q, lang);
  if (c) return { kind: "convert", text: c.text, value: formatNumber(c.value, lang, 7) };
  // A calculation needs an operator or a function: "2024" or "pi" alone is a search.
  if (!/[-+*/^%×÷()]|\d\s*x\s*\d|^=|\b(?:sqrt|racine|sin|cos|tan|ln|log|exp|abs)\b/i.test(q) || /^-?\d+$/.test(q)) return null;
  // Dates, phone numbers and versions ("2024-01-01", "0590-12-34") are searches too.
  if (/^\d+(?:[-/.]\d+){2,}$/.test(q) || /^\d+-\d+$/.test(q)) return null;
  const v = evaluate(q);
  if (v === null) return null;
  return { kind: "calc", text: `${q.replace(/^=\s*/, "")} = ${formatNumber(v, lang)}`, value: formatNumber(v, lang) };
}
