import test from "node:test";
import assert from "node:assert/strict";

import { parseBench, memoryVerdict, MEMORY_BUDGET } from "../../scripts/memory-gate.mjs";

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
});

test("over budget fails, not measured is only reported", () => {
  const rows = memoryVerdict(parseBench(LOG));
  assert.deepEqual(rows.map((r) => [r.label, r.state]), [["saver+ublock 6 sites", "ok"], ["extreme+ublock 6 sites", "over"], ["saver 6 sites", "missing"], ["saver+ublock 20 sites", "ok"]]);
  // About 30 % above what CI measured (Dec. 2026), so day-to-day site
  // changes do not trip it.
  const measured = { "saver+ublock 6 sites": 1250, "extreme+ublock 6 sites": 1234, "saver 6 sites": 1418, "saver+ublock 20 sites": 2357 };
  for (const [label, mb] of Object.entries(MEMORY_BUDGET)) {
    const margin = mb / measured[label];
    assert.ok(margin >= 1.25 && margin <= 1.35, `${label}: ${margin.toFixed(2)}`);
  }
});
