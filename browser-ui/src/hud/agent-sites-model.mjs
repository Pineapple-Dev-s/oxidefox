// @ts-check
/**
 * agent-sites-model.mjs — the "only the sites I list" switch for agents
 * (I07), over the launcher's per-site `agent_permissions` (`pattern → mode`,
 * read by m10 on every request: an exact host beats `*.domain`, which beats
 * `*`). The switch is the `*` rule set to `deny`; each listed site is an exact
 * host with its own mode. Banks and payment pages can never be listed: the
 * HUD refuses them before m10 whatever the rules say (`agentForbidden`).
 */

import { agentForbidden } from "./container-model.mjs";

/** The modes a listed site may have, from the most to the least supervised. */
export const LISTED_MODES = ["confirm_all", "read", "ask"];

/** The catch-all rule, and the mode that turns it into a whitelist. */
const ALL = "*";
const DENY = "deny";

/** A copy of the rules as a plain `pattern → mode` object (anything else: none). */
function copy(rules) {
  const out = {};
  if (!rules || typeof rules !== "object" || Array.isArray(rules)) return out;
  for (const [pattern, mode] of Object.entries(rules)) if (typeof mode === "string") out[pattern] = mode;
  return out;
}

/**
 * Whether agents may act only on the listed sites.
 * @param {Record<string, string> | null | undefined} rules
 */
export function onlyListed(rules) {
  return copy(rules)[ALL] === DENY;
}

/**
 * The rules with the switch on (`* → deny`) or off (the `*` rule removed,
 * so unlisted sites fall back to the launcher's default, `confirm_all`).
 * Turning it off leaves a `*` rule the user set to another mode alone.
 * @param {Record<string, string> | null | undefined} rules
 * @param {boolean} on
 */
export function withOnlyListed(rules, on) {
  const out = copy(rules);
  if (on) out[ALL] = DENY;
  else if (out[ALL] === DENY) delete out[ALL];
  return out;
}

/**
 * The host a page's address is listed under: the exact host of an http(s)
 * address (the URL parser lower-cases it); null for anything else.
 * @param {string} url
 * @returns {string | null}
 */
export function listedHost(url) {
  let parsed;
  try {
    parsed = new URL(String(url));
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  // m10 compares bare hosts: `[::1]` is listed as `::1`.
  return parsed.hostname.replace(/^\[|\]$/g, "");
}

/**
 * The rules with the page's site listed in `mode`, or why not.
 * @param {Record<string, string> | null | undefined} rules
 * @param {string} url
 * @param {string} [mode]
 * @returns {{ rules: Record<string, string>, host: string } | { error: string }}
 */
export function withSite(rules, url, mode = "confirm_all") {
  const host = listedHost(url);
  if (!host) return { error: "only web pages (http or https) can be listed" };
  if (!LISTED_MODES.includes(mode)) return { error: `the mode is one of ${LISTED_MODES.join(", ")}` };
  const forbidden = agentForbidden(url);
  if (forbidden) return { error: `agents never act on a ${forbidden === "bank" ? "bank or payment service" : "payment page"}; it cannot be listed` };
  return { rules: { ...copy(rules), [host]: mode }, host };
}

/**
 * The rules without `pattern` (the catch-all rule stays: that is the switch).
 * @param {Record<string, string> | null | undefined} rules
 * @param {string} pattern
 */
export function withoutSite(rules, pattern) {
  const out = copy(rules);
  if (pattern !== ALL) delete out[pattern];
  return out;
}

/**
 * The named sites, sorted: `[{ pattern, mode }]` (the catch-all rule left out).
 * @param {Record<string, string> | null | undefined} rules
 */
export function listedSites(rules) {
  return Object.entries(copy(rules))
    .filter(([pattern]) => pattern !== ALL)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([pattern, mode]) => ({ pattern, mode }));
}
