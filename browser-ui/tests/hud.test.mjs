/**
 * Tests for the OxideFox HUD WebExtension: the manifest, the routing
 * contract, the resilient daemon client, the background hub (with a fake
 * `browser`), and the DevTools helpers. No browser required.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { MSG, PLAN, KEYBOARD, MENUS, WHERE, planCommand, isHudMessage, isScriptableUrl, daemonUrl } from "../src/hud/protocol.mjs";
import { HudDaemon, localDispatch, BACKOFF_MS } from "../src/hud/daemon-client.mjs";
import { createBackground, MAX_CAPTURES, KEYS, tabLimit, TAB_WARN_AT, TAB_REARM_BELOW, toggleHudSite, HUD_SITE_MENU, PRESENT_MENU, isExecutableName } from "../src/hud/background.mjs";
import { storageShim, skillEntry, VAULT_KEY } from "../src/hud/vault-store.mjs";
import { harToRecord, isJsonRecord, CONSOLE_HOOK_SOURCE, DRAIN_SOURCE } from "../src/hud/devtools-bridge.mjs";
import { isLocalOrigin } from "../src/hud/content.mjs";
import { COMMANDS } from "../src/capabilities/m11-raycast-command-bar/index.mjs";
import { getCapability, slotIds } from "../src/core/slot-registry.mjs";
import { generate } from "../src/capabilities/m08-network-to-code/index.mjs";

const UI = join(dirname(fileURLToPath(import.meta.url)), "..");
const exists = (rel) =>
  access(join(UI, rel)).then(
    () => true,
    () => false,
  );

// --- manifest ----------------------------------------------------------------------

const manifest = JSON.parse(await readFile(join(UI, "manifest.json"), "utf8"));

test("manifest references only files that exist", async () => {
  const refs = [
    manifest.background.page,
    "src/hud/content-loader.js",
    manifest.devtools_page,
    manifest.sidebar_action.default_panel,
    manifest.sidebar_action.default_icon,
    manifest.browser_action.default_icon,
    manifest.options_ui.page,
    ...Object.values(manifest.icons),
  ];
  for (const ref of refs) assert.ok(await exists(ref), `missing ${ref}`);
});

test("every HTML page's local scripts and styles exist", async () => {
  const pages = ["background/background.html", "sidebar/sidebar.html", "devtools/devtools.html", "devtools/panel.html", "pages/sync-wall.html"];
  for (const page of pages) {
    const html = await readFile(join(UI, page), "utf8");
    for (const [, ref] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
      if (/^[a-z]+:/i.test(ref) || ref.startsWith("#")) continue;
      assert.ok(await exists(join(dirname(page), ref)), `${page} → missing ${ref}`);
    }
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, `${page} has an inline script (blocked by the extension CSP)`);
  }
});

test("manifest is a clean Firefox MV2 manifest", async () => {
  assert.equal(manifest.manifest_version, 2);
  assert.equal(manifest.applications, undefined, "use browser_specific_settings only");
  assert.equal(manifest.browser_specific_settings.gecko.id, "oxidefox@oxidefox.dev");
  assert.equal(manifest.content_scripts, undefined, "the page loader is registered at run time (memory levels)");
  assert.ok(manifest.web_accessible_resources.includes("src/hud/content.mjs"), "content.mjs must be importable from the loader");
  // X02: the daemon's port only (the launcher rewrites it in each
  // profile's copy of the HUD), loopback by address only; local servers are
  // probed by the launcher (browser.dev.probe), never by the extension.
  assert.match(manifest.content_security_policy, /connect-src[^;]* ws:\/\/127\.0\.0\.1:9477 http:\/\/127\.0\.0\.1:9477(;|$)/);
  assert.doesNotMatch(manifest.content_security_policy, /127\.0\.0\.1:\*|:\*/);
  assert.doesNotMatch(manifest.content_security_policy, /localhost|\[::1\]|(https?|wss?):\/\/\*(:\*)?(\s|;|$)|\s(\*|https?:|wss?:)(\s|;|$)/);
  assert.match(manifest.content_security_policy, /script-src 'self'/);
  // Every extension page (start, settings, sidebar, help…) runs under this
  // CSP: no inline script, no eval, no remote script, no plugins.
  assert.doesNotMatch(manifest.content_security_policy, /unsafe-inline|unsafe-eval|wasm-unsafe-eval|script-src[^;]*https?:/);
  assert.match(manifest.content_security_policy, /object-src 'self'/);
  const { readdirSync, readFileSync } = await import("node:fs");
  for (const dir of ["pages", "sidebar", "devtools", "background"]) {
    let files = [];
    try {
      files = readdirSync(new URL(`../${dir}/`, import.meta.url)).filter((f) => f.endsWith(".html"));
    } catch {
      continue;
    }
    for (const f of files) {
      const html = readFileSync(new URL(`../${dir}/${f}`, import.meta.url), "utf8");
      assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>\s*\S/, `${dir}/${f} has an inline script the CSP would block`);
      assert.doesNotMatch(html, /\son[a-z]+=["']/, `${dir}/${f} has an inline event handler`);
      if (dir !== "background" && /<link[^>]+stylesheet/.test(html)) {
        assert.match(html, /design\/tokens\.css/, `${dir}/${f} misses the shared tokens (visible keyboard focus)`);
      }
    }
  }
  const tokens = readFileSync(new URL("../src/design/tokens.css", import.meta.url), "utf8");
  assert.match(tokens, /:focus-visible\s*\{[^}]*outline:\s*2px solid/, "keyboard focus stays visible on every OxideFox page");
  for (const dir of ["pages", "sidebar", "devtools"]) {
    for (const f of readdirSync(new URL(`../${dir}/`, import.meta.url)).filter((n) => n.endsWith(".css"))) {
      const css = readFileSync(new URL(`../${dir}/${f}`, import.meta.url), "utf8");
      for (const rule of css.match(/[^{}]*:focus(-visible)?[^{}]*\{[^}]*\}/g) ?? []) {
        if (/outline:\s*(none|0)/.test(rule)) {
          assert.match(rule, /border-color|box-shadow|background/, `${dir}/${f} hides the focus ring without a replacement: ${rule.trim().slice(0, 80)}`);
        }
      }
    }
  }
});

test("keyboard shortcuts follow Firefox's commands grammar and map to plans", () => {
  const MODS = new Set(["Alt", "Ctrl", "Command", "MacCtrl", "Shift"]);
  const KEY = /^([A-Z0-9]|F([1-9]|1[0-2])|Comma|Period|Home|End|PageUp|PageDown|Space|Insert|Delete|Up|Down|Left|Right)$/;
  const seen = new Set();
  for (const [name, cmd] of Object.entries(manifest.commands)) {
    if (name !== "_execute_sidebar_action") assert.ok(KEYBOARD[name], `${name} is not routed`);
    // A command without a default key is set by the user (F03).
    if (!cmd.suggested_key) continue;
    const key = cmd.suggested_key.default;
    const parts = key.split("+");
    const main = parts.pop();
    assert.match(main, KEY, `${name}: bad key "${key}"`);
    // Function keys may stand alone (Firefox's ShortcutUtils allows F1–F12
    // without a modifier); every other key needs Alt, Ctrl or Command.
    if (parts.length === 0 && /^F\d+$/.test(main)) continue;
    assert.ok(parts.length >= 1 && parts.every((p) => MODS.has(p)), `${name}: bad modifiers "${key}"`);
    assert.ok(parts.some((p) => p !== "Shift"), `${name}: needs Alt/Ctrl/Command`);
    assert.ok(!seen.has(key), `duplicate shortcut ${key}`);
    seen.add(key);
  }
  for (const name of Object.keys(KEYBOARD)) assert.ok(manifest.commands[name], `${name} routed but not declared`);
});

test("no default shortcut takes a key Windows, Gecko or common sites already use (F03)", () => {
  // Gecko's menu bar access keys on Windows (File, Edit, View, History,
  // Bookmarks, Tools, Help), Windows' own Alt chords, and the page access
  // keys that act (Wikipedia's Alt+Shift+S saves an edit, Alt+Shift+E edits,
  // Alt+Shift+P previews, Alt+Shift+F searches).
  const TAKEN = ["Alt+F", "Alt+E", "Alt+V", "Alt+S", "Alt+B", "Alt+T", "Alt+H", "Alt+Space", "Alt+F4", "Alt+Shift+S", "Alt+Shift+E", "Alt+Shift+P", "Alt+Shift+F", "Alt+Shift+C"];
  for (const [name, cmd] of Object.entries(manifest.commands)) {
    const key = cmd.suggested_key?.default;
    assert.ok(!TAKEN.includes(key), `${name} takes ${key}`);
  }
  // The niche tools are reached from the command bar (Alt+K) or set by the user.
  for (const name of ["steal-element", "extract-skill", "test-armory"]) assert.equal(manifest.commands[name].suggested_key, undefined, name);
});

test("Settings open with Ctrl+, (as in Edge and VS Code; Alt+, on macOS)", async () => {
  assert.deepEqual(manifest.commands["open-settings"].suggested_key, { default: "Ctrl+Comma", mac: "Alt+Comma" });
  assert.equal(KEYBOARD["open-settings"], "open-settings");
  const background = await readFile(join(UI, "src/hud/background.mjs"), "utf8");
  assert.match(background, /case "open-settings":[\s\S]{0,200}openOptionsPage/);
});

// --- protocol ------------------------------------------------------------------------

test("every m11 command has a run plan targeting a real slot", () => {
  for (const command of COMMANDS) {
    const plan = planCommand(command.id);
    assert.ok(plan, `no plan for ${command.id}`);
    assert.ok(Object.values(WHERE).includes(plan.where));
    assert.ok(getCapability(plan.slot), `${command.id} → unknown slot ${plan.slot}`);
    if (command.action.type === "slot") assert.equal(plan.slot, command.action.target, command.id);
  }
  assert.equal(planCommand("nope"), null);
  for (const menu of MENUS) assert.ok(PLAN[menu.id], `menu ${menu.id} has no plan`);
});

test("message validation and scriptable URLs", () => {
  assert.ok(isHudMessage({ type: MSG.RPC }));
  assert.ok(!isHudMessage({ type: "other" }));
  assert.ok(!isHudMessage(null));
  assert.ok(isScriptableUrl("http://localhost:3000/"));
  assert.ok(isScriptableUrl("file:///tmp/a.html"));
  assert.ok(!isScriptableUrl("about:config"));
  assert.ok(!isScriptableUrl("https://addons.mozilla.org/en-US/firefox/"));
  assert.equal(daemonUrl(9477), "ws://127.0.0.1:9477/");
  assert.throws(() => daemonUrl(70000));
});

test("local origins are detected for the in-page Ctrl/Cmd+K chord", () => {
  assert.ok(isLocalOrigin({ hostname: "localhost", protocol: "http:" }));
  assert.ok(isLocalOrigin({ hostname: "127.0.0.1", protocol: "http:" }));
  assert.ok(isLocalOrigin({ hostname: "app.localhost", protocol: "http:" }));
  assert.ok(!isLocalOrigin({ hostname: "github.com", protocol: "https:" }));
});

// --- daemon client ---------------------------------------------------------------------

/** A scripted WebSocket double that answers like the Rust daemon. */
function fakeSocketClass({ refuse = false, log = [] } = {}) {
  return class FakeSocket {
    static OPEN = 1;
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      log.push(this);
      queueMicrotask(() => {
        if (refuse) {
          this.onclose?.({});
          return;
        }
        this.readyState = 1;
        this.onopen?.({});
      });
    }
    send(frame) {
      const req = JSON.parse(frame);
      queueMicrotask(async () => {
        let reply;
        try {
          reply = { jsonrpc: "2.0", id: req.id, result: await localDispatch(req.method, req.params) };
          if (req.method === "health.status") reply.result = { ...reply.result, daemon_up: true, port: 9477 };
        } catch (err) {
          reply = { jsonrpc: "2.0", id: req.id, error: { code: err.code, message: err.message } };
        }
        this.onmessage?.({ data: JSON.stringify(reply) });
      });
    }
    close() {
      this.readyState = 3;
      queueMicrotask(() => this.onclose?.({}));
    }
  };
}

const settle = () => new Promise((r) => setTimeout(r, 5));

test("HudDaemon goes online, measures latency, and calls the daemon", async () => {
  const statuses = [];
  const d = new HudDaemon({ url: "ws://127.0.0.1:9477/", WebSocketImpl: fakeSocketClass(), onStatus: (s) => statuses.push(s.state) });
  d.start();
  await settle();
  assert.equal(d.status.state, "online");
  assert.equal(d.status.health.daemon_up, true);
  assert.equal(typeof d.status.latencyMs, "number");
  const { result, via } = await d.call("capability.execute", { id: "m11" });
  assert.equal(via, "daemon");
  assert.deepEqual(result, await getCapability("m11").executeSample({ id: "m11" }));
  await assert.rejects(d.call("capability.describe", { id: "m99" }), (err) => err.code === -32601);
  d.stop();
  assert.deepEqual(statuses.slice(0, 2), ["connecting", "online"]);
});

test("HudDaemon falls back in-process and retries with back-off", async () => {
  const scheduled = [];
  const timers = { setTimeout: (f, ms) => (scheduled.push({ f, ms }), scheduled.length), clearTimeout: () => {} };
  const d = new HudDaemon({ url: "ws://127.0.0.1:1/", WebSocketImpl: fakeSocketClass({ refuse: true }), timers });
  d.start();
  await settle();
  assert.equal(d.status.state, "offline");
  assert.equal(scheduled[0].ms, BACKOFF_MS[0]);
  const { result, via } = await d.call("capability.list");
  assert.equal(via, "in-process");
  assert.equal(result.length, 15);
  scheduled[0].f();
  await settle();
  assert.equal(scheduled[1].ms, BACKOFF_MS[1]);
  assert.equal(d.status.reconnects, 1);
  d.stop();
});

test("H13: a daemon that stays away is tried every 30 s at most, and a call tries again at once", async () => {
  const scheduled = [];
  const cleared = [];
  const timers = { setTimeout: (f, ms) => (scheduled.push({ f, ms }), scheduled.length), clearTimeout: (id) => cleared.push(id) };
  let sockets = 0;
  const Refused = fakeSocketClass({ refuse: true });
  const Counting = class extends Refused {
    constructor(url) {
      super(url);
      sockets += 1;
    }
  };
  const d = new HudDaemon({ url: "ws://127.0.0.1:1/", WebSocketImpl: Counting, timers });
  d.start();
  await settle();
  for (let i = 0; i < 9; i += 1) {
    scheduled.at(-1).f();
    await settle();
  }
  assert.deepEqual(scheduled.map((s) => s.ms), [250, 500, 1000, 2000, 5000, 10000, 30000, 30000, 30000, 30000]);
  assert.ok(BACKOFF_MS.every((ms, i) => i === 0 || ms >= BACKOFF_MS[i - 1]), "never shorter");
  // A call while waiting 30 s: answered in-process, and a connection is tried now.
  const before = sockets;
  const { via } = await d.call("capability.list");
  assert.equal(via, "in-process");
  await settle();
  assert.equal(sockets, before + 1, "tried again at once");
  assert.ok(cleared.length >= 1, "the long wait was cancelled");
  // Early in the back-off, a call does not add attempts.
  d.stop();
  scheduled.length = 0;
  d.start();
  await settle();
  assert.equal(scheduled[0].ms, 250, "start() begins the back-off again");
  const early = sockets;
  await d.call("capability.list");
  await settle();
  assert.equal(sockets, early);
  d.stop();
});

test("localDispatch mirrors the daemon's method table", async () => {
  assert.equal(await localDispatch("ping"), "pong");
  assert.equal((await localDispatch("health.status")).capability_count, slotIds.length);
  assert.equal((await localDispatch("capability.describe", { id: "m07" })).id, "m07");
  await assert.rejects(localDispatch("nope"), (e) => e.code === -32601);
});

// --- background hub ----------------------------------------------------------------------

function fakeBrowser() {
  const store = {};
  const sentToTabs = [];
  const created = [];
  const listeners = { message: [], command: [], menu: [] };
  const browser = {
    runtime: {
      id: "oxidefox@oxidefox.dev",
      sendMessage: async () => {},
      getURL: (p) => `moz-extension://uuid/${p}`,
      openOptionsPage: async () => {},
      getManifest: () => ({ version: "0.6.0" }),
      onMessage: { addListener: (f) => listeners.message.push(f) },
    },
    storage: {
      local: {
        get: async (k) => (k in store ? { [k]: store[k] } : {}),
        set: async (o) => Object.assign(store, o),
        remove: async (k) => delete store[k],
      },
    },
    tabs: {
      query: async (q) =>
        q.active
          ? [{ id: 7, url: "http://localhost:3000/", title: "App", windowId: 1, active: true }]
          : [
              { id: 7, url: "http://localhost:3000/", title: "App", windowId: 1, active: true },
              { id: 8, url: "https://developer.mozilla.org/", title: "MDN", windowId: 1 },
            ],
      get: async (id) => ({ id, url: id === 9 ? "about:config" : "http://localhost:3000/", windowId: 1 }),
      sendMessage: async (tabId, message) => {
        sentToTabs.push({ tabId, message });
        return { ok: true, echoed: message.action };
      },
      create: async (o) => (created.push(o), { id: 99 }),
      reload: async () => {},
      executeScript: async () => {},
    },
    windows: {
      state: "normal",
      getCurrent: async () => ({ id: 1, state: browser.windows.state }),
      update: async (_, o) => (browser.windows.state = o.state),
    },
    browsingData: { calls: [], remove: async (...a) => browser.browsingData.calls.push(a), removeCache: async () => {} },
    commands: { onCommand: { addListener: (f) => listeners.command.push(f) } },
    menus: { create: () => {}, onClicked: { addListener: (f) => listeners.menu.push(f) } },
    sidebarAction: { open: async () => {} },
  };
  return { browser, store, sentToTabs, created, listeners };
}

const offlineDeps = () => ({ WebSocketImpl: fakeSocketClass({ refuse: true }), timers: { setTimeout: () => 0, clearTimeout: () => {} }, fetch: async () => Promise.reject(new Error("closed")) });

test("background routes RPC through the daemon client (in-process when offline)", async () => {
  const { browser } = fakeBrowser();
  const bg = createBackground(browser, offlineDeps());
  const reply = await bg.handleMessage({ type: MSG.RPC, method: "capability.execute", params: { id: "m12" } });
  assert.equal(reply.ok, true);
  assert.equal(reply.via, "in-process");
  assert.deepEqual(reply.result, await getCapability("m12").executeSample({ id: "m12" }));
  assert.equal(bg.handleMessage({ type: "foreign" }), undefined);
  assert.equal(bg.handleMessage({ type: MSG.STATUS }, { id: "other@addon" }), undefined, "another extension is not answered");
  assert.notEqual(bg.handleMessage({ type: MSG.STATUS }, { id: "oxidefox@oxidefox.dev" }), undefined);
  const bad = await bg.handleMessage({ type: MSG.RPC, method: "capability.describe", params: { id: "m99" } });
  assert.equal(bad.ok, false);
});

test("background sends page commands to the tab and refuses privileged pages", async () => {
  const { browser, sentToTabs } = fakeBrowser();
  const bg = createBackground(browser, offlineDeps());
  const r = await bg.handleCommand("slop-xray");
  assert.deepEqual(r, { ok: true, echoed: "slop-xray" });
  assert.deepEqual(sentToTabs[0], { tabId: 7, message: { type: MSG.ACTION, action: "slop-xray", params: {} } });
  const refused = await bg.runCommand("extract-skill", { tabId: 9 });
  assert.equal(refused.ok, false);
  const menu = await bg.handleMenu({ menuItemId: "steal-element", targetElementId: 42 }, { id: 7 });
  assert.equal(menu.ok, true);
  assert.equal(sentToTabs.at(-1).message.params.targetElementId, 42);
});

test("background runs privileged commands", async () => {
  const { browser, created } = fakeBrowser();
  const bg = createBackground(browser, offlineDeps());
  const nuke = await bg.runCommand("nuke-origin");
  assert.equal(nuke.ok, true);
  assert.equal(nuke.origin, "http://localhost:3000");
  assert.deepEqual(browser.browsingData.calls[0][0].hostnames, ["localhost"]);
  const refused = await bg.runCommand("nuke-origin", { params: { origin: "https://example.com" } });
  assert.equal(refused.ok, false);
  assert.equal((await bg.runCommand("zen-mode")).zen, true);
  assert.equal(browser.windows.state, "fullscreen");
  assert.equal((await bg.runCommand("zen-mode")).zen, false);
  // Without the launcher, no scan (the extension cannot reach local ports).
  const ports = await bg.runCommand("scan-ports", { params: { ports: [3000, 5173] } });
  assert.equal(ports.ok, false);
  assert.match(ports.error, /launcher/);
  const wall = await bg.runCommand("sync-wall");
  assert.equal(wall.ok, true);
  assert.equal(created[0].url, "moz-extension://uuid/pages/sync-wall.html?url=http%3A%2F%2Flocalhost%3A3000%2F");
  assert.equal((await bg.runCommand("toggle-dpr")).ok, false);
  const search = await bg.runCommand("search-with", { params: { query: "@crates serde json" } });
  assert.equal(search.ok, true);
  assert.equal(created.at(-1).url, "https://crates.io/search?q=serde%20json");
  // Only a known engine: a page cannot make the background open any address.
  assert.equal((await bg.runCommand("search-with", { params: { query: "https://evil.example/" } })).ok, false);
  assert.equal(created.at(-1).url, "https://crates.io/search?q=serde%20json");
});

test("background stores m01 captures (newest first, capped) and settings", async () => {
  const { browser, store } = fakeBrowser();
  const bg = createBackground(browser, offlineDeps());
  for (let i = 0; i < MAX_CAPTURES + 3; i += 1) await bg.handleMessage({ type: MSG.CAPTURE, capture: { tag: "button", selector: `#b${i}`, prompt: "p" } }, { tab: { url: "http://localhost/" } });
  assert.equal(store[KEYS.captures].length, MAX_CAPTURES);
  assert.equal(store[KEYS.captures][0].selector, `#b${MAX_CAPTURES + 2}`);
  const s = await bg.handleMessage({ type: MSG.SETTINGS, update: { daemonPort: 9555 } });
  assert.equal(s.settings.daemonPort, 9555);
  assert.equal(bg.daemon.url, "ws://127.0.0.1:9555/");
  assert.equal((await bg.handleMessage({ type: MSG.SETTINGS, update: { daemonPort: 0 } })).ok, false);
});

test("background takes the daemon port from the profile's managed policy", async () => {
  const { browser } = fakeBrowser();
  browser.storage.managed = { get: async () => ({ daemonPort: 9601 }) };
  const bg = createBackground(browser, offlineDeps());
  assert.equal((await bg.settings()).daemonPort, 9601);
  browser.storage.managed = { get: async () => Promise.reject(new Error("Managed storage manifest not found")) };
  assert.equal((await bg.settings()).daemonPort, 9477);
  browser.storage.managed = { get: async () => ({}) };
  assert.equal((await bg.settings()).daemonPort, 9477);
  await bg.settings({ daemonPort: 9602 });
  browser.storage.managed = { get: async () => ({ daemonPort: 9601 }) };
  assert.equal((await bg.settings()).daemonPort, 9602, "an explicit user setting wins");
});

test("background groups real tabs into m13 workspaces", async () => {
  const { browser } = fakeBrowser();
  const bg = createBackground(browser, offlineDeps());
  const r = await bg.handleMessage({ type: MSG.WORKSPACES });
  assert.equal(r.ok, true);
  assert.equal(r.tabs.length, 2);
  assert.equal(r.result.tabs.length, 2);
});

test("install wires every listener", async () => {
  const { browser, listeners } = fakeBrowser();
  const bg = createBackground(browser, offlineDeps());
  await bg.install();
  assert.equal(listeners.message.length, 1);
  assert.equal(listeners.command.length, 1);
  assert.equal(listeners.menu.length, 1);
  bg.daemon.stop();
});

// --- vault + devtools helpers ---------------------------------------------------------------

test("vault storage shim writes through to extension storage", async () => {
  const writes = [];
  const shim = storageShim({ set: async (o) => writes.push(o) }, { [VAULT_KEY]: "{}" });
  assert.equal(shim.getItem(VAULT_KEY), "{}");
  shim.setItem(VAULT_KEY, "[1]");
  assert.equal(shim.getItem(VAULT_KEY), "[1]");
  assert.deepEqual(writes, [{ [VAULT_KEY]: "[1]" }]);
  const entry = skillEntry({ markup: "# Skill" }, "http://localhost:3000/x");
  assert.equal(entry.kind, "skill");
  assert.equal(entry.name, "Design skill — localhost:3000");
});

test("HAR entries become redacted m08 records that generate code", () => {
  const har = {
    time: 12.6,
    request: { method: "get", url: "http://localhost:3000/api/users", headers: [{ name: "Authorization", value: "Bearer sk_live_x" }] },
    response: { status: 200, headers: [{ name: "Content-Type", value: "application/json" }], content: { mimeType: "application/json" } },
  };
  const record = harToRecord(har, 1, JSON.stringify([{ id: 1, name: "Ada" }]));
  assert.equal(record.method, "GET");
  assert.equal(record.latency_ms, 13);
  assert.notEqual(record.request_headers.authorization, "Bearer sk_live_x");
  assert.ok(isJsonRecord(record));
  const out = generate({ records: [record] });
  assert.equal(out.endpoint, "/api/users");
  assert.match(out.interface, /name/);
  assert.match(CONSOLE_HOOK_SOURCE, /__oxidefoxTraps/);
  assert.match(DRAIN_SOURCE, /JSON\.stringify/);
});

test("background opens the welcome page once, on the first install only", async () => {
  const { browser, created, store } = fakeBrowser();
  const bg = createBackground(browser, offlineDeps());
  assert.equal(await bg.maybeWelcome({ reason: "update" }), false);
  assert.equal(await bg.maybeWelcome({ reason: "install" }), true);
  assert.equal(created.at(-1).url, "moz-extension://uuid/pages/welcome.html");
  assert.ok(store["oxidefox:welcomed"] > 0);
  const count = created.length;
  assert.equal(await bg.maybeWelcome({ reason: "install" }), false, "a reinstall over a kept profile stays quiet");
  assert.equal(created.length, count);
});

test("background shows what's new once per feature update, never for patches", async () => {
  const { browser, created } = fakeBrowser();
  const bg = createBackground(browser, offlineDeps());
  assert.equal(await bg.maybeWhatsNew({ reason: "install" }), false);
  assert.equal(await bg.maybeWhatsNew({ reason: "update", previousVersion: "0.6.0" }), false, "same feature release");
  assert.equal(await bg.maybeWhatsNew({ reason: "browser_update", previousVersion: "0.3.0" }), false);
  assert.equal(await bg.maybeWhatsNew({ reason: "update", previousVersion: "0.5.0" }), true);
  assert.equal(created.at(-1).url, "moz-extension://uuid/pages/whats-new.html?from=0.5.0");
});

test("close-duplicate-tabs keeps the current, pinned and first tabs of each address", async () => {
  const { duplicateTabIds } = await import("../src/hud/background.mjs");
  const tabs = [
    { id: 1, url: "https://a.example/" },
    { id: 2, url: "https://b.example/" },
    { id: 3, url: "https://a.example/#top" },
    { id: 4, url: "https://b.example/", pinned: true },
    { id: 5, url: "https://a.example/" },
    { id: 6, url: "about:blank" },
    { id: 7, url: "about:blank" },
  ];
  assert.deepEqual(duplicateTabIds(tabs, 5).sort(), [1, 2, 3]);
  assert.deepEqual(duplicateTabIds(tabs).sort(), [2, 3, 5]);
  assert.deepEqual(duplicateTabIds([]), []);
});

test("Alt+Shift+D duplicates the current tab", async () => {
  const { browser } = fakeBrowser();
  const duplicated = [];
  browser.tabs.duplicate = async (id) => (duplicated.push(id), { id: 100 });
  const bg = createBackground(browser, offlineDeps());
  const r = await bg.handleCommand("duplicate-tab");
  assert.equal(r.ok, true);
  assert.equal(r.openedTab, 100);
  assert.deepEqual(duplicated, [7]);
});

test("the command bar lists recently run commands first", async () => {
  const { orderByRecent, rememberCommand, RECENT_COMMANDS } = await import("../src/hud/overlay.mjs");
  const commands = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
  assert.deepEqual(orderByRecent(commands, ["c", "zzz", "a"]).map((c) => c.id), ["c", "a", "b", "d"]);
  assert.deepEqual(orderByRecent(commands, null).map((c) => c.id), ["a", "b", "c", "d"]);
  assert.deepEqual(rememberCommand(["b", "a"], "a"), ["a", "b"]);
  assert.deepEqual(rememberCommand(undefined, "x"), ["x"]);
  assert.equal(rememberCommand(["1", "2", "3", "4", "5", "6"], "n").length, RECENT_COMMANDS);
});

test("command bar search ignores accents", async () => {
  const { fuzzyScore } = await import("../src/capabilities/m11-raycast-command-bar/index.mjs");
  assert.ok(fuzzyScore("ZÉN", "zen-mode"));
  assert.ok(fuzzyScore("ecran", "Écran"));
  const scored = fuzzyScore("é", "café");
  assert.deepEqual(scored.positions, [3], "positions line up with the original text");
});

test("error pipe: filter by level and group by source", async () => {
  const { pipeSections } = await import("../src/hud/overlay.mjs");
  const feed = [
    { level: "error", message: "a", source: "app.js" },
    { level: "warn", message: "b", source: "lib.js" },
    { level: "error", message: "c", source: "app.js" },
    { level: "error", message: "d" },
  ];
  const all = pipeSections(feed);
  assert.deepEqual(all[0].traps.map((t) => t.message), ["d", "c", "b", "a"], "newest first");
  assert.deepEqual(pipeSections(feed, { level: "warn" })[0].traps.map((t) => t.message), ["b"]);
  assert.equal(pipeSections(feed, { level: "error" })[0].count, 3);
  const grouped = pipeSections(feed, { bySource: true });
  assert.deepEqual(grouped.map((g) => [g.source, g.count]), [["app.js", 2], [null, 1], ["lib.js", 1]]);
  assert.deepEqual(pipeSections(null), [{ source: null, count: 0, traps: [] }]);
});

test("the skills vault exports the user's entries and imports several file shapes", async () => {
  const { exportVault, entriesToImport, userEntries, VAULT_FORMAT } = await import("../src/hud/vault-store.mjs");
  const stored = JSON.stringify({ entries: [{ name: "Ton", kind: "rule", tags: [], body: "Tutoie." }], pinned: [] });
  const doc = exportVault(stored, new Date("2026-12-02T00:00:00Z"));
  assert.equal(doc.format, VAULT_FORMAT);
  assert.equal(doc.exported, "2026-12-02T00:00:00.000Z");
  assert.deepEqual(doc.entries.map((e) => e.name), ["Ton"]);
  assert.deepEqual(userEntries(undefined), []);
  assert.deepEqual(userEntries("{broken"), []);
  assert.equal(entriesToImport(JSON.stringify(doc)).length, 1);
  assert.equal(entriesToImport(JSON.stringify([{ name: "a" }, { name: "b" }])).length, 2);
  assert.equal(entriesToImport(JSON.stringify({ name: "seul", kind: "snippet" })).length, 1);
  assert.throws(() => entriesToImport("42"));
  assert.throws(() => entriesToImport("not json"));
});

test("a captured request replays as curl and fetch, without browser or secret headers", async () => {
  const { replayCommands } = await import("../src/hud/devtools-bridge.mjs");
  const r = replayCommands({
    method: "post",
    url: "http://localhost:3000/api/notes?x=1",
    request_body: `{"title":"l'été"}`,
    request_headers: { "content-type": "application/json", "user-agent": "Gecko", authorization: "[REDACTED]", "sec-fetch-mode": "cors" },
  });
  assert.deepEqual(r.redacted, ["authorization"]);
  assert.equal(
    r.curl,
    "# Redacted, add by hand: authorization\ncurl -X POST 'http://localhost:3000/api/notes?x=1' \\\n  -H 'content-type: application/json' \\\n  --data-raw '{\"title\":\"l'\\''été\"}'",
  );
  assert.match(r.fetch, /^\/\/ Redacted, add by hand: authorization\nconst res = await fetch\("http:\/\/localhost:3000\/api\/notes\?x=1", \{ method: "POST", headers: \{"content-type":"application\/json"\}, body: /);
  assert.equal(replayCommands({ method: "GET", url: "https://x.example/" }).curl, "curl 'https://x.example/'");
});

test("Zen mode runs a Pomodoro: focus, then a break, cancelled on leaving", async () => {
  const { FOCUS_MINUTES, BREAK_MINUTES } = await import("../src/hud/background.mjs");
  const { browser } = fakeBrowser();
  const pending = new Map();
  let next = 1;
  const timers = { setTimeout: (f, ms) => (pending.set(next, { f, ms }), next++), clearTimeout: (id) => pending.delete(id), setInterval: () => 0 };
  const shown = [];
  browser.notifications = { create: async (id, o) => shown.push(o.message), onClicked: { addListener() {} } };
  browser.i18n = { getUILanguage: () => "fr-FR" };
  const bg = createBackground(browser, { ...offlineDeps(), timers });
  const on = await bg.runCommand("zen-mode");
  assert.equal(on.focusMinutes, FOCUS_MINUTES);
  const focus = [...pending.values()].filter((t) => t.ms >= FOCUS_MINUTES * 60_000);
  assert.deepEqual(focus.map((t) => t.ms), [FOCUS_MINUTES * 60_000, (FOCUS_MINUTES + BREAK_MINUTES) * 60_000]);
  focus[0].f();
  assert.match(shown[0], /25 minutes de concentration/);
  await bg.runCommand("zen-mode");
  assert.equal([...pending.values()].filter((t) => t.ms >= FOCUS_MINUTES * 60_000).length, 0, "cancelled on leaving");
});

test("the port radar names the framework that actually answers", async () => {
  const { browser } = fakeBrowser();
  const asked = [];
  // What the launcher's browser.dev.probe answers.
  const probe = async (ports) => {
    asked.push(ports);
    return ports.map((port) =>
      port === 3000
        ? { port, open: true, status: 200, headers: { "content-type": "text/html" }, body: '<script type="module" src="/@vite/client"></script>' }
        : port === 8080
          ? { port, open: true, status: 200, headers: {}, body: "<p>hello</p>" }
          : { port, open: false },
    );
  };
  let fetched = 0;
  const fetch = async () => {
    fetched += 1;
    throw new Error("the extension must not fetch local ports itself");
  };
  const bg = createBackground(browser, { ...offlineDeps(), fetch, probe });
  const r = await bg.runCommand("scan-ports", { params: { ports: [3000, 8080, 9999] } });
  assert.deepEqual(
    r.open.map((p) => [p.port, p.service, p.detected]),
    [
      [3000, "Vite", true],
      [8080, "HTTP alternate", false],
    ],
  );
  assert.deepEqual(asked, [[3000, 8080, 9999]]);
  assert.equal(fetched, 0);
});

test("many open tabs warn once, then again only after dropping well below", () => {
  let warned = false;
  const step = (n) => {
    const r = tabLimit(n, warned);
    warned = r.warned;
    return r.notify;
  };
  assert.equal(step(TAB_WARN_AT - 1), false);
  assert.equal(step(TAB_WARN_AT), true);
  assert.equal(step(TAB_WARN_AT + 5), false, "only once");
  assert.equal(step(TAB_REARM_BELOW), false, "still warned");
  assert.equal(step(TAB_REARM_BELOW - 1), false);
  assert.equal(step(TAB_WARN_AT), true, "re-armed");
});

test("captures can be deleted one by one or all at once", async () => {
  const { browser } = fakeBrowser();
  const bg = createBackground(browser, offlineDeps());
  await bg.saveCapture({ selector: "a", prompt: "p1" }, { url: "http://x/" });
  await new Promise((r) => setTimeout(r, 2));
  await bg.saveCapture({ selector: "b", prompt: "p2" }, { url: "http://x/" });
  const all = (await bg.handleMessage({ type: MSG.CAPTURES })).captures;
  assert.equal(all.length, 2);
  const left = await bg.handleMessage({ type: MSG.CAPTURES, removeAt: all[1].at });
  assert.deepEqual(left.captures.map((c) => c.selector), ["b"]);
  const none = await bg.handleMessage({ type: MSG.CAPTURES, clear: true });
  assert.deepEqual(none.captures, []);
  assert.deepEqual((await bg.handleMessage({ type: MSG.CAPTURES })).captures, []);
});

test("the HUD can be turned off and back on per site", async () => {
  assert.deepEqual(toggleHudSite(undefined, "Example.COM"), { list: ["example.com"], off: true });
  assert.deepEqual(toggleHudSite(["a.test", "example.com"], "example.com"), { list: ["a.test"], off: false });
  const { browser } = fakeBrowser();
  const bg = createBackground(browser, offlineDeps());
  const off = await bg.handleMenu({ menuItemId: HUD_SITE_MENU }, { id: 7, url: "https://news.example/a" });
  assert.deepEqual([off.ok, off.off, off.host], [true, true, "news.example"]);
  assert.deepEqual((await browser.storage.local.get(KEYS.hudOff))[KEYS.hudOff], ["news.example"]);
  const on = await bg.handleMenu({ menuItemId: HUD_SITE_MENU }, { id: 7, url: "https://news.example/b" });
  assert.equal(on.off, false);
  assert.equal((await bg.handleMenu({ menuItemId: HUD_SITE_MENU }, { id: 7, url: "about:blank" })).ok, false);
});

test("downloaded programs and scripts are recognised for a warning", () => {
  for (const name of ["setup.EXE", "C:\\Users\\a\\Downloads\\install.msi", "/home/a/run.sh", "x.ps1", "OxideFox.AppImage"]) assert.ok(isExecutableName(name), name);
  for (const name of ["facture.pdf", "photo.jpg", "notes.txt", ".exe", "archive.zip", ""]) assert.ok(!isExecutableName(name), name);
});

test("presentation mode hides the HUD everywhere and comes back", async () => {
  const { browser } = fakeBrowser();
  const bg = createBackground(browser, offlineDeps());
  const on = await bg.handleMenu({ menuItemId: PRESENT_MENU }, { id: 3, url: "https://a.test/" });
  assert.deepEqual([on.ok, on.presenting], [true, true]);
  assert.equal((await browser.storage.local.get(KEYS.presenting))[KEYS.presenting], true);
  assert.equal((await bg.handleMenu({ menuItemId: PRESENT_MENU }, {})).presenting, false);
});

test("vault entries export as one SKILL.md per folder", async () => {
  const { skillFiles } = await import("../src/hud/vault-store.mjs");
  const stored = JSON.stringify({
    entries: [
      { name: "Ton éditorial", kind: "rule", tags: ["écriture"], body: "Phrases courtes.\nPas de jargon." },
      { name: "Ton éditorial", kind: "skill", tags: [], body: "# Déjà titré\n\nCorps" },
      { name: "", kind: "snippet", tags: [], body: "" },
    ],
  });
  const files = skillFiles(stored);
  assert.deepEqual(files.map((f) => f.path), ["ton-editorial/SKILL.md", "ton-editorial-2/SKILL.md", "entry-3/SKILL.md"]);
  assert.ok(files[0].text.startsWith('---\nname: "ton-editorial"\ndescription: "Phrases courtes."\nkind: "rule"\ntags: ["écriture"]\n---\n\n# Ton éditorial\n\nPhrases courtes.'), files[0].text);
  assert.ok(files[1].text.includes("---\n\n# Déjà titré\n\nCorps\n"), files[1].text);
  assert.ok(files[2].text.includes('description: "snippet"'), files[2].text);
  assert.deepEqual(skillFiles("not json"), []);
});

test("a replayed request never carries a credential from its address", async () => {
  const { replayCommands } = await import("../src/hud/devtools-bridge.mjs");
  const r = replayCommands({ method: "GET", url: "https://api.example/x?access_token=abc&limit=5", request_headers: {} });
  assert.ok(!r.curl.includes("abc") && !r.fetch.includes("abc"));
  assert.match(r.curl, /access_token=\[REDACTED\]&limit=5/);
  assert.deepEqual(r.redacted, ["?access_token"]);
  assert.match(r.curl, /^# Redacted, add by hand: \?access_token/);
});

test("HUD commands extend the command bar without touching the m11 registry", async () => {
  const { HUD_COMMANDS } = await import("../src/hud/dev-model.mjs");
  assert.equal(COMMANDS.length, 24, "m11 keeps its 24 commands");
  for (const c of HUD_COMMANDS) {
    assert.ok(!COMMANDS.some((m) => m.id === c.id), `${c.id} collides with m11`);
    const plan = planCommand(c.id);
    assert.ok(plan, `no plan for ${c.id}`);
    assert.equal(plan.title, c.title);
    assert.equal(plan.where, WHERE.BACKGROUND);
  }
});

test("Docker's published ports join the radar, and the dev context reads in one line", async () => {
  const { dockerPorts, radarPorts, dockerLines, dockerSummary, gitSummary } = await import("../src/hud/dev-model.mjs");
  const docker = {
    available: true,
    containers: [
      { id: "a1", name: "db", image: "postgres:16", status: "Up 2 minutes", ports: [{ host: 5432, container: 5432, proto: "tcp" }, { host: 5353, container: 53, proto: "udp" }] },
      { id: "b2", name: "web", image: "nginx", status: "Up 1 second", ports: [{ host: 8080, container: 80, proto: "tcp" }, { host: 99999, proto: "tcp" }] },
    ],
  };
  assert.deepEqual(dockerPorts(docker), [5432, 8080]);
  assert.deepEqual(radarPorts([3000, 5173, 8080], docker, 32), [3000, 5173, 8080, 5432]);
  assert.deepEqual(radarPorts([3000, 5173, 8080], docker, 3), [3000, 5173, 8080]);
  assert.deepEqual(radarPorts([3000], null, 32), [3000]);
  assert.equal(dockerLines(docker)[0], "db · postgres:16 · Up 2 minutes · :5432 :5353/udp");
  assert.match(dockerSummary(docker), /^Docker: 2 running — db/);
  assert.equal(dockerSummary({ available: false, containers: [], message: "Docker is not running: x" }), "Docker is not running: x");
  assert.equal(dockerSummary({ available: true, containers: [] }), "Docker: no running container.");
  assert.match(dockerSummary(null), /unavailable/);
  assert.equal(gitSummary({ repo: true, branch: "main", upstream: "origin/main", ahead: 2, behind: 0, changed: 3, untracked: 1, conflicts: 0 }), "main · 2 ahead · 3 changed · 1 untracked");
  assert.equal(gitSummary({ repo: true, branch: "dev", upstream: null, ahead: 0, behind: 0, changed: 0, untracked: 0, conflicts: 0 }), "dev · no upstream · clean");
  assert.equal(gitSummary({ repo: false, message: "Not a Git repository." }), "Not a Git repository.");
});

test("the command bar lists the @ engines and bangs on ?, and searches one with @kw or !bang", async () => {
  const { keywordQuery, KEYWORD_LIST_MAX } = await import("../src/hud/dev-model.mjs");
  const { KEYWORDS } = await import("../src/hud/start-model.mjs");
  const all = keywordQuery("?");
  assert.equal(all.kind, "engines");
  assert.equal(all.engines.length, KEYWORD_LIST_MAX);
  assert.deepEqual(all.engines[0], { prefix: "@", keyword: "gh", name: KEYWORDS.gh.name });
  // A bare @ lists keywords only, a bare ! bangs only; a filter ranks keyword prefixes first.
  assert.ok(keywordQuery("@").engines.every((e) => e.prefix === "@"));
  assert.ok(keywordQuery("!").engines.every((e) => e.prefix === "!"));
  assert.deepEqual(keywordQuery("@do").engines.slice(0, 2).map((e) => e.keyword), ["docs", "docker"]);
  assert.ok(keywordQuery("? git").engines.some((e) => e.keyword === "gitlab"));
  assert.deepEqual(keywordQuery("@nothing-like-this").engines, []);
  assert.deepEqual(keywordQuery("@gh tokio spawn"), {
    kind: "search",
    prefix: "@",
    keyword: "gh",
    name: KEYWORDS.gh.name,
    query: "tokio spawn",
    url: "https://github.com/search?type=code&q=tokio%20spawn",
  });
  assert.equal(keywordQuery("Guadeloupe !we").url, "https://en.wikipedia.org/w/index.php?search=Guadeloupe");
  assert.equal(keywordQuery("!W a&b").url, "https://fr.wikipedia.org/w/index.php?search=a%26b");
  // Commands and unknown engines fall through to the normal list.
  for (const q of ["", "hard reload", "@nope words", "!zz words", "a ? b"]) assert.equal(keywordQuery(q), null, q);
});

test("web pages cannot spend the AI key or read page text through the hub", async () => {
  const { browser } = fakeBrowser();
  const bg = createBackground(browser, offlineDeps());
  const fromPage = { tab: { id: 3, url: "https://evil.example/" }, url: "https://evil.example/" };
  const refused = await bg.handleMessage({ type: MSG.RPC, method: "browser.ai.chat", params: { messages: [] } }, fromPage);
  assert.equal(refused.ok, false);
  assert.match(refused.error, /only available to OxideFox's own pages/);
  const text = await bg.handleMessage({ type: MSG.PAGE_TEXT }, fromPage);
  assert.equal(text.ok, false);
  // The settings page in a tab is an extension page: not refused by the guard.
  const fromSettings = { tab: { id: 4, url: "moz-extension://uuid/pages/settings.html" }, url: "moz-extension://uuid/pages/settings.html" };
  const passed = await bg.handleMessage({ type: MSG.RPC, method: "browser.ai.get" }, fromSettings);
  assert.doesNotMatch(String(passed.error ?? ""), /own pages/);
  const sidebar = await bg.handleMessage({ type: MSG.RPC, method: "browser.ai.get" }, {});
  assert.doesNotMatch(String(sidebar.error ?? ""), /own pages/);
});

test("agents: open goes to a new background tab that the agent keeps; prompts bring their tab forward", async () => {
  const { browser, sentToTabs, created } = fakeBrowser();
  browser.tabs.get = async (id) => ({ id, url: id === 99 ? "https://developer.mozilla.org/" : "http://localhost:3000/", windowId: 1, status: "complete" });
  const updated = [];
  browser.tabs.update = async (id, o) => updated.push([id, o]);
  const bg = createBackground(browser, offlineDeps());
  const first = await bg.runAgentJob({ agent: "claude", request: { open: "https://developer.mozilla.org/", actions: [] } });
  assert.deepEqual(created.at(-1), { url: "https://developer.mozilla.org/", active: false });
  assert.equal(first.tabId, 99);
  assert.deepEqual(sentToTabs.at(-1), { tabId: 99, message: { type: MSG.ACTION, action: "agent-act", params: { agent: "claude", actions: [], fingerprint: undefined } } });
  assert.deepEqual([first.denied, first.allowed], [0, 0]);
  // The next request acts on the agent's tab, not the active one.
  await bg.runAgentJob({ agent: "claude", request: { actions: [{ type: "read", target: "n1" }], fingerprint: "ab" } });
  assert.equal(sentToTabs.at(-1).tabId, 99);
  // Another agent without a tab uses the active tab.
  await bg.runAgentJob({ agent: "codex", request: {} });
  assert.equal(sentToTabs.at(-1).tabId, 7);
  // javascript: is never opened.
  await bg.runAgentJob({ agent: "x", request: { open: "javascript:alert(1)" } });
  assert.equal(created.length, 1);
  // A content script asks for its tab to come forward before a prompt.
  const shown = await bg.handleMessage({ type: MSG.SHOW_TAB }, { tab: { id: 99, windowId: 1, url: "https://developer.mozilla.org/" } });
  assert.equal(shown.ok, true);
  assert.deepEqual(updated[0], [99, { active: true }]);
  // Pages cannot manage agents.
  const refused = await bg.handleMessage({ type: MSG.AGENTS, unblock: "claude" }, { tab: { id: 7 }, url: "http://localhost:3000/" });
  assert.equal(refused.ok, false);
});

test("agents never act on banks, payment services or card forms (I07)", async () => {
  const { browser, sentToTabs, created } = fakeBrowser();
  browser.tabs.get = async (id) => ({ id, url: "https://www.paypal.com/myaccount/transfer", windowId: 1, status: "complete" });
  const bg = createBackground(browser, offlineDeps());
  const before = sentToTabs.length;
  const reply = await bg.runAgentJob({ agent: "claude", request: { open: "https://www.paypal.com/myaccount/transfer", actions: [{ type: "click", target: "n3" }] } });
  assert.equal(created.length, 1, "the page may open: the user sees where the agent wanted to go");
  assert.equal(sentToTabs.length, before, "nothing reaches the page");
  assert.equal(reply.ok, false);
  assert.equal(reply.refused, "bank");
  assert.match(reply.error, /never lets an agent act on a bank or payment service \(www\.paypal\.com\)/);
  assert.deepEqual([reply.denied, reply.allowed], [0, 0]);
});

test("the sidebar lists the sites agents may act on, saved in the launcher (I07)", async () => {
  const { browser } = fakeBrowser();
  browser.tabs.query = async () => [{ id: 7, url: "https://github.com/x", active: true, windowId: 1 }];
  const bg = createBackground(browser, offlineDeps());
  let rules = { "z.org": "read" };
  const asked = [];
  bg.daemon.call = async (method, params) => {
    asked.push(method);
    if (method === "browser.config.set") rules = params.values.agent_permissions;
    if (method === "browser.agent.status") return { via: "daemon", result: { available: true, blocked: [] } };
    return { via: "daemon", result: { config: { agent_permissions: rules } } };
  };
  const sidebar = {};
  const on = await bg.handleMessage({ type: MSG.AGENTS, onlyListed: true, allowSite: true }, sidebar);
  assert.deepEqual(on, { ok: true, onlyListed: true, sites: [{ pattern: "github.com", mode: "confirm_all" }, { pattern: "z.org", mode: "read" }] });
  assert.deepEqual(rules, { "z.org": "read", "*": "deny", "github.com": "confirm_all" });
  const status = await bg.handleMessage({ type: MSG.AGENTS }, sidebar);
  assert.equal(status.onlyListed, true);
  assert.equal(status.sites.length, 2);
  assert.equal(status.status.available, true);
  const off = await bg.handleMessage({ type: MSG.AGENTS, onlyListed: false, forgetSite: "z.org" }, sidebar);
  assert.deepEqual(off, { ok: true, onlyListed: false, sites: [{ pattern: "github.com", mode: "confirm_all" }] });
  // A payment page is refused, and nothing is saved.
  const sets = asked.filter((m) => m === "browser.config.set").length;
  const pay = await bg.handleMessage({ type: MSG.AGENTS, allowSite: true, url: "https://checkout.stripe.com/c/pay/x" }, sidebar);
  assert.equal(pay.ok, false);
  assert.match(pay.error, /payment page/);
  assert.equal(asked.filter((m) => m === "browser.config.set").length, sets);
  // A page cannot list itself.
  const page = await bg.handleMessage({ type: MSG.AGENTS, allowSite: true }, { tab: { id: 7 }, url: "https://github.com/x" });
  assert.equal(page.ok, false);
  assert.deepEqual(rules, { "github.com": "confirm_all" });
  // A locked setting is said, not swallowed.
  bg.daemon.call = async (method) => {
    if (method === "browser.config.set") throw new Error("agent_permissions: locked (edit config.json to change it)");
    return { via: "daemon", result: { config: { agent_permissions: rules } } };
  };
  const locked = await bg.handleMessage({ type: MSG.AGENTS, onlyListed: true }, sidebar);
  assert.match(locked.error, /locked/);
  bg.daemon.call = async () => ({ via: "in-process", result: null });
  assert.match((await bg.handleMessage({ type: MSG.AGENTS, onlyListed: true }, sidebar)).error, /launcher is not running/);
});

test("the sidebar undoes what agents typed in the active tab, and logs it (I08)", async () => {
  const { browser, sentToTabs } = fakeBrowser();
  const bg = createBackground(browser, offlineDeps());
  const logged = [];
  bg.daemon.call = async (method, params) => (logged.push([method, params]), { via: "daemon", result: {} });
  browser.tabs.sendMessage = async (tabId, message) => (sentToTabs.push({ tabId, message }), { ok: true, restored: 2, gone: 1, kept: 0, site: "https://example.org" });
  const reply = await bg.handleMessage({ type: MSG.AGENTS, undoTyping: true }, {});
  assert.deepEqual(reply, { ok: true, restored: 2, gone: 1, kept: 0 });
  assert.equal(sentToTabs.at(-1).message.action, "agent-undo");
  assert.deepEqual(logged, [["browser.agent.log", { entry: { action: "undo", agent: "user", status: "applied", origin: "https://example.org", reason: "2 field(s) restored" } }]]);
  // Nothing to undo: nothing logged.
  browser.tabs.sendMessage = async () => ({ ok: true, restored: 0, gone: 0, kept: 0, site: "https://example.org" });
  assert.equal((await bg.handleMessage({ type: MSG.AGENTS, undoTyping: true }, {})).restored, 0);
  assert.equal(logged.length, 1);
  // A browser page cannot be undone in, and says why.
  browser.tabs.query = async () => [{ id: 3, url: "about:addons", active: true }];
  const refused = await bg.handleMessage({ type: MSG.AGENTS, undoTyping: true }, {});
  assert.equal(refused.ok, false);
});

test("agents: a new tab is used only once it has left about:blank (Firefox reports it complete first)", async () => {
  const { browser, sentToTabs } = fakeBrowser();
  let calls = 0;
  browser.tabs.get = async (id) => {
    calls += 1;
    return calls < 3 ? { id, url: "about:blank", windowId: 1, status: "complete" } : { id, url: "https://example.org/", windowId: 1, status: "complete" };
  };
  const timers = { setTimeout: (f) => (f(), 0) };
  const bg = createBackground(browser, { ...offlineDeps(), timers });
  const reply = await bg.runAgentJob({ agent: "e2e", request: { open: "https://example.org/", actions: [] } });
  assert.ok(calls >= 3);
  assert.equal(reply.tabId, 99);
  assert.equal(sentToTabs.at(-1).tabId, 99, "the page got the request instead of a 'cannot run here' refusal");
});

test("a tab moves to another profile through the launcher, then closes here", async () => {
  const { browser } = fakeBrowser();
  const removed = [];
  const made = [];
  browser.tabs.remove = async (id) => removed.push(id);
  browser.menus.create = (item) => made.push(item);
  browser.menus.remove = async () => {};
  const bg = createBackground(browser, offlineDeps());
  const calls = [];
  bg.daemon.call = async (method, params) => {
    calls.push({ method, params });
    if (method === "browser.users.get") return { via: "daemon", result: { current: "Travail", users: ["Travail", "Perso"], canOpen: true } };
    return { via: "daemon", result: { opened: true } };
  };
  // The submenu lists the other profiles only.
  assert.deepEqual(await bg.refreshProfileMenu({ contexts: ["tab"] }), ["default", "Perso"]);
  assert.deepEqual(made.map((m) => [m.id, m.parentId]), [["move-to-profile:default", "move-to-profile"], ["move-to-profile:Perso", "move-to-profile"]]);
  assert.deepEqual(await bg.refreshProfileMenu({ contexts: ["page"] }), [], "only the tab menu");
  const moved = await bg.handleMenu({ menuItemId: "move-to-profile:Perso" }, { id: 12, url: "https://mail.example/inbox" });
  assert.deepEqual([moved.ok, moved.moved], [true, "Perso"]);
  assert.deepEqual(calls.at(-1), { method: "browser.users.open", params: { name: "Perso", url: "https://mail.example/inbox" } });
  assert.deepEqual(removed, [12]);
  // Local and privileged pages stay put.
  assert.equal((await bg.handleMenu({ menuItemId: "move-to-profile:Perso" }, { id: 13, url: "about:config" })).ok, false);
  // The launcher could not open it: the tab is kept.
  bg.daemon.call = async () => ({ via: "daemon", result: { opened: false } });
  assert.equal((await bg.moveToProfile("Perso", { id: 14, url: "https://a.test/" })).ok, false);
  assert.deepEqual(removed, [12]);
});

test("the HUD follows the browser's light or dark theme, with readable contrast", async () => {
  const { OVERLAY_CSS } = await import("../src/hud/overlay.mjs");
  const light = OVERLAY_CSS.slice(OVERLAY_CSS.indexOf("@media (prefers-color-scheme: light)"));
  assert.ok(light.length > 100, "a light-theme block exists");
  for (const sel of [".panel", ".bar", "button", "input", ".toast"]) assert.ok(light.includes(sel), sel);
  // Relative luminance contrast of the light theme's main pairs (WCAG AA: 4.5).
  const lum = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  for (const [fg, bg] of [["#18181b", "#ffffff"], ["#18181b", "#f4f4f5"], ["#52525b", "#f4f4f5"], ["#ffffff", "#c2410c"], ["#92400e", "#f4f4f5"]]) assert.ok(ratio(fg, bg) >= 4.5, `${fg} on ${bg}: ${ratio(fg, bg).toFixed(2)}`);
});

test("the background page loads m11 and m13 only when a command needs them", async () => {
  const source = await readFile(new URL("../src/hud/background.mjs", import.meta.url), "utf8");
  for (const slot of ["m11-raycast-command-bar", "m13-git-repo-workspaces"]) {
    assert.ok(!new RegExp(`^import .*${slot}`, "m").test(source), `${slot} is not a static import`);
    assert.ok(source.includes(`import("../capabilities/${slot}/index.mjs")`), `${slot} loads on demand`);
  }
});

test("downloads: a network cut resumes by itself (3 tries, later each time), and the last file is checked against the page", async () => {
  const { RESUME_DELAYS_MS, resumeDelay, latestFinished, baseName, publishedHashes, downloadVerdict, HASH_LINES_PROBE } = await import("../src/hud/download-model.mjs");
  // Model: only network errors on a resumable download, three times.
  const cut = { state: "interrupted", error: "NETWORK_FAILED", canResume: true };
  assert.deepEqual([0, 1, 2, 3].map((n) => resumeDelay(cut, n)), [5000, 20000, 60000, null]);
  assert.deepEqual(RESUME_DELAYS_MS, [5000, 20000, 60000]);
  assert.equal(resumeDelay({ ...cut, error: "USER_CANCELED" }, 0), null, "cancelled by the user");
  assert.equal(resumeDelay({ ...cut, error: "FILE_NO_SPACE" }, 0), null, "a full disk is not retried");
  assert.equal(resumeDelay({ ...cut, canResume: false }, 0), null);
  assert.equal(resumeDelay({ ...cut, error: "SERVER_FAILED" }, 0), 5000);
  assert.equal(resumeDelay({ ...cut, state: "in_progress" }, 0), null);
  assert.equal(latestFinished([{ id: 1, state: "complete", filename: "/d/a", endTime: "2026-12-01T10:00:00Z" }, { id: 2, state: "complete", filename: "/d/b", endTime: "2026-12-01T11:00:00Z" }, { id: 3, state: "complete", filename: "/d/c", exists: false, endTime: "2026-12-01T12:00:00Z" }, { id: 4, state: "in_progress", filename: "/d/e" }])?.id, 2);
  assert.equal(latestFinished([]), null);
  assert.equal(resumeDelay(cut, -1), 5000, "a bad count counts as none");
  assert.equal(resumeDelay(cut, 1.5), 5000);
  assert.equal(resumeDelay(cut, 0), 5000);
  assert.equal(latestFinished([{ id: 9, state: "complete", filename: "/d/old", endTime: "2026-12-01T09:00:00Z" }, { id: 3, state: "complete", filename: "/d/new", endTime: "2026-12-01T10:00:00Z" }])?.id, 3, "by end time, not by id");
  assert.equal(latestFinished([{ id: 3, state: "complete", filename: "/d/a" }, { id: 9, state: "complete", filename: "/d/b" }])?.id, 9, "no end time: the newest id");
  assert.equal(latestFinished([{ id: 3, state: "complete", filename: "/d/a", endTime: "2026-12-01T10:00:00Z" }, { id: 9, state: "complete", filename: "/d/b", endTime: "2026-12-01T10:00:00Z" }])?.id, 9, "same end time: the newest id");
  assert.equal(latestFinished([{ id: 3, state: "complete", filename: "/d/a", endTime: "2026-12-01T10:00:00Z" }, { id: 9, state: "complete", filename: "/d/b" }])?.id, 3, "a known end time beats none");
  assert.equal(baseName("C:\\Users\\me\\Downloads\\setup.exe"), "setup.exe");
  const good = "a".repeat(64);
  const bad = "b".repeat(64);
  const sums = `${bad}  other.zip\n${good.toUpperCase()}  tool-1.2.zip\n${"c".repeat(65)} too long`;
  assert.deepEqual(publishedHashes(sums, "tool-1.2.zip"), { all: [bad, good], forFile: [good] });
  assert.equal(downloadVerdict(good, sums, "tool-1.2.zip").state, "match");
  assert.equal(downloadVerdict(bad.replace(/b/g, "d"), sums, "tool-1.2.zip").state, "mismatch");
  assert.equal(downloadVerdict(good, `${bad}  other.zip`, "tool-1.2.zip").state, "other");
  assert.equal(downloadVerdict(good, "Download tool 1.2", "tool-1.2.zip").state, "absent");
  assert.match(downloadVerdict(good, sums, "tool-1.2.zip", "fr-FR").line, /identique/);
  // The page script sends only the lines holding a SHA-256 (H06), the
  // selection first, whatever the page's size.
  const probe = (selection, body) => new Function("getSelection", "document", `return ${HASH_LINES_PROBE};`)(() => selection, { body: body == null ? null : { innerText: body } });
  const big = `${"filler line\n".repeat(300000)}${good}  tool-1.2.zip\r\nend`;
  assert.ok(big.length > 3000000);
  assert.equal(probe("", big), `${good}  tool-1.2.zip`);
  assert.equal(downloadVerdict(good, probe("", big), "tool-1.2.zip").state, "match", "a hash past the old 2,000,000-character cut");
  assert.equal(probe(`${bad}  picked`, big), `${bad}  picked`, "the selection wins");
  assert.equal(probe("", null), "");
  assert.equal(probe("", `${"x".repeat(5000)}${good}  tool-1.2.zip${"y".repeat(5000)}`), `${"x".repeat(2000)}${good}  tool-1.2.zip${"y".repeat(2000 - 78)}`, "a long line keeps 2,000 characters around its hash");
  assert.equal(probe("", `${good}${"y".repeat(5000)}`), `${good}${"y".repeat(2000 - 64)}`);
  assert.equal(probe("", `${good}\n`.repeat(600)).split("\n").length, 500, "500 lines at most");

  // Background: the real listeners and the command, with a fake launcher.
  const { browser } = fakeBrowser();
  const changed = [];
  const resumed = [];
  const items = {
    1: { id: 1, state: "interrupted", error: "NETWORK_FAILED", canResume: true },
    2: { id: 2, state: "interrupted", error: "USER_CANCELED", canResume: true },
  };
  const finished = [{ id: 5, state: "complete", filename: "/home/me/Downloads/tool-1.2.zip", referrer: "https://tool.example/download", endTime: "2026-12-01T11:00:00Z" }];
  browser.downloads = {
    onChanged: { addListener: (f) => changed.push(f) },
    search: async (q) => (q.id != null ? [items[q.id]] : finished),
    resume: async (id) => resumed.push(id),
    show: async () => {},
  };
  const waits = [];
  const copied = [];
  const timers = { setTimeout: (f, ms) => (waits.push({ f, ms }), 0), clearTimeout: () => {}, setInterval: () => 0 };
  const bg = createBackground(browser, { ...offlineDeps(), timers, clipboard: { writeText: async (t) => copied.push(t) } });
  await bg.install();
  const settle = () => new Promise((r) => setImmediate(r));
  for (const f of changed) f({ id: 1, state: { current: "interrupted" } });
  for (const f of changed) f({ id: 1, state: { current: "interrupted" } });
  for (const f of changed) f({ id: 2, state: { current: "interrupted" } });
  await settle();
  const resumeWaits = waits.filter((w) => RESUME_DELAYS_MS.includes(w.ms));
  assert.deepEqual(resumeWaits.map((w) => w.ms), [5000], "one wait for the network cut, none twice, none for a cancelled one");
  resumeWaits[0].f();
  assert.deepEqual(resumed, [1]);
  for (const f of changed) f({ id: 1, state: { current: "interrupted" } });
  await settle();
  assert.deepEqual(waits.filter((w) => RESUME_DELAYS_MS.includes(w.ms)).map((w) => w.ms), [5000, 20000], "the second cut waits longer");

  const asked = [];
  bg.daemon.call = async (method, params) => (asked.push([method, params]), { result: { sha256: good, bytes: 42 } });
  // The download page is still open: its text is read there.
  browser.tabs.query = async () => [{ id: 7, url: "http://localhost:3000/", active: true }, { id: 12, url: "https://tool.example/download" }];
  const read = [];
  browser.tabs.executeScript = async (tabId) => (read.push(tabId), [sums]);
  const matched = await bg.runCommand("verify-download", { tabId: 7 });
  assert.equal(matched.ok, true);
  assert.equal(matched.state, "match");
  assert.deepEqual(asked, [["browser.download.hash", { path: "/home/me/Downloads/tool-1.2.zip" }]]);
  assert.deepEqual(read, [12], "the page the file came from, not the active tab");
  assert.deepEqual(copied, [], "nothing copied on a match");
  browser.tabs.executeScript = async () => [`${bad}  tool-1.2.zip`];
  const replaced = await bg.runCommand("verify-download", { tabId: 7 });
  assert.equal(replaced.ok, false);
  assert.equal(replaced.state, "mismatch");
  assert.match(replaced.error, /Do not open it/);
  browser.tabs.executeScript = async () => ["no checksum here"];
  const absent = await bg.runCommand("verify-download", { tabId: 7 });
  assert.equal(absent.state, "absent");
  assert.deepEqual(copied, [good], "its SHA-256 is copied to compare by hand");
  bg.daemon.call = async () => Promise.reject(new Error("offline"));
  assert.match((await bg.runCommand("verify-download", { tabId: 7 })).error, /launcher/);
  finished.length = 0;
  assert.equal((await bg.runCommand("verify-download", { tabId: 7 })).error, "No finished download to check.");
  bg.daemon.stop();
});

test("the API sandbox opens from the command bar, from the page's address, and only HUD pages may send", async () => {
  const { browser, created } = fakeBrowser();
  const bg = createBackground(browser, offlineDeps());
  const r = await bg.runCommand("api-sandbox", { tabId: 7 });
  assert.equal(r.ok, true);
  assert.equal(r.openedTab, 99);
  assert.equal(created.at(-1).url, `moz-extension://uuid/pages/api.html?url=${encodeURIComponent("http://localhost:3000/")}`);
  // Not from an about: page.
  await bg.runCommand("api-sandbox", { tabId: 9 });
  assert.equal(created.at(-1).url, "moz-extension://uuid/pages/api.html");
  // A content script (a web page) cannot make the launcher send requests.
  const asked = [];
  bg.daemon.call = async (method, params) => (asked.push([method, params]), { result: { status: 200 }, via: "daemon" });
  const refused = await bg.handleMessage({ type: MSG.RPC, method: "browser.http.send", params: { url: "https://x.example" } }, { tab: { id: 7 }, url: "https://evil.example/" });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /only available to OxideFox's own pages/);
  assert.deepEqual(asked, []);
  const sent = await bg.handleMessage({ type: MSG.RPC, method: "browser.http.send", params: { url: "https://x.example" } }, { url: "moz-extension://uuid/pages/api.html" });
  assert.equal(sent.ok, true);
  assert.deepEqual(asked, [["browser.http.send", { url: "https://x.example" }]]);
});

test("web pages can load only the modules the page script imports, nothing more", async () => {
  // A web-accessible file can be loaded by any page that learns the
  // extension's address; the background, the daemon client and the AI code
  // must not be among them. The list must still hold every module
  // content.mjs imports, or the in-page HUD breaks.
  const { readFileSync } = await import("node:fs");
  const { dirname, join, normalize } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = fileURLToPath(new URL("..", import.meta.url));
  const seen = new Set();
  const queue = ["src/hud/content.mjs"];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(join(root, file), "utf8");
    for (const m of text.matchAll(/(?:import|export)\s[^;]*?from\s*["'](\.[^"']+)["']|import\(\s*["'](\.[^"']+)["']/g)) {
      queue.push(normalize(join(dirname(file), m[1] ?? m[2])).replaceAll("\\", "/"));
    }
  }
  const war = manifest.web_accessible_resources.filter((r) => r.startsWith("src/"));
  assert.ok(!war.some((r) => r.includes("*")), "no wildcard: list the modules");
  assert.deepEqual([...war].sort(), [...seen].sort());
  for (const secret of ["src/hud/background.mjs", "src/hud/daemon-client.mjs", "src/hud/ai-model.mjs"]) assert.ok(!war.includes(secret), secret);
});

test("no blocking request listener wakes the extension for every page", async () => {
  // A blocking listener holds each navigation until the extension process
  // answers: focus and containers listen to their own sites only, and View
  // as Device to its own window.
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/hud/background.mjs", import.meta.url), "utf8");
  const wide = [...source.matchAll(/addListener\??\.?\(([\s\S]{0,400}?)\["blocking"/g)].map((m) => m[1]).filter((args) => args.includes("<all_urls>") && !args.includes("windowId"));
  assert.deepEqual(wide, []);
  const { CONTAINER_PATTERNS, CONTAINER_GROUPS, sitePatterns } = await import("../src/hud/container-model.mjs");
  assert.deepEqual(sitePatterns(["paypal.com"]), ["*://paypal.com/*", "*://*.paypal.com/*"]);
  for (const host of [...CONTAINER_GROUPS.bank.hosts, ...CONTAINER_GROUPS.mail.hosts]) assert.ok(CONTAINER_PATTERNS.includes(`*://*.${host}/*`), host);
});

test("H14: the DevTools console drain slows to 8 s on a quiet page and is back to 1 s on an error", async () => {
  const { nextDrainDelay, DRAIN_MS } = await import("../src/hud/devtools-bridge.mjs");
  let delay = DRAIN_MS.min;
  const seen = [];
  for (let i = 0; i < 6; i += 1) seen.push((delay = nextDrainDelay(delay, 0)));
  assert.deepEqual(seen, [2000, 4000, 8000, 8000, 8000, 8000]);
  assert.equal(nextDrainDelay(8000, 3), 1000);
  assert.equal(nextDrainDelay(Number.NaN, 0), 1000);
  const { readFile } = await import("node:fs/promises");
  const page = await readFile(new URL("../devtools/devtools.mjs", import.meta.url), "utf8");
  assert.ok(!/^\s*import\s/m.test(page) && page.length < 1024, "the page loaded with every DevTools window only registers the panel");
  const panel = await readFile(new URL("../devtools/panel.mjs", import.meta.url), "utf8");
  assert.ok(!panel.includes("setInterval("), "no fixed-pace loop in the panel");
});

test("a HUD page opened before the background page asks again instead of staying broken", async () => {
  const { untilAnswered, retryDelay } = await import("../src/hud/retry.mjs");
  assert.deepEqual([0, 1, 2, 3, 4, 9].map((n) => retryDelay(n)), [250, 500, 1000, 2000, 2000, 2000]);
  const pauses = [];
  const sleep = async (ms) => void pauses.push(ms);
  let calls = 0;
  const misses = [];
  const got = await untilAnswered(
    async () => {
      calls += 1;
      if (calls === 1) throw new Error("Could not establish connection. Receiving end does not exist.");
      if (calls === 2) return undefined;
      return { state: "online" };
    },
    { sleep, onMiss: (n) => misses.push(n) },
  );
  assert.deepEqual(got, { value: { state: "online" }, tries: 3 });
  assert.deepEqual(misses, [0, 1]);
  assert.deepEqual(pauses, [250, 500]);
  const never = await untilAnswered(async () => null, { tries: 3, sleep });
  assert.deepEqual(never, { value: null, tries: 3 });
  const source = await readFile(new URL("../sidebar/sidebar.mjs", import.meta.url), "utf8");
  assert.match(source, /untilAnswered\(\(\) => send\(\{ type: MSG\.STATUS \}\)/, "the sidebar waits for the background page");
});

test("no style sheet mixes a CSS-wide keyword into a shorthand (the whole line would be dropped)", async () => {
  // `font: 12.5px/1.4 inherit` is invalid, so the browser ignored it and the
  // in-page panel's fields never got their size. `inherit`, `initial`,
  // `unset` and `revert` must stand alone in a declaration.
  const { readdir } = await import("node:fs/promises");
  const root = new URL("..", import.meta.url);
  const files = [];
  const walk = async (dir) => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === "tests" || e.name === "vendor") continue;
      const url = new URL(e.name + (e.isDirectory() ? "/" : ""), dir);
      if (e.isDirectory()) await walk(url);
      else if (/\.(css|mjs|html)$/.test(e.name)) files.push(url);
    }
  };
  await walk(root);
  const bad = [];
  for (const file of files) {
    const text = await readFile(file, "utf8");
    for (const m of text.matchAll(/(?<![\w-])([a-z-]+)\s*:\s*([^;{}"'`\n]*?\b(?:inherit|initial|unset|revert)\b[^;{}"'`\n]*);/g)) {
      const value = m[2].replace(/!important/, "").trim();
      if (!/^(inherit|initial|unset|revert|revert-layer)$/.test(value) && !/var\(|currentcolor/i.test(value)) bad.push(`${file.pathname.split("browser-ui/")[1]}: ${m[1]}: ${value}`);
    }
  }
  assert.deepEqual(bad, []);
});

test("a failure nobody caught on a HUD page is shown once, in plain words, and goes away", async () => {
  const { failureText, showUncaughtFailures } = await import("../src/hud/page-errors.mjs");
  const quota = Object.assign(new Error("QuotaExceededError: storage quota exceeded"), { name: "QuotaExceededError" });
  assert.match(failureText(quota, "fr-FR"), /stockage du profil est plein/);
  assert.match(failureText(quota, "en-US"), /storage is full/);
  assert.match(failureText(new Error("Could not establish connection. Receiving end does not exist."), "en"), /not answering/);
  assert.equal(failureText(undefined, "fr"), "Une action n'a pas abouti.");
  assert.equal(failureText("boom", "en"), "Something did not go through: boom");
  assert.ok(failureText(new Error("x".repeat(5000)), "en").length < 220, "a huge message is cut");
  // A minimal window: one listener, a body that collects children.
  const listeners = {};
  const children = [];
  const el = () => {
    const node = { dataset: {}, style: {}, children: [], attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, append(...c) { this.children.push(...c); }, addEventListener(t, f) { this.onclick = f; }, remove() { children.splice(children.indexOf(node), 1); } };
    return node;
  };
  const win = {
    navigator: { language: "en-US" },
    document: { documentElement: { lang: "fr" }, createElement: el, body: { append: (n) => children.push(n) } },
    addEventListener: (t, f) => { listeners[t] = f; },
    removeEventListener: (t) => { delete listeners[t]; },
  };
  const stop = showUncaughtFailures(/** @type {any} */ (win), { ms: 20 });
  listeners.unhandledrejection({ reason: quota });
  listeners.unhandledrejection({ reason: quota });
  assert.equal(children.length, 1, "the same failure is not stacked");
  assert.equal(children[0].attrs.role, "status");
  assert.match(children[0].children[0].textContent, /plein/);
  children[0].children[1].onclick();
  assert.equal(children.length, 0, "the button closes it");
  listeners.unhandledrejection({ reason: new Error("x") });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(children.length, 0, "it closes on its own");
  stop();
  assert.equal(listeners.unhandledrejection, undefined);
});

test("every HUD page shows its uncaught failures", async () => {
  const { readdir } = await import("node:fs/promises");
  const pages = (await readdir(new URL("../pages/", import.meta.url))).filter((f) => f.endsWith(".mjs")).map((f) => `../pages/${f}`);
  for (const file of [...pages, "../sidebar/sidebar.mjs", "../devtools/panel.mjs"]) {
    const text = await readFile(new URL(file, import.meta.url), "utf8");
    assert.match(text, /^showUncaughtFailures\(window\);$/m, file);
  }
});

test("m08: a response nested 20,000 levels deep gives code, not a stack overflow", () => {
  let body = { token: "secret", id: 1 };
  for (let i = 0; i < 20_000; i++) body = { child: body };
  const out = generate({ sample: body });
  assert.ok(out.notes.some((n) => /Nesting deeper than \d+ levels/.test(n)));
  const mock = Object.entries(out.files ?? {}).find(([name]) => name.endsWith("mock.rs"))?.[1] ?? JSON.stringify(out);
  assert.ok(!mock.includes("secret"), "the deep secret is not written out");
});
