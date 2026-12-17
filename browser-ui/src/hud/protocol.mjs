// @ts-check
/**
 * protocol.mjs
 *
 * The HUD's internal contract: message types exchanged between the background
 * page, content scripts, the sidebar, and the DevTools panel, plus the plan
 * that maps every m11 command-bar command to the place it runs.
 *
 * Pure data and pure functions only, so the whole routing table is unit-tested
 * in Node (`browser-ui/tests/hud.test.mjs`).
 */

import { COMMANDS } from "../capabilities/m11-raycast-command-bar/index.mjs";
import { HUD_COMMANDS } from "./dev-model.mjs";

/** Default daemon endpoint (see `crates/oxidefox-daemon/src/server.rs`). */
export const DEFAULT_DAEMON_PORT = 9477;

/**
 * WebSocket URL of the daemon on `port`.
 * @param {number} [port]
 * @returns {string}
 */
export function daemonUrl(port = DEFAULT_DAEMON_PORT) {
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1 || p > 65535) throw new RangeError(`invalid daemon port: ${port}`);
  return `ws://127.0.0.1:${p}/`;
}

/** Runtime message types. Every message is `{ type, ...fields }`. */
export const MSG = Object.freeze({
  /** content/sidebar/devtools → background: one JSON-RPC call. `{ method, params }` */
  RPC: "oxidefox:rpc",
  /** any → background: current daemon status. */
  STATUS: "oxidefox:status",
  /** background → all: the daemon status changed. `{ status }` */
  STATUS_CHANGED: "oxidefox:status-changed",
  /** any → background: run an m11 command. `{ command, tabId?, params? }` */
  RUN: "oxidefox:run",
  /** background → content: perform a page action. `{ action, params? }` */
  ACTION: "oxidefox:action",
  /** content → background: an m01 capture to keep. `{ capture }` */
  CAPTURE: "oxidefox:capture",
  /** background → all: the capture list changed. `{ captures }` */
  CAPTURES_CHANGED: "oxidefox:captures-changed",
  /** sidebar → background: stored captures. */
  CAPTURES: "oxidefox:captures",
  /** sidebar → background: tabs grouped into m13 workspaces. */
  WORKSPACES: "oxidefox:workspaces",
  /** sidebar → background: settings `{ daemonPort? }` (read when omitted). */
  SETTINGS: "oxidefox:settings",
  /**
   * sidebar → background: screenshot any URL, cross-origin included (m04
   * references). `{ url }` → `{ dataUrl, width?, title }`
   */
  CAPTURE_URL: "oxidefox:capture-url",
  /** settings page → background: restart the browser through the launcher. */
  RESTART_BROWSER: "oxidefox:restart-browser",
  /**
   * sidebar → background: the active tab's main content as Markdown, for
   * the AI assistant. → `{ ok, markdown, selection, title, url, truncated }`
   */
  PAGE_TEXT: "oxidefox:page-text",
  /** sidebar → background: the text of the window's tabs ("ask your tabs"). `{ windowId? }` */
  TABS_TEXT: "oxidefox:tabs-text",
  /** content script → background: bring this tab forward (an agent prompt). */
  SHOW_TAB: "oxidefox:show-tab",
  /**
   * sidebar → background: agents' state (`browser.agent.status`), or with
   * `unblock: "name"` let a blocked agent ask again.
   */
  AGENTS: "oxidefox:agents",
  /**
   * content (command bar) → background: open tabs, bookmarks and history
   * matching `{ query }` → `{ results: [{ kind, title, url, tabId? }] }`.
   */
  LOCAL_SEARCH: "oxidefox:local-search",
  /**
   * sidebar → background: the hosts a tab talks to, recorded while the
   * Connections panel keeps asking. `{ tabId }` → `{ ok, tab, outside }`
   */
  CONNECTIONS: "oxidefox:connections",
  /** sidebar → background: stop recording connections now (panel closed). */
  CONNECTIONS_STOP: "oxidefox:connections-stop",
  /** content → background: a password field got focus; is this site new? → `{ firstVisit, domain? }` */
  PASSWORD_FOCUS: "oxidefox:password-focus",
  /** content → background: this site's snippets. `{ op: "list" | "run" | "manage", id? }` */
  SNIPPETS: "oxidefox:snippets",
  /** content → background: the macro recorder of this tab. `{ op, ... }` */
  MACRO: "oxidefox:macro",
  /** annotator page → background: the capture to annotate, handed over once. `{ id }` → `{ ok, dataUrl, title }` */
  ANNOTATE_SHOT: "oxidefox:annotate-shot",
  /** content → background: open the sender's tab as this device. `{ device }` */
  DEVICE_VIEW: "oxidefox:device-view",
});

/**
 * RPC methods only extension pages (sidebar, settings) may call, never a
 * content script running inside a web page: they spend the user's AI key,
 * drive agents' requests or send HTTP requests from the launcher.
 * @param {string} method
 * @returns {boolean}
 */
export function extensionOnlyMethod(method) {
  const m = String(method);
  return m.startsWith("browser.ai.") || m === "browser.http.send" || m === "browser.dev.clone" || /^browser\.agent\.(act|next|done|unblock)$/.test(m);
}

/** Where a command runs. */
export const WHERE = Object.freeze({
  /** Inside the active tab, by the content script. */
  PAGE: "page",
  /** In the background page, with privileged WebExtension APIs. */
  BACKGROUND: "background",
  /** In an extension page (sidebar panel or a dedicated tab). */
  PANEL: "panel",
  /** In the DevTools panel (needs the inspected window). */
  DEVTOOLS: "devtools",
});

/**
 * The run plan for every m11 command id. Commands not listed fall back to a
 * deterministic `capability.execute` of their slot on the daemon.
 */
export const PLAN = Object.freeze({
  // Power and display commands.
  "nuke-origin": { where: WHERE.BACKGROUND, slot: "m11" },
  "scan-ports": { where: WHERE.BACKGROUND, slot: "m11" },
  "toggle-theme": { where: WHERE.BACKGROUND, slot: "m11" },
  "toggle-dpr": { where: WHERE.BACKGROUND, slot: "m11" },
  // Capability slots.
  "steal-element": { where: WHERE.PAGE, slot: "m01" },
  "extract-skill": { where: WHERE.PAGE, slot: "m02" },
  "pipe-console": { where: WHERE.PAGE, slot: "m03" },
  "onion-skin": { where: WHERE.PANEL, slot: "m04", panel: "m04" },
  "tweak-vibe": { where: WHERE.PAGE, slot: "m05" },
  "sync-wall": { where: WHERE.PANEL, slot: "m06", page: "pages/sync-wall.html" },
  "shader-radar": { where: WHERE.PAGE, slot: "m07" },
  "network-to-code": { where: WHERE.DEVTOOLS, slot: "m08" },
  "open-vault": { where: WHERE.PAGE, slot: "m09" },
  "pilot-tabs": { where: WHERE.PAGE, slot: "m10" },
  "slop-xray": { where: WHERE.PAGE, slot: "m12" },
  "git-workspaces": { where: WHERE.PANEL, slot: "m13", panel: "m13" },
  "test-armory": { where: WHERE.PAGE, slot: "m14" },
  "zen-mode": { where: WHERE.BACKGROUND, slot: "m15" },
  // Browser commands.
  "hard-reload": { where: WHERE.BACKGROUND, slot: "m11" },
  "copy-url": { where: WHERE.PAGE, slot: "m11" },
  "clear-console": { where: WHERE.PAGE, slot: "m11" },
  "toggle-devtools": { where: WHERE.BACKGROUND, slot: "m11" },
  screenshot: { where: WHERE.BACKGROUND, slot: "m11" },
  "open-settings": { where: WHERE.BACKGROUND, slot: "m11" },
  // HUD-only actions (not in the m11 registry).
  "close-duplicate-tabs": { where: WHERE.BACKGROUND, slot: "m11" },
  "docker-containers": { where: WHERE.BACKGROUND, slot: "m13" },
  "open-in-tor": { where: WHERE.BACKGROUND, slot: "m11" },
  "open-help": { where: WHERE.BACKGROUND, slot: "m11" },
  "duplicate-tab": { where: WHERE.BACKGROUND, slot: "m11" },
  "search-with": { where: WHERE.BACKGROUND, slot: "m11" },
  "copy-page-markdown": { where: WHERE.BACKGROUND, slot: "m10" },
  "read-later": { where: WHERE.BACKGROUND, slot: "m11" },
  "open-library": { where: WHERE.BACKGROUND, slot: "m15" },
  "free-memory": { where: WHERE.BACKGROUND, slot: "m11" },
  "a11y-check": { where: WHERE.BACKGROUND, slot: "m11" },
  "page-note": { where: WHERE.BACKGROUND, slot: "m11" },
  "fingerprint-check": { where: WHERE.BACKGROUND, slot: "m11" },
  "open-in-editor": { where: WHERE.BACKGROUND, slot: "m11" },
  "open-local-clone": { where: WHERE.BACKGROUND, slot: "m11" },
  "annotate-screenshot": { where: WHERE.BACKGROUND, slot: "m11" },
  "view-as-device": { where: WHERE.BACKGROUND, slot: "m11" },
  "forget-site": { where: WHERE.BACKGROUND, slot: "m11" },
  "page-to-csv": { where: WHERE.BACKGROUND, slot: "m11" },
  "page-vitals": { where: WHERE.BACKGROUND, slot: "m11" },
  "screenshot-full": { where: WHERE.BACKGROUND, slot: "m11" },
  "remind-tomorrow": { where: WHERE.BACKGROUND, slot: "m11" },
  "watch-page": { where: WHERE.BACKGROUND, slot: "m11" },
  "verify-download": { where: WHERE.BACKGROUND, slot: "m11" },
  "api-sandbox": { where: WHERE.BACKGROUND, slot: "m11" },
  "json-diff": { where: WHERE.BACKGROUND, slot: "m11" },
  "summarize-page": { where: WHERE.BACKGROUND, slot: "m11" },
  macros: { where: WHERE.BACKGROUND, slot: "m11" },
  "form-steps": { where: WHERE.BACKGROUND, slot: "m14" },
  "snap-tabs": { where: WHERE.BACKGROUND, slot: "m15" },
  snippets: { where: WHERE.BACKGROUND, slot: "m11" },
  // A local search result picked in the command bar (not listed itself).
  "open-local": { where: WHERE.BACKGROUND, slot: "m11" },
  "command-bar": { where: WHERE.PAGE, slot: "m11" },
});

/**
 * Keyboard commands declared in `manifest.json` → the command they run.
 * `_execute_sidebar_action` is handled by Firefox itself.
 */
export const KEYBOARD = Object.freeze({
  "open-command-bar": "command-bar",
  "steal-element": "steal-element",
  "extract-skill": "extract-skill",
  "slop-xray": "slop-xray",
  "test-armory": "test-armory",
  "zen-mode": "zen-mode",
  "open-settings": "open-settings",
  "open-help": "open-help",
  "duplicate-tab": "duplicate-tab",
});

/**
 * Context-menu entries created by the background page.
 * @type {readonly { id: string, title: string, contexts: string[] }[]}
 */
export const MENUS = Object.freeze([
  { id: "steal-element", title: "OxideFox: steal this element (m01)", contexts: ["all"] },
  { id: "extract-skill", title: "OxideFox: extract the design skill (m02)", contexts: ["page"] },
  { id: "slop-xray", title: "OxideFox: X-Ray this page (m12)", contexts: ["page"] },
  { id: "pilot-tabs", title: "OxideFox: accessibility tree for an agent (m10)", contexts: ["page"] },
  { id: "close-duplicate-tabs", title: "OxideFox: close duplicate tabs", contexts: ["tab"] },
]);

/**
 * French titles of the context-menu entries (Firefox groups them in an
 * "OxideFox" submenu), by menu id; other languages keep the English ones.
 */
export const MENU_TITLES_FR = Object.freeze({
  "steal-element": "OxideFox : voler cet élément (m01)",
  "extract-skill": "OxideFox : extraire le style de la page (m02)",
  "slop-xray": "OxideFox : passer la page aux rayons X (m12)",
  "pilot-tabs": "OxideFox : arbre d'accessibilité pour un agent (m10)",
  "close-duplicate-tabs": "OxideFox : fermer les onglets en double",
  "search-with": "Rechercher « %s » avec",
  "hud-site-toggle": "OxideFox : activer ou couper le HUD sur ce site",
  "open-in-tor": "Ouvrir le lien dans Tor Browser",
  "hud-present-toggle": "OxideFox : mode présentation (masquer ou montrer le HUD partout)",
  "move-to-profile": "Déplacer l'onglet vers le profil",
  "default-profile": "Profil principal",
});

/**
 * The title of the menu entry `id` in the browser's language (`fr…` gets
 * French, anything else the English `fallback`).
 * @param {string} id
 * @param {string} fallback
 * @param {string} [language] e.g. `browser.i18n.getUILanguage()`
 * @returns {string}
 */
export function menuTitle(id, fallback, language = "") {
  return (/^fr\b/i.test(String(language)) && MENU_TITLES_FR[id]) || fallback;
}

/**
 * Resolve how to run `commandId`.
 * @param {string} commandId
 * @returns {{ id: string, where: string, slot: string, title: string, panel?: string, page?: string } | null}
 */
export function planCommand(commandId) {
  const plan = PLAN[commandId];
  if (!plan) return null;
  const command = COMMANDS.find((c) => c.id === commandId) ?? HUD_COMMANDS.find((c) => c.id === commandId);
  const title = command?.title ?? (commandId === "command-bar" ? "Open Command Bar" : commandId);
  return { id: commandId, title, ...plan };
}

/**
 * Validate a runtime message's shape. Messages come from our own extension
 * contexts only (Firefox never delivers page messages to `runtime.onMessage`),
 * but the router still refuses anything malformed.
 * @param {unknown} message
 * @returns {message is { type: string }}
 */
export function isHudMessage(message) {
  return Boolean(
    message &&
      typeof message === "object" &&
      "type" in message &&
      typeof message.type === "string" &&
      /** @type {readonly string[]} */ (Object.values(MSG)).includes(message.type),
  );
}

/**
 * Whether `url` is a page the content script can run in.
 * @param {string | undefined} url
 * @returns {boolean}
 */
export function isScriptableUrl(url) {
  if (typeof url !== "string") return false;
  if (!/^(https?|file):/i.test(url)) return false;
  // Firefox forbids extensions on its own add-on store pages.
  return !/^https:\/\/(addons\.mozilla\.org|accounts-static\.cdn\.mozilla\.net|accounts\.firefox\.com)\//i.test(url);
}
