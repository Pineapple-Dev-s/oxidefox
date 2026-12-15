import { test } from "node:test";
import assert from "node:assert/strict";
import { shortFrame, isJsFrame, isWaitFrame, threadHotspots, hotspotLine } from "../../scripts/gecko-profile.mjs";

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
  // Gecko 162's own forms: moz-src, and text after the parenthesis.
  assert.equal(shortFrame("add (moz-src:///browser/components/sessionstore/SessionCookies.sys.mjs:120:7)"), "add (SessionCookies.sys.mjs:120)");
  assert.equal(shortFrame("encodeBlock (moz-extension://3edc5920-898b/js/s14e-serializer.js:1187:13) [1234]"), "encodeBlock (s14e-serializer.js:1187)");
  assert.equal(shortFrame("get userContextId (chrome://browser/content/tabbrowser/tab.mjs:299:20)"), "get userContextId (tab.mjs:299)");
  assert.equal(shortFrame("f (resource://gre/modules/)"), "f (resource://gre/modules/)");
  assert.equal(isJsFrame("add (moz-src:///browser/components/A.sys.mjs:1:2)"), true);
  assert.equal(isJsFrame("encodeBlock (moz-extension://x/js/a.js:1:2) [3]"), true);
  assert.equal(isWaitFrame("nsAppShell::ProcessNextNativeEvent::Wait"), true);
  assert.equal(isWaitFrame("TaskController::GetRunnableForMTTask::Wait"), true);
  assert.equal(isWaitFrame("Wait"), true);
  assert.equal(isWaitFrame("AwaitPromise"), false);
  assert.equal(isWaitFrame("WaitForVsync"), false);
  assert.equal(isWaitFrame(null), false);
});

// A thread: frames 0 "Timer::Fire", 1 JS "save", 2 address, 3 "PresShell::Paint".
// Stacks: 0 = [Timer], 1 = [Timer, save], 2 = [Timer, save, 0x…], 3 = [Paint].
const thread = (cpu) => ({
  stringTable: ["Timer::Fire", "save (resource:///modules/SessionStore.sys.mjs:10:1)", "0xdeadbeef", "PresShell::Paint", "nsAppShell::ProcessNextNativeEvent::Wait"],
  frameTable: { schema: { location: 0, category: 1 }, data: [[0, 1], [1, 1], [2, 1], [3, 1], [4, 1]] },
  stackTable: { schema: { prefix: 0, frame: 1 }, data: [[null, 0], [0, 1], [1, 2], [null, 3], [null, 4]] },
  samples: {
    schema: cpu ? { stack: 0, time: 1, threadCPUDelta: 2 } : { stack: 0, time: 1 },
    data: cpu
      ? [
          [2, 0, 30],
          [1, 1, 30],
          [3, 2, 40],
          [0, 3, 0],
          [null, 4, 99],
          [4, 5, 100],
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
  assert.equal(spots.waiting, 50, "waiting for work is left out, its share told");
  assert.deepEqual(spots.self, [
    ["save (SessionStore.sys.mjs:10)", 60],
    ["PresShell::Paint", 40],
  ]);
  assert.deepEqual(spots.js, [
    ["save (SessionStore.sys.mjs:10)", 60],
    ["(no JS)", 40],
  ]);
  assert.match(hotspotLine("main", spots), /^main \(3 working samples, waits 50% left out\) self: save \(SessionStore\.sys\.mjs:10\) 60% · PresShell::Paint 40% \| js: /);
});

test("without CPU deltas every sample counts once; the top is capped", () => {
  const spots = threadHotspots(thread(false), 1);
  assert.equal(spots.samples, 2);
  assert.equal(spots.self.length, 1);
  assert.equal(spots.self[0][1], 50);
  assert.deepEqual(threadHotspots({}), { samples: 0, weight: 0, waiting: 0, self: [], js: [] });
  assert.deepEqual(threadHotspots(null).self, []);
});
