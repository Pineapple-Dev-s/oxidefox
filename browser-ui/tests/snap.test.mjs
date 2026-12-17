import { test } from "node:test";
import assert from "node:assert/strict";
import { SNAP_MAX, tabsToSnap, snapRects, snapArea } from "../src/hud/snap-model.mjs";
import { createBackground } from "../src/hud/background.mjs";
import { translate } from "../src/hud/hud-i18n.mjs";

test("which tabs are snapped: the selected ones, else the current tab and its neighbour", () => {
  const strip = (active, highlighted = []) => [0, 1, 2, 3, 4, 5].map((i) => ({ id: 10 + i, index: i, active: i === active, highlighted: i === active || highlighted.includes(i) }));
  assert.deepEqual(tabsToSnap(strip(1, [4, 2])), [11, 12, 14]);
  assert.deepEqual(tabsToSnap(strip(0, [1, 2, 3, 4, 5])), [10, 11, 12, 13]);
  assert.equal(tabsToSnap(strip(0, [1, 2, 3, 4, 5])).length, SNAP_MAX);
  assert.deepEqual(tabsToSnap(strip(2)), [12, 13]);
  assert.deepEqual(tabsToSnap(strip(1, [4])), [11, 14]);
  assert.deepEqual(tabsToSnap(strip(5)), [14, 15]);
  // Unsorted input comes out in strip order.
  assert.deepEqual(tabsToSnap([{ id: 2, index: 1, active: true }, { id: 1, index: 0 }]), [1, 2]);
  assert.deepEqual(tabsToSnap([{ id: 1, index: 0, active: true, highlighted: true }]), []);
  assert.deepEqual(tabsToSnap([{ id: 1, index: 0 }, { id: 2, index: 1 }]), []);
  assert.deepEqual(tabsToSnap(null), []);
  assert.deepEqual(tabsToSnap([null, { id: 1, index: 0, active: true }, { id: 2, index: 1 }]), [1, 2]);
});

test("Snap layouts cover the area exactly, in whole pixels", () => {
  const area = { left: 10, top: 20, width: 1281, height: 801 };
  assert.deepEqual(snapRects(2, area), [
    { left: 10, top: 20, width: 640, height: 801 },
    { left: 650, top: 20, width: 641, height: 801 },
  ]);
  assert.deepEqual(snapRects(3, area), [
    { left: 10, top: 20, width: 640, height: 801 },
    { left: 650, top: 20, width: 641, height: 400 },
    { left: 650, top: 420, width: 641, height: 401 },
  ]);
  assert.deepEqual(snapRects(4, area), [
    { left: 10, top: 20, width: 640, height: 400 },
    { left: 650, top: 20, width: 641, height: 400 },
    { left: 10, top: 420, width: 640, height: 401 },
    { left: 650, top: 420, width: 641, height: 401 },
  ]);
  assert.deepEqual(snapRects(1, area), [area]);
  assert.deepEqual(snapRects(5, area), []);
  assert.deepEqual(snapRects(0, area), []);
  assert.deepEqual(snapArea({ left: 5.4, top: -7.6, width: 1919.6, height: 1040 }), { left: 5, top: -8, width: 1920, height: 1040 });
  assert.deepEqual(snapArea({ width: 100, height: 50 }), { left: 0, top: 0, width: 400, height: 300 });
  assert.deepEqual(snapArea(null), { left: 0, top: 0, width: 1280, height: 800 });
});

/** Windows that can be created, moved and resized; tabs that move between them. */
function windowsBrowser() {
  const windows = new Map([[1, { id: 1, left: 0, top: 0, width: 1600, height: 900, state: "maximized" }]]);
  const tabs = [
    { id: 10, index: 0, windowId: 1, active: true, highlighted: true },
    { id: 11, index: 1, windowId: 1, highlighted: true },
    { id: 12, index: 2, windowId: 1, highlighted: true },
    { id: 13, index: 3, windowId: 1 },
  ];
  const log = [];
  let next = 2;
  const browser = {
    runtime: { id: "x", getURL: (p) => p, onMessage: { addListener() {} } },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    windows: {
      get: async (id, o) => {
        const w = windows.get(id);
        if (!w) throw new Error("no window");
        return o?.populate ? { ...w, tabs: tabs.filter((t) => t.windowId === id) } : { ...w };
      },
      update: async (id, o) => (log.push(["update", id, o]), Object.assign(windows.get(id), o)),
      create: async (o) => {
        const id = next++;
        windows.set(id, { id, left: o.left, top: o.top, width: o.width, height: o.height, state: "normal" });
        tabs.find((t) => t.id === o.tabId).windowId = id;
        log.push(["create", id, o]);
        return { id };
      },
    },
    tabs: {
      query: async () => [tabs[0]],
      get: async (id) => tabs.find((t) => t.id === id),
      update: async () => {},
      move: async (ids, o) => {
        log.push(["move", ids, o]);
        for (const id of ids) tabs.find((t) => t.id === id).windowId = o.windowId;
        for (const [id] of windows) if (id !== 1 && !tabs.some((t) => t.windowId === id)) windows.delete(id);
      },
    },
  };
  return { browser, windows, tabs, log };
}

test("snapping puts the selected tabs side by side, and running it again puts them back", async () => {
  const { browser, windows, tabs, log } = windowsBrowser();
  const bg = createBackground(browser, { timers: { setTimeout: () => 0, clearTimeout() {} }, fetch: async () => Promise.reject(new Error("x")) });
  const reply = await bg.runCommand("snap-tabs", { tabId: 10 });
  assert.equal(reply.ok, true);
  assert.equal(reply.snapped, true);
  assert.equal(reply.tabs, 3);
  // The window leaves "maximized" first, then takes the left half.
  assert.deepEqual(log[0], ["update", 1, { state: "normal" }]);
  assert.deepEqual(log[1], ["update", 1, { left: 0, top: 0, width: 800, height: 900 }]);
  assert.deepEqual(log.filter((l) => l[0] === "create").map((l) => l[2]), [
    { tabId: 11, left: 800, top: 0, width: 800, height: 450 },
    { tabId: 12, left: 800, top: 450, width: 800, height: 450 },
  ]);
  assert.deepEqual(tabs.map((t) => t.windowId), [1, 2, 3, 1]);
  // Again, from one of the snapped tabs: back home, the window as before.
  const back = await bg.runCommand("snap-tabs", { tabId: 12 });
  assert.deepEqual(back, { ok: true, snapped: false, tabs: 3 });
  assert.deepEqual(tabs.map((t) => t.windowId), [1, 1, 1, 1]);
  assert.deepEqual(log.at(-1), ["update", 1, { state: "maximized" }]);
  assert.deepEqual([...windows.keys()], [1]);
});

test("snapping needs two tabs; a closed home window is rebuilt", async () => {
  const { browser, windows, tabs } = windowsBrowser();
  for (const t of tabs) t.highlighted = t.id === 10;
  tabs.splice(1);
  const bg = createBackground(browser, { timers: { setTimeout: () => 0, clearTimeout() {} }, fetch: async () => Promise.reject(new Error("x")) });
  const refused = await bg.runCommand("snap-tabs", { tabId: 10 });
  assert.equal(refused.ok, false);
  assert.equal(translate(refused.error, "fr"), "Sélectionnez deux à quatre onglets par Ctrl+clic dans la barre d'onglets, ou ouvrez un deuxième onglet");
  // Two tabs, normal window; then the home window disappears.
  tabs.push({ id: 11, index: 1, windowId: 1 });
  windows.get(1).state = "normal";
  assert.equal((await bg.runCommand("snap-tabs", { tabId: 10 })).tabs, 2);
  windows.delete(1);
  tabs[0].windowId = 99;
  const back = await bg.runCommand("snap-tabs", { tabId: 11 });
  assert.equal(back.ok, true);
  assert.equal(tabs[0].windowId, tabs[1].windowId, "both tabs end up together");
});
