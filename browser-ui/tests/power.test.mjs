import { test } from "node:test";
import assert from "node:assert/strict";
import { BATTERY_KEY, BATTERY_SLEEP_MINUTES, POWER_CHECK_MS, batteryMode, onBatteryPower, batteryPlan } from "../src/hud/power-model.mjs";
import { createBackground } from "../src/hud/background.mjs";

const MIN = 60_000;

test("battery mode: off by default, and only an actual battery state changes anything", () => {
  assert.equal(batteryMode(undefined), "off");
  assert.equal(batteryMode("on"), "on");
  assert.equal(batteryMode(true), "off", "only the stored word");
  assert.equal(onBatteryPower(null), false);
  assert.equal(onBatteryPower({ known: false, onBattery: true }), false, "unknown is not battery");
  assert.equal(onBatteryPower({ known: true, onBattery: true }), true);
  assert.equal(onBatteryPower({ known: true, onBattery: false, saver: true }), true, "Windows' Battery saver");
  const battery = { known: true, onBattery: true, percent: 40 };
  assert.deepEqual(batteryPlan(battery, "off", 0), { sleepMinutes: 0, pauseWatches: false, saving: false });
  assert.deepEqual(batteryPlan({ known: true, onBattery: false }, "on", 30), { sleepMinutes: 30, pauseWatches: false, saving: false });
  assert.deepEqual(batteryPlan(battery, "on", 0), { sleepMinutes: BATTERY_SLEEP_MINUTES, pauseWatches: true, saving: true });
  assert.equal(batteryPlan(battery, "on", 60).sleepMinutes, 15, "a longer own delay is shortened");
  assert.equal(batteryPlan(battery, "on", 10).sleepMinutes, 10, "a shorter own delay is kept");
});

test("on battery, idle background tabs sleep after 15 minutes and watches wait; back on the mains, nothing sleeps", async () => {
  const now = 10_000_000;
  const store = { [BATTERY_KEY]: "on", "oxidefox:watches": [{ url: "https://w.example/", checked: 0, fingerprint: "a" }] };
  let power = { known: true, onBattery: true, percent: 35, saver: false };
  const discarded = [];
  const intervals = [];
  const fetched = [];
  const browser = {
    runtime: { getURL: (p) => p, getManifest: () => ({ version: "0.11.0" }) },
    storage: { local: { get: async (k) => (typeof k === "string" ? { [k]: store[k] } : {}), set: async (o) => Object.assign(store, o) }, onChanged: { addListener() {} } },
    tabs: {
      query: async () => [
        { id: 1, url: "https://a.example/", lastAccessed: now - 20 * MIN },
        { id: 2, url: "https://b.example/", lastAccessed: now - 5 * MIN },
      ],
      discard: async (ids) => discarded.push(...ids),
      executeScript: async () => [false],
    },
  };
  const timers = { setInterval: (f, ms) => intervals.push({ f, ms }), setTimeout: () => 0, clearTimeout() {} };
  const fetchImpl = async (url) => (fetched.push(url), { ok: true, status: 200, text: async () => "page" });
  const bg = createBackground(browser, { timers, now: () => now, fetch: fetchImpl, WebSocketImpl: class { close() {} } });
  const asked = [];
  bg.daemon.call = async (method) => (asked.push(method), { result: power, via: "daemon" });
  assert.equal(await bg.loadBatteryMode(), "on");
  assert.deepEqual(asked, ["browser.power.get"]);
  assert.ok(intervals.some((i) => i.ms === POWER_CHECK_MS), "the power state is checked every 2 minutes");
  assert.ok(intervals.some((i) => i.ms !== POWER_CHECK_MS), "the tab-sleep check started although tab_sleep is off");
  assert.deepEqual(await bg.sleepTabs(), [1], "20 minutes idle sleeps, 5 minutes does not");
  assert.deepEqual(await bg.checkWatches(), [], "watches wait");
  assert.equal(fetched.length, 0, "no watch fetched on battery");
  power = { known: true, onBattery: false, percent: 36, saver: false };
  await bg.checkPower();
  discarded.length = 0;
  assert.deepEqual(await bg.sleepTabs(), [], "on the mains, the user's own setting (off) applies");
  // No launcher: unknown, nothing changes.
  bg.daemon.call = async () => Promise.reject(new Error("offline"));
  assert.deepEqual(await bg.checkPower(), { sleepMinutes: 0, pauseWatches: false, saving: false });
});
