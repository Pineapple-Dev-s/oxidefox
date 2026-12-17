/**
 * background.mjs
 *
 * The HUD's privileged hub (loaded by `background/background.html`). It owns
 * the daemon connection, routes runtime messages, runs keyboard commands and
 * context-menu entries, and performs the actions that need WebExtension APIs
 * (browsing data, tabs, windows, screenshots, color scheme).
 *
 * Everything is built by {@link createBackground} around an injected
 * `browser` object, so the router is unit-tested in Node with a fake.
 */

import { HudDaemon } from "./daemon-client.mjs";
import { radarPorts, dockerSummary, keywordQuery } from "./dev-model.mjs";
import { MSG, WHERE, KEYBOARD, MENUS, menuTitle, planCommand, isHudMessage, isScriptableUrl, extensionOnlyMethod, daemonUrl, DEFAULT_DAEMON_PORT } from "./protocol.mjs";
import { LIVE_LOOK_KEY, BANGS, SEARCH_WITH, SEARCH_WITH_PREFIX, searchWithUrl, isOnionUrl, loadCustomBangs } from "./start-model.mjs";
import { pageScriptMatches, sleepCandidates, UNSENT_INPUT_PROBE, sleepMinutes, SLEEP_CHECK_MS, overBudget, awakeLimit } from "./memory-model.mjs";
import { createAgentLoop, httpRpc, OPEN_TIMEOUT_MS } from "./agent-act.mjs";
import { CONFIRM_WAIT_MS, confirmPageUrl, confirmReply, isConfirmAnswer, newNonce } from "./confirm-model.mjs";
import { rankLocal, openableUrl } from "./local-search.mjs";
import { BATTERY_KEY, POWER_CHECK_MS, batteryMode, batteryPlan } from "./power-model.mjs";
import { READING_KEY, READING_DAYS_KEY, DWELL_MS, PAGE_TEXT_MAX, readingDays, mayRemember, readingKey, remember, prune } from "./reading-model.mjs";
import { searchPageRedirect } from "./search-model.mjs";
import { LIBRARY_KEYS, addToReadingList, savableUrl, startupTabs } from "./library-model.mjs";
import { OFFLINE_KEY, addCopy } from "./offline-model.mjs";
import { DEVICES, deviceByKey, deviceUserAgent, deviceViewable, firstWindow, fitWindow, geckoMajor } from "./device-model.mjs";
import { AGENT_SHOTS_KEY, AGENT_SHOTS_ON_KEY, AGENT_SHOT_LIMITS, addShot, mayPicture, shotScale } from "./agent-shots-model.mjs";
import { lookalikeOf, onSite, passwordSite, PHISHED, visitedBefore } from "./guard-model.mjs";
import { listedSites, onlyListed, withOnlyListed, withoutSite, withSite } from "./agent-sites-model.mjs";
import { agentForbidden, AUTO_CONTAINERS_KEY, CONTAINER_GROUPS, CONTAINER_PATTERNS, containerMode, isolationFor, sitePatterns } from "./container-model.mjs";
import { NOTES_KEY, noteFor, withNote, notePrompt } from "./notes-model.mjs";
import { forgetTargets, onHosts, TABLE_PROBE, tableToCsv, fileNameFor, VITALS_PROBE, vitalsVerdict, PAGE_SIZE_PROBE, fullPagePlan, tomorrowAt, MAX_REMINDERS, splitDue, WATCH_LIMITS, pageFingerprint, isDistraction, DISTRACTIONS, editorUrl, cloneTarget, vscodeUrl, FINGERPRINT_PROBE, fingerprintVerdict } from "./tools-model.mjs";
import { A11Y_PROBE, a11ySummary } from "./a11y-model.mjs";
import { resumeDelay, latestFinished, baseName, downloadVerdict, HASH_LINES_PROBE } from "./download-model.mjs";
import { NO_TAB, CONNECTIONS_IDLE_MS, recordConnection, connectionRows } from "./connections-model.mjs";
import { MACROS_KEY, addStep, macrosFor, nextMacroName, saveMacro, sameSite } from "./macro-model.mjs";
import { TAB_TEXT_PROBE, buildMessages, isLocalEndpoint, looksInjected, tabsToRead } from "./ai-model.mjs";
import { snapArea, snapRects, tabsToSnap } from "./snap-model.mjs";
import { SNIPPETS_KEY, snippetsFor, wrapScript } from "./snippet-model.mjs";
import { USAGE_KEY, recordUse } from "./usage-model.mjs";
import { uaCompatPatterns, withUserAgent, navigatorOverrideCode, historyCutoff, HISTORY_PRUNE_EVERY_MS, downloadsToPause, nextQueuedDownload } from "./site-compat.mjs";

/** Most m01 captures kept in `storage.local`. */
export const MAX_CAPTURES = 50;

/** Storage keys. */
export const KEYS = Object.freeze({
  settings: "oxidefox:settings",
  captures: "oxidefox:captures",
  panel: "oxidefox:panel",
  restore: "oxidefox:restore-windows",
  welcomed: "oxidefox:welcomed",
  /** "Remind me tomorrow": `{ url, title, due }` (ms), oldest first. */
  reminders: "oxidefox:reminders",
  /** Watched pages: `{ url, title, fingerprint, checked, changed }`. */
  watches: "oxidefox:watches",
  /** Sites (host names) where the HUD only loads on an explicit action. */
  hudOff: "oxidefox:hud:off",
  /** `true` while presentation mode hides the HUD on every page. */
  presenting: "oxidefox:hud:presenting",
});

/** m11 and m13 load on first use, so the background page starts lighter. */
let m11Module = null;
let m13Module = null;
const loadM11 = () => (m11Module ??= import("../capabilities/m11-raycast-command-bar/index.mjs"));
const loadM13 = () => (m13Module ??= import("../capabilities/m13-git-repo-workspaces/index.mjs"));

/** Context-menu entry that turns the HUD off (or back on) for a site. */
export const HUD_SITE_MENU = "hud-site-toggle";
/** Link context-menu entry that hands the link to Tor Browser. */
export const TOR_MENU = "open-in-tor";
/** Official Tor Browser download page, shown when it is not installed. */
export const TOR_DOWNLOAD = "https://www.torproject.org/download/";

/** Context-menu entry that hides (or shows again) the HUD everywhere. */
export const PRESENT_MENU = "hud-present-toggle";

/** Tab context-menu entry: move the tab to another OxideFox profile. */
export const PROFILE_MENU = "move-to-profile";
const PROFILE_MENU_PREFIX = `${PROFILE_MENU}:`;

/**
 * Turn the HUD off for `host` or, if already off, back on.
 * @param {unknown} list Stored host names.
 * @param {string} host
 * @returns {{ list: string[], off: boolean }}
 */
export function toggleHudSite(list, host) {
  const hosts = Array.isArray(list) ? list.filter((h) => typeof h === "string") : [];
  const h = String(host).toLowerCase();
  if (hosts.includes(h)) return { list: hosts.filter((x) => x !== h), off: false };
  return { list: [...hosts, h].sort(), off: true };
}

/** File types that run code when opened (Windows, macOS, Linux). */
export const EXECUTABLE_TYPES = Object.freeze([
  "exe", "msi", "msix", "appx", "bat", "cmd", "com", "scr", "pif", "cpl", "ps1", "vbs", "vbe", "js", "jse", "wsf", "hta", "lnk", "reg", "jar", "dmg", "pkg", "app", "sh", "run", "appimage", "deb", "rpm",
]);

/**
 * Whether a downloaded file runs code when opened (warned about once done).
 * @param {string} name file name or path
 * @returns {boolean}
 */
export function isExecutableName(name) {
  const base = String(name ?? "").split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 && EXECUTABLE_TYPES.includes(base.slice(dot + 1).toLowerCase());
}

/** How long after a settings restart the extra windows are reopened. */
export const RESTORE_WINDOW_MS = 5 * 60 * 1000;

/** Health refresh period while online, in milliseconds. */
export const HEALTH_EVERY_MS = 15000;
/** How often reminders and page watches are checked, while there are any. */
export const REMINDERS_EVERY_MS = 10 * 60_000;

/**
 * The tabs to close so each address stays open once: pinned tabs and the
 * active tab are always kept, otherwise the first tab of each address.
 * Addresses compare without their `#fragment`.
 * @param {Array<{ id: number, url?: string, pinned?: boolean, active?: boolean }>} tabs
 * @param {number} [keepId]  a tab to keep in any case (the current one)
 * @returns {number[]}
 */
export function duplicateTabIds(tabs, keepId) {
  const key = (url) => String(url ?? "").replace(/#.*$/, "");
  const keepers = new Map();
  // Preferred survivors first: the current tab, pinned tabs, the active tab.
  const rank = (t) => (t.id === keepId ? 0 : t.pinned ? 1 : t.active ? 2 : 3);
  const ordered = [...tabs].map((t, i) => ({ t, i })).sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i);
  const closing = [];
  for (const { t } of ordered) {
    const k = key(t.url);
    if (!k || k === "about:blank" || k === "about:newtab") continue;
    if (!keepers.has(k)) keepers.set(k, t.id);
    else if (!t.pinned && t.id !== keepId) closing.push(t.id);
  }
  return closing;
}

const ok = (fields = {}) => ({ ok: true, ...fields });
const fail = (error, fields = {}) => ({ ok: false, error: String(error?.message ?? error), ...fields });

/**
 * Build the background hub.
 * @param {any} browser  The WebExtension `browser` namespace (or a fake).
 * @param {{ WebSocketImpl?: typeof WebSocket, fetch?: typeof fetch, timers?: object, now?: () => number }} [deps]
 */
/** Open tabs from which OxideFox warns once (memory and attention). */
export const TAB_WARN_AT = 60;
/** The warning comes back only after dropping below this many tabs. */
export const TAB_REARM_BELOW = 45;

/**
 * Whether opening a tab crosses the open-tab warning, and the new
 * "already warned" state (one warning until the count drops well below).
 * @param {number} count Open tabs, every window.
 * @param {boolean} warned
 * @returns {{ notify: boolean, warned: boolean }}
 */
export function tabLimit(count, warned) {
  if (count < TAB_REARM_BELOW) return { notify: false, warned: false };
  if (count >= TAB_WARN_AT && !warned) return { notify: true, warned: true };
  return { notify: false, warned };
}

/** Length of a Zen-mode focus period (a Pomodoro), in minutes. */
export const FOCUS_MINUTES = 25;
/** Length of the break after it, in minutes. */
export const BREAK_MINUTES = 5;

/**
 * The HUD's background page: routes commands and messages, talks to the
 * daemon, sleeps tabs, hands `.onion` pages to Tor Browser.
 * @param {typeof globalThis.browser} browser the WebExtension API (a fake in tests)
 * @param {{ fetch?: typeof fetch, now?: () => number, timers?: object, WebSocketImpl?: Function }} [deps]
 *   injected dependencies; the real ones by default
 */
export function createBackground(browser, deps = {}) {
  const fetchImpl = deps.fetch ?? ((...a) => globalThis.fetch(...a));
  let previousWindowState = "normal";
  /** The Zen mode's focus timer (Pomodoro): pending timeout ids. */
  let focusTimers = [];
  /** Until when distracting sites are blocked (ms; 0: not in a focus run). */
  let focusUntil = 0;
  /** Stop the focus timer. */
  function stopFocus() {
    focusUntil = 0;
    browser.webRequest?.onBeforeRequest?.removeListener?.(focusGuard);
    const timers = deps.timers ?? globalThis;
    for (const id of focusTimers) timers.clearTimeout?.(id);
    focusTimers = [];
  }
  /**
   * Start the focus timer: a notification after {@link FOCUS_MINUTES} of
   * work, another when the {@link BREAK_MINUTES} break is over.
   */
  function startFocus() {
    stopFocus();
    focusUntil = (deps.now ?? Date.now)() + FOCUS_MINUTES * 60_000;
    // Only during the run, and only for the distracting sites.
    browser.webRequest?.onBeforeRequest?.addListener?.(focusGuard, { urls: sitePatterns(DISTRACTIONS), types: ["main_frame"] }, ["blocking"]);
    const timers = deps.timers ?? globalThis;
    const fr = String(browser.i18n?.getUILanguage?.() ?? "").startsWith("fr");
    const notify = (message) =>
      browser.notifications?.create?.(`focus:${Date.now()}`, { type: "basic", title: "OxideFox Zen", message, iconUrl: browser.runtime.getURL?.("icons/icon.svg") })?.catch?.(() => {});
    focusTimers.push(
      timers.setTimeout(() => {
        browser.webRequest?.onBeforeRequest?.removeListener?.(focusGuard);
        notify(fr ? `${FOCUS_MINUTES} minutes de concentration : faites une pause de ${BREAK_MINUTES} minutes.` : `${FOCUS_MINUTES} minutes of focus: take a ${BREAK_MINUTES}-minute break.`);
      }, FOCUS_MINUTES * 60_000),
      timers.setTimeout(() => notify(fr ? "Pause terminée : on s'y remet ?" : "Break over: back to it?"), (FOCUS_MINUTES + BREAK_MINUTES) * 60_000),
    );
  }

  const broadcast = (message) => {
    try {
      const sent = browser.runtime.sendMessage(message);
      sent?.catch?.(() => {});
    } catch {
      // No listener is open (sidebar closed): nothing to do.
    }
  };

  const paintBadge = (status) => {
    const action = browser.browserAction;
    if (!action) return;
    const text = status.state === "online" ? "" : status.state === "connecting" ? "…" : "off";
    action.setBadgeText?.({ text })?.catch?.(() => {});
    action.setBadgeBackgroundColor?.({ color: status.state === "online" ? "#10b981" : "#ff4f00" })?.catch?.(() => {});
    const detail = status.state === "online" ? `daemon online · ${status.latencyMs ?? "?"} ms` : `daemon ${status.state} — slots run in-process`;
    action.setTitle?.({ title: `OxideFox HUD — ${detail}` })?.catch?.(() => {});
  };

  const daemon = new HudDaemon({
    url: daemonUrl(DEFAULT_DAEMON_PORT),
    WebSocketImpl: deps.WebSocketImpl,
    timers: deps.timers,
    now: deps.now,
    onStatus: (status) => {
      paintBadge(status);
      broadcast({ type: MSG.STATUS_CHANGED, status });
    },
  });

  /**
   * The profile's daemon port, handed over by `oxidefox profile-build` through
   * the `3rdparty.Extensions` enterprise policy (`storage.managed`). Absent
   * when no policy is installed, which is the common case.
   */
  async function managedPort() {
    try {
      const { daemonPort } = (await browser.storage.managed?.get("daemonPort")) ?? {};
      if (daemonPort === undefined || daemonPort === null) return DEFAULT_DAEMON_PORT;
      daemonUrl(daemonPort); // validates
      return Number(daemonPort);
    } catch {
      return DEFAULT_DAEMON_PORT;
    }
  }

  async function settings(update) {
    const stored = (await browser.storage.local.get(KEYS.settings))?.[KEYS.settings] ?? {};
    const current = { daemonPort: await managedPort(), ...stored };
    if (!update) return current;
    const next = { ...current };
    if (update.daemonPort !== undefined) {
      daemonUrl(update.daemonPort); // validates
      next.daemonPort = Number(update.daemonPort);
    }
    await browser.storage.local.set({ [KEYS.settings]: next });
    if (next.daemonPort !== current.daemonPort) daemon.retarget(daemonUrl(next.daemonPort));
    return next;
  }

  async function activeTab() {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    return tab ?? null;
  }

  async function resolveTab(tabId) {
    if (typeof tabId === "number") return browser.tabs.get(tabId);
    return activeTab();
  }

  async function captures() {
    return (await browser.storage.local.get(KEYS.captures))?.[KEYS.captures] ?? [];
  }

  /**
   * Delete one capture (by its `at` time stamp) or, with `null`, all of them.
   * @param {number | null} at
   */
  async function forgetCaptures(at) {
    const list = at === null ? [] : (await captures()).filter((c) => c.at !== at);
    await browser.storage.local.set({ [KEYS.captures]: list });
    broadcast({ type: MSG.CAPTURES_CHANGED, captures: list });
    return ok({ captures: list });
  }

  async function saveCapture(capture, tab) {
    if (!capture || typeof capture !== "object") return fail("capture must be an object");
    const entry = {
      at: Date.now(),
      url: tab?.url ?? null,
      title: tab?.title ?? null,
      selector: capture.deepSelector ?? capture.selectorGroup ?? capture.selector ?? null,
      tag: capture.tag ?? null,
      prompt: typeof capture.prompt === "string" ? capture.prompt : "",
      palette: Array.isArray(capture.palette) ? capture.palette.slice(0, 8) : [],
    };
    const list = [entry, ...(await captures())].slice(0, MAX_CAPTURES);
    await browser.storage.local.set({ [KEYS.captures]: list });
    broadcast({ type: MSG.CAPTURES_CHANGED, captures: list });
    return ok({ count: list.length });
  }

  /**
   * A launcher host method (`browser.*`), or `null` when the launcher is not
   * reachable: these never fall back in-process.
   */
  async function hostCall(method, params = null) {
    try {
      const { result, via } = await daemon.call(method, params);
      return via === "daemon" ? result : null;
    } catch {
      return null;
    }
  }

  /**
   * What answers on local ports, read by the launcher (`browser.dev.probe`):
   * the extension's own pages may not reach local ports other than the
   * daemon's (X02). `null` when the launcher is not reachable.
   * @param {number[]} ports
   * @returns {Promise<object[] | null>}
   */
  const probeLocal =
    deps.probe ??
    (async (ports) => {
      const answer = await hostCall("browser.dev.probe", { ports, timeout_ms: 400 });
      return Array.isArray(answer?.probes) ? answer.probes : null;
    });

  async function workspaces() {
    const { group, RADAR_PORTS, MAX_PORTS } = await loadM13();
    const tabs = (await browser.tabs.query({})).filter((t) => typeof t.url === "string");
    // Ports published by Docker containers join the radar.
    const docker = await hostCall("browser.dev.docker");
    const ports = radarPorts(RADAR_PORTS, docker, MAX_PORTS);
    const probes = (await probeLocal(ports)) ?? ports.map((port) => ({ port, open: false }));
    const result = group({ tabs: tabs.map((t) => ({ url: t.url })), probes, ports });
    return ok({ result, docker, tabs: tabs.map((t) => ({ id: t.id, title: t.title ?? "", url: t.url, windowId: t.windowId, active: Boolean(t.active) })) });
  }

  /** The per-launch secret that lets the HUD answer agents' requests. */
  async function agentSecret() {
    try {
      const { agentSecret: secret } = (await browser.storage.managed?.get("agentSecret")) ?? {};
      return typeof secret === "string" && /^[0-9a-f]{32}$/.test(secret) ? secret : null;
    } catch {
      return null;
    }
  }

  /** Each agent's own tab (the last page it opened). */
  const agentTabs = new Map();

  /** Wait until a tab has loaded (or {@link OPEN_TIMEOUT_MS} passed). */
  async function loadedTab(tabId) {
    const timers = deps.timers ?? globalThis;
    const deadline = (deps.now ?? Date.now)() + OPEN_TIMEOUT_MS;
    let tab = await browser.tabs.get(tabId);
    // A new tab reports about:blank, already "complete", before it starts
    // loading the address it was created with.
    const loading = (t) => t?.status !== "complete" || !t?.url || t.url === "about:blank";
    while (loading(tab) && (deps.now ?? Date.now)() < deadline) {
      await new Promise((r) => timers.setTimeout(r, 250));
      tab = await browser.tabs.get(tabId).catch(() => null);
      if (!tab) throw new Error("the agent's tab was closed");
    }
    return tab;
  }

  /**
   * S03: ask the user, in a small window, to allow what an outside program
   * asked the launcher (`kind: "confirm"`). Resolves the bridge's answer:
   * allowed, refused (the window's button, Escape or closing it) or not
   * answered in {@link CONFIRM_WAIT_MS}.
   * @param {{ method?: string, detail?: string }} request
   * @returns {Promise<{ ok: true, allowed: number, denied: number, answered: boolean }>}
   */
  function confirmOutside(request) {
    const timers = deps.timers ?? globalThis;
    const base = browser.runtime.getURL("pages/confirm.html");
    const nonce = newNonce();
    return new Promise((resolve) => {
      let windowId = null;
      let settled = false;
      let timer = null;
      const onMessage = (message, sender) => {
        if (isConfirmAnswer(message, sender, base, nonce)) finish(message.allow);
      };
      const onRemoved = (id) => {
        if (id !== windowId) return;
        windowId = null;
        finish(false);
      };
      /** @param {boolean | null} allow */
      function finish(allow) {
        if (settled) return;
        settled = true;
        browser.runtime.onMessage.removeListener(onMessage);
        browser.windows?.onRemoved?.removeListener?.(onRemoved);
        timers.clearTimeout?.(timer);
        if (windowId !== null) browser.windows.remove(windowId).catch(() => {});
        resolve(confirmReply(allow));
      }
      browser.runtime.onMessage.addListener(onMessage);
      browser.windows?.onRemoved?.addListener?.(onRemoved);
      timer = timers.setTimeout(() => finish(null), CONFIRM_WAIT_MS);
      const url = confirmPageUrl(base, { nonce, method: String(request?.method ?? ""), detail: String(request?.detail ?? "") });
      Promise.resolve(browser.windows?.create?.({ url, type: "popup", width: 480, height: 320 }))
        .then((win) => {
          if (!win?.id) return finish(null);
          windowId = win.id;
          if (settled) browser.windows.remove(win.id).catch(() => {});
        })
        .catch(() => finish(null));
    });
  }

  /**
   * Run one agent request (`browser.agent.act`) in the agent's tab, a new
   * tab for `open`, or the active tab; or ask the user to confirm an outside
   * program's request (`kind: "confirm"`).
   * @param {{ agent: string, request: { kind?: string, method?: string, detail?: string, actions?: object[], open?: string, fingerprint?: string } }} job
   */
  async function runAgentJob(job) {
    const agent = String(job?.agent ?? "agent");
    const request = job?.request ?? {};
    if (request.kind === "confirm") return confirmOutside(request);
    let tab = null;
    if (typeof request.open === "string" && /^https?:\/\//i.test(request.open)) {
      const created = await browser.tabs.create({ url: request.open, active: false });
      agentTabs.set(agent, created.id);
      tab = await loadedTab(created.id);
    } else if (agentTabs.has(agent)) {
      tab = await browser.tabs.get(agentTabs.get(agent)).catch(() => null);
      if (!tab) agentTabs.delete(agent);
    }
    tab ??= await activeTab();
    // I07: never on a bank, a payment service or a card form, whatever
    // the agent or the user's rules say; nothing reaches the page.
    const forbidden = agentForbidden(tab?.url);
    if (forbidden) {
      return {
        tabId: tab?.id ?? null,
        ok: false,
        refused: forbidden,
        error: `OxideFox never lets an agent act on a ${forbidden === "bank" ? "bank or payment service" : "payment page"} (${new URL(tab.url).hostname}); do it yourself.`,
        denied: 0,
        allowed: 0,
      };
    }
    const reply = await sendToPage(tab, "agent-act", { agent, actions: request.actions ?? [], fingerprint: request.fingerprint });
    // The picture for the agent log is taken after the reply is sent.
    lastAgentShot = (reply?.allowed ?? 0) > 0 ? pictureAgentRun(tab?.id, agent, reply.allowed) : Promise.resolve(false);
    return { tabId: tab?.id ?? null, ...reply, denied: reply?.denied ?? 0, allowed: reply?.allowed ?? 0 };
  }

  /** Device windows: window id → its User-Agent listener. */
  const deviceWindows = new Map();
  let deviceCleanup = null;

  /**
   * Open `tab`'s page in a window with the device's viewport, whose requests
   * (and only those) carry the device's User-Agent.
   * @param {{ url: string, incognito?: boolean }} tab
   * @param {string} key
   */
  async function viewAsDevice(tab, key) {
    const device = deviceByKey(key);
    if (!device || !deviceViewable(tab?.url)) return fail("View as Device works on web pages (http or https).");
    const ua = deviceUserAgent(device, geckoMajor(globalThis.navigator?.userAgent));
    const size = firstWindow(device);
    // Opened empty: the listener is in place before the first request.
    const win = await browser.windows.create({ url: "about:blank", type: "popup", ...size, ...(tab.incognito ? { incognito: true } : {}) });
    const pageTab = win?.tabs?.[0];
    if (!win?.id || !pageTab?.id) return fail("The device window could not be opened.");
    const listener = (details) => ({ requestHeaders: withUserAgent(details.requestHeaders, ua) });
    browser.webRequest?.onBeforeSendHeaders?.addListener(listener, { urls: ["<all_urls>"], windowId: win.id }, ["blocking", "requestHeaders"]);
    deviceWindows.set(win.id, listener);
    if (!deviceCleanup && browser.windows.onRemoved) {
      deviceCleanup = (windowId) => {
        const gone = deviceWindows.get(windowId);
        if (!gone) return;
        browser.webRequest?.onBeforeSendHeaders?.removeListener(gone);
        deviceWindows.delete(windowId);
      };
      browser.windows.onRemoved.addListener(deviceCleanup);
    }
    await browser.tabs.update(pageTab.id, { url: tab.url });
    // The frame and toolbars differ by system: measure once, then fit.
    let fitted = false;
    try {
      const loaded = await loadedTab(pageTab.id);
      const [inner] = (await browser.tabs.executeScript(loaded.id, { code: "({ width: innerWidth, height: innerHeight })" })) ?? [];
      const outer = await browser.windows.get(win.id);
      if (inner?.width && outer?.width) {
        const next = fitWindow(outer, inner, device);
        if (next.width !== outer.width || next.height !== outer.height) await browser.windows.update(win.id, next);
        fitted = true;
      }
    } catch {
      // A page that cannot be measured keeps the first size.
    }
    return ok({ command: "view-as-device", device: device.key, windowId: win.id, userAgent: ua, fitted, hint: `${device.name}: ${device.width} × ${device.height}` });
  }

  /** The last agent picture being taken (tests wait for it). */
  let lastAgentShot = Promise.resolve(false);

  /**
   * Picture the tab an agent acted in, for the agent log (opt-in, never a
   * private window). Resolves true when a picture was kept.
   * @param {number | undefined} tabId
   * @param {string} agent
   * @param {number} actions
   * @returns {Promise<boolean>}
   */
  async function pictureAgentRun(tabId, agent, actions) {
    try {
      const stored = await browser.storage.local.get([AGENT_SHOTS_ON_KEY, AGENT_SHOTS_KEY]);
      const tab = tabId == null ? null : await browser.tabs.get(tabId).catch(() => null);
      if (!mayPicture(tab, stored?.[AGENT_SHOTS_ON_KEY]) || !browser.tabs.captureTab) return false;
      const dataUrl = await browser.tabs.captureTab(tab.id, { format: "jpeg", quality: AGENT_SHOT_LIMITS.quality, scale: shotScale(tab.width) });
      const list = addShot(stored?.[AGENT_SHOTS_KEY], { time: (deps.now ?? Date.now)(), agent, url: tab.url, actions, dataUrl });
      await browser.storage.local.set({ [AGENT_SHOTS_KEY]: list });
      return list[0]?.dataUrl === dataUrl;
    } catch {
      return false;
    }
  }

  const agentLoop = createAgentLoop({
    call: async (method, params) => httpRpc(fetchImpl, (await settings()).daemonPort, method, params),
    secret: agentSecret,
    run: runAgentJob,
    notify: (agent) => {
      const fr = String(browser.i18n?.getUILanguage?.() ?? "").startsWith("fr");
      browser.notifications
        ?.create?.(`agent:${agent}`, {
          type: "basic",
          title: fr ? "OxideFox : agent bloqué" : "OxideFox: agent blocked",
          message: fr
            ? `« ${agent} » est bloqué après trois refus. Le panneau latéral (Agents) permet de l'autoriser à nouveau.`
            : `"${agent}" is blocked after three refusals. The sidebar (Agents) can allow it again.`,
          iconUrl: browser.runtime.getURL?.("icons/icon.svg"),
        })
        ?.catch?.(() => {});
    },
    sleep: (ms) => new Promise((r) => (deps.timers ?? globalThis).setTimeout(r, ms)),
  });

  /** The sidebar's Agents list: state, or let a blocked agent ask again. */
  async function agents(message) {
    if ("onlyListed" in message || "allowSite" in message || typeof message.forgetSite === "string") return agentSites(message);
    if (message.undoTyping === true) return undoAgentTyping();
    if (typeof message.unblock === "string") {
      const secret = await agentSecret();
      if (!secret) return fail("agent actions need OxideFox's own engine");
      const { result, via } = await daemon.call("browser.agent.unblock", { secret, agent: message.unblock });
      if (via !== "daemon") return fail("the OxideFox launcher is not running");
      return ok({ unblocked: result?.unblocked === true, status: await hostCall("browser.agent.status") });
    }
    const [status, config] = await Promise.all([hostCall("browser.agent.status"), hostCall("browser.config.get")]);
    const rules = config?.config?.agent_permissions;
    return ok({ status, onlyListed: onlyListed(rules), sites: listedSites(rules) });
  }

  /**
   * I07: the sites agents may act on. `onlyListed` turns the whitelist on or
   * off, `allowSite` lists the active tab's site (or `url`) in `mode`,
   * `forgetSite` removes a rule; every change is saved in the launcher's
   * `agent_permissions`, which m10 reads on each request. Answers the rules.
   * @param {{ onlyListed?: boolean, allowSite?: boolean, url?: string, mode?: string, forgetSite?: string }} message
   */
  async function agentSites(message) {
    const config = await hostCall("browser.config.get");
    if (!config?.config) return fail("the OxideFox launcher is not running");
    let rules = config.config.agent_permissions;
    if (typeof message.onlyListed === "boolean") rules = withOnlyListed(rules, message.onlyListed);
    if (message.allowSite) {
      const url = typeof message.url === "string" ? message.url : (await activeTab())?.url;
      const listed = withSite(rules, url, message.mode);
      if ("error" in listed) return fail(listed.error);
      rules = listed.rules;
    }
    if (typeof message.forgetSite === "string") rules = withoutSite(rules, message.forgetSite);
    let saved;
    try {
      saved = (await daemon.call("browser.config.set", { values: { agent_permissions: rules } })).result;
    } catch (err) {
      // Locked by config.json or an administrator's policy, say.
      return fail(err);
    }
    const now = saved?.config?.agent_permissions;
    if (!now) return fail("the OxideFox launcher is not running");
    return ok({ onlyListed: onlyListed(now), sites: listedSites(now) });
  }

  /**
   * I08: put back what agents typed in the active tab's fields (the page
   * remembers it, newest first; clicks cannot be undone), and say so in the
   * agent log.
   */
  async function undoAgentTyping() {
    const reply = await sendToPage(await activeTab(), "agent-undo");
    if (!reply?.ok) return reply ?? fail("the page did not answer");
    if (reply.restored > 0) {
      await hostCall("browser.agent.log", { entry: { action: "undo", agent: "user", status: "applied", origin: reply.site, reason: `${reply.restored} field(s) restored` } });
    }
    return ok({ restored: reply.restored, gone: reply.gone, kept: reply.kept });
  }

  async function sendToPage(tab, action, params) {
    if (!tab || !isScriptableUrl(tab.url)) {
      return fail("OxideFox can't run on this page (browser pages and the add-on store are off-limits). Open a web page or localhost app.");
    }
    const message = { type: MSG.ACTION, action, params: params ?? {} };
    try {
      return await browser.tabs.sendMessage(tab.id, message);
    } catch {
      // The tab predates the HUD (or was restored): inject the loader once.
      await browser.tabs.executeScript(tab.id, { file: "/src/hud/content-loader.js", runAt: "document_idle" });
      for (let i = 0; i < 20; i += 1) {
        try {
          return await browser.tabs.sendMessage(tab.id, message);
        } catch {
          await new Promise((r) => setTimeout(r, 50));
        }
      }
      return fail("the page did not answer (is it still loading?)");
    }
  }

  /**
   * "Ask your tabs": the main text of the web pages of a window, read by a
   * small page script (no HUD loaded in them); never private windows,
   * sleeping tabs, banks or webmail (ai-model.mjs `tabsToRead`). A tab that
   * does not answer within 4 s is left out.
   * @param {number} [windowId] the sidebar's window; else the last focused one
   */
  async function readTabs(windowId) {
    const all = await browser.tabs.query(Number.isInteger(windowId) ? { windowId } : { lastFocusedWindow: true });
    const { read, skipped, asleep } = tabsToRead(all);
    const timers = deps.timers ?? globalThis;
    const texts = await Promise.all(
      read.map((tab) =>
        Promise.race([browser.tabs.executeScript(tab.id, { code: TAB_TEXT_PROBE, runAt: "document_idle" }), new Promise((resolve) => timers.setTimeout(() => resolve(null), 4000))])
          .then((result) => {
            const text = String(result?.[0]?.text ?? "");
            return text.trim() ? { id: tab.id, title: String(tab.title ?? ""), url: String(tab.url), text } : null;
          })
          .catch(() => null),
      ),
    );
    return ok({ tabs: texts.filter(Boolean), skipped, asleep });
  }

  /** The stored snippets (snippet-model.mjs), read once, then kept fresh. */
  let snippetCache = null;
  async function storedSnippets() {
    snippetCache ??= (await browser.storage.local.get(SNIPPETS_KEY).catch(() => null))?.[SNIPPETS_KEY] ?? [];
    return snippetCache;
  }
  /** Run one snippet in a tab: CSS as a style sheet, JavaScript in its own function. */
  function runSnippet(tabId, snippet) {
    return snippet.kind === "css"
      ? browser.tabs.insertCSS(tabId, { code: snippet.code, cssOrigin: "author", runAt: "document_idle" })
      : browser.tabs.executeScript(tabId, { code: wrapScript(snippet), runAt: "document_idle" });
  }
  /** A page finished loading: its snippets marked "on every visit". */
  async function runAutoSnippets(tabId, tab) {
    const list = snippetsFor(await storedSnippets(), String(tab?.url ?? ""), { autoOnly: true });
    for (const snippet of list) await runSnippet(tabId, snippet).catch(() => null);
    return list.length;
  }
  /** The page's panel: list this site's snippets, run one, or open the editor. */
  async function snippetMessage(message, sender) {
    const tab = sender?.tab;
    if (!tab || fromExtensionPage(sender)) return fail("snippets run in a web page's tab");
    const mine = snippetsFor(await storedSnippets(), String(tab.url ?? ""));
    switch (message.op) {
      case "list":
        return ok({ snippets: mine.map(({ id, name, kind, auto, site }) => ({ id, name, kind, auto, site })) });
      case "run": {
        // Only a snippet written for this site runs here.
        const snippet = mine.find((s) => s.id === message.id);
        if (!snippet) return fail("no such snippet for this site");
        await runSnippet(tab.id, snippet);
        return ok({ ran: snippet.name });
      }
      case "manage": {
        let site = "";
        try {
          site = new URL(String(tab.url)).host;
        } catch {
          site = "";
        }
        await browser.tabs.create({ url: browser.runtime.getURL(`pages/snippets.html${site ? `?site=${encodeURIComponent(site)}` : ""}`) });
        return ok();
      }
      default:
        return fail("unknown snippets operation");
    }
  }

  /** The last snapped group: `{ home, tabs, windows, before }` (to put it back). */
  let snapped = null;
  /**
   * *Snap Tabs Side by Side*: the selected tabs (or the current one and the
   * next) each in a window, laid out like Windows 11's Snap over the
   * current window's area; run again from one of them, they go back.
   * @param {{ id: number, windowId: number }} tab the active tab
   */
  async function snapTabs(tab) {
    if (!tab || !browser.windows?.create) return fail("no window");
    if (snapped && snapped.tabs.includes(tab.id)) {
      const group = snapped;
      snapped = null;
      const home = await browser.windows.get(group.home).catch(() => null);
      const target = home ? group.home : (await browser.windows.create({ tabId: group.tabs[0] })).id;
      const back = group.tabs.filter((id) => id !== (home ? -1 : group.tabs[0]));
      if (back.length) await browser.tabs.move(back, { windowId: target, index: -1 }).catch(() => null);
      const before = group.before;
      await browser.windows.update(target, before.state === "normal" ? { left: before.left, top: before.top, width: before.width, height: before.height } : { state: before.state }).catch(() => null);
      await browser.tabs.update(tab.id, { active: true }).catch(() => null);
      return ok({ snapped: false, tabs: group.tabs.length });
    }
    const win = await browser.windows.get(tab.windowId, { populate: true });
    const ids = tabsToSnap(win.tabs);
    if (ids.length < 2) return fail("Select two to four tabs with Ctrl+Click on the tab strip, or open a second tab");
    const before = { left: win.left, top: win.top, width: win.width, height: win.height, state: win.state ?? "normal" };
    const rects = snapRects(ids.length, snapArea(win));
    // The first tab stays in this window (with the tabs not snapped).
    await browser.windows.update(win.id, { state: "normal" }).catch(() => null);
    await browser.windows.update(win.id, rects[0]);
    await browser.tabs.update(ids[0], { active: true }).catch(() => null);
    const windows = [];
    for (let i = 1; i < ids.length; i++) {
      const created = await browser.windows.create({ tabId: ids[i], ...rects[i] });
      windows.push(created.id);
    }
    snapped = { home: win.id, tabs: ids, windows, before };
    return ok({ snapped: true, tabs: ids.length, layout: rects });
  }

  /** Decode a `data:` URL into a blob URL (the CSP keeps `fetch(data:)` off). */
  function blobUrlOf(dataUrl) {
    const [head, payload = ""] = String(dataUrl).split(",", 2);
    const type = /^data:([^;,]+)/.exec(head)?.[1] ?? "application/octet-stream";
    const binary = head.includes(";base64") ? atob(payload) : decodeURIComponent(payload);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return URL.createObjectURL(new Blob([bytes], { type }));
  }

  /** Commands that need privileged APIs. */
  async function runBackground(id, tab, params) {
    const { executeCommand, COMMANDS, parseLoopbackOrigin, planPortScan, serviceLabel, nextTheme } = await loadM11();
    const { fingerprint } = await loadM13();
    const command = COMMANDS.find((c) => c.id === id);
    switch (id) {
      case "nuke-origin": {
        const fromTab = (() => {
          try {
            return new URL(tab?.url ?? "").origin;
          } catch {
            return "";
          }
        })();
        const parsed = parseLoopbackOrigin(params?.origin ?? fromTab);
        if (!parsed.ok) return fail(`${parsed.error} — Nuke only clears localhost origins.`);
        const hostname = new URL(parsed.origin).hostname.replace(/^\[|\]$/g, "");
        await browser.browsingData.remove(
          { hostnames: [hostname], since: 0 },
          { cookies: true, localStorage: true, indexedDB: true, serviceWorkers: true },
        );
        await browser.browsingData.removeCache?.({});
        const model = executeCommand(command, { origin: parsed.origin });
        return ok({ ...model, hostname, note: `Firefox clears site data per host: every port on ${hostname} was reset.` });
      }
      case "scan-ports": {
        const plan = planPortScan(params?.ports);
        const probes = await probeLocal(plan.ports);
        if (!probes) return fail("Scanning local ports needs the OxideFox launcher (start OxideFox from its shortcut).");
        // The framework actually answering (headers and page), not only the
        // port's usual owner.
        const open = probes
          .filter((p) => p.open)
          .map((p) => {
            const seen = fingerprint(p.headers, p.body ?? "");
            return { port: p.port, service: seen === "http" ? serviceLabel(p.port) : seen, detected: seen !== "http", status: p.status };
          });
        return ok({ command: id, host: "127.0.0.1", scanned: plan.ports, open, closed: plan.ports.length - open.length, rejected: plan.rejected, truncated: plan.truncated });
      }
      case "toggle-theme": {
        const setting = browser.browserSettings?.overrideContentColorScheme;
        if (!setting) return fail("this Firefox does not expose browserSettings.overrideContentColorScheme (needs 106+)");
        const current = (await setting.get({}))?.value;
        const next = nextTheme(current === "light" ? "light" : "dark");
        if (!next.ok) return fail(next.error);
        await setting.set({ value: next.to });
        return ok({ command: id, from: next.from, to: next.to });
      }
      case "toggle-dpr":
        return fail("Device-pixel-ratio emulation lives in Responsive Design Mode (Ctrl+Shift+M); WebExtensions cannot change it.");
      case "toggle-devtools":
        return fail("WebExtensions cannot open DevTools; press F12. The OxideFox panel is inside.");
      case "zen-mode": {
        const win = await browser.windows.getCurrent();
        const entering = win.state !== "fullscreen";
        if (entering) previousWindowState = win.state === "minimized" ? "normal" : win.state;
        await browser.windows.update(win.id, { state: entering ? "fullscreen" : previousWindowState });
        // A Pomodoro runs while in Zen mode.
        if (entering) startFocus();
        else stopFocus();
        return ok({ command: id, zen: entering, focusMinutes: entering ? FOCUS_MINUTES : 0 });
      }
      case "hard-reload":
        if (!tab) return fail("no active tab");
        await browser.tabs.reload(tab.id, { bypassCache: true });
        return ok({ command: id, tabId: tab.id });
      case "screenshot": {
        const dataUrl = await browser.tabs.captureVisibleTab(tab?.windowId, { format: "png" });
        const url = blobUrlOf(dataUrl);
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const downloadId = await browser.downloads.download({ url, filename: `oxidefox-${stamp}.png`, saveAs: false });
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        return ok({ command: id, downloadId });
      }
      case "open-settings":
        await browser.runtime.openOptionsPage();
        return ok({ command: id });
      case "open-help": {
        const created = await browser.tabs.create({ url: browser.runtime.getURL("pages/help.html") });
        return ok({ command: id, openedTab: created?.id ?? null });
      }
      case "macros":
        return sendToPage(tab, "macros");
      case "form-steps":
        return sendToPage(tab, "form-steps");
      case "snap-tabs":
        return snapTabs(tab);
      case "view-as-device":
        if (!deviceViewable(tab?.url)) return fail("View as Device works on web pages (http or https).");
        // A device named by the caller opens at once; else the page asks.
        if (deviceByKey(params?.device)) return viewAsDevice(tab, params.device);
        return sendToPage(tab, "device-pick", { devices: DEVICES.map(({ key, name, kind, width, height }) => ({ key, name, kind, width, height })) });
      case "snippets":
        return sendToPage(tab, "snippets");
      case "api-sandbox": {
        // From a web page, the sandbox starts from its address.
        const page = browser.runtime.getURL("pages/api.html");
        const from = /^https?:\/\//i.test(String(tab?.url ?? "")) ? `?url=${encodeURIComponent(tab.url)}` : "";
        const created = await browser.tabs.create({ url: page + from });
        return ok({ command: id, openedTab: created?.id ?? null });
      }
      case "summarize-page":
        return summarizePage(tab);
      case "json-diff": {
        const created = await browser.tabs.create({ url: browser.runtime.getURL("pages/json-diff.html") });
        return ok({ command: id, openedTab: created?.id ?? null });
      }
      case "copy-page-markdown":
        // Read in the page itself (the background cannot see the DOM).
        return sendToPage(tab, "page-markdown");
      case "search-with": {
        // The query is parsed again here: a page cannot make the background
        // open an arbitrary address, only one of the known engines.
        const found = keywordQuery(String(params?.query ?? ""));
        if (found?.kind !== "search") return fail("Type @keyword or !bang followed by your search (? lists the engines).");
        const created = await browser.tabs.create({ url: found.url, ...(tab?.index != null ? { index: tab.index + 1 } : {}) });
        return ok({ command: id, engine: found.name, openedTab: created?.id ?? null });
      }
      case "open-library": {
        // The sidebar scrolls to the Library when it opens.
        await browser.storage.local.set({ [KEYS.panel]: "library" });
        let opened = false;
        try {
          await browser.sidebarAction.open();
          opened = true;
        } catch {
          // Only allowed from a user gesture; the sidebar shows it next time.
        }
        return ok({ command: id, panel: "library", sidebar: opened ? "opened" : "open the HUD sidebar (Alt+Shift+H)" });
      }
      case "a11y-check": {
        if (!tab || !isScriptableUrl(tab.url)) return fail("Open a web page to check it.");
        const [problems] = (await browser.tabs.executeScript(tab.id, { code: A11Y_PROBE }).catch(() => [null])) ?? [null];
        if (!Array.isArray(problems)) return fail("This page could not be checked.");
        const summary = a11ySummary(problems, browser.i18n?.getUILanguage?.() ?? "en");
        return ok({ command: id, problems, counts: summary.counts, hint: summary.line });
      }
      case "open-in-editor": {
        const target = editorUrl(tab?.url ?? "");
        if (!target) return fail("Open a GitHub or GitLab repository, file or pull request.");
        await browser.tabs.create({ url: target, index: (tab?.index ?? 0) + 1 });
        return ok({ command: id, url: target, hint: `Opened in ${new URL(target).hostname}.` });
      }
      case "open-local-clone": {
        const target = cloneTarget(tab?.url ?? "");
        if (!target) return fail("Open a GitHub, GitLab or Codeberg repository or file.");
        const answer = await daemon.call("browser.dev.clone", { host: target.host, owner: target.owner, repo: target.repo }).catch(() => null);
        if (!answer?.result) return fail("Start OxideFox with its launcher to find your clones.");
        const url = answer.result.found ? vscodeUrl(answer.result.path, target.file, target.line) : null;
        if (!url) return fail(`No clone of ${target.owner}/${target.repo} in your code folders (src, code, Projects, source/repos…). Open in Editor uses github.dev instead.`);
        // VS Code's URL handler: Gecko asks once before opening an app.
        await browser.tabs.update(tab.id, { url });
        return ok({ command: id, url, path: answer.result.path, hint: `Opening ${answer.result.path} in VS Code.` });
      }
      case "fingerprint-check": {
        if (!tab || !isScriptableUrl(tab.url)) return fail("Open a web page to see what it can read.");
        const [report] = (await browser.tabs.executeScript(tab.id, { code: FINGERPRINT_PROBE }).catch(() => [null])) ?? [null];
        const verdict = fingerprintVerdict(report, browser.i18n?.getUILanguage?.() ?? "en");
        return report ? ok({ command: id, report, hint: verdict.line }) : fail(verdict.line);
      }
      case "verify-download": {
        const recent = (await browser.downloads.search({ state: "complete", orderBy: ["-endTime"], limit: 10 }).catch(() => [])) ?? [];
        const item = latestFinished(recent);
        if (!item) return fail("No finished download to check.");
        const answer = await daemon.call("browser.download.hash", { path: item.filename }).catch(() => null);
        const sha256 = answer?.result?.sha256;
        if (!sha256) return fail("The launcher could not read the file: start OxideFox with its launcher to check downloads.");
        // The page the file came from when it is still open, else this tab:
        // the lines holding a SHA-256 in what the user selected there, or in its text.
        const open = (await browser.tabs.query({}).catch(() => [])) ?? [];
        const source = open.find((t) => item.referrer && t.url === item.referrer) ?? tab;
        let text = "";
        if (source && isScriptableUrl(source.url)) {
          const [found] = (await browser.tabs.executeScript(source.id, { code: HASH_LINES_PROBE }).catch(() => [""])) ?? [""];
          text = String(found ?? "");
        }
        const file = baseName(item.filename);
        const verdict = downloadVerdict(sha256, text, file, browser.i18n?.getUILanguage?.() ?? "en");
        if (verdict.state === "other" || verdict.state === "absent") {
          await Promise.resolve((deps.clipboard ?? globalThis.navigator?.clipboard)?.writeText?.(sha256)).catch(() => {});
        }
        const fields = { command: id, file, sha256, bytes: answer.result.bytes ?? null, state: verdict.state };
        return verdict.state === "mismatch" ? fail(verdict.line, fields) : ok({ ...fields, hint: verdict.line });
      }
      case "page-note": {
        if (!tab || !isScriptableUrl(tab.url)) return fail("Open a web page to leave a note on it.");
        const text = await editNote(tab);
        if (text === null) return ok({ command: id, hint: "Note unchanged." });
        return ok({ command: id, note: text, hint: text ? "Note saved: the note icon shows in the address bar on this page." : "Note removed." });
      }
      case "free-memory": {
        // Every background tab that may sleep, now (not the active, pinned,
        // playing or sharing ones, nor those holding unsent text).
        const all = (await browser.tabs.query({}).catch(() => [])) ?? [];
        const ids = await sleepNow(sleepCandidates(all, { now: (deps.now ?? Date.now)() + 60000, minutes: 1, exceptions: sleepExceptions }));
        const web = all.filter((t) => /^(https?|file):/.test(String(t.url ?? "")));
        const awake = web.filter((t) => !t.discarded).length - ids.length;
        return ok({ command: id, slept: ids.length, awake, hint: `${ids.length} ${ids.length === 1 ? "tab" : "tabs"} put to sleep; ${awake} still loaded. Firefox's about:processes shows the memory of each one.` });
      }
      case "forget-site": {
        const target = forgetTargets(tab?.url ?? "");
        if (!target) return fail("Forget this site works on web pages (http or https).");
        await browser.browsingData.remove({ hostnames: target.hostnames, since: 0 }, { cookies: true, localStorage: true, indexedDB: true, serviceWorkers: true, cache: true });
        const visits = (await browser.history?.search?.({ text: target.host, startTime: 0, maxResults: 10000 })?.catch?.(() => [])) ?? [];
        const gone = visits.filter((v) => onHosts(v.url, target.hostnames));
        for (const v of gone) await browser.history.deleteUrl({ url: v.url }).catch(() => {});
        if (tab?.id != null) await browser.tabs.reload(tab.id).catch(() => {});
        return ok({ command: id, host: target.host, history: gone.length, hint: `${target.host} forgotten: cookies, site storage, cache and ${gone.length} history ${gone.length === 1 ? "entry" : "entries"}.` });
      }
      case "page-to-csv": {
        if (!tab || !isScriptableUrl(tab.url)) return fail("Open a web page with a table.");
        const [found] = (await browser.tabs.executeScript(tab.id, { code: TABLE_PROBE }).catch(() => [null])) ?? [null];
        if (!found?.rows?.length) return fail("This page has no table.");
        // A byte-order mark so that Excel reads the accents right.
        const url = URL.createObjectURL(new Blob(["\ufeff", tableToCsv(found.rows)], { type: "text/csv;charset=utf-8" }));
        const downloadId = await browser.downloads.download({ url, filename: fileNameFor(found.caption || tab.title, "csv"), saveAs: false });
        (deps.timers ?? globalThis).setTimeout?.(() => URL.revokeObjectURL(url), 60000);
        return ok({ command: id, rows: found.rows.length, tables: found.tables, downloadId, hint: `${found.rows.length} rows saved as CSV.` });
      }
      case "page-vitals": {
        if (!tab || !isScriptableUrl(tab.url)) return fail("Open a web page to measure it.");
        const [vitals] = (await browser.tabs.executeScript(tab.id, { code: VITALS_PROBE }).catch(() => [null])) ?? [null];
        if (!vitals) return fail("This page could not be measured.");
        const verdict = vitalsVerdict(vitals, browser.i18n?.getUILanguage?.() ?? "en");
        return ok({ command: id, vitals, ratings: verdict.ratings, hint: verdict.line });
      }
      case "screenshot-full": {
        if (!tab || !isScriptableUrl(tab.url)) return fail("Open a web page to capture it whole.");
        const [size] = (await browser.tabs.executeScript(tab.id, { code: PAGE_SIZE_PROBE }).catch(() => [null])) ?? [null];
        const plan = fullPagePlan(size, (await browser.tabs.executeScript(tab.id, { code: "devicePixelRatio" }).catch(() => [1]))?.[0] ?? 1);
        if (!plan) return fail("This page could not be measured.");
        const dataUrl = await browser.tabs.captureTab(tab.id, { format: "png", rect: plan.rect, scale: plan.scale });
        const url = blobUrlOf(dataUrl);
        const downloadId = await browser.downloads.download({ url, filename: fileNameFor(`${tab.title || "page"} full`, "png"), saveAs: false });
        (deps.timers ?? globalThis).setTimeout?.(() => URL.revokeObjectURL(url), 60000);
        return ok({ command: id, downloadId, width: plan.rect.width, height: plan.rect.height, scale: plan.scale });
      }
      case "annotate-screenshot": {
        if (!tab || !isScriptableUrl(tab.url)) return fail("Open a web page to annotate a screenshot of it.");
        const dataUrl = await browser.tabs.captureTab(tab.id, { format: "png" });
        const key = globalThis.crypto.randomUUID();
        shots.set(key, { dataUrl, title: tab.title ?? "" });
        // Handed over once; only the few newest wait for their page, and
        // for a minute at most (a page closed before it asked frees it).
        for (const old of [...shots.keys()].slice(0, -3)) shots.delete(old);
        (deps.timers ?? globalThis).setTimeout?.(() => shots.delete(key), 60000);
        await browser.tabs.create({ url: browser.runtime.getURL(`pages/annotate.html#${key}`), index: (tab.index ?? 0) + 1 });
        return ok({ command: id, hint: "Screenshot taken: annotate it in the new tab." });
      }
      case "remind-tomorrow": {
        if (!savableUrl(tab?.url)) return fail("Only web pages and files can come back tomorrow.");
        const due = tomorrowAt((deps.now ?? Date.now)());
        const list = (await browser.storage.local.get(KEYS.reminders))?.[KEYS.reminders] ?? [];
        const next = [...list.filter((r) => r.url !== tab.url), { url: tab.url, title: tab.title ?? "", due }].slice(-MAX_REMINDERS);
        await browser.storage.local.set({ [KEYS.reminders]: next });
        await browser.tabs.remove(tab.id).catch(() => {});
        return ok({ command: id, due, hint: `Closed; it opens again tomorrow at 9:00 (${tab.title || tab.url}).` });
      }
      case "watch-page": {
        if (!/^https?:/.test(tab?.url ?? "")) return fail("Only web pages can be watched.");
        const list = (await browser.storage.local.get(KEYS.watches))?.[KEYS.watches] ?? [];
        if (list.some((w) => w.url === tab.url)) {
          await browser.storage.local.set({ [KEYS.watches]: list.filter((w) => w.url !== tab.url) });
          return ok({ command: id, watching: false, hint: "No longer watched." });
        }
        if (list.length >= WATCH_LIMITS.pages) return fail(`At most ${WATCH_LIMITS.pages} pages are watched; run it on a watched page to stop watching it.`);
        const fingerprint = await fetchFingerprint(tab.url);
        await browser.storage.local.set({ [KEYS.watches]: [...list, { url: tab.url, title: tab.title ?? "", fingerprint, checked: (deps.now ?? Date.now)(), changed: 0 }] });
        return ok({ command: id, watching: true, hint: "Watched: a notification tells you when this page changes (checked every 6 hours, without your cookies)." });
      }
      case "read-later": {
        if (!savableUrl(tab?.url)) return fail("only web pages and files go to the reading list");
        const key = LIBRARY_KEYS.reading;
        const saved = (await browser.storage.local.get(key))?.[key] ?? [];
        const at = (deps.now ?? Date.now)();
        await browser.storage.local.set({ [key]: addToReadingList(saved, tab, at) });
        // An offline copy of the main text, when the page can be read.
        const page = isScriptableUrl(tab.url) ? await sendToPage(tab, "page-markdown", { copy: false }).catch(() => null) : null;
        if (page?.ok && page.markdown) {
          const copies = (await browser.storage.local.get(OFFLINE_KEY))?.[OFFLINE_KEY] ?? {};
          await browser.storage.local.set({ [OFFLINE_KEY]: addCopy(copies, { url: tab.url, title: tab.title, markdown: page.markdown }, at) });
        }
        return ok({ command: id, offline: Boolean(page?.ok && page.markdown), hint: `Added to the reading list${page?.ok && page.markdown ? " (offline copy kept)" : ""}: ${tab.title || tab.url}` });
      }
      case "open-local": {
        // A local search result: switch to the open tab, or open the
        // bookmark / history address (web, file or FTP only).
        const tabId = Number(params?.tabId);
        if (Number.isInteger(tabId) && params?.kind === "tab") {
          const target = await browser.tabs.update(tabId, { active: true });
          if (target?.windowId !== undefined) await browser.windows?.update?.(target.windowId, { focused: true });
          return ok({ command: id, tab: tabId });
        }
        if (!openableUrl(params?.url)) return fail("only web, file and FTP addresses open from the local search");
        const created = await browser.tabs.create({ url: params.url, ...(tab?.index != null ? { index: tab.index + 1 } : {}) });
        return ok({ command: id, openedTab: created?.id ?? null });
      }
      case "duplicate-tab": {
        if (tab?.id == null) return fail("no tab to duplicate");
        const copy = await browser.tabs.duplicate(tab.id);
        return ok({ command: id, openedTab: copy?.id ?? null });
      }
      case "docker-containers": {
        const docker = await hostCall("browser.dev.docker");
        return ok({ command: id, docker, hint: dockerSummary(docker) });
      }
      case "open-in-tor": {
        const url = tab?.url ?? "";
        if (!/^https?:/i.test(url)) return fail("Tor Browser opens web pages only (http or https).");
        const opened = await daemon.call("browser.tor.open", { url }).catch((err) => ({ error: err }));
        if (opened?.error) return fail(String(opened.error?.message ?? opened.error));
        if (opened?.via !== "daemon") return fail("Start OxideFox with its launcher to hand pages to Tor Browser.");
        return ok({ command: id, hint: "Opened in Tor Browser — this page now loads over Tor, separately from OxideFox." });
      }
      case "close-duplicate-tabs": {
        const all = await browser.tabs.query(tab?.windowId != null ? { windowId: tab.windowId } : {});
        const closing = duplicateTabIds(all, tab?.id);
        if (closing.length > 0) await browser.tabs.remove(closing);
        return ok({ command: id, closed: closing.length });
      }

      default:
        return fail(`no background handler for '${id}'`);
    }
  }

  /**
   * One use of a tool, counted on this PC only (Settings shows the counts;
   * nothing is sent). Counting never holds up or breaks a command.
   * @param {string} slot
   */
  async function countUse(slot) {
    try {
      const stored = (await browser.storage.local.get(USAGE_KEY))?.[USAGE_KEY];
      await browser.storage.local.set({ [USAGE_KEY]: recordUse(stored, slot, Date.now()) });
    } catch {
      /* storage unavailable: not counted */
    }
  }

  /**
   * Run an m11 command (or `command-bar`) wherever it belongs.
   * @param {string} commandId
   * @param {{ tabId?: number, params?: object }} [ctx]
   */
  async function runCommand(commandId, ctx = {}) {
    const plan = planCommand(commandId);
    if (!plan) return fail(`unknown command '${commandId}'`);
    void countUse(plan.slot);
    const tab = await resolveTab(ctx.tabId).catch(() => null);
    try {
      switch (plan.where) {
        case WHERE.PAGE:
          return await sendToPage(tab, plan.id, ctx.params);
        case WHERE.BACKGROUND:
          return await runBackground(plan.id, tab, ctx.params ?? {});
        case WHERE.PANEL: {
          if (plan.page) {
            const target = tab && isScriptableUrl(tab.url) ? `?url=${encodeURIComponent(tab.url)}` : "";
            const created = await browser.tabs.create({ url: browser.runtime.getURL(plan.page) + target });
            return ok({ command: plan.id, openedTab: created?.id ?? null });
          }
          await browser.storage.local.set({ [KEYS.panel]: plan.panel });
          let opened = false;
          try {
            await browser.sidebarAction.open();
            opened = true;
          } catch {
            // Only allowed from a user gesture; the sidebar shows the panel next time.
          }
          return ok({ command: plan.id, panel: plan.panel, sidebar: opened ? "opened" : "open the HUD sidebar (Alt+Shift+H)" });
        }
        case WHERE.DEVTOOLS:
          return ok({ command: plan.id, hint: "Open DevTools (F12) → OxideFox panel → Network to Code." });
        default:
          return fail(`unroutable command '${commandId}'`);
      }
    } catch (err) {
      return fail(err);
    }
  }

  /**
   * The `runtime.onMessage` handler. Returns a promise (Firefox sends its
   * resolution back to the caller) or `undefined` for foreign messages.
   * @param {any} message
   * @param {{ tab?: { id: number, url?: string, title?: string } }} [sender]
   */
  // --- live connections (the sidebar's Connections panel) ----------------
  const connections = new Map();
  /** Screenshots waiting for the annotator page, by one-time key. */
  const shots = new Map();
  let connectionsAsked = 0;
  let connectionsListener = null;
  let connectionsTimer = null;

  /** Stop recording and forget what was recorded. */
  function stopConnections() {
    if (connectionsListener) {
      browser.webRequest.onCompleted.removeListener(connectionsListener);
      browser.webRequest.onErrorOccurred?.removeListener(connectionsListener);
    }
    if (connectionsTimer !== null) (deps.timers ?? globalThis).clearInterval?.(connectionsTimer);
    connectionsListener = null;
    connectionsTimer = null;
    connections.clear();
  }

  /**
   * The panel asked: record (from now on, if not already), and stop by
   * itself once it has not asked for a while (the panel was closed).
   * @param {number | undefined} tabId
   */
  function watchConnections(tabId) {
    const now = deps.now ?? Date.now;
    connectionsAsked = now();
    if (!connectionsListener && browser.webRequest?.onCompleted) {
      connectionsListener = (details) => {
        recordConnection(connections, details);
      };
      browser.webRequest.onCompleted.addListener(connectionsListener, { urls: ["<all_urls>"] });
      browser.webRequest.onErrorOccurred?.addListener(connectionsListener, { urls: ["<all_urls>"] });
      connectionsTimer = (deps.timers ?? globalThis).setInterval?.(() => {
        if (now() - connectionsAsked > CONNECTIONS_IDLE_MS) stopConnections();
      }, CONNECTIONS_IDLE_MS) ?? null;
    }
    return ok({ recording: Boolean(connectionsListener), tab: connectionRows(connections.get(tabId)), outside: connectionRows(connections.get(NO_TAB)) });
  }

  /**
   * Whether a message comes from one of the HUD's own pages (sidebar,
   * settings, start page) rather than a content script in a web page.
   * @param {{ tab?: unknown, url?: string }} sender
   */
  function fromExtensionPage(sender) {
    if (!sender?.tab) return true;
    return String(sender.url ?? "").startsWith(browser.runtime.getURL(""));
  }

  function handleMessage(message, sender = {}) {
    if (!isHudMessage(message)) return undefined;
    // runtime.onMessage only carries this extension's own messages; a
    // sender naming another one is refused all the same.
    if (sender?.id && browser.runtime?.id && sender.id !== browser.runtime.id) return undefined;
    switch (message.type) {
      case MSG.RPC:
        if (typeof message.method !== "string") return Promise.resolve(fail("method must be a string"));
        if (extensionOnlyMethod(message.method) && !fromExtensionPage(sender)) {
          return Promise.resolve(fail(`${message.method} is only available to OxideFox's own pages`));
        }
        return daemon
          .call(message.method, message.params ?? null)
          .then(({ result, via }) => ok({ result, via }))
          .catch((err) => fail(err, { code: err?.code ?? null }));
      case MSG.STATUS:
        return Promise.resolve(daemon.status);
      case MSG.PAGE_TEXT:
        if (!fromExtensionPage(sender)) return Promise.resolve(fail("only OxideFox's own pages may read the page text"));
        return activeTab().then((tab) =>
          sendToPage(tab, "page-markdown", { copy: false }).then((reply) => (reply?.ok === false ? reply : { ...reply, title: tab?.title ?? "", url: tab?.url ?? "" })),
        );
      case MSG.TABS_TEXT:
        if (!fromExtensionPage(sender)) return Promise.resolve(fail("only OxideFox's own pages may read the tabs"));
        return readTabs(message.windowId).catch((err) => fail(err));
      case MSG.LOCAL_SEARCH:
        return localSearch(String(message.query ?? "")).then((results) => ({ ok: true, results }));
      case MSG.CONNECTIONS:
        // What a page loads says much about the user: OxideFox's pages only.
        if (!fromExtensionPage(sender)) return Promise.resolve(fail("only OxideFox's own pages may list connections"));
        return Promise.resolve(watchConnections(Number.isInteger(message.tabId) ? message.tabId : undefined));
      case MSG.MACRO:
        return macros.message(message, sender);
      case MSG.SNIPPETS:
        return snippetMessage(message, sender).catch((err) => fail(err));
      case MSG.DEVICE_VIEW:
        // The page shown is always the sender's own tab, never an address
        // from the message.
        if (!sender?.tab) return Promise.resolve(fail("View as Device starts from a tab"));
        return viewAsDevice(sender.tab, String(message.device ?? "")).catch((err) => fail(err));
      case MSG.PASSWORD_FOCUS:
        return passwordFirstVisit(sender).catch(() => ok({ firstVisit: false }));
      case MSG.ANNOTATE_SHOT: {
        // A capture of a page is the user's: OxideFox's own pages only.
        if (!fromExtensionPage(sender)) return Promise.resolve(fail("only OxideFox's own pages may read a screenshot"));
        const shot = shots.get(String(message.id ?? ""));
        shots.delete(String(message.id ?? ""));
        return Promise.resolve(shot ? ok(shot) : fail("This screenshot is no longer here."));
      }
      case MSG.CONNECTIONS_STOP:
        if (!fromExtensionPage(sender)) return Promise.resolve(fail("only OxideFox's own pages may list connections"));
        stopConnections();
        return Promise.resolve(ok());
      case MSG.SHOW_TAB:
        // An agent prompt is about to show in this page: bring it forward.
        if (!sender.tab) return Promise.resolve(fail("no tab"));
        return Promise.all([
          browser.tabs.update(sender.tab.id, { active: true }),
          sender.tab.windowId !== undefined ? browser.windows?.update?.(sender.tab.windowId, { focused: true }) : null,
        ])
          .then(() => ok())
          .catch((err) => fail(err));
      case MSG.AGENTS:
        if (!fromExtensionPage(sender)) return Promise.resolve(fail("only OxideFox's own pages may manage agents"));
        return agents(message).catch((err) => fail(err));
      case MSG.RUN:
        return runCommand(String(message.command), { tabId: message.tabId ?? sender.tab?.id, params: message.params });
      case MSG.CAPTURE:
        return saveCapture(message.capture, sender.tab);
      case MSG.CAPTURES:
        if (message.clear === true || Number.isFinite(message.removeAt)) return forgetCaptures(message.clear === true ? null : message.removeAt);
        return captures().then((list) => ok({ captures: list }));
      case MSG.WORKSPACES:
        return workspaces().catch((err) => fail(err));
      case MSG.CAPTURE_URL:
        return captureUrl(message.url).catch((err) => fail(err));
      case MSG.RESTART_BROWSER:
        return restartBrowser().catch((err) => fail(err));
      case MSG.SETTINGS:
        return settings(message.update)
          .then((s) => ok({ settings: s }))
          .catch((err) => fail(err));
      default:
        return undefined;
    }
  }

  /**
   * Restart the browser to apply new settings: ask the launcher (through the
   * daemon's `browser.restart`) to start Gecko again once it exits, then
   * close every window. Firefox saves the session as it quits; the windows
   * closed before the last one are reopened by `restoreAfterRestart`.
   */
  async function restartBrowser() {
    let accepted = false;
    try {
      const { result, via } = await daemon.call("browser.restart");
      accepted = via === "daemon" && result?.restarting === true;
    } catch {
      accepted = false;
    }
    if (!accepted) return fail("the OxideFox launcher is not running: close and reopen OxideFox to apply the settings");
    const windows = await browser.windows.getAll({ windowTypes: ["normal"] });
    const last = windows.find((w) => w.focused) ?? windows[windows.length - 1];
    const others = windows.filter((w) => w !== last);
    await browser.storage.local.set({ [KEYS.restore]: { count: others.length, at: (deps.now ?? Date.now)() } });
    for (const w of others) await browser.windows.remove(w.id).catch(() => {});
    if (last) await browser.windows.remove(last.id).catch(() => {});
    return ok({ restarting: true, windows: windows.length });
  }

  /** Reopen the windows `restartBrowser` closed before the last one. */
  async function restoreAfterRestart() {
    const pending = (await browser.storage.local.get(KEYS.restore))?.[KEYS.restore];
    if (!pending) return 0;
    await browser.storage.local.remove(KEYS.restore);
    const fresh = (deps.now ?? Date.now)() - Number(pending.at) < RESTORE_WINDOW_MS;
    if (!fresh || !browser.sessions || !(pending.count > 0)) return 0;
    const closed = await browser.sessions.getRecentlyClosed({ maxResults: 25 });
    const windows = closed.filter((entry) => entry.window).slice(0, pending.count);
    let restored = 0;
    for (const entry of windows.reverse()) {
      try {
        await browser.sessions.restore(entry.window.sessionId);
        restored += 1;
      } catch {
        /* already reopened or expired */
      }
    }
    return restored;
  }

  /**
   * `commands.onCommand` handler.
   * @param {string} name
   */
  function handleCommand(name) {
    const commandId = KEYBOARD[name];
    return commandId ? runCommand(commandId) : Promise.resolve(fail(`unknown keyboard command '${name}'`));
  }

  /**
   * `menus.onClicked` handler.
   * @param {{ menuItemId: string, targetElementId?: number }} info
   * @param {{ id: number }} [tab]
   */
  function handleMenu(info, tab) {
    const search = searchWithUrl(String(info.menuItemId), info.selectionText);
    if (search) {
      return browser.tabs
        .create({ url: search, ...(tab?.id !== undefined ? { openerTabId: tab.id, index: (tab.index ?? 0) + 1 } : {}) })
        .then(() => ({ ok: true }), (err) => fail(String(err?.message ?? err)));
    }
    if (String(info.menuItemId).startsWith(SEARCH_WITH_PREFIX)) return Promise.resolve(fail("nothing selected"));
    if (info.menuItemId === HUD_SITE_MENU) return toggleHudOn(tab);
    if (info.menuItemId === TOR_MENU) return openInTor(info.linkUrl);
    if (info.menuItemId === PRESENT_MENU) return togglePresenting();
    if (String(info.menuItemId).startsWith(PROFILE_MENU_PREFIX)) return moveToProfile(String(info.menuItemId).slice(PROFILE_MENU_PREFIX.length), tab);
    return runCommand(String(info.menuItemId), { tabId: tab?.id, params: { targetElementId: info.targetElementId ?? null } });
  }

  /**
   * Move a tab to another OxideFox profile: that profile opens the page
   * (through the launcher), then the tab closes here. Only web pages move;
   * cookies and sign-ins stay with each profile, as profiles are separate.
   * @param {string} name the profile ("default" for the main one)
   * @param {{ id?: number, url?: string }} [tab]
   */
  async function moveToProfile(name, tab) {
    const url = String(tab?.url ?? "");
    if (!/^https?:\/\//i.test(url)) return fail("only web pages move to another profile");
    try {
      const { result, via } = await daemon.call("browser.users.open", { name, url });
      if (via !== "daemon" || !result?.opened) return fail("the OxideFox launcher could not open that profile");
    } catch (err) {
      return fail(err);
    }
    if (tab?.id !== undefined) await browser.tabs.remove(tab.id).catch(() => {});
    return ok({ moved: name, url });
  }

  /** The profile entries currently under the tab menu. */
  let profileItems = [];

  /**
   * Fill the tab menu's *Move to profile* submenu with the other profiles,
   * just before it shows (`menus.onShown`).
   * @param {{ contexts?: string[] }} info
   * @returns {Promise<string[]>} the profiles offered
   */
  async function refreshProfileMenu(info = {}) {
    if (!(info.contexts ?? []).includes("tab")) return [];
    let users = [];
    let current = null;
    try {
      const { result, via } = await daemon.call("browser.users.get", null);
      if (via === "daemon") {
        users = Array.isArray(result?.users) ? result.users.map(String) : [];
        current = typeof result?.current === "string" ? result.current : null;
      }
    } catch {
      // No launcher: nothing to offer.
    }
    for (const id of profileItems) await Promise.resolve(browser.menus.remove?.(id)).catch(() => {});
    profileItems = [];
    const here = String(current ?? "default").toLowerCase();
    const names = ["default", ...users].filter((n, i, all) => n.toLowerCase() !== here && all.findIndex((m) => m.toLowerCase() === n.toLowerCase()) === i);
    for (const name of names) {
      const id = `${PROFILE_MENU_PREFIX}${name}`;
      browser.menus.create({ id, parentId: PROFILE_MENU, title: name === "default" ? menuTitle("default-profile", "Default profile", browser.i18n?.getUILanguage?.() ?? "") : name, contexts: ["tab"] });
      profileItems.push(id);
    }
    await Promise.resolve(browser.menus.update?.(PROFILE_MENU, { enabled: names.length > 0 })).catch(() => {});
    await Promise.resolve(browser.menus.refresh?.()).catch(() => {});
    return names;
  }

  /**
   * Hand `url` to the official Tor Browser through the launcher. When it is
   * missing, a notification says so and its download page opens.
   * @param {unknown} url
   */
  async function openInTor(url) {
    const fr = String(browser.i18n?.getUILanguage?.() ?? "").startsWith("fr");
    let error = "";
    try {
      const { via } = await daemon.call("browser.tor.open", { url: String(url ?? "") });
      if (via !== "daemon") error = fr ? "le lanceur OxideFox ne répond pas" : "the OxideFox launcher is not running";
    } catch (err) {
      error = String(err?.message ?? err);
    }
    if (!error) return ok({ tor: true });
    await browser.notifications
      ?.create("tor:missing", {
        type: "basic",
        title: fr ? "OxideFox : Tor Browser" : "OxideFox: Tor Browser",
        message: fr
          ? `Impossible d'ouvrir ce site dans Tor Browser (${error}). Installez la version officielle : la page de téléchargement s'ouvre.`
          : `Could not open this site in Tor Browser (${error}). Install the official one: its download page opens.`,
        iconUrl: browser.runtime.getURL("icons/icon.svg"),
      })
      .catch(() => {});
    if (/not installed|pas install/i.test(error)) await browser.tabs.create({ url: TOR_DOWNLOAD }).catch(() => {});
    return fail(error);
  }

  /** `.onion` pages handed over recently, by tab, so one visit opens once. */
  const onionHandled = new Map();

  /**
   * A tab navigating to a `.onion` address: Gecko refuses those
   * (`network.dns.blockDotOnion`), so the page goes to Tor Browser and the
   * tab steps back (or closes when it has no history).
   * @param {number} tabId
   * @param {{ url?: string }} change
   */
  async function handleOnion(tabId, change) {
    if (!isOnionUrl(change?.url)) return false;
    const now = (deps.now ?? Date.now)();
    const last = onionHandled.get(tabId);
    if (last && last.url === change.url && now - last.at < 5000) return false;
    onionHandled.set(tabId, { url: change.url, at: now });
    await openInTor(change.url);
    await browser.tabs.goBack(tabId).catch(() => browser.tabs.remove(tabId).catch(() => {}));
    return true;
  }

  /**
   * The HUD menu entry: on sites where it is off, the HUD no longer loads on
   * the Alt key (nor by itself on local servers); shortcuts, menus and the
   * command bar still load it. Applies to pages opened afterwards.
   * @param {{ url?: string } | undefined} tab
   */
  async function toggleHudOn(tab) {
    let host = "";
    try {
      host = new URL(String(tab?.url ?? "")).hostname;
    } catch {
      host = "";
    }
    if (!host) return fail("this page has no site");
    const stored = await browser.storage.local.get(KEYS.hudOff).catch(() => ({}));
    const next = toggleHudSite(stored?.[KEYS.hudOff], host);
    await browser.storage.local.set({ [KEYS.hudOff]: next.list });
    const fr = String(browser.i18n?.getUILanguage?.() ?? "").startsWith("fr");
    const message = next.off
      ? fr
        ? `HUD OxideFox désactivé sur ${host} (raccourcis et menus restent disponibles). Rechargez la page.`
        : `OxideFox HUD turned off on ${host} (shortcuts and menus still work). Reload the page.`
      : fr
        ? `HUD OxideFox réactivé sur ${host}.`
        : `OxideFox HUD back on for ${host}.`;
    browser.notifications?.create?.(`hud-site:${host}`, { type: "basic", title: "OxideFox", message, iconUrl: browser.runtime.getURL("icons/icon.svg") })?.catch?.(() => {});
    return ok({ host, off: next.off });
  }

  /**
   * Presentation mode (screen sharing, demos): every HUD overlay — toasts,
   * panels, the command bar, error badges — stays hidden on all pages, open
   * ones included, until the mode is turned off again.
   */
  async function togglePresenting() {
    const stored = await browser.storage.local.get(KEYS.presenting).catch(() => ({}));
    const presenting = stored?.[KEYS.presenting] !== true;
    await browser.storage.local.set({ [KEYS.presenting]: presenting });
    const fr = String(browser.i18n?.getUILanguage?.() ?? "").startsWith("fr");
    const message = presenting
      ? fr
        ? "Mode présentation : le HUD OxideFox est masqué sur toutes les pages. Même menu pour le réafficher."
        : "Presentation mode: the OxideFox HUD is hidden on every page. Use the same menu to show it again."
      : fr
        ? "Mode présentation terminé : le HUD OxideFox est de nouveau visible."
        : "Presentation mode off: the OxideFox HUD is visible again.";
    browser.notifications?.create?.("hud-present", { type: "basic", title: "OxideFox", message, iconUrl: browser.runtime.getURL("icons/icon.svg") })?.catch?.(() => {});
    return ok({ presenting });
  }

  /**
   * First install: open the welcome page once (theme, colour, search engine,
   * default browser). Updates and later starts never show it again.
   * @param {{ reason?: string }} details  `runtime.onInstalled` details
   * @returns {Promise<boolean>} whether the page was opened
   */
  async function maybeWelcome(details) {
    if (details?.reason !== "install") return false;
    const stored = await browser.storage.local.get(KEYS.welcomed).catch(() => ({}));
    if (stored?.[KEYS.welcomed]) return false;
    await browser.storage.local.set({ [KEYS.welcomed]: Date.now() });
    await browser.tabs.create({ url: browser.runtime.getURL("pages/welcome.html") });
    return true;
  }

  /**
   * Update to a new feature release: show what changed, once (Firefox fires
   * `onInstalled` with reason "update" a single time per version change).
   * @param {{ reason?: string, previousVersion?: string }} details
   * @returns {Promise<boolean>} whether the page was opened
   */
  async function maybeWhatsNew(details) {
    if (details?.reason !== "update") return false;
    const current = browser.runtime.getManifest?.().version;
    // The release notes (about 20 KB) are read only on an update, not at
    // every start (JS05).
    const { notesSince } = await import("./whats-new-model.mjs");
    if (notesSince(details.previousVersion, current).length === 0) return false;
    const from = encodeURIComponent(String(details.previousVersion));
    await browser.tabs.create({ url: browser.runtime.getURL(`pages/whats-new.html?from=${from}`) });
    return true;
  }

  /**
   * Screenshot any web page — cross-origin pages included, which a page or an
   * iframe can never read — for m04 references. The page opens in a
   * background tab of the current window, is captured once loaded, then
   * closed. An already-open tab on the same URL is captured in place.
   * @param {unknown} url  An http(s) URL.
   * @returns {Promise<{ ok: boolean, dataUrl?: string, title?: string, error?: string }>}
   */
  async function captureUrl(url) {
    let target;
    try {
      target = new URL(String(url));
    } catch {
      return fail("enter a full http(s) address, e.g. https://example.com");
    }
    if (!/^https?:$/.test(target.protocol)) return fail("only http(s) pages can be captured");
    if (!browser.tabs?.captureTab) return fail("this browser cannot capture background tabs");
    const timers = deps.timers ?? globalThis;
    const sleep = (ms) => new Promise((r) => timers.setTimeout(r, ms));
    const open = (await browser.tabs.query({ url: target.href }).catch(() => [])).find((t) => !t.discarded);
    const tab = open ?? (await browser.tabs.create({ url: target.href, active: false }));
    try {
      for (let i = 0; i < 100; i += 1) {
        const now = await browser.tabs.get(tab.id);
        if (now.status === "complete") break;
        await sleep(150);
      }
      await sleep(open ? 0 : 400); // let late layout and web fonts settle
      const dataUrl = await browser.tabs.captureTab(tab.id, { format: "png" });
      const { title = "" } = await browser.tabs.get(tab.id).catch(() => ({}));
      return ok({ dataUrl, title, url: target.href });
    } finally {
      if (!open) await browser.tabs.remove(tab.id).catch(() => {});
    }
  }

  /** The memory settings handed over through `storage.managed`. */
  async function memorySettings() {
    try {
      const m = (await browser.storage.managed?.get(["memory", "tabSleepMinutes", "sleepExceptions", "awakeTabs"])) ?? {};
      const exceptions = Array.isArray(m.sleepExceptions) ? m.sleepExceptions.filter((h) => typeof h === "string") : [];
      return { memory: m.memory ?? "saver", tabSleepMinutes: m.tabSleepMinutes ?? 0, sleepExceptions: exceptions, awakeTabs: awakeLimit(m.awakeTabs) };
    } catch {
      return { memory: "saver", tabSleepMinutes: 0, sleepExceptions: [], awakeTabs: 0 };
    }
  }

  let pageScript = null;
  /**
   * Register the HUD's page loader for the sites the memory level allows
   * (every site, or only local dev servers in `extreme`).
   * @param {unknown} memory
   * @returns {Promise<string[]>} the match patterns
   */
  async function registerPageScript(memory) {
    const matches = pageScriptMatches(memory);
    if (!browser.contentScripts?.register) return matches;
    await pageScript?.unregister?.().catch?.(() => {});
    pageScript = await browser.contentScripts.register({
      matches,
      js: [{ file: "/src/hud/content-loader.js" }],
      runAt: "document_idle",
      allFrames: false,
    });
    return matches;
  }

  let sleepAfter = 0;
  let sleepExceptions = [];
  let awakeBudget = 0;
  /** Battery mode: the setting, and what it asks for right now. */
  let batterySetting = "off";
  /** @type {any} the power check, armed only while battery mode is on */
  let powerTimer = null;
  /** Arm or stop the power check to match the battery-mode setting. */
  function armPowerCheck() {
    const timers = deps.timers ?? globalThis;
    if (batterySetting === "on" && powerTimer === null) {
      powerTimer = timers.setInterval?.(() => checkPower().catch(() => null), POWER_CHECK_MS) ?? null;
    } else if (batterySetting !== "on" && powerTimer !== null) {
      timers.clearInterval?.(powerTimer);
      powerTimer = null;
    }
  }
  let lastPower = null;
  let sleepTimer = null;
  /** What battery mode asks for right now (follows `tab_sleep` live). */
  const batteryNow = () => batteryPlan(lastPower, batterySetting, sleepAfter);

  /**
   * Ask the launcher whether the computer runs on battery and apply battery
   * mode (nothing changes when it is off or the state is unknown).
   * @returns {Promise<{ sleepMinutes: number, pauseWatches: boolean, saving: boolean }>}
   */
  async function checkPower() {
    lastPower = batterySetting === "on" ? ((await daemon.call("browser.power.get").catch(() => null))?.result ?? null) : null;
    ensureSleepTimer();
    return batteryNow();
  }

  /** The tab-sleep check runs while anything may put a tab to sleep. */
  function ensureSleepTimer() {
    const timers = deps.timers ?? globalThis;
    const needed = Boolean(sleepAfter || awakeBudget || batteryNow().sleepMinutes);
    if (needed && !sleepTimer) sleepTimer = timers.setInterval?.(() => sleepTabs().catch(() => []), SLEEP_CHECK_MS) ?? true;
  }

  /**
   * Load the battery-mode setting, follow its changes and check the power
   * state every two minutes while it is on.
   * @returns {Promise<"off" | "on">}
   */
  async function loadBatteryMode() {
    const got = await browser.storage?.local?.get?.(BATTERY_KEY)?.catch?.(() => ({}));
    batterySetting = batteryMode(got?.[BATTERY_KEY]);
    browser.storage?.onChanged?.addListener?.((changes, area) => {
      if (area !== "local" || !changes?.[BATTERY_KEY]) return;
      batterySetting = batteryMode(changes[BATTERY_KEY].newValue);
      checkPower().catch(() => null);
      armPowerCheck();
    });
    await checkPower().catch(() => null);
    // No wake-up at all while battery mode is off (the default).
    armPowerCheck();
    return batterySetting;
  }
  /**
   * Put to sleep the tabs unused for the `tab_sleep` delay and, past the
   * `awake_tabs` budget, the least recently used ones; never a tab holding
   * unsent text (a page that cannot be probed is treated as clean).
   * @returns {Promise<number[]>} the tabs discarded
   */
  async function sleepTabs() {
    const minutes = batteryNow().sleepMinutes;
    if ((!minutes && !awakeBudget) || !browser.tabs?.discard) return [];
    const now = (deps.now ?? Date.now)();
    const tabs = await browser.tabs.query(awakeBudget ? { discarded: false } : { discarded: false, active: false }).catch(() => []);
    const timed = minutes ? sleepCandidates(tabs, { now, minutes, exceptions: sleepExceptions }) : [];
    return sleepNow([...new Set([...timed, ...overBudget(tabs, { limit: awakeBudget, exceptions: sleepExceptions })])]);
  }

  /**
   * Discard `candidates`, except the tabs holding unsent text.
   * @param {number[]} candidates
   * @returns {Promise<number[]>} the tabs discarded
   */
  async function sleepNow(candidates) {
    if (!candidates.length || !browser.tabs?.discard) return [];
    const unsent = await Promise.all(
      candidates.map((id) =>
        Promise.resolve()
          .then(() => browser.tabs.executeScript(id, { code: UNSENT_INPUT_PROBE }))
          .then((results) => results?.[0] === true, () => false),
      ),
    );
    const ids = candidates.filter((_, i) => !unsent[i]);
    if (ids.length) await browser.tabs.discard(ids).catch(() => {});
    return ids;
  }

  /**
   * Open tabs, bookmarks and history matching `query` (the command bar's
   * local search; nothing leaves the computer).
   * @param {string} query
   */
  async function localSearch(query) {
    const text = query.replace(/^#/, "").trim().slice(0, 200);
    if (!text) return [];
    const [tabs, bookmarks, history] = await Promise.all([
      browser.tabs?.query?.({})?.catch?.(() => []) ?? [],
      browser.bookmarks?.search?.(text)?.catch?.(() => []) ?? [],
      browser.history?.search?.({ text, maxResults: 40, startTime: 0 })?.catch?.(() => []) ?? [],
    ]);
    if (text.length >= 3) await withTabText(tabs);
    const read = text.length >= 3 && readDays > 0 ? ((await browser.storage?.local?.get?.(READING_KEY)?.catch?.(() => ({})))?.[READING_KEY] ?? []) : [];
    let found = rankLocal(text, { tabs, bookmarks, history, read });
    // Nothing found, maybe a typo ("tokoi"): the bookmarks are searched with
    // tolerance (Firefox's own search needs the exact letters).
    if (found.length === 0 && /\S{4,}/.test(text)) {
      const all = (await browser.bookmarks?.search?.({})?.catch?.(() => [])) ?? [];
      found = rankLocal(text, { tabs, bookmarks: all.slice(0, 5000), history });
    }
    return found;
  }

  /** Days the reading memory keeps a page (0 = off, the default). */
  let readDays = 0;
  /** Reading-memory timers, by tab id: a page is kept after `DWELL_MS`. */
  const readTimers = new Map();

  /**
   * Load the reading-memory setting, follow its changes, and drop expired
   * pages (all of them when it is off).
   * @returns {Promise<number>} the days kept
   */
  async function loadReadingMemory() {
    const got = await browser.storage?.local?.get?.([READING_DAYS_KEY, READING_KEY])?.catch?.(() => ({}));
    readDays = readingDays(got?.[READING_DAYS_KEY]);
    await keepReading(prune(got?.[READING_KEY] ?? [], (deps.now ?? Date.now)(), readDays));
    browser.storage?.onChanged?.addListener?.((changes, area) => {
      if (area !== "local" || !changes?.[READING_DAYS_KEY]) return;
      readDays = readingDays(changes[READING_DAYS_KEY].newValue);
      if (readDays === 0) {
        for (const timer of readTimers.values()) (deps.timers ?? globalThis).clearTimeout(timer);
        readTimers.clear();
        browser.storage.local.remove(READING_KEY).catch(() => {});
      }
    });
    return readDays;
  }

  /**
   * Save the remembered pages (the key removed when there are none).
   * @param {object[]} pages
   */
  async function keepReading(pages) {
    if (pages.length) await browser.storage?.local?.set?.({ [READING_KEY]: pages })?.catch?.(() => {});
    else await browser.storage?.local?.remove?.(READING_KEY)?.catch?.(() => {});
  }

  /**
   * A tab finished loading or changed: keep its page once it has stayed
   * open `DWELL_MS`, if the reading memory is on and the page may be kept.
   * @param {number} tabId
   * @param {{ url?: string, status?: string }} change
   * @param {{ url?: string, incognito?: boolean }} tab
   */
  function watchReading(tabId, change, tab) {
    const timers = deps.timers ?? globalThis;
    if (change?.url || change?.status === "loading") {
      timers.clearTimeout(readTimers.get(tabId));
      readTimers.delete(tabId);
    }
    if (change?.status !== "complete" || !mayRemember(tab, readDays)) return;
    timers.clearTimeout(readTimers.get(tabId));
    const url = readingKey(tab.url);
    readTimers.set(
      tabId,
      timers.setTimeout(() => {
        readTimers.delete(tabId);
        rememberTab(tabId, url).catch(() => false);
      }, DWELL_MS),
    );
  }

  /**
   * Read and keep a tab's page, if it still shows `url`.
   * @param {number} tabId
   * @param {string} url
   * @returns {Promise<boolean>} whether the page was kept
   */
  async function rememberTab(tabId, url) {
    const tab = await browser.tabs.get(tabId).catch(() => null);
    if (!tab || tab.discarded || readingKey(tab.url) !== url || !mayRemember(tab, readDays)) return false;
    const [text] = (await browser.tabs.executeScript(tabId, { code: `(document.body ? document.body.innerText : "").slice(0, ${PAGE_TEXT_MAX})` }).catch(() => [null])) ?? [null];
    if (typeof text !== "string" || !text.trim()) return false;
    const pages = (await browser.storage.local.get(READING_KEY).catch(() => ({})))?.[READING_KEY] ?? [];
    await keepReading(remember(pages, { url: tab.url, title: tab.title, text }, (deps.now ?? Date.now)(), readDays));
    return true;
  }

  /** Visible text of loaded tabs, by tab id, for finding a tab by its content. */
  const tabText = new Map();
  /** Characters kept in `tabText` at most (about 3 MB), oldest dropped first. */
  const TAB_TEXT_BUDGET = 1_500_000;
  /** Characters read from one page at most. */
  const TAB_TEXT_MAX = 100_000;
  browser.tabs?.onRemoved?.addListener((id) => tabText.delete(id));
  browser.tabs?.onUpdated?.addListener((id, change) => {
    if (change.url || change.status === "loading" || change.discarded) tabText.delete(id);
  });

  /**
   * Give each loaded web tab its visible text (`tab.text`), read once and
   * kept until the page changes. A sleeping (discarded) tab is never woken
   * for this, and the text never leaves the browser.
   * @param {object[]} tabs
   */
  async function withTabText(tabs) {
    const readable = tabs.filter((t) => !t.discarded && t.status === "complete" && /^https?:/.test(t.url ?? "")).slice(0, 40);
    await Promise.all(
      readable.map(async (tab) => {
        const known = tabText.get(tab.id);
        if (known && known.url === tab.url) {
          tab.text = known.text;
          return;
        }
        const read = browser.tabs.executeScript(tab.id, { code: `(document.body ? document.body.innerText : "").slice(0, ${TAB_TEXT_MAX})`, runAt: "document_idle" });
        const timeout = new Promise((resolve) => (deps.timers ?? globalThis).setTimeout(() => resolve(null), 800));
        const result = await Promise.race([read, timeout]).catch(() => null);
        const value = Array.isArray(result) && typeof result[0] === "string" ? result[0] : null;
        if (value === null) return;
        tab.text = value;
        tabText.delete(tab.id);
        tabText.set(tab.id, { url: tab.url, text: value });
      }),
    );
    let total = 0;
    for (const entry of tabText.values()) total += entry.text.length;
    for (const [id, entry] of tabText) {
      if (total <= TAB_TEXT_BUDGET) break;
      total -= entry.text.length;
      tabText.delete(id);
    }
  }

  /**
   * `history_days` and `ua_compat` from the launcher (storage.managed).
   * @returns {Promise<{ historyDays: number, uaCompat: string[] }>}
   */
  async function siteSettings() {
    try {
      const m = (await browser.storage.managed?.get(["historyDays", "uaCompat", "maxDownloads"])) ?? {};
      return { historyDays: Number(m.historyDays) || 0, uaCompat: Array.isArray(m.uaCompat) ? m.uaCompat : [], maxDownloads: Number(m.maxDownloads) || 0 };
    } catch {
      return { historyDays: 0, uaCompat: [], maxDownloads: 0 };
    }
  }

  /** Downloads paused by the limiter, oldest first. */
  const downloadQueue = [];
  /**
   * Keep at most `max` downloads running (`max_downloads`): the newest ones
   * beyond it are paused and resume, oldest first, as the others finish.
   * @param {number} max
   * @returns {boolean} whether the limiter is on
   */
  function limitDownloads(max) {
    if (!(max > 0) || !browser.downloads?.onCreated) return false;
    const balance = async () => {
      const running = await browser.downloads.search({ state: "in_progress", paused: false });
      for (const id of downloadsToPause(running, max)) {
        await browser.downloads.pause(id).then(() => downloadQueue.includes(id) || downloadQueue.push(id)).catch(() => {});
      }
      if (running.length >= max || downloadQueue.length === 0) return;
      const waiting = await browser.downloads.search({ state: "in_progress", paused: true });
      // Forget the ones the user resumed, cancelled or that ended.
      for (let i = downloadQueue.length - 1; i >= 0; i--) {
        if (!waiting.some((d) => d.id === downloadQueue[i])) downloadQueue.splice(i, 1);
      }
      const next = nextQueuedDownload(downloadQueue, waiting);
      if (next !== null) {
        downloadQueue.splice(downloadQueue.indexOf(next), 1);
        await browser.downloads.resume(next).catch(() => {});
      }
    };
    browser.downloads.onCreated.addListener(() => balance().catch(() => {}));
    browser.downloads.onChanged?.addListener((delta) => {
      if (delta?.state || delta?.paused) balance().catch(() => {});
    });
    return true;
  }

  /**
   * Erase history older than `days` (nothing when 0).
   * @param {number} days
   * @returns {Promise<boolean>} whether a range was erased
   */
  async function pruneHistory(days) {
    const end = historyCutoff(days, (deps.now ?? Date.now)());
    if (end === null || !browser.history?.deleteRange) return false;
    await browser.history.deleteRange({ startTime: 0, endTime: end });
    return true;
  }

  /**
   * `!all` typed in the address bar: the default engine's search for it is
   * turned into the OxideFox Search page before anything is sent.
   * @returns {Promise<boolean>} whether the redirect is in place
   */
  async function applySearchRedirect() {
    if (!browser.webRequest?.onBeforeRequest) return false;
    let searchUrl = "";
    try {
      searchUrl = String((await browser.storage.managed?.get("searchUrl"))?.searchUrl ?? "");
    } catch {
      searchUrl = "";
    }
    searchUrl ||= "https://duckduckgo.com/?q={q}";
    let host;
    try {
      host = new URL(searchUrl.replace("{q}", "x")).hostname;
    } catch {
      return false;
    }
    const page = browser.runtime.getURL("pages/search.html");
    browser.webRequest.onBeforeRequest.addListener(
      (details) => {
        const redirectUrl = searchPageRedirect(details.url, searchUrl, page);
        return redirectUrl ? { redirectUrl } : {};
      },
      { urls: [`*://${host}/*`], types: ["main_frame"] },
      ["blocking"],
    );
    return true;
  }

  let uaScript = null;
  /**
   * Give Chrome's identity to the `ua_compat` sites only.
   * @param {string[]} hosts
   * @returns {Promise<string[]>} the match patterns
   */
  async function applyUaCompat(hosts) {
    const urls = uaCompatPatterns(hosts);
    if (urls.length === 0 || !browser.webRequest?.onBeforeSendHeaders) return [];
    browser.webRequest.onBeforeSendHeaders.addListener((details) => ({ requestHeaders: withUserAgent(details.requestHeaders) }), { urls }, ["blocking", "requestHeaders"]);
    await uaScript?.unregister?.().catch?.(() => {});
    uaScript = await browser.contentScripts?.register?.({ matches: urls, js: [{ code: navigatorOverrideCode() }], runAt: "document_start", allFrames: true });
    return urls;
  }

  /**
   * Open the session marked "Open at start" (pinned tabs stay pinned),
   * skipping the tabs a restored session already brought back.
   * @returns {Promise<number>} tabs opened
   */
  async function openStartupSession() {
    const key = LIBRARY_KEYS.sessions;
    const sessions = (await browser.storage.local.get(key))?.[key] ?? [];
    const tabs = startupTabs(sessions, await browser.tabs.query({}));
    for (const [i, t] of tabs.entries()) await browser.tabs.create({ url: t.url, pinned: t.pinned, active: i === 0 && !t.pinned });
    return tabs.length;
  }

  /** Wire every listener and start the daemon connection. */
  /**
   * The macro recorder, per tab: what a tab records or plays, kept here so
   * it goes on after a page load on the same site (the HUD of the new page
   * is told where to resume). Only content scripts of that tab reach it.
   */
  const macros = (() => {
    /** tabId → { mode: "record", origin, steps } | { mode: "play", origin, macro, index } */
    const tabs = new Map();
    const store = () => browser.storage.local;
    async function message(msg, sender) {
      const tabId = sender?.tab?.id;
      if (!Number.isInteger(tabId) || fromExtensionPage(sender)) return fail("macros run in a web page's tab");
      const state = tabs.get(tabId);
      const url = String(sender.tab.url ?? sender.url ?? "");
      switch (msg.op) {
        case "start": {
          let origin;
          try {
            origin = new URL(url).origin;
          } catch {
            return fail("no page address");
          }
          if (!sameSite(origin, url)) return fail("macros record on http and https pages");
          tabs.set(tabId, { mode: "record", origin, steps: [{ type: "goto", url }] });
          return ok({ count: 1 });
        }
        case "step":
          if (state?.mode !== "record" || !sameSite(state.origin, url)) return fail("not recording");
          if (!msg.step || typeof msg.step.type !== "string" || !["click", "fill", "select", "check", "press"].includes(msg.step.type)) return fail("bad step");
          state.steps = addStep(state.steps, msg.step);
          return ok({ count: state.steps.length });
        case "stop": {
          tabs.delete(tabId);
          if (state?.mode !== "record") return ok({ saved: null });
          if (msg.save === false || state.steps.length < 2) return ok({ saved: null });
          const all = (await store().get(MACROS_KEY))?.[MACROS_KEY] ?? {};
          const macro = { name: nextMacroName(macrosFor(all, state.origin)), steps: state.steps, created: (deps.now ?? Date.now)() };
          await store().set({ [MACROS_KEY]: saveMacro(all, state.origin, macro) });
          return ok({ saved: macro });
        }
        case "play": {
          let origin;
          try {
            origin = new URL(url).origin;
          } catch {
            return fail("no page address");
          }
          const all = (await store().get(MACROS_KEY))?.[MACROS_KEY] ?? {};
          const macro = macrosFor(all, origin).find((m) => m.name === msg.name);
          if (!macro) return fail("no such macro on this site");
          tabs.set(tabId, { mode: "play", origin, macro, index: 0 });
          return ok({ macro });
        }
        case "progress":
          if (state?.mode === "play" && Number.isInteger(msg.index)) state.index = msg.index;
          return ok();
        case "done":
          if (state?.mode === "play") tabs.delete(tabId);
          return ok();
        case "state":
          return ok({ state: state ? { mode: state.mode, count: state.steps?.length ?? 0, index: state.index ?? 0 } : null });
        default:
          return fail("unknown macro operation");
      }
    }
    /** A page finished loading in a tab that records or plays. */
    function loaded(tabId, tab) {
      const state = tabs.get(tabId);
      if (!state) return null;
      // Another site: the macro stops there (it never follows you away).
      if (!sameSite(state.origin, tab?.url ?? "")) {
        tabs.delete(tabId);
        return null;
      }
      if (state.mode === "record") {
        state.steps = addStep(state.steps, { type: "goto", url: tab.url, auto: true });
        return sendToPage(tab, "macro-resume", { mode: "record", count: state.steps.length });
      }
      return sendToPage(tab, "macro-resume", { mode: "play", macro: state.macro, index: state.index });
    }
    return { message, loaded, forget: (tabId) => tabs.delete(tabId), state: (tabId) => tabs.get(tabId) ?? null };
  })();

  async function install() {
    browser.tabs.onUpdated?.addListener?.((tabId, change, tab) => {
      if (change?.status !== "complete") return;
      Promise.resolve(macros.loaded(tabId, tab)).catch(() => null);
      runAutoSnippets(tabId, tab).catch(() => 0);
    });
    browser.storage?.onChanged?.addListener?.((changes, area) => {
      if (area === "local" && changes?.[SNIPPETS_KEY]) snippetCache = changes[SNIPPETS_KEY].newValue ?? [];
      if (area === "local" && changes?.[NOTES_KEY]) noteCache = changes[NOTES_KEY].newValue ?? {};
    });
    browser.tabs.onRemoved?.addListener?.((tabId) => macros.forget(tabId));
    browser.runtime.onStartup?.addListener(() => {
      openStartupSession().catch(() => 0);
    });
    browser.runtime.onInstalled?.addListener((details) => {
      maybeWelcome(details).catch(() => false);
      maybeWhatsNew(details).catch(() => false);
    });
    browser.runtime.onMessage.addListener(handleMessage);
    browser.commands?.onCommand.addListener(handleCommand);
    if (browser.menus) {
      // Titles in the browser's language (French or English).
      const language = browser.i18n?.getUILanguage?.() ?? "";
      const t = (id, title) => menuTitle(id, title, language);
      for (const menu of MENUS) browser.menus.create({ ...menu, title: t(menu.id, menu.title) });
      // "Search with…" on a selection: one entry per engine.
      browser.menus.create({ id: "search-with", title: t("search-with", "Search \"%s\" with"), contexts: ["selection"] });
      for (const key of SEARCH_WITH) {
        browser.menus.create({ id: `${SEARCH_WITH_PREFIX}${key}`, parentId: "search-with", title: BANGS[key].name, contexts: ["selection"] });
      }
      browser.menus.create({ id: HUD_SITE_MENU, title: t(HUD_SITE_MENU, "OxideFox: turn the HUD off or on for this site"), contexts: ["page"] });
      browser.menus.create({ id: TOR_MENU, title: t(TOR_MENU, "Open link in Tor Browser"), contexts: ["link"] });
      browser.menus.create({ id: PRESENT_MENU, title: t(PRESENT_MENU, "OxideFox: presentation mode (hide or show the HUD everywhere)"), contexts: ["page"] });
      browser.menus.create({ id: PROFILE_MENU, title: t(PROFILE_MENU, "Move tab to profile"), contexts: ["tab"] });
      browser.menus.onShown?.addListener((info) => {
        refreshProfileMenu(info).catch(() => []);
      });
      browser.menus.onClicked.addListener(handleMenu);
    }
    browser.browserAction?.onClicked.addListener(() => browser.sidebarAction?.toggle?.());
    // A download cut by the network resumes by itself, a few times, later
    // each time (download-model.mjs); one resume waits at a time.
    const resumeAttempts = new Map();
    const resumeWaiting = new Set();
    browser.downloads?.onChanged?.addListener((delta) => {
      if (delta?.state?.current === "complete") resumeAttempts.delete(delta.id);
      if (delta?.state?.current !== "interrupted" || resumeWaiting.has(delta.id)) return;
      browser.downloads
        .search({ id: delta.id })
        .then(([item]) => {
          const attempts = resumeAttempts.get(delta.id) ?? 0;
          const wait = resumeDelay(item, attempts);
          if (wait === null || resumeWaiting.has(delta.id)) return;
          resumeAttempts.set(delta.id, attempts + 1);
          resumeWaiting.add(delta.id);
          (deps.timers ?? globalThis).setTimeout(() => {
            resumeWaiting.delete(delta.id);
            browser.downloads.resume(delta.id).catch(() => {});
          }, wait);
        })
        .catch(() => {});
    });
    // A download that finishes while OxideFox is in the background gets a
    // system notification; clicking it shows the file in its folder.
    browser.downloads?.onChanged?.addListener((delta) => {
      if (delta?.state?.current !== "complete" || !browser.notifications) return;
      focused()
        .then(async (yes) => {
          const [item] = await browser.downloads.search({ id: delta.id });
          const name = String(item?.filename ?? "").split(/[\\/]/).pop() || "file";
          // Programs and scripts: a warning even while OxideFox has the focus.
          if (isExecutableName(name)) {
            let site = "";
            try {
              site = new URL(String(item?.referrer || item?.url || "")).hostname;
            } catch {
              site = "";
            }
            const fr = String(browser.i18n?.getUILanguage?.() ?? "").startsWith("fr");
            const from = site ? (fr ? ` (venant de ${site})` : ` (from ${site})`) : "";
            await browser.notifications.create(`download:${delta.id}`, {
              type: "basic",
              title: fr ? "OxideFox : programme téléchargé" : "OxideFox: program downloaded",
              message: fr
                ? `${name}${from} peut modifier votre ordinateur. Ne l'ouvrez que si vous faites confiance à sa source.`
                : `${name}${from} can change your computer. Open it only if you trust where it comes from.`,
              iconUrl: browser.runtime.getURL("icons/icon.svg"),
            });
            return;
          }
          if (yes) return;
          const fr = String(browser.i18n?.getUILanguage?.() ?? "").startsWith("fr");
          await browser.notifications.create(`download:${delta.id}`, { type: "basic", title: "OxideFox", message: fr ? `Téléchargement terminé : ${name}` : `Download complete: ${name}`, iconUrl: browser.runtime.getURL("icons/icon.svg") });
        })
        .catch(() => {});
    });
    browser.notifications?.onClicked?.addListener((id) => {
      if (String(id).startsWith("download:")) browser.downloads.show(Number(String(id).slice(9))).catch(() => {});
      if (String(id).startsWith("agent:")) browser.sidebarAction?.open?.()?.catch?.(() => {});
    });
    // Many open tabs: one notification pointing at tab sleep and the task
    // manager, then silence until the count drops well below.
    let tabsWarned = false;
    const countTabs = async (opened) => {
      const tabs = await browser.tabs.query({});
      const next = tabLimit(tabs.length, tabsWarned);
      tabsWarned = next.warned;
      if (!next.notify || !opened || !browser.notifications) return;
      const fr = String(browser.i18n?.getUILanguage?.() ?? "").startsWith("fr");
      await browser.notifications.create("tabs:many", {
        type: "basic",
        title: "OxideFox",
        message: fr
          ? `${tabs.length} onglets ouverts. Maj+Échap montre ceux qui consomment le plus ; la mise en veille des onglets inactifs (Réglages > Mémoire) libère de la mémoire si besoin.`
          : `${tabs.length} open tabs. Shift+Esc shows which ones use the most; putting idle tabs to sleep (Settings > Memory) frees memory if needed.`,
        iconUrl: browser.runtime.getURL("icons/icon.svg"),
      });
    };
    browser.tabs?.onCreated?.addListener(() => countTabs(true).catch(() => {}));
    browser.tabs?.onUpdated?.addListener((tabId, change) => {
      if (change?.url) handleOnion(tabId, change).catch(() => false);
      if (change?.url) guardLookalike(change.url).catch(() => null);
    });
    browser.tabs?.onRemoved?.addListener(() => countTabs(false).catch(() => {}));
    const s = await settings().catch(() => ({ daemonPort: DEFAULT_DAEMON_PORT }));
    daemon.url = daemonUrl(s.daemonPort);
    daemon.status = { ...daemon.status, url: daemon.url };
    daemon.start();
    // Agents' requests (`browser.agent.act`): a long poll on the launcher,
    // only with OxideFox's own engine (the secret comes from its policies).
    agentLoop.start().catch(() => {});
    restoreAfterRestart().catch(() => 0);
    const timers = deps.timers ?? globalThis;
    // Health checks only while an OxideFox window has the focus: the timer
    // is armed when a window gains it and stopped when none has it, so the
    // background page does not wake up while OxideFox is in the background;
    // coming back refreshes at once.
    focused()
      .then((yes) => armHealth(yes))
      .catch(() => {});
    browser.windows?.onFocusChanged?.addListener((id) => {
      const yes = id !== browser.windows.WINDOW_ID_NONE;
      if (yes) daemon.refreshHealth().catch(() => {});
      armHealth(yes);
    });
    await loadCustomBangs(browser).catch(() => {});
    const memory = await memorySettings();
    // A refused pattern must never leave pages without the HUD.
    await registerPageScript(memory.memory).catch(() => registerPageScript("saver").catch(() => []));
    sleepAfter = sleepMinutes(memory.tabSleepMinutes);
    sleepExceptions = memory.sleepExceptions ?? [];
    awakeBudget = memory.awakeTabs ?? 0;
    ensureSleepTimer();
    await loadBatteryMode().catch(() => "off");
    // The budget is checked as soon as a tab is opened, not a minute later.
    if (awakeBudget) browser.tabs?.onCreated?.addListener?.(() => timers.setTimeout?.(() => sleepTabs().catch(() => []), 2000));
    const site = await siteSettings();
    await applyUaCompat(site.uaCompat).catch(() => []);
    await applySearchRedirect().catch(() => false);
    limitDownloads(site.maxDownloads);
    if (site.historyDays > 0) {
      pruneHistory(site.historyDays).catch(() => false);
      timers.setInterval?.(() => pruneHistory(site.historyDays).catch(() => false), HISTORY_PRUNE_EVERY_MS);
    }
    // Reminders and page watches: a light check every 10 minutes, armed
    // only while there is a reminder or a watch.
    checkReminders().catch(() => 0);
    await armReminders().catch(() => false);
    browser.storage?.onChanged?.addListener?.((changes, area) => {
      if (area === "local" && (changes?.[KEYS.reminders] || changes?.[KEYS.watches])) armReminders().catch(() => false);
    });
    // Notes: the icon follows the page; clicking it edits the note.
    browser.tabs?.onUpdated?.addListener?.((tabId, change, tab) => {
      if (change?.url || change?.status === "complete") showNoteIcon(tabId, tab?.url ?? change.url).catch(() => false);
      watchReading(tabId, change, tab ?? {});
    });
    browser.tabs?.onRemoved?.addListener?.((tabId) => {
      (deps.timers ?? globalThis).clearTimeout(readTimers.get(tabId));
      readTimers.delete(tabId);
    });
    await loadReadingMemory().catch(() => 0);
    browser.pageAction?.onClicked?.addListener?.((tab) => {
      editNote(tab).catch(() => null);
    });
    if (browser.contextualIdentities) {
      await loadAutoContainers().catch(() => "off");
      // Woken for banks and webmail only, never for the other pages.
      browser.webRequest?.onBeforeRequest?.addListener(isolateSensitive, { urls: [...CONTAINER_PATTERNS], types: ["main_frame"] }, ["blocking"]);
    }
  }

  /**
   * The fingerprint of a page as fetched without cookies (what changed for
   * everyone, not what changed in your account), or "" when it fails.
   * @param {string} url
   * @returns {Promise<string>}
   */
  async function fetchFingerprint(url) {
    try {
      const response = await fetchImpl(url, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
      return response.ok ? pageFingerprint(await response.text()) : "";
    } catch {
      return "";
    }
  }

  /**
   * Reopen the tabs whose reminder is due, with a notification.
   * @returns {Promise<number>} how many came back
   */
  /** @type {any} the reminders and watches check */
  let remindersTimer = null;
  /**
   * Arm the 10-minute reminders and watches check while there is at least
   * one of either; stop it otherwise.
   * @returns {Promise<boolean>} whether it is armed
   */
  async function armReminders() {
    const timers = deps.timers ?? globalThis;
    const got = (await browser.storage?.local?.get?.([KEYS.reminders, KEYS.watches])) ?? {};
    const needed = (got[KEYS.reminders]?.length ?? 0) + (got[KEYS.watches]?.length ?? 0) > 0;
    if (needed && remindersTimer === null) {
      remindersTimer =
        timers.setInterval?.(() => {
          checkReminders().catch(() => 0);
          checkWatches().catch(() => []);
        }, REMINDERS_EVERY_MS) ?? null;
    } else if (!needed && remindersTimer !== null) {
      timers.clearInterval?.(remindersTimer);
      remindersTimer = null;
    }
    return needed;
  }

  async function checkReminders() {
    const list = (await browser.storage.local.get(KEYS.reminders))?.[KEYS.reminders] ?? [];
    const { due, waiting } = splitDue(list, (deps.now ?? Date.now)());
    if (!due.length) return 0;
    await browser.storage.local.set({ [KEYS.reminders]: waiting });
    for (const r of due) await browser.tabs.create({ url: r.url, active: false }).catch(() => {});
    browser.notifications?.create?.(`remind:${Date.now()}`, { type: "basic", title: "OxideFox", message: due.length === 1 ? `Back as promised: ${due[0].title || due[0].url}` : `${due.length} tabs are back as promised.`, iconUrl: browser.runtime.getURL?.("icons/icon.svg") })?.catch?.(() => {});
    return due.length;
  }

  /**
   * Fetch the watched pages not checked for {@link WATCH_LIMITS}.everyMs
   * and say which ones changed.
   * @returns {Promise<string[]>} the addresses that changed
   */
  async function checkWatches() {
    // Battery mode on battery: the watches wait for the mains.
    if (batteryNow().pauseWatches) return [];
    const list = (await browser.storage.local.get(KEYS.watches))?.[KEYS.watches] ?? [];
    const now = (deps.now ?? Date.now)();
    const changed = [];
    const next = [];
    for (const w of list) {
      if (now - (w.checked ?? 0) < WATCH_LIMITS.everyMs) {
        next.push(w);
        continue;
      }
      const fingerprint = await fetchFingerprint(w.url);
      // A failed fetch is not a change.
      if (fingerprint && w.fingerprint && fingerprint !== w.fingerprint) changed.push(w.url);
      next.push({ ...w, fingerprint: fingerprint || w.fingerprint, checked: now, changed: fingerprint && fingerprint !== w.fingerprint ? now : w.changed });
    }
    if (list.length) await browser.storage.local.set({ [KEYS.watches]: next });
    for (const url of changed) {
      const w = list.find((x) => x.url === url);
      browser.notifications?.create?.(`watch:${url}`, { type: "basic", title: "OxideFox", message: `This page changed: ${w?.title || url}`, iconUrl: browser.runtime.getURL?.("icons/icon.svg") })?.catch?.(() => {});
    }
    return changed;
  }

  /**
   * While a Zen focus run lasts, distracting sites do not open (the tab
   * stays where it was and a notification says why).
   * @param {{ url: string, type?: string }} details
   * @returns {{ cancel: boolean } | undefined}
   */
  function focusGuard(details) {
    const now = (deps.now ?? Date.now)();
    if (!focusUntil || now > focusUntil || !isDistraction(details.url)) return undefined;
    const left = Math.max(1, Math.round((focusUntil - now) / 60_000));
    browser.notifications?.create?.("focus:blocked", { type: "basic", title: "OxideFox Zen", message: `Focus time: ${new URL(details.url).hostname} waits ${left} more min.`, iconUrl: browser.runtime.getURL?.("icons/icon.svg") })?.catch?.(() => {});
    return { cancel: true };
  }

  /** Sites already warned about in this session (one warning per site). */
  const warnedLookalikes = new Set();
  /** The user's frequent sites, refreshed at most hourly. */
  let frequentSites = { at: 0, domains: [] };

  /**
   * Warn once when a tab opens a site that imitates one the user visits
   * often or a brand phishing kits copy (see guard-model.mjs).
   * @param {string} url
   * @returns {Promise<string | null>} the imitated site, or null
   */
  async function guardLookalike(url) {
    let host = "";
    try {
      const u = new URL(url);
      if (!/^https?:$/.test(u.protocol)) return null;
      host = u.hostname;
    } catch {
      return null;
    }
    if (warnedLookalikes.has(host)) return null;
    const now = (deps.now ?? Date.now)();
    if (now - frequentSites.at > 3600_000) {
      const top = (await browser.topSites?.get?.({ limit: 40 })?.catch?.(() => [])) ?? [];
      const domains = [];
      for (const t of top) {
        try {
          domains.push(new URL(t.url).hostname);
        } catch {
          // Not an address: skipped.
        }
      }
      frequentSites = { at: now, domains };
    }
    const like = lookalikeOf(host, [...frequentSites.domains, ...PHISHED]);
    if (!like) return null;
    warnedLookalikes.add(host);
    const fr = String(browser.i18n?.getUILanguage?.() ?? "").startsWith("fr");
    browser.notifications?.create?.(`lookalike:${host}`, {
      type: "basic",
      title: fr ? "OxideFox : adresse à vérifier" : "OxideFox: check this address",
      message: fr ? `${host} ressemble à ${like}, mais ce n'est pas ce site. Ne tapez ni mot de passe ni carte bancaire sans vérifier.` : `${host} looks like ${like}, but it is not that site. Do not type a password or card number before checking.`,
      iconUrl: browser.runtime.getURL?.("icons/icon.svg"),
    })?.catch?.(() => {});
    return like;
  }

  /**
   * *Summarize This Page* with an AI on this computer (Ollama, LM Studio…):
   * the page text goes to the launcher, which asks the local model; the
   * summary shows in the page. A provider elsewhere is refused here (the
   * sidebar's *Summarize* asks for consent first).
   * @param {{ id: number, title?: string, url?: string }} tab
   */
  async function summarizePage(tab) {
    if (!tab) return fail("no tab");
    const got = await daemon
      .call("browser.ai.get", null)
      .then((r) => r.result)
      .catch(() => null);
    if (!got) return fail("The assistant needs the OxideFox launcher");
    if (!got.endpoint || !got.model) return fail("Choose an AI provider in the sidebar first (Alt+Shift+H)");
    if (!got.local || !isLocalEndpoint(got.endpoint)) return fail("Summarize This Page uses only an AI on this computer (Ollama, LM Studio); for another provider, use Summarize in the sidebar (Alt+Shift+H), which asks first");
    const page = await sendToPage(tab, "page-markdown", { copy: false });
    if (!page?.ok) return page?.ok === false ? page : fail("no page text");
    const lang = String(browser.i18n?.getUILanguage?.() ?? "").startsWith("fr") ? "fr" : "en";
    const built = buildMessages({ task: "summarize", page: { ...page, title: tab.title ?? "", url: tab.url ?? "" }, lang });
    await sendToPage(tab, "summary", { state: "thinking", model: got.model });
    let text = "";
    try {
      text = String((await daemon.call("browser.ai.chat", { messages: built.messages })).result?.reply ?? "");
    } catch (err) {
      const error = String(err?.message ?? err);
      await sendToPage(tab, "summary", { state: "error", error });
      return fail(error);
    }
    await sendToPage(tab, "summary", { state: "done", text, model: got.model, injected: looksInjected(page.markdown), masked: built.masked });
    return ok({ summarized: true, characters: built.pageChars, model: got.model });
  }

  /** Sites already flagged as new in this session (once per site). */
  const newSitesWarned = new Set();
  /**
   * A password field got focus: is this the first time on this site? Known
   * when one of its pages was visited more than a day ago (history visit
   * times). Never for private windows, an empty history (history off: no
   * way to tell), local or IP addresses, or a site flagged already.
   * @param {{ tab?: { url?: string, incognito?: boolean } }} sender
   */
  async function passwordFirstVisit(sender) {
    const tab = sender?.tab;
    const domain = passwordSite(String(tab?.url ?? ""));
    if (!tab || tab.incognito || !domain || newSitesWarned.has(domain) || !browser.history?.search) return ok({ firstVisit: false });
    const now = (deps.now ?? Date.now)();
    const pages = ((await browser.history.search({ text: domain, startTime: 0, maxResults: 50 })) ?? []).filter((p) => onSite(p.url, domain));
    if (visitedBefore(pages.map((p) => p.lastVisitTime), now)) return ok({ firstVisit: false });
    for (const page of pages.slice(0, 10)) {
      const visits = (await browser.history.getVisits({ url: page.url }).catch(() => [])) ?? [];
      if (visitedBefore(visits.map((v) => v.visitTime), now)) return ok({ firstVisit: false });
    }
    if (!pages.length && !((await browser.history.search({ text: "", startTime: 0, maxResults: 1 })) ?? []).length) return ok({ firstVisit: false });
    newSitesWarned.add(domain);
    return ok({ firstVisit: true, domain });
  }

  let autoContainers = containerMode(undefined);
  /** @type {Record<string, string>} the container of each group, once made */
  const containerStores = {};
  /**
   * The container of a group: the one with its name, or a new one.
   * @param {"bank" | "mail"} group
   * @returns {Promise<string | null>} its cookieStoreId
   */
  async function containerFor(group) {
    if (containerStores[group]) return containerStores[group];
    const ids = browser.contextualIdentities;
    if (!ids) return null;
    const look = CONTAINER_GROUPS[group];
    const name = String(browser.i18n?.getUILanguage?.() ?? "").startsWith("fr") ? look.name.fr : look.name.en;
    const found = (await ids.query({ name }).catch(() => []))?.[0] ?? (await ids.create({ name, color: look.color, icon: look.icon }).catch(() => null));
    if (found?.cookieStoreId) containerStores[group] = found.cookieStoreId;
    return found?.cookieStoreId ?? null;
  }

  /**
   * A bank or webmail page you open yourself is reopened in its container
   * (container-model.mjs says when); everything else goes through.
   * @param {{ url: string, originUrl?: string, cookieStoreId?: string, type?: string, method?: string, incognito?: boolean, tabId?: number }} details
   * @returns {Promise<{ cancel?: boolean }>}
   */
  async function isolateSensitive(details) {
    if (autoContainers === "off" || !(details?.tabId >= 0)) return {};
    const group = isolationFor(details, autoContainers, containerStores);
    if (!group) return {};
    const store = await containerFor(group);
    if (!store || details.cookieStoreId === store) return {};
    const tab = await browser.tabs.get(details.tabId).catch(() => null);
    if (!tab) return {};
    const opened = await browser.tabs.create({ url: details.url, cookieStoreId: store, index: tab.index + 1, windowId: tab.windowId, active: tab.active !== false }).catch(() => null);
    if (!opened) return {};
    // A tab that showed a page keeps it; an empty one (new tab, start page)
    // is replaced by the container's tab.
    if (!/^https?:/.test(String(tab.url ?? ""))) await browser.tabs.remove(tab.id).catch(() => {});
    return { cancel: true };
  }

  /** Read the auto-containers setting, and follow its changes. */
  async function loadAutoContainers() {
    const got = await browser.storage?.local?.get?.(AUTO_CONTAINERS_KEY)?.catch?.(() => ({}));
    autoContainers = containerMode(got?.[AUTO_CONTAINERS_KEY]);
    browser.storage?.onChanged?.addListener?.((changes, area) => {
      if (area === "local" && changes?.[AUTO_CONTAINERS_KEY]) autoContainers = containerMode(changes[AUTO_CONTAINERS_KEY].newValue);
    });
    return autoContainers;
  }

  /**
   * Ask for the note on a tab's page (the page's own prompt) and save it.
   * @param {{ id: number, url?: string }} tab
   * @returns {Promise<string | null>} the new note ("" removed), or null if cancelled
   */
  async function editNote(tab) {
    const notes = (await browser.storage.local.get(NOTES_KEY).catch(() => ({})))?.[NOTES_KEY] ?? {};
    const fr = String(browser.i18n?.getUILanguage?.() ?? "").startsWith("fr");
    const question = fr ? "Votre note sur cette page (vide pour l'effacer) :" : "Your note on this page (empty to remove it):";
    const [answer] = (await browser.tabs.executeScript(tab.id, { code: notePrompt(question, noteFor(notes, tab.url)) }).catch(() => [null])) ?? [null];
    if (typeof answer !== "string") return null;
    const next = withNote(notes, tab.url, answer, (deps.now ?? Date.now)());
    await browser.storage.local.set({ [NOTES_KEY]: next });
    await showNoteIcon(tab.id, tab.url, next);
    return noteFor(next, tab.url);
  }

  /**
   * The note icon in the address bar, shown only on a page with a note,
   * with the note as its tooltip.
   * @param {number} tabId
   * @param {string | undefined} url
   * @param {Record<string, { text: string, at: number }>} [known]
   * @returns {Promise<boolean>} whether it is shown
   */
  /** @type {Record<string, { text: string, at: number }> | null} the stored notes, once read */
  let noteCache = null;
  async function showNoteIcon(tabId, url, known) {
    const action = browser.pageAction;
    if (!action) return false;
    if (known) noteCache = known;
    // Read once, then kept fresh by `storage.onChanged`: this runs twice per
    // navigation in every tab, and a storage read each time was waste (H10).
    noteCache ??= (await browser.storage.local.get(NOTES_KEY).catch(() => ({})))?.[NOTES_KEY] ?? {};
    const text = noteFor(noteCache, url ?? "");
    if (!text) {
      await action.hide(tabId)?.catch?.(() => {});
      return false;
    }
    await action.setTitle?.({ tabId, title: text.length > 300 ? `${text.slice(0, 299)}…` : text });
    await action.show(tabId)?.catch?.(() => {});
    return true;
  }

  /** Whether an OxideFox window has the focus (true when unknown). */
  /** @type {any} the health check, armed only while OxideFox has the focus */
  let healthTimer = null;
  /**
   * Arm the health check while an OxideFox window has the focus, stop it
   * otherwise.
   * @param {boolean} on
   */
  function armHealth(on) {
    const timers = deps.timers ?? globalThis;
    if (on && healthTimer === null) {
      healthTimer = timers.setInterval?.(() => daemon.refreshHealth().catch(() => {}), HEALTH_EVERY_MS) ?? null;
    } else if (!on && healthTimer !== null) {
      timers.clearInterval?.(healthTimer);
      healthTimer = null;
    }
  }
  async function focused() {
    if (!browser.windows?.getLastFocused) return true;
    const win = await browser.windows.getLastFocused().catch(() => null);
    return win?.focused !== false;
  }

  return { macros, runAutoSnippets, daemon, agentLoop, runAgentJob, confirmOutside, agentShot: () => lastAgentShot, agents, focused, install, captureUrl, registerPageScript, sleepTabs, memorySettings, siteSettings, pruneHistory, applyUaCompat, applySearchRedirect, limitDownloads, localSearch, openStartupSession, refreshProfileMenu, moveToProfile, setSleepMinutes: (m) => ((sleepAfter = sleepMinutes(m)), ensureSleepTimer(), sleepAfter), setAwakeBudget: (n) => ((awakeBudget = awakeLimit(n)), ensureSleepTimer(), awakeBudget), maybeWelcome, maybeWhatsNew, handleMessage, handleCommand, handleMenu, handleOnion, openInTor, runCommand, settings, saveCapture, workspaces, restartBrowser, restoreAfterRestart, checkReminders, checkWatches, focusGuard, startFocus, stopFocus, guardLookalike, isolateSensitive, loadAutoContainers, editNote, showNoteIcon, loadReadingMemory, watchReading, rememberTab, loadBatteryMode, checkPower, armHealth, armReminders };
}

// Auto-start inside the extension's background page only.
if (globalThis.browser?.runtime?.id && globalThis.location?.protocol === "moz-extension:") {
  // The launcher has just written the saved look into storage.managed: the
  // live copy kept since the last settings save is no longer needed.
  globalThis.browser.storage?.local?.remove(LIVE_LOOK_KEY).catch(() => {});
  createBackground(globalThis.browser).install();
}
