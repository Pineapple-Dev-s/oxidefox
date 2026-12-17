import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { KNOWN_AFTER_MS } from "../src/hud/guard-model.mjs";
import { createBackground } from "../src/hud/background.mjs";
import { MSG } from "../src/hud/protocol.mjs";
import { translate } from "../src/hud/hud-i18n.mjs";

const DAY = KNOWN_AFTER_MS;
const NOW = 100 * DAY;
/** A background with a history made of `pages` ({ url, lastVisitTime, visits: [times] }). */
function withHistory(pages, { hasHistory = true } = {}) {
  const calls = [];
  const browser = {
    runtime: { id: "x", getURL: (p) => p, onMessage: { addListener() {} } },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    tabs: { query: async () => [], get: async () => ({}) },
    history: {
      search: async (q) => {
        calls.push(["search", q.text]);
        if (q.text === "") return hasHistory ? [{ url: "https://other.test/" }] : [];
        return pages.filter((p) => p.url.includes(q.text)).map(({ url, lastVisitTime }) => ({ url, lastVisitTime }));
      },
      getVisits: async ({ url }) => (calls.push(["visits", url]), (pages.find((p) => p.url === url)?.visits ?? []).map((visitTime) => ({ visitTime }))),
    },
  };
  const bg = createBackground(browser, { now: () => NOW, timers: { setTimeout: () => 0, clearTimeout() {} }, fetch: async () => Promise.reject(new Error("x")) });
  const ask = (url, extra = {}) => bg.handleMessage({ type: MSG.PASSWORD_FOCUS }, { tab: { id: 1, url, ...extra }, url });
  return { ask, calls, browser };
}

test("a site never visited before today is new, once per session", async () => {
  const { ask } = withHistory([{ url: "https://login.newshop.test/", lastVisitTime: NOW - 60_000, visits: [NOW - 60_000] }]);
  assert.deepEqual(await ask("https://login.newshop.test/"), { ok: true, firstVisit: true, domain: "newshop.test" });
  assert.deepEqual(await ask("https://www.newshop.test/account"), { ok: true, firstVisit: false }, "once per site");
});

test("a site seen more than a day ago is known, even when its last visit is today", async () => {
  const lastWeek = NOW - 7 * DAY;
  const known = withHistory([{ url: "https://bank.test/", lastVisitTime: lastWeek }]);
  assert.deepEqual(await known.ask("https://www.bank.test/login"), { ok: true, firstVisit: false });
  assert.ok(!known.calls.some((c) => c[0] === "visits"), "the last visit time was enough");
  const today = withHistory([
    { url: "https://notbank.test/", lastVisitTime: lastWeek },
    { url: "https://mail.test/inbox", lastVisitTime: NOW - 1000, visits: [NOW - 1000, lastWeek] },
  ]);
  assert.deepEqual(await today.ask("https://mail.test/login"), { ok: true, firstVisit: false });
  assert.ok(today.calls.some((c) => c[0] === "visits" && c[1] === "https://mail.test/inbox"));
  assert.ok(!today.calls.some((c) => c[1] === "https://notbank.test/"), "another site's page is not counted");
});

test("no warning: private windows, local addresses, history off, no history API", async () => {
  const pages = [];
  assert.deepEqual(await withHistory(pages).ask("https://new.test/", { incognito: true }), { ok: true, firstVisit: false });
  assert.deepEqual(await withHistory(pages).ask("http://localhost:3000/login"), { ok: true, firstVisit: false });
  assert.deepEqual(await withHistory(pages).ask("http://10.0.0.2/"), { ok: true, firstVisit: false });
  assert.deepEqual(await withHistory(pages, { hasHistory: false }).ask("https://new.test/"), { ok: true, firstVisit: false });
  assert.deepEqual(await withHistory(pages).ask("https://new.test/"), { ok: true, firstVisit: true, domain: "new.test" });
  const noApi = withHistory(pages);
  delete noApi.browser.history;
  assert.deepEqual(await noApi.ask("https://new.test/"), { ok: true, firstVisit: false });
  const broken = withHistory(pages);
  broken.browser.history.search = async () => {
    throw new Error("db");
  };
  assert.deepEqual(await broken.ask("https://new.test/"), { ok: true, firstVisit: false });
});

test("the loader asks on the first password field, and the HUD says it in French too", async () => {
  const loader = await readFile(new URL("../src/hud/content-loader.js", import.meta.url), "utf8");
  assert.ok(loader.includes(`type: "${MSG.PASSWORD_FOCUS}"`), "the loader uses the protocol's message type");
  assert.match(loader, /event\.isTrusted/);
  assert.match(loader, /action: "first-visit"/);
  const content = await readFile(new URL("../src/hud/content.mjs", import.meta.url), "utf8");
  assert.match(content, /"first-visit": async/);
  assert.equal(translate("First visit to shop.test: check the address before typing your password", "fr"), "Première visite sur shop.test : vérifiez l'adresse avant de taper votre mot de passe");
});
