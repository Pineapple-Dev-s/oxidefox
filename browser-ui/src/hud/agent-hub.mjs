// @ts-check
/**
 * agent-hub.mjs
 *
 * The background page's side of outside agents (m10), out of
 * background.mjs (JS01): the loop that takes their requests from the
 * launcher, each agent's own tab, the confirmation window for outside
 * programs (S03), the forbidden pages (I07), the sites list, undoing typed
 * text (I08) and the opt-in pictures for the agent log. The page side is
 * m10; the decisions are agent-act.mjs, confirm-model.mjs,
 * agent-sites-model.mjs, agent-shots-model.mjs and container-model.mjs.
 */

import { createAgentLoop, httpRpc, OPEN_TIMEOUT_MS } from "./agent-act.mjs";
import { CONFIRM_WAIT_MS, confirmPageUrl, confirmReply, isConfirmAnswer, newNonce } from "./confirm-model.mjs";
import { AGENT_SHOTS_KEY, AGENT_SHOTS_ON_KEY, AGENT_SHOT_LIMITS, addShot, mayPicture, shotScale } from "./agent-shots-model.mjs";
import { listedSites, onlyListed, withOnlyListed, withoutSite, withSite } from "./agent-sites-model.mjs";
import { agentForbidden } from "./container-model.mjs";

const ok = (fields = {}) => ({ ok: true, ...fields });
const fail = (error, fields = {}) => ({ ok: false, error: String(error?.message ?? error), ...fields });

/**
 * The agents' part of the background page.
 * @param {{
 *   browser: any,
 *   deps: { timers?: any, now?: () => number },
 *   daemon: { call: (method: string, params?: unknown) => Promise<any> },
 *   fetchImpl: (...args: any[]) => Promise<any>,
 *   settings: () => Promise<{ daemonPort: number }>,
 *   hostCall: (method: string, params?: unknown) => Promise<any>,
 *   activeTab: () => Promise<any>,
 *   sendToPage: (tab: any, action: string, params?: object) => Promise<any>,
 * }} hub
 */
export function createAgentHub({ browser, deps, daemon, fetchImpl, settings, hostCall, activeTab, sendToPage }) {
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

  return { agentLoop, runAgentJob, confirmOutside, agents, loadedTab, agentShot: () => lastAgentShot };
}
