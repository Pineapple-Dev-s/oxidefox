// @ts-check
/**
 * connections.mjs
 *
 * The sidebar's Connections panel: the hosts the current tab talks to, and
 * the requests made outside any tab, refreshed every 2 seconds while the
 * panel is open. Closed (the default), nothing is recorded: the background
 * listens to requests only while this panel keeps asking.
 */

import { h } from "../src/hud/overlay.mjs";
import { MSG } from "../src/hud/protocol.mjs";
import { CONNECTIONS_POLL_MS, formatBytes } from "../src/hud/connections-model.mjs";

/**
 * Mount the Connections panel into `root`.
 * @param {HTMLElement} root  an empty section
 * @param {{ send: (message: object) => Promise<any>, browser: any, timers?: { setInterval: Function, clearInterval: Function } }} deps
 * @returns {{ refresh: () => Promise<void>, open: (yes: boolean) => void }}
 */
export function mountConnections(root, { send, browser, timers = globalThis }) {
  const doc = root.ownerDocument;
  /** @type {import("../src/hud/overlay.mjs").ElementMaker} */
  const el = (tag, attrs, ...children) => h(doc, tag, attrs, ...children);
  const summary = el("p", { class: "hint", "aria-live": "polite" });
  const list = el("ul", { class: "list", id: "connections-tab" });
  const outsideList = el("ul", { class: "list", id: "connections-outside" });
  const heavyList = el("ul", { class: "list", id: "connections-heavy" });
  const failedList = el("ul", { class: "list", id: "connections-failed" });
  const reload = el("button", { type: "button", class: "mini" }, "Reload the page");
  const details = el(
    "details",
    { id: "connections" },
    el("summary", {}, el("h2", { id: "h-connections", class: "inline" }, "Connections")),
    el("p", { class: "muted" }, "Live, while this panel is open; nothing is recorded otherwise, nor kept. Reload the page to see all it loads."),
    el("div", { class: "row" }, reload),
    summary,
    list,
    el("h3", {}, "Heaviest requests"),
    heavyList,
    el("h3", {}, "Failed or blocked requests"),
    failedList,
    el("h3", {}, "Outside tabs (the browser, extensions)"),
    outsideList,
  );
  root.append(details);

  const activeTab = async () => (await browser.tabs.query({ active: true, currentWindow: true }).catch(() => []))[0];

  const row = (r) =>
    el(
      "li",
      {},
      el("b", {}, r.host),
      r.thirdParty ? el("span", { class: "pill" }, "other site") : null,
      r.tracker ? el("span", { class: "pill warn" }, r.tracker) : null,
      el("div", { class: "muted" }, `${r.requests} ${r.requests === 1 ? "request" : "requests"} · ${formatBytes(r.bytes)}${r.blocked ? ` · ${r.blocked} blocked` : ""}`),
    );
  const paint = (target, view, empty) => {
    const items = view.rows.slice(0, 100).map(row);
    if (view.more) items.push(el("li", { class: "muted" }, `and ${view.more} more requests to other hosts`));
    target.replaceChildren(...(items.length ? items : [el("li", { class: "muted" }, empty)]));
  };

  // One request: host and path (never the query), what it is, the outcome.
  const request = (r) =>
    el(
      "li",
      {},
      el("code", { class: "path" }, r.path),
      el("div", { class: "muted" }, [r.type.replace(/_/g, " "), r.status ? `HTTP ${r.status}` : "", r.error ?? "", r.bytes ? formatBytes(r.bytes) : ""].filter(Boolean).join(" · ")),
    );
  const paintRequests = (target, items, empty) => target.replaceChildren(...(items?.length ? items.map(request) : [el("li", { class: "muted" }, empty)]));

  let timer = null;
  const refresh = async () => {
    const tab = await activeTab();
    const reply = await send({ type: MSG.CONNECTIONS, tabId: tab?.id }).catch(() => null);
    if (!reply?.ok) {
      summary.textContent = reply?.error ?? "Connections are not available.";
      return;
    }
    const view = reply.tab;
    const others = view.rows.filter((r) => r.thirdParty).length;
    summary.textContent = view.rows.length
      ? `${view.page || "This tab"}: ${view.rows.length} hosts, ${view.sites} ${view.sites === 1 ? "site" : "sites"}, ${others} from other sites, ${view.trackers} classed as trackers by Firefox.`
      : "Nothing recorded for this tab yet.";
    paint(list, view, "No request since the panel opened: reload the page.");
    paintRequests(heavyList, view.heavy, "None yet.");
    paintRequests(failedList, view.failed, "None: every request succeeded.");
    paint(outsideList, reply.outside, "None since the panel opened.");
  };
  const open = (yes) => {
    if (yes && timer === null) {
      refresh();
      timer = timers.setInterval(() => {
        if (doc.visibilityState !== "hidden") refresh();
      }, CONNECTIONS_POLL_MS);
    } else if (!yes && timer !== null) {
      timers.clearInterval(timer);
      timer = null;
      send({ type: MSG.CONNECTIONS_STOP }).catch(() => {});
    }
  };
  details.addEventListener("toggle", () => open(details.open));
  reload.addEventListener("click", async () => {
    const tab = await activeTab();
    if (tab?.id != null) await browser.tabs.reload(tab.id).catch(() => {});
  });
  return { refresh, open };
}
