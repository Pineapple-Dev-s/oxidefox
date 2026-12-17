import { test } from "node:test";
import assert from "node:assert/strict";
import { MACROS_KEY, MAX_MACROS, MAX_STEPS, roleOf, nameOf, cssPath, targetOf, isSecretField, stepFor, addStep, stepLabel, playwrightLocator, playwrightTest, macrosFor, saveMacro, removeMacro, nextMacroName, sameSite } from "../src/hud/macro-model.mjs";
import { locate } from "../src/hud/macro-page.mjs";
import { createBackground } from "../src/hud/background.mjs";
import { MSG } from "../src/hud/protocol.mjs";
import { translate } from "../src/hud/hud-i18n.mjs";

/** A duck-typed element (what macro-model.mjs reads). */
function el(tagName, attrs = {}, extra = {}) {
  const node = {
    tagName: tagName.toUpperCase(),
    id: attrs.id ?? "",
    children: [],
    parentElement: null,
    labels: [],
    textContent: "",
    getAttribute: (name) => (name in attrs ? String(attrs[name]) : null),
    ...extra,
  };
  return node;
}
function append(parent, ...kids) {
  for (const kid of kids) {
    kid.parentElement = parent;
    parent.children.push(kid);
  }
  return parent;
}

test("roles and accessible names: explicit first, then what the element is", () => {
  assert.equal(roleOf(el("button")), "button");
  assert.equal(roleOf(el("a", { href: "/x" })), "link");
  assert.equal(roleOf(el("a")), "");
  assert.equal(roleOf(el("div", { role: "tab selected" })), "tab");
  assert.equal(roleOf(el("input")), "textbox");
  assert.equal(roleOf(el("input", { type: "checkbox" })), "checkbox");
  assert.equal(roleOf(el("input", { type: "submit" })), "button");
  assert.equal(roleOf(el("input", { type: "color" })), "");
  assert.equal(roleOf(el("span")), "");
  assert.equal(nameOf(el("button", { "aria-label": "  Close  dialog " }, { textContent: "✕" })), "Close dialog");
  assert.equal(nameOf(el("input", {}, { labels: [{ textContent: "Email" }] })), "Email");
  assert.equal(nameOf(el("input", { placeholder: "Search…" })), "Search…");
  assert.equal(nameOf(el("input", { type: "submit", value: "Send" })), "Send");
  assert.equal(nameOf(el("textarea", { title: "Comment" })), "Comment");
  assert.equal(nameOf(el("select", { title: "Colour" }, { textContent: "red blue" })), "Colour");
  assert.deepEqual(targetOf(el("div", { "data-testid": "save" })).testId, "save");
  assert.deepEqual(targetOf(el("div", { "data-test": "t" })).testId, "t");
  assert.deepEqual(targetOf(el("div", { "data-cy": "c" })).testId, "c");
  assert.deepEqual(targetOf(el("input", { id: "e", placeholder: "Search" }, { labels: [{ textContent: "Email" }, {}] })), { css: "#e", role: "textbox", name: "Email", testId: "", label: "Email", placeholder: "Search" });
  assert.equal(nameOf(el("a", { href: "/" }, { textContent: "\n  Home \n" })), "Home");
  assert.equal(nameOf(el("img", { alt: "Logo" })), "Logo");
  assert.equal(nameOf(el("button", {}, { textContent: "x".repeat(200) })).length, 80);
});

test("CSS selectors prefer stable ids, test ids and field names, else a short path", () => {
  assert.equal(cssPath(el("button", { id: "save" })), "#save");
  // Generated ids change on every load: not used.
  assert.equal(cssPath(el("button", { id: "ember1234", "data-testid": "save-btn" })), '[data-testid="save-btn"]');
  assert.equal(cssPath(el("div", { id: "radix-5", "data-cy": 'a"b' })), '[data-cy="a\\"b"]');
  assert.equal(cssPath(el("input", { name: "email" })), 'input[name="email"]');
  // Not for a div with a name attribute.
  const body = el("body");
  const main = el("main", { id: "content" });
  const first = el("p");
  const second = el("p");
  const link = el("a", { href: "/" });
  append(body, main);
  append(main, first, second);
  append(second, link);
  assert.equal(cssPath(link), "#content > p:nth-of-type(2) > a");
  const lone = el("section");
  append(body, lone);
  const span = el("span", { name: "x" });
  append(lone, span);
  assert.equal(cssPath(span), "body > section > span");
  assert.equal(cssPath(el("p", { id: "x-ab12cd34" })), "p");
  assert.equal(cssPath(el("p", { id: "1abc" })), "p");
});

test("secrets are recognised by type, autocomplete and name", () => {
  assert.equal(isSecretField(el("input", { type: "password" })), true);
  assert.equal(isSecretField(el("input", { autocomplete: "one-time-code" })), true);
  assert.equal(isSecretField(el("input", { autocomplete: "cc-number" })), true);
  assert.equal(isSecretField(el("input", { name: "api_token" })), true);
  assert.equal(isSecretField(el("input", { id: "card-cvc" })), true);
  assert.equal(isSecretField(el("input", { name: "pin" })), true);
  assert.equal(isSecretField(el("input", { name: "email" })), false);
  assert.equal(isSecretField(el("input", { name: "pinterest" })), false);
});

test("what a click or a change becomes as a step", () => {
  const button = el("button", { id: "go" }, { textContent: "Send" });
  assert.deepEqual(stepFor("click", button), { type: "click", target: { css: "#go", role: "button", name: "Send", testId: "", label: "", placeholder: "" } });
  // A click into a text field is focus only; a checkbox's change is recorded.
  assert.equal(stepFor("click", el("input", { id: "q" })), null);
  assert.equal(stepFor("click", el("textarea", { id: "t" })), null);
  assert.equal(stepFor("click", el("select", { id: "s" })), null);
  assert.equal(stepFor("click", el("input", { id: "c", type: "checkbox" })), null);
  assert.equal(stepFor("click", el("input", { id: "b", type: "submit" })).type, "click");
  assert.deepEqual(stepFor("change", el("input", { id: "q" }, { value: "hello" })), { type: "fill", target: targetOf(el("input", { id: "q" })), value: "hello" });
  assert.deepEqual(stepFor("change", el("input", { id: "pw", type: "password" }, { value: "hunter2" })), { type: "fill", target: targetOf(el("input", { id: "pw", type: "password" })), value: "", secret: true });
  assert.equal(stepFor("change", el("input", { id: "f", type: "file" })), null);
  assert.equal(stepFor("change", el("select", { id: "s" }, { value: "blue" })).value, "blue");
  assert.equal(stepFor("change", el("input", { id: "c", type: "checkbox" }, { checked: true })).checked, true);
  assert.equal(stepFor("change", el("input", { id: "r", type: "radio" }, { checked: false })).checked, false);
  assert.equal(stepFor("change", el("div", { id: "ed" }, { isContentEditable: true, textContent: "note" })).value, "note");
  assert.equal(stepFor("change", el("div", { id: "plain" })), null);
  assert.equal(stepFor("change", el("input", { id: "long" }, { value: "x".repeat(5000) })).value.length, 2000);
  assert.deepEqual(stepFor("enter", el("input", { id: "q" })), { type: "press", key: "Enter", target: targetOf(el("input", { id: "q" })) });
  assert.equal(stepFor("click", el("html")), null);
});

test("steps: retyping replaces, page loads are not doubled, a ceiling", () => {
  const t = (css) => ({ css });
  let steps = addStep([], { type: "goto", url: "https://a.example/" });
  steps = addStep(steps, { type: "fill", target: t("#q"), value: "he" });
  steps = addStep(steps, { type: "fill", target: t("#q"), value: "hello" });
  steps = addStep(steps, { type: "fill", target: t("#r"), value: "x" });
  steps = addStep(steps, { type: "goto", url: "https://a.example/1" });
  steps = addStep(steps, { type: "goto", url: "https://a.example/2" });
  assert.deepEqual(
    steps.map((s) => s.value ?? s.url),
    ["https://a.example/", "hello", "x", "https://a.example/2"],
  );
  assert.equal(addStep(steps, null), steps);
  let many = [];
  for (let i = 0; i < MAX_STEPS + 10; i++) many = addStep(many, { type: "click", target: t(`#b${i}`) });
  assert.equal(many.length, MAX_STEPS);
});

test("step labels say what will happen, secrets included", () => {
  const target = { css: "#go", name: "Send", label: "", placeholder: "" };
  assert.equal(stepLabel({ type: "goto", url: "https://a.example/" }), "Open https://a.example/");
  assert.equal(stepLabel({ type: "click", target }), "Click “Send”");
  assert.equal(stepLabel({ type: "fill", target: { css: "#pw", name: "", label: "Password" }, value: "", secret: true }), "Type a secret into “Password” (asked at replay)");
  assert.equal(stepLabel({ type: "fill", target: { css: "#q", name: "", label: "", placeholder: "Search" }, value: "cats" }), "Type “cats” into “Search”");
  assert.equal(stepLabel({ type: "select", target: { css: "select" }, value: "blue" }), "Choose “blue” in “select”");
  assert.equal(stepLabel({ type: "check", target, checked: true }), "Check “Send”");
  assert.equal(stepLabel({ type: "check", target, checked: false }), "Uncheck “Send”");
  assert.equal(stepLabel({ type: "press", key: "Enter", target }), "Press Enter in “Send”");
  assert.equal(stepLabel({ type: "zap" }), "zap");
  assert.equal(stepLabel(null), "?");
});

test("Playwright: the best locator, and a test that never holds a secret", () => {
  assert.equal(playwrightLocator({ css: "#a", testId: "save" }), 'page.getByTestId("save")');
  assert.equal(playwrightLocator({ css: "#a", role: "button", name: "Send \"now\"" }), 'page.getByRole("button", { name: "Send \\"now\\"" })');
  assert.equal(playwrightLocator({ css: "#a", role: "region", name: "Main", label: "" }), 'page.locator("#a")');
  assert.equal(playwrightLocator({ css: "#a", role: "textbox", name: "", label: "Email" }), 'page.getByLabel("Email")');
  assert.equal(playwrightLocator({ css: "#a", placeholder: "Search" }), 'page.getByPlaceholder("Search")');
  const code = playwrightTest({
    name: "Log in",
    steps: [
      { type: "goto", url: "https://a.example/login" },
      { type: "fill", target: { css: "#u", label: "User" }, value: "ada" },
      { type: "fill", target: { css: "#p", label: "Password" }, value: "", secret: true },
      { type: "check", target: { css: "#r", role: "checkbox", name: "Remember" }, checked: true },
      { type: "check", target: { css: "#n", role: "checkbox", name: "News" }, checked: false },
      { type: "select", target: { css: "#l" }, value: "fr" },
      { type: "press", key: "Enter", target: { css: "#p", label: "Password" } },
      { type: "click", target: { css: "#go", role: "button", name: "Sign in" } },
      { type: "weird" },
    ],
  });
  assert.match(code, /^\/\/ Recorded with OxideFox \(9 steps\)/);
  assert.match(code, /set OXIDEFOX_SECRET_1 before running/);
  assert.match(code, /import \{ test, expect \} from "@playwright\/test";/);
  assert.match(code, /test\("Log in", async \(\{ page \}\) => \{/);
  assert.ok(code.includes('  await page.goto("https://a.example/login");'));
  assert.ok(code.includes('  await page.getByLabel("User").fill("ada");'));
  assert.ok(code.includes('  await page.getByLabel("Password").fill(process.env.OXIDEFOX_SECRET_1 ?? "");'));
  assert.ok(code.includes('  await page.getByRole("checkbox", { name: "Remember" }).check();'));
  assert.ok(code.includes('  await page.getByRole("checkbox", { name: "News" }).uncheck();'));
  assert.ok(code.includes('  await page.locator("#l").selectOption("fr");'));
  assert.ok(code.includes('  await page.getByLabel("Password").press("Enter");'));
  assert.ok(code.includes('  await page.getByRole("button", { name: "Sign in" }).click();'));
  assert.ok(code.trimEnd().endsWith("});"));
  // No secret: no environment line.
  assert.doesNotMatch(playwrightTest({ name: "x", steps: [] }), /OXIDEFOX_SECRET/);
  assert.match(playwrightTest({ name: "x" }), /\(0 steps\)/);
});

test("macros are kept per site, newest first, named, bounded", () => {
  const a = "https://a.example";
  let all = saveMacro(undefined, a, { name: "Macro 1", steps: [] });
  all = saveMacro(all, a, { name: "Macro 2", steps: [1] });
  all = saveMacro(all, "https://b.example", { name: "Macro 1", steps: [] });
  assert.deepEqual(macrosFor(all, a).map((m) => m.name), ["Macro 2", "Macro 1"]);
  all = saveMacro(all, a, { name: "Macro 1", steps: [1, 2] });
  assert.deepEqual(macrosFor(all, a).map((m) => [m.name, m.steps.length]), [["Macro 1", 2], ["Macro 2", 1]]);
  assert.equal(nextMacroName(macrosFor(all, a)), "Macro 3");
  assert.equal(nextMacroName([{ name: "Macro 2" }]), "Macro 1");
  all = removeMacro(all, a, "Macro 2");
  assert.deepEqual(macrosFor(all, a).map((m) => m.name), ["Macro 1"]);
  all = removeMacro(all, a, "Macro 1");
  assert.equal(a in all, false);
  assert.deepEqual(macrosFor(all, "https://b.example").length, 1);
  assert.deepEqual(removeMacro(null, a, "x"), {});
  assert.deepEqual(removeMacro("junk", a, "x"), {});
  assert.deepEqual(saveMacro("junk", a, { name: "m", steps: [] }), { [a]: [{ name: "m", steps: [] }] });
  assert.deepEqual(macrosFor({ [a]: [{ name: 1 }, { name: "ok", steps: [] }, null] }, a).map((m) => m.name), ["ok"]);
  assert.deepEqual(macrosFor({ [a]: "nope" }, a), []);
  assert.deepEqual(macrosFor(null, a), []);
  let full = {};
  for (let i = 0; i < MAX_MACROS + 3; i++) full = saveMacro(full, a, { name: `m${i}`, steps: [] });
  assert.equal(macrosFor(full, a).length, MAX_MACROS);
  assert.equal(macrosFor(full, a)[0].name, `m${MAX_MACROS + 2}`);
});

test("a macro stays on the site it started on", () => {
  assert.equal(sameSite("https://a.example", "https://a.example/x?y"), true);
  assert.equal(sameSite("https://a.example", "https://b.example/"), false);
  assert.equal(sameSite("https://a.example", "http://a.example/"), false);
  assert.equal(sameSite("file://", "file:///etc/passwd"), false);
  assert.equal(sameSite("http://127.0.0.1:8080", "http://127.0.0.1:8080/form"), true);
  assert.equal(sameSite("https://a.example", "not a url"), false);
});

test("replay finds an element by selector, else by role and name", () => {
  const send = el("button", { id: "x" }, { textContent: "Send" });
  const other = el("button", {}, { textContent: "Cancel" });
  const doc = {
    querySelectorAll: (css) => {
      if (css === "#x") return [send];
      if (css === "#gone") return [];
      if (css === "bad[") throw new Error("SyntaxError");
      return [send, other];
    },
  };
  assert.equal(locate(doc, { css: "#x" }), send);
  assert.equal(locate(doc, { css: "#gone", role: "button", name: "Send" }), send);
  assert.equal(locate(doc, { css: "bad[", role: "button", name: "Cancel" }), other);
  assert.equal(locate(doc, { css: "#gone", role: "button", name: "Nope" }), null);
  assert.equal(locate(doc, { css: "#gone" }), null);
});

/** A background with tabs that load pages and HUDs that answer. */
function macroBrowser() {
  const store = {};
  const sent = [];
  const listeners = { updated: [], removed: [] };
  const browser = {
    runtime: { id: "oxidefox@oxidefox.dev", getURL: (p) => `moz-extension://uuid/${p}`, onMessage: { addListener: () => {} }, sendMessage: async () => {} },
    storage: { local: { get: async (k) => (k in store ? { [k]: store[k] } : {}), set: async (o) => Object.assign(store, o), remove: async (k) => delete store[k] } },
    tabs: {
      query: async () => [{ id: 3, url: "https://shop.example/", active: true, windowId: 1 }],
      get: async (id) => ({ id, url: "https://shop.example/", windowId: 1 }),
      sendMessage: async (tabId, message) => (sent.push({ tabId, message }), { ok: true }),
      executeScript: async () => {},
      onUpdated: { addListener: (f) => listeners.updated.push(f) },
      onRemoved: { addListener: (f) => listeners.removed.push(f) },
    },
  };
  return { browser, store, sent, listeners };
}
const deps = { timers: { setTimeout: () => 0, clearTimeout: () => {} }, fetch: async () => Promise.reject(new Error("closed")), now: () => 1700000000000 };
const from = (url, id = 3) => ({ tab: { id, url }, url });

test("the background records a macro across page loads and saves it", async () => {
  const { browser, store, sent } = macroBrowser();
  const bg = createBackground(browser, deps);
  const msg = (op, extra, url = "https://shop.example/cart") => bg.handleMessage({ type: MSG.MACRO, op, ...extra }, from(url));
  assert.equal((await msg("step", { step: { type: "click", target: { css: "#a" } } })).ok, false); // not recording
  assert.deepEqual(await msg("start"), { ok: true, count: 1 });
  assert.equal((await msg("step", { step: { type: "click", target: { css: "#buy" } } })).count, 2);
  assert.equal((await msg("step", { step: { type: "eval", code: "x" } })).ok, false);
  assert.equal((await msg("step", { step: null })).ok, false);
  // Another site's page in the same tab cannot add steps.
  assert.equal((await msg("step", { step: { type: "click", target: { css: "#x" } } }, "https://evil.example/")).ok, false);
  // A page load on the same site: a goto step and the HUD resumes recording.
  await bg.macros.loaded(3, { id: 3, url: "https://shop.example/checkout" });
  assert.deepEqual(sent.at(-1), { tabId: 3, message: { type: MSG.ACTION, action: "macro-resume", params: { mode: "record", count: 3 } } });
  assert.deepEqual((await msg("state", {}, "https://shop.example/checkout")).state, { mode: "record", count: 3, index: 0 });
  const saved = await msg("stop", {}, "https://shop.example/checkout");
  assert.equal(saved.saved.name, "Macro 1");
  assert.deepEqual(saved.saved.steps.map((s) => s.type), ["goto", "click", "goto"]);
  assert.equal(saved.saved.steps[0].url, "https://shop.example/cart");
  assert.equal(saved.saved.created, 1700000000000);
  assert.deepEqual(macrosFor(store[MACROS_KEY], "https://shop.example").map((m) => m.name), ["Macro 1"]);
  assert.equal((await msg("state")).state, null);
  // An empty recording or a cancelled one is not saved.
  await msg("start");
  assert.deepEqual(await msg("stop"), { ok: true, saved: null });
  await msg("start");
  await msg("step", { step: { type: "click", target: { css: "#b" } } });
  assert.deepEqual(await msg("stop", { save: false }), { ok: true, saved: null });
  assert.deepEqual(await msg("stop"), { ok: true, saved: null });
  assert.equal(macrosFor(store[MACROS_KEY], "https://shop.example").length, 1);
  assert.equal((await msg("nope")).ok, false);
});

test("the background plays a macro across page loads and stops on another site", async () => {
  const { browser, store, sent, listeners } = macroBrowser();
  const bg = createBackground(browser, deps);
  const before = listeners.updated.length;
  const beforeRemoved = listeners.removed.length;
  await bg.install();
  const updated = listeners.updated[before];
  const macro = { name: "Macro 1", steps: [{ type: "goto", url: "https://shop.example/" }, { type: "click", target: { css: "#go" } }, { type: "goto", url: "https://shop.example/done", auto: true }] };
  store[MACROS_KEY] = saveMacro({}, "https://shop.example", macro);
  const msg = (op, extra, url = "https://shop.example/") => bg.handleMessage({ type: MSG.MACRO, op, ...extra }, from(url));
  assert.equal((await msg("play", { name: "Nope" })).ok, false);
  assert.deepEqual((await msg("play", { name: "Macro 1" })).macro, macro);
  await msg("progress", { index: 2 });
  // The page load (tabs.onUpdated, complete) resumes it where it left off.
  updated(3, { status: "loading" }, { id: 3, url: "https://shop.example/done" });
  assert.equal(sent.length, 0);
  updated(3, { status: "complete" }, { id: 3, url: "https://shop.example/done" });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent.at(-1).message.params, { mode: "play", macro, index: 2 });
  await msg("done");
  assert.equal(bg.macros.state(3), null);
  // Leaving the site ends it; so does closing the tab.
  await msg("play", { name: "Macro 1" });
  assert.equal(await bg.macros.loaded(3, { id: 3, url: "https://other.example/" }), null);
  assert.equal(bg.macros.state(3), null);
  await msg("start");
  listeners.removed[beforeRemoved](3);
  assert.equal(bg.macros.state(3), null);
  assert.equal(await bg.macros.loaded(4, { id: 4, url: "https://shop.example/" }), null);
});

test("macros are refused to extension pages and pages without an address", async () => {
  const { browser } = macroBrowser();
  const bg = createBackground(browser, deps);
  const send = (sender, op = "start") => bg.handleMessage({ type: MSG.MACRO, op }, sender);
  assert.equal((await send({ url: "moz-extension://uuid/pages/api.html" })).ok, false);
  assert.equal((await send({ tab: { id: 3, url: "moz-extension://uuid/pages/api.html" }, url: "moz-extension://uuid/pages/api.html" })).ok, false);
  assert.equal((await send({ tab: { id: 3, url: "about:blank" }, url: "about:blank" })).ok, false);
  assert.equal((await send({ tab: { id: 3, url: "" }, url: "" })).ok, false);
  assert.equal((await send({ tab: { id: 3, url: "" }, url: "" }, "play")).ok, false);
});

test("the recorder speaks French", () => {
  assert.equal(translate("Recording: 1 steps", "fr"), "Enregistrement : 1 étape");
  assert.equal(translate("3 steps", "fr"), "3 étapes");
  assert.equal(translate("Saved “Macro 1” (4 steps)", "fr"), "« Macro 1 » enregistrée (4 étapes)");
  assert.equal(translate("Macro “Macro 1” played (4 steps)", "fr"), "Macro « Macro 1 » rejouée (4 étapes)");
  assert.equal(translate("Step 2 of 5: Click “Send”", "fr"), "Étape 2 sur 5 : Cliquer sur « Send »");
  assert.equal(translate("Macro stopped at step 3: Not found on the page: Type “a” into “b”", "fr"), "Macro arrêtée à l'étape 3 : Introuvable sur la page : Taper « a » dans « b »");
  assert.equal(translate("Step 1 of 2: Open https://a.example/", "fr"), "Étape 1 sur 2 : Ouvrir https://a.example/");
  assert.equal(translate("Open a web page or localhost app.", "fr"), "Open a web page or localhost app.");
  assert.equal(translate("Step 1 of 2: Press Enter in “q”", "fr"), "Étape 1 sur 2 : Appuyer sur Entrée dans « q »");
  assert.equal(translate("Step 1 of 2: Uncheck “News”", "fr"), "Étape 1 sur 2 : Décocher « News »");
  assert.equal(translate("Step 1 of 2: Type a secret into “PIN” (asked at replay)", "fr"), "Étape 1 sur 2 : Taper un secret dans « PIN » (demandé en rejouant)");
  assert.equal(translate("Macros of shop.example, kept in this browser only.", "fr"), "Macros de shop.example, gardées dans ce navigateur uniquement.");
  for (const label of ["Record", "Play", "Copy as Playwright", "Delete", "Stop and save", "Cancel", "Continue", "Stop", "No macro on this site yet."]) assert.notEqual(translate(label, "fr"), label);
});
