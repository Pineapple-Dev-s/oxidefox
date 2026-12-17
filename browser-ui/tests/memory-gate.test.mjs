import test from "node:test";
import assert from "node:assert/strict";

import { parseBench, memoryVerdict, MEMORY_BUDGET, slowestStartup, STARTUP_BUDGET_S, otherBrowsers } from "../../scripts/memory-gate.mjs";

const LOG = `browser-e2e: memory-bench saver+ublock start-up: HUD connected after 3.1 s, idle {"processes":7,"pssMb":420,"rssMb":900}
browser-e2e: memory-bench saver+ublock 6 sites {"processes":12,"pssMb":1281,"rssMb":2400}
browser-e2e: memory-bench saver+ublock after heap-minimize, all awake {"processes":12,"pssMb":1100,"rssMb":2200}
browser-e2e: memory-bench extreme+ublock 6 sites {"processes":9,"pssMb":1702,"rssMb":2300}
browser-e2e: memory-bench saver+ublock 20 sites {"processes":20,"pssMb":2281,"rssMb":4100}
browser-e2e: memory-bench Chrome 6 sites (6 tabs) {"processes":14,"pssMb":1184,"rssMb":3000}
browser-e2e: memory-bench saver+ublock 6 sites {"processes":12,"pssMb":999,"rssMb":2400}
garbage memory-bench saver 6 sites {"pssMb":`;

test("bench lines: the first all-awake figure of each configuration", () => {
  assert.deepEqual(parseBench(LOG), { "saver+ublock 6 sites": 1281, "extreme+ublock 6 sites": 1702, "saver+ublock 20 sites": 2281 });
  // Windows: the private working set, under its own key (never against a Linux PSS).
  const windows = 'browser-e2e: memory-bench saver+ublock 6 sites {"processes":9,"privateMb":1020,"workingSetMb":1500,"commitMb":1300}';
  assert.deepEqual(parseBench(windows), { "saver+ublock 6 sites (Windows)": 1020 });
});

test("other browsers: each next to OxideFox on as many sites; flagged figures left out", () => {
  const log = `${LOG}
browser-e2e: memory-bench Edge 6 sites (7 tabs) {"processes":40,"pssMb":1100,"rssMb":4000}
browser-e2e: memory-bench Firefox 6 sites (stock profile) {"processes":12,"pssMb":1300,"rssMb":2600}
browser-e2e: memory-bench Firefox 20 sites (stock profile) {"processes":22,"pssMb":2500,"rssMb":5000}
browser-e2e: memory-bench Brave 6 sites (7 tabs) {"processes":2,"pssMb":290,"rssMb":800}
browser-e2e: memory-bench Brave: only 2 processes for 7 tabs; its renderers are probably not all counted, do not compare this figure
browser-e2e: memory-bench Chrome 6 sites (6 tabs) {"processes":14,"pssMb":9999,"rssMb":3000}`;
  assert.deepEqual(otherBrowsers(log), [
    { name: "Chrome", sites: 6, pssMb: 1184, oxidefoxMb: 1281 },
    { name: "Edge", sites: 6, pssMb: 1100, oxidefoxMb: 1281 },
    { name: "Firefox", sites: 6, pssMb: 1300, oxidefoxMb: 1281 },
    { name: "Firefox", sites: 20, pssMb: 2500, oxidefoxMb: 2281 },
  ]);
  assert.deepEqual(otherBrowsers("nothing here"), []);
  // OxideFox not measured on that many sites: shown as unknown.
  assert.equal(otherBrowsers('browser-e2e: memory-bench Edge 9 sites (9 tabs) {"pssMb":1}')[0].oxidefoxMb, null);
});

test("over budget fails, not measured is only reported", () => {
  const rows = memoryVerdict(parseBench(LOG));
  assert.deepEqual(rows.map((r) => [r.label, r.state]), [["saver+ublock 6 sites", "ok"], ["extreme+ublock 6 sites", "over"], ["saver 6 sites", "missing"], ["saver+ublock 20 sites", "ok"]]);
  // About 30 % above what CI measured (Dec. 2026, after the memory lab),
  // so day-to-day site changes do not trip it.
  const measured = { "saver+ublock 6 sites": 1006, "extreme+ublock 6 sites": 961, "saver 6 sites": 1066, "saver+ublock 20 sites": 2210 };
  for (const [label, mb] of Object.entries(MEMORY_BUDGET)) {
    const margin = mb / measured[label];
    assert.ok(margin >= 1.25 && margin <= 1.35, `${label}: ${margin.toFixed(2)}`);
  }
});

test("start-up: the slowest launch is budgeted, and the real gate fails past it", async () => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { writeFileSync, mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const gate = fileURLToPath(new URL("../../scripts/memory-gate.mjs", import.meta.url));
  assert.equal(slowestStartup(LOG), 3.1);
  assert.equal(slowestStartup(`${LOG}\nbrowser-e2e: memory-bench saver start-up: HUD connected after 4.25 s, idle {}`), 4.25);
  assert.equal(slowestStartup("nothing"), null);
  assert.equal(STARTUP_BUDGET_S, 10, "five times the 2 s CI measured in December 2026");
  const dir = mkdtempSync(join(tmpdir(), "gate-"));
  const fine = "browser-e2e: memory-bench saver+ublock start-up: HUD connected after 2.0 s, idle {}\n";
  writeFileSync(join(dir, "ok.log"), fine);
  assert.match(execFileSync(process.execPath, [gate, join(dir, "ok.log")], { encoding: "utf8" }), /\| start-up \(HUD ready\), slowest launch \| 2 s \| 10 s \| ✓ \|/);
  writeFileSync(join(dir, "slow.log"), fine.replace("2.0 s", "14.5 s"));
  const slow = spawnSync(process.execPath, [gate, join(dir, "slow.log")], { encoding: "utf8" });
  assert.equal(slow.status, 1);
  assert.match(slow.stdout, /::error title=Start-up budget::the HUD was ready after 14.5 s, budget 10 s/);
});
