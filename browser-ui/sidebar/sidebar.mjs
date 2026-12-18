/**
 * sidebar.mjs
 *
 * The HUD sidebar (also the options page): daemon status, the m11 command
 * list, an m15 vertical tab rail with the Rust telemetry bar, the 15 slots,
 * the m04 onion-skin and m13 workspace panels, m01 captures, and settings.
 */

import { h } from "../src/hud/overlay.mjs";
import { MSG, planCommand } from "../src/hud/protocol.mjs";
import { COMMANDS as M11_COMMANDS, rank } from "../src/capabilities/m11-raycast-command-bar/index.mjs";
import { HUD_COMMANDS, dockerLines, gitSummary } from "../src/hud/dev-model.mjs";
import { protectionCard, protectionLine, weakenedKeys } from "../src/hud/protection-model.mjs";

/** The 24 m11 commands, then the HUD's own. */
const COMMANDS = [...M11_COMMANDS, ...HUD_COMMANDS];
import { createZenChrome } from "../src/capabilities/m15-vertical-zen-chrome/index.mjs";
import { analyzeImageData, renderOverlay, splitComposite, projectKey, rememberReference } from "../src/capabilities/m04-onion-skin-split/index.mjs";
import { createWorkspaceSwitcher } from "../src/capabilities/m13-git-repo-workspaces/index.mjs";
import { mountAssistant } from "./assistant.mjs";
import { mountLibrary } from "./library.mjs";
import { mountConnections } from "./connections.mjs";
import { mountVault } from "./vault.mjs";
import { translateTree } from "../src/hud/sidebar-i18n.mjs";
import { applyProfileTheme } from "../src/hud/page-theme.mjs";
import { untilAnswered } from "../src/hud/retry.mjs";
import { showUncaughtFailures } from "../src/hud/page-errors.mjs";

showUncaughtFailures(window);

const browser = globalThis.browser;
const $ = (sel) => document.querySelector(sel);
const send = (message) => browser.runtime.sendMessage(message);
const el = (tag, attrs, ...children) => h(document, tag, attrs, ...children);

let lastOutput = null;

/** The browser's interface language (the assistant, the protection pill
 * and the French pass follow it). */
const uiLanguage = browser?.i18n?.getUILanguage?.() ?? navigator.language;

// --- theme and accent -----------------------------------------------------------
// The sidebar wears the profile's theme and accent, like every other page
// (it used to keep the default rust whatever the user had chosen).
applyProfileTheme(document, browser).catch(() => {});

// --- AI assistant -------------------------------------------------------------
const assistant = mountAssistant($("#panel-ai"), { send, lang: uiLanguage });
const library = mountLibrary($("#panel-library"), { send, browser });
mountConnections($("#panel-connections"), { send, browser });
const vault = mountVault($("#panel-vault"), { send, browser });
vault.refresh();
assistant.refresh();

// --- French ---------------------------------------------------------------------
// The panels build their text in English; in a French browser it is
// translated now and again whenever a panel redraws.
if (/^fr\b/i.test(uiLanguage)) {
  document.documentElement.lang = "fr";
  translateTree(document.body, uiLanguage);
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "childList") for (const node of record.addedNodes) translateTree(node, uiLanguage);
      else translateTree(record.target, uiLanguage);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["title", "placeholder", "aria-label"] });
}

/**
 * Show a result in the output pane.
 * @param {unknown} value
 * @param {string} label
 */
function show(value, label) {
  lastOutput = value;
  $("#out-label").textContent = label ? `· ${label}` : "";
  $("#out").textContent = JSON.stringify(value, (_, v) => (v instanceof Uint8Array ? `Uint8Array(${v.length})` : v), 2);
}

$("#out-copy").addEventListener("click", () => navigator.clipboard.writeText(JSON.stringify(lastOutput, null, 2)));
// The browser's own settings (theme, search, privacy…) live on the options page.
$("#open-options")?.addEventListener("click", () => globalThis.browser?.runtime?.openOptionsPage?.());

// --- daemon status --------------------------------------------------------------

let zen = null;
let lastVia = null;

function paintStatus(status) {
  // No answer (the background page is starting or restarting): offline.
  if (!status || typeof status !== "object") status = { state: "offline", url: "", lastError: "no answer from the HUD's background page" };
  const pill = $("#daemon");
  pill.className = `pill ${status.state}`;
  pill.textContent = status.state === "online" ? `daemon · ${status.latencyMs ?? "…"} ms` : status.state === "connecting" ? "connecting…" : "in-process";
  pill.title = status.state === "online" ? `${status.url} · v${status.health?.version ?? "?"} · up ${status.health?.uptime_secs ?? 0}s` : `${status.url} unreachable — slots run in-process (${status.lastError ?? "offline"})`;
  const via = status.state === "online" ? "daemon" : "in-process";
  if (lastVia && via !== lastVia) paintSlots();
  if (via === "daemon" && lastVia !== "daemon") {
    paintProtection();
    paintAgents();
  }
  lastVia = via;
}

/** How each per-site agent mode reads in the sidebar. */
const AGENT_MODE_WORDS = {
  fr: { confirm_all: "chaque action vous est demandée", read: "lecture seule", ask: "seuls les gestes risqués sont demandés", deny: "refusé" },
  en: { confirm_all: "you approve each action", read: "read only", ask: "only risky actions are asked", deny: "denied" },
};

/**
 * Agents acting on tabs (`browser.agent.act`): the sites they may act on
 * (I07: a switch for "only the sites I allow", the listed sites, a button
 * for the current tab's site), then those blocked after three refused
 * prompts, with a button to let them ask again. Hidden without OxideFox's
 * own engine (agents cannot act there).
 * @param {string} [notice] what the last change answered, if it failed
 */
async function paintAgents(notice) {
  const reply = await send({ type: MSG.AGENTS }).catch(() => null);
  const status = reply?.ok ? reply.status : null;
  const section = $("#panel-agents");
  const blocked = Array.isArray(status?.blocked) ? status.blocked : [];
  const fr = /^fr/i.test(uiLanguage);
  const words = AGENT_MODE_WORDS[fr ? "fr" : "en"];
  if (!status?.available) {
    section.hidden = true;
    return;
  }
  const change = async (message) => {
    const answer = await send({ type: MSG.AGENTS, ...message }).catch((err) => ({ ok: false, error: String(err) }));
    paintAgents(answer?.ok ? undefined : String(answer?.error ?? "?"));
  };
  const toggle = el("input", { type: "checkbox", id: "agents-only-listed", checked: reply.onlyListed === true, onchange: (e) => change({ onlyListed: e.target.checked }) });
  const rows = [
    el("li", { class: "row" }, el("label", { for: "agents-only-listed" }, toggle, fr ? " Seulement sur les sites que j'autorise" : " Only on the sites I allow")),
    ...(reply.sites ?? []).map((site) =>
      el(
        "li",
        { class: "row" },
        el("span", {}, `${site.pattern} · ${words[site.mode] ?? site.mode}`),
        el("button", { type: "button", class: "mini", title: fr ? "Retirer cette règle" : "Remove this rule", onclick: () => change({ forgetSite: site.pattern }) }, "×"),
      ),
    ),
    el(
      "li",
      { class: "row" },
      el("button", { type: "button", onclick: () => change({ allowSite: true }) }, fr ? "Autoriser le site de cet onglet" : "Allow this tab's site"),
      el("span", { class: "muted" }, reply.onlyListed ? (fr ? "les autres sites sont refusés" : "other sites are refused") : fr ? "les autres sites : chaque action demandée" : "other sites: you approve each action"),
    ),
  ];
  // I08: what agents typed in this tab's fields goes back (clicks cannot).
  const undo = async () => {
    const answer = await send({ type: MSG.AGENTS, undoTyping: true }).catch((err) => ({ ok: false, error: String(err) }));
    if (!answer?.ok) return paintAgents(String(answer?.error ?? "?"));
    const n = answer.restored ?? 0;
    const said = fr ? `${n} champ(s) remis comme avant` : `${n} field(s) put back`;
    const left = answer.kept ? (fr ? `, ${answer.kept} laissé(s) : vous y avez écrit depuis` : `, ${answer.kept} left: you typed there since`) : "";
    paintAgents(`${said}${left}.`);
  };
  rows.push(el("li", { class: "row" }, el("button", { type: "button", onclick: undo }, fr ? "Annuler ce que les agents ont tapé ici" : "Undo what agents typed here")));
  if (notice) rows.push(el("li", { class: "muted", role: "status" }, notice));
  if (status.pending) rows.push(el("li", { class: "muted" }, fr ? `${status.pending} demande(s) en attente` : `${status.pending} request(s) waiting`));
  for (const agent of blocked) {
    rows.push(
      el(
        "li",
        { class: "row" },
        el("span", {}, fr ? `${agent} : bloqué après trois refus` : `${agent}: blocked after three refusals`),
        el("button", { type: "button", onclick: () => change({ unblock: agent }) }, fr ? "Autoriser à nouveau" : "Allow again"),
      ),
    );
  }
  $("#agents").replaceChildren(...rows);
  section.hidden = false;
}

/** The protection level next to the daemon pill (launcher settings). */
async function paintProtection() {
  const pill = $("#protection");
  const reply = await send({ type: MSG.RPC, method: "browser.config.get" }).catch(() => null);
  if (!reply?.ok || reply.via !== "daemon") {
    pill.hidden = true;
    return;
  }
  const config = reply.result?.config;
  const lang = uiLanguage;
  const lowered = weakenedKeys(config);
  pill.textContent = protectionLine(config, lang);
  pill.className = `pill ${lowered.length ? "lowered" : "full"}`;
  pill.title = protectionCard(config, lang).rows.map((r) => `${r.ok ? "✓" : "!"} ${r.label}: ${r.value}`).join("\n");
  pill.hidden = false;
}

/**
 * Feed m15's telemetry bar with a real round trip every second: sidebar →
 * background hub → daemon (WebSocket) → back. Paused while hidden or while
 * nobody uses the sidebar (m15 asleep), so the bar honestly turns "stale"
 * if the hub stops answering while it is in use.
 */
async function pulse() {
  if (document.hidden || !zen?.active()) return;
  const started = performance.now();
  const reply = await send({ type: MSG.RPC, method: "ping" }).catch(() => null);
  if (!reply?.ok) return;
  const ipcMs = Math.round((performance.now() - started) * 10) / 10;
  zen.setTelemetry({ ipcMs: reply.via === "daemon" ? ipcMs : 0, slots: { ready: 15, total: 15 } });
}

browser.runtime.onMessage.addListener((message) => {
  if (message?.type === MSG.STATUS_CHANGED) paintStatus(message.status);
  if (message?.type === MSG.CAPTURES_CHANGED) paintCaptures(message.captures);
});

// --- commands (m11) ---------------------------------------------------------------

async function run(commandId, params) {
  const plan = planCommand(commandId);
  show({ running: commandId, where: plan?.where }, plan?.title ?? commandId);
  const reply = await send({ type: MSG.RUN, command: commandId, params });
  show(reply, plan?.title ?? commandId);
  return reply;
}

function paintCommands() {
  const query = $("#command").value;
  const ids = COMMANDS.map((c) => c.id);
  const { matches } = rank(query, ids);
  const list = $("#command-results");
  const visible = query ? matches.slice(0, 8) : [];
  list.replaceChildren(
    ...visible.map((m, i) => {
      const c = COMMANDS[m.index];
      return el("li", { class: i === 0 ? "active" : "", role: "option", onclick: () => run(c.id) }, el("span", {}, c.title), el("span", { class: "cat" }, c.category));
    }),
  );
  return visible;
}

$("#command").addEventListener("input", paintCommands);
$("#command").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const [first] = paintCommands();
  if (first) run(COMMANDS[first.index].id);
});

// --- tab rail (m15) -----------------------------------------------------------------

const rail = $("#tabbrowser-tabs");

async function paintTabs() {
  const tabs = await browser.tabs.query({ currentWindow: true });
  $("#tab-count").textContent = String(tabs.length);
  rail.replaceChildren(
    ...tabs.map((t) =>
      el(
        "div",
        { class: "tabbrowser-tab", role: "listitem", selected: t.active ? "true" : "false", title: t.url ?? "", onclick: () => browser.tabs.update(t.id, { active: true }) },
        t.favIconUrl && /^(https?|data):/.test(t.favIconUrl) ? el("img", { src: t.favIconUrl, alt: "" }) : el("img", { src: "../icons/icon.svg", alt: "" }),
        el("span", { class: "tab-label-container" }, t.title || t.url || "New tab"),
        el(
          "button",
          {
            class: "close",
            type: "button",
            title: "Close tab",
            onclick: (e) => {
              e.stopPropagation();
              browser.tabs.remove(t.id);
            },
          },
          "✕",
        ),
      ),
    ),
  );
}

for (const event of ["onCreated", "onRemoved", "onActivated", "onMoved", "onAttached", "onDetached"]) browser.tabs[event]?.addListener(() => paintTabs());
browser.tabs.onUpdated?.addListener((_, change) => {
  if (change.title || change.status === "complete" || change.favIconUrl || change.url) paintTabs();
});

// The sidebar *is* the rail, so m15's narrow-window auto-collapse does not
// apply here: labels hide only when the user collapses the rail explicitly.
$("#rail-toggle").addEventListener("click", () => {
  zen?.toggleRail();
  const collapsed = rail.dataset.rail !== "collapsed";
  rail.dataset.rail = collapsed ? "collapsed" : "expanded";
  $("#rail-toggle").setAttribute("aria-pressed", String(collapsed));
});

// --- slots ------------------------------------------------------------------------

/** The m11 command that runs a slot on the page, if any. */
const commandForSlot = (slot) => COMMANDS.find((c) => c.action?.type === "slot" && c.action.target === slot);

async function paintSlots() {
  const reply = await send({ type: MSG.RPC, method: "capability.list" });
  if (!reply?.ok) return;
  $("#slots-via").textContent = reply.via === "daemon" ? "· via Rust daemon" : "· in-process";
  $("#slots").replaceChildren(
    ...reply.result.map((slot) => {
      const command = commandForSlot(slot.id);
      return el(
        "article",
        { class: "slot" },
        el("header", {}, el("b", {}, slot.id), el("span", {}, slot.name), el("kbd", {}, slot.keyboard_shortcut ?? slot.keyboardShortcut ?? "")),
        el("p", {}, slot.summary),
        el(
          "div",
          { class: "row" },
          command ? el("button", { type: "button", class: "primary", onclick: () => run(command.id) }, command.title) : null,
          el(
            "button",
            {
              type: "button",
              onclick: async () => {
                const r = await send({ type: MSG.RPC, method: "capability.execute", params: { id: slot.id } });
                show(r?.ok ? r.result : r, `${slot.id} sample via ${r?.via ?? "?"}`);
              },
            },
            "Run sample",
          ),
        ),
      );
    }),
  );
}

// --- m04 onion skin -------------------------------------------------------------------

let reference = null;
/** The last "now" capture, for the drag-to-compare view. */
let current = null;
/** storage.local key of the references remembered per project. */
const M04_REFS = "m04References";

/** The project (origin) of the active tab, or `null`. */
async function activeProject() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  return projectKey(tab?.url ?? "");
}

/** Keep the reference of the active tab's project for next time. */
async function rememberForProject(imageData, label) {
  const key = await activeProject();
  if (!key) return;
  const canvas = document.createElement("canvas");
  canvas.width = imageData.width;
  canvas.height = imageData.height;
  canvas.getContext("2d").putImageData(imageData, 0, 0);
  const stored = (await browser.storage.local.get(M04_REFS))[M04_REFS];
  const refs = rememberReference(stored, key, { dataUrl: canvas.toDataURL("image/jpeg", 0.85), at: Date.now(), label });
  await browser.storage.local.set({ [M04_REFS]: refs });
}

/** Load the reference remembered for the active tab's project, if any. */
async function loadProjectReference() {
  const key = await activeProject();
  const refs = key ? (await browser.storage.local.get(M04_REFS))[M04_REFS] : null;
  const saved = refs?.[key];
  $("#m04-forget").hidden = !saved;
  if (!saved) return;
  try {
    reference = await captureImageData(saved.dataUrl);
    $("#m04-cmp").disabled = false;
    $("#m04-summary").textContent = `Reference for ${key} restored (${saved.label || new Date(saved.at).toLocaleString()}).`;
  } catch {
    // A damaged picture: capture a new one.
  }
}

/** Paint the drag-to-compare view at the reveal slider's position. */
function paintReveal() {
  if (!reference || !current) return;
  const view = splitComposite(reference, current, Number($("#m04-reveal").value) / 100);
  const canvas = $("#m04-canvas");
  canvas.width = view.width;
  canvas.height = view.height;
  canvas.hidden = false;
  canvas.getContext("2d").putImageData(new ImageData(view.data, view.width, view.height), 0, 0);
}

async function captureImageData(dataUrl) {
  const url = dataUrl ?? (await browser.tabs.captureVisibleTab(undefined, { format: "png" }));
  const img = new Image();
  img.src = url;
  await img.decode();
  // Cap the analysis size; the slot itself bounds its pixel budget too.
  const scale = Math.min(1, 640 / img.naturalWidth);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

$("#m04-ref").addEventListener("click", async () => {
  try {
    reference = await captureImageData();
    $("#m04-cmp").disabled = false;
    $("#m04-summary").textContent = `Reference captured (${reference.width}×${reference.height}), remembered for this project.`;
    await rememberForProject(reference, "captured tab");
    $("#m04-forget").hidden = false;
  } catch (err) {
    $("#m04-summary").textContent = `Capture failed: ${err.message ?? err}`;
  }
});

$("#m04-ref-url").addEventListener("click", async () => {
  const address = $("#m04-url").value.trim();
  $("#m04-summary").textContent = `Capturing ${address}…`;
  const reply = await send({ type: MSG.CAPTURE_URL, url: address });
  if (!reply?.ok) {
    $("#m04-summary").textContent = `Capture failed: ${reply?.error ?? "no answer"}`;
    return;
  }
  try {
    reference = await captureImageData(reply.dataUrl);
    $("#m04-cmp").disabled = false;
    await rememberForProject(reference, reply.url);
    $("#m04-forget").hidden = false;
    $("#m04-summary").textContent = `Reference captured from ${reply.title || reply.url} (${reference.width}×${reference.height}). Now open your build and compare.`;
  } catch (err) {
    $("#m04-summary").textContent = `Capture failed: ${err.message ?? err}`;
  }
});

$("#m04-cmp").addEventListener("click", async () => {
  if (!reference) return;
  try {
    const now = await captureImageData();
    current = now;
    $("#m04-reveal-row").hidden = false;
    const result = analyzeImageData(reference, now, { mode: "diff", threshold: Number($("#m04-threshold").value) || 12 });
    const canvas = $("#m04-canvas");
    canvas.width = result.width;
    canvas.height = result.height;
    canvas.hidden = false;
    renderOverlay(canvas.getContext("2d"), result);
    const diff = result.fields?.diff;
    $("#m04-summary").textContent = diff
      ? `${diff.verdict}: ${diff.match}% match, ${diff.changedPixels} of ${diff.comparedPixels} px changed in ${diff.regionCount} region(s) (threshold ${diff.threshold}).`
      : "No comparable pixels.";
    show({ fields: result.fields, warnings: result.warnings }, "m04 onion skin");
  } catch (err) {
    $("#m04-summary").textContent = `Compare failed: ${err.message ?? err}`;
  }
});

// Drag to compare: the slider, or a drag across the picture, moves the seam
// between the reference (left) and the page now (right).
$("#m04-reveal").addEventListener("input", paintReveal);
$("#m04-canvas").addEventListener("pointerdown", (event) => {
  if (!current) return;
  const canvas = event.currentTarget;
  const move = (e) => {
    const box = canvas.getBoundingClientRect();
    $("#m04-reveal").value = String(Math.round(Math.min(Math.max((e.clientX - box.left) / box.width, 0), 1) * 100));
    paintReveal();
  };
  canvas.setPointerCapture(event.pointerId);
  move(event);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", () => canvas.removeEventListener("pointermove", move), { once: true });
});
$("#m04-forget").addEventListener("click", async () => {
  const key = await activeProject();
  const refs = { ...((await browser.storage.local.get(M04_REFS))[M04_REFS] ?? {}) };
  if (key) delete refs[key];
  await browser.storage.local.set({ [M04_REFS]: refs });
  reference = null;
  current = null;
  $("#m04-cmp").disabled = true;
  $("#m04-forget").hidden = true;
  $("#m04-reveal-row").hidden = true;
  $("#m04-summary").textContent = "Reference forgotten for this project.";
});
browser.tabs.onActivated?.addListener(() => loadProjectReference().catch(() => {}));
loadProjectReference().catch(() => {});

// --- m13 workspaces ---------------------------------------------------------------------

let switcher = null;

$("#m13-refresh").addEventListener("click", async () => {
  const reply = await send({ type: MSG.WORKSPACES });
  if (!reply?.ok) return show(reply, "m13 workspaces");
  const { result, tabs } = reply;
  switcher?.destroy?.();
  const box = $("#m13-switcher");
  box.replaceChildren();
  const showWorkspace = (name) => {
    const w = result.workspaces.find((x) => x.name === name);
    if (!w) return;
    $("#m13-tabs").replaceChildren(
      ...result.tabs
        .filter((t) => w.tabs.includes(t.id))
        .map((t) => {
          const index = Number(String(t.id).replace(/^tab-/, "")) - 1;
          const real = tabs[index];
          return el("li", { onclick: () => real && browser.tabs.update(real.id, { active: true }), style: { cursor: "pointer" } }, real?.title || t.url || t.id, el("span", { class: "muted" }, ` · ${t.via ?? ""}`));
        }),
    );
  };
  switcher = createWorkspaceSwitcher(box, result, { onSwitch: showWorkspace });
  showWorkspace(result.active);
  paintDocker(reply.docker);
  show(result, "m13 workspaces");
});

/** Running containers and their published ports (they join the radar). */
function paintDocker(docker) {
  const list = $("#m13-docker");
  if (!docker) {
    list.replaceChildren(el("li", { class: "muted" }, "Docker: start OxideFox with its launcher to see containers."));
    return;
  }
  if (docker.available === false) {
    list.replaceChildren(el("li", { class: "muted" }, docker.message || "Docker is not running."));
    return;
  }
  const lines = dockerLines(docker);
  list.replaceChildren(...(lines.length ? lines.map((line) => el("li", {}, `🐳 ${line}`)) : [el("li", { class: "muted" }, "Docker: no running container.")]));
}

$("#m13-git").addEventListener("click", async () => {
  const path = $("#m13-git-path").value.trim();
  const out = $("#m13-git-out");
  if (!path) {
    out.textContent = "Type the full path of a project folder.";
    return;
  }
  const reply = await send({ type: MSG.RPC, method: "browser.dev.git", params: { path } });
  if (!reply?.ok) {
    out.textContent = reply?.error ?? "Git state unavailable (start OxideFox with its launcher).";
    return;
  }
  const git = reply.result;
  out.replaceChildren(
    el("strong", {}, gitSummary(git)),
    ...(git.files ?? []).slice(0, 12).map((f) => el("div", { class: "muted" }, `${f.state} ${f.path}`)),
  );
});

// --- m01 captures ---------------------------------------------------------------------

function paintCaptures(captures) {
  const list = $("#captures");
  if (!captures?.length) {
    list.replaceChildren(el("li", { class: "muted" }, "Alt+Click any element on a page."));
    return;
  }
  // Captures stay on this computer (browser.storage.local) until deleted.
  const forget = async (message) => {
    const reply = await send({ type: MSG.CAPTURES, ...message });
    if (reply?.ok) paintCaptures(reply.captures);
  };
  list.replaceChildren(
    ...captures.slice(0, 12).map((c) =>
      el(
        "li",
        {},
        el("b", {}, c.selector ?? c.tag ?? "element"),
        el("div", { class: "muted" }, `${c.title ?? c.url ?? ""}${c.at ? ` · ${new Date(c.at).toLocaleString()}` : ""}`),
        el(
          "div",
          { class: "row" },
          el("button", { type: "button", onclick: () => navigator.clipboard.writeText(c.prompt) }, "Copy prompt"),
          el("button", { type: "button", title: "Put this capture's prompt in the AI assistant's question box", onclick: () => assistant.prefill(c.prompt) }, "→ Assistant"),
          el("button", { type: "button", onclick: () => show(c, "m01 capture") }, "Show"),
          el("button", { type: "button", title: "Delete this capture", onclick: () => forget({ removeAt: c.at }) }, "Delete"),
        ),
      ),
    ),
    el("li", { class: "row" }, el("button", { type: "button", onclick: () => forget({ clear: true }) }, `Delete all ${captures.length} captures`)),
  );
}

// --- settings ---------------------------------------------------------------------------

$("#port").addEventListener("change", async (e) => {
  const reply = await send({ type: MSG.SETTINGS, update: { daemonPort: Number(e.target.value) } });
  show(reply, "settings");
});

// --- boot -------------------------------------------------------------------------------

async function boot() {
  // Opened before the background page listens (a sidebar restored at
  // Firefox's start): ask again, then redraw the panels that asked too early.
  const first = await untilAnswered(() => send({ type: MSG.STATUS }), { onMiss: () => paintStatus(null) });
  if (!first.value) throw new Error("the HUD's background page did not answer; close and reopen the sidebar");
  paintStatus(first.value);
  if (first.tries > 1) {
    for (const panel of [assistant, library, vault]) Promise.resolve(panel?.refresh?.()).catch(() => {});
  }
  const settings = await send({ type: MSG.SETTINGS });
  const port = settings?.ok ? settings.settings?.daemonPort : null;
  if (Number.isInteger(port)) $("#port").value = String(port);
  await paintTabs();
  // The frame loop and the round trips run while the sidebar is used (10 s
  // after the last input), not every second of a sidebar left open.
  zen = createZenChrome(document, { zen: false, collapsed: false, fps: 120, activeMs: 10_000, onWake: () => pulse() });
  await pulse();
  setInterval(pulse, 1000);
  paintStatus(await send({ type: MSG.STATUS }).catch(() => null));
  await paintSlots();
  const captures = await send({ type: MSG.CAPTURES });
  if (captures?.ok) paintCaptures(captures.captures);
  // A command may have asked for a panel before the sidebar was open.
  const { "oxidefox:panel": panel } = await browser.storage.local.get("oxidefox:panel");
  if (panel) {
    await browser.storage.local.remove("oxidefox:panel");
    const target = document.querySelector(`#panel-${panel}`);
    if (target) {
      target.dataset.highlight = "true";
      target.scrollIntoView({ block: "start" });
      if (panel === "m13") $("#m13-refresh").click();
    }
  }
  if (location.hash === "#settings") $("#settings").scrollIntoView();
}

boot().catch((err) => show({ error: String(err?.message ?? err) }, "sidebar boot"));
