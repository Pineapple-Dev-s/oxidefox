// @ts-check
/**
 * page-errors.mjs — a failure nobody caught on a HUD page becomes a short
 * notice at the bottom of the page instead of a silent no-op: a pin that
 * was not saved because the profile's storage is full, a history that a
 * read-only profile refused, a background page that went away.
 */

import { clipText } from "./text.mjs";

/**
 * The sentence shown for a failure, in the page's language.
 * @param {unknown} reason the rejection reason or the thrown error
 * @param {string} [language] e.g. "fr-FR"; English otherwise
 * @returns {string}
 */
export function failureText(reason, language = "") {
  const fr = /^fr\b/i.test(language);
  const err = /** @type {{ name?: unknown, message?: unknown }} */ (reason && typeof reason === "object" ? reason : {});
  const name = typeof err.name === "string" ? err.name : "";
  const raw = typeof err.message === "string" ? err.message : typeof reason === "string" ? reason : "";
  const message = clipText(raw.replace(/\s+/g, " ").trim(), 160);
  if (name === "QuotaExceededError" || /quota|disk is full|no space/i.test(raw)) {
    return fr
      ? "Pas enregistré : l'espace de stockage du profil est plein. Supprimez des copies hors ligne ou des captures, puis réessayez."
      : "Not saved: the profile's storage is full. Delete some offline copies or captures, then try again.";
  }
  if (/Receiving end does not exist|Could not establish connection|message manager disconnected/i.test(raw)) {
    return fr
      ? "Le HUD ne répond pas pour l'instant. Rechargez la page dans quelques secondes."
      : "The HUD is not answering right now. Reload the page in a few seconds.";
  }
  if (!message) return fr ? "Une action n'a pas abouti." : "Something did not go through.";
  return fr ? `Une action n'a pas abouti : ${message}` : `Something did not go through: ${message}`;
}

/**
 * Show uncaught failures of `win` in a polite live region at the bottom of
 * its page, in the page's language. The same sentence is not stacked; the
 * notice closes on its own after 8 s or with its button. Returns a function that removes the hook.
 * @param {Window} win
 * @param {{ language?: string, ms?: number }} [options]
 * @returns {() => void}
 */
export function showUncaughtFailures(win, options = {}) {
  const doc = win.document;
  // The page's own language (each page sets `<html lang>` from the
  // profile's choice once its settings are read), at the time of the failure.
  const language = () => options.language ?? (doc.documentElement?.lang || win.navigator?.language || "");
  const ms = options.ms ?? 8000;
  /** @type {HTMLElement | null} */
  let box = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const close = () => {
    box?.remove();
    box = null;
  };
  /** @param {unknown} reason */
  const show = (reason) => {
    const lang = language();
    const text = failureText(reason, lang);
    if (box?.dataset.text === text) {
      clearTimeout(timer);
      timer = setTimeout(close, ms);
      return;
    }
    close();
    box = doc.createElement("div");
    box.className = "ox-failure";
    box.dataset.text = text;
    box.setAttribute("role", "status");
    box.style.cssText = [
      "position:fixed", "left:12px", "right:12px", "bottom:16px", "margin-inline:auto", "z-index:2147483000",
      "display:flex", "gap:12px", "align-items:center", "width:fit-content", "max-width:560px",
      "padding:10px 12px 10px 14px", "border-radius:12px", "font:13px/1.45 var(--ox-font-sans, system-ui, sans-serif)",
      "background:var(--ox-raised, Canvas)", "color:var(--ox-text, CanvasText)",
      "border:1px solid var(--ox-red, #e5484d)", "box-shadow:var(--ox-shadow-float, 0 8px 28px rgb(0 0 0 / .28))",
    ].join(";");
    const span = doc.createElement("span");
    span.textContent = text;
    const button = doc.createElement("button");
    button.type = "button";
    button.textContent = "×";
    button.setAttribute("aria-label", /^fr\b/i.test(lang) ? "Fermer" : "Close");
    button.style.cssText = "all:unset;cursor:pointer;padding:0 4px;font-size:18px;line-height:1;opacity:.75";
    button.addEventListener("click", close);
    box.append(span, button);
    (doc.body ?? doc.documentElement).append(box);
    clearTimeout(timer);
    timer = setTimeout(close, ms);
  };
  /** @param {PromiseRejectionEvent} e */
  const onRejection = (e) => show(e.reason);
  win.addEventListener("unhandledrejection", onRejection);
  return () => {
    win.removeEventListener("unhandledrejection", onRejection);
    clearTimeout(timer);
    close();
  };
}
