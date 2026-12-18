// @ts-check
/**
 * settings-model.mjs — pure logic for the OxideFox settings page
 * (`pages/settings.html`): field descriptions from the daemon's
 * `browser.config.get` snapshot, labels in French and English, and the
 * change set to send to `browser.config.set`.
 */

import { weakenedKeys } from "./protection-model.mjs";

export { weakenedKeys };

/** Select value that reveals a free-text field (custom search URL). */
export const CUSTOM = "__custom";

/** Where OxideFox releases are published. */
export const RELEASES = "https://github.com/Pineapple-Dev-s/oxidefox/releases";

/**
 * The release-notes page of a tag, or the releases list for anything that
 * does not look like a tag.
 * @param {unknown} tag e.g. `"v0.5.0-preview.1"`
 * @returns {string}
 */
export function releasePage(tag) {
  return typeof tag === "string" && /^v\d+\.\d+\.\d+[\w.-]*$/.test(tag) ? `${RELEASES}/tag/${tag}` : RELEASES;
}

/**
 * The "About OxideFox" line of the settings: release, engine, HUD and API
 * versions, with what is unknown left out.
 * @param {{ info?: Record<string, any> | null, health?: Record<string, any> | null, hud?: string, ublock?: string }} parts
 * @returns {string}
 */
export function aboutLine({ info = null, health = null, hud = "", ublock = "" } = {}) {
  const parts = [];
  if (info?.version) parts.push(`OxideFox ${info.version}`);
  if (info?.engineVersion) parts.push(`Gecko ${info.engineVersion}${info.bundled ? "" : " (Firefox)"}`);
  if (hud) parts.push(`HUD ${hud}`);
  if (ublock) parts.push(`uBlock Origin ${ublock}`);
  if (health?.api_version) parts.push(`API ${health.api_version}`);
  parts.push("MPL-2.0");
  return parts.join(" · ");
}

/** Days after which the engine may miss security fixes (a Firefox cycle). */
export const ENGINE_STALE_DAYS = 28;

/**
 * A warning when the engine is older than a Firefox release cycle, or "".
 * @param {{ engineAgeDays?: number | null, bundled?: boolean } | null} info `browser.info`
 * @param {"fr" | "en"} lang
 * @returns {string}
 */
export function engineAgeWarning(info, lang) {
  const days = info?.engineAgeDays;
  if (typeof days !== "number" || !(days > ENGINE_STALE_DAYS)) return "";
  const fix = info?.bundled ? (lang === "fr" ? "cherchez une mise à jour ci-dessus" : "check for an update above") : lang === "fr" ? "mettez Firefox à jour" : "update Firefox";
  return lang === "fr"
    ? `Le moteur Gecko a ${days} jours : il lui manque peut-être des correctifs de sécurité (${fix}).`
    : `The Gecko engine is ${days} days old: it may miss security fixes (${fix}).`;
}

/**
 * A warning when the ad blocker is on in the settings but uBlock Origin is
 * not running: removed (it comes back at the next start), or turned off —
 * by hand, or by OxideFox because its Mozilla signature was missing.
 * @param {{ adblock?: boolean, blocker?: string } | null} config
 * @param {{ enabled?: boolean } | null | undefined} addon `management.get` of uBlock Origin, null when absent
 * @param {"fr" | "en"} lang
 * @returns {string} the warning, or "" when there is nothing to say
 */
export function blockerMissingWarning(config, addon, lang) {
  if (config?.adblock === false || addon === undefined) return "";
  const fr = lang === "fr";
  const name = config?.blocker === "lite" ? "uBlock Origin Lite" : "uBlock Origin";
  if (!addon) {
    return fr
      ? `${name} n'est pas installé : publicités et pisteurs ne sont pas bloqués. Il revient au prochain démarrage d'OxideFox (connexion nécessaire).`
      : `${name} is not installed: ads and trackers are not blocked. It comes back at OxideFox's next start (needs a connection).`;
  }
  if (addon.enabled === false) {
    return fr
      ? `${name} est désactivé : publicités et pisteurs ne sont pas bloqués. Réactivez-le dans Modules complémentaires (s'il y reste désactivé, sa signature Mozilla manque : réinstallez-le).`
      : `${name} is turned off: ads and trackers are not blocked. Turn it back on in Add-ons (if it stays off, its Mozilla signature is missing: reinstall it).`;
  }
  return "";
}

/**
 * The add-on id of the content blocker a configuration installs.
 * @param {{ blocker?: string } | null | undefined} config
 * @returns {string}
 */
export function blockerAddonId(config) {
  return config?.blocker === "lite" ? "uBOLiteRedux@raymondhill.net" : "uBlock0@raymondhill.net";
}

/**
 * The "Memory in use" line: browser total and processes, plus the daemon.
 * @param {{ running?: boolean, processes?: number, bytes?: number, measure?: string } | null} usage `browser.memory`
 * @param {{ memory_mb?: number } | null} health `health.status`
 * @param {"fr" | "en"} lang
 */
export function memoryLine(usage, health, lang) {
  const fr = lang === "fr";
  const parts = [];
  if (usage?.running && Number.isFinite(usage.bytes)) {
    const n = usage.processes ?? 0;
    const what = usage.measure === "working set" ? (fr ? "mémoire de travail" : "working set") : usage.measure;
    parts.push(`${humanSize(usage.bytes, lang)} · ${n} ${fr ? "processus" : n === 1 ? "process" : "processes"}${what ? ` (${what})` : ""}`);
  } else {
    parts.push(fr ? "mesure indisponible" : "not measurable");
  }
  if (Number.isFinite(health?.memory_mb)) parts.push(`${fr ? "démon" : "daemon"} ${health.memory_mb} ${fr ? "Mo" : "MB"}`);
  return parts.join(" · ");
}

/**
 * A plain-text report to paste into a bug report: versions, engine, state
 * flags, settings warnings and the settings that differ from the defaults
 * (only their names: values may be personal).
 * @param {{ info?: Record<string, any> | null, snapshot?: Record<string, any> | null, update?: Record<string, any> | null, hud?: string, userAgent?: string, now?: Date }} parts
 * @returns {string}
 */
export function diagnosticReport({ info = null, snapshot = null, update = null, hud = "", userAgent = "", now = new Date() } = {}) {
  const yes = (b) => (b ? "yes" : "no");
  const lines = [
    "OxideFox diagnostic",
    `date: ${now.toISOString()}`,
    `release: ${info?.version ?? "?"} · HUD ${hud || "?"}`,
    `engine: ${info?.bundled ? "bundled" : "system"} · ${userAgent || "?"}`,
    `safe mode: ${yes(info?.safeMode)} · restart pending: ${yes(info?.restartNeeded)}`,
  ];
  if (update) lines.push(`update: ${update.state ?? "?"}${update.pending ? ` (${update.pending} ready)` : ""}`);
  const warnings = Array.isArray(snapshot?.warnings) ? snapshot.warnings : [];
  lines.push(`settings warnings: ${warnings.length === 0 ? "none" : ""}`);
  for (const w of warnings) lines.push(`  - ${w}`);
  const prefs = snapshot?.config?.prefs;
  if (prefs && typeof prefs === "object") lines.push(`extra prefs: ${Object.keys(prefs).length}`);
  return `${lines.join("\n")}\n`;
}

/**
 * The settings line for a `browser.network.check` result, in `lang`.
 * @param {{ ok?: boolean, verdict?: string, targets?: { host: string, state: string, ms?: number | null }[] } | null} result
 * @param {"fr" | "en"} lang
 * @returns {string}
 */
export function networkLine(result, lang) {
  const L = LABELS[lang] ?? LABELS.en;
  if (!result || !Array.isArray(result.targets)) return L.networkHint;
  const states = result.targets.map((t) => t.state);
  const kind = result.ok
    ? "ok"
    : states.every((s) => s === "no-name")
      ? "offline"
      : !states.includes("reached")
        ? "https"
        : states[0] !== "reached"
          ? "quad9"
          : "some";
  const list = result.targets
    .map((t) => `${t.host}${lang === "fr" ? " : " : ": "}${L.networkStates[t.state] ?? t.state}${t.state === "reached" && Number.isFinite(t.ms) ? ` (${t.ms} ms)` : ""}`)
    .join(" · ");
  return `${L.networkVerdicts[kind]} ${list}`;
}

/** Engine pages the settings page offers (`browser.page.open` names). */
export const ENGINE_PAGES = Object.freeze(["logins", "permissions", "https", "import", "protections", "crashes", "addons", "sync", "translations", "processes", "support", "policies"]);

/** Display order and grouping of the settings. */
export const GROUPS = Object.freeze([
  { id: "look", keys: ["theme", "accent", "site_theme", "density", "vertical_tabs", "bookmarks_bar", "font_size", "ui_text_scale", "search_bar", "smooth_scrolling", "reduce_motion", "mica", "language"] },
  { id: "browsing", keys: ["homepage", "search", "federated_search", "restore_session", "passwords", "adblock", "blocker", "drm"] },
  { id: "tabs", keys: ["warn_on_close", "ctrl_tab_recent", "autoplay", "pip_button", "dblclick_close", "downloads_ask", "download_dir", "max_downloads", "containers", "translations", "translate_to", "ua_compat"] },
  { id: "memory", keys: ["memory", "tab_sleep", "awake_tabs", "sleep_exceptions", "frame_rate"] },
  { id: "privacy", keys: ["privacy", "https_only", "safe_browsing", "notifications", "full_urls", "search_suggestions", "doh", "clear_on_exit", "keep_cookies", "history_days", "https_exceptions", "primary_password", "sync", "check_updates", "auto_update", "update_channel", "update_speed_limit"] },
  { id: "backups", keys: ["backup_every", "backup_keep", "backup_dir", "bookmarks_file"] },
  { id: "agents", keys: ["agent_permissions", "ai_endpoint", "ai_model", "keep_error_log", "daemon_token"] },
  { id: "advanced", keys: ["locked", "daemon_port", "rdp_port", "shortcuts", "prefs"] },
]);

/** Labels per language. */
export const LABELS = Object.freeze({
  fr: {
    title: "Réglages OxideFox",
    lessProtected: "Moins protégé que recommandé",
    blockerLists: (n) => `Voir les ${n} listes actives`,
    confirmLower: (lines) =>
      `Ces changements baissent la protection :\n\n${lines.map((l) => `• ${l}`).join("\n")}\n\nEnregistrer quand même ?`,
    lowerCancelled: "Rien n'a été enregistré : la protection reste la même.",
    groups: { look: "Apparence", browsing: "Navigation", tabs: "Onglets, médias et outils", memory: "Mémoire et performances", privacy: "Vie privée et sécurité", backups: "Sauvegardes", agents: "Agents IA", advanced: "Avancé" },
    keys: {
      theme: "Thème",
      accent: "Couleur d'accent",
      vertical_tabs: "Onglets verticaux",
      site_theme: "Thème des sites",
      density: "Densité de la barre d'outils",
      bookmarks_bar: "Barre personnelle (marque-pages)",
      font_size: "Taille du texte des pages (px)",
      smooth_scrolling: "Défilement fluide",
      language: "Langue de l'interface",
      homepage: "Page d'accueil (« start » = page OxideFox)",
      search: "Moteur de recherche",
      restore_session: "Rouvrir les onglets au démarrage",
      warn_on_close: "Confirmer la fermeture de plusieurs onglets",
      autoplay: "Lecture automatique des vidéos",
      downloads_ask: "Demander où enregistrer les téléchargements",
      pip_button: "Bouton Picture-in-Picture",
      containers: "Onglets conteneurs",
      memory: "Utilisation de la mémoire",
      tab_sleep: "Mettre les onglets en veille",
      awake_tabs: "Budget mémoire (onglets chargés)",
      translations: "Traduction des pages",
      search_suggestions: "Suggestions de recherche",
      ctrl_tab_recent: "Ctrl+Tab par ordre d'utilisation",
      passwords: "Proposer d'enregistrer les mots de passe",
      adblock: "Bloqueur de publicités (uBlock Origin)",
      blocker: "Listes de blocage",
      drm: "Contenus protégés DRM (Netflix, Spotify…)",
      privacy: "Niveau de protection",
      doh: "DNS chiffré (DNS over HTTPS)",
      https_only: "Mode HTTPS uniquement",
      safe_browsing: "Protection contre les sites dangereux",
      notifications: "Notifications des sites",
      full_urls: "Afficher l'adresse complète",
      download_dir: "Dossier des téléchargements",
      dblclick_close: "Fermer un onglet par double-clic",
      search_bar: "Barre de recherche séparée",
      ui_text_scale: "Taille du texte de l'interface (%)",
      sleep_exceptions: "Sites jamais mis en veille",
      federated_search: "Recherche sur plusieurs moteurs (!all)",
      backup_keep: "Sauvegardes conservées",
      backup_every: "Sauvegarde automatique tous les … jours",
      backup_dir: "Dossier des sauvegardes",
      bookmarks_file: "Fichier de favoris partagé",
      max_downloads: "Téléchargements simultanés",
      update_channel: "Versions proposées",
      reduce_motion: "Réduire les animations",
      clear_on_exit: "Effacer à la fermeture",
      keep_cookies: "Rester connecté à",
      mica: "Fond translucide Mica (Windows 11)",
      primary_password: "Mot de passe principal",
      sync: "Synchronisation (Firefox Sync)",
      history_days: "Garder l'historique (jours)",
      frame_rate: "Fréquence d'affichage",
      translate_to: "Traduire les pages en",
      locked: "Réglages verrouillés",
      ua_compat: "Sites en mode compatibilité Chrome",
      https_exceptions: "Exceptions HTTPS",
      update_speed_limit: "Vitesse max. des mises à jour (Ko/s)",
      check_updates: "Signaler les nouvelles versions",
      auto_update: "Mettre à jour automatiquement",
      daemon_port: "Port du daemon",
      keep_error_log: "Garder le journal d'erreurs",
      daemon_token: "Jeton pour les programmes externes",
      rdp_port: "Port du débogueur",
      shortcuts: "Raccourci dans le menu Démarrer",
      prefs: "Préférences Gecko supplémentaires (JSON)",
      agent_permissions: "Permissions des agents par site (JSON)",
      ai_endpoint: "Fournisseur de l'assistant IA (adresse de l'API)",
      ai_model: "Modèle de l'assistant IA",
    },
    descriptions: {
      site_theme: "Les sites qui le proposent s'affichent en sombre ou en clair.",
      density: "Espacement des boutons et des onglets : Compacte pour gagner de la place, Tactile pour les écrans tactiles.",
      bookmarks_bar: "Quand afficher la barre de favoris sous la barre d'adresse.",
      font_size: "Taille par défaut du texte des sites, en pixels (10 à 32). Le zoom (Ctrl +) reste disponible.",
      smooth_scrolling: "Anime le défilement à la molette et au clavier.",
      vertical_tabs: "Les onglets dans une barre latérale, à gauche.",
      https_only: "Les sites non chiffrés (http) demandent une confirmation avant de s'ouvrir.",
      safe_browsing: "Avertit avant les sites d'hameçonnage, les logiciels malveillants et les téléchargements dangereux (listes vérifiées sur l'ordinateur).",
      notifications: "Les sites peuvent demander à vous envoyer des notifications, ou ne peuvent même pas le demander.",
      full_urls: "Affiche https:// et www. dans la barre d'adresse.",
      download_dir: "Chemin complet d'un dossier (ex. D:\\Téléchargements). Vide : le dossier Téléchargements de Windows.",
      dblclick_close: "Un double-clic sur un onglet le ferme.",
      search_bar: "Ajoute un champ de recherche à droite de la barre d'adresse.",
      ui_text_scale: "Agrandit les menus, onglets et barres d'OxideFox (100 à 200). Les pages gardent leur zoom.",
      federated_search: "Raccourcis ouverts en plus de votre moteur quand vous tapez « !all mots » (5 au plus, ex. w, gh, so, mdn, yt).",
      sleep_exceptions: "Noms de sites séparés par des virgules (ex. mail.exemple.fr, musique.exemple) : leurs onglets restent chargés.",
      backup_keep: "Les plus anciennes sont supprimées au-delà (1 à 30).",
      backup_every: "Intervalle entre deux copies automatiques du profil (1 à 90 jours).",
      backup_dir: "Chemin complet, par ex. un disque externe (E:\\Sauvegardes). Vide : le dossier de données d'OxideFox.",
      max_downloads: "Au-delà, les nouveaux téléchargements attendent en pause et reprennent dans l'ordre. 0 : sans limite.",
      bookmarks_file: "Chemin complet d'un fichier .html dans un dossier OneDrive ou Dropbox (ex. C:\\Users\\vous\\OneDrive\\favoris.html) : OxideFox y écrit vos favoris en se fermant et les reprend au lancement quand un autre PC l'a modifié (le dernier PC fermé l'emporte ; les sauvegardes quotidiennes de favoris gardent l'état précédent). Vide : désactivé.",
      update_channel: "Stable : ignore les préversions.",
      reduce_motion: "Coupe les animations de l'interface (onglets, menus) et demande aux sites d'en faire autant. Utile contre le mal des transports.",
      clear_on_exit: "Ce qui est effacé quand vous fermez OxideFox.",
      mica: "Windows 11 : l'arrière-plan du bureau transparaît derrière les onglets (avec le thème Système).",
      primary_password: "Firefox demande de créer un mot de passe principal : il chiffre les mots de passe enregistrés, demandés à chaque ouverture.",
      keep_error_log: "Les erreurs de console de vos sites locaux (m03, déjà expurgées des jetons et adresses e-mail) restent disponibles après un redémarrage, dans errors.json à côté des réglages.",
      daemon_token: "Les scripts, agents et autres programmes de ce PC doivent présenter le jeton de daemon-token.txt (renouvelé à chaque lancement) pour parler au démon. Le HUD n'en a pas besoin. Activé par défaut : coupé, n'importe quel programme de ce PC, même d'un autre compte Windows, peut lire l'état du navigateur (réglages, mémoire, profils, journal des agents), sans plus rien pouvoir changer ni piloter. Prend effet au prochain lancement.",
      sync: "Désactivée par défaut : tout reste sur ce PC. « mozilla » : favoris, historique et mots de passe chiffrés de bout en bout sur les serveurs de Mozilla (et l'envoi d'onglets vers vos autres appareils). Ou l'adresse https:// d'un serveur auto-hébergé (syncstorage-rs).",
      history_days: "L'historique plus ancien est effacé (vérifié au démarrage puis chaque jour). 0 : tout garder.",
      frame_rate: "Auto : celle de l'écran. 60 ou 30 images par seconde économisent la batterie (les onglets en arrière-plan ne sont jamais redessinés).",
      translate_to: "Langue proposée en premier par la traduction sur l'ordinateur. Auto : celle de l'interface.",
      locked: "Clés de réglages que ni les Réglages ni les agents ne peuvent changer (profil Famille). Seule une modification de config.json les change.",
      ua_compat: "Uniquement pour les sites qui refusent Firefox : ils reçoivent l'identité de Chrome. Nulle part ailleurs.",
      https_exceptions: "Sites autorisés en HTTP simple malgré le mode HTTPS uniquement (imprimante, box…). Chacun compte comme une protection affaiblie.",
      update_speed_limit: "Limite le téléchargement des mises à jour en arrière-plan. 0 : sans limite.",
      keep_cookies: "Sites dont les cookies sont gardés quand les cookies sont effacés à la fermeture, pour y rester connecté (ex. google.com, accounts.google.com, youtube.com).",
      privacy: "Strict (recommandé) : protection renforcée contre le pistage, les connexions (Google…) restent possibles. Paranoïaque ajoute la résistance totale aux empreintes et un cache en mémoire, au prix de sites cassés.",
      restore_session: "Retrouver vos onglets au démarrage.",
      warn_on_close: "Évite de fermer une fenêtre pleine d'onglets par erreur.",
      autoplay: "Les vidéos qui démarrent seules : autorisées, muettes jusqu'au clic, ou bloquées.",
      downloads_ask: "Sinon, tout va dans le dossier Téléchargements.",
      pip_button: "Regarder une vidéo dans une petite fenêtre qui reste au premier plan.",
      memory: "Économe : retire ce qui consomme sans servir (processus de réserve, préchargements, IA locale…) ; les images animées (GIF) jouent une fois puis s'arrêtent. Ultra-léger : la plus petite empreinte possible (moins de processus, isolation réservée aux sites sensibles : un peu moins de sécurité contre plus de mémoire ; moteur d'accessibilité coupé, à éviter avec un lecteur d'écran ; animations réduites, sites compris ; 60 images par seconde au plus sur un écran plus rapide). Standard : réglages de Firefox. Mesuré en CI (Linux, onglets tous chargés) : Économe ≈ −3 % au chargement, puis son nettoyage automatique rend ≈ −20 % avec 20 onglets ; Ultra-léger ≈ −13 % de plus avec uBlock. Les sites eux-mêmes restent l'essentiel.",
      tab_sleep: "« Jamais » par défaut : aucun onglet n'est déchargé. Sinon, les onglets inutilisés libèrent leur mémoire et se rechargent au clic (jamais les épinglés, ceux qui jouent du son ou partagent la caméra).",
      awake_tabs: "« Sans limite » par défaut. Sinon, au-delà de ce nombre d'onglets chargés, les moins récemment utilisés se mettent en veille en premier (jamais un onglet épinglé, qui joue du son, partage la caméra ou contient un texte non envoyé).",
      doh: "Quad9 par défaut : les noms des sites sont chiffrés et les domaines malveillants connus bloqués. Derrière un VPN, le DNS chiffré contourne le résolveur du VPN ; choisissez « Désactivé » seulement si votre VPN l'exige.",
      containers: "Séparez travail, achats, banque… : chaque conteneur a ses propres cookies et connexions (clic droit sur +).",
      translations: "Propose de traduire les pages étrangères, sur l'ordinateur : rien n'est envoyé en ligne.",
      search_suggestions: "Propositions du moteur pendant la saisie (ce que vous tapez lui est envoyé).",
      ctrl_tab_recent: "Ctrl+Tab revient au dernier onglet consulté, avec aperçus.",
      adblock: "Installe uBlock Origin au démarrage.",
      blocker: "Maximum active aussi les listes anti-gêne, bannières de cookies, réseaux sociaux, pistage par URL, hameçonnage, attaques du réseau local et la liste de votre langue. Lite remplace uBlock Origin par uBlock Origin Lite : environ 60 Mo de moins, mais il bloque moins (pas de filtrage dynamique) et vos filtres uBlock Origin sont supprimés.",
      check_updates: "Affiche un bouton sur la page de démarrage quand une version sort.",
      agent_permissions: "Ex. {\"*.banque.fr\": \"deny\", \"github.com\": \"confirm_all\", \"*.google.com\": \"read\"}. deny : aucun accès ; read : lecture seule ; confirm_all (par défaut) : chaque action sauf la lecture vous est demandée ; ask : seuls les secrets, actions irréversibles et injections suspectes vous sont demandés. Seulement les sites listés : \"*\": \"deny\" (l'interrupteur de la section Agents du panneau latéral).",
      ai_endpoint: "Une API compatible OpenAI : https://openrouter.ai/api/v1, https://api.openai.com/v1, https://api.groq.com/openai/v1, https://api.mistral.ai/v1… ou http://localhost:11434/v1 pour un modèle local (Ollama). La clé se règle dans la barre latérale (Assistant) ; elle est chiffrée sur ce PC.",
      ai_model: "Le nom du modèle chez ce fournisseur (ex. gpt-4o-mini, mistral-small-latest, llama3.2).",
      auto_update: "Télécharge la nouvelle version en arrière-plan (quelques minutes après le démarrage) ; elle s'installe au prochain lancement, après une sauvegarde.",
    },
    save: "Enregistrer",
    discard: "Annuler les modifications",
    about: "À propos d'OxideFox",
    releaseNotes: "Lire les notes de version",
    memoryInUse: "Mémoire utilisée",
    agentLog: "Journal des agents IA",
    agentLogShow: "Afficher",
    agentLogClear: "Vider le journal",
    agentLogCleared: (n) => `${n} entrée${n > 1 ? "s" : ""} supprimée${n > 1 ? "s" : ""}.`,
    agentLogConfirmClear: "Supprimer tout le journal des actions des agents ?",
    agentShots: "Images dans le journal",
    agentShotsHint: "Une petite image de l'onglet après chaque demande d'un agent, gardée sur ce PC (30 au plus, jamais en navigation privée, seul le site est noté).",
    agentShotsNone: "Aucune image pour l'instant.",
    torBrowser: "Tor Browser (sites .onion)",
    torFound: (path) => `Installé : ${path}. Les liens .onion s'y ouvrent.`,
    torMissing: "Non installé. Les liens .onion ont besoin du Tor Browser officiel, installé à part.",
    torOpen: "Ouvrir Tor Browser",
    torDownload: "Télécharger",
    network: "Diagnostic réseau",
    networkHint: "Vérifie que ce PC joint le DNS chiffré (Quad9), le site des extensions et les mises à jour d'OxideFox.",
    networkCheck: "Vérifier",
    enginePages: "Pages du moteur",
    enginePagesHint: "Mots de passe (et alertes de fuites), autorisations par site, exceptions HTTPS, import depuis Chrome/Edge, pisteurs bloqués, plantages…",
    openPage: "Ouvrir",
    pageNames: {
      logins: "Mots de passe enregistrés et fuites",
      permissions: "Autorisations par site (caméra, micro, notifications…)",
      https: "Exceptions du mode HTTPS uniquement",
      import: "Importer depuis Chrome, Edge ou Brave (favoris, mots de passe, historique)",
      protections: "Tableau de bord des pisteurs bloqués",
      crashes: "Rapports de plantage (restent sur ce PC)",
      addons: "Extensions",
      sync: "Synchronisation",
      translations: "Traduire un texte (sur l'ordinateur)",
      processes: "Processus et mémoire par onglet",
      support: "Informations de dépannage",
      policies: "Politiques appliquées",
    },
    networkStates: { reached: "joint", "no-name": "nom introuvable", blocked: "bloqué" },
    networkVerdicts: {
      ok: "Tout ce dont OxideFox a besoin est joignable.",
      offline: "Aucun nom ne se résout : ce PC semble hors ligne.",
      https: "Les noms se résolvent mais aucun serveur ne répond : un pare-feu, un proxy ou un VPN bloque HTTPS.",
      quad9: "Quad9 est bloqué sur ce réseau (réseau d'entreprise, certains VPN) : choisissez un autre DNS chiffré, ou « Désactivé » pour celui du réseau.",
      some: "Certains serveurs sont bloqués sur ce réseau.",
    },
    keyShortcuts: "Raccourcis clavier",
    keyShortcutsEdit: "Modifier",
    bangs: "Vos bangs",
    bangsNone: "Aucun : ajoutez par exemple « !lbc https://www.leboncoin.fr/recherche?text={q} ».",
    bangsHint: "Un bang par paire « !mot adresse », l'adresse en https avec {q} à la place des mots cherchés. Les bangs intégrés (!w, !yt…) ne peuvent pas être remplacés.",
    bangsSaved: "Bangs enregistrés : ils marchent sur la page d'accueil, dans OxideFox Search et la barre de commandes.",
    bangsRefused: "Refusés (bang intégré, adresse non https ou sans {q}) :",
    containers: "Banques et messageries à part",
    containersHint: "Une banque ouverte par vous (adresse tapée, favori, résultat de recherche) s'ouvre dans le conteneur « Banque » : ses cookies restent séparés de tous les autres sites. Un paiement par carte (3-D Secure) n'est jamais déplacé.",
    containersModes: { off: "Non", banks: "Banques", all: "Banques et messageries" },
    containersSaved: "Enregistré : valable pour les prochains onglets.",
    battery: "Mode batterie",
    batteryHint: "Quand le PC est sur batterie (ou l'économiseur de batterie de Windows activé) : les onglets d'arrière-plan inutilisés depuis 15 minutes s'endorment (un onglet avec du texte non envoyé n'est jamais endormi) et les pages surveillées attendent le secteur. Demande le lanceur OxideFox.",
    batteryModes: { off: "Non", on: "Oui" },
    batterySaved: "Enregistré.",
    reading: "Mémoire de lecture",
    readingHint: "Garde sur cet ordinateur le texte des pages restées ouvertes 20 secondes, pour les retrouver par une phrase dans la barre de commandes (Alt+K, #mots) après avoir fermé l'onglet. Jamais : fenêtres privées, banques, messageries.",
    readingChoices: { 0: "Non", 1: "1 jour", 7: "7 jours", 30: "30 jours" },
    readingSaved: "Enregistré. « Non » efface aussitôt la mémoire de lecture.",
    keyShortcutsHint: "Ouvre la page de Firefox où chaque raccourci d'OxideFox se change.",
    keyShortcutsManual: "Ouvrez about:addons, puis la roue dentée > « Gérer les raccourcis d'extensions ».",
    presets: "Préréglages",
    presetsHint: "Remplit les réglages d'un coup ; rien n'est enregistré avant « Enregistrer ».",
    presetNames: { daily: "Quotidien", dev: "Développement", paranoid: "Paranoïaque" },
    presetAbout: {
      daily: "Compte Google au quotidien : protection stricte, bloqueur Maximum, DNS chiffré, session restaurée.",
      dev: "Développement web : la même protection, adresses complètes, barres compactes, sans suggestions, Ctrl+Tab par usage.",
      paranoid: "Protection maximale : niveau paranoïaque (connexions et certains sites cassent), tout effacé à la fermeture.",
    },
    presetLoaded: (name) => `Préréglage « ${name} » chargé : vérifiez les réglages marqués puis enregistrez.`,
    refresh: "Actualiser",
    advancedToggle: "Afficher les réglages avancés (ports, préférences Gecko)",
    preview: "Préversion",
    previewTitle: "Version de test : signalez ce qui ne va pas depuis « Copier le diagnostic ».",
    restartHint: "Les réglages s'appliquent au redémarrage d'OxideFox (sauf ceux marqués « tout de suite ») ; « Enregistrer et redémarrer » le fait pour vous et rouvre vos onglets.",
    appliesNow: "Tout de suite sur les pages OxideFox ; barre d'onglets au redémarrage",
    saveRestart: "Enregistrer et redémarrer",
    defaultIs: (v) => `Par défaut : ${v}`,
    resetOne: "Rétablir",
    resetOneTitle: "Remettre ce réglage à sa valeur par défaut (pensez à enregistrer)",
    reset: "Tout rétablir",
    saved: "Enregistré. Redémarrez OxideFox pour appliquer.",
    restarting: "Redémarrage d'OxideFox… vos onglets seront restaurés.",
    pending: "Des réglages enregistrés attendent un redémarrage.",
    offline: "Les réglages passent par le lanceur OxideFox (OxideFox.exe), qui ne répond pas. Vous pouvez aussi modifier le fichier :",
    noRestart: "Redémarrage automatique indisponible : fermez puis relancez OxideFox.",
    file: "Fichier",
    invalidJson: "JSON invalide",
    confirmReset: "Remettre tous les réglages par défaut ?",
    customSearch: "Autre (adresse avec {q})…",
    system: "Système",
    defaultBrowser: "Navigateur par défaut",
    isDefault: "OxideFox est votre navigateur par défaut.",
    notDefault: "Un autre navigateur ouvre vos liens.",
    makeDefault: "Définir par défaut",
    confirmInSettings: "Dans la page Paramètres de Windows qui vient de s'ouvrir, choisissez OxideFox.",
    nowDefault: "OxideFox est maintenant votre navigateur par défaut.",
    configWarnings: "config.json contient des erreurs ; les valeurs concernées sont remplacées par les valeurs par défaut. Si vous enregistrez, une copie du fichier illisible est gardée dans config.broken.json.",
    filter: "Rechercher un réglage…",
    noMatch: (q) => `Aucun réglage ne correspond à « ${q} ».`,
    exportSettings: "Exporter",
    importSettings: "Importer…",
    imported: (n, ignored) => `${n} réglage(s) importé(s)${ignored.length ? ` ; ignorés : ${ignored.join(", ")}` : ""}. Redémarrez pour appliquer.`,
    importFailed: "Fichier de réglages illisible : un objet JSON est attendu (comme config.json).",
    backups: "Sauvegardes du profil",
    backupsHint: "Favoris, historique, mots de passe, cookies et session, avec une empreinte SHA-256 vérifiée avant toute restauration. Fréquence et nombre conservé : section Sauvegardes ci-dessus.",
    backupNow: "Sauvegarder au redémarrage",
    restore: "Restaurer",
    cancel: "Annuler",
    proceed: "Continuer",
    updateHistory: "Historique des mises à jour",
    goBack: "Revenir à la version précédente",
    goBackConfirm: "Télécharger la version précédente d'OxideFox ? Elle s'installe au prochain redémarrage ; les mises à jour automatiques sautent alors la version actuelle (vos profils ne changent pas).",
    configHistory: "Historique des réglages (dernières modifications)",
    noBackups: "Aucune sauvegarde pour l'instant.",
    backupFailed: (why) => `La dernière sauvegarde a échoué (${why}). Vérifiez l'espace disque, puis « Sauvegarder au redémarrage ».`,
    backupQueued: "Une sauvegarde sera faite au prochain redémarrage d'OxideFox.",
    restoreQueued: (n) => `${n} sera restaurée au prochain redémarrage (l'état actuel est sauvegardé d'abord).`,
    confirmRestore: (n) => `Restaurer ${n} au prochain redémarrage ? L'état actuel sera sauvegardé avant.`,
    backupLabels: { auto: "automatique", manual: "manuelle", "before-restore": "avant restauration", "before-import": "avant import Firefox", "before-gecko": "avant mise à jour du moteur" },
    vault: "Coffre de compétences (HUD)",
    vaultCount: (n) => (n === 0 ? "Aucune entrée personnelle pour l'instant." : n === 1 ? "1 entrée personnelle." : `${n} entrées personnelles.`),
    vaultImported: (added, refused) => `${added} entrée(s) importée(s)${refused ? `, ${refused} refusée(s) (invalides)` : ""}.`,
    vaultUnreadable: "Fichier illisible : un coffre exporté par OxideFox (JSON) est attendu.",
    dataFolder: "Dossier OxideFox",
    dataFolderHint: "Profil, réglages, sauvegardes et journaux.",
    profiles: "Profils OxideFox",
    profilesHint: (name) => `Vous êtes sur ${name ?? "le profil principal"}. Chaque profil a ses favoris, mots de passe, cookies et réglages.`,
    mainProfile: "Profil principal",
    openProfile: "Ouvrir",
    removeProfile: "Retirer",
    duplicateProfile: "Dupliquer",
    guestSession: "Session invité",
    guestHint: "Une fenêtre temporaire : historique, cookies et téléchargements de la session sont effacés à sa fermeture (les fichiers téléchargés restent).",
    askCopyName: (n) => `Nom de la copie de ${n} (lettres, chiffres, - ou _) :`,
    copyNeedsClosed: "Le profil copié doit être fermé ; pour copier celui-ci, utilisez « oxidefox-cli users copy » quand OxideFox est fermé.",
    confirmRemoveProfile: (n) => `Retirer le profil ${n} d'OxideFox ? Ses raccourcis sont supprimés ; ses données sont gardées de côté (dossier removed-profiles) tant que vous ne les effacez pas.`,
    profileRemoved: (n, where) => `Profil ${n} retiré. Données gardées dans ${where}.`,
    newProfile: "Nouveau profil (ex. Travail)",
    createProfile: "Créer",
    profileCreated: (n) => `Profil ${n} créé : un raccourci « OxideFox (${n}) » est dans le menu Démarrer et sur le bureau.`,
    profileOpening: (n) => `Ouverture de ${n}…`,
    openFolder: "Ouvrir le dossier",
    openLog: "Voir le journal",
    exportBookmarks: "Exporter les favoris (HTML)",
    dataTitle: "Mes données OxideFox",
    dataStatus: (n) => `${n} élément${n > 1 ? "s" : ""} (épingles, bloc-notes, notes de page, extraits, macros, bangs, réglages du HUD…) dans un fichier JSON lisible. Le reste du navigateur (favoris, mots de passe, historique) : oxidefox backup export --full.`,
    dataSensitive: "Inclure mes coordonnées et l'historique du bac à sable API",
    dataExported: (n, left) => `${n} élément${n > 1 ? "s" : ""} exporté${n > 1 ? "s" : ""}${left ? " ; vos coordonnées et l'historique API n'y sont pas (cochez la case pour les inclure)" : ""}.`,
    dataConfirm: (lines, date) => `Importer ces données${date ? ` (exportées le ${date})` : ""} ? Elles remplacent les mêmes éléments sur ce PC :\n${lines.join("\n")}`,
    dataImported: (n, dropped) => `${n} élément${n > 1 ? "s" : ""} importé${n > 1 ? "s" : ""}${dropped ? `, ${dropped} ignoré${dropped > 1 ? "s" : ""}` : ""}. Rechargez les pages ouvertes pour les voir.`,
    dataImport: "Importer",
    vaultSkills: "SKILL.md",
    vaultSkillsHint: "Un dossier par entrée avec son SKILL.md, dans Téléchargements/oxidefox-skills (format lu par les agents IA).",
    vaultSkillsSaved: (saved, total) => (saved === total ? `${saved} fichier${saved > 1 ? "s" : ""} SKILL.md enregistré${saved > 1 ? "s" : ""} dans Téléchargements/oxidefox-skills.` : `${saved} SKILL.md enregistré${saved > 1 ? "s" : ""} sur ${total}.`),
    exportBookmarksHint: "Copie dans Téléchargements le fichier HTML des favoris (état à la dernière fermeture d'OxideFox), importable dans tout navigateur.",
    whatsNew: "Nouveautés",
    copyReport: "Copier le diagnostic",
    reportCopied: "Diagnostic copié : collez-le dans votre signalement.",
    openedAt: (p) => `Ouvert : ${p}`,
    updates: "Mises à jour",
    version: (v) => `Version ${v}`,
    checkUpdates: "Rechercher et installer",
    checking: "Recherche…",
    downloadingUpdate: (v) => `Téléchargement et vérification de ${v}…`,
    upToDate: "OxideFox est à jour.",
    updateReady: (v) => `OxideFox ${v} est prêt : il s'installe au prochain redémarrage.`,
    updateWaits: (who) => `Fermez aussi le profil « ${who === "main" ? "principal" : who} » : la mise à jour s'installe quand tous les profils OxideFox sont fermés.`,
    restartNow: "Redémarrer maintenant",
    safeMode: "Mode sans échec (deux plantages au démarrage, ou Maj maintenue au lancement) : les préférences avancées sont mises de côté pour cette session. Corrigez-les ci-dessous puis redémarrez.",
    options: {
      theme: { dark: "Nocturne (sombre)", light: "Paper (clair)", system: "Comme le système" },
      privacy: { balanced: "Équilibré", strict: "Strict", paranoid: "Paranoïaque" },
      blocker: { standard: "Celles d'uBlock Origin", max: "Maximum", lite: "uBlock Origin Lite (plus léger)" },
      frame_rate: { auto: "Celle de l'écran", 60: "60 par seconde", 30: "30 par seconde (batterie)" },
      translate_to: { auto: "Langue de l'interface" },
      doh: { off: "Désactivé" },
      language: { auto: "Automatique (système)" },
      density: { normal: "Normale", compact: "Compacte", touch: "Tactile" },
      autoplay: { allow: "Autoriser", block_audio: "Muettes jusqu'au clic", block_all: "Bloquer" },
      memory: { standard: "Standard", saver: "Économe (recommandé)", extreme: "Ultra-léger" },
      awake_tabs: { off: "Sans limite", 5: "5 onglets", 10: "10 onglets", 20: "20 onglets" },
      tab_sleep: { off: "Jamais", "10m": "Après 10 minutes", "30m": "Après 30 minutes", "1h": "Après 1 heure", "4h": "Après 4 heures" },
      site_theme: { browser: "Comme OxideFox", system: "Comme le système", dark: "Sombre", light: "Clair" },
      bookmarks_bar: { always: "Toujours", newtab: "Sur les nouveaux onglets", never: "Jamais" },
      notifications: { ask: "Les sites peuvent demander", block: "Bloquer les demandes" },
      update_channel: { preview: "Toutes (préversions comprises)", stable: "Stables uniquement" },
      clear_on_exit: { none: "Rien", cookies: "Cookies et données de sites", history: "Historique et session", all: "Tout" },
    },
  },
  en: {
    title: "OxideFox settings",
    lessProtected: "Less protected than recommended",
    blockerLists: (n) => `Show the ${n} active lists`,
    confirmLower: (lines) =>
      `These changes lower your protection:\n\n${lines.map((l) => `• ${l}`).join("\n")}\n\nSave anyway?`,
    lowerCancelled: "Nothing was saved: your protection stays the same.",
    groups: { look: "Appearance", browsing: "Browsing", tabs: "Tabs, media and tools", memory: "Memory and performance", privacy: "Privacy & security", backups: "Backups", agents: "AI agents", advanced: "Advanced" },
    keys: {
      theme: "Theme",
      accent: "Accent colour",
      vertical_tabs: "Vertical tabs",
      site_theme: "Website theme",
      density: "Toolbar density",
      bookmarks_bar: "Bookmarks toolbar",
      font_size: "Page text size (px)",
      smooth_scrolling: "Smooth scrolling",
      language: "Interface language",
      homepage: "Home page (“start” = OxideFox page)",
      search: "Search engine",
      restore_session: "Reopen tabs at start",
      warn_on_close: "Confirm before closing several tabs",
      autoplay: "Video autoplay",
      downloads_ask: "Ask where to save downloads",
      pip_button: "Picture-in-Picture button",
      containers: "Container tabs",
      memory: "Memory use",
      tab_sleep: "Put tabs to sleep",
      awake_tabs: "Memory budget (loaded tabs)",
      translations: "Page translation",
      search_suggestions: "Search suggestions",
      ctrl_tab_recent: "Ctrl+Tab in recently used order",
      passwords: "Offer to save passwords",
      adblock: "Ad blocker (uBlock Origin)",
      blocker: "Block lists",
      drm: "DRM content (Netflix, Spotify…)",
      privacy: "Protection level",
      doh: "Encrypted DNS (DNS over HTTPS)",
      https_only: "HTTPS-Only mode",
      safe_browsing: "Dangerous site protection",
      notifications: "Website notifications",
      full_urls: "Show the full address",
      download_dir: "Downloads folder",
      dblclick_close: "Close a tab by double-clicking it",
      search_bar: "Separate search bar",
      ui_text_scale: "Interface text size (%)",
      sleep_exceptions: "Sites that never sleep",
      federated_search: "Search several engines (!all)",
      backup_keep: "Backups kept",
      backup_every: "Automatic backup every … days",
      backup_dir: "Backups folder",
      bookmarks_file: "Shared bookmarks file",
      max_downloads: "Simultaneous downloads",
      update_channel: "Releases offered",
      reduce_motion: "Reduce motion",
      clear_on_exit: "Clear when closing",
      keep_cookies: "Stay signed in to",
      mica: "Mica translucent backdrop (Windows 11)",
      primary_password: "Primary password",
      sync: "Sync (Firefox Sync)",
      history_days: "Keep history (days)",
      frame_rate: "Refresh rate",
      translate_to: "Translate pages into",
      locked: "Locked settings",
      ua_compat: "Sites in Chrome compatibility mode",
      https_exceptions: "HTTPS exceptions",
      update_speed_limit: "Update speed limit (KB/s)",
      check_updates: "Tell me about new releases",
      auto_update: "Update automatically",
      daemon_port: "Daemon port",
      keep_error_log: "Keep the error log",
      daemon_token: "Token for outside programs",
      rdp_port: "Debugger port",
      shortcuts: "Start-menu shortcut",
      prefs: "Extra Gecko prefs (JSON)",
      agent_permissions: "Agent permissions per site (JSON)",
      ai_endpoint: "AI assistant provider (API address)",
      ai_model: "AI assistant model",
    },
    descriptions: {
      site_theme: "Sites that support it are shown dark or light.",
      density: "Spacing of buttons and tabs: Compact saves room, Touch suits touch screens.",
      bookmarks_bar: "When the bookmarks toolbar shows below the address bar.",
      font_size: "Default text size of websites, in pixels (10 to 32). Zoom (Ctrl +) still works.",
      smooth_scrolling: "Animates scrolling with the wheel and the keyboard.",
      vertical_tabs: "Tabs in a sidebar on the left.",
      https_only: "Unencrypted (http) sites ask before they load.",
      safe_browsing: "Warns before phishing, malware and dangerous downloads (lists checked on the computer).",
      notifications: "Sites may ask to send you notifications, or cannot even ask.",
      full_urls: "Shows https:// and www. in the address bar.",
      download_dir: "Full path of a folder (e.g. D:\\Downloads). Empty: the system Downloads folder.",
      dblclick_close: "Double-clicking a tab closes it.",
      search_bar: "Adds a search box to the right of the address bar.",
      ui_text_scale: "Enlarges OxideFox menus, tabs and toolbars (100 to 200). Pages keep their zoom.",
      federated_search: "Shortcuts opened besides your engine when you type \"!all words\" (at most 5, e.g. w, gh, so, mdn, yt).",
      sleep_exceptions: "Site names separated by commas (e.g. mail.example.org, music.example): their tabs stay loaded.",
      backup_keep: "Older ones are deleted beyond that (1 to 30).",
      backup_every: "Time between two automatic profile copies (1 to 90 days).",
      backup_dir: "Full path, e.g. an external drive (E:\\Backups). Empty: OxideFox's data folder.",
      max_downloads: "Beyond this, new downloads wait, paused, and resume in order. 0: no limit.",
      bookmarks_file: "Full path of an .html file in a OneDrive or Dropbox folder (e.g. C:\\Users\\you\\OneDrive\\bookmarks.html): OxideFox writes your bookmarks there when it closes and takes them back at launch when another PC changed it (the last PC closed wins; the daily bookmark backups keep the previous state). Empty: off.",
      update_channel: "Stable: skips previews.",
      reduce_motion: "Turns off interface animations (tabs, menus) and asks sites to do the same. Helps with motion sickness.",
      clear_on_exit: "What is erased when OxideFox closes.",
      mica: "Windows 11: the desktop shows through behind the tabs (with the System theme).",
      primary_password: "Firefox asks you to create a primary password: it encrypts saved passwords and is asked once per session.",
      keep_error_log: "Console errors of your local sites (m03, already stripped of tokens and e-mail addresses) stay available after a restart, in errors.json next to the settings.",
      daemon_token: "Scripts, agents and other programs on this PC must present the token of daemon-token.txt (renewed at each launch) to talk to the daemon. The HUD needs none. On by default: off, any program on this PC, even from another Windows account, can read the browser's state (settings, memory, profiles, agent log) but no longer change or drive anything. Takes effect at the next launch.",
      sync: "Off by default: everything stays on this PC. \"mozilla\": bookmarks, history and passwords end-to-end encrypted on Mozilla's servers (and sending tabs to your other devices). Or the https:// address of a self-hosted server (syncstorage-rs).",
      history_days: "Older history is erased (checked at start, then daily). 0: keep everything.",
      frame_rate: "Auto: the screen's. 60 or 30 frames per second save battery (background tabs are never repainted).",
      translate_to: "Language on-device translation offers first. Auto: the interface language.",
      locked: "Setting keys neither Settings nor agents can change (family profile). Only editing config.json changes them.",
      ua_compat: "Only for sites that refuse Firefox: they get Chrome's identity. Nowhere else.",
      https_exceptions: "Sites allowed over plain HTTP despite HTTPS-Only mode (printer, router…). Each one counts as a lowered protection.",
      update_speed_limit: "Limits background update downloads. 0: no limit.",
      keep_cookies: "Sites whose cookies are kept when cookies are erased on closing, so you stay signed in (e.g. google.com, accounts.google.com, youtube.com).",
      privacy: "Strict (recommended): stronger tracking protection; signing in (Google…) still works. Paranoid adds full fingerprinting resistance and a memory-only cache, at the cost of broken sites.",
      restore_session: "Get your tabs back at start.",
      warn_on_close: "Avoids closing a window full of tabs by mistake.",
      autoplay: "Videos that start by themselves: allowed, silent until clicked, or blocked.",
      downloads_ask: "Otherwise everything goes to the Downloads folder.",
      pip_button: "Watch a video in a small window that stays on top.",
      memory: "Saver: removes what costs memory for nothing (spare processes, preloading, local AI…); animated images (GIFs) play once, then stop. Ultra-light: the smallest footprint (fewer processes, isolation for sensitive sites only: a little less security for more memory; accessibility engine off, avoid it with a screen reader; reduced motion, sites included; at most 60 frames a second on a faster screen). Standard: Firefox's defaults. Measured in CI (Linux, every tab loaded): Saver ≈ −3% at load, then its automatic trim gives back ≈ −20% with 20 tabs; Ultra-light ≈ −13% more with uBlock. The sites themselves remain most of it.",
      tab_sleep: "\"Never\" by default: no tab is unloaded. Otherwise unused tabs free their memory and reload when clicked (never pinned tabs, tabs playing sound or sharing the camera).",
      awake_tabs: "\"No limit\" by default. Otherwise, past this many loaded tabs, the least recently used ones go to sleep first (never a pinned tab, one playing sound, sharing the camera or holding unsent text).",
      doh: "Quad9 by default: site names are encrypted and known malicious domains blocked. Behind a VPN, encrypted DNS bypasses the VPN's resolver; choose \"Off\" only if your VPN requires it.",
      containers: "Keep work, shopping, banking… apart: each container has its own cookies and logins (right-click +).",
      translations: "Offers to translate foreign pages, on the computer: nothing is sent online.",
      search_suggestions: "Engine suggestions as you type (what you type is sent to it).",
      ctrl_tab_recent: "Ctrl+Tab goes back to the last tab you viewed, with previews.",
      adblock: "Installs uBlock Origin at start.",
      blocker: "Maximum also turns on the annoyance, cookie-notice, social, URL-tracking, phishing, local-network-attack lists and the one for your language. Lite swaps uBlock Origin for uBlock Origin Lite: about 60 MB less, but it blocks less (no dynamic filtering) and your uBlock Origin filters are removed.",
      check_updates: "Shows a button on the start page when a release is out.",
      agent_permissions: "E.g. {\"*.bank.example\": \"deny\", \"github.com\": \"confirm_all\", \"*.google.com\": \"read\"}. deny: no access; read: read only; confirm_all (default): you approve every action but reading; ask: only secrets, irreversible actions and suspected injections are asked. Only the listed sites: \"*\": \"deny\" (the switch in the sidebar's Agents section).",
      ai_endpoint: "An OpenAI-compatible API: https://openrouter.ai/api/v1, https://api.openai.com/v1, https://api.groq.com/openai/v1, https://api.mistral.ai/v1… or http://localhost:11434/v1 for a local model (Ollama). Set the key in the sidebar (Assistant); it is encrypted on this PC.",
      ai_model: "The model's name at that provider (e.g. gpt-4o-mini, mistral-small-latest, llama3.2).",
      auto_update: "Downloads a new release in the background (a few minutes after the start); it installs at the next start, after a backup.",
    },
    save: "Save",
    discard: "Discard changes",
    about: "About OxideFox",
    releaseNotes: "Read the release notes",
    memoryInUse: "Memory in use",
    agentLog: "AI agent log",
    agentLogShow: "Show",
    agentLogClear: "Clear the log",
    agentLogCleared: (n) => `${n} entr${n === 1 ? "y" : "ies"} removed.`,
    agentLogConfirmClear: "Delete the whole log of agent actions?",
    agentShots: "Pictures in the log",
    agentShotsHint: "A small picture of the tab after each agent request, kept on this PC (30 at most, never in a private window, only the site is noted).",
    agentShotsNone: "No pictures yet.",
    torBrowser: "Tor Browser (.onion sites)",
    torFound: (path) => `Installed: ${path}. .onion links open there.`,
    torMissing: "Not installed. .onion links need the official Tor Browser, installed separately.",
    torOpen: "Open Tor Browser",
    torDownload: "Download",
    network: "Network check",
    networkHint: "Checks that this PC reaches encrypted DNS (Quad9), the add-ons site and OxideFox updates.",
    networkCheck: "Check",
    enginePages: "Engine pages",
    enginePagesHint: "Passwords (and breach alerts), per-site permissions, HTTPS exceptions, import from Chrome/Edge, blocked trackers, crashes…",
    openPage: "Open",
    pageNames: {
      logins: "Saved passwords and breaches",
      permissions: "Per-site permissions (camera, microphone, notifications…)",
      https: "HTTPS-Only exceptions",
      import: "Import from Chrome, Edge or Brave (bookmarks, passwords, history)",
      protections: "Blocked trackers dashboard",
      crashes: "Crash reports (stay on this PC)",
      addons: "Extensions",
      sync: "Sync",
      translations: "Translate text (on the computer)",
      processes: "Processes and memory per tab",
      support: "Troubleshooting information",
      policies: "Active policies",
    },
    networkStates: { reached: "reached", "no-name": "name not found", blocked: "blocked" },
    networkVerdicts: {
      ok: "Every server OxideFox needs is reachable.",
      offline: "No name resolves: this PC looks offline.",
      https: "Names resolve but no server answers: a firewall, a proxy or a VPN blocks HTTPS.",
      quad9: "Quad9 is blocked on this network (company networks, some VPNs): choose another encrypted DNS, or Off for the network's own.",
      some: "Some servers are blocked on this network.",
    },
    keyShortcuts: "Keyboard shortcuts",
    keyShortcutsEdit: "Change",
    bangs: "Your bangs",
    bangsNone: "None yet: add for instance \"!lbc https://www.leboncoin.fr/recherche?text={q}\".",
    bangsHint: "One \"!word address\" pair per bang, the address in https with {q} where the words go. Built-in bangs (!w, !yt…) cannot be replaced.",
    bangsSaved: "Bangs saved: they work on the start page, in OxideFox Search and in the command bar.",
    bangsRefused: "Refused (built-in bang, address not https or without {q}):",
    containers: "Banks and webmail kept apart",
    containersHint: "A bank you open yourself (typed address, bookmark, search result) opens in the \"Bank\" container: its cookies stay apart from every other site. A card payment (3-D Secure) is never moved.",
    containersModes: { off: "Off", banks: "Banks", all: "Banks and webmail" },
    containersSaved: "Saved: it applies to the next tabs.",
    battery: "Battery mode",
    batteryHint: "When the PC runs on battery (or Windows' Battery saver is on): background tabs unused for 15 minutes go to sleep (never a tab with unsent text) and watched pages wait for the mains. Needs the OxideFox launcher.",
    batteryModes: { off: "Off", on: "On" },
    batterySaved: "Saved.",
    reading: "Reading memory",
    readingHint: "Keeps on this computer the text of pages left open 20 seconds, so the command bar (Alt+K, #words) finds them by a sentence after their tab is closed. Never: private windows, banks, webmail.",
    readingChoices: { 0: "Off", 1: "1 day", 7: "7 days", 30: "30 days" },
    readingSaved: "Saved. \"Off\" erases the reading memory at once.",
    keyShortcutsHint: "Opens Firefox's page where every OxideFox shortcut can be changed.",
    keyShortcutsManual: "Open about:addons, then the gear > \"Manage Extension Shortcuts\".",
    presets: "Presets",
    presetsHint: "Fills in the settings at once; nothing is saved before \"Save\".",
    presetNames: { daily: "Everyday", dev: "Development", paranoid: "Paranoid" },
    presetAbout: {
      daily: "Everyday Google account: strict protection, Maximum blocker, encrypted DNS, session restored.",
      dev: "Web development: the same protection, full addresses, compact toolbars, no suggestions, recent-order Ctrl+Tab.",
      paranoid: "The most protection: paranoid level (sign-ins and some sites break), everything erased at exit.",
    },
    presetLoaded: (name) => `Preset "${name}" loaded: check the changed settings, then save.`,
    refresh: "Refresh",
    advancedToggle: "Show advanced settings (ports, Gecko prefs)",
    preview: "Preview",
    previewTitle: "Test release: report problems with \"Copy diagnostic\".",
    restartHint: "Settings apply when OxideFox restarts (except those marked \"at once\"); \"Save and restart\" does it for you and reopens your tabs.",
    appliesNow: "At once on the OxideFox pages; tab bar at the restart",
    saveRestart: "Save and restart",
    defaultIs: (v) => `Default: ${v}`,
    resetOne: "Reset",
    resetOneTitle: "Put this setting back to its default (then save)",
    reset: "Reset all",
    saved: "Saved. Restart OxideFox to apply.",
    restarting: "Restarting OxideFox… your tabs will be restored.",
    pending: "Saved settings are waiting for a restart.",
    offline: "Settings go through the OxideFox launcher (OxideFox.exe), which is not answering. You can also edit the file:",
    noRestart: "Automatic restart unavailable: close and reopen OxideFox.",
    file: "File",
    invalidJson: "invalid JSON",
    confirmReset: "Reset every setting to its default?",
    customSearch: "Other (address with {q})…",
    system: "System",
    defaultBrowser: "Default browser",
    isDefault: "OxideFox is your default browser.",
    notDefault: "Another browser opens your links.",
    makeDefault: "Make default",
    confirmInSettings: "In the Windows Settings page that just opened, choose OxideFox.",
    nowDefault: "OxideFox is now your default browser.",
    configWarnings: "config.json has errors; the affected values fall back to their defaults. If you save, an unreadable file is kept as config.broken.json.",
    filter: "Search settings…",
    noMatch: (q) => `No setting matches “${q}”.`,
    exportSettings: "Export",
    importSettings: "Import…",
    imported: (n, ignored) => `${n} setting(s) imported${ignored.length ? `; ignored: ${ignored.join(", ")}` : ""}. Restart to apply.`,
    importFailed: "Unreadable settings file: a JSON object is expected (like config.json).",
    backups: "Profile backups",
    backupsHint: "Bookmarks, history, passwords, cookies and session, with a SHA-256 fingerprint checked before any restore. Frequency and number kept: Backups section above.",
    backupNow: "Back up at restart",
    restore: "Restore",
    cancel: "Cancel",
    proceed: "Continue",
    updateHistory: "Update history",
    goBack: "Go back to the previous version",
    goBackConfirm: "Download the previous OxideFox version? It installs at the next restart; automatic updates then skip the current version (your profiles do not change).",
    configHistory: "Settings history (latest changes)",
    noBackups: "No backups yet.",
    backupFailed: (why) => `The last backup failed (${why}). Check the free disk space, then "Back up at restart".`,
    backupQueued: "A backup will be taken the next time OxideFox restarts.",
    restoreQueued: (n) => `${n} will be restored at the next restart (the current state is saved first).`,
    confirmRestore: (n) => `Restore ${n} at the next restart? The current state is saved first.`,
    backupLabels: { auto: "automatic", manual: "manual", "before-restore": "before restore", "before-import": "before Firefox import", "before-gecko": "before engine update" },
    vault: "Skills vault (HUD)",
    vaultCount: (n) => (n === 0 ? "No entries of your own yet." : n === 1 ? "1 entry of your own." : `${n} entries of your own.`),
    vaultImported: (added, refused) => `${added} entr${added === 1 ? "y" : "ies"} imported${refused ? `, ${refused} refused (invalid)` : ""}.`,
    vaultUnreadable: "Unreadable file: a vault exported by OxideFox (JSON) is expected.",
    dataFolder: "OxideFox folder",
    dataFolderHint: "Profile, settings, backups and logs.",
    profiles: "OxideFox profiles",
    profilesHint: (name) => `You are on ${name ?? "the main profile"}. Each profile has its own bookmarks, passwords, cookies and settings.`,
    mainProfile: "Main profile",
    openProfile: "Open",
    removeProfile: "Remove",
    duplicateProfile: "Duplicate",
    guestSession: "Guest session",
    guestHint: "A temporary window: the session's history, cookies and download list are erased when it closes (downloaded files stay).",
    askCopyName: (n) => `Name of the copy of ${n} (letters, digits, - or _):`,
    copyNeedsClosed: "The copied profile must be closed; to copy this one, use \"oxidefox-cli users copy\" while OxideFox is closed.",
    confirmRemoveProfile: (n) => `Remove the profile ${n} from OxideFox? Its shortcuts are deleted; its data is kept aside (removed-profiles folder) until you erase it.`,
    profileRemoved: (n, where) => `Profile ${n} removed. Data kept in ${where}.`,
    newProfile: "New profile (e.g. Work)",
    createProfile: "Create",
    profileCreated: (n) => `Profile ${n} created: an "OxideFox (${n})" shortcut is in the Start menu and on the desktop.`,
    profileOpening: (n) => `Opening ${n}…`,
    openFolder: "Open the folder",
    openLog: "View the log",
    exportBookmarks: "Export bookmarks (HTML)",
    dataTitle: "My OxideFox data",
    dataStatus: (n) => `${n} item${n === 1 ? "" : "s"} (pins, notepad, page notes, snippets, macros, bangs, HUD settings…) in one readable JSON file. The rest of the browser (bookmarks, passwords, history): oxidefox backup export --full.`,
    dataSensitive: "Include my details and the API sandbox history",
    dataExported: (n, left) => `${n} item${n === 1 ? "" : "s"} exported${left ? "; your details and the API history are not in it (tick the box to include them)" : ""}.`,
    dataConfirm: (lines, date) => `Import this data${date ? ` (exported on ${date})` : ""}? It replaces the same items on this PC:\n${lines.join("\n")}`,
    dataImported: (n, dropped) => `${n} item${n === 1 ? "" : "s"} imported${dropped ? `, ${dropped} ignored` : ""}. Reload open pages to see them.`,
    dataImport: "Import",
    vaultSkills: "SKILL.md",
    vaultSkillsHint: "One folder per entry with its SKILL.md, in Downloads/oxidefox-skills (the format AI agents load).",
    vaultSkillsSaved: (saved, total) => (saved === total ? `${saved} SKILL.md file${saved === 1 ? "" : "s"} saved in Downloads/oxidefox-skills.` : `${saved} of ${total} SKILL.md files saved.`),
    exportBookmarksHint: "Copies the bookmarks HTML file (as of the last time OxideFox closed) to Downloads; any browser can import it.",
    whatsNew: "What's new",
    copyReport: "Copy diagnostic",
    reportCopied: "Diagnostic copied: paste it into your report.",
    openedAt: (p) => `Opened: ${p}`,
    updates: "Updates",
    version: (v) => `Version ${v}`,
    checkUpdates: "Check and install",
    checking: "Checking…",
    downloadingUpdate: (v) => `Downloading and verifying ${v}…`,
    upToDate: "OxideFox is up to date.",
    updateReady: (v) => `OxideFox ${v} is ready: it installs at the next restart.`,
    updateWaits: (who) => `Close the "${who === "main" ? "main" : who}" profile too: the update installs once every OxideFox profile is closed.`,
    restartNow: "Restart now",
    safeMode: "Safe mode (two start-up crashes, or Shift held at launch): the advanced prefs are left out for this session. Fix them below, then restart.",
    options: {
      theme: { dark: "Nocturne (dark)", light: "Paper (light)", system: "Same as the system" },
      privacy: { balanced: "Balanced", strict: "Strict", paranoid: "Paranoid" },
      blocker: { standard: "uBlock Origin's own", max: "Maximum", lite: "uBlock Origin Lite (lighter)" },
      frame_rate: { auto: "The screen's", 60: "60 per second", 30: "30 per second (battery)" },
      translate_to: { auto: "Interface language" },
      doh: { off: "Off" },
      language: { auto: "Automatic (system)" },
      density: { normal: "Normal", compact: "Compact", touch: "Touch" },
      autoplay: { allow: "Allow", block_audio: "Muted until clicked", block_all: "Block" },
      memory: { standard: "Standard", saver: "Saver (recommended)", extreme: "Ultra-light" },
      awake_tabs: { off: "No limit", 5: "5 tabs", 10: "10 tabs", 20: "20 tabs" },
      tab_sleep: { off: "Never", "10m": "After 10 minutes", "30m": "After 30 minutes", "1h": "After 1 hour", "4h": "After 4 hours" },
      site_theme: { browser: "Same as OxideFox", system: "Same as the system", dark: "Dark", light: "Light" },
      bookmarks_bar: { always: "Always", newtab: "On new tabs", never: "Never" },
      notifications: { ask: "Sites may ask", block: "Block requests" },
      update_channel: { preview: "All (pre-releases included)", stable: "Stable only" },
      clear_on_exit: { none: "Nothing", cookies: "Cookies and site data", history: "History and session", all: "Everything" },
    },
  },
});

/**
 * The kind of control for a key, from its value and options.
 * @param {string} key
 * @param {unknown} value
 * @param {Array<{value: string, label: string}> | undefined} options
 * @returns {"select" | "toggle" | "color" | "number" | "json" | "text"}
 */
export function controlKind(key, value, options) {
  if (Array.isArray(options) && options.length > 0) return "select";
  if (typeof value === "boolean") return "toggle";
  if (key === "accent") return "color";
  if (typeof value === "number") return "number";
  if (value !== null && typeof value === "object") return "json";
  return "text";
}

/**
 * Field descriptions for the page, grouped, from a `browser.config.get`
 * snapshot. Keys the snapshot does not know are skipped; keys the groups do
 * not list are appended to "advanced".
 * @param {{ config: Record<string, unknown>, keys: Array<{ key: string, help: string, values: string, default?: unknown, options?: Array<{value: string, label: string}> }> }} snapshot
 * @param {"fr" | "en"} lang
 */
export function buildForm(snapshot, lang) {
  const labels = LABELS[lang] ?? LABELS.en;
  const docs = new Map((snapshot?.keys ?? []).map((d) => [d.key, d]));
  const listed = new Set(GROUPS.flatMap((g) => g.keys));
  const extra = [...docs.keys()].filter((k) => !listed.has(k));
  return GROUPS.map((group) => ({
    id: group.id,
    title: labels.groups[group.id],
    fields: [...group.keys, ...(group.id === "advanced" ? extra : [])]
      .filter((key) => docs.has(key) && snapshot.config && key in snapshot.config)
      .map((key) => {
        const doc = docs.get(key);
        const value = snapshot.config[key];
        let options = doc.options?.map((o) => ({ ...o, label: labels.options?.[key]?.[o.value] ?? o.label }));
        // Keep a custom value (e.g. a DoH URL) selectable.
        if (Array.isArray(options) && typeof value === "string" && !options.some((o) => o.value === value)) {
          options = [...options, { value, label: value }];
        }
        if (key === "search" && Array.isArray(options)) options = [...options, { value: CUSTOM, label: labels.customSearch }];
        const kind = controlKind(key, value, options);
        // Ports are per profile: resetting them would make profiles clash.
        const hasDefault = "default" in doc && !MACHINE_KEYS.includes(key);
        return {
          key,
          label: labels.keys[key] ?? key,
          help: doc.help,
          hint: doc.values,
          description: labels.descriptions?.[key] ?? "",
          kind,
          value,
          options,
          defaultValue: hasDefault ? doc.default : undefined,
          defaultLabel: hasDefault ? displayValue(doc.default, options, lang) : "",
          isDefault: !hasDefault || sameValue(value, doc.default),
        };
      }),
  })).filter((g) => g.fields.length > 0);
}

/**
 * Whether two setting values are equal (objects compared by content).
 * @param {unknown} a
 * @param {unknown} b
 */
export function sameValue(a, b) {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * A setting value as shown to the user: the option label for a choice,
 * Oui/Non (Yes/No) for a switch, `{}` for an empty object.
 * @param {unknown} value
 * @param {Array<{value: string, label: string}> | undefined} options
 * @param {"fr" | "en"} lang
 * @returns {string}
 */
export function displayValue(value, options, lang) {
  const option = Array.isArray(options) ? options.find((o) => o.value === value) : undefined;
  if (option) return option.label;
  if (typeof value === "boolean") return lang === "fr" ? (value ? "Activé" : "Désactivé") : value ? "On" : "Off";
  if (value !== null && typeof value === "object") return JSON.stringify(value);
  return String(value ?? "");
}

/**
 * Read a raw form value back into the type the daemon expects.
 * @param {"select" | "toggle" | "color" | "number" | "json" | "text"} kind
 * @param {string | boolean} raw
 * @returns {{ ok: true, value: unknown } | { ok: false, error: string }}
 */
export function parseField(kind, raw) {
  switch (kind) {
    case "toggle":
      return { ok: true, value: Boolean(raw) };
    case "number": {
      const n = Number(raw);
      return Number.isInteger(n) ? { ok: true, value: n } : { ok: false, error: `${raw} is not a whole number` };
    }
    case "json":
      try {
        const value = JSON.parse(String(raw || "{}"));
        return value && typeof value === "object" && !Array.isArray(value) ? { ok: true, value } : { ok: false, error: "expected an object" };
      } catch (err) {
        return { ok: false, error: String(err?.message ?? err) };
      }
    default:
      return { ok: true, value: String(raw).trim() };
  }
}

/** Messages of {@link validateField}, per language. */
const INVALID = Object.freeze({
  fr: {
    url: "Une adresse complète est attendue (https://…), ou « start ».",
    search: "Une adresse http(s) contenant {q} à la place des mots cherchés est attendue.",
    folder: "Un chemin complet est attendu (ex. D:\\Téléchargements), ou rien.",
    htmlFile: "Le chemin complet d'un fichier .html est attendu (ex. D:\\OneDrive\\favoris.html), ou rien.",
    hosts: "Des noms de sites séparés par des virgules (ex. mail.exemple.fr).",
    color: "Une couleur #rrggbb est attendue.",
    range: (min, max) => `Un nombre entier entre ${min} et ${max} est attendu.`,
  },
  en: {
    url: "A full address is expected (https://…), or \"start\".",
    search: "An http(s) address containing {q} where the search words go is expected.",
    folder: "A full path is expected (e.g. D:\\Downloads), or nothing.",
    htmlFile: "The full path of an .html file is expected (e.g. D:\\OneDrive\\bookmarks.html), or nothing.",
    hosts: "Site names separated by commas (e.g. mail.example.org).",
    color: "A #rrggbb colour is expected.",
    range: (min, max) => `A whole number between ${min} and ${max} is expected.`,
  },
});

/** Accepted ranges of the number settings (same as the launcher's). */
export const RANGES = Object.freeze({ history_days: [0, 3650], max_downloads: [0, 20], update_speed_limit: [0, 65535], font_size: [10, 32], ui_text_scale: [100, 200], backup_keep: [1, 30], backup_every: [1, 90], daemon_port: [1024, 65535], rdp_port: [1024, 65535] });

/**
 * Check a value as it is typed, before the launcher sees it: the message
 * to show next to the field, or `""` when the value is fine. The launcher
 * validates again on save; this only makes mistakes visible at once.
 * @param {string} key
 * @param {unknown} value the parsed value
 * @param {"fr" | "en"} lang
 * @returns {string}
 */
export function validateField(key, value, lang) {
  const m = INVALID[lang] ?? INVALID.en;
  const text = typeof value === "string" ? value.trim() : "";
  const isUrl = (s) => {
    try {
      return /^https?:$/.test(new URL(s).protocol);
    } catch {
      return false;
    }
  };
  switch (key) {
    case "homepage":
      return text === "start" || isUrl(text) ? "" : m.url;
    case "search":
      // Built-in engine names are plain words; a custom engine is a URL.
      return /^[a-z]+$/i.test(text) || (/\{q\}|%s/.test(text) && isUrl(text.replace(/\{q\}|%s/g, "x"))) ? "" : m.search;
    case "download_dir":
    case "backup_dir":
      return text === "" || /^([a-zA-Z]:[\\/]|\\\\|\/)/.test(text) ? "" : m.folder;
    case "bookmarks_file":
      return text === "" || (/^([a-zA-Z]:[\\/]|\\\\|\/)/.test(text) && /\.html?$/i.test(text)) ? "" : m.htmlFile;
    case "sleep_exceptions":
    case "keep_cookies":
    case "ua_compat":
    case "https_exceptions":
      return text
        .split(/[\s,]+/)
        .filter(Boolean)
        .every((h) => /^(https?:\/\/)?[a-z0-9.-]+\/?$/i.test(h))
        ? ""
        : m.hosts;
    case "accent":
      return /^#[0-9a-f]{6}$/i.test(text) ? "" : m.color;
    default: {
      const range = RANGES[key];
      if (!range) return "";
      const n = Number(value);
      return Number.isInteger(n) && n >= range[0] && n <= range[1] ? "" : m.range(range[0], range[1]);
    }
  }
}

/**
 * Whether a version string is a pre-release (`0.7.0-preview.1`).
 * @param {unknown} version
 */
export function isPreview(version) {
  return typeof version === "string" && /^v?\d+\.\d+\.\d+-/.test(version.trim());
}

/**
 * The status line of the agent log row: how many actions, and the newest.
 * @param {{ count?: number, entries?: object[] } | null} log `browser.agent.log.get`
 * @param {"fr" | "en"} lang
 * @returns {string}
 */
export function agentLogLine(log, lang) {
  const fr = lang === "fr";
  const count = Number(log?.count) || 0;
  if (count === 0) return fr ? "Aucune action d'agent enregistrée (tout reste sur ce PC)." : "No agent action recorded (everything stays on this PC).";
  const newest = log.entries?.[0];
  const what = newest ? agentLogEntry(newest, lang) : "";
  return fr ? `${count} dernière${count > 1 ? "s" : ""} action${count > 1 ? "s" : ""} · ${what}` : `${count} latest action${count > 1 ? "s" : ""} · ${what}`;
}

/**
 * One agent-log entry as a line: time, action, target, status.
 * @param {{ time?: number, action?: string, target?: string, status?: string, origin?: string, agent?: string, textLength?: number }} entry
 * @param {"fr" | "en"} lang
 * @returns {string}
 */
export function agentLogEntry(entry, lang) {
  // Local time, as the user's clock shows it.
  const at = new Date(entry?.time);
  const pad = (n) => String(n).padStart(2, "0");
  const when = Number.isFinite(entry?.time) ? `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}` : "?";
  const parts = [when, entry?.agent, entry?.action, entry?.target, entry?.origin].filter((p) => typeof p === "string" && p);
  if (Number.isFinite(entry?.textLength)) parts.push(lang === "fr" ? `${entry.textLength} caractères tapés` : `${entry.textLength} characters typed`);
  if (entry?.status && entry.status !== "applied") parts.push(`(${entry.status})`);
  return parts.join(" · ");
}

/**
 * Extra words the settings search matches for a key (French and English),
 * so "pub", "uBlock", "VPN" or "pisteurs" find the right rows.
 */
export const SEARCH_ALIASES = Object.freeze({
  adblock: "ublock origin pub pubs publicité ads ad blocker bloqueur",
  blocker: "ublock origin pub pubs publicité ads listes lists annoyances cookies bandeaux",
  privacy: "protection pisteurs trackers empreinte fingerprinting strict paranoïaque paranoid vie privée",
  doh: "dns chiffré encrypted quad9 vpn résolveur resolver",
  https_only: "https sécurité http",
  safe_browsing: "sites dangereux malware hameçonnage phishing virus",
  tab_sleep: "veille sleep décharger unload onglets tabs mémoire ram",
  awake_tabs: "budget mémoire memory ram limite limit onglets tabs chargés loaded veille sleep",
  memory: "ram mémoire économe saver extrême extreme ultra-léger ultra-light léger light performance",
  ai_endpoint: "ia ai assistant chatgpt openai openrouter mistral groq ollama clé api key llm",
  ai_model: "ia ai assistant modèle model gpt llama mistral llm",
  clear_on_exit: "effacer fermeture cookies historique",
  keep_cookies: "connecté connexion compte google cookies garder signed in",
  mica: "transparence translucide windows 11 fond backdrop",
  primary_password: "mot de passe principal maître master primary password verrou lock",
  keep_error_log: "erreurs console journal log m03 traps garder persist redémarrage restart",
  max_downloads: "téléchargements simultanés limite file attente downloads simultaneous limit queue",
  bookmarks_file: "favoris bookmarks fichier file partage sync synchroniser onedrive dropbox html pc",
  daemon_token: "jeton token démon daemon sécurité security scripts agents programmes authentification auth",
  sync: "synchronisation synchroniser sync compte account autre appareil devices cloud envoyer onglet send tab",
  history_days: "historique durée conservation effacer jours history retention days",
  frame_rate: "hz fps images batterie battery fréquence refresh rate",
  translate_to: "traduction traduire langue translate translation language",
  locked: "verrou verrouiller famille enfant family parental lock",
  ua_compat: "user agent compatibilité chrome site refuse compatibility",
  https_exceptions: "http exception imprimante box routeur printer router insecure",
  update_speed_limit: "bande passante vitesse débit bandwidth speed limit",
  search: "moteur recherche engine google duckduckgo",
  search_suggestions: "suggestions recherche",
});

/**
 * The uBlock Origin lists that the Maximum blocker turns on, grouped for
 * display. Mirrors `personalize::MAX_BLOCKER_LISTS` (a Rust test compares
 * the ids); the regional list of {@link REGIONAL_BLOCKER_LISTS} comes on top.
 */
export const BLOCKER_LIST_GROUPS = Object.freeze([
  { fr: "Base", en: "Core", lists: [["user-filters", "My filters"], ["ublock-filters", "uBlock filters"], ["ublock-badware", "uBlock badware"], ["ublock-privacy", "uBlock privacy"], ["ublock-unbreak", "uBlock unbreak"], ["ublock-quick-fixes", "uBlock quick fixes"], ["easylist", "EasyList"]] },
  { fr: "Pistage", en: "Tracking", lists: [["easyprivacy", "EasyPrivacy"], ["adguard-spyware-url", "AdGuard URL Tracking"], ["plowe-0", "Peter Lowe"]] },
  { fr: "Sécurité", en: "Security", lists: [["urlhaus-1", "URLhaus (malware)"], ["curben-phishing", "Phishing URL Blocklist"], ["block-lan", "Block outsider intrusion into LAN"]] },
  { fr: "Bandeaux de cookies", en: "Cookie notices", lists: [["fanboy-cookiemonster", "EasyList Cookie"], ["ublock-cookies-easylist", "uBlock (EasyList cookies)"]] },
  { fr: "Réseaux sociaux", en: "Social", lists: [["fanboy-social", "Fanboy Social"]] },
  {
    fr: "Nuisances",
    en: "Annoyances",
    lists: [
      ["adguard-popup-overlays", "AdGuard Popup Overlays"], ["easylist-annoyances", "EasyList Annoyances"], ["easylist-chat", "EasyList Chat"], ["fanboy-ai-suggestions", "EasyList AI suggestions"],
      ["easylist-newsletters", "EasyList Newsletters"], ["easylist-notifications", "EasyList Notifications"], ["ublock-annoyances", "uBlock annoyances"],
    ],
  },
]);

/** uBlock Origin's regional lists by language, mirrored from `personalize::regional_blocker_lists`. */
export const REGIONAL_BLOCKER_LISTS = Object.freeze({
  fr: ["FRA-0"], de: ["DEU-0"], it: ["ITA-0"], es: ["spa-0", "spa-1"], pt: ["spa-1"], nl: ["NLD-0"], pl: ["POL-0", "POL-3"], ru: ["RUS-0"],
  uk: ["UKR-0"], tr: ["TUR-0"], ja: ["JPN-1"], zh: ["CHN-0"], sv: ["SWE-1"], cs: ["CZE-0"], sk: ["CZE-0"], el: ["GRC-0"], hu: ["HUN-0"],
  ko: ["KOR-1"], ro: ["ROU-1"], fi: ["FIN-0"], nb: ["NOR-0"], nn: ["NOR-0"], no: ["NOR-0"], he: ["ISR-0"], vi: ["VIE-1"], id: ["IDN-0"],
  bg: ["BGR-0"], hr: ["HRV-0"], ar: ["ara-0"],
});

/**
 * What the Maximum blocker turns on, for the settings page: the grouped
 * lists plus the regional one for `language` (`auto` uses `systemLanguage`).
 * Null when the blocker is not Maximum or the ad blocker is off (uBlock
 * then keeps its own defaults, or is absent).
 * @param {{ blocker?: string, adblock?: boolean, language?: string }} config
 * @param {"fr" | "en"} lang
 * @param {string} [systemLanguage] e.g. `navigator.language`
 * @returns {{ count: number, groups: { title: string, names: string[] }[] } | null}
 */
export function blockerLists(config, lang, systemLanguage = "") {
  if (config?.blocker !== "max" || config?.adblock === false) return null;
  const named = (id, name) => (lang === "fr" && id === "user-filters" ? "Mes filtres" : name);
  const groups = BLOCKER_LIST_GROUPS.map((g) => ({ title: lang === "fr" ? g.fr : g.en, names: g.lists.map(([id, name]) => named(id, name)) }));
  const language = !config.language || config.language === "auto" ? systemLanguage : config.language;
  const regional = REGIONAL_BLOCKER_LISTS[String(language ?? "").split(/[-_]/)[0].toLowerCase()] ?? [];
  if (regional.length) groups.push({ title: lang === "fr" ? "Votre langue" : "Your language", names: [...regional] });
  return { count: groups.reduce((n, g) => n + g.names.length, 0), groups };
}

/** What lowering each protection costs, as told before saving. */
export const WEAKENED_COST = Object.freeze({
  fr: {
    privacy: "niveau Équilibré : moins de pisteurs et de scripts d'empreinte bloqués qu'en Strict",
    adblock: "aucun bloqueur : publicités, pisteurs et domaines malveillants se chargent",
    blocker: "listes standard : moins de pisteurs, bandeaux de cookies et nuisances bloqués",
    https_only: "les pages en HTTP simple se chargent sans demander",
    safe_browsing: "plus d'avertissement avant les sites et téléchargements dangereux",
    doh: "DNS non chiffré (votre réseau ou votre VPN voit chaque site)",
    sync: "Firefox Sync copie favoris, historique et mots de passe (chiffrés) sur un serveur",
    https_exceptions: "certains sites se chargent en HTTP simple, lisible et modifiable sur le réseau",
    prefs: "des réglages Gecko personnalisés peuvent annuler n'importe quelle protection",
  },
  en: {
    privacy: "balanced level: fewer trackers and fingerprinting scripts blocked than with strict",
    adblock: "no content blocker: ads, trackers and malware domains load",
    blocker: "standard lists: fewer trackers, cookie notices and annoyances blocked",
    https_only: "plain-HTTP pages load without asking",
    safe_browsing: "no warning before dangerous sites and downloads",
    doh: "DNS requests are not encrypted (your network or VPN provider sees each site)",
    sync: "Firefox Sync copies bookmarks, history and passwords (encrypted) to a server",
    https_exceptions: "some sites load over plain HTTP, readable and modifiable on the network",
    prefs: "custom Gecko prefs can override any protection",
  },
});

/**
 * The protections a change set would newly lower, each with what it costs:
 * the settings page asks before saving them.
 * @param {Record<string, unknown>} before saved settings
 * @param {Record<string, unknown>} diff the changes about to be sent
 * @param {"fr" | "en"} lang
 * @returns {{ key: string, cost: string }[]}
 */
export function loweredBy(before, diff, lang) {
  const old = new Set(weakenedKeys(before));
  const costs = WEAKENED_COST[lang] ?? WEAKENED_COST.en;
  const after = { ...before, ...diff };
  // Switching to uBlock Origin Lite also removes uBlock Origin and the
  // filters kept in it: asked even when the lists were already standard.
  const toLite = after.blocker === "lite" && before?.blocker !== "lite" && after.adblock !== false;
  if (toLite) old.delete("blocker");
  return weakenedKeys(after)
    .filter((k) => !old.has(k))
    .map((key) => ({ key, cost: key === "blocker" && toLite ? (LITE_COST[lang] ?? LITE_COST.en) : costs[key] }));
}

/** What switching to uBlock Origin Lite costs, as told before saving. */
export const LITE_COST = Object.freeze({
  fr: "uBlock Origin Lite : pas de filtrage dynamique, moins de listes ; uBlock Origin et vos filtres sont supprimés",
  en: "uBlock Origin Lite: no dynamic filtering, fewer lists; uBlock Origin and your filters in it are removed",
});

/**
 * The keys whose value changed, ready for `browser.config.set`.
 * @param {Record<string, unknown>} before
 * @param {Record<string, unknown>} after
 * @returns {Record<string, unknown>}
 */
export function changes(before, after) {
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const [key, value] of Object.entries(after ?? {})) {
    if (JSON.stringify(canonical(value)) !== JSON.stringify(canonical(before?.[key]))) out[key] = value;
  }
  return out;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, canonical(value[k])]));
  }
  return value;
}

/**
 * Human-readable size: `512 o`, `3.4 Mo` (FR) or `3.4 MB` (EN).
 * @param {number} bytes
 * @param {"fr" | "en"} lang
 */
export function humanSize(bytes, lang) {
  const units = lang === "fr" ? ["o", "Ko", "Mo", "Go"] : ["B", "KB", "MB", "GB"];
  let value = Math.max(0, Number(bytes) || 0);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const text = unit === 0 ? String(Math.round(value)) : value.toFixed(1);
  return `${lang === "fr" ? text.replace(".", ",") : text} ${units[unit]}`;
}

/**
 * Rows for the backups list, newest first as the launcher returns them.
 * @param {any} list `browser.backup.list` result (unchecked)
 * @param {"fr" | "en"} lang
 * @returns {{ name: string, title: string, detail: string, pending: boolean }[]}
 */
export function backupRows(list, lang) {
  const L = LABELS[lang] ?? LABELS.en;
  const items = Array.isArray(list?.backups) ? list.backups : [];
  const pendingName = list?.pending?.action === "restore" ? list.pending.name : null;
  const locale = lang === "fr" ? "fr-FR" : "en-GB";
  return items
    .filter((b) => b && typeof b.name === "string")
    .map((b) => {
      const label = String(b.label ?? "");
      const kind = label.startsWith("before-gecko") ? "before-gecko" : label.replace(/-\d+$/, "");
      const date = Number.isFinite(b.taken) && b.taken > 0
        ? new Date(b.taken * 1000).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })
        : b.name;
      const engine = kind === "before-gecko" ? ` ${label.slice("before-gecko-".length)}` : "";
      return {
        name: b.name,
        title: date,
        detail: `${L.backupLabels[kind] ?? label}${engine} · ${humanSize(b.bytes, lang)}`,
        pending: b.name === pendingName,
      };
    });
}

/** Settings that describe this machine rather than the user's taste. */
export const MACHINE_KEYS = Object.freeze(["daemon_port", "rdp_port", "shortcuts", "backup_dir", "bookmarks_file"]);

/**
 * The portable part of a config, for "Export": machine-specific keys left out.
 * @param {Record<string, unknown>} config
 */
export function exportConfig(config) {
  const out = { _comment: "OxideFox settings — import them from Settings > Import…" };
  for (const [key, value] of Object.entries(config ?? {})) {
    if (!MACHINE_KEYS.includes(key) && !key.startsWith("_")) out[key] = value;
  }
  return out;
}

/**
 * Values to import from an exported file (or a whole config.json): only known,
 * portable keys are kept; the rest is reported as ignored.
 * @param {string} text
 * @param {string[]} knownKeys
 * @returns {{ values: Record<string, unknown>, ignored: string[] }}
 * @throws {Error} when the text is not a JSON object
 */
export function importValues(text, knownKeys) {
  const doc = JSON.parse(String(text ?? "").replace(/^\uFEFF/, ""));
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new Error("not an object");
  /** @type {Record<string, unknown>} */
  const values = {};
  const ignored = [];
  for (const [key, value] of Object.entries(doc)) {
    if (key.startsWith("_")) continue;
    if (knownKeys.includes(key) && !MACHINE_KEYS.includes(key)) values[key] = value;
    else ignored.push(key);
  }
  return { values, ignored };
}

/**
 * Lower-case, accent-free text for matching ("Thème" → "theme").
 * @param {string} text
 */
export function fold(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/**
 * Whether `text` contains every word of `query` (accents and case ignored).
 * An empty query matches everything.
 * @param {string} text
 * @param {string} query
 */
export function matchesQuery(text, query) {
  const haystack = fold(text);
  return fold(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}
