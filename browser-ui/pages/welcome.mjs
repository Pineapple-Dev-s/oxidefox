// OxideFox welcome page: shown once, on the first start of a new profile.
// Theme, accent and search engine are saved through the launcher
// (`browser.config.set`) and applied by a restart; the start-page background
// is stored locally and applies at once.

import { MSG } from "../src/hud/protocol.mjs";
import { ACCENTS, THEMES, WELCOME_STRINGS, searchChoices, languageChoices, privacyChoices, blockerChoices, welcomeValues } from "../src/hud/welcome-model.mjs";
import { BACKGROUNDS, START_KEYS, STRINGS, normalizeLook, accentProperties, pickLanguage } from "../src/hud/start-model.mjs";
import { showUncaughtFailures } from "../src/hud/page-errors.mjs";

showUncaughtFailures(window);

const api = globalThis.browser;
const $ = (id) => document.getElementById(id);

async function rpc(method, params) {
  const reply = await api.runtime.sendMessage({ type: MSG.RPC, method, params });
  if (!reply?.ok || reply.via !== "daemon") throw new Error(reply?.error?.message ?? "launcher unavailable");
  return reply.result;
}

/** A group of mutually exclusive buttons; `paint` re-marks the selection. */
function radioGroup(container, items, selected, onPick) {
  const buttons = items.map((item) => {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "radio");
    b.className = item.className ?? "choice";
    b.dataset.value = item.value;
    if (item.style) b.style.background = item.style;
    if (item.label) {
      const span = document.createElement("span");
      span.textContent = item.label;
      b.append(span);
    }
    b.title = item.title ?? item.label ?? item.value;
    b.addEventListener("click", () => {
      paint(item.value);
      onPick(item.value);
    });
    container.append(b);
    return b;
  });
  const paint = (value) => {
    for (const b of buttons) b.setAttribute("aria-checked", String(b.dataset.value === value));
  };
  paint(selected);
}

function preview(theme, accent) {
  document.documentElement.dataset.theme = theme;
  for (const [name, value] of Object.entries(accentProperties(accent))) document.documentElement.style.setProperty(name, value);
}

async function main() {
  const lang = pickLanguage("auto", api?.i18n?.getUILanguage?.() ?? navigator.language);
  const w = WELCOME_STRINGS[lang];
  const s = STRINGS[lang];
  document.documentElement.lang = lang;
  document.title = w.title;
  for (const [id, key] of [
    ["title", "title"],
    ["subtitle", "subtitle"],
    ["look-title", "look"],
    ["accent-title", "accent"],
    ["search-title", "search"],
    ["language-title", "language"],
    ["privacy-title", "privacy"],
    ["blocker-title", "blocker"],
    ["profiles-tip", "profilesTip"],
    ["start-title", "start"],
    ["default-title", "defaultBrowser"],
    ["make-default", "makeDefault"],
    ["later", "later"],
    ["go", "go"],
  ]) {
    $(id).textContent = w[key];
  }

  let snapshot = null;
  try {
    snapshot = await rpc("browser.config.get");
  } catch {
    snapshot = null;
  }
  const current = snapshot?.config ?? {};
  const choice = {
    theme: THEMES.includes(current.theme) ? current.theme : "dark",
    accent: typeof current.accent === "string" ? current.accent : ACCENTS[0],
    search: typeof current.search === "string" ? current.search : "",
    language: typeof current.language === "string" ? current.language : "",
    privacy: typeof current.privacy === "string" ? current.privacy : "",
    blocker: typeof current.blocker === "string" ? current.blocker : "",
  };
  preview(choice.theme, choice.accent);

  if (snapshot) {
    $("look-card").hidden = false;
    radioGroup(
      $("themes"),
      THEMES.map((t) => ({ value: t, label: w.themes[t], className: `choice theme-${t}` })),
      choice.theme,
      (t) => {
        choice.theme = t;
        preview(choice.theme, choice.accent);
      },
    );
    choice.accent = choice.accent.toLowerCase();
    const accents = ACCENTS.includes(choice.accent) ? ACCENTS : [choice.accent, ...ACCENTS];
    radioGroup(
      $("accents"),
      accents.map((a) => ({ value: a, title: a, className: "accent", style: a })),
      choice.accent,
      (a) => {
        choice.accent = a;
        preview(choice.theme, choice.accent);
      },
    );
    const languages = languageChoices(snapshot, lang);
    if (languages.length > 0) {
      $("language-card").hidden = false;
      radioGroup($("languages"), languages, choice.language, (l) => (choice.language = l));
    }
    const levels = privacyChoices(snapshot, lang);
    if (levels.length > 0) {
      $("privacy-card").hidden = false;
      radioGroup($("privacy-levels"), levels, choice.privacy, (p) => (choice.privacy = p));
      const blockers = blockerChoices(snapshot, lang);
      if (blockers.length > 0) {
        $("blocker-title").hidden = false;
        $("blocker-levels").hidden = false;
        radioGroup($("blocker-levels"), blockers, choice.blocker, (b) => (choice.blocker = b));
      }
    }
    const engines = searchChoices(snapshot);
    if (engines.length > 0) {
      $("search-card").hidden = false;
      radioGroup($("engines"), engines, choice.search, (e) => (choice.search = e));
    }
  } else {
    $("no-launcher").textContent = w.noLauncher;
    $("no-launcher").hidden = false;
  }

  // Start-page background: stored locally, applies immediately.
  let look = normalizeLook((await api.storage.local.get(START_KEYS.look).catch(() => ({})))?.[START_KEYS.look]);
  radioGroup(
    $("backgrounds"),
    Object.keys(BACKGROUNDS)
      .filter((id) => id !== "image")
      .map((id) => ({ value: id, label: s.backgrounds[id] ?? id, className: `swatch swatch-${id}`, style: id !== "none" ? BACKGROUNDS[id] : "" })),
    look.background === "image" ? "" : look.background,
    async (id) => {
      look = normalizeLook({ ...look, background: id });
      await api.storage.local.set({ [START_KEYS.look]: look }).catch(() => {});
    },
  );

  // Default browser (launcher on Windows / Linux).
  const defaults = snapshot ? await rpc("browser.default.get").catch(() => null) : null;
  if (defaults?.supported) {
    $("default-card").hidden = false;
    const done = (text) => {
      $("default-status").textContent = text;
      $("default-status").hidden = false;
    };
    if (defaults.isDefault) {
      $("make-default").disabled = true;
      done(w.isDefault);
    }
    // Windows: how to pin it (no program may pin itself).
    const os = (await api?.runtime?.getPlatformInfo?.().catch(() => null))?.os;
    if (os === "win") {
      $("pin-tip").textContent = w.pinTip;
      $("pin-tip").hidden = false;
    }
    $("make-default").addEventListener("click", async () => {
      try {
        const r = await rpc("browser.default.set");
        done(r.isDefault ? w.isDefault : w.confirmInSettings);
        $("make-default").disabled = r.isDefault === true;
      } catch (err) {
        done(String(err.message ?? err));
      }
    });
  }

  const leave = () => {
    location.href = api.runtime.getURL("pages/start.html");
  };
  $("later").addEventListener("click", leave);
  $("go").addEventListener("click", async () => {
    const values = snapshot ? welcomeValues(current, choice) : {};
    if (Object.keys(values).length === 0) return leave();
    $("go").disabled = true;
    try {
      await rpc("browser.config.set", { values });
    } catch (err) {
      $("go").disabled = false;
      $("status").textContent = w.failed + String(err.message ?? err);
      $("status").hidden = false;
      return;
    }
    $("status").textContent = w.restarting;
    $("status").hidden = false;
    // The restart reopens this session; land on the start page.
    history.replaceState(null, "", api.runtime.getURL("pages/start.html"));
    const reply = await api.runtime.sendMessage({ type: MSG.RESTART_BROWSER }).catch(() => null);
    if (!reply?.ok) leave();
  });
}

main();
