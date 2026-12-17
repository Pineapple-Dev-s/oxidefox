import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MAX_USES, TOOL_SLOTS, USAGE_KEY, USAGE_TEXT, cleanUsage, dayOf, recordUse, shareText, usageRows, usageSummary } from "../src/hud/usage-model.mjs";
import { KEY_LABELS, TRANSIENT_KEYS } from "../src/hud/data-export-model.mjs";
import { PLAN } from "../src/hud/protocol.mjs";

const DAY1 = Date.UTC(2026, 11, 14, 10);
const DAY2 = Date.UTC(2026, 11, 15, 23, 59);

test("the usage counter knows the fifteen tools and its storage key", () => {
  assert.equal(USAGE_KEY, "oxidefox:usage");
  assert.equal(TOOL_SLOTS.length, 15);
  assert.equal(TOOL_SLOTS[0], "m01");
  assert.equal(TOOL_SLOTS[9], "m10");
  assert.equal(TOOL_SLOTS[14], "m15");
  assert.equal(MAX_USES, 1_000_000);
  assert.ok(Object.isFrozen(TOOL_SLOTS));
  assert.equal(KEY_LABELS[USAGE_KEY], "Tool use counts");
  assert.ok(!TRANSIENT_KEYS.includes(USAGE_KEY), "exported with the rest");
  // Every planned command counts for one of the fifteen tools.
  for (const [id, plan] of Object.entries(PLAN)) assert.ok(TOOL_SLOTS.includes(plan.slot), `${id}: ${plan.slot}`);
});

test("the Settings row speaks English and French and promises nothing is sent", () => {
  assert.deepEqual(USAGE_TEXT, {
    en: {
      title: "Tool use (counted on this PC only)",
      hint: "Nothing is sent. Copy the counts if you want to share them, in an issue for example.",
      copy: "Copy",
      copied: "Copied: paste it wherever you want to share it.",
    },
    fr: {
      title: "Usage des outils (compté sur ce PC seulement)",
      hint: "Rien n'est envoyé. Copiez les chiffres si vous voulez les partager, dans un ticket par exemple.",
      copy: "Copier",
      copied: "Copié : collez-le où vous voulez le partager.",
    },
  });
  assert.ok(Object.isFrozen(USAGE_TEXT) && Object.isFrozen(USAGE_TEXT.en) && Object.isFrozen(USAGE_TEXT.fr));
});

test("days are UTC dates and bad times give nothing", () => {
  assert.equal(dayOf(DAY1), "2026-12-14");
  assert.equal(dayOf(DAY2), "2026-12-15");
  assert.equal(dayOf(0), "1970-01-01");
  assert.equal(dayOf(Number.NaN), "");
  assert.equal(dayOf("x"), "");
});

test("stored counts are cleaned before use", () => {
  assert.deepEqual(cleanUsage(null), {});
  assert.deepEqual(cleanUsage("m01"), {});
  assert.deepEqual(cleanUsage(undefined), {});
  assert.deepEqual(
    cleanUsage({
      m01: { uses: 3, first: "2026-12-01", last: "2026-12-02" },
      m02: { uses: 0, first: "2026-12-01", last: "2026-12-01" },
      m03: { uses: -2 },
      m04: { uses: 1.5 },
      m05: { uses: "4", first: "yesterday", last: 7 },
      m06: { uses: MAX_USES + 5, first: "2026-12-01x", last: "x2026-12-01" },
      m99: { uses: 9 },
      m07: null,
    }),
    {
      m01: { uses: 3, first: "2026-12-01", last: "2026-12-02" },
      m05: { uses: 4, first: "", last: "" },
      m06: { uses: MAX_USES, first: "", last: "" },
    },
  );
});

test("a use is counted with its first and last day", () => {
  const one = recordUse(undefined, "m05", DAY1);
  assert.deepEqual(one, { m05: { uses: 1, first: "2026-12-14", last: "2026-12-14" } });
  const two = recordUse(one, "m05", DAY2);
  assert.deepEqual(two, { m05: { uses: 2, first: "2026-12-14", last: "2026-12-15" } });
  assert.deepEqual(one.m05.uses, 1, "the stored object is not changed");
  // A count with no first day gets today's.
  assert.deepEqual(recordUse({ m02: { uses: 4 } }, "m02", DAY2), { m02: { uses: 5, first: "2026-12-15", last: "2026-12-15" } });
  assert.deepEqual(recordUse(two, "m42", DAY2), two, "unknown tools change nothing");
  assert.deepEqual(recordUse(two, "command-bar", DAY2), two);
  assert.equal(recordUse({ m01: { uses: MAX_USES } }, "m01", DAY1).m01.uses, MAX_USES, "capped");
});

test("rows list every tool, the most used first", () => {
  const stored = { m11: { uses: 8, first: "2026-12-01", last: "2026-12-15" }, m05: { uses: 12, first: "2026-12-02", last: "2026-12-14" }, m03: { uses: 8, first: "", last: "" } };
  const rows = usageRows(stored);
  assert.equal(rows.length, 15);
  assert.deepEqual(rows.slice(0, 4), [
    { slot: "m05", uses: 12, first: "2026-12-02", last: "2026-12-14" },
    { slot: "m03", uses: 8, first: "", last: "" },
    { slot: "m11", uses: 8, first: "2026-12-01", last: "2026-12-15" },
    { slot: "m01", uses: 0, first: "", last: "" },
  ]);
  assert.deepEqual(rows.slice(3).map((r) => r.slot), ["m01", "m02", "m04", "m06", "m07", "m08", "m09", "m10", "m12", "m13", "m14", "m15"]);
  assert.deepEqual(usageRows(null).map((r) => r.slot), TOOL_SLOTS);
});

test("the summary names the top three and counts the unused tools", () => {
  const stored = { m11: { uses: 8 }, m05: { uses: 12 }, m03: { uses: 2 }, m09: { uses: 1 } };
  assert.equal(usageSummary(stored), "m05 ×12, m11 ×8, m03 ×2 · 11 never used");
  assert.equal(usageSummary(stored, "fr"), "m05 ×12, m11 ×8, m03 ×2 · 11 jamais utilisés");
  assert.equal(usageSummary({}, "en"), "No tool used yet.");
  assert.equal(usageSummary({}, "fr"), "Aucun outil utilisé pour l'instant.");
  const allButOne = Object.fromEntries(TOOL_SLOTS.slice(1).map((s) => [s, { uses: 1 }]));
  assert.equal(usageSummary(allButOne, "fr"), "m02 ×1, m03 ×1, m04 ×1 · 1 jamais utilisé");
  assert.equal(usageSummary(allButOne), "m02 ×1, m03 ×1, m04 ×1 · 1 never used");
  const all = Object.fromEntries(TOOL_SLOTS.map((s) => [s, { uses: 1 }]));
  assert.equal(usageSummary(all, "fr"), "m01 ×1, m02 ×1, m03 ×1 · 0 jamais utilisé");
});

test("the text to share says what it is and lists every count", () => {
  const stored = { m05: { uses: 12, first: "2026-12-02", last: "2026-12-14" }, m11: { uses: 3 } };
  assert.equal(
    shareText(stored, "0.13.0"),
    [
      "OxideFox 0.13.0 tool use, counted on this PC (nothing is sent automatically):",
      "m05: 12 (since 2026-12-02, last 2026-12-14)",
      "m11: 3 (since ?, last ?)",
      "never used: m01, m02, m03, m04, m06, m07, m08, m09, m10, m12, m13, m14, m15",
    ].join("\n"),
  );
  assert.equal(shareText({}), `OxideFox ? tool use, counted on this PC (nothing is sent automatically):\nnever used: ${TOOL_SLOTS.join(", ")}`);
  const all = Object.fromEntries(TOOL_SLOTS.map((s) => [s, { uses: 1, first: "2026-12-01", last: "2026-12-01" }]));
  assert.match(shareText(all, "1"), /\nnever used: none$/);
});

test("the background page counts each command and Settings shows the counts", () => {
  const background = readFileSync(new URL("../src/hud/background.mjs", import.meta.url), "utf8");
  assert.match(background, /recordUse\(/);
  assert.match(background, /countUse\(plan\.slot\)/);
  const settings = readFileSync(new URL("../pages/settings.mjs", import.meta.url), "utf8");
  assert.match(settings, /usageSummary\(/);
  assert.match(settings, /shareText\(/);
});
