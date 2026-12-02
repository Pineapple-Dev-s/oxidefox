/**
 * m12 — Anti-Slop X-Ray.
 *
 * A live `/100` UI craft auditor covering WCAG contrast, CLS, tap-target size,
 * and anti-AI-slop visual checks.
 */

/**
 * Score a set of checks into a /100 craft report.
 * @param {{ checks?: object[] }} [params]
 * @returns {object}
 */
function audit(params = {}) {
  const checks = params.checks ?? [
    { rule: "contrast-aa", pass: true, weight: 40 },
    { rule: "tap-target", pass: true, weight: 25 },
    { rule: "cls", pass: true, weight: 20 },
    { rule: "spacing-scale", pass: false, weight: 15 },
  ];
  const totalWeight = checks.reduce((sum, c) => sum + c.weight, 0);
  const earned = checks.reduce((sum, c) => sum + (c.pass ? c.weight : 0), 0);
  const score = Math.round((earned / totalWeight) * 100);
  return {
    score,
    checks: checks.map((c) => ({ rule: c.rule, pass: c.pass, weight: c.weight })),
    severity: score >= 90 ? "pass" : score >= 70 ? "warn" : "fail",
  };
}

export default {
  id: "m12",
  name: "Anti-Slop X-Ray",
  summary: "A live /100 UI craft auditor covering WCAG contrast, CLS, tap targets, and AI slop.",
  keyboardShortcut: "Alt+X",
  targetFiles: [
    "browser-ui/src/capabilities/m12-anti-slop-xray/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m12_anti_slop_xray.rs",
    "docs/specs/m12.md",
  ],

  ping() {
    return { id: this.id, name: this.name, ok: true };
  },

  describe() {
    return {
      id: this.id,
      name: this.name,
      summary: this.summary,
      keyboardShortcut: this.keyboardShortcut,
      targetFiles: this.targetFiles,
    };
  },

  executeSample(params = {}) {
    return audit(params);
  },
};
