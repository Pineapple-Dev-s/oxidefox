import test from "node:test";
import assert from "node:assert/strict";

import m12, { audit, cumulativeLayoutShift, extractColors, maxPx, scanPage, severity, watchAudit, reportMarkdown, SAMPLE_INPUT } from "../src/capabilities/m12-anti-slop-xray/index.mjs";
import { EventBus } from "../src/core/event-bus.mjs";

const rule = (out, name) => out.checks.find((c) => c.rule === name);

test("m12 sample matches the documented report", () => {
  const out = m12.executeSample({});
  assert.equal(out.score, 92);
  assert.equal(out.severity, "pass");
  assert.deepEqual(
    out.checks.map((c) => [c.rule, c.weight, c.pass]),
    [["contrast-aa", 35, true], ["tap-target", 20, true], ["cls", 20, true], ["spacing-scale", 15, false], ["slop", 10, false]],
  );
  assert.equal(rule(out, "cls").value, 0.04);
  assert.equal(out.signals[0].signal, "ai-gradient");
  assert.equal(out.audited.skipped, 2, "hidden and off-screen elements are skipped");
});

test("m12 contrast math follows WCAG AA, and AAA under prefers-contrast: more", () => {
  const els = [
    { text: "a", color: "#767676", background: "#ffffff" },
    { text: "b", color: "#777777", background: "#ffffff" },
    { text: "c", color: "#949494", background: "#ffffff", fontSize: 24 },
  ];
  const aa = rule(audit({ elements: els }), "contrast-aa");
  assert.equal(aa.audited, 3);
  assert.equal(aa.failures.length, 1);
  assert.equal(aa.failures[0].detail, "4.48:1 < 4.5:1 (#777777 on #ffffff)");
  const aaa = audit({ elements: els, prefersContrast: "more" });
  assert.equal(aaa.level, "AAA");
  assert.equal(rule(aaa, "contrast-aa").failures.length, 3);
});

test("m12 scoring, neutral score, and severity mapping", () => {
  const clsOnly = audit({ cls: 0.175 });
  assert.equal(clsOnly.score, 50);
  assert.equal(rule(clsOnly, "tap-target").measured, false);
  const none = audit({ elements: [] });
  assert.deepEqual([none.score, none.severity], [50, "warn"]);
  assert.deepEqual([90, 89, 70, 69].map(severity), ["pass", "warn", "warn", "fail"]);
});

test("m12 CLS uses session windows and ignores input-driven shifts", () => {
  const [cls, counted] = cumulativeLayoutShift([
    { value: 0.05, startTime: 0 },
    { value: 0.05, startTime: 900 },
    { value: 0.3, startTime: 1000, hadRecentInput: true },
    { value: 0.02, startTime: 4000 },
  ]);
  assert.ok(Math.abs(cls - 0.1) < 1e-12);
  assert.equal(counted, 3);
});

test("m12 detects slop signals without flagging ordinary copy", () => {
  const card = { tag: "div", radius: 16, boxShadow: "rgba(124, 58, 237, 0.5) 0px 0px 40px 0px" };
  const out = audit({
    elements: [
      { tag: "h2", text: "🚀 Supercharge your workflow" },
      { tag: "h2", text: "✨ Seamless sync" },
      { tag: "section", backgroundImage: "linear-gradient(90deg, #7c3aed, #ec4899)" },
      card, card, card, card, card, card,
    ],
  });
  assert.deepEqual(out.signals.map((s) => s.signal), ["ai-gradient", "generic-copy", "uniform-radius", "emoji-headings", "glow-shadows"]);
  assert.equal(audit({ elements: [{ tag: "p", text: "Leveraged buyouts explained" }] }).signals.length, 0);
  assert.equal(extractColors("linear-gradient(90deg, #7c3aed 0%, rgb(236 72 153) 100%)").length, 2);
  assert.equal(maxPx("rgba(0,0,0,.2) 0px 4px 12.5px -2px"), 12.5);
});

function fakePage() {
  const mk = (tag, style, rect, extra = {}) => ({
    nodeType: 1,
    tagName: tag.toUpperCase(),
    id: "",
    classList: extra.classes ?? [],
    children: [],
    childNodes: extra.text ? [{ nodeType: 3, textContent: extra.text }] : [],
    hidden: false,
    parentElement: null,
    hasAttribute: () => false,
    getAttribute: () => null,
    getBoundingClientRect: () => rect,
    __cs: { backgroundColor: "rgba(0, 0, 0, 0)", backgroundImage: "none", boxShadow: "none", fontWeight: "400", fontSize: "16px", opacity: "1", display: "block", visibility: "visible", ...style },
  });
  const body = mk("body", { backgroundColor: "rgb(255, 255, 255)" }, { left: 0, top: 0, width: 1024, height: 2000 });
  const title = mk("h1", { color: "rgb(20, 20, 20)", fontSize: "40px", fontWeight: "bold", marginBottom: "24px" }, { left: 0, top: 0, width: 600, height: 48 }, { text: "Hello", classes: ["title"] });
  const faint = mk("p", { color: "rgb(200, 200, 200)", paddingTop: "13px" }, { left: 0, top: 60, width: 600, height: 20 }, { text: "Barely visible" });
  const tiny = mk("button", { color: "rgb(0, 0, 0)", backgroundColor: "rgb(240, 240, 240)" }, { left: 0, top: 100, width: 16, height: 16 }, { text: "x" });
  const ghost = mk("div", { display: "none", color: "rgb(255, 255, 255)" }, { left: 0, top: 0, width: 0, height: 0 }, { text: "ghost" });
  for (const el of [title, faint, tiny, ghost]) {
    el.parentElement = body;
    body.children.push(el);
  }
  body.querySelectorAll = () => [title, faint, tiny, ghost];
  const listeners = [];
  const view = {
    innerWidth: 1024,
    innerHeight: 768,
    scrollX: 0,
    scrollY: 0,
    getComputedStyle: (el) => el.__cs,
    matchMedia: () => ({ matches: false }),
    setTimeout: (fn) => {
      listeners.push(fn);
      return listeners.length;
    },
    clearTimeout: () => {},
    MutationObserver: class {
      constructor(cb) {
        view.mutate = cb;
      }
      observe() {}
      disconnect() {}
    },
  };
  return { doc: { body, defaultView: view }, view, timers: listeners, faint };
}

test("m12 scans a live page, skips hidden elements, and re-audits on mutation", () => {
  const { doc, view, timers, faint } = fakePage();
  const params = scanPage(doc, { view });
  assert.equal(params.elements.length, 4);
  assert.equal(params.pageBackground, "rgb(255, 255, 255)");
  assert.equal(params.elements[2].background, "rgb(240, 240, 240)");
  assert.equal(params.elements[3].hidden, true);

  const out = m12.executeSample({ document: doc, view });
  assert.equal(out.audited.skipped, 1);
  assert.equal(rule(out, "contrast-aa").failures.length, 1);
  assert.match(rule(out, "tap-target").failures[0].detail, /^16×16 px/);
  assert.equal(rule(out, "spacing-scale").score, 0.5);
  assert.equal(rule(out, "cls").measured, false, "no PerformanceObserver, no CLS");

  const bus = new EventBus();
  const scores = [];
  bus.on("telemetry:m12", (t) => scores.push(t.score));
  const watcher = watchAudit(doc, { view, bus });
  assert.equal(scores.length, 1);
  faint.__cs.color = "rgb(40, 40, 40)";
  view.mutate([]);
  timers.at(-1)();
  assert.equal(scores.length, 2);
  assert.ok(scores[1] > scores[0], "fixing contrast raises the score");
  watcher.stop();
});

test("the report reads as Markdown: score, a table, what to fix", () => {
  const report = audit(SAMPLE_INPUT);
  const md = reportMarkdown(report, { url: "http://localhost:3000/", date: "2026-12-02" });
  assert.match(md, new RegExp(`^## Anti-slop X-Ray: ${report.score}/100`));
  assert.match(md, /Page: http:\/\/localhost:3000\/ · 2026-12-02/);
  assert.match(md, /\| Check \| Value \| Threshold \| Result \|/);
  assert.equal(md.split("\n").filter((l) => /^\| (?!Check|---)/.test(l)).length, report.checks.length);
  if (report.checks.some((c) => c.pass === false && c.failures.length)) assert.match(md, /### To fix\n\n\*\*/);
  assert.match(reportMarkdown({ score: 1, severity: "fail", checks: [{ rule: "a|b", value: 1, threshold: 2, pass: false, failures: [] }] }), /a\\\|b/);
});

test("password fields without a fitting autocomplete get advice (not scored)", async () => {
  const { passwordAdvice, MAX_PASSWORD_FIELDS } = await import("../src/capabilities/m12-anti-slop-xray/index.mjs");
  const advice = passwordAdvice([
    { selector: "#login", autocomplete: null, hint: "password Mot de passe" },
    { selector: "#ok", autocomplete: "current-password", hint: "password" },
    { selector: "#ok2", autocomplete: "section-a new-password", hint: "" },
    { selector: "#signup", autocomplete: "off", hint: "new_password Créer un mot de passe" },
    { selector: "#confirm", autocomplete: "on", hint: "confirm" },
    { selector: "#otp", autocomplete: "", hint: "otp Verification code" },
    { selector: "#odd", autocomplete: "email", hint: "pwd" },
  ]);
  assert.deepEqual(
    advice.map((a) => [a.selector, a.suggest]),
    [["#login", "current-password"], ["#signup", "new-password"], ["#confirm", "new-password"], ["#otp", "one-time-code"], ["#odd", "current-password"]],
  );
  assert.match(advice[0].problem, /no autocomplete hint/);
  assert.match(advice[1].problem, /autocomplete=off/);
  assert.match(advice[4].problem, /"email" is meant for another kind of field/);
  assert.deepEqual(passwordAdvice(null), []);
  assert.equal(passwordAdvice(Array.from({ length: 80 }, () => ({}))).length, MAX_PASSWORD_FIELDS);
});
