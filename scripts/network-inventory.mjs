#!/usr/bin/env node
/**
 * network-inventory.mjs — which servers the browser itself contacted, read
 * from Gecko's DNS log (`MOZ_LOG=nsHostResolver:5`; the lines are at the debug level), against the list
 * docs/PRIVACY.md publishes. Used by `browser-e2e.mjs --gui` on Windows:
 * a host nobody documented fails CI (zero deps).
 *
 *   node scripts/network-inventory.mjs <moz-log files…>
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** How long the browser is left at rest before the inventory is taken. */
export const INVENTORY_AFTER_MS = 60_000;

/**
 * Servers of uBlock Origin's filter lists ("the list authors' servers" in
 * docs/PRIVACY.md): uBlock picks among mirrors itself, so they are matched
 * by domain.
 */
export const LIST_DOMAINS = [
  "github.io",
  "githubusercontent.com",
  "github.com",
  "jsdelivr.net",
  "easylist.to",
  "easylist-downloads.adblockplus.org",
  "adtidy.org",
  "pages.dev",
  "gitlab.io",
  "yoyo.org",
  "statically.io",
  "curbengh.github.io",
  "malware-filter.gitlab.io",
  "secure.fanboy.co.nz",
  "fanboy.co.nz",
];

/**
 * Host names Gecko resolved, in order of first appearance.
 * @param {string} text the MOZ_LOG output (one or more files joined)
 * @returns {string[]}
 */
export function hostsFromLog(text) {
  const seen = new Set();
  for (const m of String(text).matchAll(/Resolving host \[([^\]\s<>]+)\]/g)) seen.add(m[1].toLowerCase().replace(/\.$/, ""));
  return [...seen];
}

/**
 * The host names docs/PRIVACY.md documents (every backticked name).
 * @param {string} markdown
 * @returns {string[]}
 */
export function documentedHosts(markdown) {
  const hosts = new Set();
  for (const m of String(markdown).matchAll(/`([a-z0-9-]+(?:\.[a-z0-9-]+)+)`/gi)) {
    const name = m[1].toLowerCase();
    // Settings and file names (`prefs.js`, `config.json`) are not hosts.
    if (!/\.(js|json|txt|html|md|exe|ja|dll)$/.test(name)) hosts.add(name);
  }
  return [...hosts];
}

/**
 * The hosts nobody documented: not loopback, not an IP literal, not in
 * docs/PRIVACY.md, not a filter-list server.
 * @param {string[]} hosts
 * @param {string[]} documented
 * @returns {string[]}
 */
export function unknownHosts(hosts, documented) {
  const known = new Set(documented);
  const under = (host, domain) => host === domain || host.endsWith(`.${domain}`);
  return hosts.filter((host) => {
    if (host === "localhost" || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) return false;
    if (known.has(host)) return false;
    return !LIST_DOMAINS.some((domain) => under(host, domain));
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const text = process.argv.slice(2).map((f) => readFileSync(f, "utf8")).join("\n");
  const privacy = readFileSync(new URL("../docs/PRIVACY.md", import.meta.url), "utf8");
  const hosts = hostsFromLog(text);
  const unknown = unknownHosts(hosts, documentedHosts(privacy));
  console.log(`hosts: ${hosts.join(", ") || "none"}`);
  console.log(`not in docs/PRIVACY.md: ${unknown.join(", ") || "none"}`);
  process.exit(unknown.length ? 1 : 0);
}
