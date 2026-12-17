// @ts-check
/**
 * container-model.mjs — banks and webmail in containers of their own.
 *
 * A Firefox container keeps its own cookies, storage and cache: a bank
 * opened in the *Bank* container shares nothing with the sites in the
 * normal tabs (no tracker cookie follows you there, no page of another site
 * can ride on the bank's session). OxideFox reopens a bank's or a webmail's
 * page in its container when you go there yourself (typed address,
 * bookmark, start page, a search result), and never in the middle of
 * another site's flow: a card payment's 3-D Secure step, sent by the shop to
 * the bank, stays in the shop's tab, so payments keep working.
 *
 * The setting (`storage.local`, `AUTO_CONTAINERS_KEY`) is `off`, `banks`
 * (the default) or `all` (banks and webmail; webmail is not on by default
 * because it signs you out of Gmail or Outlook once, in the normal tabs).
 */

/** The setting's key in `storage.local`. */
export const AUTO_CONTAINERS_KEY = "oxidefox:auto-containers";
/** The setting's values; the first one is not the default. */
export const AUTO_CONTAINER_MODES = Object.freeze(["off", "banks", "all"]);
/** The default mode. */
export const AUTO_CONTAINERS_DEFAULT = "banks";

/**
 * The groups, their container's look and their sites (a site's subdomains
 * belong to it).
 * @type {Readonly<Record<"bank" | "mail", { name: { fr: string, en: string }, color: string, icon: string, hosts: readonly string[] }>>}
 */
export const CONTAINER_GROUPS = Object.freeze({
  bank: Object.freeze({
    name: Object.freeze({ fr: "Banque", en: "Bank" }),
    color: "green",
    icon: "dollar",
    hosts: Object.freeze([
      // France and the French Caribbean.
      "credit-agricole.fr", "ca-guadeloupe.fr", "ca-martinique.fr", "labanquepostale.fr", "bnpparibas.net", "mabanque.bnpparibas", "societegenerale.fr", "particuliers.sg.fr",
      "lcl.fr", "creditmutuel.fr", "cic.fr", "caisse-epargne.fr", "banquepopulaire.fr", "bred.fr", "boursobank.com", "boursorama.com", "fortuneo.fr", "hellobank.fr",
      "monabanq.com", "ma-french-bank.fr", "axa.fr", "credit-cooperatif.coop", "banque-france.fr", "shinebank.fr", "qonto.com", "nickel.eu",
      // Elsewhere, and payment services.
      "paypal.com", "revolut.com", "n26.com", "wise.com", "ing.com", "ing.fr", "hsbc.com", "hsbc.fr", "barclays.co.uk", "chase.com", "bankofamerica.com", "wellsfargo.com",
      "citi.com", "capitalone.com", "americanexpress.com", "santander.com", "deutsche-bank.de", "commerzbank.de", "ubs.com", "credit-suisse.com", "postfinance.ch", "kbc.be", "belfius.be",
      "desjardins.com", "rbcroyalbank.com", "td.com", "bnc.ca",
    ]),
  }),
  mail: Object.freeze({
    name: Object.freeze({ fr: "Messagerie", en: "Mail" }),
    color: "blue",
    icon: "fingerprint",
    hosts: Object.freeze(["mail.google.com", "outlook.live.com", "outlook.office.com", "outlook.office365.com", "mail.proton.me", "mail.yahoo.com", "mail.aol.com", "webmail.laposte.net", "messagerie.orange.fr", "webmail.sfr.fr", "zimbra.free.fr", "mail.tutanota.com", "app.tuta.com", "www.icloud.com", "mail.zoho.com", "mail.gmx.com", "mail.yandex.com"]),
  }),
});

/**
 * Match patterns for sites and their subdomains, so a request listener is
 * only woken for them (a blocking listener on every page would hold each
 * navigation until the extension answers).
 * @param {readonly string[]} sites
 * @returns {string[]}
 */
export function sitePatterns(sites) {
  return sites.flatMap((site) => [`*://${site}/*`, `*://*.${site}/*`]);
}

/** Every site a container may take, whatever the mode (it is checked per request). */
export const CONTAINER_PATTERNS = Object.freeze(sitePatterns([...CONTAINER_GROUPS.bank.hosts, ...CONTAINER_GROUPS.mail.hosts]));

/** Where a click that leads to a bank still counts as "you went there". */
const STARTING_POINTS = Object.freeze(["google.com", "google.fr", "bing.com", "duckduckgo.com", "qwant.com", "ecosia.org", "startpage.com", "search.brave.com", "search.yahoo.com", "lilo.org"]);

/**
 * Whether `host` is `site` or one of its subdomains.
 * @param {string} host
 * @param {string} site
 * @returns {boolean}
 */
function within(host, site) {
  return host === site || host.endsWith(`.${site}`);
}

/**
 * The group of an address, if the mode covers it.
 * @param {string} url
 * @param {string} [mode]
 * @returns {"bank" | "mail" | null}
 */
export function containerGroupOf(url, mode = AUTO_CONTAINERS_DEFAULT) {
  if (mode === "off") return null;
  let host;
  try {
    const u = new URL(String(url));
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    host = u.hostname.toLowerCase();
  } catch {
    return null;
  }
  // icloud.com is a bank of photos too: only its mail counts.
  if (host === "www.icloud.com" && !/^\/mail\b/.test(new URL(String(url)).pathname)) return null;
  if (CONTAINER_GROUPS.bank.hosts.some((s) => within(host, s))) return "bank";
  if (mode === "all" && CONTAINER_GROUPS.mail.hosts.some((s) => within(host, s))) return "mail";
  return null;
}

/**
 * Whether a navigation was started by you (typed, bookmark, start page,
 * search result, the same group) rather than by another site's flow.
 * @param {string | undefined} originUrl the page that started it, if any
 * @param {"bank" | "mail"} group
 * @returns {boolean}
 */
export function startedByYou(originUrl, group) {
  if (!originUrl) return true;
  let u;
  try {
    u = new URL(String(originUrl));
  } catch {
    return true;
  }
  if (u.protocol === "moz-extension:" || u.protocol === "about:" || u.protocol === "chrome:" || u.protocol === "file:") return true;
  // Inside the same group (a bank's page leading to its sign-in site).
  if (containerGroupOf(originUrl, "all") === group) return true;
  return STARTING_POINTS.some((s) => within(u.hostname.toLowerCase(), s));
}

/**
 * The decision for a top-level navigation: the group to reopen it in, or
 * null to leave it alone.
 * @param {{ url: string, originUrl?: string, cookieStoreId?: string, type?: string, method?: string, incognito?: boolean }} details
 * @param {string} mode
 * @param {Record<string, string>} stores the container's cookieStoreId per group
 * @returns {"bank" | "mail" | null}
 */
export function isolationFor(details, mode, stores) {
  if (!details || details.type !== "main_frame" || details.incognito) return null;
  // A form sent with POST cannot be replayed in another tab.
  if (details.method && details.method !== "GET") return null;
  const group = containerGroupOf(details.url, mode);
  if (!group) return null;
  if (stores?.[group] && details.cookieStoreId === stores[group]) return null;
  // A tab already in another container (yours) is left as it is.
  if (details.cookieStoreId && details.cookieStoreId !== "firefox-default") return null;
  return startedByYou(details.originUrl, group) ? group : null;
}

/**
 * A stored mode, made valid.
 * @param {unknown} value
 * @returns {"off" | "banks" | "all"}
 */
export function containerMode(value) {
  return AUTO_CONTAINER_MODES.includes(/** @type {string} */ (value)) ? /** @type {"off" | "banks" | "all"} */ (value) : AUTO_CONTAINERS_DEFAULT;
}

/**
 * Payment pages no agent may act on (I07), on top of the banks and
 * payment services above: card forms and wallets that a
 * shop sends you to. A host covers its subdomains.
 */
export const PAYMENT_HOSTS = Object.freeze([
  "checkout.stripe.com", "js.stripe.com", "pay.google.com", "payments.google.com", "pay.amazon.com", "payments.amazon.com",
  "secure.checkout.visa.com", "src.mastercard.com", "masterpass.com", "klarna.com", "alma.eu", "oney.fr", "lydia-app.com",
  "adyen.com", "checkout.com", "braintreegateway.com", "worldpay.com", "payplug.com", "lemonway.com", "mangopay.com",
  "secure.payzen.eu", "paiement.systempay.fr", "e-transactions.fr", "monetico-services.com", "secure-checkout.apple.com",
]);

/**
 * Why an agent may not act on `url` (I07): `"bank"` for a bank or payment
 * service, `"payment"` for a card form or wallet, null otherwise. Holds
 * whatever the automatic-container setting says.
 * @param {unknown} url
 * @returns {"bank" | "payment" | null}
 */
export function agentForbidden(url) {
  let host;
  try {
    const u = new URL(String(url ?? ""));
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    host = u.hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return null;
  }
  if (containerGroupOf(`https://${host}/`, "banks") === "bank") return "bank";
  return PAYMENT_HOSTS.some((h) => host === h || host.endsWith(`.${h}`)) ? "payment" : null;
}
