// @ts-check
/**
 * confirm-model.mjs — the confirmation an outside program's request needs
 * (S03). A script or an agent holding the daemon's token that asks the
 * launcher to *act* (restart, open a profile, Tor, a folder, an engine
 * page, send a request, use the assistant, update) waits until the user
 * allows it here; the launcher hands the request to the HUD through the
 * agent bridge (`kind: "confirm"`), the HUD opens `pages/confirm.html`.
 *
 * The answer is taken only from that page (its address) and only with the
 * request's one-time nonce, so a web page's content script cannot answer.
 * Closing the window refuses; no answer within {@link CONFIRM_WAIT_MS}
 * refuses without counting as a refusal (three refusals in a row block
 * outside programs until the user allows them again from the sidebar).
 */

/** The message the confirmation page sends back. */
export const CONFIRM_ANSWER = "oxidefox:confirm-answer";

/** How long the window waits (the launcher gives up after 60 s). */
export const CONFIRM_WAIT_MS = 55_000;

/** What each `act` method does, in the user's words. */
export const CONFIRM_ACTIONS = Object.freeze({
  "browser.restart": { en: "restart OxideFox", fr: "redémarrer OxideFox" },
  "browser.default.set": { en: "make OxideFox the default browser", fr: "faire d'OxideFox le navigateur par défaut" },
  "browser.folder.open": { en: "open a folder of OxideFox", fr: "ouvrir un dossier d'OxideFox" },
  "browser.page.open": { en: "open an engine page", fr: "ouvrir une page du moteur" },
  "browser.tor.open": { en: "open an address in Tor Browser", fr: "ouvrir une adresse dans Tor Browser" },
  "browser.http.send": { en: "send a web request from your PC", fr: "envoyer une requête web depuis votre PC" },
  "browser.ai.chat": { en: "use your AI assistant (and its API key)", fr: "utiliser votre assistant IA (et sa clé d'API)" },
  "browser.update.start": { en: "download and install an update", fr: "télécharger et installer une mise à jour" },
  "browser.users.open": { en: "open an OxideFox profile", fr: "ouvrir un profil OxideFox" },
});

/** The page's words. */
export const CONFIRM_TEXT = Object.freeze({
  en: Object.freeze({
    title: "Allow this program?",
    intro: "A program on this PC (a script or an agent using OxideFox's local connection) asks to",
    unknown: "run",
    hint: "If you did not start it, refuse. After three refusals in a row, outside programs are blocked until you allow them again from the sidebar.",
    allow: "Allow",
    refuse: "Refuse",
  }),
  fr: Object.freeze({
    title: "Autoriser ce programme ?",
    intro: "Un programme de ce PC (un script ou un agent qui passe par la connexion locale d'OxideFox) demande à",
    unknown: "lancer",
    hint: "Si vous ne l'avez pas lancé, refusez. Après trois refus de suite, les programmes extérieurs sont bloqués jusqu'à ce que vous les autorisiez à nouveau depuis le panneau latéral.",
    allow: "Autoriser",
    refuse: "Refuser",
  }),
});

/**
 * The page's content for a request.
 * @param {string} method the launcher method (`browser.restart`…)
 * @param {string} detail what the launcher shows of it (a site, a name)
 * @param {string} lang "fr" or anything else for English
 * @returns {{ lang: "en" | "fr", title: string, intro: string, action: string, detail: string, hint: string, allow: string, refuse: string }}
 */
export function confirmView(method, detail, lang) {
  const l = lang === "fr" ? "fr" : "en";
  const t = CONFIRM_TEXT[l];
  const name = String(method ?? "");
  const known = Object.hasOwn(CONFIRM_ACTIONS, name) ? CONFIRM_ACTIONS[name][l] : null;
  return {
    lang: l,
    title: t.title,
    intro: t.intro,
    action: known ?? `${t.unknown} ${name || "?"}`,
    detail: String(detail ?? "").slice(0, 80),
    hint: t.hint,
    allow: t.allow,
    refuse: t.refuse,
  };
}

/**
 * The page's address for a request.
 * @param {string} base `browser.runtime.getURL("pages/confirm.html")`
 * @param {{ nonce: string, method: string, detail?: string }} request
 * @returns {string}
 */
export function confirmPageUrl(base, { nonce, method, detail = "" }) {
  const q = new URLSearchParams({ n: String(nonce), m: String(method), d: String(detail) });
  return `${base}?${q}`;
}

/**
 * The request the page was opened for.
 * @param {string} search `location.search`
 * @returns {{ nonce: string, method: string, detail: string }}
 */
export function readConfirmParams(search) {
  const q = new URLSearchParams(String(search ?? ""));
  return { nonce: q.get("n") ?? "", method: q.get("m") ?? "", detail: q.get("d") ?? "" };
}

/**
 * Whether a runtime message is the answer to the request with `nonce`,
 * sent by the confirmation page itself.
 * @param {unknown} message
 * @param {{ url?: string } | undefined} sender
 * @param {string} base the page's address, without the query
 * @param {string} nonce
 * @returns {boolean}
 */
export function isConfirmAnswer(message, sender, base, nonce) {
  const m = /** @type {{ type?: unknown, nonce?: unknown, allow?: unknown }} */ (message ?? {});
  const from = String(sender?.url ?? "");
  return (
    m.type === CONFIRM_ANSWER &&
    typeof m.allow === "boolean" &&
    typeof nonce === "string" &&
    nonce.length >= 16 &&
    m.nonce === nonce &&
    Boolean(base) &&
    (from === base || from.startsWith(`${base}?`))
  );
}

/**
 * What the HUD answers the launcher: allowed, refused (counts towards the
 * block) or not answered (does not count).
 * @param {boolean | null} allow `null` when nobody answered
 * @returns {{ ok: true, allowed: number, denied: number, answered: boolean }}
 */
export function confirmReply(allow) {
  return { ok: true, allowed: allow === true ? 1 : 0, denied: allow === false ? 1 : 0, answered: allow !== null };
}

/**
 * A one-time nonce: 128 random bits as 32 hex digits.
 * @param {{ getRandomValues: (a: Uint8Array) => Uint8Array }} [crypto]
 * @returns {string}
 */
export function newNonce(crypto = globalThis.crypto) {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
