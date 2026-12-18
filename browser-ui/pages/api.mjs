// OxideFox API sandbox: build an HTTP request, send it through the launcher
// (curl, outside the browser: no cookies, no session), read the answer.

import { MSG } from "../src/hud/protocol.mjs";
import { normalizeSettings, accentProperties, pickLanguage } from "../src/hud/start-model.mjs";
import {
  API_HISTORY_KEY,
  API_METHODS,
  API_STRINGS,
  addHistory,
  buildRequest,
  curlCommand,
  fetchSnippet,
  formFromEntry,
  formatBytes,
  historyEntry,
  prettyBody,
  statusKind,
} from "../src/hud/api-model.mjs";
import { showUncaughtFailures } from "../src/hud/page-errors.mjs";

showUncaughtFailures(window);

const api = globalThis.browser;
const $ = (id) => document.getElementById(id);
let S = API_STRINGS.en;
let history = [];
let lastBody = "";

/** The form's current values. */
function readForm() {
  return {
    method: $("method").value,
    url: $("url").value,
    headersText: $("headers").value,
    body: $("body").value,
    follow: $("follow").checked,
  };
}

/** Fill the form (from the history). */
function fillForm(form) {
  $("method").value = form.method;
  $("url").value = form.url;
  $("headers").value = form.headersText;
  $("body").value = form.body;
  $("follow").checked = form.follow;
  $("url").focus();
}

/** Show a problem with the form, or hide it (`null`). */
function showError(text) {
  $("error").hidden = !text;
  $("error").textContent = text ?? "";
}

/** The form as request parameters, or `null` after showing why not. */
function request() {
  const built = buildRequest(readForm());
  if (built.ok) {
    showError(null);
    return built.params;
  }
  const message = S.errors[built.error];
  showError(typeof message === "function" ? message(built.line) : message);
  return null;
}

async function copy(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    const label = button.textContent;
    button.textContent = S.copied;
    setTimeout(() => {
      button.textContent = label;
    }, 1200);
  } catch {
    // The clipboard refused: nothing to undo.
  }
}

function renderHistory() {
  const list = $("history");
  list.replaceChildren();
  for (const entry of history) {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    const verb = document.createElement("span");
    verb.className = "verb";
    verb.textContent = entry.method;
    button.append(verb, document.createTextNode(entry.url));
    button.title = entry.url;
    button.addEventListener("click", () => fillForm(formFromEntry(entry)));
    li.append(button);
    list.append(li);
  }
  $("clear-history").disabled = history.length === 0;
}

function renderAnswer(answer) {
  const status = $("status");
  status.hidden = false;
  status.dataset.kind = statusKind(answer.status);
  status.textContent = `${answer.status}${answer.statusText ? ` ${answer.statusText}` : ""}`;
  $("stats").textContent = S.stats(answer.timeMs, formatBytes(answer.size));
  const notes = [];
  if (answer.truncated) notes.push(S.truncated(formatBytes(answer.size)));
  if (answer.binary) notes.push(S.binary);
  if (answer.url) notes.push(answer.url);
  $("note").textContent = notes.join(" · ");
  const { text } = prettyBody(answer.body, answer.headers);
  lastBody = text;
  $("response-body").textContent = text;
  $("copy-body").disabled = !text;
  const table = $("response-headers");
  table.replaceChildren();
  for (const [name, value] of answer.headers ?? []) {
    const row = document.createElement("tr");
    const th = document.createElement("th");
    th.scope = "row";
    th.textContent = name;
    const td = document.createElement("td");
    td.textContent = value;
    row.append(th, td);
    table.append(row);
  }
  $("response-headers-box").hidden = (answer.headers ?? []).length === 0;
}

async function send(event) {
  event.preventDefault();
  const params = request();
  if (!params) return;
  const button = $("send");
  button.disabled = true;
  button.textContent = S.sending;
  $("status").hidden = true;
  $("stats").textContent = "";
  try {
    const reply = await api.runtime.sendMessage({ type: MSG.RPC, method: "browser.http.send", params });
    if (!reply?.ok) throw new Error(reply?.error ?? S.offline);
    if (reply.via !== "daemon") throw new Error(S.offline);
    renderAnswer(reply.result);
    history = addHistory(history, historyEntry(params));
    await api.storage.local.set({ [API_HISTORY_KEY]: history });
    renderHistory();
  } catch (err) {
    showError(err?.message ?? String(err));
  } finally {
    button.disabled = false;
    button.textContent = S.send;
  }
}

async function main() {
  let managed = {};
  try {
    managed = (await api?.storage?.managed?.get(null)) ?? {};
  } catch {
    // No policy (an installed Firefox): defaults.
  }
  const settings = normalizeSettings(managed, api?.runtime?.getManifest?.().version ?? "");
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  for (const [name, value] of Object.entries(accentProperties(settings.accent))) root.style.setProperty(name, value);
  const lang = pickLanguage(settings.language, api?.i18n?.getUILanguage?.() ?? navigator.language);
  S = API_STRINGS[lang] ?? API_STRINGS.en;
  root.lang = lang;
  document.title = S.title;
  const text = {
    title: S.title,
    subtitle: S.subtitle,
    "method-label": S.method,
    "url-label": S.url,
    send: S.send,
    "headers-label": S.headers,
    "body-label": S.body,
    "follow-label": S.follow,
    "copy-curl": S.copyCurl,
    "copy-fetch": S.copyFetch,
    "response-title": S.response,
    "copy-body": S.copyBody,
    "response-headers-title": S.responseHeaders,
    "history-title": S.history,
    "history-note": S.historyNote,
    "clear-history": S.clearHistory,
  };
  for (const [id, value] of Object.entries(text)) $(id).textContent = value;
  $("note").textContent = S.empty;
  for (const method of API_METHODS) {
    const option = document.createElement("option");
    option.value = method;
    option.textContent = method;
    $("method").append(option);
  }
  $("form").addEventListener("submit", send);
  $("copy-curl").addEventListener("click", (e) => {
    const params = request();
    if (params) copy(curlCommand(params), e.currentTarget);
  });
  $("copy-fetch").addEventListener("click", (e) => {
    const params = request();
    if (params) copy(fetchSnippet(params), e.currentTarget);
  });
  $("copy-body").addEventListener("click", (e) => copy(lastBody, e.currentTarget));
  $("clear-history").addEventListener("click", async () => {
    history = [];
    await api.storage.local.remove(API_HISTORY_KEY);
    renderHistory();
  });
  try {
    const stored = await api.storage.local.get(API_HISTORY_KEY);
    history = Array.isArray(stored?.[API_HISTORY_KEY]) ? stored[API_HISTORY_KEY] : [];
  } catch {
    history = [];
  }
  renderHistory();
  // `?url=` (the command bar on a page): start from that address.
  const from = new URLSearchParams(location.search).get("url");
  if (from && /^https?:\/\//i.test(from)) $("url").value = from;
  $("url").focus();
}

main();
