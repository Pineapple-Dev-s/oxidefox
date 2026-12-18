// @ts-check
// OxideFox welcome page — pure model (strings, palette, changes to save).
// The page itself lives in pages/welcome.mjs.

/** Accent colours offered on the welcome page (the first is the default). */
export const ACCENTS = Object.freeze(["#ff4f00", "#10b981", "#2563eb", "#8b5cf6", "#ec4899", "#f59e0b", "#06b6d4", "#ef4444"]);

/** Themes offered on the welcome page, in display order. */
export const THEMES = Object.freeze(["dark", "light", "system"]);

/** UI strings, French and English. */
export const WELCOME_STRINGS = Object.freeze({
  fr: {
    title: "Bienvenue dans OxideFox",
    subtitle: "Quelques choix et votre navigateur vous ressemble. Tout se change plus tard dans les Réglages.",
    look: "Apparence",
    themes: { dark: "Nocturne (sombre)", light: "Paper (clair)", system: "Comme le système" },
    accent: "Couleur d'accent",
    search: "Moteur de recherche",
    language: "Langue du navigateur",
    autoLanguage: "Comme le système",
    privacy: "Protection",
    privacyLevels: {
      balanced: "Équilibrée — anti-pistage standard",
      strict: "Stricte (recommandée) — anti-pistage renforcé, connexion Google possible",
      paranoid: "Paranoïaque — anti-empreinte total, certains sites cassent",
    },
    blocker: "Bloqueur (uBlock Origin)",
    blockerLevels: {
      max: "Maximum (recommandé) — pubs, pisteurs, bannières de cookies, widgets sociaux, gênes",
      standard: "Listes d'uBlock Origin — moins de filtres, moins de protection",
      lite: "uBlock Origin Lite — environ 60 Mo de mémoire en moins, bloque moins",
    },
    profilesTip: "Conseil : gardez ce profil pour votre compte Google au quotidien et créez un profil « Dev » séparé (Réglages > Système > Profils) : cookies et connexions ne se mélangent jamais.",
    start: "Fond de la page de démarrage",
    defaultBrowser: "Navigateur par défaut",
    makeDefault: "Faire d'OxideFox mon navigateur par défaut",
    isDefault: "OxideFox est votre navigateur par défaut.",
    confirmInSettings: "Choisissez OxideFox dans la page Paramètres de Windows qui vient de s'ouvrir.",
    pinTip: "Pour l'avoir toujours sous la main : clic droit sur l'icône d'OxideFox dans la barre des tâches > « Épingler à la barre des tâches ». Windows ne laisse aucun programme s'y épingler tout seul.",
    later: "Plus tard",
    go: "C'est parti",
    restarting: "OxideFox redémarre pour appliquer vos choix…",
    noLauncher: "Le thème, la couleur et le moteur se règlent quand OxideFox est lancé par son lanceur (OxideFox.exe).",
    failed: "Enregistrement impossible : ",
  },
  en: {
    title: "Welcome to OxideFox",
    subtitle: "A few choices and your browser feels like yours. Everything can be changed later in Settings.",
    look: "Look",
    themes: { dark: "Nocturne (dark)", light: "Paper (light)", system: "Match the system" },
    accent: "Accent colour",
    search: "Search engine",
    language: "Browser language",
    autoLanguage: "Like the system",
    privacy: "Protection",
    privacyLevels: {
      balanced: "Balanced — standard anti-tracking",
      strict: "Strict (recommended) — stronger anti-tracking, Google sign-in works",
      paranoid: "Paranoid — full anti-fingerprinting, some sites break",
    },
    blocker: "Blocker (uBlock Origin)",
    blockerLevels: {
      max: "Maximum (recommended) — ads, trackers, cookie banners, social widgets, annoyances",
      standard: "uBlock Origin's lists — fewer filters, less protection",
      lite: "uBlock Origin Lite — about 60 MB less memory, blocks less",
    },
    profilesTip: "Tip: keep this profile for your everyday Google account and create a separate \"Dev\" profile (Settings > System > Profiles): cookies and sign-ins never mix.",
    start: "Start page background",
    defaultBrowser: "Default browser",
    makeDefault: "Make OxideFox my default browser",
    isDefault: "OxideFox is your default browser.",
    confirmInSettings: "Choose OxideFox in the Windows Settings page that just opened.",
    pinTip: "To keep it at hand: right-click OxideFox's icon in the taskbar > \"Pin to taskbar\". Windows lets no program pin itself.",
    later: "Later",
    go: "Let's go",
    restarting: "OxideFox restarts to apply your choices…",
    noLauncher: "Theme, colour and search engine are set when OxideFox runs through its launcher (OxideFox.exe).",
    failed: "Could not save: ",
  },
});

/**
 * Search engines to offer, from a `browser.config.get` snapshot (the
 * launcher's list; a custom URL is left to the Settings page).
 * @param {unknown} snapshot
 * @returns {{ value: string, label: string }[]}
 */
export function searchChoices(snapshot) {
  return optionChoices(snapshot, "search").filter((o) => !o.value.includes("{q}"));
}

/**
 * Interface languages to offer (the languages bundled with the engine),
 * with "automatic" relabelled in the page's language.
 * @param {unknown} snapshot
 * @param {"fr" | "en"} lang
 * @returns {{ value: string, label: string }[]}
 */
export function languageChoices(snapshot, lang) {
  const auto = (WELCOME_STRINGS[lang] ?? WELCOME_STRINGS.en).autoLanguage;
  return optionChoices(snapshot, "language").map((o) => (o.value === "auto" ? { ...o, label: auto } : o));
}

/**
 * Protection levels to offer, labelled and explained in the page's language.
 * @param {unknown} snapshot
 * @param {"fr" | "en"} lang
 * @returns {{ value: string, label: string }[]}
 */
export function privacyChoices(snapshot, lang) {
  const w = WELCOME_STRINGS[lang] ?? WELCOME_STRINGS.en;
  return optionChoices(snapshot, "privacy").map((o) => ({ ...o, label: w.privacyLevels[o.value] ?? o.label }));
}

/**
 * Blocker levels to offer, Maximum first, explained in the page's language.
 * @param {unknown} snapshot
 * @param {"fr" | "en"} lang
 * @returns {{ value: string, label: string }[]}
 */
export function blockerChoices(snapshot, lang) {
  const w = WELCOME_STRINGS[lang] ?? WELCOME_STRINGS.en;
  return optionChoices(snapshot, "blocker")
    .map((o) => ({ ...o, label: w.blockerLevels[o.value] ?? o.label }))
    .sort((a, b) => (a.value === "max" ? -1 : b.value === "max" ? 1 : 0));
}

/**
 * The selectable options of one config key in a snapshot.
 * @param {unknown} snapshot
 * @param {string} key
 * @returns {{ value: string, label: string }[]}
 */
function optionChoices(snapshot, key) {
  const keys = Array.isArray(/** @type {any} */ (snapshot)?.keys) ? /** @type {any} */ (snapshot).keys : [];
  const doc = keys.find((k) => k?.key === key);
  const options = Array.isArray(doc?.options) ? doc.options : [];
  return options
    .filter((o) => typeof o?.value === "string")
    .map((o) => ({ value: o.value, label: String(o.label ?? o.value) }));
}

/**
 * The settings to save: only what differs from the current config.
 * @param {Record<string, unknown>} current  `config` of the snapshot
 * @param {{ theme?: string, accent?: string, search?: string, language?: string, privacy?: string, blocker?: string }} choice
 * @returns {Record<string, string>}
 */
export function welcomeValues(current, choice) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const key of ["theme", "accent", "search", "language", "privacy", "blocker"]) {
    const value = choice?.[key];
    if (typeof value === "string" && value !== "" && value !== current?.[key]) out[key] = value;
  }
  return out;
}
