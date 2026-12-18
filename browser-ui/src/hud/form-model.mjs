// @ts-check
/**
 * form-model.mjs
 *
 * Pure rules behind *Fill This Form Step by Step*: which fields of a form
 * are filled (never passwords, one-time codes, cards, files or hidden
 * fields), what each field asks for (autocomplete tokens first, then its
 * name, id and label in English or French), and the suggestion taken from
 * "my details", kept in the extension's storage on this computer only.
 *
 * Elements are read through a duck-typed interface (`tagName`,
 * `getAttribute`, `type`, `name`, `id`, `labels`, `disabled`, `readOnly`,
 * `hidden`, `value`, `options`), so the rules are tested without a browser.
 */

import { isSecretField, nameOf } from "./macro-model.mjs";

/** `storage.local` key: `{ [kind]: value }`. */
export const DETAILS_KEY = "oxidefox:my-details";
/** Characters kept per detail. */
export const MAX_DETAIL = 300;

/** What a field may ask for, with its English and French names. */
export const DETAIL_KINDS = Object.freeze([
  { kind: "given-name", en: "First name", fr: "Prénom" },
  { kind: "family-name", en: "Last name", fr: "Nom de famille" },
  { kind: "name", en: "Full name", fr: "Nom complet" },
  { kind: "email", en: "Email", fr: "E-mail" },
  { kind: "tel", en: "Phone", fr: "Téléphone" },
  { kind: "organization", en: "Company", fr: "Société" },
  { kind: "street-address", en: "Street address", fr: "Adresse" },
  { kind: "postal-code", en: "Postal code", fr: "Code postal" },
  { kind: "address-level2", en: "City", fr: "Ville" },
  { kind: "country-name", en: "Country", fr: "Pays" },
  { kind: "bday", en: "Date of birth", fr: "Date de naissance" },
]);
const KINDS = new Set(DETAIL_KINDS.map((d) => d.kind));

/** autocomplete tokens → kind (several tokens mean the same thing). */
const TOKENS = Object.freeze({
  "given-name": "given-name",
  "family-name": "family-name",
  name: "name",
  email: "email",
  tel: "tel",
  "tel-national": "tel",
  organization: "organization",
  "street-address": "street-address",
  "address-line1": "street-address",
  "postal-code": "postal-code",
  "address-level2": "address-level2",
  "country-name": "country-name",
  country: "country-name",
  bday: "bday",
});

/** Words in a field's name, id or label → kind; the first match wins. */
/** @type {[string, RegExp][]} */
const WORDS = [
  ["email", /e-?mail|courriel|mail\b/],
  ["tel", /phone|t[eé]l[eé]phone|\btel\b|mobile|portable|gsm/],
  ["given-name", /first.?name|given|pr[eé]nom|fname/],
  ["family-name", /last.?name|surname|family|nom de famille|lname/],
  ["postal-code", /zip|postal|postcode|code.?postal|\bcp\b/],
  ["address-level2", /city|ville|town|commune|locality/],
  ["country-name", /country|pays/],
  ["street-address", /address|adresse|street|\brue\b|line1/],
  ["organization", /company|organi[sz]ation|soci[eé]t[eé]|entreprise|employer/],
  ["bday", /birth|naissance|bday|dob\b/],
  ["name", /^name$|full.?name|nom complet|your name|votre nom|^nom$|\bnom\b/],
];

const TEXT_TYPES = new Set(["", "text", "email", "tel", "url", "number", "search", "date"]);

const attr = (el, name) => (typeof el?.getAttribute === "function" ? el.getAttribute(name) : null);

/**
 * What a field asks for, or `null` when it is none of {@link DETAIL_KINDS}.
 * @param {any} el
 * @returns {string | null}
 */
export function fieldKind(el) {
  const tokens = String(attr(el, "autocomplete") ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  for (const token of tokens.reverse()) if (TOKENS[token]) return TOKENS[token];
  const type = String(attr(el, "type") ?? "").toLowerCase();
  if (type === "email") return "email";
  if (type === "tel") return "tel";
  const words = [attr(el, "name"), el?.id, nameOf(el)].map((w) => String(w ?? "").toLowerCase().replace(/[_\-[\]]+/g, " ").trim());
  for (const [kind, pattern] of WORDS) if (words.some((w) => w && pattern.test(w))) return kind;
  return null;
}

/**
 * Whether a field is filled step by step: a visible, enabled, editable
 * text field, text area or list, never a secret.
 * @param {any} el
 */
export function isFillable(el) {
  if (!el || el.disabled || el.readOnly || el.hidden || attr(el, "aria-hidden") === "true") return false;
  const tag = String(el.tagName ?? "").toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return !isSecretField(el);
  if (tag !== "INPUT") return false;
  const type = String(attr(el, "type") ?? "").toLowerCase();
  return TEXT_TYPES.has(type) && !isSecretField(el);
}

/**
 * The steps for a form's fields: one per fillable field, with what it asks
 * for and the suggestion from `details` (the field's own value when it
 * already has one).
 * @param {any[]} elements the form's elements, in order
 * @param {Record<string, string>} details
 * @returns {{ index: number, label: string, kind: string | null, suggestion: string, filled: boolean }[]}
 */
export function formSteps(elements, details) {
  const out = [];
  [...(elements ?? [])].forEach((el, index) => {
    if (!isFillable(el)) return;
    const kind = fieldKind(el);
    const current = String(el.value ?? "");
    const label = nameOf(el) || String(attr(el, "name") ?? "") || `#${index + 1}`;
    out.push({ index, label, kind, suggestion: current || suggestionFor(kind, details, el), filled: current !== "" });
  });
  return out;
}

/**
 * The value of `details` for `kind`, shaped for the field: a full name
 * from the first and last names when only those are known, a list option
 * whose text or value matches.
 * @param {string | null} kind
 * @param {Record<string, string> | null | undefined} details
 * @param {any} [el]
 */
export function suggestionFor(kind, details, el) {
  if (!kind || !details) return "";
  let value = String(details[kind] ?? "");
  if (!value && kind === "name") value = [details["given-name"], details["family-name"]].filter(Boolean).join(" ");
  if (!value) return "";
  if (String(el?.tagName ?? "").toUpperCase() === "SELECT") {
    const want = value.toLowerCase();
    const option = [...(el.options ?? [])].find((o) => String(o.value).toLowerCase() === want || String(o.text ?? "").trim().toLowerCase() === want);
    return option ? String(option.value) : "";
  }
  return value;
}

/**
 * `details` with `value` remembered for `kind` (an empty value forgets
 * it); unknown kinds are ignored.
 * @param {Record<string, string> | null | undefined} details
 * @param {string | null} kind
 * @param {string} value
 */
export function rememberDetail(details, kind, value) {
  const out = details && typeof details === "object" ? { ...details } : {};
  if (!kind || !KINDS.has(kind)) return out;
  const clean = String(value ?? "")
    .trim()
    .slice(0, MAX_DETAIL);
  if (clean) out[kind] = clean;
  else delete out[kind];
  return out;
}

/**
 * The name of a kind in the HUD's language.
 * @param {string | null} kind
 * @param {string} lang
 */
export function kindName(kind, lang) {
  const d = DETAIL_KINDS.find((x) => x.kind === kind);
  if (!d) return "";
  return /^fr\b/i.test(String(lang ?? "")) ? d.fr : d.en;
}

/**
 * The form to fill: the one holding the focused field, else the one with
 * the most fillable fields (a page without `<form>` counts as one).
 * @param {{ elements: any[] }[]} forms
 * @param {any} [focused] the focused element
 * @returns {number} its index in `forms`, or -1 when none has a fillable field
 */
export function pickForm(forms, focused) {
  const list = [...(forms ?? [])];
  const holding = list.findIndex((f) => focused && [...(f.elements ?? [])].includes(focused) && [...f.elements].some(isFillable));
  if (holding >= 0) return holding;
  let best = -1;
  let most = 0;
  list.forEach((f, i) => {
    const n = [...(f.elements ?? [])].filter(isFillable).length;
    if (n > most) {
      most = n;
      best = i;
    }
  });
  return best;
}
