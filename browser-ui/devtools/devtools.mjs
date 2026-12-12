/**
 * devtools.mjs — registers the OxideFox panel in Firefox DevTools.
 */
globalThis.browser.devtools.panels.create("OxideFox", "/icons/icon.svg", "/devtools/panel.html");
