import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { MAX_CHANGES, MAX_PREVIEW, JSON_DIFF_STRINGS, parseJson, pathString, kindOf, diffJson, preview, countKinds, report } from "../src/hud/json-diff-model.mjs";
import { createBackground } from "../src/hud/background.mjs";
import { translate } from "../src/hud/hud-i18n.mjs";

test("parsing says where the JSON breaks", () => {
  assert.deepEqual(parseJson(' {"a": [1, 2]} '), { ok: true, value: { a: [1, 2] } });
  assert.deepEqual(parseJson("null"), { ok: true, value: null });
  assert.deepEqual(parseJson("  \n "), { ok: false, empty: true, error: "empty" });
  assert.deepEqual(parseJson(undefined), { ok: false, empty: true, error: "empty" });
  assert.equal(parseJson('{"b": ]}').ok, false);
  const original = JSON.parse;
  // Engines that give a position: the line and column are counted here.
  JSON.parse = () => {
    throw new SyntaxError("Unexpected token ] in JSON at position 19");
  };
  try {
    const broken = parseJson('{\n  "a": 1,\n  "b": ]\n}');
    assert.equal(broken.ok, false);
    assert.equal(broken.line, 3);
    assert.equal(broken.column, 8);
    assert.deepEqual(parseJson("]   "), { ok: false, error: "Unexpected token ] in JSON at position 19", line: 1, column: 5 });
  } finally {
    JSON.parse = original;
  }
  // Firefox's messages give the line and column themselves.
  JSON.parse = () => {
    throw new SyntaxError("JSON.parse: unexpected character at line 7 column 3 of the JSON data");
  };
  try {
    assert.deepEqual(parseJson("x"), { ok: false, error: "JSON.parse: unexpected character at line 7 column 3 of the JSON data", line: 7, column: 3 });
    JSON.parse = () => {
      throw new SyntaxError("odd");
    };
    assert.deepEqual(parseJson("x"), { ok: false, error: "odd" });
  } finally {
    JSON.parse = original;
  }
});

test("paths and kinds", () => {
  assert.equal(pathString([]), "$");
  assert.equal(pathString(["users", 2, "name"]), "$.users[2].name");
  assert.equal(pathString(["two words", "_ok", "$x", "9lives"]), '$["two words"]._ok.$x["9lives"]');
  assert.equal(pathString(["list", { id: 7 }, "x"]), "$.list[id=7].x");
  assert.equal(pathString([{ id: "a" }]), '$[id="a"]');
  assert.deepEqual([null, [], {}, "s", 1, true].map(kindOf), ["null", "array", "object", "string", "number", "boolean"]);
});

test("objects: added, removed and changed keys, deep", () => {
  const before = { name: "Ada", age: 36, tags: ["a", "b"], deep: { x: 1, y: { z: true } }, gone: 1, same: [1, { a: 2 }] };
  const after = { name: "Ada L.", age: 36, tags: ["a", "c", "d"], deep: { x: 1, y: { z: false } }, extra: null, same: [1, { a: 2 }] };
  const { changes, total } = diffJson(before, after);
  assert.equal(total, 6);
  assert.deepEqual(changes, [
    { path: "$.name", kind: "changed", before: "Ada", after: "Ada L." },
    { path: "$.tags[1]", kind: "changed", before: "b", after: "c" },
    { path: "$.tags[2]", kind: "added", after: "d" },
    { path: "$.deep.y.z", kind: "changed", before: true, after: false },
    { path: "$.gone", kind: "removed", before: 1 },
    { path: "$.extra", kind: "added", after: null },
  ]);
  assert.deepEqual(diffJson({ a: [1, 2, 3] }, { a: [1] }).changes.map((c) => [c.path, c.kind]), [["$.a[1]", "removed"], ["$.a[2]", "removed"]]);
  assert.deepEqual(diffJson({ a: 1 }, { a: 1 }), { changes: [], total: 0 });
  assert.deepEqual(diffJson(1, "1").changes, [{ path: "$", kind: "changed", before: 1, after: "1" }]);
  assert.deepEqual(diffJson({ a: [] }, { a: {} }).changes, [{ path: "$.a", kind: "changed", before: [], after: {} }]);
  assert.deepEqual(diffJson(null, {}).changes.length, 1);
  assert.deepEqual(diffJson(0, -0).changes.length, 1, "Object.is: JSON can say -0");
  // A key named like a prototype property is an ordinary key.
  assert.deepEqual(diffJson({}, JSON.parse('{"toString": 1}')).changes, [{ path: "$.toString", kind: "added", after: 1 }]);
});

test("lists of objects with ids are matched by id; others by index", () => {
  const before = { users: [{ id: 1, name: "Ada" }, { id: 2, name: "Grace" }, { id: 3, name: "Alan" }] };
  const after = { users: [{ id: 3, name: "Alan" }, { id: 1, name: "Ada King" }, { id: 4, name: "Edsger" }] };
  assert.deepEqual(diffJson(before, after).changes, [
    { path: "$.users[id=1].name", kind: "changed", before: "Ada", after: "Ada King" },
    { path: "$.users[id=2]", kind: "removed", before: { id: 2, name: "Grace" } },
    { path: "$.users[id=4]", kind: "added", after: { id: 4, name: "Edsger" } },
  ]);
  // Duplicate ids, a missing id or an object id: by index.
  assert.equal(diffJson([{ id: 1 }, { id: 1 }], [{ id: 1, x: 1 }, { id: 1 }]).changes[0].path, "$[0].x");
  assert.equal(diffJson([{ id: 1 }, { name: 2 }], [{ name: 2 }, { id: 1 }]).changes[0].path, "$[0].id");
  assert.equal(diffJson([{ id: {} }], [{ id: {}, x: 1 }]).changes[0].path, "$[0].x");
  assert.equal(diffJson([{ id: "a" }], [{ id: "a", x: 1 }]).changes[0].path, '$[id="a"].x');
  assert.equal(diffJson([1, { id: 1 }], [{ id: 1 }, 1]).changes[0].path, "$[0]");
  assert.deepEqual(diffJson([], [{ id: 1 }]).changes, [{ path: "$[0]", kind: "added", after: { id: 1 } }]);
  assert.deepEqual(diffJson([{ id: 1 }], []).changes, [{ path: "$[0]", kind: "removed", before: { id: 1 } }]);
});

test("a long list of differences is cut, and counted", () => {
  const a = Array.from({ length: MAX_CHANGES + 5 }, (_, i) => i);
  const b = a.map((n) => n + 1);
  const diff = diffJson(a, b);
  assert.equal(diff.changes.length, MAX_CHANGES);
  assert.equal(diff.total, MAX_CHANGES + 5);
  assert.equal(diffJson(a, b, { max: 3 }).changes.length, 3);
  assert.match(report(diffJson(a, b, { max: 2 })), /^~ \$\[0\]: 0 → 1\n~ \$\[1\]: 1 → 2\n… 2003 more$/);
});

test("previews, counts and the report", () => {
  assert.equal(preview("x"), '"x"');
  assert.equal(preview(undefined), "");
  assert.equal(preview({ a: 1 }), '{"a":1}');
  const long = preview("y".repeat(500));
  assert.equal(long.length, MAX_PREVIEW);
  assert.ok(long.endsWith("…"));
  assert.equal(preview("y".repeat(MAX_PREVIEW - 2)).length, MAX_PREVIEW);
  assert.ok(!preview("y".repeat(MAX_PREVIEW - 2)).endsWith("…"));
  const diff = diffJson({ a: 1, b: 2 }, { a: 3, c: [1] });
  assert.deepEqual(countKinds(diff.changes), { added: 1, removed: 1, changed: 1 });
  assert.equal(report(diff), "~ $.a: 1 → 3\n- $.b: 2\n+ $.c: [1]");
  assert.equal(report({ changes: [], total: 0 }), "");
});

test("the page speaks English and French; the command opens it", async () => {
  assert.deepEqual(Object.keys(JSON_DIFF_STRINGS.fr).sort(), Object.keys(JSON_DIFF_STRINGS.en).sort());
  const counts = { added: 1, removed: 0, changed: 2 };
  assert.equal(JSON_DIFF_STRINGS.en.summary(counts, 3), "3 differences: 1 added, 0 removed, 2 changed");
  assert.equal(JSON_DIFF_STRINGS.en.summary({ added: 1, removed: 0, changed: 0 }, 1), "1 difference: 1 added, 0 removed, 0 changed");
  assert.equal(JSON_DIFF_STRINGS.fr.summary(counts, 3), "3 différences : 1 ajout, 0 suppression, 2 modifications");
  assert.equal(JSON_DIFF_STRINGS.fr.summary({ added: 2, removed: 1, changed: 1 }, 4), "4 différences : 2 ajouts, 1 suppression, 1 modification");
  assert.equal(JSON_DIFF_STRINGS.fr.summary({ added: 0, removed: 2, changed: 0 }, 1), "1 différence : 0 ajout, 2 suppressions, 0 modification");
  assert.equal(JSON_DIFF_STRINGS.en.summary({ added: 0, removed: 2, changed: 0 }, 2), "2 differences: 0 added, 2 removed, 0 changed");
  assert.equal(JSON_DIFF_STRINGS.fr.broken(JSON_DIFF_STRINGS.fr.at(3, 8)), "JSON invalide (ligne 3, colonne 8)");
  assert.equal(JSON_DIFF_STRINGS.en.more(4), "4 more not shown");
  const html = await readFile(new URL("../pages/json-diff.html", import.meta.url), "utf8");
  const page = await readFile(new URL("../pages/json-diff.mjs", import.meta.url), "utf8");
  for (const id of [...page.matchAll(/\$\("([a-z-]+)"\)/g)].map((m) => m[1])) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.ok(!/fetch\(|XMLHttpRequest|sendMessage/.test(page), "nothing is sent");
  assert.equal(translate("Compare JSON (differences between two documents)", "fr"), "Comparer du JSON (différences entre deux documents)");
  const opened = [];
  const browser = {
    runtime: { id: "x", getURL: (p) => `moz-extension://u/${p}`, onMessage: { addListener() {} } },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    tabs: { query: async () => [{ id: 1, url: "https://a.test/" }], get: async () => ({ id: 1 }), create: async (o) => (opened.push(o.url), { id: 9 }) },
  };
  const bg = createBackground(browser, { timers: { setTimeout: () => 0, clearTimeout() {} }, fetch: async () => Promise.reject(new Error("x")) });
  assert.deepEqual(await bg.runCommand("json-diff", { tabId: 1 }), { ok: true, command: "json-diff", openedTab: 9 });
  assert.deepEqual(opened, ["moz-extension://u/pages/json-diff.html"]);
});
