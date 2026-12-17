// @ts-check
/**
 * guard-model.mjs — lookalike sites: an address that imitates a site you
 * use (or a brand phishing kits copy), such as `paypa1.com`,
 * `rnicrosoft.com` or `ameli-remboursement.fr`. Pure rules; the background
 * page checks each address a tab opens and warns once per site.
 *
 * It complements Firefox's own defences (Safe Browsing, punycode shown for
 * mixed scripts): those know reported sites, this one catches a fresh copy
 * of a site you visit.
 */

import { editDistance } from "./local-search.mjs";

/** Two-part public suffixes common enough to matter here. */
const TWO_PART_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "com.au", "net.au", "org.au", "co.nz", "co.jp", "ne.jp", "or.jp", "com.br", "com.mx", "com.ar", "com.tr", "com.cn", "com.hk", "com.sg", "co.in", "co.za", "co.kr",
  "gouv.fr", "asso.fr", "nom.fr", "com.fr", "tm.fr", "gouv.qc.ca", "qc.ca", "gc.ca", "com.gp", "com.mq", "com.re",
]);

/**
 * The registrable name of a host (`www.impots.gouv.fr` → `impots.gouv.fr`)
 * and its label (`impots`). IP addresses and single labels give null.
 * @param {string} host
 * @returns {{ domain: string, label: string } | null}
 */
export function registrable(host) {
  const h = String(host ?? "").toLowerCase().replace(/\.$/, "");
  if (!h || /^[\d.]+$/.test(h) || h.includes(":") || !h.includes(".")) return null;
  const parts = h.split(".");
  const three = parts.slice(-3).join(".");
  const two = parts.slice(-2).join(".");
  const take = TWO_PART_SUFFIXES.has(three) ? 4 : TWO_PART_SUFFIXES.has(two) ? 3 : 2;
  if (parts.length < take) return null;
  const domain = parts.slice(-take).join(".");
  return { domain, label: parts[parts.length - take] };
}

/**
 * A label with lookalike characters folded together (`0`→`o`, `1`/`i`→`l`,
 * `rn`→`m`, `vv`→`w`, `5`→`s`, `3`→`e`, hyphens dropped), to compare what
 * the eye sees rather than what is written.
 * @param {string} label
 * @returns {string}
 */
export function skeleton(label) {
  return String(label ?? "")
    .toLowerCase()
    .replace(/rn/g, "m")
    .replace(/vv/g, "w")
    .replace(/cl/g, "d")
    .replace(/0/g, "o")
    .replace(/[1i|]/g, "l")
    .replace(/5/g, "s")
    .replace(/3/g, "e")
    .replace(/-/g, "");
}

/** Brands phishing kits copy most (in France and elsewhere). */
export const PHISHED = Object.freeze([
  "paypal.com", "google.com", "gmail.com", "microsoft.com", "live.com", "outlook.com", "office.com", "apple.com", "icloud.com", "amazon.com", "amazon.fr", "facebook.com", "instagram.com", "whatsapp.com", "netflix.com",
  "github.com", "binance.com", "coinbase.com", "ameli.fr", "impots.gouv.fr", "service-public.fr", "caf.fr", "laposte.fr", "labanquepostale.fr", "credit-agricole.fr", "bnpparibas.com", "societegenerale.fr", "boursorama.com",
  "orange.fr", "free.fr", "sfr.fr", "bouyguestelecom.fr", "leboncoin.fr", "vinted.fr", "antai.gouv.fr", "francetravail.fr", "edf.fr", "colissimo.fr", "chronopost.fr", "dhl.com", "ups.com", "fedex.com",
]);

/**
 * The known site that `host` imitates, or null. `known` holds registrable
 * domains (the user's frequent sites and {@link PHISHED}); a host that is
 * itself one of them is never a lookalike.
 * - same skeleton, different spelling: `paypa1.com`, `rnicrosoft.com`;
 * - one edit away on a label of 7 letters or more: `rnicrosoftt.com`,
 *   `facebok.com` (shorter names give too many honest neighbours);
 * - the brand plus words on another domain: `ameli-remboursement.fr`,
 *   `paypal-secure.com` (labels of 5 letters or more).
 * @param {string} host
 * @param {Iterable<string>} known
 * @returns {string | null}
 */
export function lookalikeOf(host, known) {
  const mine = registrable(host);
  if (!mine) return null;
  const list = [...known].map((k) => registrable(k) ?? { domain: k, label: k }).filter((k) => k.label);
  if (list.some((k) => k.domain === mine.domain)) return null;
  const shape = skeleton(mine.label);
  for (const k of list) {
    if (k.label === mine.label) continue; // same name, other ending (amazon.de): a real sister site, usually
    if (skeleton(k.label) === shape) return k.domain;
    if (k.label.length >= 7 && editDistance(k.label, mine.label, 1) <= 1) return k.domain;
    if (k.label.length >= 5 && new RegExp(`(^|-)${k.label.replace(/[^a-z0-9]/g, "")}(-|$)`).test(mine.label) && mine.label !== k.label) return k.domain;
  }
  return null;
}

/** A site seen less recently than this is "known" (a visit today is this visit). */
export const KNOWN_AFTER_MS = 24 * 3600_000;

/**
 * The site to check before a password is typed on `url`: its registrable
 * domain, or null when there is nothing to check (not http(s), an IP
 * address, `localhost`, a single-label name).
 * @param {string} url
 * @returns {string | null}
 */
export function passwordSite(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  return registrable(u.hostname)?.domain ?? null;
}

/**
 * Whether `url` is a page of the site `domain` (the domain or a subdomain).
 * @param {string} url
 * @param {string} domain
 */
export function onSite(url, domain) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === domain || host.endsWith(`.${domain}`);
  } catch {
    return false;
  }
}

/**
 * Whether one of these visit times (ms) is older than {@link KNOWN_AFTER_MS}.
 * @param {number[]} times
 * @param {number} now
 */
export function visitedBefore(times, now) {
  return times.some((t) => Number.isFinite(t) && t < now - KNOWN_AFTER_MS);
}
