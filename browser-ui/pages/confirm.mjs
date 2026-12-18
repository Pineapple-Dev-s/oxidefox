// @ts-check
/**
 * confirm.mjs — the window that asks the user to allow an outside
 * program's request (S03; see src/hud/confirm-model.mjs). Refuse has the
 * focus; Escape refuses; closing the window refuses too (the background
 * page sees it close).
 */

import { CONFIRM_ANSWER, confirmView, readConfirmParams } from "../src/hud/confirm-model.mjs";
import { showUncaughtFailures } from "../src/hud/page-errors.mjs";

showUncaughtFailures(window);

const api = globalThis.browser;
const $ = (sel) => document.querySelector(sel);
const { nonce, method, detail } = readConfirmParams(location.search);
const ui = String(api?.i18n?.getUILanguage?.() ?? navigator.language ?? "en");
const view = confirmView(method, detail, ui.startsWith("fr") ? "fr" : "en");

document.documentElement.lang = view.lang;
document.title = `OxideFox · ${view.title}`;
$("#title").textContent = view.title;
$("#intro").textContent = view.intro;
$("#action").textContent = `${view.action}${view.lang === "fr" ? " ?" : "?"}`;
$("#detail").textContent = view.detail;
$("#hint").textContent = view.hint;
$("#allow").textContent = view.allow;
$("#refuse").textContent = view.refuse;

let sent = false;
/** @param {boolean} allow */
async function answer(allow) {
  if (sent) return;
  sent = true;
  await api?.runtime?.sendMessage?.({ type: CONFIRM_ANSWER, nonce, allow }).catch(() => {});
  window.close();
}

$("#allow").addEventListener("click", () => answer(true));
$("#refuse").addEventListener("click", () => answer(false));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") answer(false);
});
$("#refuse").focus();
