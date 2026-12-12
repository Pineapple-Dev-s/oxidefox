import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EXPORT_FORMAT, EXPORT_VERSION, MAX_IMPORT_CHARS, IMPORT_TOO_BIG, TRANSIENT_KEYS, SENSITIVE_KEYS, KEY_LABELS, isOxideFoxKey, buildExport, entryCount, summarize, parseImport, exportFileName } from "../src/hud/data-export-model.mjs";
import { START_KEYS } from "../src/hud/start-model.mjs";
import { KEYS } from "../src/hud/background.mjs";
import { NOTES_KEY } from "../src/hud/notes-model.mjs";
import { SNIPPETS_KEY } from "../src/hud/snippet-model.mjs";
import { MACROS_KEY } from "../src/hud/macro-model.mjs";
import { DETAILS_KEY } from "../src/hud/form-model.mjs";
import { API_HISTORY_KEY } from "../src/hud/api-model.mjs";
import { VAULT_KEY } from "../src/hud/vault-store.mjs";
import { LABELS } from "../src/hud/settings-model.mjs";

const STORAGE = {
  "oxidefox:start:pins": [{ url: "https://a.test/" }, { url: "https://b.test/" }],
  "oxidefox:start:notes": "buy tea",
  "oxidefox:snippets": [{ id: 1 }],
  "oxidefox:panel": { open: true },
  "oxidefox.recentCommands": ["x"],
  "oxidefox:my-details": { name: "Ada" },
  apiSandboxHistory: [{ headers: [["Authorization", "Bearer s3cret"]] }],
  "someone-else": 1,
  "oxidefox:custom-thing": { a: 1 },
};

test("the export holds OxideFox's data, without session state; sensitive items only when asked", () => {
  const out = buildExport(STORAGE, { now: Date.UTC(2026, 11, 2), version: "0.11.0" });
  assert.equal(out.format, EXPORT_FORMAT);
  assert.equal(out.version, EXPORT_VERSION);
  assert.equal(out.exported, "2026-12-02T00:00:00.000Z");
  assert.equal(out.oxidefox, "0.11.0");
  assert.deepEqual(Object.keys(out.items), ["oxidefox:custom-thing", "oxidefox:snippets", "oxidefox:start:notes", "oxidefox:start:pins"]);
  assert.deepEqual(out.left, ["apiSandboxHistory", "oxidefox:my-details"]);
  assert.ok(!JSON.stringify(out).includes("s3cret"));
  const full = buildExport(STORAGE, { details: true, apiHistory: true });
  assert.ok("oxidefox:my-details" in full.items && "apiSandboxHistory" in full.items);
  assert.deepEqual(full.left, []);
  assert.deepEqual(buildExport(STORAGE, { details: true }).left, ["apiSandboxHistory"]);
  assert.deepEqual(buildExport(null).items, {});
  assert.deepEqual(buildExport({ "oxidefox:x": undefined }).items, {});
  assert.equal(buildExport({}).oxidefox, "");
});

test("the model knows the real storage keys", () => {
  for (const key of [...Object.values(START_KEYS), NOTES_KEY, SNIPPETS_KEY, MACROS_KEY, VAULT_KEY, KEYS.settings, KEYS.watches, KEYS.reminders, KEYS.hudOff]) {
    assert.ok(key in KEY_LABELS, `${key} has a name`);
    assert.ok(isOxideFoxKey(key), key);
  }
  for (const key of [KEYS.panel, KEYS.restore, KEYS.presenting]) assert.ok(TRANSIENT_KEYS.includes(key), `${key} is session state`);
  assert.deepEqual(Object.keys(SENSITIVE_KEYS).sort(), [API_HISTORY_KEY, DETAILS_KEY].sort());
  for (const key of Object.keys(SENSITIVE_KEYS)) assert.ok(key in KEY_LABELS && isOxideFoxKey(key), key);
  assert.equal(isOxideFoxKey("other"), false);
  assert.equal(isOxideFoxKey("oxidefox key with spaces"), false);
  assert.equal(isOxideFoxKey(`oxidefox:${"x".repeat(80)}`), false);
});

test("the import takes OxideFox's keys only, and refuses foreign or newer files", () => {
  const file = JSON.stringify(buildExport(STORAGE, { details: true, apiHistory: true, now: 0 }));
  const got = parseImport(file);
  assert.equal(got.ok, true);
  assert.equal(got.exported, "1970-01-01T00:00:00.000Z");
  assert.equal(got.dropped, 0);
  assert.deepEqual(got.items["oxidefox:start:pins"], STORAGE["oxidefox:start:pins"]);
  const mixed = parseImport(JSON.stringify({ format: EXPORT_FORMAT, version: 1, items: { "oxidefox:snippets": [], "oxidefox:panel": {}, evil: 1, "oxidefox bad": 2 } }));
  assert.deepEqual(mixed, { ok: true, items: { "oxidefox:snippets": [] }, dropped: 3, exported: "" });
  for (const [text, error] of [
    ["", /not JSON/],
    ["{", /not JSON/],
    ["[]", /not an OxideFox data file/],
    ["null", /not an OxideFox data file/],
    [JSON.stringify({ format: EXPORT_FORMAT, version: 1, items: 5 }), /no data/],
    [JSON.stringify({ format: "other", version: 1, items: {} }), /not an OxideFox data file/],
    [JSON.stringify({ format: EXPORT_FORMAT, version: 2, items: {} }), /newer/],
    [JSON.stringify({ format: EXPORT_FORMAT, version: "1", items: {} }), /newer/],
    [JSON.stringify({ format: EXPORT_FORMAT, version: 1, items: [] }), /no data/],
    [JSON.stringify({ format: EXPORT_FORMAT, version: 1 }), /no data/],
    [JSON.stringify({ format: EXPORT_FORMAT, version: 1, items: { evil: 1 } }), /no OxideFox data/],
  ]) {
    const r = parseImport(text);
    assert.equal(r.ok, false, text);
    assert.match(r.error, error, text);
  }
  assert.deepEqual(parseImport("x".repeat(MAX_IMPORT_CHARS + 1)), { ok: false, error: IMPORT_TOO_BIG });
  assert.equal(parseImport(null).ok, false);
});

test("the summary counts entries, known items first", () => {
  assert.equal(entryCount([1, 2]), 2);
  assert.equal(entryCount({ a: 1 }), 1);
  assert.equal(entryCount("note"), 1);
  assert.equal(entryCount(""), 0);
  assert.equal(entryCount(null), 0);
  assert.equal(entryCount(true), 1);
  assert.deepEqual(summarize({ "oxidefox:zzz": [1], "oxidefox:start:pins": [1, 2], "oxidefox:snippets": [] }), [
    { key: "oxidefox:snippets", label: "Code snippets", count: 0 },
    { key: "oxidefox:start:pins", label: "Pinned sites and folders", count: 2 },
    { key: "oxidefox:zzz", label: "oxidefox:zzz", count: 1 },
  ]);
  assert.deepEqual(summarize(null), []);
  assert.equal(exportFileName(Date.UTC(2026, 11, 2, 23)), "oxidefox-data-2026-12-02.json");
});

test("the settings page offers it, in both languages", () => {
  const page = readFileSync(new URL("../pages/settings.mjs", import.meta.url), "utf8");
  assert.match(page, /await dataRow\(\)/);
  assert.match(page, /storage\.local\.set\(parsed\.items\)/);
  assert.match(page, /askUser\(L\.dataConfirm/, "an import asks first");
  for (const lang of ["fr", "en"]) {
    assert.match(LABELS[lang].dataStatus(3), /backup export --full/);
    assert.match(LABELS[lang].dataConfirm(["• a (1)"], "2026-12-02"), /2026-12-02[\s\S]*• a \(1\)/);
    assert.ok(LABELS[lang].dataImported(2, 1).length > 10);
    assert.notEqual(LABELS[lang].dataExported(2, 1), LABELS[lang].dataExported(2, 0));
  }
});
