import { test } from "node:test";
import assert from "node:assert/strict";
import { shortFrame, isJsFrame, threadHotspots, hotspotLine } from "../../scripts/gecko-profile.mjs";

test("frames are shortened: JS to function and file, labels kept, addresses dropped", () => {
  assert.equal(shortFrame("collect (resource:///modules/sessionstore/SessionStore.sys.mjs:120:7)"), "collect (SessionStore.sys.mjs:120)");
  assert.equal(shortFrame("onAlarm (moz-extension://1234-abcd/src/hud/background.mjs:42:3)"), "onAlarm (background.mjs:42)");
  assert.equal(shortFrame("nsRefreshDriver::Tick"), "nsRefreshDriver::Tick");
  assert.equal(shortFrame("0x7ffb12345678"), null);
  assert.equal(shortFrame(""), null);
  assert.equal(shortFrame(" (resource://gre/modules/X.sys.mjs:1:1)").startsWith("(anonymous)"), true);
  assert.ok(shortFrame("x".repeat(100)).length <= 70);
  assert.equal(isJsFrame("f (resource:///modules/A.sys.mjs:1:2)"), true);
  assert.equal(isJsFrame("f (https://example.org/a.js:1:2)"), true);
  assert.equal(isJsFrame("nsTimerImpl::Fire"), false);
  assert.equal(isJsFrame("Paint (layout)"), false);
});

// A thread: frames 0 "Timer::Fire", 1 JS "save", 2 address, 3 "PresShell::Paint".
// Stacks: 0 = [Timer], 1 = [Timer, save], 2 = [Timer, save, 0x…], 3 = [Paint].
const thread = (cpu) => ({
  stringTable: ["Timer::Fire", "save (resource:///modules/SessionStore.sys.mjs:10:1)", "0xdeadbeef", "PresShell::Paint"],
  frameTable: { schema: { location: 0, category: 1 }, data: [[0, 1], [1, 1], [2, 1], [3, 1]] },
  stackTable: { schema: { prefix: 0, frame: 1 }, data: [[null, 0], [0, 1], [1, 2], [null, 3]] },
  samples: {
    schema: cpu ? { stack: 0, time: 1, threadCPUDelta: 2 } : { stack: 0, time: 1 },
    data: cpu
      ? [
          [2, 0, 30],
          [1, 1, 30],
          [3, 2, 40],
          [0, 3, 0],
          [null, 4, 99],
        ]
      : [
          [2, 0],
          [3, 1],
          [null, 2],
        ],
  },
});

test("CPU goes to the innermost named frame and the innermost JS function, weighted by CPU", () => {
  const spots = threadHotspots(thread(true));
  assert.equal(spots.samples, 3, "asleep (0 CPU) and empty samples are left out");
  assert.equal(spots.weight, 100);
  assert.deepEqual(spots.self, [
    ["save (SessionStore.sys.mjs:10)", 60],
    ["PresShell::Paint", 40],
  ]);
  assert.deepEqual(spots.js, [
    ["save (SessionStore.sys.mjs:10)", 60],
    ["(no JS)", 40],
  ]);
  assert.match(hotspotLine("main", spots), /^main \(3 busy samples\) self: save \(SessionStore\.sys\.mjs:10\) 60% · PresShell::Paint 40% \| js: /);
});

test("without CPU deltas every sample counts once; the top is capped", () => {
  const spots = threadHotspots(thread(false), 1);
  assert.equal(spots.samples, 2);
  assert.equal(spots.self.length, 1);
  assert.equal(spots.self[0][1], 50);
  assert.deepEqual(threadHotspots({}), { samples: 0, weight: 0, self: [], js: [] });
  assert.deepEqual(threadHotspots(null).self, []);
});
