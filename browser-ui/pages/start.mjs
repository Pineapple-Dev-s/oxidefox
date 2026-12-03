/**
 * start.mjs — the OxideFox start page (new tab and home).
 *
 * Reads the profile's personalisation from `storage.managed` (written by the
 * launcher from config.json), applies theme and accent, resolves the omnibox,
 * lists top sites, shows the daemon status, and checks GitHub for a newer
 * release at most every 12 hours.
 */

import { MSG } from "../src/hud/protocol.mjs";
import { normalizeSettings, resolveInput, STRINGS, pickLanguage, greeting, newerRelease, onAccent, mergeTiles, makePin, addPin, START_KEYS } from "../src/hud/start-model.mjs";

const api = globalThis.browser;
const $ = (id) => document.getElementById(id);
const UPDATE_KEY = "oxidefox.start.update";
const UPDATE_EVERY_MS = 12 * 60 * 60 * 1000;

async function managedSettings() {
  try {
    return (await api?.storage?.managed?.get(null)) ?? {};
  } catch {
    return {}; // no policy installed (an installed Firefox): defaults
  }
}

function applyLook(settings) {
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.style.setProperty("--ox-accent", settings.accent);
  root.style.setProperty("--ox-on-accent", onAccent(settings.accent));
}

function paintStatus(status, s) {
  const up = status?.state === "online";
  $("daemon").dataset.up = String(up);
  $("daemon-text").textContent = up ? s.daemonUp : s.daemonDown;
}

function paintClock(lang) {
  const now = new Date();
  $("greeting").textContent = greeting(now, lang);
  $("clock").textContent = now.toLocaleTimeString(lang === "fr" ? "fr-FR" : undefined, { hour: "2-digit", minute: "2-digit" });
}

async function readStore(key, fallback) {
  try {
    return (await api.storage.local.get(key))?.[key] ?? fallback;
  } catch {
    return fallback;
  }
}

async function paintSites(s) {
  let top = [];
  try {
    top = await api.topSites.get({ includeFavicon: true, limit: 24, onePerDomain: true });
  } catch {
    top = [];
  }
  const pins = await readStore(START_KEYS.pins, []);
  const hidden = await readStore(START_KEYS.hidden, []);
  const list = mergeTiles(pins, top, hidden);
  const ol = $("sites");
  const button = (cls, label, text, onClick) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.title = label;
    b.setAttribute("aria-label", label);
    b.textContent = text;
    b.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      onClick().then(() => paintSites(s));
    });
    return b;
  };
  ol.replaceChildren(
    ...list.map((t) => {
      const li = document.createElement("li");
      if (t.pinned) li.className = "pinned";
      const a = document.createElement("a");
      a.href = t.url;
      a.title = t.url;
      if (t.favicon) {
        const img = document.createElement("img");
        img.src = t.favicon;
        img.alt = "";
        a.append(img);
      } else {
        const letter = document.createElement("span");
        letter.className = "letter";
        letter.textContent = (t.title.trim().charAt(0) || t.host.charAt(0)).toUpperCase();
        a.append(letter);
      }
      const title = document.createElement("span");
      title.className = "title";
      title.textContent = t.title;
      a.append(title);
      li.append(a);
      if (!t.pinned) {
        li.append(
          button("tile-action pin", s.pin, "★", async () => {
            await api.storage.local.set({ [START_KEYS.pins]: addPin(pins, { url: t.url, title: t.title }) });
          }),
        );
      }
      li.append(
        button("tile-action remove", s.unpin, "×", async () => {
          if (t.pinned) {
            await api.storage.local.set({ [START_KEYS.pins]: pins.filter((p) => p.url !== t.url) });
          } else {
            await api.storage.local.set({ [START_KEYS.hidden]: [...new Set([...hidden, t.host])].slice(-200) });
          }
        }),
      );
      return li;
    }),
  );
  const add = document.createElement("li");
  add.className = "add";
  const plus = document.createElement("button");
  plus.type = "button";
  plus.id = "add-site";
  const sign = document.createElement("span");
  sign.className = "letter";
  sign.textContent = "+";
  const label = document.createElement("span");
  label.className = "title";
  label.textContent = s.addSite;
  plus.append(sign, label);
  plus.addEventListener("click", async () => {
    const url = prompt(s.askUrl, "https://");
    if (url === null) return;
    const pin = makePin(url, prompt(s.askTitle, "") ?? "");
    if (!pin) return alert(s.badUrl);
    await api.storage.local.set({ [START_KEYS.pins]: addPin(pins, pin) });
    paintSites(s);
  });
  add.append(plus);
  ol.append(add);
  $("no-sites").hidden = list.length > 0;
  $("no-sites").textContent = s.noSites;
}

async function checkUpdate(settings, s) {
  if (!settings.checkUpdates) return;
  let cached = null;
  try {
    cached = (await api.storage.local.get(UPDATE_KEY))?.[UPDATE_KEY] ?? null;
  } catch {
    cached = null;
  }
  let releases = cached?.releases;
  if (!cached || Date.now() - cached.at > UPDATE_EVERY_MS) {
    try {
      const res = await fetch(settings.releasesApi, { headers: { Accept: "application/vnd.github+json" } });
      if (res.ok) {
        releases = (await res.json()).map((r) => ({ tag_name: r.tag_name, html_url: r.html_url, draft: r.draft, prerelease: r.prerelease }));
        await api.storage.local.set({ [UPDATE_KEY]: { at: Date.now(), releases } });
      }
    } catch {
      /* offline: try again next time */
    }
  }
  const newer = newerRelease(releases, settings.version);
  const link = $("update");
  const page = newer?.url || "https://github.com/Pineapple-Dev-s/oxidefox/releases";
  // With the launcher, the update downloads in the background and installs
  // at the next restart; without it, the pill links to the release page.
  const status = await launcherUpdate("browser.update.get");
  if (status?.state === "ready" && status.pending) return showRestart(link, s, status.pending);
  if (!newer) return;
  link.href = page;
  link.hidden = false;
  if (!status?.supported) {
    link.textContent = `${s.update(newer.tag)} · ${s.download}`;
    return;
  }
  link.textContent = `${s.update(newer.tag)} · ${s.install}`;
  link.addEventListener("click", async (event) => {
    event.preventDefault();
    if (link.dataset.busy) return;
    link.dataset.busy = "1";
    link.textContent = s.downloading(newer.tag);
    await launcherUpdate("browser.update.start");
    for (;;) {
      await new Promise((r) => setTimeout(r, 2000));
      const now = await launcherUpdate("browser.update.get");
      if (now?.state === "ready") return showRestart(link, s, now.pending ?? newer.tag);
      if (!now || now.state === "error" || now.state === "uptodate") {
        link.textContent = s.updateFailed;
        link.title = now?.message ?? "";
        delete link.dataset.busy;
        link.replaceWith(Object.assign(link.cloneNode(true), { href: page }));
        return;
      }
    }
  });
}

async function launcherUpdate(method) {
  try {
    const reply = await api.runtime.sendMessage({ type: MSG.RPC, method });
    return reply?.ok && reply.via === "daemon" ? reply.result : null;
  } catch {
    return null;
  }
}

function showRestart(link, s, tag) {
  const fresh = link.cloneNode(false);
  fresh.textContent = s.restartToUpdate(tag);
  fresh.href = "#";
  fresh.hidden = false;
  fresh.addEventListener("click", (event) => {
    event.preventDefault();
    api.runtime.sendMessage({ type: MSG.RESTART_BROWSER }).catch(() => {});
  });
  link.replaceWith(fresh);
}

async function main() {
  const settings = normalizeSettings(await managedSettings(), api?.runtime?.getManifest?.().version);
  const params = new URLSearchParams(location.search);
  if (params.has("home") && settings.homepage !== "start") {
    location.replace(settings.homepage);
    return;
  }
  const lang = pickLanguage(settings.language, api?.i18n?.getUILanguage?.() ?? navigator.language);
  const s = STRINGS[lang];
  document.documentElement.lang = lang;
  applyLook(settings);

  $("search").placeholder = s.search(settings.searchName);
  $("search-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const target = resolveInput($("search").value, settings.searchUrl);
    if (target) location.href = target;
  });
  $("sites-title").textContent = s.shortcuts;
  $("tools-title").textContent = s.tools;
  $("keys").textContent = s.keys;
  $("open-hud").textContent = s.hud;
  $("open-wall").textContent = s.syncWall;
  $("open-private").textContent = s.privateWindow;
  $("open-settings").textContent = s.settings;
  $("open-hud").addEventListener("click", () => api?.sidebarAction?.open?.());
  $("open-wall").addEventListener("click", () => {
    location.href = api.runtime.getURL("pages/sync-wall.html");
  });
  $("open-private").addEventListener("click", () => api?.windows?.create?.({ incognito: true }));
  $("open-settings").addEventListener("click", () => {
    if (api?.runtime?.openOptionsPage) api.runtime.openOptionsPage();
    else {
      $("settings-help").textContent = s.settingsHelp;
      $("settings-help").hidden = false;
    }
  });

  paintClock(lang);
  setInterval(() => paintClock(lang), 10_000);
  try {
    paintStatus(await api.runtime.sendMessage({ type: MSG.STATUS }), s);
  } catch {
    paintStatus(null, s);
  }
  api?.runtime?.onMessage?.addListener((message) => {
    if (message?.type === MSG.STATUS_CHANGED) paintStatus(message.status, s);
  });
  await paintSites(s);
  await paintNotice(s);
  await checkUpdate(settings, s);
}

/**
 * Launcher notices (safe mode, settings waiting for a restart), from the
 * daemon's `browser.info` when OxideFox runs through its launcher.
 * @param {Record<string, any>} s  UI strings
 */
async function paintNotice(s) {
  try {
    const reply = await api.runtime.sendMessage({ type: MSG.RPC, method: "browser.info" });
    if (!reply?.ok || reply.via !== "daemon") return;
    const text = reply.result?.safeMode ? s.safeMode : reply.result?.restartNeeded ? s.restartPending : "";
    if (text) {
      $("notice").textContent = text;
      $("notice").hidden = false;
    }
  } catch {
    /* no launcher: nothing to report */
  }
}

main();
