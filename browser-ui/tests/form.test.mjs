import { test } from "node:test";
import assert from "node:assert/strict";
import { DETAILS_KEY, DETAIL_KINDS, MAX_DETAIL, fieldKind, isFillable, formSteps, suggestionFor, rememberDetail, kindName, pickForm } from "../src/hud/form-model.mjs";
import { createFormPage } from "../src/hud/form-page.mjs";
import { createBackground } from "../src/hud/background.mjs";
import { HUD_COMMANDS } from "../src/hud/dev-model.mjs";
import { translate } from "../src/hud/hud-i18n.mjs";

/** A duck-typed form field. */
function field(tagName, attrs = {}, extra = {}) {
  return {
    tagName: tagName.toUpperCase(),
    id: attrs.id ?? "",
    labels: [],
    value: "",
    textContent: "",
    getAttribute: (name) => (name in attrs ? String(attrs[name]) : null),
    ...extra,
  };
}
const labelled = (text, attrs = {}, extra = {}) => field("input", attrs, { labels: [{ textContent: text }], ...extra });

test("what a field asks for: autocomplete first, then type, name, id and label (English or French)", () => {
  assert.equal(fieldKind(field("input", { autocomplete: "shipping given-name" })), "given-name");
  assert.equal(fieldKind(field("input", { autocomplete: "section-a billing address-line1" })), "street-address");
  assert.equal(fieldKind(field("input", { autocomplete: "tel-national" })), "tel");
  assert.equal(fieldKind(field("input", { autocomplete: "country" })), "country-name");
  assert.equal(fieldKind(field("input", { autocomplete: "off", type: "email" })), "email");
  assert.equal(fieldKind(field("input", { type: "tel" })), "tel");
  assert.equal(fieldKind(field("input", { name: "user[first_name]" })), "given-name");
  assert.equal(fieldKind(field("input", { id: "lastName" })), "family-name");
  assert.equal(fieldKind(labelled("Prénom")), "given-name");
  assert.equal(fieldKind(labelled("Nom de famille")), "family-name");
  assert.equal(fieldKind(labelled("Nom")), "name");
  assert.equal(fieldKind(labelled("Your name")), "name");
  assert.equal(fieldKind(labelled("Courriel")), "email");
  assert.equal(fieldKind(labelled("Téléphone portable")), "tel");
  assert.equal(fieldKind(labelled("Code postal")), "postal-code");
  assert.equal(fieldKind(field("input", { name: "zip" })), "postal-code");
  assert.equal(fieldKind(labelled("Ville")), "address-level2");
  assert.equal(fieldKind(labelled("Pays")), "country-name");
  assert.equal(fieldKind(labelled("Adresse")), "street-address");
  assert.equal(fieldKind(labelled("Société")), "organization");
  assert.equal(fieldKind(labelled("Date de naissance")), "bday");
  assert.equal(fieldKind(labelled("Favourite colour")), null);
  assert.equal(fieldKind(field("input")), null);
});

test("which fields are visited: visible, enabled, editable text and lists, never secrets", () => {
  assert.equal(isFillable(field("input")), true);
  assert.equal(isFillable(field("input", { type: "email" })), true);
  assert.equal(isFillable(field("input", { type: "date" })), true);
  assert.equal(isFillable(field("textarea")), true);
  assert.equal(isFillable(field("select")), true);
  for (const type of ["password", "hidden", "file", "checkbox", "radio", "submit", "button", "color"]) assert.equal(isFillable(field("input", { type })), false, type);
  assert.equal(isFillable(field("input", { autocomplete: "one-time-code" })), false);
  assert.equal(isFillable(field("input", { autocomplete: "cc-number" })), false);
  assert.equal(isFillable(field("textarea", { name: "api_token" })), false);
  assert.equal(isFillable(field("select", { name: "card_type" })), false);
  assert.equal(isFillable(field("input", {}, { disabled: true })), false);
  assert.equal(isFillable(field("input", {}, { readOnly: true })), false);
  assert.equal(isFillable(field("input", {}, { hidden: true })), false);
  assert.equal(isFillable(field("input", { "aria-hidden": "true" })), false);
  assert.equal(isFillable(field("button")), false);
  assert.equal(isFillable(null), false);
});

test("suggestions come from my details, shaped for the field", () => {
  const details = { "given-name": "Ada", "family-name": "Lovelace", email: "ada@example.org", "country-name": "France" };
  assert.equal(suggestionFor("email", details), "ada@example.org");
  assert.equal(suggestionFor("name", details), "Ada Lovelace");
  assert.equal(suggestionFor("name", { name: "Countess Ada" }), "Countess Ada");
  assert.equal(suggestionFor("name", { "family-name": "Lovelace" }), "Lovelace");
  assert.equal(suggestionFor("tel", details), "");
  assert.equal(suggestionFor(null, details), "");
  assert.equal(suggestionFor("email", null), "");
  const countries = field("select", {}, { options: [{ value: "de", text: "Germany" }, { value: "fr", text: " France " }] });
  assert.equal(suggestionFor("country-name", details, countries), "fr");
  assert.equal(suggestionFor("country-name", { "country-name": "DE" }, countries), "de");
  assert.equal(suggestionFor("country-name", { "country-name": "Spain" }, countries), "");
  assert.equal(suggestionFor("country-name", details, field("select")), "");
});

test("steps: one per fillable field, labels, kinds, what is already there", () => {
  const details = { email: "ada@example.org" };
  const elements = [
    labelled("Email", { type: "email" }),
    field("input", { type: "password", name: "password" }),
    labelled("Prénom", {}, { value: "Grace" }),
    field("input", { name: "nickname" }),
    field("input", {}),
    field("input", { type: "hidden", name: "csrf" }, { value: "x" }),
  ];
  assert.deepEqual(formSteps(elements, details), [
    { index: 0, label: "Email", kind: "email", suggestion: "ada@example.org", filled: false },
    { index: 2, label: "Prénom", kind: "given-name", suggestion: "Grace", filled: true },
    { index: 3, label: "nickname", kind: null, suggestion: "", filled: false },
    { index: 4, label: "#5", kind: null, suggestion: "", filled: false },
  ]);
  assert.deepEqual(formSteps(null, details), []);
});

test("my details: remembered, trimmed, forgotten, known kinds only", () => {
  let details = rememberDetail(undefined, "email", "  ada@example.org ");
  assert.deepEqual(details, { email: "ada@example.org" });
  details = rememberDetail(details, "tel", "0690 00 00 00");
  details = rememberDetail(details, "email", "");
  assert.deepEqual(details, { tel: "0690 00 00 00" });
  assert.deepEqual(rememberDetail(details, "password", "x"), details);
  assert.deepEqual(rememberDetail(details, null, "x"), details);
  assert.equal(rememberDetail({}, "name", "x".repeat(MAX_DETAIL + 50)).name.length, MAX_DETAIL);
  assert.deepEqual(rememberDetail("junk", "name", "Ada"), { name: "Ada" });
  assert.equal(kindName("email", "fr-FR"), "E-mail");
  assert.equal(kindName("email", "en-US"), "Email");
  assert.equal(kindName("nope", "fr"), "");
  assert.equal(DETAIL_KINDS.length, 11);
  assert.equal(DETAILS_KEY, "oxidefox:my-details");
});

test("the form: the one holding the focus, else the one with the most fields", () => {
  const a = { elements: [field("input"), field("input")] };
  const b = { elements: [field("input"), field("input"), field("textarea")] };
  const secretOnly = { elements: [field("input", { type: "password" })] };
  assert.equal(pickForm([a, b]), 1);
  assert.equal(pickForm([a, b], a.elements[1]), 0);
  // A focused password field: its form has nothing to fill, the biggest wins.
  assert.equal(pickForm([secretOnly, a], secretOnly.elements[0]), 1);
  assert.equal(pickForm([secretOnly]), -1);
  assert.equal(pickForm([]), -1);
  assert.equal(pickForm(null), -1);
  assert.equal(pickForm([{ elements: [] }, a]), 1);
});

/** A tiny document for the panel's controls. */
function fakeDoc(forms) {
  const node = (tag) => ({
    tagName: tag.toUpperCase(),
    children: [],
    attrs: {},
    listeners: {},
    value: "",
    checked: false,
    setAttribute(k, v) {
      this.attrs[k] = v;
    },
    addEventListener(type, f) {
      (this.listeners[type] ??= []).push(f);
    },
    append(...kids) {
      this.children.push(...kids);
    },
    focus() {},
    style: { setProperty() {} },
  });
  return { forms, createElement: node, createTextNode: (t) => ({ textContent: t }), querySelectorAll: () => [], activeElement: null };
}

test("the page visits each field, fills only on Fill, remembers when asked, never sends", async () => {
  const events = [];
  const mk = (attrs, extra = {}) => ({
    ...labelled(attrs.label, attrs, extra),
    focus() {},
    scrollIntoView() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }),
    dispatchEvent: (e) => events.push(e.type),
  });
  const email = mk({ label: "Email", type: "email" });
  const nick = mk({ label: "Nickname", name: "nickname" });
  const country = { ...mk({ label: "Country", autocomplete: "country" }), tagName: "SELECT", options: [{ value: "fr", text: "France" }, { value: "gp", text: "Guadeloupe" }] };
  const form = { elements: [email, field("input", { type: "password" }), nick, country], submit: () => events.push("SUBMIT"), requestSubmit: () => events.push("SUBMIT") };
  const doc = fakeDoc([form]);
  const store = { [DETAILS_KEY]: { email: "ada@example.org" } };
  const storage = { get: async (k) => ({ [k]: store[k] }), set: async (o) => Object.assign(store, o) };
  const panels = [];
  const toasts = [];
  const outlines = [];
  const ui = {
    panel: (spec) => panels.push(spec),
    closePanel: () => {},
    toast: (text, level) => toasts.push([text, level]),
    highlighter: () => {
      const o = { shown: 0, hidden: 0, show() { this.shown++; }, hide() { this.hidden++; } };
      outlines.push(o);
      return o;
    },
  };
  const win = { Event: class { constructor(type) { this.type = type; } } };
  const page = createFormPage({ win, doc, ui, storage, lang: "en" });
  const done = page.open();
  await new Promise((r) => setImmediate(r));
  const input = (spec) => spec.body[1];
  const action = (spec, label) => spec.actions.find((a) => a.label === label).onClick;
  // Field 1: the e-mail, suggested from my details; nothing written yet.
  assert.equal(panels.length, 1);
  assert.equal(panels[0].body[0].children[0].textContent, "Field 1 of 3: Email");
  assert.equal(input(panels[0]).value, "ada@example.org");
  assert.equal(email.value, "");
  assert.equal(outlines[0].shown, 1);
  await action(panels[0], "Fill")();
  assert.equal(email.value, "ada@example.org");
  // Field 2: no kind, so no "remember" box; skipped.
  assert.equal(panels[1].body[0].children[0].textContent, "Field 2 of 3: Nickname");
  assert.equal(panels[1].body[2], null);
  assert.equal(outlines[0].hidden, 1, "the previous outline goes away");
  action(panels[1], "Skip")();
  assert.equal(nick.value, "");
  // Field 3: a list; the choice is remembered when asked.
  const choice = input(panels[2]);
  assert.equal(choice.tagName, "SELECT");
  assert.equal(choice.children.length, 2);
  choice.value = "gp";
  panels[2].body[2].children[0].checked = true;
  await action(panels[2], "Fill")();
  assert.equal(country.value, "gp");
  assert.deepEqual(store[DETAILS_KEY], { email: "ada@example.org", "country-name": "gp" });
  const result = await done;
  assert.deepEqual(result, { ok: true, filled: 2, fields: 3, stopped: false });
  assert.deepEqual(toasts.at(-1), ["Filled 2 of 3 fields. Check the form, then send it yourself.", "ok"]);
  assert.ok(!events.includes("SUBMIT"), "the form is never sent");
  assert.ok(events.includes("change"));
});

test("Stop ends the visit; a page without a form says so", async () => {
  const toasts = [];
  const ui = { panel: () => {}, closePanel: () => {}, toast: (t) => toasts.push(t), highlighter: () => ({ show() {}, hide() {} }) };
  const empty = createFormPage({ win: {}, doc: fakeDoc([]), ui, storage: null });
  assert.deepEqual(await empty.open(), { ok: false, error: "no form" });
  assert.equal(toasts.at(-1), "No form to fill on this page");
  const panels = [];
  const one = { elements: [{ ...labelled("Email", { type: "email" }), focus() {}, scrollIntoView() {} }] };
  const page = createFormPage({ win: {}, doc: fakeDoc([one]), ui: { ...ui, panel: (s) => panels.push(s) }, storage: null });
  const done = page.open();
  await new Promise((r) => setImmediate(r));
  panels[0].actions.find((a) => a.label === "Stop").onClick();
  assert.deepEqual(await done, { ok: true, filled: 0, fields: 1, stopped: true });
});

test("the command exists, runs in the page, and speaks French", async () => {
  assert.ok(HUD_COMMANDS.some((c) => c.id === "form-steps"));
  const sent = [];
  const browser = {
    runtime: { id: "x", getURL: (p) => p, onMessage: { addListener() {} } },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    tabs: { query: async () => [{ id: 4, url: "https://shop.example/checkout", active: true }], get: async (id) => ({ id, url: "https://shop.example/checkout" }), sendMessage: async (id, m) => (sent.push([id, m.action]), { ok: true }), executeScript: async () => {} },
  };
  const bg = createBackground(browser, { timers: { setTimeout: () => 0, clearTimeout() {} }, fetch: async () => Promise.reject(new Error("x")) });
  await bg.runCommand("form-steps", { tabId: 4 });
  assert.deepEqual(sent, [[4, "form-steps"]]);
  assert.equal(translate("Field 2 of 5: Email", "fr"), "Champ 2 sur 5 : Email");
  assert.equal(translate("Remember as my Prénom", "fr"), "Retenir comme Prénom");
  assert.equal(translate("Filled 1 of 3 fields. Check the form, then send it yourself.", "fr"), "1 champ rempli sur 3. Vérifiez le formulaire, puis envoyez-le vous-même.");
  assert.equal(translate("Filled 2 of 3 fields. Check the form, then send it yourself.", "fr"), "2 champs remplis sur 3. Vérifiez le formulaire, puis envoyez-le vous-même.");
  assert.equal(translate("Fill This Form Step by Step", "fr"), "Remplir ce formulaire pas à pas");
});
