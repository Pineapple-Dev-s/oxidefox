/**
 * start.mjs — the OxideFox start page (new tab and home).
 *
 * Reads the profile's personalisation from `storage.managed` (written by the
 * launcher from config.json), applies theme and accent, resolves the omnibox,
 * lists top sites, shows the daemon status, and checks GitHub for a newer
 * release at most once a day.
 */

import { MSG } from "../src/hud/protocol.mjs";
import { searchPageQuery, SOURCES } from "../src/hud/search-model.mjs";
import { loweredBanner } from "../src/hud/protection-model.mjs";
import { normalizeSettings, resolveInput, STRINGS, pickLanguage, greeting, msToNextMinute, newerRelease, updateSize, downloadText, LIVE_LOOK_KEY, withLiveLook, tipOfTheDay, recentDownloads, profileChoices, accentProperties, mergeTiles, makePin, addPin, movePin, groupTiles, setPinFolder, cleanFolder, layoutFile, readLayout, START_KEYS, BACKGROUNDS, WALLPAPER_THUMBS, LIGHT_BACKGROUNDS, themeOn, normalizeLook, backgroundCss, fitWithin, MAX_IMAGE_CHARS, recentClosed, cleanNote, bangTarget, KEY_SHEET, shortcutKeys, opensKeySheet, diskNotice, rememberSearch, TILE_SIZES, themeAt, clockNotice, searchSuggestions, loadCustomBangs, moveSection, tileInitial } from "../src/hud/start-model.mjs";
import { showUncaughtFailures, failureText } from "../src/hud/page-errors.mjs";

showUncaughtFailures(window);

const api = globalThis.browser;
const $ = (id) => document.getElementById(id);
const UPDATE_KEY = "oxidefox.start.update";
const UPDATE_EVERY_MS = 24 * 60 * 60 * 1000;

async function managedSettings() {
  let managed = {};
  try {
    managed = (await api?.storage?.managed?.get(null)) ?? {};
  } catch {
    managed = {}; // no policy installed (an installed Firefox): defaults
  }
  // Accent and theme saved in the settings since the browser started.
  const live = await api?.storage?.local?.get(LIVE_LOOK_KEY).catch(() => null);
  return withLiveLook(managed, live?.[LIVE_LOOK_KEY]);
}

/** The theme from the settings, and whether the clock overrides it. */
let baseTheme = "dark";
let themeByHour = false;
/** The start page's background, for the light theme on a light wallpaper. */
let currentBackground = "accent";

function paintTheme() {
  document.documentElement.dataset.theme = themeOn(currentBackground, themeByHour ? themeAt(new Date().getHours()) : baseTheme);
}


function applyLook(settings) {
  const root = document.documentElement;
  baseTheme = settings.theme;
  paintTheme();
  for (const [name, value] of Object.entries(accentProperties(settings.accent))) root.style.setProperty(name, value);
}

function paintStatus(status, s) {
  const up = status?.state === "online";
  $("daemon").dataset.up = String(up);
  $("daemon-text").textContent = up ? s.daemonUp : s.daemonDown;
  $("daemon").title = up ? s.daemonUp : s.daemonDownHint;
  // Offline in the standalone browser is abnormal: point to the log.
  $("daemon-help").hidden = up;
  $("daemon-help").textContent = s.daemonHelp;
}

function paintClock(lang) {
  const now = new Date();
  $("greeting").textContent = greeting(now, lang);
  $("clock").textContent = now.toLocaleTimeString(lang === "fr" ? "fr-FR" : undefined, { hour: "2-digit", minute: "2-digit" });
}

/**
 * Repaint the clock (and the theme by the hour, which switches at 7:00 and
 * 19:00) once a minute, on the minute, and not at all while the tab is
 * hidden: every open start page used to wake every 10 s (H11).
 */
function runClock(lang) {
  let timer = 0;
  const tick = () => {
    clearTimeout(timer);
    if (document.hidden) return;
    paintClock(lang);
    if (themeByHour) paintTheme();
    timer = setTimeout(tick, msToNextMinute(Date.now()));
  };
  document.addEventListener("visibilitychange", tick);
  paintClock(lang);
  tick();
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
  // An inline field renames the folder of a pinned site (Enter saves,
  // Escape cancels; empty takes it out of its folder).
  const folderField = (li, t) => {
    const input = document.createElement("input");
    input.type = "text";
    input.className = "folder-field";
    input.value = t.folder ?? "";
    input.placeholder = s.askFolder.replace(/\s*:$/, "");
    input.setAttribute("aria-label", s.moveToFolder);
    input.maxLength = 24;
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      if (save) await api.storage.local.set({ [START_KEYS.pins]: setPinFolder(pins, t.url, input.value) });
      paintSites(s);
    };
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") finish(true);
      else if (event.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
    li.replaceChildren(input);
    input.focus();
    input.select();
  };
  const tileItem = (t) => {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = t.url;
      a.title = t.url;
      if (t.pinned) {
        li.className = "pinned";
        a.title = `${t.url}\n${s.dragHint}`;
        reorderable(li, a, t.url, pins, s);
      }
      if (t.favicon) {
        const img = document.createElement("img");
        img.src = t.favicon;
        img.alt = "";
        a.append(img);
      } else {
        const letter = document.createElement("span");
        letter.className = "letter";
        letter.textContent = tileInitial(t.title, t.host);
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
      } else {
        const folder = document.createElement("button");
        folder.type = "button";
        folder.className = "tile-action folder";
        folder.title = s.moveToFolder;
        folder.setAttribute("aria-label", s.moveToFolder);
        folder.textContent = "▤";
        folder.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          folderField(li, t);
        });
        li.append(folder);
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
  };
  // Folders of pinned sites open in place; which ones are open is kept for
  // the life of the page.
  const expanded = (paintSites.expanded ??= new Set());
  const items = [];
  for (const entry of groupTiles(list)) {
    if (!("tiles" in entry)) {
      items.push(tileItem(entry));
      continue;
    }
    const li = document.createElement("li");
    li.className = "folder";
    const open = expanded.has(entry.folder);
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "folder-tile";
    toggle.dataset.folder = entry.folder;
    toggle.setAttribute("aria-expanded", String(open));
    toggle.title = entry.tiles.map((t) => t.title).join("\n");
    const sign = document.createElement("span");
    sign.className = "letter";
    sign.textContent = open ? "▾" : "▸";
    const name = document.createElement("span");
    name.className = "title";
    name.textContent = entry.folder;
    const count = document.createElement("small");
    count.className = "count";
    count.textContent = s.folderSites(entry.tiles.length);
    toggle.append(sign, name, count);
    toggle.addEventListener("click", () => {
      if (open) expanded.delete(entry.folder);
      else expanded.add(entry.folder);
      // Keep the keyboard focus on the folder after the repaint.
      paintSites(s).then(() => [...document.querySelectorAll("#sites .folder-tile")].find((b) => b.dataset.folder === entry.folder)?.focus());
    });
    li.append(toggle);
    items.push(li);
    if (open) {
      for (const t of entry.tiles) {
        const inner = tileItem(t);
        inner.classList.add("in-folder");
        items.push(inner);
      }
    }
  }
  ol.replaceChildren(...items);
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
  // An inline form instead of blocking prompt() boxes: address, optional
  // name, and the error right there.
  plus.addEventListener("click", () => {
    const form = document.createElement("form");
    form.className = "add-form";
    const field = (labelText, value, type) => {
      const input = document.createElement("input");
      input.type = type;
      input.value = value;
      input.setAttribute("aria-label", labelText.replace(/\s*:$/, ""));
      input.placeholder = labelText.replace(/\s*:$/, "");
      return input;
    };
    // Plain text: our own check accepts "lemonde.fr" and words in French.
    form.noValidate = true;
    const url = field(s.askUrl, "https://", "text");
    url.inputMode = "url";
    url.spellcheck = false;
    const title = field(s.askTitle, "", "text");
    const folderName = field(s.askFolder, "", "text");
    folderName.maxLength = 24;
    const error = document.createElement("small");
    error.className = "add-error";
    error.setAttribute("role", "alert");
    const ok = document.createElement("button");
    ok.type = "submit";
    ok.textContent = s.add;
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = s.cancelUpdate;
    const close = () => form.replaceWith(plus);
    cancel.addEventListener("click", close);
    form.addEventListener("keydown", (event) => {
      if (event.key === "Escape") close();
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const pin = makePin(url.value, title.value);
      if (!pin) {
        error.textContent = s.badUrl;
        url.focus();
        return;
      }
      const folder = cleanFolder(folderName.value);
      try {
        await api.storage.local.set({ [START_KEYS.pins]: addPin(pins, folder ? { ...pin, folder } : pin) });
      } catch (err) {
        // Kept open with what was typed: the reason beside the button.
        error.textContent = failureText(err, document.documentElement.lang);
        return;
      }
      paintSites(s);
    });
    const actions = document.createElement("div");
    actions.className = "add-actions";
    actions.append(ok, cancel);
    form.append(url, title, folderName, error, actions);
    plus.replaceWith(form);
    url.focus();
    url.select();
  });
  add.append(plus);
  ol.append(add);
  $("no-sites").hidden = list.length > 0;
  $("no-sites").textContent = s.noSites;
}

/** Show a wrong-clock notice unless another notice is already up. */
function showClockNotice(text) {
  if (!text || !$("notice").hidden) return;
  $("notice").textContent = text;
  $("notice").hidden = false;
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
      const res = await fetch(settings.releasesApi, { headers: { Accept: "application/vnd.github+json" }, credentials: "omit", referrerPolicy: "no-referrer" });
      showClockNotice(clockNotice(Date.now(), res.headers.get("date"), s));
      if (res.ok) {
        releases = (await res.json()).map((r) => ({
          tag_name: r.tag_name,
          html_url: r.html_url,
          draft: r.draft,
          prerelease: r.prerelease,
          // Only what the notice shows: the first bullets and the security mark.
          body: typeof r.body === "string" ? r.body.slice(0, 4000) : "",
          assets: (Array.isArray(r.assets) ? r.assets : []).map((a) => ({ name: a?.name, size: a?.size })),
        }));
        await api.storage.local.set({ [UPDATE_KEY]: { at: Date.now(), releases } });
      }
    } catch {
      /* offline: try again next time */
    }
  }
  const newer = newerRelease(releases, settings.version, settings.updateChannel);
  const link = $("update");
  const page = newer?.url || "https://github.com/Pineapple-Dev-s/oxidefox/releases";
  // With the launcher, the update downloads in the background and installs
  // at the next restart; without it, the pill links to the release page.
  const status = await launcherUpdate("browser.update.get");
  if (status?.state === "ready" && status.pending) return showRestart(link, s, status.pending, status.waitingFor);
  if (!newer) return;
  link.href = page;
  link.hidden = false;
  // What changes, before anything is downloaded; a security fix says so.
  const security = newer.security ? ` · 🔒 ${s.securityFix}` : "";
  if (newer.highlights?.length) link.title = newer.highlights.map((h) => `• ${h}`).join("\n");
  if (!status?.supported) {
    link.textContent = `${s.update(newer.tag)}${security} · ${s.download}`;
    return;
  }
  const bytes = updateSize(releases, newer.tag, navigator.userAgent);
  const size = bytes > 0 ? ` (${s.updateSize(Math.max(1, Math.round(bytes / 1048576)))})` : "";
  link.textContent = `${s.update(newer.tag)}${security} · ${s.install}${size}`;
  link.addEventListener("click", async (event) => {
    event.preventDefault();
    if (link.dataset.busy) return;
    link.dataset.busy = "1";
    link.textContent = s.downloading(newer.tag);
    // Cancelling keeps the partial download: the next click resumes it.
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "pill";
    cancel.textContent = s.cancelUpdate;
    cancel.addEventListener("click", () => {
      cancel.disabled = true;
      launcherUpdate("browser.update.cancel");
    });
    link.after(cancel);
    await launcherUpdate("browser.update.start");
    for (;;) {
      await new Promise((r) => setTimeout(r, 1000));
      const now = await launcherUpdate("browser.update.get");
      if (now?.state === "downloading") link.textContent = downloadText(s.downloading(newer.tag), now.progress);
      if (now?.state === "cancelled") {
        cancel.remove();
        link.textContent = s.resumeUpdate(newer.tag);
        delete link.dataset.busy;
        return;
      }
      if (now?.state !== "downloading" && now?.state !== "checking") cancel.remove();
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

function showRestart(link, s, tag, waitingFor = null) {
  const fresh = link.cloneNode(false);
  fresh.textContent = s.restartToUpdate(tag);
  if (typeof waitingFor === "string" && waitingFor) fresh.title = s.updateWaits(waitingFor);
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
  await loadCustomBangs(api).catch(() => {});
  const params = new URLSearchParams(location.search);
  if (params.has("home") && settings.homepage !== "start") {
    location.replace(settings.homepage);
    return;
  }
  const lang = pickLanguage(settings.language, api?.i18n?.getUILanguage?.() ?? navigator.language);
  const s = STRINGS[lang];
  document.documentElement.lang = lang;
  applyLook(settings);
  // Open start pages follow an accent or theme saved in the settings.
  api?.storage?.onChanged?.addListener((changed, area) => {
    if (area === "local" && LIVE_LOOK_KEY in changed) {
      applyLook({ ...settings, ...withLiveLook(settings, changed[LIVE_LOOK_KEY].newValue) });
    }
  });

  $("search").placeholder = s.search(settings.searchName);
  $("search-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const query = $("search").value;
    // `!all <words>`: OxideFox Search, every source at once in one list
    // (its "Open in tabs" button still opens the engines of `federated`).
    const all = searchPageQuery(query);
    const target = all ? `${api.runtime.getURL("pages/search.html")}?q=${encodeURIComponent(all)}` : resolveInput(query, settings.searchUrl);
    if (!target) return;
    if (rememberSearches) {
      const list = rememberSearch(await readStore(START_KEYS.searches, []), query);
      await api.storage.local.set({ [START_KEYS.searches]: list }).catch(() => {});
    }
    location.href = target;
  });
  // Suggestions from this computer only (tabs, bookmarks, history).
  let suggestTimer = 0;
  const suggest = async (value) => {
    const searches = rememberSearches ? await readStore(START_KEYS.searches, []) : [];
    const reply = await api.runtime.sendMessage({ type: MSG.LOCAL_SEARCH, query: value }).catch(() => null);
    if ($("search").value !== value) return;
    const items = searchSuggestions(value, searches, reply?.results ?? []);
    if (items.length === 0) return paintSearchHistory();
    $("search-history").replaceChildren(
      ...items.map((item) => {
        const option = document.createElement("option");
        option.value = item.value;
        if (item.label !== item.value) option.label = item.label;
        return option;
      }),
    );
  };
  $("search").addEventListener("input", () => {
    const value = $("search").value;
    clearTimeout(suggestTimer);
    suggestTimer = setTimeout(() => suggest(value).catch(() => {}), 120);
    const many = searchPageQuery(value);
    const site = bangTarget(value);
    $("bang-hint").hidden = !site && !many;
    $("bang-hint").textContent = many ? s.federatedOn(SOURCES.length) : site ? s.bangOn(site) : "";
  });
  $("sites-title").textContent = s.shortcuts;
  $("tools-title").textContent = s.tools;
  $("keys").textContent = s.keys;
  setupKeySheet(lang, s);
  setupNotes(s).catch(() => {});
  $("open-hud").textContent = s.hud;
  $("open-wall").textContent = s.syncWall;
  $("open-private").textContent = s.privateWindow;
  $("open-settings").textContent = s.settings;
  $("open-hud").addEventListener("click", () => api?.sidebarAction?.open?.());
  $("open-wall").addEventListener("click", () => {
    location.href = api.runtime.getURL("pages/sync-wall.html");
  });
  $("open-private").addEventListener("click", () => api?.windows?.create?.({ incognito: true }));
  // Firefox's import assistant (Chrome, Edge, Brave, Opera, Safari, a file)
  // lives in its own preferences, which only the launcher may open.
  $("import-bookmarks").textContent = s.importBookmarks;
  $("import-bookmarks").addEventListener("click", async () => {
    const reply = await api.runtime.sendMessage({ type: MSG.RPC, method: "browser.page.open", params: { page: "import" } }).catch(() => null);
    if (!reply?.ok || reply.via !== "daemon") {
      $("settings-help").textContent = s.settingsHelp;
      $("settings-help").hidden = false;
    }
  });
  $("open-settings").addEventListener("click", () => {
    if (api?.runtime?.openOptionsPage) api.runtime.openOptionsPage();
    else {
      $("settings-help").textContent = s.settingsHelp;
      $("settings-help").hidden = false;
    }
  });

  runClock(lang);
  try {
    paintStatus(await api.runtime.sendMessage({ type: MSG.STATUS }), s);
  } catch {
    paintStatus(null, s);
  }
  api?.runtime?.onMessage?.addListener((message) => {
    if (message?.type === MSG.STATUS_CHANGED) paintStatus(message.status, s);
  });
  await setupLook(s);
  await paintSites(s);
  await paintRecent(s);
  paintDownloads(s);
  api?.downloads?.onChanged?.addListener((delta) => delta.state?.current === "complete" && paintDownloads(s));
  $("tip").textContent = `${s.tip} · ${tipOfTheDay(lang)}`;
  api?.sessions?.onChanged?.addListener(() => paintRecent(s));
  await paintNotice(s);
  // A clock years behind (flat CMOS battery) breaks every HTTPS site.
  showClockNotice(clockNotice(Date.now(), null, s));
  await checkUpdate(settings, s);
}

/**
 * Let a pinned tile be moved: drag it onto another pinned tile, or press
 * Alt+← / Alt+→ while it has focus.
 */
function reorderable(li, link, url, pins, s) {
  const save = async (to) => {
    await api.storage.local.set({ [START_KEYS.pins]: movePin(pins, url, to) });
    await paintSites(s);
    // Keep the keyboard focus on the moved tile.
    [...document.querySelectorAll("#sites li.pinned > a")].find((a) => a.href === new URL(url).href)?.focus();
  };
  const index = () => pins.findIndex((p) => p.url === url);
  li.draggable = true;
  li.dataset.url = url;
  li.addEventListener("dragstart", (event) => {
    event.dataTransfer.setData("application/x-oxidefox-pin", url);
    event.dataTransfer.effectAllowed = "move";
    li.classList.add("dragging");
  });
  li.addEventListener("dragend", () => li.classList.remove("dragging"));
  li.addEventListener("dragover", (event) => {
    if (event.dataTransfer.types.includes("application/x-oxidefox-pin")) {
      event.preventDefault();
      li.classList.add("drop-target");
    }
  });
  li.addEventListener("dragleave", () => li.classList.remove("drop-target"));
  li.addEventListener("drop", async (event) => {
    event.preventDefault();
    li.classList.remove("drop-target");
    const dragged = event.dataTransfer.getData("application/x-oxidefox-pin");
    if (!dragged || dragged === url) return;
    await api.storage.local.set({ [START_KEYS.pins]: movePin(pins, dragged, index()) });
    paintSites(s);
  });
  link.addEventListener("keydown", (event) => {
    if (!event.altKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault();
    save(index() + (event.key === "ArrowLeft" ? -1 : 1));
  });
}

/** Show the start-page look: background layer and visible sections. */
function paintLook(look) {
  const css = backgroundCss(look);
  const root = document.documentElement;
  root.style.setProperty("--start-bg", css || "none");
  root.classList.toggle("custom-bg", css !== "");
  // Frosted panes only over a photo (start.css, H11).
  root.classList.toggle("photo-bg", /url\(/.test(css));
  // Photos and dark presets need light text, whatever the theme.
  root.classList.toggle("on-photo", css !== "" && look.background !== "none" && !LIGHT_BACKGROUNDS.includes(look.background));
  currentBackground = look.background;
  root.classList.toggle("blurred", look.background === "image" && look.blur);
  $("hello").hidden = !look.showClock;
  $("sites-section").hidden = !look.showSites;
  $("tools-section").hidden = !look.showTools;
  document.documentElement.classList.toggle("no-recent", !look.showRecent);
  $("notes-section").hidden = !look.showNotes;
  // The sections, in the chosen order (downloads stay under the recent tabs).
  const main = $("sites-section").parentElement;
  for (const id of look.order) {
    main.append($(`${id}-section`));
    if (id === "recent") main.append($("downloads-section"));
  }
  for (const size of TILE_SIZES) root.classList.toggle(`tiles-${size}`, look.tileSize === size && size !== "medium");
  root.classList.toggle("tiles-list", look.siteList);
  themeByHour = look.themeByHour;
  paintTheme();
  rememberSearches = look.searchHistory;
  paintSearchHistory().catch(() => {});
}

/** Whether searches typed on the start page are remembered (Customize). */
let rememberSearches = false;

/** Fill the search box suggestions; turned off, the history is erased. */
async function paintSearchHistory() {
  const list = $("search-history");
  if (!rememberSearches) {
    list.replaceChildren();
    await api?.storage?.local?.remove?.(START_KEYS.searches);
    return;
  }
  const searches = rememberSearch(await readStore(START_KEYS.searches, []), "");
  list.replaceChildren(
    ...searches.map((q) => {
      const option = document.createElement("option");
      option.value = q;
      return option;
    }),
  );
}

/**
 * The start-page notepad: saved in storage.local as you type, and kept in
 * sync across open start pages.
 * @param {Record<string, any>} s
 */
async function setupNotes(s) {
  const box = /** @type {HTMLTextAreaElement} */ ($("notes"));
  $("notes-title").textContent = s.notes;
  box.placeholder = s.notesPlaceholder;
  box.value = cleanNote(await readStore(START_KEYS.notes, ""));
  let timer = 0;
  const save = () => {
    clearTimeout(timer);
    timer = 0;
    api?.storage?.local?.set?.({ [START_KEYS.notes]: cleanNote(box.value) });
  };
  box.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(save, 400);
  });
  // Closing the tab right after typing must not lose the last words.
  addEventListener("pagehide", () => timer && save());
  api?.storage?.onChanged?.addListener?.((changes, area) => {
    if (area === "local" && START_KEYS.notes in changes && document.activeElement !== box) {
      box.value = cleanNote(changes[START_KEYS.notes].newValue);
    }
  });
}

/** "Recently closed": one click reopens a tab or a whole window. */
async function paintDownloads(s) {
  let items = [];
  try {
    items = await api.downloads.search({ orderBy: ["-startTime"], limit: 10 });
  } catch {
    return;
  }
  const list = $("downloads");
  list.replaceChildren();
  $("downloads-title").textContent = s.downloads;
  const shown = recentDownloads(items, 3);
  for (const d of shown) {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.disabled = !d.exists;
    const icon = document.createElement("span");
    icon.className = "icon";
    icon.textContent = "↓";
    const title = document.createElement("span");
    title.className = "title";
    title.textContent = d.name;
    const meta = document.createElement("small");
    meta.textContent = d.exists ? d.host : s.downloadMissing;
    button.append(icon, title, meta);
    button.title = d.name;
    // Opening a file needs the user's click (downloads.open), which this is.
    button.addEventListener("click", () => api.downloads.open(d.id).catch(() => api.downloads.show(d.id).catch(() => {})));
    const folder = document.createElement("button");
    folder.type = "button";
    folder.className = "folder";
    // A folder outline (an emoji may be missing from the system fonts).
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "14");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M1.5 3.5h4l1.5 1.5h7.5v8h-13z");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.3");
    path.setAttribute("stroke-linejoin", "round");
    svg.append(path);
    folder.append(svg);
    folder.title = s.showInFolder;
    folder.setAttribute("aria-label", `${s.showInFolder} · ${d.name}`);
    folder.disabled = !d.exists;
    folder.addEventListener("click", () => api.downloads.show(d.id).catch(() => {}));
    li.append(button, folder);
    list.append(li);
  }
  $("downloads-section").hidden = shown.length === 0;
}

async function paintRecent(s) {
  let sessions = [];
  try {
    sessions = await api.sessions.getRecentlyClosed({ maxResults: 10 });
  } catch {
    return;
  }
  const items = recentClosed(sessions, 5);
  $("recent-title").textContent = s.recent;
  const list = $("recent");
  list.replaceChildren();
  for (const item of items) {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    const icon = document.createElement("span");
    icon.className = "icon";
    icon.textContent = item.kind === "window" ? "▣" : "↺";
    const title = document.createElement("span");
    title.className = "title";
    title.textContent = item.title;
    const meta = document.createElement("small");
    meta.textContent = item.kind === "window" ? s.closedWindow(item.count) : item.host;
    button.append(icon, title, meta);
    button.title = item.title;
    button.addEventListener("click", async () => {
      try {
        await api.sessions.restore(item.sessionId);
      } catch {
        /* already reopened elsewhere */
      }
      paintRecent(s);
    });
    li.append(button);
    list.append(li);
  }
  $("recent-section").hidden = items.length === 0;
}

/**
 * Read a picked photo, scale it to at most 1920 px and re-encode it as WebP
 * (about a third smaller than JPEG at the same look; JPEG where the engine
 * cannot write WebP) so it fits comfortably in storage.local and decodes fast.
 * @param {File} file
 * @returns {Promise<string>} a data URL
 */
async function photoDataUrl(file) {
  if (!file || file.size > 20 * 1024 * 1024) throw new Error("too big");
  const bitmap = await createImageBitmap(file);
  for (const [max, quality] of [[1920, 0.85], [1600, 0.75], [1280, 0.7]]) {
    const { width, height } = fitWithin(bitmap.width, bitmap.height, max);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d").drawImage(bitmap, 0, 0, width, height);
    const webp = canvas.toDataURL("image/webp", quality);
    const url = webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", quality);
    if (url.length <= MAX_IMAGE_CHARS) return url;
  }
  throw new Error("too big");
}

/** The "Customize" panel: background presets, a photo and sections. */
async function setupLook(s) {
  let look = normalizeLook(await readStore(START_KEYS.look, null));
  paintLook(look);
  const dialog = $("look");
  const save = async (next) => {
    look = normalizeLook(next);
    paintLook(look);
    paintPanel();
    try {
      await api.storage.local.set({ [START_KEYS.look]: look });
    } catch {
      /* not persisted (private window): still applied for this page */
    }
  };
  $("customize").title = s.customize;
  $("customize").setAttribute("aria-label", s.customize);
  $("look-title").textContent = s.customize;
  $("look-bg-title").textContent = s.background;
  $("look-sections").textContent = s.sections;
  $("look-upload").textContent = s.uploadImage;
  $("look-remove").textContent = s.removeImage;
  $("look-blur-text").textContent = s.blur;
  $("look-dim-text").textContent = s.dim;
  $("look-clock-text").textContent = s.showClock;
  $("look-sites-text").textContent = s.showSites;
  $("look-tools-text").textContent = s.showTools;
  $("look-recent-text").textContent = s.showRecent;
  $("look-notes-text").textContent = s.showNotes;
  $("look-order-title").textContent = s.order;
  $("look-searches-text").textContent = s.searchHistory;
  $("look-searches").parentElement.title = s.searchHistoryHint;
  $("look-tiles-text").textContent = s.tileSize;
  $("look-list-text").textContent = s.siteList;
  $("look-hour-text").textContent = s.themeByHour;
  for (const size of TILE_SIZES) {
    const option = document.createElement("option");
    option.value = size;
    option.textContent = s.tileSizes[size];
    $("look-tiles").append(option);
  }
  $("look-tiles").addEventListener("change", () => save({ ...look, tileSize: $("look-tiles").value }));
  $("look-reset").textContent = s.resetLook;
  $("look-done").textContent = s.done;

  const swatches = $("look-bgs");
  for (const id of Object.keys(BACKGROUNDS)) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `swatch swatch-${id}`;
    b.dataset.bg = id;
    b.setAttribute("role", "radio");
    b.title = s.backgrounds[id] ?? id;
    const name = document.createElement("span");
    name.textContent = s.backgrounds[id] ?? id;
    b.append(name);
    if (BACKGROUNDS[id] && id !== "none") b.style.background = WALLPAPER_THUMBS[id] ?? BACKGROUNDS[id];
    b.addEventListener("click", () => {
      if (id === "image" && !look.image) return $("look-file").click();
      save({ ...look, background: id });
    });
    swatches.append(b);
  }
  function paintPanel() {
    for (const b of swatches.children) {
      b.setAttribute("aria-checked", String(b.dataset.bg === look.background));
      if (b.dataset.bg === "image") {
        b.style.background = look.image ? `url("${look.image}") center / cover` : "";
        b.classList.toggle("empty", !look.image);
      }
    }
    $("look-remove").hidden = !look.image;
    $("look-blur-row").hidden = $("look-dim-row").hidden = look.background !== "image";
    $("look-blur").checked = look.blur;
    $("look-dim").checked = look.dim;
    $("look-clock").checked = look.showClock;
    $("look-sites").checked = look.showSites;
    $("look-tools").checked = look.showTools;
    $("look-recent").checked = look.showRecent;
    $("look-notes").checked = look.showNotes;
    $("look-searches").checked = look.searchHistory;
    $("look-tiles").value = look.tileSize;
    $("look-list").checked = look.siteList;
    $("look-hour").checked = look.themeByHour;
    paintOrder();
  }
  /** The order list: each section with ↑ and ↓ (focus follows the moved section). */
  const sectionNames = { sites: s.showSites, recent: s.showRecent, notes: s.showNotes, tools: s.showTools };
  function paintOrder() {
    const rows = look.order.map((id, i) => {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = sectionNames[id];
      li.append(name);
      for (const [delta, arrow, label] of [
        [-1, "↑", s.moveUp],
        [1, "↓", s.moveDown],
      ]) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "icon";
        b.textContent = arrow;
        b.dataset.move = `${id}:${delta}`;
        b.setAttribute("aria-label", `${label} — ${sectionNames[id]}`);
        b.disabled = (delta < 0 && i === 0) || (delta > 0 && i === look.order.length - 1);
        b.addEventListener("click", async () => {
          await save({ ...look, order: moveSection(look.order, id, delta) });
          const again = $("look-order").querySelector(`[data-move="${id}:${delta}"]`);
          (again && !again.disabled ? again : $("look-order").querySelector(`[data-move^="${id}:"]:not([disabled])`))?.focus();
        });
        li.append(b);
      }
      return li;
    });
    $("look-order").replaceChildren(...rows);
  }
  paintPanel();

  $("look-file").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    $("look-error").hidden = true;
    try {
      await save({ ...look, background: "image", image: await photoDataUrl(file) });
    } catch {
      $("look-error").textContent = s.imageTooBig;
      $("look-error").hidden = false;
    }
  });
  $("look-remove").addEventListener("click", () =>
    save({ ...look, image: "", background: look.background === "image" ? "accent" : look.background }),
  );
  for (const [id, key] of [
    ["look-blur", "blur"],
    ["look-dim", "dim"],
    ["look-clock", "showClock"],
    ["look-sites", "showSites"],
    ["look-tools", "showTools"],
    ["look-recent", "showRecent"],
    ["look-notes", "showNotes"],
    ["look-searches", "searchHistory"],
    ["look-list", "siteList"],
    ["look-hour", "themeByHour"],
  ]) {
    $(id).addEventListener("change", () => save({ ...look, [key]: $(id).checked }));
  }
  $("look-reset").addEventListener("click", () => save({}));
  // The layout as a file, for another profile or PC.
  $("look-layout-title").textContent = s.layout;
  $("layout-export").textContent = s.exportLayout;
  $("layout-import").textContent = s.importLayout;
  $("layout-hint").textContent = s.layoutHint;
  $("layout-export").addEventListener("click", async () => {
    const file = layoutFile({ pins: await readStore(START_KEYS.pins, []), hidden: await readStore(START_KEYS.hidden, []), look });
    const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `oxidefox-start-${file.exported.slice(0, 10)}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });
  $("layout-file").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const read = readLayout(await file.text().catch(() => ""));
    $("layout-error").hidden = read.ok;
    if (!read.ok) {
      $("layout-error").textContent = s.layoutBad(read.reason);
      return;
    }
    await api.storage.local.set({ [START_KEYS.pins]: read.layout.pins, [START_KEYS.hidden]: read.layout.hidden }).catch(() => {});
    await save(read.layout.look);
    paintSites(s);
  });
  $("customize").addEventListener("click", () => dialog.showModal());
  // A click on the backdrop closes the panel.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
}

/**
 * Launcher notices (safe mode, settings waiting for a restart), from the
 * daemon's `browser.info` when OxideFox runs through its launcher.
 * @param {Record<string, any>} s  UI strings
 */
/**
 * The profile pill opens a menu of the other OxideFox profiles; picking one
 * starts it in its own window (`browser.users.open`).
 * @param {Record<string, any>} s
 */
async function setupProfileSwitch(s) {
  const reply = await api.runtime.sendMessage({ type: MSG.RPC, method: "browser.users.get" }).catch(() => null);
  if (!reply?.ok || reply.via !== "daemon" || !reply.result?.canOpen) return;
  const choices = profileChoices(reply.result);
  if (choices.length === 0) return;
  const pill = $("profile");
  const menu = $("profile-menu");
  if (pill.hidden) {
    pill.textContent = s.mainProfile;
    pill.title = s.profileTitle(s.mainProfile);
    pill.hidden = false;
  }
  pill.setAttribute("aria-haspopup", "menu");
  pill.setAttribute("aria-expanded", "false");
  for (const name of choices) {
    const item = document.createElement("button");
    item.type = "button";
    item.setAttribute("role", "menuitem");
    item.textContent = s.switchTo(name);
    item.addEventListener("click", async () => {
      menu.hidden = true;
      await api.runtime.sendMessage({ type: MSG.RPC, method: "browser.users.open", params: { name } }).catch(() => null);
    });
    menu.append(item);
  }
  const guest = document.createElement("button");
  guest.type = "button";
  guest.setAttribute("role", "menuitem");
  guest.textContent = s.guestSession;
  guest.addEventListener("click", async () => {
    menu.hidden = true;
    await api.runtime.sendMessage({ type: MSG.RPC, method: "browser.users.open", params: { name: "guest", guest: true } }).catch(() => null);
  });
  menu.append(guest);
  const manage = document.createElement("a");
  manage.href = "settings.html#system";
  manage.setAttribute("role", "menuitem");
  manage.textContent = s.manageProfiles;
  menu.append(manage);
  const toggle = (open) => {
    menu.hidden = !open;
    pill.setAttribute("aria-expanded", String(open));
    if (open) menu.querySelector("button")?.focus();
  };
  pill.addEventListener("click", (event) => {
    event.preventDefault();
    toggle(menu.hidden);
  });
  document.addEventListener("click", (event) => {
    if (!menu.hidden && !event.target.closest?.(".profile-wrap")) toggle(false);
  });
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      toggle(false);
      pill.focus();
    }
  });
}

async function paintNotice(s) {
  try {
    const reply = await api.runtime.sendMessage({ type: MSG.RPC, method: "browser.info" });
    if (!reply?.ok || reply.via !== "daemon") return;
    // An extra OxideFox profile ("Travail") shows its name, linking to the
    // profiles row of the settings.
    const user = reply.result?.user;
    if (typeof user === "string" && user) {
      $("profile").textContent = user;
      $("profile").title = s.profileTitle(user);
      $("profile").hidden = false;
      document.title = `${user} · ${document.title}`;
    }
    await setupProfileSwitch(s);
    let text = reply.result?.safeMode ? s.safeMode : reply.result?.restartNeeded ? s.restartPending : "";
    // A nearly full disk: Gecko then silently fails to save the session.
    const disk = await api.runtime.sendMessage({ type: MSG.RPC, method: "browser.disk" }).catch(() => null);
    const full = disk?.ok ? diskNotice(disk.result, s) : "";
    if (full && (disk.result.critical || !text)) text = full;
    // Protections lowered below OxideFox's level: said on every new tab.
    if (!text) {
      const config = await api.runtime.sendMessage({ type: MSG.RPC, method: "browser.config.get" }).catch(() => null);
      text = (config?.ok && loweredBanner(config.result?.config, document.documentElement.lang)) || "";
    }
    if (text) {
      $("notice").textContent = text;
      $("notice").hidden = false;
    }
  } catch {
    /* no launcher: nothing to report */
  }
}

/**
 * Fill the keyboard-shortcuts dialog and open it with "?" or the hint link.
 * @param {string} lang
 * @param {Record<string, any>} s
 */
function setupKeySheet(lang, s) {
  const dialog = /** @type {HTMLDialogElement} */ ($("key-sheet"));
  const mac = /Mac/i.test(navigator.platform ?? "");
  $("key-sheet-title").textContent = s.keySheet;
  $("key-sheet-done").textContent = s.done;
  $("open-keys").textContent = s.allKeys;
  const groups = $("key-groups");
  for (const group of KEY_SHEET[lang] ?? KEY_SHEET.en) {
    const title = document.createElement("h3");
    title.textContent = group.title;
    const list = document.createElement("dl");
    for (const [combo, label] of group.rows) {
      const dt = document.createElement("dt");
      for (const key of shortcutKeys(combo, mac)) {
        const kbd = document.createElement("kbd");
        kbd.textContent = key;
        dt.append(kbd);
      }
      const dd = document.createElement("dd");
      dd.textContent = label;
      list.append(dt, dd);
    }
    const section = document.createElement("section");
    section.append(title, list);
    groups.append(section);
  }
  $("open-keys").addEventListener("click", () => dialog.showModal());
  document.addEventListener("keydown", (event) => {
    if (dialog.open || document.querySelector("dialog[open]")) return;
    if (opensKeySheet(event, /** @type {Element|null} */ (event.target))) {
      event.preventDefault();
      dialog.showModal();
    }
  });
}

main();
