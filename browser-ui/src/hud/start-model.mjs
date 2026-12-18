// @ts-check
/**
 * start-model.mjs — the pure logic behind the OxideFox start page
 * (`pages/start.html`): settings normalisation, omnibox resolution, greetings,
 * the two UI languages, and release comparison for the update notice.
 *
 * No DOM, no WebExtension APIs: everything here is deterministic and covered
 * by `browser-ui/tests/start.test.mjs`.
 */

import { clipText } from "./text.mjs";

/**
 * @typedef {{ theme: string, accent: string, homepage: string, searchName: string, searchUrl: string, language: string, checkUpdates: boolean, updateChannel: "preview" | "stable", federated: readonly string[], releasesApi: string, version: string }} StartSettings
 */

/**
 * Settings used when the profile carries no `storage.managed` block.
 * @type {Readonly<StartSettings>}
 */
export const START_DEFAULTS = Object.freeze({
  theme: "dark",
  accent: "#ff4f00",
  homepage: "start",
  searchName: "DuckDuckGo",
  searchUrl: "https://duckduckgo.com/?q={q}",
  language: "auto",
  checkUpdates: true,
  updateChannel: "preview",
  federated: Object.freeze(["w", "gh", "so", "mdn", "yt"]),
  releasesApi: "https://api.github.com/repos/Pineapple-Dev-s/oxidefox/releases?per_page=10",
  version: "0.0.0",
});

const HEX = /^#[0-9a-f]{6}$/i;
const THEMES = new Set(["dark", "light", "system"]);

/**
 * `storage.local` key holding the look saved in the settings since the
 * browser started (accent and theme), so the OxideFox pages follow it at
 * once; the background page clears it at every start, when the launcher has
 * written the same values into `storage.managed`.
 */
export const LIVE_LOOK_KEY = "oxidefox.liveLook";

/** Settings the OxideFox pages apply without a restart. */
export const LIVE_KEYS = Object.freeze(["accent", "theme"]);

/**
 * `managed` with the live look on top (valid values only).
 * @param {Record<string, unknown>} managed
 * @param {unknown} live
 * @returns {Record<string, unknown>}
 */
export function withLiveLook(managed, live) {
  const out = { ...(managed && typeof managed === "object" ? managed : {}) };
  if (!live || typeof live !== "object") return out;
  const l = /** @type {Record<string, unknown>} */ (live);
  if (typeof l.accent === "string" && HEX.test(l.accent)) out.accent = l.accent;
  if (typeof l.theme === "string" && THEMES.has(l.theme)) out.theme = l.theme;
  return out;
}

/**
 * Merge a managed-storage object over the defaults, dropping invalid values.
 * @param {Record<string, unknown> | null | undefined} managed
 * @param {string} [manifestVersion] the HUD's own version (fallback)
 * @returns {typeof START_DEFAULTS}
 */
export function normalizeSettings(managed, manifestVersion) {
  const m = managed && typeof managed === "object" ? managed : {};
  const str = (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
  const web = (v) => {
    const s = str(v);
    return s && /^https?:\/\/\S+$/i.test(s) ? s : null;
  };
  const accent = str(m.accent);
  const theme = str(m.theme);
  const searchUrl = web(m.searchUrl);
  const homepage = str(m.homepage);
  return {
    theme: theme && THEMES.has(theme) ? theme : START_DEFAULTS.theme,
    accent: accent && HEX.test(accent) ? accent.toLowerCase() : START_DEFAULTS.accent,
    homepage: homepage === "start" || web(homepage) ? homepage : START_DEFAULTS.homepage,
    searchName: str(m.searchName) ?? (searchUrl ? new URL(searchUrl.replace("{q}", "")).hostname : START_DEFAULTS.searchName),
    searchUrl: searchUrl && searchUrl.includes("{q}") ? searchUrl : START_DEFAULTS.searchUrl,
    language: str(m.language) ?? START_DEFAULTS.language,
    checkUpdates: typeof m.checkUpdates === "boolean" ? m.checkUpdates : START_DEFAULTS.checkUpdates,
    releasesApi: web(m.releasesApi) ?? START_DEFAULTS.releasesApi,
    updateChannel: m.updateChannel === "stable" ? "stable" : "preview",
    federated: Array.isArray(m.federatedEngines)
      ? m.federatedEngines.filter((k) => typeof k === "string" && /^\w{1,16}$/.test(k)).slice(0, FEDERATED_MAX - 1)
      : START_DEFAULTS.federated,
    version: str(m.version) ?? str(manifestVersion) ?? START_DEFAULTS.version,
  };
}

const TLDISH = /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/\S*)?$/i;

/**
 * Search shortcuts ("bangs") of the start-page box: `!w guadeloupe` or
 * `guadeloupe !w` searches Wikipedia instead of the default engine.
 */
export const BANGS = Object.freeze({
  w: { name: "Wikipédia", url: "https://fr.wikipedia.org/w/index.php?search={q}" },
  we: { name: "Wikipedia (en)", url: "https://en.wikipedia.org/w/index.php?search={q}" },
  yt: { name: "YouTube", url: "https://www.youtube.com/results?search_query={q}" },
  gh: { name: "GitHub", url: "https://github.com/search?q={q}" },
  m: { name: "OpenStreetMap", url: "https://www.openstreetmap.org/search?query={q}" },
  mdn: { name: "MDN", url: "https://developer.mozilla.org/search?q={q}" },
  rs: { name: "docs.rs", url: "https://docs.rs/releases/search?query={q}" },
  g: { name: "Google", url: "https://www.google.com/search?q={q}" },
  ddg: { name: "DuckDuckGo", url: "https://duckduckgo.com/?q={q}" },
  so: { name: "Stack Overflow", url: "https://stackoverflow.com/search?q={q}" },
  code: { name: "grep.app", url: "https://grep.app/search?q={q}" },
  crates: { name: "crates.io", url: "https://crates.io/search?q={q}" },
  npm: { name: "npm", url: "https://www.npmjs.com/search?q={q}" },
  pypi: { name: "PyPI", url: "https://pypi.org/search/?q={q}" },
  hn: { name: "Hacker News", url: "https://hn.algolia.com/?q={q}" },
  wb: { name: "Wayback Machine", url: "https://web.archive.org/web/*/{q}" },
  ia: { name: "Internet Archive", url: "https://archive.org/search?query={q}" },
  marg: { name: "Marginalia", url: "https://marginalia-search.com/search?query={q}" },
  onion: { name: "Ahmia (.onion)", url: "https://ahmia.fi/search/?q={q}" },
  caniuse: { name: "Can I use", url: "https://caniuse.com/?search={q}" },
  osv: { name: "OSV", url: "https://osv.dev/list?q={q}" },
  learn: { name: "Microsoft Learn", url: "https://learn.microsoft.com/search/?terms={q}" },
  winget: { name: "winget (winstall)", url: "https://winstall.app/search?q={q}" },
  b: { name: "Bing", url: "https://www.bing.com/search?q={q}" },
  br: { name: "Brave Search", url: "https://search.brave.com/search?q={q}" },
  sp: { name: "Startpage", url: "https://www.startpage.com/do/search?query={q}" },
  q: { name: "Qwant", url: "https://www.qwant.com/?q={q}" },
  eco: { name: "Ecosia", url: "https://www.ecosia.org/search?q={q}" },
  moj: { name: "Mojeek", url: "https://www.mojeek.com/search?q={q}" },
  img: { name: "DuckDuckGo Images", url: "https://duckduckgo.com/?ia=images&iax=images&q={q}" },
  news: { name: "DuckDuckGo News", url: "https://duckduckgo.com/?ia=news&iar=news&q={q}" },
  maps: { name: "Google Maps", url: "https://www.google.com/maps/search/{q}" },
  wikt: { name: "Wiktionnaire", url: "https://fr.wiktionary.org/w/index.php?search={q}" },
  tr: { name: "DeepL", url: "https://www.deepl.com/translator#auto/fr/{q}" },
  r: { name: "Reddit", url: "https://www.reddit.com/search/?q={q}" },
  imdb: { name: "IMDb", url: "https://www.imdb.com/find/?q={q}" },
});

/**
 * The `@` keyword engines of the address bar (`@gh fetch api`), mirrored
 * from `personalize::SEARCH_SHORTCUTS` so the start-page box understands
 * them too; a Rust test keeps both lists identical.
 */
export const KEYWORDS = Object.freeze({
  gh: { name: "GitHub code", url: "https://github.com/search?type=code&q={q}" },
  grep: { name: "grep.app", url: "https://grep.app/search?q={q}" },
  sg: { name: "Sourcegraph", url: "https://sourcegraph.com/search?q={q}" },
  mdn: { name: "MDN Web Docs", url: "https://developer.mozilla.org/search?q={q}" },
  dd: { name: "DevDocs", url: "https://devdocs.io/#q={q}" },
  so: { name: "Stack Overflow", url: "https://stackoverflow.com/search?q={q}" },
  crates: { name: "crates.io", url: "https://crates.io/search?q={q}" },
  docs: { name: "docs.rs", url: "https://docs.rs/releases/search?query={q}" },
  npm: { name: "npm", url: "https://www.npmjs.com/search?q={q}" },
  pypi: { name: "PyPI", url: "https://pypi.org/search/?q={q}" },
  go: { name: "Go packages", url: "https://pkg.go.dev/search?q={q}" },
  docker: { name: "Docker Hub", url: "https://hub.docker.com/search?q={q}" },
  hn: { name: "Hacker News", url: "https://hn.algolia.com/?q={q}" },
  arxiv: { name: "arXiv", url: "https://arxiv.org/search/?searchtype=all&query={q}" },
  wb: { name: "Wayback Machine", url: "https://web.archive.org/web/*/{q}" },
  ia: { name: "Internet Archive", url: "https://archive.org/search?query={q}" },
  marg: { name: "Marginalia", url: "https://marginalia-search.com/search?query={q}" },
  mojeek: { name: "Mojeek", url: "https://www.mojeek.com/search?q={q}" },
  onion: { name: "Ahmia (.onion)", url: "https://ahmia.fi/search/?q={q}" },
  caniuse: { name: "Can I use", url: "https://caniuse.com/?search={q}" },
  rfc: { name: "RFC Editor", url: "https://www.rfc-editor.org/search/rfc_search_detail.php?title={q}" },
  osv: { name: "OSV (package vulnerabilities)", url: "https://osv.dev/list?q={q}" },
  cve: { name: "CVE", url: "https://www.cve.org/CVERecord/SearchResults?query={q}" },
  learn: { name: "Microsoft Learn", url: "https://learn.microsoft.com/search/?terms={q}" },
  winget: { name: "winget (winstall)", url: "https://winstall.app/search?q={q}" },
  scoop: { name: "Scoop", url: "https://scoop.sh/#/apps?q={q}" },
  choco: { name: "Chocolatey", url: "https://community.chocolatey.org/packages?q={q}" },
  reddit: { name: "Reddit", url: "https://www.reddit.com/search/?q={q}" },
  hf: { name: "Hugging Face", url: "https://huggingface.co/models?search={q}" },
  codeberg: { name: "Codeberg", url: "https://codeberg.org/explore/repos?q={q}" },
  gitlab: { name: "GitLab", url: "https://gitlab.com/search?search={q}" },
  man: { name: "Manual pages", url: "https://man.archlinux.org/search?q={q}" },
  ghi: { name: "GitHub issues", url: "https://github.com/search?type=issues&q={q}" },
  std: { name: "Rust std", url: "https://doc.rust-lang.org/std/?search={q}" },
  py: { name: "Python docs", url: "https://docs.python.org/3/search.html?q={q}" },
  dockerdocs: { name: "Docker docs", url: "https://docs.docker.com/search/?q={q}" },
});


/**
 * Whether `url` is an `http(s)` address on a `.onion` host: such pages are
 * handed to the official Tor Browser (mirrors `tor::is_onion_url`).
 * @param {unknown} url
 * @returns {boolean}
 */
export function isOnionUrl(url) {
  let host;
  try {
    const parsed = new URL(String(url));
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return false;
  }
  return host.length > ".onion".length && host.endsWith(".onion");
}

/** Prefix of the "Search with" context-menu entries (`search-with:w`). */
export const SEARCH_WITH_PREFIX = "search-with:";

/** The engines of the "Search with" context menu, in menu order. */
export const SEARCH_WITH = Object.freeze(["ddg", "w", "yt", "m", "gh", "mdn", "g"]);

/**
 * The page to open for a "Search with" menu entry and the selected text, or
 * null for any other entry or an empty selection.
 * @param {string} menuItemId
 * @param {unknown} selection
 * @returns {string | null}
 */
export function searchWithUrl(menuItemId, selection) {
  if (typeof menuItemId !== "string" || !menuItemId.startsWith(SEARCH_WITH_PREFIX)) return null;
  const bang = BANGS[menuItemId.slice(SEARCH_WITH_PREFIX.length)];
  const text = typeof selection === "string" ? selection.trim().replace(/\s+/g, " ").slice(0, 500) : "";
  if (!bang || !text) return null;
  return bang.url.replace("{q}", encodeURIComponent(text));
}

/** `!all` opens at most this many tabs (the default engine included). */
export const FEDERATED_MAX = 6;
/** The shortcuts `!all` adds to the default engine without a setting. */
export const FEDERATED_DEFAULT = START_DEFAULTS.federated;

/**
 * Federated search: `!all rust async` (or `rust async !all`) → the search
 * addresses of the default engine and each shortcut in `engines` (a
 * {@link BANGS} or `@` keyword name), without duplicates, at most
 * {@link FEDERATED_MAX}. `null` when the input is not an `!all` search.
 * @param {string} input
 * @param {string} searchUrl the default engine's template with `{q}`
 * @param {readonly string[]} [engines]
 * @returns {string[] | null}
 */
export function federatedTargets(input, searchUrl, engines = FEDERATED_DEFAULT) {
  const text = String(input ?? "").trim();
  const match = /^!all\s+(.+)$/i.exec(text) ?? /^(.+?)\s+!all$/i.exec(text);
  if (!match) return null;
  const query = match[1].trim();
  if (!query) return null;
  const q = encodeURIComponent(query);
  const urls = [];
  const add = (template) => {
    if (typeof template !== "string" || !template.includes("{q}")) return;
    const url = template.replace("{q}", q);
    if (!urls.includes(url) && urls.length < FEDERATED_MAX) urls.push(url);
  };
  add(searchUrl);
  for (const key of engines ?? []) {
    const k = String(key).toLowerCase();
    add((BANGS[k] ?? KEYWORDS[k])?.url);
  }
  return urls;
}

/**
 * The site a bang in the input points to, as soon as it is typed (no
 * query needed yet): `"!yt"` → YouTube.
 * @param {string} input
 * @returns {string | null} the site name
 */
export function bangTarget(input) {
  const match = /(?:^|\s)!(\w+)(?:\s|$)/.exec(String(input ?? ""));
  return match ? allBangs()[match[1].toLowerCase()]?.name ?? null : null;
}

/** Where the user's own bangs live (`storage.local`). */
export const CUSTOM_BANGS_KEY = "oxidefox:bangs";
/** At most this many bangs of one's own. */
export const MAX_CUSTOM_BANGS = 50;

/** The user's bangs in use (see {@link useCustomBangs}). */
let customBangs = Object.freeze({});

/**
 * The user's bangs from what they typed: `!key https://…{q}…` pairs,
 * separated by spaces or lines. A key is 1–12 letters or digits and cannot
 * replace a built-in bang (so `!w` always means Wikipedia); the address must
 * be https and contain `{q}`.
 * @param {string} text
 * @returns {{ bangs: Record<string, { name: string, url: string }>, errors: string[] }}
 */
export function parseCustomBangs(text) {
  /** @type {Record<string, { name: string, url: string }>} */
  const bangs = {};
  const errors = [];
  const tokens = String(text ?? "").split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i += 1) {
    const key = /^!([a-z0-9]{1,12})$/i.exec(tokens[i])?.[1]?.toLowerCase();
    const url = tokens[i + 1] ?? "";
    if (!key) {
      errors.push(tokens[i]);
      continue;
    }
    i += 1;
    let parsed = null;
    try {
      parsed = new URL(url.replace("{q}", "x"));
    } catch {
      parsed = null;
    }
    if (Object.prototype.hasOwnProperty.call(BANGS, key)) errors.push(`!${key}`);
    else if (!parsed || parsed.protocol !== "https:" || !url.includes("{q}") || url.length > 500) errors.push(`!${key}`);
    else if (Object.keys(bangs).length < MAX_CUSTOM_BANGS) bangs[key] = { name: parsed.hostname.replace(/^www\./, ""), url };
  }
  return { bangs, errors };
}

/**
 * The user's bangs as they are typed back in the editor.
 * @param {Record<string, { url: string }>} bangs
 * @returns {string}
 */
export function customBangsText(bangs) {
  return Object.entries(bangs ?? {})
    .map(([key, b]) => `!${key} ${b.url}`)
    .join(" ");
}

/**
 * Use these bangs (as saved: they are checked again).
 * @param {unknown} saved
 */
export function useCustomBangs(saved) {
  const text = saved && typeof saved === "object" ? customBangsText(/** @type {Record<string, { url: string }>} */ (saved)) : "";
  customBangs = Object.freeze(parseCustomBangs(text).bangs);
}

/**
 * Every bang: the built-in ones, then the user's.
 * @returns {Record<string, { name: string, url: string }>}
 */
export function allBangs() {
  return { ...customBangs, ...BANGS };
}

/**
 * Read the user's bangs from `storage.local` and follow their changes.
 * @param {{ storage?: { local?: { get: Function }, onChanged?: { addListener: Function } } } | null | undefined} api
 * @returns {Promise<void>}
 */
export async function loadCustomBangs(api) {
  const got = await api?.storage?.local?.get?.(CUSTOM_BANGS_KEY)?.catch?.(() => ({}));
  useCustomBangs(got?.[CUSTOM_BANGS_KEY]);
  api?.storage?.onChanged?.addListener?.((changes, area) => {
    if (area === "local" && changes?.[CUSTOM_BANGS_KEY]) useCustomBangs(changes[CUSTOM_BANGS_KEY].newValue);
  });
}

/**
 * Find a bang at the start or the end of the input, or an `@` keyword
 * engine at the start (`@crates serde`).
 * @param {string} text trimmed input
 * @returns {{url: string, query: string} | null}
 */
export function parseBang(text) {
  const keyword = /^@(\w+)\s+(.+)$/.exec(text);
  if (keyword) {
    const engine = KEYWORDS[keyword[1].toLowerCase()];
    if (engine) return { url: engine.url, query: keyword[2].trim() };
  }
  const match = /^!(\w+)\s+(.+)$/.exec(text) ?? /^(.+?)\s+!(\w+)$/.exec(text);
  if (!match) return null;
  const [key, query] = text.startsWith("!") ? [match[1], match[2]] : [match[2], match[1]];
  const bang = allBangs()[key.toLowerCase()];
  return bang ? { url: bang.url, query: query.trim() } : null;
}

/**
 * Turn what the user typed into a URL to open: a URL or a bare domain opens
 * directly, `localhost[:port]` too, a {@link BANGS} shortcut searches that
 * site, anything else is searched with the default engine.
 * @param {string} input
 * @param {string} searchUrl template containing `{q}`
 * @returns {string | null} null for blank input
 */
export function resolveInput(input, searchUrl = START_DEFAULTS.searchUrl) {
  const text = String(input ?? "").trim();
  if (text === "") return null;
  const bang = parseBang(text);
  if (bang) return bang.url.replace("{q}", encodeURIComponent(bang.query));
  if (/^(https?|file|about|moz-extension):/i.test(text)) return text;
  if (/^localhost(:\d+)?(\/\S*)?$/i.test(text) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/\S*)?$/.test(text)) {
    return `http://${text}`;
  }
  if (!/\s/.test(text) && TLDISH.test(text) && !/^\d+(\.\d+)+$/.test(text)) return `https://${text}`;
  return searchUrl.replace("{q}", encodeURIComponent(text));
}

/** UI strings, French and English. */
export const STRINGS = Object.freeze({
  fr: {
    morning: "Bonjour",
    afternoon: "Bon après-midi",
    evening: "Bonsoir",
    night: "Bonne nuit",
    search: (engine) => `Rechercher avec ${engine} ou saisir une adresse`,
    shortcuts: "Raccourcis",
    tools: "Outils OxideFox",
    hud: "Panneau HUD",
    syncWall: "Mur responsive",
    devtools: "DevTools → OxideFox",
    privateWindow: "Fenêtre privée",
    settings: "Réglages",
    daemonUp: "Daemon connecté",
    daemonDown: "Daemon hors ligne : les outils tournent en local",
    daemonHelp: "Que faire ?",
    daemonDownHint: "Le HUD ne joint pas le démon d'OxideFox. Fermez et rouvrez OxideFox ; si cela dure, « oxidefox-cli doctor » vérifie le port et « oxidefox-cli logs » affiche le journal (launch.log).",
    update: (v) => `OxideFox ${v} est disponible`,
    securityFix: "correctif de sécurité",
    download: "Télécharger",
    settingsHelp: "Modifiez config.json (oxidefox config) puis relancez OxideFox.",
    noSites: "Vos sites les plus visités apparaîtront ici.",
    keys: "Alt+K commandes · Alt+Shift+H panneau · Alt+Clic voler · Alt+X audit",
    allKeys: "Tous les raccourcis (?)",
    dragHint: "Glissez pour réordonner (ou Alt+← / Alt+→)",
    profileTitle: (name) => `Profil OxideFox : ${name} — cliquez pour changer de profil`,
    mainProfile: "Profil principal",
    switchTo: (name) => (name === "default" ? "Ouvrir le profil principal" : `Ouvrir ${name}`),
    manageProfiles: "Gérer les profils…",
    guestSession: "Session invité (rien n'est gardé)",
    bangOn: (site) => `Recherche sur ${site}`,
    federatedOn: (n) => `Recherche OxideFox : ${n} sources à la fois, résultats fusionnés (!all)`,
    keySheet: "Raccourcis clavier",
    safeMode: "Mode sans échec (deux plantages au démarrage, ou Maj maintenue au lancement) : vos préférences avancées (prefs, user-overrides.js) sont mises de côté pour cette session.",
    restartPending: "Des réglages enregistrés seront appliqués au prochain redémarrage.",
    clockWrong: "L'horloge de cet ordinateur semble fausse : les sites sécurisés risquent d'être refusés (« certificat expiré »). Réglez la date et l'heure (Windows : Paramètres > Heure et langue > Régler l'heure automatiquement).",
    diskLow: (free) => `Disque presque plein (${free} libres) : libérez de la place, ou videz le cache d'OxideFox (Réglages > Système).`,
    diskCritical: (free) => `Disque plein (${free} libres) : OxideFox risque de ne plus pouvoir enregistrer vos onglets, vos marque-pages ni vos sauvegardes. Libérez de la place maintenant.`,
    install: "Installer",
    downloading: (v) => `Téléchargement d'OxideFox ${v}…`,
    restartToUpdate: (v) => `OxideFox ${v} est prêt · Redémarrer pour l'installer`,
    updateWaits: (who) => `Fermez aussi le profil « ${who === "main" ? "principal" : who} » : la mise à jour s'installe quand tous les profils OxideFox sont fermés.`,
    updateFailed: "Mise à jour impossible · Télécharger",
    updateSize: (mb) => `${mb} Mo`,
    sizeGb: (gb) => `${gb.toFixed(1).replace(".", ",")} Go`,
    cancelUpdate: "Annuler",
    resumeUpdate: (v) => `Mise à jour ${v} en pause · Reprendre`,
    addSite: "Ajouter un site",
    add: "Ajouter",
    customize: "Personnaliser",
    background: "Fond",
    sections: "Afficher",
    order: "Ordre des sections",
    moveUp: "Monter",
    moveDown: "Descendre",
    showClock: "Salutation et horloge",
    showSites: "Sites",
    showTools: "Outils",
    showRecent: "Récemment fermés",
    showNotes: "Bloc-notes",
    searchHistory: "Suggérer mes recherches passées",
    tileSize: "Taille des sites",
    siteList: "Sites en liste (une colonne)",
    themeByHour: "Clair le jour, sombre la nuit (7 h – 19 h)",
    tileSizes: { small: "Petits", medium: "Moyens", large: "Grands" },
    searchHistoryHint: "Les 20 dernières, gardées sur cet ordinateur seulement ; décocher les efface.",
    notes: "Bloc-notes",
    notesPlaceholder: "Une idée, une liste, un numéro… gardé sur cet ordinateur.",
    recent: "Récemment fermés",
    downloads: "Téléchargements récents",
    downloadMissing: "fichier déplacé ou supprimé",
    showInFolder: "Afficher dans le dossier",
    tip: "Astuce",
    closedWindow: (n) => `Fenêtre · ${n} onglet${n > 1 ? "s" : ""}`,
    blur: "Flouter la photo",
    dim: "Assombrir la photo",
    uploadImage: "Votre photo…",
    removeImage: "Retirer la photo",
    imageTooBig: "Image illisible ou trop grande (20 Mo maximum).",
    done: "Terminé",
    resetLook: "Par défaut",
    backgrounds: { accent: "Espace", none: "Uni", aurora: "Aurore", sunset: "Crépuscule", ocean: "Océan", forest: "Forêt", ember: "Braise", oxide: "Oxyde", bloom: "Éclosion", dune: "Dunes", image: "Photo" },
    pin: "Épingler",
    unpin: "Retirer",
    askUrl: "Adresse du site à épingler :",
    askTitle: "Nom affiché (facultatif) :",
    askFolder: "Dossier (facultatif) :",
    badUrl: "Adresse invalide.",
    moveToFolder: "Ranger dans un dossier",
    folderSites: (n) => `${n} site${n > 1 ? "s" : ""}`,
    layout: "Disposition",
    exportLayout: "Exporter",
    importLayout: "Importer…",
    layoutHint: "Sites épinglés, dossiers et apparence, pour un autre profil ou un autre PC (sans vos notes ni vos recherches).",
    layoutBad: (why) => `Fichier refusé : ${why}.`,
    importBookmarks: "Importer les favoris d'un autre navigateur",
  },
  en: {
    morning: "Good morning",
    afternoon: "Good afternoon",
    evening: "Good evening",
    night: "Good night",
    search: (engine) => `Search with ${engine} or enter an address`,
    shortcuts: "Shortcuts",
    tools: "OxideFox tools",
    hud: "HUD panel",
    syncWall: "Responsive wall",
    devtools: "DevTools → OxideFox",
    privateWindow: "Private window",
    settings: "Settings",
    daemonUp: "Daemon connected",
    daemonDown: "Daemon offline: tools run locally",
    daemonHelp: "What to do?",
    daemonDownHint: "The HUD cannot reach the OxideFox daemon. Close and reopen OxideFox; if it persists, \"oxidefox-cli doctor\" checks the port and \"oxidefox-cli logs\" shows the log (launch.log).",
    update: (v) => `OxideFox ${v} is available`,
    securityFix: "security fix",
    download: "Download",
    settingsHelp: "Edit config.json (oxidefox config) and restart OxideFox.",
    noSites: "Your most visited sites will show up here.",
    keys: "Alt+K commands · Alt+Shift+H panel · Alt+Click steal · Alt+X audit",
    allKeys: "All shortcuts (?)",
    dragHint: "Drag to reorder (or Alt+← / Alt+→)",
    profileTitle: (name) => `OxideFox profile: ${name} — click to switch profiles`,
    mainProfile: "Main profile",
    switchTo: (name) => (name === "default" ? "Open the main profile" : `Open ${name}`),
    manageProfiles: "Manage profiles…",
    guestSession: "Guest session (nothing is kept)",
    bangOn: (site) => `Searching ${site}`,
    federatedOn: (n) => `OxideFox Search: ${n} sources at once, one merged list (!all)`,
    keySheet: "Keyboard shortcuts",
    safeMode: "Safe mode (two start-up crashes, or Shift held at launch): your advanced prefs (prefs, user-overrides.js) are left out for this session.",
    restartPending: "Saved settings will apply at the next restart.",
    clockWrong: "This computer's clock looks wrong: secure sites may be refused (\"certificate expired\"). Set the date and time (Windows: Settings > Time & language > Set time automatically).",
    diskLow: (free) => `Disk almost full (${free} free): make room, or empty OxideFox's cache (Settings > System).`,
    diskCritical: (free) => `Disk full (${free} free): OxideFox may no longer save your tabs, bookmarks or backups. Make room now.`,
    install: "Install",
    downloading: (v) => `Downloading OxideFox ${v}…`,
    restartToUpdate: (v) => `OxideFox ${v} is ready · Restart to install`,
    updateWaits: (who) => `Close the "${who === "main" ? "main" : who}" profile too: the update installs once every OxideFox profile is closed.`,
    updateFailed: "Update failed · Download",
    updateSize: (mb) => `${mb} MB`,
    sizeGb: (gb) => `${gb.toFixed(1)} GB`,
    cancelUpdate: "Cancel",
    resumeUpdate: (v) => `Update ${v} paused · Resume`,
    addSite: "Add a site",
    add: "Add",
    customize: "Customize",
    background: "Background",
    sections: "Show",
    order: "Section order",
    moveUp: "Move up",
    moveDown: "Move down",
    showClock: "Greeting and clock",
    showSites: "Sites",
    showTools: "Tools",
    showRecent: "Recently closed",
    showNotes: "Notepad",
    searchHistory: "Suggest my past searches",
    tileSize: "Site size",
    siteList: "Sites as a list (one column)",
    themeByHour: "Light by day, dark at night (7 am – 7 pm)",
    tileSizes: { small: "Small", medium: "Medium", large: "Large" },
    searchHistoryHint: "The last 20, kept on this computer only; unticking erases them.",
    notes: "Notepad",
    notesPlaceholder: "An idea, a list, a number… kept on this computer.",
    recent: "Recently closed",
    downloads: "Recent downloads",
    downloadMissing: "file moved or deleted",
    showInFolder: "Show in folder",
    tip: "Tip",
    closedWindow: (n) => `Window · ${n} tab${n > 1 ? "s" : ""}`,
    blur: "Blur the photo",
    dim: "Darken the photo",
    uploadImage: "Your photo…",
    removeImage: "Remove the photo",
    imageTooBig: "The image is unreadable or too large (20 MB max).",
    done: "Done",
    resetLook: "Defaults",
    backgrounds: { accent: "Space", none: "Plain", aurora: "Aurora", sunset: "Sunset", ocean: "Ocean", forest: "Forest", ember: "Ember", oxide: "Oxide", bloom: "Bloom", dune: "Dunes", image: "Photo" },
    pin: "Pin",
    unpin: "Remove",
    askUrl: "Address of the site to pin:",
    askTitle: "Display name (optional):",
    askFolder: "Folder (optional):",
    badUrl: "Invalid address.",
    moveToFolder: "Put in a folder",
    folderSites: (n) => `${n} site${n > 1 ? "s" : ""}`,
    layout: "Layout",
    exportLayout: "Export",
    importLayout: "Import…",
    layoutHint: "Pinned sites, folders and look, for another profile or PC (without your notes or searches).",
    layoutBad: (why) => `File refused: ${why}.`,
    importBookmarks: "Import bookmarks from another browser",
  },
});

/**
 * The start-page notice for the profile's disk (`browser.disk`), or `""`
 * when there is room (or the answer is unknown).
 * @param {{ freeBytes?: number | null, low?: boolean, critical?: boolean } | null | undefined} disk
 * @param {Record<string, any>} s Strings of one language ({@link STRINGS}).
 * @returns {string}
 */
export function diskNotice(disk, s) {
  if (!disk || typeof disk.freeBytes !== "number" || !disk.low) return "";
  const mb = disk.freeBytes / 1048576;
  const free = mb >= 1024 ? s.sizeGb(mb / 1024) : s.updateSize(Math.max(0, Math.round(mb)));
  return (disk.critical ? s.diskCritical : s.diskLow)(free);
}

/** The earliest plausible date: a clock set before it is certainly wrong. */
export const CLOCK_FLOOR = Date.UTC(2026, 0, 1);

/** A gap with a server's clock beyond this is reported (12 hours). */
export const CLOCK_SKEW_MS = 12 * 3600 * 1000;

/**
 * The start-page notice for a wrong system clock (HTTPS sites then fail
 * with certificate errors), or `""`.
 * @param {number} localMs `Date.now()`
 * @param {string | null | undefined} serverDate an HTTP `Date` header, if any
 * @param {Record<string, any>} s Strings of one language ({@link STRINGS}).
 * @returns {string}
 */
export function clockNotice(localMs, serverDate, s) {
  if (localMs < CLOCK_FLOOR) return s.clockWrong;
  const server = Date.parse(serverDate ?? "");
  return Number.isFinite(server) && Math.abs(localMs - server) > CLOCK_SKEW_MS ? s.clockWrong : "";
}

/**
 * Pick the UI language from the configured one and the browser's.
 * @param {string} configured "auto" or a tag
 * @param {string} [uiLanguage] e.g. browser.i18n.getUILanguage()
 * @returns {"fr" | "en"}
 */
export function pickLanguage(configured, uiLanguage) {
  const tag = configured && configured !== "auto" ? configured : uiLanguage ?? "en";
  return String(tag).toLowerCase().startsWith("fr") ? "fr" : "en";
}

/**
 * Milliseconds until the clock shows the next minute (plus a small margin
 * so the repaint lands after the change, never just before it).
 * @param {number} now  epoch milliseconds
 * @returns {number}
 */
export function msToNextMinute(now) {
  return 60_000 - (((now % 60_000) + 60_000) % 60_000) + 50;
}

/**
 * Greeting for the hour of `date`.
 * @param {Date} date
 * @param {"fr" | "en"} lang
 */
export function greeting(date, lang) {
  const s = STRINGS[lang] ?? STRINGS.en;
  const h = date.getHours();
  if (h >= 5 && h < 12) return s.morning;
  if (h >= 12 && h < 18) return s.afternoon;
  if (h >= 18 && h < 23) return s.evening;
  return s.night;
}

/**
 * Parse `v1.2.3-preview.4` / `1.2.3` into comparable parts.
 * @param {string} version
 * @returns {{ core: number[], pre: (number | string)[] } | null}
 */
export function parseVersion(version) {
  const m = /^v?(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?$/.exec(String(version ?? "").trim());
  if (!m) return null;
  return {
    core: [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)],
    pre: m[4] ? m[4].split(".").map((p) => (/^\d+$/.test(p) ? Number(p) : p)) : [],
  };
}

/**
 * SemVer ordering: negative when a < b, 0 when equal, positive when a > b.
 * Unparseable versions sort first.
 * @param {string} a
 * @param {string} b
 */
export function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return (x ? 1 : 0) - (y ? 1 : 0);
  for (let i = 0; i < 3; i += 1) if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
  if (x.pre.length === 0 || y.pre.length === 0) return (x.pre.length === 0 ? 1 : 0) - (y.pre.length === 0 ? 1 : 0);
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i += 1) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined || q === undefined) return p === undefined ? -1 : 1;
    if (p === q) continue;
    if (typeof p === "number" && typeof q === "number") return p - q;
    if (typeof p === "number") return -1;
    if (typeof q === "number") return 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

/**
 * Phrases that mark a release as fixing a security flaw (English and
 * French); a passing mention of "security" does not count.
 */
const SECURITY_RE = /(security (fix|update|advisory)|correctif de s[ée]curit[ée]|mise [àa] jour de s[ée]curit[ée]|vuln[ée]rab|faille|mfsa|cve-\d{4}-\d{3,})/i;

/**
 * Whether release notes say the release fixes a security flaw (an engine
 * update for a Firefox security advisory, a CVE…).
 * @param {unknown} body the release notes (Markdown)
 * @returns {boolean}
 */
export function fixesSecurity(body) {
  return typeof body === "string" && SECURITY_RE.test(body);
}

/**
 * The first `max` bullet points of release notes, as plain text (Markdown
 * emphasis, code ticks and links removed, each at most 140 characters), so
 * the update notice can say what changes before anything is downloaded.
 * @param {unknown} body
 * @param {number} [max]
 * @returns {string[]}
 */
export function releaseHighlights(body, max = 5) {
  if (typeof body !== "string") return [];
  const out = [];
  for (const raw of body.split(/\r?\n/)) {
    const m = /^\s{0,3}[-*]\s+(.+)$/.exec(raw);
    if (!m) continue;
    const text = m[1]
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[*_`]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) continue;
    out.push(clipText(text, 140));
    if (out.length >= max) break;
  }
  return out;
}

/**
 * The newest published release strictly newer than `current`, from a GitHub
 * `/releases` response. Drafts are ignored; pre-releases count only when the
 * running build is itself a pre-release and the channel is not `"stable"`.
 * @param {unknown} releases
 * @param {string} current
 * @param {"preview" | "stable"} [channel] the `update_channel` setting
 * @returns {{ tag: string, url: string, security: boolean, highlights: string[] } | null}
 */
export function newerRelease(releases, current, channel = "preview") {
  if (!Array.isArray(releases)) return null;
  const allowPre = channel !== "stable" && (parseVersion(current)?.pre.length ?? 0) > 0;
  let best = null;
  for (const r of releases) {
    if (!r || typeof r !== "object" || r.draft || typeof r.tag_name !== "string") continue;
    if (r.prerelease && !allowPre) continue;
    if (!parseVersion(r.tag_name)) continue;
    if (compareVersions(r.tag_name, current) <= 0) continue;
    if (!best || compareVersions(r.tag_name, best.tag) > 0) {
      best = { tag: r.tag_name, url: typeof r.html_url === "string" ? r.html_url : "", security: fixesSecurity(r.body), highlights: releaseHighlights(r.body) };
    }
  }
  return best;
}

/**
 * Size in bytes of the archive this platform would download for `tag`
 * (Windows or Linux x64, guessed from the user agent), or 0 when unknown.
 * @param {unknown} releases cached `/releases` entries with `assets`
 * @param {string} tag
 * @param {string} userAgent
 * @returns {number}
 */
export function updateSize(releases, tag, userAgent) {
  if (!Array.isArray(releases)) return 0;
  const suffix = /Windows/i.test(userAgent) ? "-windows-x64.zip" : /Linux/i.test(userAgent) ? "-linux-x64.tar.gz" : null;
  if (!suffix) return 0;
  const release = releases.find((r) => r?.tag_name === tag);
  const asset = (Array.isArray(release?.assets) ? release.assets : []).find((a) => typeof a?.name === "string" && a.name.endsWith(suffix));
  return Number.isFinite(asset?.size) ? asset.size : 0;
}

/**
 * Text of the update pill while downloading: `… 42 %` once the launcher
 * reports progress.
 * @param {string} base the "Downloading …" text
 * @param {unknown} progress `browser.update.get` → `progress`
 */
export function downloadText(base, progress) {
  const p = /** @type {{ percent?: unknown }} */ (progress ?? {}).percent;
  return typeof p === "number" && Number.isFinite(p) ? `${base} ${Math.max(0, Math.min(100, Math.round(p)))} %` : base;
}

/**
 * WCAG 2 relative luminance of a `#rrggbb` colour.
 * @param {string} hex
 * @returns {number}
 */
export function luminance(hex) {
  const lin = (i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(1) + 0.7152 * lin(3) + 0.0722 * lin(5);
}

/**
 * WCAG 2 contrast ratio between two `#rrggbb` colours (1 to 21).
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Readable text colour (`#09090b` or `#ffffff`) on top of a `#rrggbb` accent:
 * whichever contrasts more (dark text above a luminance of 0.185), matching
 * the Rust side (`personalize::on_accent`). Violet #8b5cf6 had white text
 * at 4.2:1; it now gets dark text at 4.7:1 (Y05).
 * @param {string} hex
 */
export function onAccent(hex) {
  const c = HEX.test(hex) ? hex : START_DEFAULTS.accent;
  return luminance(c) > 0.185 ? "#09090b" : "#ffffff";
}

/**
 * The text colour and the surfaces of each theme (tokens.css; a test keeps
 * them equal), for {@link accentText}.
 */
export const THEME_INK = Object.freeze({
  dark: Object.freeze({ text: "#f5f4f8", surfaces: Object.freeze(["#141318", "#1e1d24", "#26252e"]) }),
  light: Object.freeze({ text: "#1c1a21", surfaces: Object.freeze(["#f6f4f0", "#ffffff"]) }),
});

/**
 * The accent as a text colour that reads at 4.5:1 (WCAG AA) on every
 * surface of a theme: the accent itself when it does, else mixed with the
 * theme's text colour in 5 % steps until it does. A pale accent on Paper
 * or a deep blue on Nocturne no longer gives unreadable links (Y05).
 * @param {string} hex the accent, `#rrggbb`
 * @param {"dark" | "light"} theme
 * @returns {string} `#rrggbb`
 */
export function accentText(hex, theme) {
  const accent = HEX.test(hex) ? hex.toLowerCase() : START_DEFAULTS.accent;
  const ink = THEME_INK[theme] ?? THEME_INK.dark;
  const channel = (c, i) => parseInt(c.slice(i, i + 2), 16);
  for (let keep = 100; keep >= 0; keep -= 5) {
    const mixed = `#${[1, 3, 5]
      .map((i) => Math.round((channel(accent, i) * keep + channel(ink.text, i) * (100 - keep)) / 100).toString(16).padStart(2, "0"))
      .join("")}`;
    if (ink.surfaces.every((s) => contrastRatio(mixed, s) >= 4.5)) return mixed;
  }
  return ink.text;
}

/**
 * The CSS custom properties a page sets for an accent: the accent, the
 * text on it, and the accent as text in each theme (tokens.css picks the
 * one of the current theme).
 * @param {string} accent `#rrggbb`
 * @returns {Record<string, string>}
 */
export function accentProperties(accent) {
  return {
    "--ox-accent": accent,
    "--ox-on-accent": onAccent(accent),
    "--ox-accent-text-dark": accentText(accent, "dark"),
    "--ox-accent-text-light": accentText(accent, "light"),
  };
}

/**
 * The letter of a tile without an icon: the first letter or digit of the
 * title, else of the host, else "?". Never half of an emoji or a markup
 * sign (`charAt(0)` gave a lone surrogate for "🦊 Fox" and "<" for a title
 * such as "<b>Shop</b>").
 * @param {unknown} title
 * @param {unknown} host
 * @returns {string}
 */
export function tileInitial(title, host) {
  for (const text of [title, host]) {
    const m = String(text ?? "").match(/[\p{L}\p{N}]/u);
    if (m) return m[0].toLocaleUpperCase();
  }
  return "?";
}

/**
 * Top-sites tiles: http(s) only, de-duplicated by host, at most `limit`.
 * @param {Array<{ url?: string, title?: string, favicon?: string, folder?: string }>} sites
 * @param {number} [limit]
 * @returns {Array<{ url: string, title: string, host: string, favicon: string | null }>}
 */
export function tiles(sites, limit = 8) {
  const seen = new Set();
  const out = [];
  for (const site of Array.isArray(sites) ? sites : []) {
    let url;
    try {
      url = new URL(String(site?.url ?? ""));
    } catch {
      continue;
    }
    if (!/^https?:$/.test(url.protocol) || seen.has(url.host)) continue;
    seen.add(url.host);
    const host = url.host.replace(/^www\./, "");
    // Only an icon Firefox already holds (a data: image): an address would
    // make the start page contact each site; without one, a letter.
    const favicon = typeof site.favicon === "string" && /^data:image\/(?:png|x-icon|vnd\.microsoft\.icon|gif|jpeg|webp|svg\+xml)[;,]/.test(site.favicon) ? site.favicon : null;
    const folder = cleanFolder(site.folder);
    out.push({ url: url.href, title: String(site.title || host).slice(0, 60), host, favicon, ...(folder ? { folder } : {}) });
    if (out.length >= limit) break;
  }
  return out;
}

/** `storage.local` keys of the start page. */
/**
 * The keyboard-shortcuts sheet of the start page: groups of `[keys, label]`
 * rows. Engine shortcuts use Ctrl; {@link shortcutKeys} swaps in ⌘ on macOS.
 */
export const KEY_SHEET = Object.freeze({
  fr: [
    {
      title: "Onglets et fenêtres",
      rows: [
        ["Ctrl+T", "Nouvel onglet"],
        ["Ctrl+Maj+T", "Rouvrir l'onglet fermé"],
        ["Ctrl+W", "Fermer l'onglet"],
        ["Ctrl+Tab", "Onglet suivant"],
        ["Ctrl+Maj+P", "Fenêtre privée"],
        ["Alt+Maj+D", "Dupliquer l'onglet"],
        ["Ctrl+M", "Couper le son de l'onglet"],
        ["% + mots", "Chercher dans les onglets ouverts (barre d'adresse)"],
        ["Maj+Échap", "Gestionnaire de tâches"],
      ],
    },
    {
      title: "Navigation",
      rows: [
        ["Ctrl+L", "Barre d'adresse"],
        ["Ctrl+F", "Rechercher dans la page"],
        ["Ctrl+D", "Ajouter aux favoris"],
        ["Ctrl+H", "Historique"],
        ["Ctrl++", "Zoom (mémorisé par site)"],
        ["Ctrl+Maj+S", "Capture d'écran"],
        ["F9", "Mode lecture"],
        ["F11", "Plein écran"],
        ["Ctrl+Maj+]", "Picture-in-Picture"],
      ],
    },
    {
      title: "Recherche rapide (page de démarrage)",
      rows: [
        ["!w", "Wikipédia — ex. « !w Guadeloupe »"],
        ["!yt", "YouTube"],
        ["!gh", "GitHub"],
        ["!m", "Carte OpenStreetMap"],
        ["!mdn", "Documentation web MDN"],
        ["!so · !code · !crates · !npm · !pypi · !hn", "Stack Overflow, code source, paquets, Hacker News"],
        ["!wb · !ia · !marg · !onion", "Archives du web, petit web, index des sites .onion"],
        ["!caniuse · !osv · !learn · !winget", "Compatibilité web, failles des paquets, Microsoft Learn, winget"],
        ["!we · !g · !ddg · !rs", "Wikipedia (anglais), Google, DuckDuckGo, docs.rs"],
        ["!b · !br · !sp · !q · !eco · !moj", "Bing, Brave Search, Startpage, Qwant, Ecosia, Mojeek"],
        ["!img · !news · !maps · !wikt · !tr · !r · !imdb", "Images, actualités, Google Maps, Wiktionnaire, traduction DeepL, Reddit, films"],
        ["!all", "Recherche OxideFox : web, Wikipédia, MDN, Stack Overflow, GitHub, Hacker News et npm à la fois, en une liste sans doublons (aussi dans la barre d'adresse)"],
        ["@gh, @mdn, @std, @osv… (barre d'adresse et ici)", "36 moteurs par mot-clé — liste complète dans l'aide"],
      ],
    },
    {
      title: "OxideFox",
      rows: [
        ["Alt+K", "Barre de commandes"],
        ["Alt+Maj+H", "Panneau OxideFox"],
        ["Alt+Clic", "Voler un élément"],
        ["Alt+X", "Audit accessibilité"],
        ["Alt+Maj+Z", "Mode zen"],
        ["Ctrl+,", "Réglages OxideFox"],
        ["F1", "Aide d'OxideFox"],
        ["?", "Cette aide"],
      ],
    },
  ],
  en: [
    {
      title: "Tabs and windows",
      rows: [
        ["Ctrl+T", "New tab"],
        ["Ctrl+Shift+T", "Reopen closed tab"],
        ["Ctrl+W", "Close tab"],
        ["Ctrl+Tab", "Next tab"],
        ["Ctrl+Shift+P", "Private window"],
        ["Alt+Shift+D", "Duplicate the tab"],
        ["Ctrl+M", "Mute the tab"],
        ["% + words", "Search the open tabs (address bar)"],
        ["Shift+Esc", "Task manager"],
      ],
    },
    {
      title: "Browsing",
      rows: [
        ["Ctrl+L", "Address bar"],
        ["Ctrl+F", "Find in page"],
        ["Ctrl+D", "Bookmark this page"],
        ["Ctrl+H", "History"],
        ["Ctrl++", "Zoom (remembered per site)"],
        ["Ctrl+Shift+S", "Screenshot"],
        ["F9", "Reader view"],
        ["F11", "Full screen"],
        ["Ctrl+Shift+]", "Picture-in-Picture"],
      ],
    },
    {
      title: "Quick search (start page)",
      rows: [
        ["!we", "Wikipedia — e.g. “!we Guadeloupe”"],
        ["!yt", "YouTube"],
        ["!gh", "GitHub"],
        ["!m", "OpenStreetMap map"],
        ["!mdn", "MDN web docs"],
        ["!so · !code · !crates · !npm · !pypi · !hn", "Stack Overflow, source code, packages, Hacker News"],
        ["!wb · !ia · !marg · !onion", "Web archives, the small web, the .onion index"],
        ["!caniuse · !osv · !learn · !winget", "Web compatibility, package vulnerabilities, Microsoft Learn, winget"],
        ["!w · !g · !ddg · !rs", "Wikipedia (French), Google, DuckDuckGo, docs.rs"],
        ["!b · !br · !sp · !q · !eco · !moj", "Bing, Brave Search, Startpage, Qwant, Ecosia, Mojeek"],
        ["!img · !news · !maps · !wikt · !tr · !r · !imdb", "Images, news, Google Maps, Wiktionary (French), DeepL translation, Reddit, films"],
        ["!all", "OxideFox Search: the web, Wikipedia, MDN, Stack Overflow, GitHub, Hacker News and npm at once, in one list without duplicates (in the address bar too)"],
        ["@gh, @mdn, @std, @osv… (address bar and here)", "36 keyword engines — full list in the help"],
      ],
    },
    {
      title: "OxideFox",
      rows: [
        ["Alt+K", "Command bar"],
        ["Alt+Shift+H", "OxideFox panel"],
        ["Alt+Click", "Steal an element"],
        ["Alt+X", "Accessibility audit"],
        ["Alt+Shift+Z", "Zen mode"],
        ["Ctrl+,", "OxideFox settings"],
        ["F1", "OxideFox help"],
        ["?", "This help"],
      ],
    },
  ],
});

/**
 * Split a shortcut into its keys for display, with ⌘ instead of Ctrl on
 * macOS (Alt stays: Firefox maps it to ⌥).
 * @param {string} combo e.g. `"Ctrl+Maj+T"`
 * @param {boolean} [mac]
 * @returns {string[]}
 */
export function shortcutKeys(combo, mac = false) {
  return combo
    .split(/\+(?=\S)/)
    .map((key) => key.trim())
    .filter(Boolean)
    .map((key) => (mac && key === "Ctrl" ? "⌘" : key));
}

/**
 * Whether a key press should open the shortcuts sheet: a bare "?" outside
 * of text fields.
 * @param {{key: string, ctrlKey?: boolean, metaKey?: boolean, altKey?: boolean}} event
 * @param {Element|null} target
 */
export function opensKeySheet(event, target) {
  if (event.key !== "?" || event.ctrlKey || event.metaKey || event.altKey) return false;
  const tag = target?.tagName ?? "";
  return !(tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || /** @type {HTMLElement} */ (target)?.isContentEditable);
}

/** `storage.local` keys of the start page. */
export const START_KEYS = Object.freeze({
  pins: "oxidefox:start:pins",
  hidden: "oxidefox:start:hidden",
  look: "oxidefox:start:look",
  notes: "oxidefox:start:notes",
  searches: "oxidefox:start:searches",
});

/** Searches remembered for the start page's search box suggestions. */
export const MAX_SEARCHES = 20;

/**
 * Add `query` to the remembered searches: newest first, no duplicates
 * (whatever the case), at most {@link MAX_SEARCHES}, blanks ignored.
 * @param {unknown} list
 * @param {string} query
 * @returns {string[]}
 */
export function rememberSearch(list, query) {
  const q = String(query ?? "").trim().slice(0, 200);
  const old = Array.isArray(list) ? list.filter((x) => typeof x === "string" && x.trim()) : [];
  if (!q) return old.slice(0, MAX_SEARCHES);
  const key = q.toLowerCase();
  return [q, ...old.filter((x) => x.toLowerCase() !== key)].slice(0, MAX_SEARCHES);
}

/** Suggestions shown under the start page's search box as you type. */
export const MAX_SUGGESTIONS = 8;

/**
 * Suggestions for what is typed in the search box, all from this computer
 * (nothing is sent to a search engine): the remembered searches that
 * contain it, then matching open tabs, bookmarks and history (as their
 * address, labelled with their title). No duplicates, at most
 * {@link MAX_SUGGESTIONS}; nothing for a `!` shortcut or under 2 letters.
 * @param {string} query
 * @param {string[]} searches remembered searches (empty when not remembered)
 * @param {{ title: string, url: string }[]} results local search results, best first
 * @returns {{ value: string, label: string }[]}
 */
export function searchSuggestions(query, searches, results) {
  const q = String(query ?? "").trim();
  if (q.length < 2 || q.startsWith("!")) return [];
  const key = q.toLowerCase();
  const out = [];
  const seen = new Set([key]);
  const add = (value, label) => {
    const k = value.toLowerCase();
    if (!value || seen.has(k) || out.length >= MAX_SUGGESTIONS) return;
    seen.add(k);
    out.push({ value, label });
  };
  for (const s of searches ?? []) if (typeof s === "string" && s.toLowerCase().includes(key)) add(s, s);
  for (const r of results ?? []) {
    const url = String(r?.url ?? "");
    if (/^https?:\/\//i.test(url)) add(url, String(r?.title || url).slice(0, 120));
  }
  return out;
}

/** Longest start-page note kept, in characters. */
export const MAX_NOTE_CHARS = 5000;

/**
 * A storable note: a string, without trailing blanks, bounded.
 * @param {unknown} text
 * @returns {string}
 */
export function cleanNote(text) {
  return typeof text === "string" ? text.replace(/\s+$/, "").slice(0, MAX_NOTE_CHARS) : "";
}

/** Most pinned sites kept. */
export const MAX_PINS = 24;

/** Longest folder name of a pinned site. */
export const MAX_FOLDER_CHARS = 24;

/**
 * A folder name as stored: trimmed, single spaces, at most
 * {@link MAX_FOLDER_CHARS} characters; `""` for none.
 * @param {unknown} name
 * @returns {string}
 */
export function cleanFolder(name) {
  return typeof name === "string" ? name.replace(/\s+/g, " ").trim().slice(0, MAX_FOLDER_CHARS) : "";
}

/**
 * Put the pin for `url` in `folder` (`""` takes it out of any folder).
 * @param {Array<{url: string, title: string, folder?: string}>} pins
 * @param {string} url
 * @param {string} folder
 */
export function setPinFolder(pins, url, folder) {
  const name = cleanFolder(folder);
  return (Array.isArray(pins) ? pins : []).map((p) => {
    if (p.url !== url) return p;
    const { folder: _old, ...rest } = p;
    return name ? { ...rest, folder: name } : rest;
  });
}

/**
 * Group the tiles of pinned sites by folder: a folder takes the place of its
 * first site and holds every site filed in it; other tiles stay as they are.
 * @template {{ pinned?: boolean, folder?: string }} T
 * @param {T[]} list
 * @returns {Array<T | { folder: string, tiles: T[] }>}
 */
export function groupTiles(list) {
  const out = [];
  const folders = new Map();
  for (const tile of Array.isArray(list) ? list : []) {
    const name = tile.pinned ? cleanFolder(tile.folder) : "";
    if (!name) {
      out.push(tile);
      continue;
    }
    let group = folders.get(name.toLowerCase());
    if (!group) {
      group = { folder: name, tiles: [] };
      folders.set(name.toLowerCase(), group);
      out.push(group);
    }
    group.tiles.push(tile);
  }
  return out;
}

/** The `format` of an exported start-page layout file. */
export const LAYOUT_FORMAT = "oxidefox-start-layout";

/**
 * The start-page layout as a file another profile or PC can import: pinned
 * sites (with their folders), hidden sites and the look (background,
 * sections, tile size). Notes and searches are personal and stay out.
 * @param {{ pins?: unknown, hidden?: unknown, look?: unknown }} state
 * @param {Date} [now]
 */
export function layoutFile(state, now = new Date()) {
  const layout = readLayoutObject({ format: LAYOUT_FORMAT, version: 1, ...state });
  return { format: LAYOUT_FORMAT, version: 1, exported: now.toISOString(), ...(layout.ok ? layout.layout : { pins: [], hidden: [], look: normalizeLook(null) }) };
}

/**
 * Read an exported layout (the text of the file). Every part is checked:
 * pins must be web addresses, hidden entries host names, the look is
 * normalised; anything else is dropped.
 * @param {string} text
 * @returns {{ ok: true, layout: { pins: Array<{url: string, title: string, folder?: string}>, hidden: string[], look: ReturnType<typeof normalizeLook> } } | { ok: false, reason: string }}
 */
export function readLayout(text) {
  let raw;
  try {
    raw = JSON.parse(String(text ?? ""));
  } catch {
    return { ok: false, reason: "not a JSON file" };
  }
  return readLayoutObject(raw);
}

/**
 * @param {any} raw the parsed file
 * @returns {{ ok: true, layout: { pins: Array<{url: string, title: string, folder?: string}>, hidden: string[], look: ReturnType<typeof normalizeLook> } } | { ok: false, reason: string }}
 */
function readLayoutObject(raw) {
  if (!raw || typeof raw !== "object" || raw.format !== LAYOUT_FORMAT) return { ok: false, reason: "not an OxideFox start-page layout" };
  if (raw.version !== 1) return { ok: false, reason: `layout version ${raw.version} is not supported` };
  let pins = [];
  for (const p of Array.isArray(raw.pins) ? raw.pins : []) {
    const pin = makePin(p?.url, p?.title);
    if (!pin) continue;
    const folder = cleanFolder(p?.folder);
    pins = addPin(pins, folder ? { ...pin, folder } : pin);
  }
  const hidden = [...new Set((Array.isArray(raw.hidden) ? raw.hidden : []).filter((h) => typeof h === "string" && /^[a-z0-9.-]+(:\d+)?$/i.test(h)))].slice(-200);
  return { ok: true, layout: { pins, hidden, look: normalizeLook(raw.look) } };
}

/**
 * A pin from what the user typed: `example.org` → `https://example.org/`.
 * @param {string} input
 * @param {string} [title]
 * @returns {{ url: string, title: string } | null}
 */
export function makePin(input, title = "") {
  let text = String(input ?? "").trim();
  if (!text || /\s/.test(text)) return null;
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || !url.hostname.includes(".") && url.hostname !== "localhost") return null;
  const name = String(title ?? "").trim() || url.hostname.replace(/^www\./, "");
  return { url: url.href, title: name.slice(0, 60) };
}

/**
 * The tiles to show: pinned sites first, then the most visited ones that
 * are neither pinned nor hidden.
 * @param {Array<{url: string, title?: string}>} pins
 * @param {Array<{url: string, title?: string, favicon?: string}>} top
 * @param {string[]} hidden  hosts the user removed
 * @param {number} [limit]
 * @returns {Array<{url: string, title: string, host: string, favicon: string | null, pinned: boolean}>}
 */
export function mergeTiles(pins, top, hidden = [], limit = 8) {
  const pinned = tiles(pins, MAX_PINS).map((t) => ({ ...t, pinned: true }));
  const taken = new Set(pinned.map((t) => t.host));
  const hide = new Set((Array.isArray(hidden) ? hidden : []).map(String));
  const rest = tiles(top, 24)
    .filter((t) => !taken.has(t.host) && !hide.has(t.host))
    .map((t) => ({ ...t, pinned: false }));
  return [...pinned, ...rest].slice(0, Math.max(limit, pinned.length));
}

/**
 * Add `pin` (replacing a pin for the same host), newest last, bounded.
 * @param {Array<{url: string, title: string, folder?: string}>} pins
 * @param {{url: string, title: string, folder?: string}} pin
 */
export function addPin(pins, pin) {
  const host = (u) => {
    try {
      return new URL(u).host.replace(/^www\./, "");
    } catch {
      return "";
    }
  };
  const list = (Array.isArray(pins) ? pins : []).filter((p) => host(p.url) !== host(pin.url));
  return [...list, pin].slice(-MAX_PINS);
}

/**
 * Move the pin for `url` to position `to` (clamped); other pins keep their
 * order. Unknown URLs leave the list unchanged.
 * @param {Array<{url: string, title: string}>} pins
 * @param {string} url
 * @param {number} to
 */
export function movePin(pins, url, to) {
  const list = Array.isArray(pins) ? [...pins] : [];
  const from = list.findIndex((p) => p.url === url);
  if (from < 0) return list;
  const [pin] = list.splice(from, 1);
  const at = Math.max(0, Math.min(list.length, Math.trunc(Number(to) || 0)));
  list.splice(at, 0, pin);
  return list;
}

/**
 * Start-page backgrounds. `accent` (shown as "Space") is the default: the
 * soft gradient generated from the user's accent (`--ox-space-bg` in
 * tokens.css);
 * `image` is the user's own photo (a data URL kept in storage.local).
 */
export const BACKGROUNDS = Object.freeze({
  accent: "",
  none: "none",
  aurora: "radial-gradient(900px 520px at 15% 0%, #1fd1a255, transparent 70%), radial-gradient(800px 600px at 90% 20%, #7c3aed55, transparent 70%), linear-gradient(160deg, #04131a, #0b1026)",
  sunset: "radial-gradient(1000px 600px at 80% 110%, #ff7a1866, transparent 70%), linear-gradient(170deg, #1d0b2e, #4a1442 55%, #b8433a)",
  ocean: "radial-gradient(900px 500px at 50% -10%, #38bdf855, transparent 70%), linear-gradient(180deg, #031525, #0a3a5c)",
  forest: "radial-gradient(900px 500px at 30% -10%, #84cc1640, transparent 70%), linear-gradient(170deg, #06140c, #12301f)",
  ember: "radial-gradient(800px 520px at 50% 120%, #ff4f0070, transparent 70%), linear-gradient(180deg, #0c0a09, #1c1210)",
  oxide: 'url("/wallpapers/oxide.jpg") center / cover no-repeat fixed',
  bloom: 'url("/wallpapers/bloom.jpg") center / cover no-repeat fixed',
  dune: 'url("/wallpapers/dune.jpg") center / cover no-repeat fixed',
  image: "",
});

/**
 * OxideFox's own wallpapers (`browser-ui/wallpapers/`, 1920×1080, also
 * usable on the desktop): their small picture for the Customize panel, so
 * opening the start page never loads the full images it does not show.
 */
export const WALLPAPER_THUMBS = Object.freeze({
  oxide: 'url("/wallpapers/oxide-thumb.jpg") center / cover',
  bloom: 'url("/wallpapers/bloom-thumb.jpg") center / cover',
  dune: 'url("/wallpapers/dune-thumb.jpg") center / cover',
});

/** Light backgrounds: the page switches to the light theme on them. */
export const LIGHT_BACKGROUNDS = Object.freeze(["dune"]);

/**
 * The theme a start page shows: the light theme on a light wallpaper,
 * whatever the setting or the clock says.
 * @param {string} background the look's background
 * @param {"light" | "dark"} theme the theme otherwise
 * @returns {"light" | "dark"}
 */
export function themeOn(background, theme) {
  return LIGHT_BACKGROUNDS.includes(background) ? "light" : theme;
}

/** Start-page sections that can be reordered (Customize), top to bottom. */
export const SECTION_ORDER = Object.freeze(["sites", "recent", "notes", "tools"]);

/**
 * A stored section order, cleaned: known ids once each, in the stored
 * order, then the missing ones in the default order.
 * @param {unknown} raw
 * @returns {string[]}
 */
export function normalizeOrder(raw) {
  const kept = [];
  for (const id of Array.isArray(raw) ? raw : []) if (SECTION_ORDER.includes(id) && !kept.includes(id)) kept.push(id);
  return [...kept, ...SECTION_ORDER.filter((id) => !kept.includes(id))];
}

/**
 * The order with section `id` moved one place up (`-1`) or down (`+1`);
 * unchanged at either end or for an unknown id.
 * @param {unknown} order
 * @param {string} id
 * @param {number} delta
 * @returns {string[]}
 */
export function moveSection(order, id, delta) {
  const list = normalizeOrder(order);
  const at = list.indexOf(id);
  const to = at + Math.sign(delta);
  if (at < 0 || to < 0 || to >= list.length) return list;
  [list[at], list[to]] = [list[to], list[at]];
  return list;
}

/**
 * @typedef {{ background: string, image: string, blur: boolean, dim: boolean, showClock: boolean, showSites: boolean, showTools: boolean, showRecent: boolean, showNotes: boolean, searchHistory: boolean, tileSize: string, siteList: boolean, themeByHour: boolean, order: readonly string[] }} StartLook
 */

/**
 * Defaults of the start-page look.
 * @type {Readonly<StartLook>}
 */
export const LOOK_DEFAULTS = Object.freeze({
  background: "accent",
  image: "",
  blur: false,
  dim: true,
  showClock: true,
  showSites: true,
  showTools: true,
  showRecent: true,
  showNotes: false,
  searchHistory: true,
  tileSize: "medium",
  siteList: false,
  themeByHour: false,
  order: SECTION_ORDER,
});

/**
 * The theme for an hour of the day when the start page follows the clock:
 * light from 7:00 to 18:59, dark the rest of the time.
 * @param {number} hour 0–23
 * @returns {"light" | "dark"}
 */
export function themeAt(hour) {
  return hour >= 7 && hour < 19 ? "light" : "dark";
}

/** Site tile sizes of the start page (Customize). */
export const TILE_SIZES = Object.freeze(["small", "medium", "large"]);

/** Largest stored photo (data URL length, about 3 MB of JPEG). */
export const MAX_IMAGE_CHARS = 4_000_000;

/**
 * Validate a stored start-page look; unknown or broken values fall back to
 * the defaults. A photo background without a usable image becomes `accent`.
 * @param {unknown} raw
 * @returns {typeof LOOK_DEFAULTS}
 */
export function normalizeLook(raw) {
  /** @type {Record<string, any>} */
  const r = raw && typeof raw === "object" ? raw : {};
  const bool = (key) => (typeof r[key] === "boolean" ? r[key] : LOOK_DEFAULTS[key]);
  const image =
    typeof r.image === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(r.image) && r.image.length <= MAX_IMAGE_CHARS
      ? r.image
      : "";
  let background = Object.hasOwn(BACKGROUNDS, r.background) ? r.background : LOOK_DEFAULTS.background;
  if (background === "image" && !image) background = LOOK_DEFAULTS.background;
  return {
    background,
    image,
    blur: bool("blur"),
    dim: bool("dim"),
    showClock: bool("showClock"),
    showSites: bool("showSites"),
    showTools: bool("showTools"),
    showRecent: bool("showRecent"),
    showNotes: bool("showNotes"),
    searchHistory: bool("searchHistory"),
    tileSize: TILE_SIZES.includes(r.tileSize) ? r.tileSize : LOOK_DEFAULTS.tileSize,
    siteList: bool("siteList"),
    themeByHour: bool("themeByHour"),
    order: normalizeOrder(r.order),
  };
}

/**
 * The CSS `background` for a look: `""` keeps the stylesheet's accent glow.
 * @param {typeof LOOK_DEFAULTS} look  a normalized look
 */
export function backgroundCss(look) {
  if (look.background === "image") {
    const shade = look.dim ? "linear-gradient(#0000004d, #00000080), " : "";
    return `${shade}url("${look.image}") center / cover no-repeat fixed`;
  }
  return BACKGROUNDS[look.background] ?? "";
}

/**
 * Size to scale a `width` × `height` photo down to, so that its longest side
 * is at most `max` pixels (never scaled up).
 * @param {number} width
 * @param {number} height
 * @param {number} [max]
 */
export function fitWithin(width, height, max = 1920) {
  const scale = Math.min(1, max / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * The profiles the start page offers to switch to: every other one, the
 * main profile (`"default"`) included when on an extra profile.
 * @param {unknown} reply `browser.users.get`
 * @returns {string[]} names (`"default"`: the main profile)
 */
export function profileChoices(reply) {
  const r = /** @type {{ users?: unknown, current?: unknown }} */ (reply ?? {});
  const users = Array.isArray(r.users) ? r.users.filter((u) => typeof u === "string" && u) : [];
  const current = typeof r.current === "string" && r.current ? r.current : null;
  const others = users.filter((u) => u.toLowerCase() !== current?.toLowerCase());
  return current ? ["default", ...others] : others;
}

/** One OxideFox tip per day, in both languages (same order). */
export const TIPS = Object.freeze({
  fr: Object.freeze([
    "Alt+K ouvre la barre de commandes : tapez « dup » pour dupliquer l'onglet.",
    "Tapez « !w paris » dans la recherche pour chercher directement sur Wikipédia.",
    "Tapez « !all » après vos mots : la Recherche OxideFox interroge plusieurs sources à la fois et fusionne les résultats sans doublons.",
    "Alt+Clic sur un élément d'une page copie son HTML et son CSS (voleur d'éléments).",
    "Réglages > Mémoire et performances : la mise en veille des onglets libère la mémoire des onglets inactifs.",
    "Glissez un site épinglé pour changer sa place ; le × le retire.",
    "« oxidefox-cli doctor --fix » répare la plupart des problèmes de démarrage.",
    "Réglages > Système : un profil « Travail » garde ses favoris et cookies à part.",
    "Ctrl+Maj+T rouvre le dernier onglet fermé ; la liste est aussi ici, plus bas.",
    "Le bouton ⚙ en bas à droite change le fond et les sections de cette page.",
    "Alt+X lance l'audit anti-slop de la page : contrastes, tailles, textes vides.",
  ]),
  en: Object.freeze([
    "Alt+K opens the command bar: type \"dup\" to duplicate the tab.",
    "Type \"!w paris\" in the search box to search Wikipedia directly.",
    "Type \"!all\" after your words: OxideFox Search asks several sources at once and merges the results without duplicates.",
    "Alt+Click an element on a page to copy its HTML and CSS (element stealer).",
    "Settings > Memory and performance: tab sleep frees the memory of idle tabs.",
    "Drag a pinned site to move it; its × removes it.",
    "\"oxidefox-cli doctor --fix\" repairs most start-up problems.",
    "Settings > System: a \"Work\" profile keeps its bookmarks and cookies apart.",
    "Ctrl+Shift+T reopens the last closed tab; the list is also here, below.",
    "The ⚙ button at the bottom right changes this page's background and sections.",
    "Alt+X runs the page's anti-slop audit: contrast, sizes, empty texts.",
  ]),
});

/**
 * The tip of the day: the same all day, the next one tomorrow.
 * @param {"fr" | "en"} lang
 * @param {Date} [now]
 */
export function tipOfTheDay(lang, now = new Date()) {
  const list = TIPS[lang] ?? TIPS.en;
  const day = Math.floor((now.getTime() - now.getTimezoneOffset() * 60000) / 86400000);
  return list[((day % list.length) + list.length) % list.length];
}

/**
 * The last finished downloads worth showing, from `downloads.search()`:
 * complete ones, newest first, at most `limit`.
 * @param {unknown} items
 * @param {number} [limit]
 * @returns {{ id: number, name: string, host: string, exists: boolean }[]}
 */
export function recentDownloads(items, limit = 3) {
  if (!Array.isArray(items)) return [];
  return items
    .filter((d) => d && d.state === "complete" && typeof d.filename === "string" && Number.isInteger(d.id))
    .sort((a, b) => String(b.endTime ?? b.startTime ?? "").localeCompare(String(a.endTime ?? a.startTime ?? "")))
    .slice(0, limit)
    .map((d) => {
      let host = "";
      try {
        host = new URL(String(d.url ?? "")).hostname.replace(/^www\./, "");
      } catch {
        host = "";
      }
      return { id: d.id, name: d.filename.split(/[\\/]/).pop() || d.filename, host, exists: d.exists !== false };
    });
}

/**
 * Recently closed tabs and windows worth offering, from
 * `browser.sessions.getRecentlyClosed()`: web pages only (http/https), most
 * recent first, at most `limit`.
 * @param {unknown} sessions
 * @param {number} [limit]
 * @returns {{ sessionId: string, kind: "tab" | "window", title: string, host: string, count: number }[]}
 */
export function recentClosed(sessions, limit = 5) {
  if (!Array.isArray(sessions)) return [];
  const web = (url) => {
    try {
      const u = new URL(String(url ?? ""));
      return u.protocol === "https:" || u.protocol === "http:" ? u : null;
    } catch {
      return null;
    }
  };
  /** @type {{ sessionId: string, kind: "tab" | "window", title: string, host: string, count: number }[]} */
  const out = [];
  for (const entry of sessions) {
    if (out.length >= limit) break;
    if (entry?.tab?.sessionId) {
      const url = web(entry.tab.url);
      if (!url) continue;
      const host = url.hostname.replace(/^www\./, "");
      out.push({ sessionId: String(entry.tab.sessionId), kind: "tab", title: String(entry.tab.title || host), host, count: 1 });
    } else if (entry?.window?.sessionId) {
      const tabs = (Array.isArray(entry.window.tabs) ? entry.window.tabs : []).filter((t) => web(t?.url));
      if (tabs.length === 0) continue;
      const host = web(tabs[0].url).hostname.replace(/^www\./, "");
      out.push({ sessionId: String(entry.window.sessionId), kind: "window", title: String(tabs[0].title || host), host, count: tabs.length });
    }
  }
  return out;
}
