import test from "node:test";
import assert from "node:assert/strict";

import m14, {
  Rng,
  base64urlDecode,
  createIdGenerator,
  decodeJwt,
  fieldKind,
  fillFields,
  fillForm,
  generateIds,
  hexToOklch,
  isoMs,
  oklchToHex,
  parseCookieHeader,
  parseSetCookie,
  percentDecode,
} from "../src/capabilities/m14-dev-test-armory/index.mjs";

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

test("m14 sample keeps the documented keys and is deterministic", () => {
  const a = m14.executeSample({});
  assert.deepEqual(a, m14.executeSample({}));
  assert.equal(a.tools, 4);
  assert.equal(a.hexToOklch, "oklch(67% 0.222 37.4)");
  assert.match(a.uuid, /^0193a2b3-4c5d-7/);
  assert.match(a.ulid, ULID);
  assert.equal(a.ids.iso, "2024-12-07T19:57:59.773Z");
  assert.equal(a.jwt.status, "active");
  assert.equal(a.offline, true);
});

test("m14 UUIDv7 and ULID are well-formed and monotonic, even with clock skew", () => {
  const { uuidv7, ulid, skewCorrections } = generateIds("s", [1000, 1000, 999, 2000, 2000]);
  for (const id of uuidv7) assert.match(id, UUID_V7);
  for (const id of ulid) assert.match(id, ULID);
  assert.deepEqual([...uuidv7].sort(), uuidv7);
  assert.deepEqual([...ulid].sort(), ulid);
  assert.equal(skewCorrections, 1);

  let clock = 5000;
  const gen = createIdGenerator({ now: () => clock, seed: "live" });
  const ids = [gen.uuidv7(), gen.uuidv7()];
  clock = 4000; // the clock jumps back
  ids.push(gen.uuidv7());
  clock = 6000;
  ids.push(gen.uuidv7());
  assert.deepEqual([...ids].sort(), ids);
  assert.ok(ids.every((id) => UUID_V7.test(id)));
});

test("m14 mulberry32 and ISO dates are stable", () => {
  const r = new Rng("oxidefox");
  const first = r.next();
  assert.equal(new Rng("oxidefox").next(), first);
  assert.ok(Number.isInteger(first) && first >= 0 && first < 2 ** 32);
  assert.equal(isoMs(0), "1970-01-01T00:00:00.000Z");
  assert.equal(isoMs(951782400000), "2000-02-29T00:00:00.000Z");
  assert.equal(isoMs(-1), "1969-12-31T23:59:59.999Z");
  assert.equal(isoMs(1e20), null);
});

test("m14 decodes JWTs without verifying and never throws on garbage", () => {
  const sample = m14.executeSample({}).jwt;
  assert.equal(sample.verified, false);
  assert.equal(sample.payload.sub, "user_42");
  assert.equal(sample.signatureBytes, 32);
  for (const bad of ["", "abc", "a.b.c.d", "!!.e30.", "WzFd.e30.", "e30.gA.", "e30.e30.*", "\u0000.\u0000.\u0000"]) {
    const out = decodeJwt(bad, 0);
    assert.equal(out.valid, false, bad);
    assert.equal(typeof out.error, "string");
  }
  assert.deepEqual([...base64urlDecode("AQID")], [1, 2, 3]);
  assert.equal(base64urlDecode("A"), null);
});

test("m14 parses cookies leniently and flags Set-Cookie policy problems", () => {
  const { cookies, anomalies } = parseCookieHeader("a=1; a=2; flag; b=%E2%82%AC");
  assert.equal(cookies.length, 4);
  assert.equal(cookies[3].decoded, "€");
  assert.equal(anomalies.length, 2);
  const sc = parseSetCookie("__Host-sid=x; Path=/; Secure; SameSite=None; Domain=a.test");
  assert.ok(sc.anomalies.some((a) => a.includes("__Host-")));
  assert.equal(parseSetCookie("ok=1; Path=/; Secure; HttpOnly; SameSite=Lax").anomalies.length, 0);
  assert.equal(percentDecode("%FF"), null);
});

test("m14 form filling is deterministic, field-independent, and respects constraints", () => {
  const a = fillFields("seed", [{ name: "email", type: "email" }, { name: "age", type: "number", min: 18, max: 21 }]);
  const b = fillFields("seed", [{ name: "age", type: "number", min: 18, max: 21 }]);
  assert.equal(a.fields[1].value, b.fields[0].value);
  assert.ok(a.fields[1].value >= 18 && a.fields[1].value <= 21);
  assert.match(a.fields[0].value, /@example\.test$/);
  assert.deepEqual(fillFields("seed", []).notes, ["The form has no fillable inputs."]);
  assert.equal(fieldKind("text", "billing_zip"), "postalCode");
  assert.equal(fieldKind("hidden", "email"), "skip");
  assert.equal(fieldKind("text", "OpenAI API key"), "apiKey");
  assert.equal(fieldKind("text", "Jeton d'accès", "fr"), "apiKey");
  assert.equal(fieldKind("password", "client secret"), "password");
  const keys = fillFields("seed", [{ name: "api_key" }, { name: "github_token" }]).fields.map((f) => f.value);
  for (const key of keys) assert.match(key, /^EXAMPLE-NOT-A-REAL-KEY-\d{4}$/, "test keys never look like real ones");
});

test("m14 fills a live form and fires input/change events", () => {
  const events = [];
  const mk = (props) => ({
    disabled: false,
    readOnly: false,
    id: "",
    placeholder: "",
    required: false,
    value: "",
    checked: false,
    dispatchEvent: (e) => events.push([props.name, e.type]),
    ...props,
  });
  const email = mk({ name: "email", type: "email" });
  const plan = mk({ name: "plan", type: "select-one", options: [{ value: "" }, { value: "pro" }, { value: "team" }] });
  const r1 = mk({ name: "size", type: "radio", value: "s" });
  const r2 = mk({ name: "size", type: "radio", value: "l" });
  const terms = mk({ name: "terms", type: "checkbox", required: true });
  const hidden = mk({ name: "csrf", type: "hidden", value: "keep" });
  const locked = mk({ name: "locked", type: "text", readOnly: true, value: "keep" });
  const result = fillForm({ elements: [email, plan, r1, r2, terms, hidden, locked] }, { seed: "live" });
  assert.equal(result.filled, 4);
  assert.match(email.value, /@example\.test$/);
  assert.ok(["pro", "team"].includes(plan.value));
  assert.equal(r1.checked !== r2.checked, true, "exactly one radio is checked");
  assert.equal(terms.checked, true);
  assert.equal(hidden.value, "keep");
  assert.equal(locked.value, "keep");
  assert.ok(events.some(([n, t]) => n === "email" && t === "change"));
});

test("m14 HEX↔OKLCH round-trips losslessly and validates input", () => {
  const rng = new Rng("hex");
  for (let i = 0; i < 3000; i += 1) {
    const hex = `#${(rng.next() & 0xffffff).toString(16).padStart(6, "0")}`;
    const out = hexToOklch(hex);
    assert.equal(out.lossless, true, hex);
    assert.equal(oklchToHex(out.oklchPrecise).hex, hex);
  }
  assert.equal(hexToOklch("#ggg").valid, false);
  assert.match(hexToOklch("nope").error, /^Invalid hex color/);
  assert.equal(oklchToHex("oklch(70% 0.4 150)").clipped, true);
});

test("French forms get French labels understood and French data", () => {
  const fields = [
    { name: "a", type: "text", label: "Prénom" },
    { name: "b", type: "text", label: "Nom" },
    { name: "c", type: "text", label: "Adresse" },
    { name: "d", type: "text", label: "Code postal" },
    { name: "e", type: "text", label: "Ville" },
    { name: "f", type: "text", label: "Téléphone portable" },
    { name: "g", type: "text", label: "Adresse e-mail" },
    { name: "h", type: "text", label: "Date de naissance" },
  ];
  const fr = fillFields("seed", fields, { locale: "fr" });
  const kinds = Object.fromEntries(fr.fields.map((f) => [f.name, f.kind]));
  assert.deepEqual(kinds, { a: "firstName", b: "lastName", c: "street", d: "postalCode", e: "city", f: "tel", g: "email", h: "date" });
  const value = Object.fromEntries(fr.fields.map((f) => [f.name, f.value]));
  assert.match(value.f, /^0[67]( \d\d){4}$/);
  assert.match(value.d, /^\d{5}$/);
  assert.match(value.g, /^[a-z]+\.[a-z]+\+\d+@exemple\.test$/, "accents stripped from e-mails");
  assert.match(value.c, /^\d+ (rue|allée|boulevard|avenue) /);
  assert.match(value.h, /^\d{4}-\d{2}-\d{2}$/, "date inputs keep ISO dates");
  // Deterministic, and English stays exactly as before.
  assert.deepEqual(fillFields("seed", fields, { locale: "fr" }), fr);
  assert.equal(fieldKind("text", "Prénom"), "text");
  assert.deepEqual(fillFields("seed", [{ name: "phone", type: "tel" }]), fillFields("seed", [{ name: "phone", type: "tel" }], { locale: "en" }));
});
