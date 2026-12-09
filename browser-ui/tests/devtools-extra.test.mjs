import { test } from "node:test";
import assert from "node:assert/strict";
import { editorUrl } from "../src/hud/tools-model.mjs";
import { A11Y_AUDIT, A11Y_PROBE, a11ySummary } from "../src/hud/a11y-model.mjs";

test("editorUrl opens GitHub in github.dev and GitLab in its Web IDE", () => {
  assert.equal(editorUrl("https://github.com/Pineapple-Dev-s/oxidefox"), "https://github.dev/Pineapple-Dev-s/oxidefox");
  assert.equal(editorUrl("https://github.com/o/r/blob/main/src/lib.rs"), "https://github.dev/o/r/blob/main/src/lib.rs");
  assert.equal(editorUrl("https://github.com/o/r/pull/12"), "https://github.dev/o/r/pull/12");
  assert.equal(editorUrl("https://gitlab.com/g/sub/p/-/blob/dev/a/b.js"), "https://gitlab.com/-/ide/project/g/sub/p/edit/dev/-/a/b.js");
  assert.equal(editorUrl("https://gitlab.com/g/p"), "https://gitlab.com/-/ide/project/g/p/edit");
  for (const bad of ["https://github.com/settings/profile", "https://github.com/", "http://github.com/o/r", "https://example.com/o/r", "not a url"]) {
    assert.equal(editorUrl(bad), null, bad);
  }
});

test("the accessibility audit is one shared script and its summary counts rules", () => {
  assert.ok(A11Y_PROBE.startsWith("(() => {") && A11Y_PROBE.includes(A11Y_AUDIT));
  assert.doesNotThrow(() => new Function(A11Y_AUDIT)); // valid function body
  const s = a11ySummary(["name #go", "name button.x", "image-alt img", "aria-role(foo) div", "html-lang"], "en");
  assert.deepEqual(s.counts, { name: 2, "image-alt": 1, "aria-role": 1, "html-lang": 1 });
  assert.equal(s.total, 5);
  assert.match(s.line, /^5 problems: 2 controls without a name, /);
  assert.match(a11ySummary(Array(30).fill("name a"), "fr").line, /^30\+ problèmes: 30 commandes sans nom\.$/);
  assert.match(a11ySummary([], "fr").line, /^Aucun problème/);
  assert.equal(a11ySummary(null).total, 0);
});
