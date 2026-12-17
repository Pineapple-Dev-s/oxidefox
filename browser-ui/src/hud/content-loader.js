/*
 * content-loader.js — the HUD's classic page script (registered by the
 * background page with `contentScripts.register`, see memory-model.mjs).
 *
 * Content scripts cannot be ES modules, so this loader imports the real HUD
 * (`content.mjs` and its capability modules) from the extension package —
 * but only when it is needed, to keep every tab light:
 *
 * - on local dev servers (localhost, 127.0.0.1, *.localhost, file:) right
 *   away, so the error pipe and Ctrl/Cmd+K work from the first moment;
 * - elsewhere on first use: a HUD action from the background (keyboard
 *   shortcut, menu, command bar), or the Alt key (Alt+Click steals an
 *   element; an Alt+Click that arrives first is replayed once loaded).
 *
 * It is idempotent: the background may inject it again into older tabs.
 */
(() => {
  "use strict";
  if (window.__oxidefoxHudLoader) return;
  const ACTION = "oxidefox:action";
  let booting = null;
  const load = () =>
    (booting ??= import(browser.runtime.getURL("src/hud/content.mjs"))
      .then((hud) => hud.boot({ listen: false }))
      .catch((err) => {
        booting = null;
        console.warn("[OxideFox] HUD failed to load:", err);
        throw err;
      }));
  // Presentation mode hides every HUD overlay (the <oxidefox-hud> host).
  let presenting = false;
  const PRESENTING = "oxidefox:hud:presenting";
  const showHud = () => {
    for (const el of document.querySelectorAll("oxidefox-hud")) {
      if (presenting) el.style.setProperty("display", "none", "important");
      else el.style.removeProperty("display");
    }
  };
  window.__oxidefoxHudLoader = { load, presenting: () => presenting };
  browser.storage.local.get(PRESENTING).then(
    (stored) => {
      presenting = stored?.[PRESENTING] === true;
      if (presenting) showHud();
    },
    () => {},
  );
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !(PRESENTING in changes)) return;
    presenting = changes[PRESENTING].newValue === true;
    showHud();
  });

  // The single message listener: every page action goes through the HUD.
  browser.runtime.onMessage.addListener((message) => {
    if (!message || message.type !== ACTION) return undefined;
    return load().then(
      (hud) => hud.handle(message),
      (err) => ({ ok: false, error: String(err?.message ?? err) }),
    );
  });

  const host = location.hostname.toLowerCase();

  // The first password field that gets focus: if the site is new to you
  // (the background checks the history), the HUD says so. Even where the
  // HUD is off: it is a safety notice, and loads the HUD only then.
  const onPassword = (event) => {
    const t = event.target;
    if (!event.isTrusted || !t || t.tagName !== "INPUT" || String(t.type).toLowerCase() !== "password") return;
    removeEventListener("focusin", onPassword, true);
    browser.runtime.sendMessage({ type: "oxidefox:password-focus" }).then(
      (reply) => {
        if (reply && reply.firstVisit) load().then((hud) => hud.handle({ type: ACTION, action: "first-visit", params: { domain: reply.domain } }), () => {});
      },
      () => {},
    );
  };
  addEventListener("focusin", onPassword, true);
  // Sites where the user turned the HUD off (context menu): only explicit
  // actions (shortcuts, menus, command bar) load it.
  browser.storage.local.get("oxidefox:hud:off").then(
    (stored) => {
      const off = stored?.["oxidefox:hud:off"];
      if (!(Array.isArray(off) && off.includes(host))) passive();
    },
    () => passive(),
  );

  /** Load on the Alt key, or at once on local dev servers. */
  function passive() {
    const local =
      location.protocol === "file:" ||
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host === "[::1]" ||
      /^127\.\d+\.\d+\.\d+$/.test(host);
    if (local) {
      load().catch(() => {});
      return;
    }

    const off = () => {
      removeEventListener("keydown", onKey, true);
      removeEventListener("click", onClick, true);
    };
    const onKey = (event) => {
      if (event.key !== "Alt") return;
      off();
      load().catch(() => {});
    };
    // Alt was pressed outside the page (e.g. in the address bar): keep the
    // site from acting on this click and steal the element once loaded.
    const onClick = (event) => {
      if (!event.altKey || !event.isTrusted) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      off();
      const target = event.target;
      load()
        .then((hud) => hud.stealAt?.(target))
        .catch(() => {});
    };
    addEventListener("keydown", onKey, true);
    addEventListener("click", onClick, true);
  }
})();
