import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { INVENTORY_AFTER_MS, INVENTORY_MAX_MS, addressesFromLog, documentedHosts, hostsFromLog, inventoryRestMs, isLocalAddress, normalizeIp, remoteEnds, treePids, unexplainedEnds, unknownHosts } from "../../scripts/network-inventory.mjs";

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

test("V01: connections straight to an IP address are told from resolved names", () => {
  assert.equal(normalizeIp(" [2A00:1450::1] "), "2a00:1450::1");
  assert.equal(normalizeIp("::ffff:9.9.9.9"), "9.9.9.9");
  assert.equal(normalizeIp("fe80::1%12"), "fe80::1");
  for (const ip of ["127.0.0.1", "127.5.0.1", "::1", "::", "0.0.0.0", "169.254.1.2", "fe80::1"]) assert.equal(isLocalAddress(ip), true, ip);
  for (const ip of ["9.9.9.9", "10.1.0.4", "2a00:1450::1", "1.27.0.0"]) assert.equal(isLocalAddress(ip), false, ip);

  const log = [
    "2026-12-15 D/nsHostResolver CompleteLookup: dns.quad9.net has 9.9.9.9",
    "D/nsHostResolver CompleteLookup: dns.quad9.net has 2620:fe::fe",
    "D/nsHostResolver CompleteLookup: Example.org. has ::ffff:93.184.215.14",
    "D/nsHostResolver CompleteLookup: nothing.test has NO address",
    "D/nsHostResolver CompleteLookup: other.test has 9.9.9.9",
  ].join("\n");
  const resolved = addressesFromLog(log);
  assert.deepEqual([...resolved], [
    ["9.9.9.9", "dns.quad9.net"],
    ["2620:fe::fe", "dns.quad9.net"],
    ["93.184.215.14", "example.org"],
  ]);

  // The launcher (10), Gecko (11) and a tab (12) under it; another program (20).
  const rows = [
    { ProcessId: 10, ParentProcessId: 1 },
    { ProcessId: 11, ParentProcessId: 10 },
    { ProcessId: 12, ParentProcessId: 11 },
    { ProcessId: 20, ParentProcessId: 1 },
    { ProcessId: 0, ParentProcessId: 0 },
    null,
  ];
  assert.deepEqual([...treePids(rows, 10)].sort((a, b) => a - b), [10, 11, 12]);
  assert.deepEqual([...treePids([], 7)], [7]);

  const connections = [
    { OwningProcess: 11, RemoteAddress: "9.9.9.9", RemotePort: 443 },
    { OwningProcess: 11, RemoteAddress: "9.9.9.9", RemotePort: 443 },
    { OwningProcess: 12, RemoteAddress: "203.0.113.7", RemotePort: 443 },
    { OwningProcess: 11, RemoteAddress: "127.0.0.1", RemotePort: 9223 },
    { OwningProcess: 11, RemoteAddress: "::ffff:93.184.215.14", RemotePort: 80 },
    { OwningProcess: 20, RemoteAddress: "198.51.100.1", RemotePort: 443 },
    null,
  ];
  const ends = remoteEnds(connections, treePids(rows, 10));
  assert.deepEqual(ends, ["9.9.9.9 443", "203.0.113.7 443", "93.184.215.14 80"]);
  assert.deepEqual(unexplainedEnds(ends, resolved), ["203.0.113.7 443"], "only the connection no name explains");
  assert.deepEqual(remoteEnds(null, new Set()), []);
});
