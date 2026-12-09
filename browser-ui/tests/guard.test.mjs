import test from "node:test";
import assert from "node:assert/strict";

import { registrable, skeleton, lookalikeOf, PHISHED, KNOWN_AFTER_MS, passwordSite, onSite, visitedBefore } from "../src/hud/guard-model.mjs";

test("registrable names, two-part suffixes included", () => {
  assert.deepEqual(registrable("www.impots.gouv.fr"), { domain: "impots.gouv.fr", label: "impots" });
  assert.deepEqual(registrable("news.bbc.co.uk"), { domain: "bbc.co.uk", label: "bbc" });
  assert.deepEqual(registrable("a.b.github.com"), { domain: "github.com", label: "github" });
  assert.equal(registrable("192.168.1.1"), null);
  assert.equal(registrable("localhost"), null);
  assert.equal(registrable("fe80::1.example"), null, "an IPv6 address, even with dots");
  assert.equal(lookalikeOf("paypalz.com", ["paypalx.com"]), "paypalx.com", "a seven-letter name one letter off");
  assert.equal(lookalikeOf("gogle.com", ["google.com"]), null, "six letters: too short for the one-letter rule");
  for (const d of PHISHED) assert.ok(registrable(d), d);
});

test("skeletons fold what looks alike", () => {
  assert.equal(skeleton("paypa1"), skeleton("paypal"));
  assert.equal(skeleton("rnicrosoft"), skeleton("microsoft"));
  assert.equal(skeleton("g00gle"), skeleton("google"));
  assert.equal(skeleton("vvhatsapp"), skeleton("whatsapp"));
});

test("lookalikes of known sites are caught; real sites and sister sites are not", () => {
  const known = [...PHISHED, "docs.rs", "mabanque.example"];
  assert.equal(lookalikeOf("paypa1.com", known), "paypal.com");
  assert.equal(lookalikeOf("www.rnicrosoft.com", known), "microsoft.com");
  assert.equal(lookalikeOf("secure.g00gle.net", known), "google.com");
  assert.equal(lookalikeOf("ameli-remboursement.fr", known), "ameli.fr");
  assert.equal(lookalikeOf("paypal-secure-login.com", known), "paypal.com");
  assert.equal(lookalikeOf("facebok.com", known), "facebook.com");
  assert.equal(lookalikeOf("impots-gouv.fr", known), "impots.gouv.fr");
  // Not lookalikes.
  assert.equal(lookalikeOf("www.paypal.com", known), null, "the site itself");
  assert.equal(lookalikeOf("accounts.google.com", known), null);
  assert.equal(lookalikeOf("amazon.de", known), null, "a sister site");
  assert.equal(lookalikeOf("docs.rs", known), null);
  assert.equal(lookalikeOf("github.io", known), null, "same name, other ending");
  assert.equal(lookalikeOf("example.org", known), null);
  assert.equal(lookalikeOf("wikipedia.org", known), null);
  assert.equal(lookalikeOf("gitlab.com", known), null);
  assert.equal(lookalikeOf("127.0.0.1", known), null);
});

test("the background warns once per lookalike site, and trusts the user's frequent sites", async () => {
  const { createBackground } = await import("../src/hud/background.mjs");
  const notes = [];
  const browser = {
    runtime: { id: "x", onMessage: { addListener() {} }, onInstalled: { addListener() {} }, getManifest: () => ({ version: "0.12.0" }), getURL: (p) => p },
    i18n: { getUILanguage: () => "fr" },
    storage: { local: { get: async () => ({}), set: async () => {} }, managed: { get: async () => ({}) } },
    topSites: { get: async () => [{ url: "https://mabanque-en-ligne.example/" }] },
    notifications: { create: async (id, o) => notes.push(o.message) },
  };
  const bg = createBackground(browser, { timers: { setInterval() {}, setTimeout: () => 0, clearTimeout() {} }, WebSocketImpl: class { close() {} } });
  assert.equal(await bg.guardLookalike("https://paypa1.com/login"), "paypal.com");
  assert.match(notes[0], /paypa1\.com ressemble à paypal\.com/);
  assert.equal(await bg.guardLookalike("https://paypa1.com/other"), null, "once per site");
  assert.equal(await bg.guardLookalike("https://mabanque-en-ligne.example/"), null, "a frequent site is trusted");
  assert.equal(await bg.guardLookalike("https://mabanque-en-1igne.example/"), "mabanque-en-ligne.example", "and its lookalikes are caught");
  assert.equal(await bg.guardLookalike("about:blank"), null);
  assert.equal(notes.length, 2);
});

test("which site a password field belongs to; which pages are of that site", () => {
  assert.equal(passwordSite("https://login.example.co.uk/x"), "example.co.uk");
  assert.equal(passwordSite("http://www.shop.test/"), "shop.test");
  for (const none of ["https://localhost/", "http://192.168.1.1/", "https://[::1]/", "file:///x", "about:blank", "moz-extension://u/p.html", "nope"]) assert.equal(passwordSite(none), null, none);
  assert.equal(onSite("https://a.example.com/x", "example.com"), true);
  assert.equal(onSite("https://example.com", "example.com"), true);
  assert.equal(onSite("https://badexample.com", "example.com"), false);
  assert.equal(onSite("https://example.com.evil.net", "example.com"), false);
  assert.equal(onSite("not a url", "example.com"), false);
  const now = 10 * KNOWN_AFTER_MS;
  assert.equal(visitedBefore([now - 1000, now - KNOWN_AFTER_MS + 1], now), false);
  assert.equal(visitedBefore([now - KNOWN_AFTER_MS - 1], now), true);
  assert.equal(visitedBefore([now - KNOWN_AFTER_MS], now), false);
  assert.equal(visitedBefore([NaN, undefined, "x"], now), false);
  assert.equal(visitedBefore([], now), false);
});
