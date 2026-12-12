import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AGENT_SHOTS_KEY, AGENT_SHOTS_ON_KEY, AGENT_SHOT_LIMITS, addShot, mayPicture, shotCaption, shotScale, siteOf } from "../src/hud/agent-shots-model.mjs";
import { createBackground } from "../src/hud/background.mjs";
import { TRANSIENT_KEYS, KEY_LABELS } from "../src/hud/data-export-model.mjs";
import { LABELS } from "../src/hud/settings-model.mjs";

const JPEG = "data:image/jpeg;base64,/9j/4AAQ";

test("pictures: small, never private, only the site, newest first and bounded", () => {
  assert.equal(shotScale(1280), 0.375);
  assert.equal(shotScale(480), 1);
  assert.equal(shotScale(320), 1, "never enlarged");
  assert.equal(shotScale(1920), 0.25);
  assert.equal(shotScale(0), 0.375);
  assert.equal(shotScale("x"), 0.375);
  assert.equal(siteOf("https://shop.test/cart?id=9#pay"), "shop.test");
  assert.equal(siteOf("about:blank"), "");
  assert.equal(siteOf("file:///home/me/a.html"), "");
  assert.equal(siteOf("not a url"), "");
  const page = { incognito: false, url: "https://a.test/x" };
  assert.equal(mayPicture(page, true), true);
  assert.equal(mayPicture(page, false), false, "off by default");
  assert.equal(mayPicture(page, "true"), false, "only a real true");
  assert.equal(mayPicture({ ...page, incognito: true }, true), false, "never a private window");
  assert.equal(mayPicture({ incognito: false, url: "about:addons" }, true), false);
  assert.equal(mayPicture(null, true), false);
  const one = addShot([], { time: 5, agent: "claude", url: "https://shop.test/cart?id=9", actions: 3, dataUrl: JPEG });
  assert.deepEqual(one, [{ time: 5, agent: "claude", site: "shop.test", actions: 3, dataUrl: JPEG }]);
  assert.ok(!JSON.stringify(one).includes("cart"), "the address is not kept");
  assert.deepEqual(addShot(one, { time: 6, url: "https://a.test/", dataUrl: "data:image/png;base64,AAAA" }), one, "only JPEG");
  assert.deepEqual(addShot(one, { time: 6, url: "https://a.test/", dataUrl: "javascript:alert(1)" }), one);
  const big = `data:image/jpeg;base64,${"A".repeat(AGENT_SHOT_LIMITS.bytes)}`;
  assert.deepEqual(addShot(one, { time: 6, url: "https://a.test/", dataUrl: big }), one, "too big");
  const exact = `data:image/jpeg;base64,${"A".repeat(AGENT_SHOT_LIMITS.bytes - 23)}`;
  assert.equal(exact.length, AGENT_SHOT_LIMITS.bytes);
  assert.equal(addShot([], { time: 1, url: "https://a.test/", dataUrl: exact }).length, 1, "the limit itself is allowed");
  assert.equal(addShot([], { url: "https://a.test/", dataUrl: JPEG, actions: -2.5, agent: "x".repeat(200) })[0].actions, 0);
  assert.equal(addShot([], { url: "https://a.test/", dataUrl: JPEG, actions: 2.9 })[0].actions, 2);
  assert.equal(addShot([], { url: "https://a.test/", dataUrl: JPEG, agent: "x".repeat(200) })[0].agent.length, 80);
  assert.equal(addShot([], { url: "https://a.test/", dataUrl: JPEG })[0].agent, "agent");
  assert.equal(addShot([], { url: "https://a.test/", dataUrl: JPEG })[0].time, 0);
  assert.deepEqual(addShot("junk", null), []);
  assert.deepEqual(addShot([null, { dataUrl: 4 }, ...one], null), one, "broken entries dropped");
  let many = [];
  for (let i = 0; i < AGENT_SHOT_LIMITS.count + 4; i++) many = addShot(many, { time: i, url: "https://a.test/", dataUrl: JPEG });
  assert.equal(many.length, AGENT_SHOT_LIMITS.count);
  assert.equal(many[0].time, AGENT_SHOT_LIMITS.count + 3);
  let full = many;
  full = addShot(full, { time: 99, url: "https://a.test/", dataUrl: "bad" });
  assert.equal(full.length, AGENT_SHOT_LIMITS.count, "a refused picture still trims");
  assert.equal(addShot([...many, ...many], { dataUrl: "bad" }).length, AGENT_SHOT_LIMITS.count);
  const t = Date.UTC(2026, 11, 2, 10, 0, 0);
  assert.match(shotCaption({ time: t, agent: "claude", site: "shop.test", actions: 3 }, "en"), / · claude · shop\.test · 3 actions$/);
  assert.match(shotCaption({ time: t, agent: "claude", site: "shop.test", actions: 1 }, "en"), / · 1 action$/);
  assert.match(shotCaption({ time: t, agent: "claude", site: "", actions: 2 }, "fr"), / · claude · \? · 2 actions$/);
  assert.match(shotCaption({ time: t, agent: "claude", site: "a.test", actions: 1 }, "fr"), / · 1 action$/);
  assert.match(shotCaption({ time: t, agent: "claude", site: "a.test", actions: 0 }, "fr"), / · 0 action$/);
  assert.match(shotCaption({ time: t, site: "a.test", actions: 0 }, "en"), / · agent · a\.test · 0 actions$/);
  assert.doesNotMatch(shotCaption({ site: "a.test" }, "en"), /Invalid/, "no time: the epoch, not an invalid date");
});

/** A background whose agent acts in tab 7. */
function agentBackground(on, tab) {
  const stored = { [AGENT_SHOTS_ON_KEY]: on };
  const captured = [];
  const browser = {
    runtime: { id: "x", getURL: (p) => p, onMessage: { addListener() {} } },
    storage: { local: { get: async (keys) => Object.fromEntries([keys].flat().map((k) => [k, stored[k]])), set: async (items) => Object.assign(stored, items) } },
    tabs: {
      query: async () => [tab],
      get: async () => tab,
      sendMessage: async () => ({ ok: true, allowed: 2, denied: 0 }),
      captureTab: async (id, options) => (captured.push({ id, ...options }), JPEG),
    },
  };
  const bg = createBackground(browser, { now: () => 1000, timers: { setTimeout: () => 0, clearTimeout() {} }, fetch: async () => Promise.reject(new Error("x")) });
  return { bg, stored, captured };
}

test("after an agent request, the tab is pictured only when the switch is on", async () => {
  const tab = { id: 7, windowId: 1, url: "https://shop.test/cart", width: 1280, incognito: false, status: "complete" };
  const on = agentBackground(true, tab);
  const reply = await on.bg.runAgentJob({ agent: "claude", request: { actions: [{ type: "click" }] } });
  assert.equal(reply.allowed, 2);
  assert.equal(await on.bg.agentShot(), true);
  assert.deepEqual(on.captured, [{ id: 7, format: "jpeg", quality: AGENT_SHOT_LIMITS.quality, scale: 0.375 }]);
  assert.deepEqual(on.stored[AGENT_SHOTS_KEY], [{ time: 1000, agent: "claude", site: "shop.test", actions: 2, dataUrl: JPEG }]);
  const off = agentBackground(undefined, tab);
  await off.bg.runAgentJob({ agent: "claude", request: {} });
  assert.equal(await off.bg.agentShot(), false);
  assert.equal(off.captured.length, 0, "off by default: nothing captured");
  const priv = agentBackground(true, { ...tab, incognito: true });
  await priv.bg.runAgentJob({ agent: "claude", request: {} });
  assert.equal(await priv.bg.agentShot(), false);
  assert.equal(priv.captured.length, 0, "never a private window");
});

test("the settings page shows them, clears them, and they never leave the PC", () => {
  const page = readFileSync(new URL("../pages/settings.mjs", import.meta.url), "utf8");
  assert.match(page, /api\?\.storage\?\.local\?\.remove\?\.\(AGENT_SHOTS_KEY\)/, "Clear removes the pictures");
  assert.match(page, /startsWith\("data:image\/jpeg;base64,"\)/, "only a JPEG picture is shown");
  assert.match(page, /extra\.className = "row-extra"/, "no control inside the title's label");
  assert.ok(TRANSIENT_KEYS.includes(AGENT_SHOTS_KEY), "never exported");
  assert.ok(AGENT_SHOTS_ON_KEY in KEY_LABELS);
  for (const key of ["agentShots", "agentShotsHint", "agentShotsNone"]) for (const lang of ["fr", "en"]) assert.ok(LABELS[lang][key], `${lang}.${key}`);
});
