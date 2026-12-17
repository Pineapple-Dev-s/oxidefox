// @ts-check
/**
 * connections-watch.mjs
 *
 * The sidebar's Connections panel, out of background.mjs (JS01): requests
 * are recorded only while the panel keeps asking, and forgotten once it
 * stops (closed panel). What is recorded and shown is connections-model.mjs.
 */

import { NO_TAB, CONNECTIONS_IDLE_MS, recordConnection, connectionRows } from "./connections-model.mjs";

/**
 * Recording of the requests for the Connections panel.
 * @param {any} browser the WebExtension API (or a test fake)
 * @param {{ timers?: any, now?: () => number }} [deps]
 */
export function createConnectionWatch(browser, deps = {}) {
  /** @type {Map<number, import("./connections-model.mjs").TabConnections>} */
  const connections = new Map();
  let asked = 0;
  /** @type {((details: any) => void) | null} */
  let listener = null;
  /** @type {any} */
  let timer = null;

  /** Stop recording and forget what was recorded. */
  function stop() {
    if (listener) {
      browser.webRequest.onCompleted.removeListener(listener);
      browser.webRequest.onErrorOccurred?.removeListener(listener);
    }
    if (timer !== null) (deps.timers ?? globalThis).clearInterval?.(timer);
    listener = null;
    timer = null;
    connections.clear();
  }

  /**
   * The panel asked: record (from now on, if not already), and stop by
   * itself once it has not asked for a while (the panel was closed).
   * @param {number | undefined} tabId
   */
  function watch(tabId) {
    const now = deps.now ?? Date.now;
    asked = now();
    if (!listener && browser.webRequest?.onCompleted) {
      listener = (details) => {
        recordConnection(connections, details);
      };
      browser.webRequest.onCompleted.addListener(listener, { urls: ["<all_urls>"] });
      browser.webRequest.onErrorOccurred?.addListener(listener, { urls: ["<all_urls>"] });
      timer =
        (deps.timers ?? globalThis).setInterval?.(() => {
          if (now() - asked > CONNECTIONS_IDLE_MS) stop();
        }, CONNECTIONS_IDLE_MS) ?? null;
    }
    return { recording: Boolean(listener), tab: connectionRows(connections.get(tabId)), outside: connectionRows(connections.get(NO_TAB)) };
  }

  return { watch, stop };
}
