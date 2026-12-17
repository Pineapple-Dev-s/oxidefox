// @ts-check
/**
 * download-watch.mjs
 *
 * What the background page does with downloads, out of background.mjs
 * (JS01): a download cut by the network resumes by itself, a program or
 * script that finishes gets a warning, and any download that finishes
 * while OxideFox is in the background gets a system notification. How
 * long to wait before a resume is download-model.mjs.
 */

import { resumeDelay } from "./download-model.mjs";

/** File types that run code when opened (Windows, macOS, Linux). */
export const EXECUTABLE_TYPES = Object.freeze([
  "exe", "msi", "msix", "appx", "bat", "cmd", "com", "scr", "pif", "cpl", "ps1", "vbs", "vbe", "js", "jse", "wsf", "hta", "lnk", "reg", "jar", "dmg", "pkg", "app", "sh", "run", "appimage", "deb", "rpm",
]);

/**
 * Whether a downloaded file runs code when opened (warned about once done).
 * @param {string} name file name or path
 * @returns {boolean}
 */
export function isExecutableName(name) {
  const base = String(name ?? "").split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 && EXECUTABLE_TYPES.includes(base.slice(dot + 1).toLowerCase());
}

/**
 * Listen to the downloads (once, at start-up).
 * @param {any} browser the WebExtension API (or a test fake)
 * @param {{ timers?: any }} deps
 * @param {() => Promise<boolean>} focused whether an OxideFox window has the focus
 */
export function watchDownloads(browser, deps, focused) {
  // A download cut by the network resumes by itself, a few times, later
  // each time (download-model.mjs); one resume waits at a time.
  const resumeAttempts = new Map();
  const resumeWaiting = new Set();
  browser.downloads?.onChanged?.addListener((delta) => {
    if (delta?.state?.current === "complete") resumeAttempts.delete(delta.id);
    if (delta?.state?.current !== "interrupted" || resumeWaiting.has(delta.id)) return;
    browser.downloads
      .search({ id: delta.id })
      .then(([item]) => {
        const attempts = resumeAttempts.get(delta.id) ?? 0;
        const wait = resumeDelay(item, attempts);
        if (wait === null || resumeWaiting.has(delta.id)) return;
        resumeAttempts.set(delta.id, attempts + 1);
        resumeWaiting.add(delta.id);
        (deps.timers ?? globalThis).setTimeout(() => {
          resumeWaiting.delete(delta.id);
          browser.downloads.resume(delta.id).catch(() => {});
        }, wait);
      })
      .catch(() => {});
  });
  // A download that finishes while OxideFox is in the background gets a
  // system notification; clicking it shows the file in its folder.
  browser.downloads?.onChanged?.addListener((delta) => {
    if (delta?.state?.current !== "complete" || !browser.notifications) return;
    focused()
      .then(async (yes) => {
        const [item] = await browser.downloads.search({ id: delta.id });
        const name = String(item?.filename ?? "").split(/[\\/]/).pop() || "file";
        // Programs and scripts: a warning even while OxideFox has the focus.
        if (isExecutableName(name)) {
          let site = "";
          try {
            site = new URL(String(item?.referrer || item?.url || "")).hostname;
          } catch {
            site = "";
          }
          const fr = String(browser.i18n?.getUILanguage?.() ?? "").startsWith("fr");
          const from = site ? (fr ? ` (venant de ${site})` : ` (from ${site})`) : "";
          await browser.notifications.create(`download:${delta.id}`, {
            type: "basic",
            title: fr ? "OxideFox : programme téléchargé" : "OxideFox: program downloaded",
            message: fr
              ? `${name}${from} peut modifier votre ordinateur. Ne l'ouvrez que si vous faites confiance à sa source.`
              : `${name}${from} can change your computer. Open it only if you trust where it comes from.`,
            iconUrl: browser.runtime.getURL("icons/icon.svg"),
          });
          return;
        }
        if (yes) return;
        const fr = String(browser.i18n?.getUILanguage?.() ?? "").startsWith("fr");
        await browser.notifications.create(`download:${delta.id}`, { type: "basic", title: "OxideFox", message: fr ? `Téléchargement terminé : ${name}` : `Download complete: ${name}`, iconUrl: browser.runtime.getURL("icons/icon.svg") });
      })
      .catch(() => {});
  });
}
