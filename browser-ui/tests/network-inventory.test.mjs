import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { INVENTORY_AFTER_MS, INVENTORY_MAX_MS, documentedHosts, hostsFromLog, inventoryRestMs, unknownHosts } from "../../scripts/network-inventory.mjs";

const LOG = `2026-12-15 10:00:01.123000 UTC - [Parent 1234: Main Thread]: D/nsHostResolver Resolving host [dns.quad9.net]<> type 1. [this=0x1]
2026-12-15 10:00:02.000000 UTC - [Parent 1234: Socket Thread]: D/nsHostResolver Resolving host [firefox.settings.services.mozilla.com]<> type 1. [this=0x1]
2026-12-15 10:00:03.000000 UTC - [Parent 1234: Main Thread]: D/nsHostResolver Resolving host [dns.quad9.net]<> type 65. [this=0x1]
2026-12-15 10:00:04.000000 UTC - [Parent 1234: Main Thread]: D/nsHostResolver Resolving host [ublockorigin.github.io]<> type 1. [this=0x1]
2026-12-15 10:00:05.000000 UTC - [Parent 1234: Main Thread]: D/nsHostResolver Resolving host [localhost]<> type 1. [this=0x1]
2026-12-15 10:00:06.000000 UTC - [Parent 1234: Main Thread]: D/nsHostResolver Resolving host [tracker.example.net.]<> type 1. [this=0x1]`;

test("the network inventory reads Gecko's DNS log and flags undocumented servers", () => {
  assert.equal(INVENTORY_AFTER_MS, 60_000);
  const hosts = hostsFromLog(LOG);
  assert.deepEqual(hosts, ["dns.quad9.net", "firefox.settings.services.mozilla.com", "ublockorigin.github.io", "localhost", "tracker.example.net"]);
  const privacy = readFileSync(new URL("../../docs/PRIVACY.md", import.meta.url), "utf8");
  const documented = documentedHosts(privacy);
  for (const host of ["dns.quad9.net", "firefox.settings.services.mozilla.com", "safebrowsing.googleapis.com", "addons.mozilla.org", "api.github.com"]) assert.ok(documented.includes(host), host);
  assert.ok(!documented.some((h) => /\.(js|json)$/.test(h)), "file names are not hosts");
  // uBlock's list servers are matched by domain; loopback is never counted.
  assert.deepEqual(unknownHosts(hosts, documented), ["tracker.example.net"]);
  assert.deepEqual(unknownHosts(["evilgithub.io", "x.github.io", "127.0.0.1", "::1"], documented), ["evilgithub.io"]);
  assert.deepEqual(hostsFromLog("nothing here"), []);
});

test("the rest before the inventory: a minute, up to ten on request", () => {
  assert.equal(INVENTORY_MAX_MS, 600_000);
  for (const v of [undefined, "", "abc", "30", "59", "-600", "1e3", "600.5", " "]) assert.equal(inventoryRestMs(v), 60_000, String(v));
  assert.equal(inventoryRestMs("60"), 60_000);
  assert.equal(inventoryRestMs("61"), 61_000);
  assert.equal(inventoryRestMs("600"), 600_000);
  assert.equal(inventoryRestMs(" 300 "), 300_000);
  assert.equal(inventoryRestMs("3600"), 600_000);
});
