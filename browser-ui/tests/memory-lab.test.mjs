import { test } from "node:test";
import assert from "node:assert/strict";
import { median, parseLab, summarize } from "../../scripts/memory-lab.mjs";

const LOG = [
  'browser-e2e: memory-bench saver+ublock [run 1] start-up: HUD connected after 2.1 s, idle {"processes":6,"pssMb":1062,"rssMb":1500}',
  'browser-e2e: memory-bench saver+ublock [run 1] 6 sites {"processes":13,"pssMb":1358,"rssMb":2000}',
  "browser-e2e: memory-bench Brave is Brave/1.80",
  'browser-e2e: memory-bench Brave 6 sites (6 tabs) {"processes":24,"pssMb":771,"rssMb":2500}',
  'browser-e2e: memory-bench extreme+ublock(standard lists) 6 sites {"processes":9,"pssMb":1200,"rssMb":2000}',
  'browser-e2e: memory-bench Brave 6 sites (6 tabs) {"processes":24,"pssMb":800,"rssMb":2500}',
  'browser-e2e: memory-bench Brave 6 sites (6 tabs) {"processes":0,"pssMb":0,"rssMb":0}',
  'browser-e2e: memory-bench saver+ublock [warm-up 1] 6 sites {"processes":13,"pssMb":3000,"rssMb":2000}',
  'browser-e2e: memory-bench Brave [warm-up 1] 6 sites (6 tabs) {"processes":24,"pssMb":3000,"rssMb":2500}',
].join("\n");

test("median of odd, even and empty lists", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 5]), 3);
  assert.equal(median([]), null);
});

test("lab logs split OxideFox and Brave, skip empty figures", () => {
  const lab = parseLab(LOG);
  assert.deepEqual(lab.oxidefox, [1358, 1200]);
  assert.deepEqual(lab.brave, [771, 800]);
  assert.deepEqual(lab.idle, [1062]);
  assert.deepEqual(lab.processes, [13, 9]);
});

test("the summary gives the medians and the ratio", () => {
  const [ox, brave] = summarize(LOG, "lever");
  assert.match(ox, /^lever: OxideFox 1279 MB/);
  assert.match(brave, /OxideFox\/Brave 1\.63$/);
  assert.match(brave, /tabs 6, 6\)/);
  assert.match(summarize("", "none")[1], /n\/a$/);
  assert.equal(summarize(LOG, "lever").length, 2);
  const stopped = summarize(`${LOG}\nbrowser-e2e: memory-bench saver [run 2] uBlock background stopped after 30 s\nbrowser-e2e: memory-bench saver [warm-up 1] uBlock background stopped after 30 s`, "lever");
  assert.match(stopped[2], /not running in 1 measured run/);
  const settled = summarize(`${LOG}\nbrowser-e2e: memory-bench saver+ublock [run 1] 6 sites, settled 45 s later {"processes":13,"pssMb":900}\nbrowser-e2e: memory-bench Brave [run 1] 6 sites, settled 45 s later {"processes":24,"pssMb":800}`, "lever");
  assert.equal(settled[2], "settled: OxideFox 900 MB, Brave 800 MB; OxideFox/Brave 1.13");
  assert.deepEqual(parseLab(LOG).oxidefox, [1358, 1200]);
});
