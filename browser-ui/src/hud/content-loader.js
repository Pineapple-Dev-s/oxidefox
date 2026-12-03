/*
 * content-loader.js — the HUD's classic content script.
 *
 * Content scripts cannot be ES modules, so this tiny loader imports the real
 * HUD (`content.mjs`) from the extension package. It is idempotent: the
 * background page may inject it again into tabs that predate the add-on.
 */
(() => {
  "use strict";
  if (window.__oxidefoxHudLoading) return;
  window.__oxidefoxHudLoading = true;
  import(browser.runtime.getURL("src/hud/content.mjs"))
    .then((hud) => hud.boot())
    .catch((err) => {
      window.__oxidefoxHudLoading = false;
      console.warn("[OxideFox] HUD failed to load:", err);
    });
})();
