// @ts-check
/**
 * panel.mjs — the OxideFox DevTools panel: m08 network-to-code from real
 * traffic, the m03 console pipe on the inspected page, and a daemon console.
 */

import { h } from "../src/hud/overlay.mjs";
import { MSG } from "../src/hud/protocol.mjs";
import { applyProfileTheme } from "../src/hud/page-theme.mjs";
import { harToRecord, isJsonRecord, replayCommands, CONSOLE_HOOK_SOURCE, DRAIN_SOURCE, DRAIN_MS, nextDrainDelay } from "../src/hud/devtools-bridge.mjs";
import { generate, bundleGeneratedCode } from "../src/capabilities/m08-network-to-code/index.mjs";
import { createPipe } from "../src/capabilities/m03-console-error-pipe/index.mjs";
import { showUncaughtFailures } from "../src/hud/page-errors.mjs";

showUncaughtFailures(window);

const browser = globalThis.browser;
const devtools = browser.devtools;
applyProfileTheme(document, browser).catch(() => {});
const $ = (sel) => document.querySelector(sel);
const el = (tag, attrs, ...children) => h(document, tag, attrs, ...children);
const send = (message) => browser.runtime.sendMessage(message);

// --- daemon status ---------------------------------------------------------------
const paintStatus = (status) => {
  const pill = $("#daemon");
  pill.className = `pill ${status?.state ?? "offline"}`;
  pill.textContent = status?.state === "online" ? `daemon · ${status.latencyMs ?? "…"} ms` : "in-process";
};
// The background page may not be up yet (or is restarting): offline, not an
// unhandled rejection.
send({ type: MSG.STATUS }).then(paintStatus, () => paintStatus(null));
browser.runtime.onMessage.addListener((m) => m?.type === MSG.STATUS_CHANGED && paintStatus(m.status));

// --- m08 network to code -------------------------------------------------------------
const MAX_RECORDS = 300;
let records = [];
let seq = 0;
let selected = null;

function paintRequests() {
  const filter = $("#m08-filter").value.trim().toLowerCase();
  const visible = records.filter((r) => !filter || r.url.toLowerCase().includes(filter)).slice(-120).reverse();
  $("#m08-count").textContent = `· ${records.filter(isJsonRecord).length} JSON / ${records.length}`;
  $("#m08-requests").replaceChildren(
    ...visible.map((r) =>
      el(
        "li",
        { class: r === selected ? "active" : "", title: r.url, onclick: () => pick(r) },
        el("span", { class: `pill ${isJsonRecord(r) ? "online" : ""}` }, r.method),
        el("span", {}, String(r.status)),
        el("span", { class: "url" }, r.url),
      ),
    ),
  );
}

function pick(record) {
  selected = record;
  paintRequests();
  const result = generate({ records: [record] });
  const files = $("#m08-files");
  const code = $("#m08-code");
  const showFile = (file) => {
    code.textContent = file ? (result.files?.[file] ?? "") : bundleGeneratedCode(result);
  };
  const replay = replayCommands(record);
  files.replaceChildren(
    ...(result.outputs ?? []).map((file) => el("button", { type: "button", onclick: () => showFile(file) }, file)),
    el("button", { type: "button", title: "Replay this request from a terminal", onclick: () => (code.textContent = replay.curl) }, "curl"),
    el("button", { type: "button", title: "Replay this request from JavaScript", onclick: () => (code.textContent = replay.fetch) }, "fetch"),
    el("button", { type: "button", class: "primary", onclick: () => navigator.clipboard.writeText(bundleGeneratedCode(result)) }, "Copy all"),
  );
  showFile(result.outputs?.[0]);
  if (result.notes?.length) code.textContent = `// ${result.notes.join("\n// ")}\n\n${code.textContent}`;
}

devtools.network.onRequestFinished.addListener(async (request) => {
  let body = null;
  try {
    const [content] = await request.getContent();
    body = typeof content === "string" ? content : null;
  } catch {
    body = null;
  }
  records.push(harToRecord(request, (seq += 1), body));
  if (records.length > MAX_RECORDS) records = records.slice(-MAX_RECORDS);
  paintRequests();
});
devtools.network.onNavigated?.addListener(() => {
  records = [];
  selected = null;
  paintRequests();
});
$("#m08-filter").addEventListener("input", paintRequests);
$("#m08-clear").addEventListener("click", () => {
  records = [];
  selected = null;
  paintRequests();
});

// --- m03 console pipe ----------------------------------------------------------------
let pipe = null;
let feed = [];
let timer = null;
let attached = 0;

const evalInPage = (source) =>
  devtools.inspectedWindow.eval(source).then(([result, error]) => {
    if (error) throw new Error(error.value ?? error.description ?? "eval failed");
    return result;
  });

function paintTraps() {
  $("#m03-count").textContent = `· ${feed.length} unique`;
  $("#m03-traps").replaceChildren(
    ...feed
      .slice(-30)
      .reverse()
      .map((t) => el("li", {}, el("span", { class: `pill ${t.level === "warn" ? "connecting" : "offline"}` }, t.kind ?? t.level), " ", t.message, (t.count ?? 1) > 1 ? el("span", { class: "muted" }, ` ×${t.count}`) : null, t.source ? el("div", { class: "muted" }, `${t.source}${t.line ? `:${t.line}` : ""}`) : null)),
  );
}

async function attach() {
  const page = await evalInPage("location.origin").catch(() => undefined);
  pipe = createPipe({ pageOrigin: typeof page === "string" ? page : undefined });
  feed = [];
  const state = await evalInPage(CONSOLE_HOOK_SOURCE);
  $("#m03-arm").textContent = state === "attached" ? "Attached ✓" : "Attached (already)";
  clearTimeout(timer);
  const generation = (attached += 1);
  /** @param {number} delay  the wait that came before this drain */
  const drain = async (delay) => {
    const raw = await evalInPage(DRAIN_SOURCE).catch(() => "[]");
    let traps = [];
    try {
      traps = JSON.parse(raw);
    } catch {
      traps = [];
    }
    let changed = false;
    for (const t of traps) {
      const { forwarded, trap } = pipe.push(t);
      if (forwarded) feed.push(trap);
      else {
        const known = feed.find((f) => f.fingerprint === trap.fingerprint);
        if (known) known.count = trap.count ?? (known.count ?? 1) + 1;
      }
      changed = true;
    }
    if (changed) paintTraps();
    // A newer attach owns the loop; this one stops.
    if (generation !== attached) return;
    const next = nextDrainDelay(delay, Array.isArray(traps) ? traps.length : 0);
    timer = setTimeout(() => drain(next), next);
  };
  timer = setTimeout(() => drain(DRAIN_MS.min), DRAIN_MS.min);
}

$("#m03-arm").addEventListener("click", () => attach().catch((err) => ($("#m03-arm").textContent = `Attach failed: ${err.message}`)));
$("#m03-copy").addEventListener("click", () => navigator.clipboard.writeText(JSON.stringify(feed, null, 2)));
devtools.network.onNavigated?.addListener(() => {
  if (pipe) setTimeout(() => attach().catch(() => {}), 500);
});

// --- daemon console --------------------------------------------------------------------
$("#rpc-send").addEventListener("click", async () => {
  let params = null;
  const text = $("#rpc-params").value.trim();
  if (text) {
    try {
      params = JSON.parse(text);
    } catch (err) {
      $("#rpc-out").textContent = `invalid params JSON: ${err.message}`;
      return;
    }
  }
  const reply = await send({ type: MSG.RPC, method: $("#rpc-method").value.trim(), params }).catch((err) => ({ ok: false, error: String(err?.message ?? err) }));
  $("#rpc-out").textContent = JSON.stringify(reply ?? { ok: false, error: "no answer from the HUD's background page" }, null, 2);
});
