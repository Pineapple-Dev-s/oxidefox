/**
 * assistant.mjs
 *
 * The sidebar's AI assistant: pick an OpenAI-compatible provider, store the
 * API key (sent once to the launcher, which encrypts it and never gives it
 * back), then summarize the page, explain the selection or ask anything.
 *
 * Supervision: the key is used only after the user allows it for a session
 * (`browser.ai.allow`), a page with prompt-injection phrasing asks first,
 * secret-looking words are masked before a page leaves the PC, and every
 * request lands in the agent log. Replies are shown as plain text.
 */

import { h } from "../src/hud/overlay.mjs";
import { MSG } from "../src/hud/protocol.mjs";
import { PROVIDERS, SESSION_MINUTES, aiLabels, buildMessages, citedTabs, isLocalEndpoint, looksInjected, providerFor, rankPassages } from "../src/hud/ai-model.mjs";

/**
 * Mount the assistant into `root`.
 * @param {HTMLElement} root  an empty section
 * @param {{ send: (message: object) => Promise<any>, lang?: string, clipboard?: { writeText: (s: string) => Promise<void> } }} deps
 * @returns {{ refresh: () => Promise<void>, prefill: (text: string) => void }}
 */
export function mountAssistant(root, { send, lang = "en", clipboard = globalThis.navigator?.clipboard, tabsApi = globalThis.browser?.tabs, windowsApi = globalThis.browser?.windows }) {
  const doc = root.ownerDocument;
  const el = (tag, attrs, ...children) => h(doc, tag, attrs, ...children);
  const L = aiLabels(lang);
  const fr = String(lang).toLowerCase().startsWith("fr");
  const rpc = async (method, params) => {
    const reply = await send({ type: MSG.RPC, method, params: params ?? null }).catch((err) => ({ ok: false, error: String(err?.message ?? err) }));
    if (reply?.ok && reply.via !== "daemon") return { ok: false, error: L.needsDaemon };
    return reply ?? { ok: false, error: L.needsDaemon };
  };

  let state = null;
  const history = [];

  // --- setup ------------------------------------------------------------------
  const provider = el("select", { "aria-label": L.provider }, ...PROVIDERS.map((p) => el("option", { value: p.id }, p.name)), el("option", { value: "custom" }, L.custom));
  const endpoint = el("input", { type: "url", placeholder: "https://…/v1", "aria-label": "API", spellcheck: "false", autocomplete: "off", hidden: true });
  const model = el("input", { type: "text", "aria-label": L.model, placeholder: L.model, spellcheck: "false", autocomplete: "off" });
  const note = el("p", { class: "hint" });
  const getKey = el("a", { target: "_blank", rel: "noopener" }, L.getKey);
  const saveProvider = el("button", { type: "button" }, L.saveProvider);
  const key = el("input", { type: "password", "aria-label": L.key, placeholder: L.keyPlaceholder, autocomplete: "off", spellcheck: "false" });
  const saveKey = el("button", { type: "button" }, L.saveKey);
  const forgetKey = el("button", { type: "button" }, L.forgetKey);
  const keyState = el("p", { class: "hint", "aria-live": "polite" });
  const setup = el(
    "details",
    {},
    el("summary", {}, `${L.provider} · ${L.model} · ${L.key}`),
    el("div", { class: "row" }, provider, model),
    endpoint,
    note,
    el("div", { class: "row" }, saveProvider, getKey),
    el("div", { class: "row" }, key, saveKey),
    el("div", { class: "row" }, forgetKey),
    keyState,
  );

  // --- consent ----------------------------------------------------------------
  const consentText = el("p", {});
  const allow = el("button", { type: "button", class: "primary" }, L.allow);
  const cancel = el("button", { type: "button" }, L.cancel);
  const consent = el("div", { class: "consent", role: "alertdialog", hidden: true }, consentText, el("div", { class: "row" }, allow, cancel));
  /** Ask the user; resolves true on Allow. */
  const confirm = (text) =>
    new Promise((resolve) => {
      consentText.textContent = text;
      consent.hidden = false;
      allow.focus();
      const done = (answer) => {
        consent.hidden = true;
        allow.onclick = cancel.onclick = null;
        resolve(answer);
      };
      allow.onclick = () => done(true);
      cancel.onclick = () => done(false);
    });

  // --- conversation -----------------------------------------------------------
  const summarize = el("button", { type: "button", class: "primary" }, L.summarize);
  const explain = el("button", { type: "button" }, L.explain);
  const question = el("textarea", { rows: 3, placeholder: L.placeholder, "aria-label": L.placeholder });
  const attach = el("input", { type: "checkbox" });
  const allTabs = el("input", { type: "checkbox" });
  const ask = el("button", { type: "button", class: "primary" }, L.ask);
  const status = el("p", { class: "hint", "aria-live": "polite" });
  const log = el("ul", { class: "list ai-log" });
  const revoke = el("button", { type: "button", class: "mini", hidden: true }, L.stop);
  root.append(
    el("h2", { id: "h-ai" }, L.title),
    setup,
    consent,
    el("div", { class: "row" }, summarize, explain),
    question,
    el("div", { class: "row" }, el("label", { class: "ctl" }, attach, ` ${L.attach}`), el("label", { class: "ctl" }, allTabs, ` ${L.allTabs}`), ask),
    status,
    log,
    el("p", { class: "hint" }, L.logged, " ", revoke),
  );

  function paintProvider() {
    const p = PROVIDERS.find((x) => x.id === provider.value) ?? null;
    endpoint.hidden = p !== null;
    note.textContent = p ? p.note[fr ? "fr" : "en"] : "";
    getKey.hidden = !p;
    if (p) getKey.href = p.keys;
    if (p && !model.value) model.value = p.model;
  }
  provider.addEventListener("change", () => {
    const p = PROVIDERS.find((x) => x.id === provider.value);
    if (p) model.value = p.model;
    paintProvider();
  });

  function paintState() {
    if (!state) return;
    const p = providerFor(state.endpoint);
    provider.value = state.endpoint ? (p?.id ?? "custom") : PROVIDERS[0].id;
    endpoint.value = p ? "" : state.endpoint;
    model.value = state.model || "";
    paintProvider();
    keyState.textContent = state.local ? L.localNoKey : state.keyStored ? L.keyStored(state.protection) : L.noKey;
    forgetKey.hidden = !state.keyStored;
    const minutes = Math.ceil((state.allowedSeconds ?? 0) / 60);
    revoke.hidden = minutes === 0;
    revoke.title = minutes ? L.allowedFor(minutes) : "";
    setup.open = !state.endpoint || !state.model || (!state.keyStored && !state.local);
  }

  async function refresh() {
    const reply = await rpc("browser.ai.get");
    if (!reply.ok) {
      status.textContent = L.needsDaemon;
      return;
    }
    state = reply.result;
    status.textContent = "";
    paintState();
  }

  saveProvider.addEventListener("click", async () => {
    const p = PROVIDERS.find((x) => x.id === provider.value);
    const values = { ai_endpoint: p ? p.endpoint : endpoint.value.trim(), ai_model: model.value.trim() };
    const reply = await rpc("browser.config.set", { values });
    status.textContent = reply.ok ? "✓" : String(reply.error ?? "");
    await refresh();
  });
  saveKey.addEventListener("click", async () => {
    const value = key.value.trim();
    if (!value) return;
    const reply = await rpc("browser.ai.key.set", { key: value });
    key.value = "";
    status.textContent = reply.ok ? "✓" : String(reply.error ?? "");
    await refresh();
  });
  forgetKey.addEventListener("click", async () => {
    await rpc("browser.ai.key.clear");
    await refresh();
  });
  revoke.addEventListener("click", async () => {
    await rpc("browser.ai.allow", { minutes: 0 });
    await refresh();
  });

  /**
   * One turn of the conversation; `sources` (tabs) become buttons that
   * bring their tab forward.
   * @param {string} role
   * @param {string} text
   * @param {{ n: number, id: number, title: string, url: string }[]} [sources]
   */
  function addTurn(role, text, sources = []) {
    const copy = el("button", { type: "button", class: "mini", onclick: () => clipboard?.writeText(text) }, L.copy);
    const links = sources.length
      ? el(
          "div",
          { class: "ai-sources", role: "group", "aria-label": L.sources },
          ...sources.map((src) => el("button", { type: "button", class: "mini", title: src.url, onclick: () => tabsApi?.update?.(src.id, { active: true })?.catch?.(() => {}) }, `[${src.n}] ${src.title || src.url}`)),
        )
      : null;
    const item = el("li", { class: `ai-${role}` }, el("div", { class: "ai-text" }, text), links, role === "assistant" || role === "local" ? copy : null);
    log.append(item);
    item.scrollIntoView?.({ block: "nearest" });
  }

  /** "Ask your tabs": the question over the window's tabs, by AI or locally. */
  async function askTabs(typed) {
    const windowId = (await windowsApi?.getCurrent?.()?.catch?.(() => null))?.id;
    const read = await send({ type: MSG.TABS_TEXT, windowId }).catch(() => null);
    const tabs = read?.ok ? read.tabs ?? [] : [];
    if (tabs.length === 0) {
      status.textContent = L.noTabs;
      return;
    }
    const counted = L.tabsRead(tabs.length, read.skipped ?? 0, read.asleep ?? 0);
    const source = (i) => ({ n: i + 1, id: tabs[i].id, title: tabs[i].title, url: tabs[i].url });
    const configured = state && state.endpoint && state.model;
    if (!configured) {
      // No AI set up (or no launcher): the passages that hold the words.
      const hits = rankPassages(tabs, typed);
      addTurn("user", typed);
      addTurn("local", hits.length ? [L.localAnswer, ...hits.map((h) => `[${h.tab + 1}] ${h.passage}`)].join("\n\n") : L.nothingFound, [...new Set(hits.map((h) => h.tab))].map(source));
      question.value = "";
      status.textContent = counted;
      return;
    }
    const built = buildMessages({ task: "ask", question: typed, tabs, history, lang });
    if (looksInjected(tabs.map((t) => t.text).join("\n")) && !(await confirm(L.injected))) return;
    const needsKey = state.keyStored && !isLocalEndpoint(state.endpoint);
    if (needsKey && !(state.allowedSeconds > 0)) {
      if (!(await confirm(L.consent(state.host, built.pageChars)))) return;
      const allowed = await rpc("browser.ai.allow", { minutes: SESSION_MINUTES });
      if (!allowed.ok) {
        status.textContent = String(allowed.error ?? "");
        return;
      }
    } else if (!isLocalEndpoint(state.endpoint) && !(await confirm(L.sendTabs(state.host, tabs.length, built.pageChars)))) {
      // Several pages leave the PC: asked every time.
      return;
    }
    addTurn("user", `${typed} — ${counted}`);
    status.textContent = built.masked ? `${L.masked(built.masked)} ${L.thinking}` : L.thinking;
    for (const b of [summarize, explain, ask]) b.disabled = true;
    try {
      const reply = await rpc("browser.ai.chat", { messages: built.messages });
      if (!reply.ok) {
        status.textContent = String(reply.error ?? "");
        return;
      }
      const text = String(reply.result?.reply ?? "");
      history.push({ role: "user", content: typed.slice(0, 8000) }, { role: "assistant", content: text });
      addTurn("assistant", text, citedTabs(text, tabs.length).map((n) => source(n - 1)));
      question.value = "";
      status.textContent = built.masked ? `${L.masked(built.masked)} ${counted}` : counted;
    } finally {
      for (const b of [summarize, explain, ask]) b.disabled = false;
      await refresh();
    }
  }

  async function run(task) {
    if (task === "ask" && allTabs.checked) {
      const typed = question.value.trim();
      if (!typed) return;
      await refresh().catch(() => null);
      await askTabs(typed);
      return;
    }
    await refresh();
    if (!state) return;
    if (!state.endpoint || !state.model) {
      status.textContent = L.needsProvider;
      setup.open = true;
      return;
    }
    const wantsPage = task !== "ask" || attach.checked;
    let page = null;
    if (wantsPage) {
      const reply = await send({ type: MSG.PAGE_TEXT }).catch(() => null);
      if (!reply?.ok) {
        status.textContent = L.noPage;
        return;
      }
      page = reply;
    }
    const typed = question.value.trim();
    if (task === "ask" && !typed) return;
    const built = buildMessages({ task, question: task === "ask" ? typed : "", page, history, lang });
    if (page && looksInjected(`${page.markdown}\n${page.selection ?? ""}`) && !(await confirm(L.injected))) return;
    const needsKey = state.keyStored && !isLocalEndpoint(state.endpoint);
    if (needsKey && !(state.allowedSeconds > 0)) {
      if (!(await confirm(L.consent(state.host, page ? built.pageChars : 0)))) return;
      const allowed = await rpc("browser.ai.allow", { minutes: SESSION_MINUTES });
      if (!allowed.ok) {
        status.textContent = String(allowed.error ?? "");
        return;
      }
    } else if (page && !needsKey && !isLocalEndpoint(state.endpoint) && !(await confirm(L.sendPage(state.host, built.pageChars)))) {
      // A provider elsewhere that needs no key (X06): no session consent
      // covers it, so the page leaving the PC is asked every time.
      return;
    }
    const shown = task === "ask" ? typed : task === "summarize" ? L.summarize : L.explain;
    addTurn("user", page ? `${shown} — ${page.title || page.url}` : shown);
    status.textContent = built.masked ? `${L.masked(built.masked)} ${L.thinking}` : L.thinking;
    for (const b of [summarize, explain, ask]) b.disabled = true;
    try {
      const reply = await rpc("browser.ai.chat", { messages: built.messages });
      if (!reply.ok) {
        status.textContent = String(reply.error ?? "");
        return;
      }
      const text = String(reply.result?.reply ?? "");
      history.push({ role: "user", content: built.messages.at(-1).content.slice(0, 8000) }, { role: "assistant", content: text });
      addTurn("assistant", text);
      if (task === "ask") question.value = "";
      status.textContent = built.masked ? L.masked(built.masked) : "";
    } finally {
      for (const b of [summarize, explain, ask]) b.disabled = false;
      await refresh();
    }
  }

  summarize.addEventListener("click", () => run("summarize"));
  explain.addEventListener("click", () => run("explain"));
  ask.addEventListener("click", () => run("ask"));
  question.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) run("ask");
  });

  /** Put `text` (an m01 capture's prompt…) in the question box, to review before asking. */
  function prefill(text) {
    question.value = String(text ?? "").slice(0, 20000);
    attach.checked = false;
    root.scrollIntoView?.({ block: "start" });
    question.focus();
  }

  paintProvider();
  return { refresh, prefill };
}
