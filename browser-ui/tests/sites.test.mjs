import { test } from "node:test";
import assert from "node:assert/strict";
import { TOP_SITES, SITE_PROBE, siteVerdict, parseSiteLog, siteGate, UBLOCK_ONLY_BUDGET, CONSENT_SELECTORS } from "../../scripts/sites.mjs";

const page = (over = {}) => ({ uri: "https://example.com/", title: "Example", ready: "complete", text: 900, head: "Welcome to the example", media: 6, elements: 400, ...over });

test("the popular sites are https, unique, and the probe is a valid function body", () => {
  // "Top 100": exactly a hundred, the sign-in pages included.
  assert.equal(TOP_SITES.length, 100);
  assert.equal(new Set(TOP_SITES).size, TOP_SITES.length);
  for (const url of TOP_SITES) assert.equal(new URL(url).protocol, "https:", url);
  assert.doesNotThrow(() => new Function(SITE_PROBE));
});

test("a page is ok, blank, an error page or a bot wall", () => {
  assert.equal(siteVerdict(page()), "ok");
  assert.equal(siteVerdict(page({ text: 12, media: 30 })), "ok", "an image-only page is not blank");
  assert.equal(siteVerdict(page({ text: 0, media: 0 })), "blank");
  assert.equal(siteVerdict(page({ text: 0, media: 0 }), "Timeout loading page after 25000ms"), "blank");
  assert.equal(siteVerdict(page({ text: 0, media: 0 }), "Reached error page: about:neterror"), "error");
  assert.equal(siteVerdict(page({ uri: "about:neterror?e=dnsNotFound&u=x" })), "error");
  assert.equal(siteVerdict(page({ uri: "about:certerror?e=nssBadCert" })), "error");
  assert.equal(siteVerdict(null), "error");
  assert.equal(siteVerdict(page({ title: "Just a moment...", text: 30, media: 0 })), "wall");
  assert.equal(siteVerdict(page({ title: "leboncoin", head: "Vous avez été bloqué" })), "wall");
  assert.equal(siteVerdict(page({ title: "Access Denied" })), "wall");
});

test("the gate: broken share per run, and sites only uBlock breaks", () => {
  const line = (label, url, probe, error) => `browser-e2e: site-check ${label} ${url} ${JSON.stringify({ probe, error })}`;
  const sites = Array.from({ length: 20 }, (_, i) => `https://s${i}.example/`);
  const log = [
    ...sites.map((u) => line("sites", u, page())),
    ...sites.map((u, i) => line("sites+ublock", u, i < 2 ? page({ text: 0, media: 0 }) : page())),
    "noise",
    "browser-e2e: site-check sites+ublock https://bad.example/ {not json",
  ].join("\n");
  const runs = parseSiteLog(log);
  assert.equal(runs.get("sites").size, 20);
  let gate = siteGate(runs);
  assert.equal(gate.ok, true, gate.lines.join("\n"));
  assert.ok(gate.lines.some((l) => l.includes(`broken only with uBlock: 2 (budget ${UBLOCK_ONLY_BUDGET})`)));

  // One more site broken only with uBlock goes over budget.
  const worse = log + "\n" + line("sites", "https://extra.example/", page()) + "\n" + line("sites+ublock", "https://extra.example/", page({ text: 0, media: 0 }));
  gate = siteGate(parseSiteLog(worse));
  assert.equal(gate.ok, false);
  assert.ok(gate.lines.some((l) => l.startsWith("FAIL broken only with uBlock: 3")));

  // Walls are reported, not counted; a run with too many errors fails.
  const walls = sites.map((u, i) => line("sites", u, i < 10 ? page({ title: "Attention Required! | Cloudflare" }) : i < 13 ? null : page())).join("\n");
  gate = siteGate(parseSiteLog(walls));
  assert.equal(gate.ok, false, "3 errors out of 10 checked is 30%");
  assert.match(gate.lines[0], /^FAIL sites: 7 ok, 0 blank, 3 error, 10 bot walls \(30% broken/);

  assert.equal(siteGate(parseSiteLog("")).ok, false, "no lines means the check did not run");
});

test("cookie banners are counted without and with uBlock, as information only", () => {
  assert.ok(SITE_PROBE.includes("#onetrust-banner-sdk"), "the probe carries the consent managers");
  assert.ok(CONSENT_SELECTORS.every(([name, selector]) => /^[a-z-]+$/.test(name) && selector.length > 2));
  const line = (label, url, probe) => `browser-e2e: site-check ${label} ${url} ${JSON.stringify({ probe })}`;
  const log = [
    line("sites", "https://www.lemonde.fr/", page({ consent: "didomi" })),
    line("sites", "https://www.bbc.com/", page({ consent: "sourcepoint" })),
    line("sites", "https://quiet.example/", page({ consent: null })),
    line("sites+ublock", "https://www.lemonde.fr/", page({ consent: null })),
    line("sites+ublock", "https://www.bbc.com/", page({ consent: "text" })),
    line("sites+ublock", "https://quiet.example/", page()),
  ].join("\n");
  const gate = siteGate(parseSiteLog(log));
  assert.equal(gate.ok, true, "banners never fail the check");
  assert.ok(gate.lines.includes("info cookie banners on screen: 2 without uBlock, 1 with it (1 removed by uBlock; still shown: bbc.com; runners outside the EU see fewer)"), gate.lines.join("\n"));
});
