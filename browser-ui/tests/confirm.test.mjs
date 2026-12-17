import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CONFIRM_ACTIONS, CONFIRM_ANSWER, CONFIRM_TEXT, CONFIRM_WAIT_MS, confirmPageUrl, confirmReply, confirmView, isConfirmAnswer, newNonce, readConfirmParams } from "../src/hud/confirm-model.mjs";
import { createBackground } from "../src/hud/background.mjs";

const BASE = "moz-extension://abc/pages/confirm.html";
const NONCE = "0123456789abcdef0123456789abcdef";

test("S03: every act method of the launcher has words, in English and French", () => {
  const source = readFileSync(new URL("../../crates/oxidefox-cli/src/browser_host.rs", import.meta.url), "utf8");
  const act = [...source.matchAll(/\("(browser\.[a-z.]+)", "act"\)/g)].map((m) => m[1]).sort();
  assert.ok(act.length >= 9, act.join());
  assert.deepEqual(Object.keys(CONFIRM_ACTIONS).sort(), act);
  for (const [method, words] of Object.entries(CONFIRM_ACTIONS)) {
    assert.deepEqual(Object.keys(words), ["en", "fr"], method);
    assert.ok(words.en && words.fr && words.en !== words.fr, method);
  }
  assert.ok(Object.isFrozen(CONFIRM_ACTIONS) && Object.isFrozen(CONFIRM_TEXT) && Object.isFrozen(CONFIRM_TEXT.en) && Object.isFrozen(CONFIRM_TEXT.fr));
  assert.equal(CONFIRM_ANSWER, "oxidefox:confirm-answer");
  assert.equal(CONFIRM_WAIT_MS, 55_000, "under the launcher's 60 s");
});

test("the window's words", () => {
  assert.deepEqual(confirmView("browser.restart", "", "en"), {
    lang: "en",
    title: "Allow this program?",
    intro: "A program on this PC (a script or an agent using OxideFox's local connection) asks to",
    action: "restart OxideFox",
    detail: "",
    hint: "If you did not start it, refuse. After three refusals in a row, outside programs are blocked until you allow them again from the sidebar.",
    allow: "Allow",
    refuse: "Refuse",
  });
  assert.deepEqual(confirmView("browser.http.send", "POST api.example.com", "fr"), {
    lang: "fr",
    title: "Autoriser ce programme ?",
    intro: "Un programme de ce PC (un script ou un agent qui passe par la connexion locale d'OxideFox) demande à",
    action: "envoyer une requête web depuis votre PC",
    detail: "POST api.example.com",
    hint: "Si vous ne l'avez pas lancé, refusez. Après trois refus de suite, les programmes extérieurs sont bloqués jusqu'à ce que vous les autorisiez à nouveau depuis le panneau latéral.",
    allow: "Autoriser",
    refuse: "Refuser",
  });
  assert.equal(confirmView("browser.nope", "", "en").action, "run browser.nope");
  assert.equal(confirmView("browser.nope", "", "fr").action, "lancer browser.nope");
  assert.equal(confirmView("", null, "de").action, "run ?");
  assert.equal(confirmView(undefined, undefined, undefined).lang, "en");
  assert.equal(confirmView("toString", "", "en").action, "run toString", "not an inherited property");
  assert.equal(confirmView("browser.page.open", "x".repeat(90), "en").detail.length, 80);
  assert.equal(confirmView("browser.page.open", 42, "en").detail, "42");
});

test("the window's address carries the request, the nonce first", () => {
  const url = confirmPageUrl(BASE, { nonce: NONCE, method: "browser.tor.open", detail: "a b&c.onion" });
  assert.equal(url, `${BASE}?n=${NONCE}&m=browser.tor.open&d=a+b%26c.onion`);
  assert.deepEqual(readConfirmParams(new URL(url).search), { nonce: NONCE, method: "browser.tor.open", detail: "a b&c.onion" });
  assert.equal(confirmPageUrl(BASE, { nonce: 1, method: "m" }), `${BASE}?n=1&m=m&d=`);
  assert.deepEqual(readConfirmParams(""), { nonce: "", method: "", detail: "" });
  assert.deepEqual(readConfirmParams(undefined), { nonce: "", method: "", detail: "" });
});

test("only the confirmation page, with the request's nonce, can answer", () => {
  const page = { url: `${BASE}?n=${NONCE}&m=x&d=` };
  const yes = { type: CONFIRM_ANSWER, nonce: NONCE, allow: true };
  assert.equal(isConfirmAnswer(yes, page, BASE, NONCE), true);
  assert.equal(isConfirmAnswer({ ...yes, allow: false }, page, BASE, NONCE), true);
  assert.equal(isConfirmAnswer(yes, { url: BASE }, BASE, NONCE), true);
  assert.equal(isConfirmAnswer(yes, { url: "https://evil.test/" }, BASE, NONCE), false, "a web page's content script");
  assert.equal(isConfirmAnswer(yes, { url: `${BASE}x` }, BASE, NONCE), false);
  assert.equal(isConfirmAnswer(yes, { url: `${BASE}#x` }, BASE, NONCE), false);
  assert.equal(isConfirmAnswer(yes, {}, BASE, NONCE), false);
  assert.equal(isConfirmAnswer(yes, undefined, BASE, NONCE), false);
  assert.equal(isConfirmAnswer(yes, page, "", NONCE), false);
  assert.equal(isConfirmAnswer(yes, { url: "?" }, "", NONCE), false);
  assert.equal(isConfirmAnswer({ ...yes, nonce: "f".repeat(32) }, page, BASE, NONCE), false, "another request's");
  assert.equal(isConfirmAnswer({ ...yes, allow: "true" }, page, BASE, NONCE), false);
  assert.equal(isConfirmAnswer({ ...yes, allow: 1 }, page, BASE, NONCE), false);
  assert.equal(isConfirmAnswer({ ...yes, type: "other" }, page, BASE, NONCE), false);
  assert.equal(isConfirmAnswer(null, page, BASE, NONCE), false);
  const short = "a".repeat(15);
  assert.equal(isConfirmAnswer({ ...yes, nonce: short }, page, BASE, short), false, "a nonce too short to be one");
  const sixteen = "a".repeat(16);
  assert.equal(isConfirmAnswer({ ...yes, nonce: sixteen }, page, BASE, sixteen), true);
  assert.equal(isConfirmAnswer({ ...yes, nonce: 5 }, page, BASE, 5), false);
});

test("the answer: allowed, refused (counted) or not answered (not counted)", () => {
  assert.deepEqual(confirmReply(true), { ok: true, allowed: 1, denied: 0, answered: true });
  assert.deepEqual(confirmReply(false), { ok: true, allowed: 0, denied: 1, answered: true });
  assert.deepEqual(confirmReply(null), { ok: true, allowed: 0, denied: 0, answered: false });
  assert.deepEqual(confirmReply("yes"), { ok: true, allowed: 0, denied: 0, answered: true });
});

test("a nonce is 128 random bits in hex", () => {
  const a = newNonce();
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.notEqual(a, newNonce());
  assert.equal(newNonce({ getRandomValues: (b) => b.fill(10) }), "0a".repeat(16));
});

/** A background whose windows and messages the test drives. */
function confirmBackground({ createFails = false } = {}) {
  const listeners = { message: new Set(), removed: new Set() };
  const created = [];
  const removed = [];
  const timers = [];
  const browser = {
    runtime: {
      id: "x",
      getURL: (p) => `moz-extension://abc/${p}`,
      onMessage: { addListener: (f) => listeners.message.add(f), removeListener: (f) => listeners.message.delete(f) },
    },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    windows: {
      create: async (options) => {
        if (createFails) throw new Error("no windows");
        created.push(options);
        return { id: 40 + created.length };
      },
      remove: async (id) => removed.push(id),
      onRemoved: { addListener: (f) => listeners.removed.add(f), removeListener: (f) => listeners.removed.delete(f) },
    },
    tabs: { query: async () => [], get: async () => null },
  };
  const bg = createBackground(browser, {
    now: () => 1000,
    timers: { setTimeout: (f, ms) => (timers.push({ f, ms }), timers.length), clearTimeout: (id) => timers[id - 1] && (timers[id - 1].cleared = true) },
    fetch: async () => Promise.reject(new Error("x")),
  });
  const send = (message, url) => {
    for (const f of [...listeners.message]) f(message, { url });
  };
  return { bg, listeners, created, removed, timers, send };
}

test("an outside program's request opens the window; Allow answers, the window goes", async () => {
  const t = confirmBackground();
  const pending = t.bg.runAgentJob({ id: 1, agent: "outside-program", request: { kind: "confirm", method: "browser.restart", detail: "" } });
  await new Promise((r) => setImmediate(r));
  assert.equal(t.created.length, 1);
  const { url, type, width, height } = t.created[0];
  assert.deepEqual({ type, width, height }, { type: "popup", width: 480, height: 320 });
  const params = readConfirmParams(new URL(url).search);
  assert.equal(url.split("?")[0], "moz-extension://abc/pages/confirm.html");
  assert.equal(params.method, "browser.restart");
  assert.match(params.nonce, /^[0-9a-f]{32}$/);
  assert.equal(t.timers[0].ms, CONFIRM_WAIT_MS);
  // A web page cannot answer, nor a wrong nonce.
  t.send({ type: CONFIRM_ANSWER, nonce: params.nonce, allow: true }, "https://evil.test/");
  t.send({ type: CONFIRM_ANSWER, nonce: "f".repeat(32), allow: true }, url);
  t.send({ type: CONFIRM_ANSWER, nonce: params.nonce, allow: true }, url);
  assert.deepEqual(await pending, { ok: true, allowed: 1, denied: 0, answered: true });
  assert.deepEqual(t.removed, [41], "the window is closed");
  assert.equal(t.listeners.message.size, 0, "listeners removed");
  assert.equal(t.listeners.removed.size, 0);
  assert.equal(t.timers[0].cleared, true);
  // A late second answer changes nothing.
  t.send({ type: CONFIRM_ANSWER, nonce: params.nonce, allow: false }, url);
});

test("closing the window refuses; no answer in time does not count", async () => {
  const t = confirmBackground();
  const closed = t.bg.runAgentJob({ agent: "outside-program", request: { kind: "confirm", method: "browser.tor.open", detail: "x.onion" } });
  await new Promise((r) => setImmediate(r));
  assert.equal(readConfirmParams(new URL(t.created[0].url).search).detail, "x.onion");
  for (const f of [...t.listeners.removed]) f(999);
  for (const f of [...t.listeners.removed]) f(41);
  assert.deepEqual(await closed, { ok: true, allowed: 0, denied: 1, answered: true });
  assert.deepEqual(t.removed, [], "already closed");
  const late = t.bg.confirmOutside({ method: "browser.restart" });
  await new Promise((r) => setImmediate(r));
  t.timers.at(-1).f();
  assert.deepEqual(await late, { ok: true, allowed: 0, denied: 0, answered: false });
  assert.deepEqual(t.removed, [42]);
});

test("no window can be opened: not answered", async () => {
  const failing = confirmBackground({ createFails: true });
  assert.deepEqual(await failing.bg.confirmOutside({ method: "browser.restart" }), { ok: true, allowed: 0, denied: 0, answered: false });
  assert.equal(failing.listeners.message.size, 0);
});

test("the confirmation page is an extension page, never one web pages may load", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.ok(!JSON.stringify(manifest.web_accessible_resources).includes("confirm"));
  const html = readFileSync(new URL("../pages/confirm.html", import.meta.url), "utf8");
  assert.match(html, /role="alertdialog"/);
  assert.match(html, /<script type="module" src="confirm\.mjs"><\/script>/);
  const page = readFileSync(new URL("../pages/confirm.mjs", import.meta.url), "utf8");
  assert.match(page, /\$\("#refuse"\)\.focus\(\)/, "Refuse has the focus");
  assert.match(page, /e\.key === "Escape"\) answer\(false\)/);
});
