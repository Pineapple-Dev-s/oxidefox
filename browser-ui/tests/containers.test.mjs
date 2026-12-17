import { test } from "node:test";
import assert from "node:assert/strict";
import { AUTO_CONTAINERS_KEY, AUTO_CONTAINER_MODES, CONTAINER_GROUPS, containerGroupOf, startedByYou, isolationFor, containerMode } from "../src/hud/container-model.mjs";
import { createBackground } from "../src/hud/background.mjs";

test("banks always, webmail only in the 'all' mode, nothing when off", () => {
  assert.equal(containerGroupOf("https://www.credit-agricole.fr/ca-guadeloupe/particulier.html"), "bank");
  assert.equal(containerGroupOf("https://www.labanquepostale.fr/"), "bank");
  assert.equal(containerGroupOf("https://www.paypal.com/signin"), "bank");
  assert.equal(containerGroupOf("https://notpaypal.com/"), null, "a lookalike is not the bank");
  assert.equal(containerGroupOf("https://paypal.com.evil.example/"), null);
  assert.equal(containerGroupOf("https://mail.google.com/mail/u/0/"), null, "webmail is not on by default");
  assert.equal(containerGroupOf("https://mail.google.com/mail/u/0/", "all"), "mail");
  assert.equal(containerGroupOf("https://www.icloud.com/mail/", "all"), "mail");
  assert.equal(containerGroupOf("https://www.icloud.com/photos/", "all"), null);
  assert.equal(containerGroupOf("https://www.google.com/", "all"), null);
  assert.equal(containerGroupOf("https://www.lcl.fr/", "off"), null);
  assert.equal(containerGroupOf("ftp://lcl.fr/"), null);
  assert.equal(containerGroupOf("not a url"), null);
  for (const g of Object.values(CONTAINER_GROUPS)) {
    assert.equal(new Set(g.hosts).size, g.hosts.length, "no duplicate site");
    for (const h of g.hosts) assert.match(h, /^[a-z0-9.-]+\.[a-z]+$/, h);
  }
  assert.deepEqual(AUTO_CONTAINER_MODES, ["off", "banks", "all"]);
  assert.equal(containerMode("all"), "all");
  assert.equal(containerMode("nope"), "banks");
  assert.equal(containerMode(undefined), "banks");
});

test("only navigations you start are moved: a shop's 3-D Secure step stays put", () => {
  assert.equal(startedByYou(undefined, "bank"), true, "typed address or bookmark");
  assert.equal(startedByYou("moz-extension://x/pages/start.html", "bank"), true, "start page");
  assert.equal(startedByYou("https://www.google.fr/search?q=lcl", "bank"), true, "a search result");
  assert.equal(startedByYou("https://www.lcl.fr/", "bank"), true, "inside the bank");
  assert.equal(startedByYou("https://shop.example/checkout", "bank"), false, "a shop sending you to the bank");
  assert.equal(startedByYou("about:newtab", "bank"), true, "a new tab");
  assert.equal(startedByYou("file:///C:/Users/me/banks.html", "bank"), true, "a page of your own");
  assert.equal(startedByYou("not a url", "bank"), true, "an unreadable origin is the browser's own");
  assert.equal(startedByYou("https://outlook.live.com/mail/", "mail"), true, "inside the webmail");
  assert.equal(startedByYou("https://outlook.live.com/mail/", "bank"), false, "the webmail sending you to a bank is not the bank");
  const nav = (over) => ({ type: "main_frame", method: "GET", url: "https://www.lcl.fr/", cookieStoreId: "firefox-default", ...over });
  const stores = { bank: "firefox-container-7" };
  assert.equal(isolationFor(nav({}), "banks", stores), "bank");
  assert.equal(isolationFor(nav({ originUrl: "https://shop.example/pay" }), "banks", stores), null);
  assert.equal(isolationFor(nav({ method: "POST" }), "banks", stores), null, "a posted form cannot be replayed");
  assert.equal(isolationFor(nav({ cookieStoreId: "firefox-container-7" }), "banks", stores), null, "already there");
  assert.equal(isolationFor(nav({ cookieStoreId: "firefox-container-2" }), "banks", stores), null, "your own container is respected");
  assert.equal(isolationFor(nav({ incognito: true }), "banks", stores), null);
  assert.equal(isolationFor(nav({ type: "sub_frame" }), "banks", stores), null);
  assert.equal(isolationFor(nav({}), "off", stores), null);
  assert.equal(isolationFor(nav({ url: "https://example.com/" }), "banks", stores), null);
});

/**
 * A browser with containers, tabs and storage, recording what is done.
 * @param {string | undefined} mode
 */
function fake(mode) {
  const created = [];
  const removed = [];
  const identities = [];
  const tabs = new Map([
    [1, { id: 1, index: 0, windowId: 9, active: true, url: "about:newtab" }],
    [2, { id: 2, index: 1, windowId: 9, active: true, url: "https://news.example/" }],
  ]);
  const storage = mode ? { [AUTO_CONTAINERS_KEY]: mode } : {};
  let onChanged = null;
  const browser = {
    runtime: { getURL: (p) => `moz-extension://x/${p}`, id: "x" },
    i18n: { getUILanguage: () => "fr-FR" },
    storage: { local: { get: async (k) => ({ [k]: storage[k] }), set: async () => {} }, onChanged: { addListener: (f) => (onChanged = f) } },
    contextualIdentities: {
      query: async ({ name }) => identities.filter((i) => i.name === name),
      create: async (look) => {
        const id = { ...look, cookieStoreId: `firefox-container-${identities.length + 10}` };
        identities.push(id);
        return id;
      },
    },
    tabs: {
      get: async (id) => tabs.get(id),
      create: async (props) => (created.push(props), { id: 50 + created.length, ...props }),
      remove: async (id) => removed.push(id),
    },
  };
  const bg = createBackground(browser, { timers: { setTimeout() {}, setInterval() {} }, fetch: async () => ({ ok: false }), now: () => 0 });
  return { bg, created, removed, identities, change: (v) => onChanged({ [AUTO_CONTAINERS_KEY]: { newValue: v } }, "local") };
}

test("the background reopens a bank in the Bank container, made once", async () => {
  const { bg, created, removed, identities, change } = fake(undefined);
  assert.equal(await bg.loadAutoContainers(), "banks");
  const nav = (tabId, over = {}) => ({ type: "main_frame", method: "GET", url: "https://www.lcl.fr/", cookieStoreId: "firefox-default", tabId, ...over });
  assert.deepEqual(await bg.isolateSensitive(nav(1)), { cancel: true });
  assert.deepEqual(identities.map((i) => [i.name, i.color, i.icon]), [["Banque", "green", "dollar"]]);
  assert.deepEqual(created[0], { url: "https://www.lcl.fr/", cookieStoreId: "firefox-container-10", index: 1, windowId: 9, active: true });
  assert.deepEqual(removed, [1], "the empty new tab is replaced");
  // From a tab showing a page: that page stays, the bank opens beside it.
  assert.deepEqual(await bg.isolateSensitive(nav(2)), { cancel: true });
  assert.equal(created[1].index, 2);
  assert.deepEqual(removed, [1], "a tab with a page is kept");
  assert.equal(identities.length, 1, "the container is made once");
  // In the container, from a shop, a POST: left alone.
  assert.deepEqual(await bg.isolateSensitive(nav(1, { cookieStoreId: "firefox-container-10" })), {});
  assert.deepEqual(await bg.isolateSensitive(nav(2, { originUrl: "https://shop.example/checkout" })), {});
  assert.deepEqual(await bg.isolateSensitive(nav(2, { method: "POST" })), {});
  assert.deepEqual(await bg.isolateSensitive(nav(-1)), {}, "a request without a tab");
  // Webmail joins with 'all'; 'off' stops everything at once.
  const mail = nav(2, { url: "https://mail.google.com/mail/u/0/" });
  assert.deepEqual(await bg.isolateSensitive(mail), {});
  change("all");
  assert.deepEqual(await bg.isolateSensitive(mail), { cancel: true });
  assert.equal(identities.at(-1).name, "Messagerie");
  change("off");
  assert.deepEqual(await bg.isolateSensitive(nav(1)), {});
  assert.equal(created.length, 3);
});

test("without containers in the engine, nothing is moved", async () => {
  const bg = createBackground({ runtime: { getURL: (p) => p }, storage: { local: { get: async () => ({}) } }, tabs: { get: async () => ({ id: 1, index: 0, url: "about:blank" }), create: async () => assert.fail("no tab may open") } }, {});
  assert.deepEqual(await bg.isolateSensitive({ type: "main_frame", url: "https://www.lcl.fr/", tabId: 1 }), {});
});

test("agents never act on banks, payment services or card forms (I07)", async () => {
  const { agentForbidden, PAYMENT_HOSTS } = await import("../src/hud/container-model.mjs");
  assert.equal(agentForbidden("https://www.credit-agricole.fr/particulier.html"), "bank");
  assert.equal(agentForbidden("https://www.paypal.com/signin"), "bank");
  assert.equal(agentForbidden("https://checkout.stripe.com/c/pay/cs_1"), "payment");
  assert.equal(agentForbidden("https://pay.google.com./"), "payment");
  assert.equal(agentForbidden("https://www.klarna.com/fr/"), "payment");
  assert.equal(agentForbidden("https://developer.mozilla.org/"), null);
  assert.equal(agentForbidden("https://notstripe.com/"), null);
  assert.equal(agentForbidden("https://stripe.com.evil.example/"), null);
  assert.equal(agentForbidden("javascript:alert(1)"), null);
  assert.equal(agentForbidden("http://checkout.stripe.com/"), "payment");
  assert.equal(agentForbidden("ftp://checkout.stripe.com/"), null);
  assert.equal(agentForbidden("not a url"), null);
  assert.equal(agentForbidden(undefined), null);
  assert.ok(PAYMENT_HOSTS.every((h) => h === h.toLowerCase() && !h.startsWith(".")));
});
