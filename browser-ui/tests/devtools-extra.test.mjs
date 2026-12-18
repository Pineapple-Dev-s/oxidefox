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
  assert.ok(A11Y_PROBE.startsWith("(function a11yAudit()") && A11Y_AUDIT === `return ${A11Y_PROBE};`);
  assert.doesNotThrow(() => new Function(A11Y_AUDIT)); // valid function body
  const s = a11ySummary(["name #go", "name button.x", "image-alt img", "aria-role(foo) div", "html-lang"], "en");
  assert.deepEqual(s.counts, { name: 2, "image-alt": 1, "aria-role": 1, "html-lang": 1 });
  assert.equal(s.total, 5);
  assert.match(s.line, /^5 problems: 2 controls without a name, /);
  assert.match(a11ySummary(Array(30).fill("name a"), "fr").line, /^30\+ problèmes: 30 commandes sans nom\.$/);
  assert.match(a11ySummary([], "fr").line, /^Aucun problème/);
  assert.equal(a11ySummary(null).total, 0);
});

test("what a page can read: one honest line from the probe's answer", async () => {
  const { FINGERPRINT_PROBE, fingerprintVerdict } = await import("../src/hud/tools-model.mjs");
  assert.doesNotThrow(() => new Function(`return ${FINGERPRINT_PROBE}`), "valid page script");
  const base = { ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:162.0) Gecko/20100101 Firefox/162.0", languages: ["fr-FR", "fr", "en-US"], timezone: "America/Guadeloupe", screen: [1920, 1080], dpr: 1, cores: 8, gpc: true };
  const protectedRun = fingerprintVerdict({ ...base, canvas: "randomized", webgl: "Mozilla" }, "fr");
  assert.equal(protectedRun.line, "Cette page peut lire: Windows · Firefox 162 · fr-FR, fr, en-US · America/Guadeloupe · 1920×1080 · 8 cœurs. Protégé: dessins (canvas) brouillés à la lecture, carte graphique masquée, Global Privacy Control envoyé.");
  assert.equal(protectedRun.protectedCount, 3);
  const open = fingerprintVerdict({ ...base, gpc: false, canvas: "exact", webgl: "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)" }, "en");
  assert.match(open.line, /Protected: nothing more\. Visible: canvas readable as is, graphics card: ANGLE \(NVIDIA/);
  assert.equal(open.protectedCount, 0);
  assert.match(fingerprintVerdict(null, "en").line, /could not be examined/);
});
