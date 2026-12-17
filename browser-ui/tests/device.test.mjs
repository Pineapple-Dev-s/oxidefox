import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEVICES, MIN_WINDOW, deviceByKey, deviceUserAgent, deviceViewable, firstWindow, fitWindow, geckoMajor } from "../src/hud/device-model.mjs";
import { PRESETS } from "../src/capabilities/m06-responsive-sync-wall/index.mjs";
import { createBackground } from "../src/hud/background.mjs";
import { MSG, PLAN } from "../src/hud/protocol.mjs";
import { HUD_COMMANDS } from "../src/hud/dev-model.mjs";
import { HUD_FR } from "../src/hud/hud-i18n.mjs";

test("the devices are the m06 wall's phones and tablets", () => {
  assert.equal(DEVICES.length, 7);
  for (const d of DEVICES) assert.deepEqual([d.width, d.height], PRESETS[d.key], d.key);
  assert.deepEqual(DEVICES.map((d) => d.kind), ["phone", "phone", "phone", "phone", "tablet", "tablet", "tablet"]);
  assert.equal(deviceByKey("pixel-8").name, "Pixel 8");
  assert.equal(deviceByKey("laptop"), null, "desktops are not offered");
  assert.equal(deviceByKey(undefined), null);
  assert.ok(Object.isFrozen(DEVICES) && Object.isFrozen(DEVICES[0]));
});

test("identification, window size and pages", () => {
  assert.equal(geckoMajor("Mozilla/5.0 (Windows NT 10.0; rv:162.0) Gecko/20100101 Firefox/162.0"), 162);
  assert.equal(geckoMajor("Chrome"), 128);
  assert.equal(geckoMajor(undefined), 128);
  assert.equal(deviceUserAgent(deviceByKey("pixel-8"), 162), "Mozilla/5.0 (Android 14; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0");
  assert.equal(deviceUserAgent({ kind: "tablet", platform: "android" }, 162.7), "Mozilla/5.0 (Android 14; Tablet; rv:162.0) Gecko/162.0 Firefox/162.0");
  assert.equal(deviceUserAgent({ kind: "phone", platform: "android" }, "x"), "Mozilla/5.0 (Android 14; Mobile; rv:128.0) Gecko/128.0 Firefox/128.0");
  assert.equal(deviceUserAgent({ kind: "phone", platform: "android" }, -3), "Mozilla/5.0 (Android 14; Mobile; rv:1.0) Gecko/1.0 Firefox/1.0");
  assert.match(deviceUserAgent(deviceByKey("iphone-15"), 162), /^Mozilla\/5\.0 \(iPhone; CPU iPhone OS 17_5 like Mac OS X\) .* Mobile\/15E148 Safari\/604\.1$/);
  assert.match(deviceUserAgent(deviceByKey("ipad-air"), 162), /^Mozilla\/5\.0 \(iPad; CPU OS 17_5 like Mac OS X\)/);
  assert.deepEqual(firstWindow({ width: 393, height: 852 }), { width: 409, height: 942 });
  assert.deepEqual(fitWindow({ width: 409, height: 942 }, { width: 401, height: 870 }, { width: 393, height: 852 }), { width: 401, height: 924 });
  assert.deepEqual(fitWindow({ width: 300, height: 300 }, { width: 290, height: 250 }, { width: 50, height: 60 }), { width: MIN_WINDOW, height: MIN_WINDOW });
  assert.deepEqual(fitWindow({ width: 300, height: 300 }, { width: 290, height: 250 }, { width: 190, height: 150 }), { width: 200, height: 200 }, "exactly the minimum");
  assert.deepEqual(fitWindow({ width: "x", height: 300 }, { width: 1, height: 1 }, { width: 1, height: 1 }), { width: MIN_WINDOW, height: 300 });
  assert.equal(deviceViewable("https://a.test/"), true);
  assert.equal(deviceViewable("HTTP://a.test/"), true);
  assert.equal(deviceViewable("about:addons"), false);
  assert.equal(deviceViewable("file:///c:/a.html"), false);
  assert.equal(deviceViewable(null), false);
});

/** A background with a fake window system; the page reports a 401×870 viewport. */
function deviceBackground(source) {
  const calls = { created: [], listeners: [], removed: [], updates: [], navigated: [] };
  let onRemoved = null;
  const browser = {
    runtime: { id: "x", getURL: (p) => p, onMessage: { addListener() {} } },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    windows: {
      create: async (options) => (calls.created.push(options), { id: 9, tabs: [{ id: 90 }] }),
      get: async () => ({ id: 9, width: 409, height: 942 }),
      update: async (id, size) => calls.updates.push([id, size]),
      onRemoved: { addListener: (fn) => (onRemoved = fn) },
    },
    webRequest: {
      onBeforeSendHeaders: {
        addListener: (fn, filter, extra) => calls.listeners.push({ fn, filter, extra }),
        removeListener: (fn) => calls.removed.push(fn),
      },
    },
    tabs: {
      query: async () => [],
      get: async (id) => (id === 3 ? source : { id, status: "complete", url: "https://shop.test/" }),
      update: async (id, props) => calls.navigated.push([id, props.url]),
      executeScript: async () => [{ width: 401, height: 870 }],
      sendMessage: async (id, message) => ({ ok: true, asked: message.action, devices: message.params?.devices }),
    },
  };
  const bg = createBackground(browser, { now: () => 0, timers: { setTimeout: (fn) => (fn(), 0), clearTimeout() {} }, fetch: async () => Promise.reject(new Error("x")) });
  return { bg, calls, removeWindow: (id) => onRemoved?.(id) };
}

test("View as Device opens the page in a fitted window; only that window gets the identification", async () => {
  const { bg, calls, removeWindow } = deviceBackground({ id: 3, url: "https://shop.test/cart", incognito: false });
  const reply = await bg.runCommand("view-as-device", { tabId: 3, params: { device: "iphone-15" } });
  assert.equal(reply.ok, true, JSON.stringify(reply));
  assert.deepEqual(calls.created, [{ url: "about:blank", type: "popup", width: 409, height: 942 }], "opened empty, the listener first");
  assert.equal(calls.listeners.length, 1);
  assert.deepEqual(calls.listeners[0].filter, { urls: ["<all_urls>"], windowId: 9 });
  assert.deepEqual(calls.listeners[0].extra, ["blocking", "requestHeaders"]);
  const headers = calls.listeners[0].fn({ requestHeaders: [{ name: "User-Agent", value: "desktop" }, { name: "Accept", value: "*/*" }] }).requestHeaders;
  assert.match(headers[0].value, /iPhone/);
  assert.deepEqual(headers[1], { name: "Accept", value: "*/*" });
  assert.deepEqual(calls.navigated, [[90, "https://shop.test/cart"]]);
  assert.deepEqual(calls.updates, [[9, { width: 401, height: 924 }]], "fitted to 393 × 852 inside");
  assert.equal(reply.fitted, true);
  assert.equal(reply.hint, "iPhone 15: 393 × 852");
  removeWindow(5);
  assert.equal(calls.removed.length, 0, "another window: nothing removed");
  removeWindow(9);
  assert.deepEqual(calls.removed, [calls.listeners[0].fn], "closing the window removes its listener");
  removeWindow(9);
  assert.equal(calls.removed.length, 1);
});

test("without a device the page asks; private tabs stay private; other pages are refused", async () => {
  const asked = await deviceBackground({ id: 3, url: "https://shop.test/" }).bg.runCommand("view-as-device", { tabId: 3 });
  assert.equal(asked.asked, "device-pick");
  assert.equal(asked.devices.length, 7);
  assert.deepEqual(Object.keys(asked.devices[0]).sort(), ["height", "key", "kind", "name", "width"]);
  const blocked = deviceBackground({ id: 3, url: "about:preferences" });
  const refused = await blocked.bg.runCommand("view-as-device", { tabId: 3, params: { device: "pixel-8" } });
  assert.equal(refused.ok, false);
  assert.equal(blocked.calls.created.length, 0);
  const priv = deviceBackground({ id: 3, url: "https://a.test/", incognito: true });
  await priv.bg.runCommand("view-as-device", { tabId: 3, params: { device: "pixel-8" } });
  assert.equal(priv.calls.created[0].incognito, true);
  assert.match(deviceUserAgent(deviceByKey("pixel-8"), 162), /Android/);
});

test("the command is registered, translated, and the page never names the address", () => {
  assert.ok(MSG.DEVICE_VIEW);
  assert.ok(PLAN["view-as-device"]);
  const command = HUD_COMMANDS.find((c) => c.id === "view-as-device");
  assert.ok(command);
  assert.ok(HUD_FR[command.title]);
  for (const s of ["View as Device", "Phones", "Tablets"]) assert.ok(HUD_FR[s], s);
  const background = readFileSync(new URL("../src/hud/background.mjs", import.meta.url), "utf8");
  assert.match(background, /viewAsDevice\(sender\.tab, String\(message\.device \?\? ""\)\)/, "the sender's own tab");
  const content = readFileSync(new URL("../src/hud/content.mjs", import.meta.url), "utf8");
  assert.match(content, /send\(\{ type: MSG\.DEVICE_VIEW, device: String\(d\.key\) \}\)/);
});
