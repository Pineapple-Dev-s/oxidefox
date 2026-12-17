// @ts-check
/**
 * protection-model.mjs
 *
 * The protection state at a glance, from the launcher's settings
 * (`browser.config.get` → `config`): one source for the settings page's
 * Protection card, the start page's "protection lowered" banner and the
 * sidebar's status line. Pure and dependency-free, so the start page stays
 * light.
 */

/**
 * The protections `config` lowers below OxideFox's defaults, in the
 * launcher's order (mirrors `config::weakened`). A stronger choice than the
 * default is not listed.
 * @param {Record<string, unknown> | null | undefined} config
 * @returns {string[]}
 */
export function weakenedKeys(config) {
  const c = config ?? {};
  const out = [];
  if (c.privacy === "balanced") out.push("privacy");
  if (c.adblock === false) out.push("adblock");
  else if (c.blocker !== undefined && c.blocker !== "max") out.push("blocker");
  if (c.https_only === false) out.push("https_only");
  if (c.safe_browsing === false) out.push("safe_browsing");
  if (c.doh === "off") out.push("doh");
  if (typeof c.sync === "string" && c.sync !== "off") out.push("sync");
  if (typeof c.https_exceptions === "string" && c.https_exceptions.trim() !== "") out.push("https_exceptions");
  if (c.prefs && typeof c.prefs === "object" && Object.keys(c.prefs).length > 0) out.push("prefs");
  return out;
}

const TEXT = Object.freeze({
  en: {
    title: "Protection",
    strong: "Full protection",
    lowered: (n) => `${n} protection${n === 1 ? "" : "s"} lowered`,
    level: "Level",
    levels: { balanced: "Balanced", strict: "Strict", paranoid: "Paranoid" },
    blocker: "Blocker",
    blockerOff: "Off",
    blockerMax: "Maximum",
    blockerStandard: "Standard lists",
    blockerLite: "uBlock Origin Lite",
    dns: "Encrypted DNS",
    off: "Off",
    https: "HTTPS",
    httpsOnly: "HTTPS-Only",
    httpsFirst: "HTTPS-First",
    safe: "Safe Browsing",
    on: "On",
    prefs: "Custom prefs",
    prefsCount: (n) => `${n} (may override protections)`,
    agents: "AI agents",
    agentsRules: (n) => (n ? `${n} site rule${n === 1 ? "" : "s"}` : "Ask on every site"),
    banner: (n) => `Protection lowered (${n}): nothing is lowered silently — review it in Settings.`,
    short: (n) => (n ? `Protection: ${n} lowered` : "Protection: full"),
  },
  fr: {
    title: "Protection",
    strong: "Protection complète",
    lowered: (n) => `${n} protection${n === 1 ? "" : "s"} affaiblie${n === 1 ? "" : "s"}`,
    level: "Niveau",
    levels: { balanced: "Équilibré", strict: "Strict", paranoid: "Paranoïaque" },
    blocker: "Bloqueur",
    blockerOff: "Désactivé",
    blockerMax: "Maximum",
    blockerStandard: "Listes standard",
    blockerLite: "uBlock Origin Lite",
    dns: "DNS chiffré",
    off: "Désactivé",
    https: "HTTPS",
    httpsOnly: "HTTPS uniquement",
    httpsFirst: "HTTPS d'abord",
    safe: "Navigation sécurisée",
    on: "Activée",
    prefs: "Préférences personnalisées",
    prefsCount: (n) => `${n} (peuvent annuler des protections)`,
    agents: "Agents IA",
    agentsRules: (n) => (n ? `${n} règle${n === 1 ? "" : "s"} par site` : "Demande sur chaque site"),
    banner: (n) => `Protection affaiblie (${n}) : rien n'est affaibli en silence — vérifiez dans les Réglages.`,
    short: (n) => (n ? `Protection : ${n} affaiblie${n === 1 ? "" : "s"}` : "Protection : complète"),
  },
});

/**
 * Texts in `lang` (French when it starts with `fr`, English otherwise).
 * @param {string} [lang]
 */
function textFor(lang) {
  return String(lang ?? "").toLowerCase().startsWith("fr") ? TEXT.fr : TEXT.en;
}

/**
 * The Protection card: a headline and one row per protection with its real
 * value and whether it is at OxideFox's level (`ok: false` = lowered).
 * @param {Record<string, unknown> | null | undefined} config
 * @param {string} [lang]
 * @returns {{ title: string, state: "full" | "lowered", headline: string, weakened: string[],
 *   rows: { key: string, label: string, value: string, ok: boolean }[] }}
 */
export function protectionCard(config, lang = "en") {
  const t = textFor(lang);
  const c = config ?? {};
  const weak = new Set(weakenedKeys(c));
  const privacy = typeof c.privacy === "string" ? c.privacy : "strict";
  const prefsCount = c.prefs && typeof c.prefs === "object" ? Object.keys(c.prefs).length : 0;
  const rules = c.agent_permissions && typeof c.agent_permissions === "object" ? Object.keys(c.agent_permissions).length : 0;
  const rows = [
    { key: "privacy", label: t.level, value: t.levels[privacy] ?? privacy, ok: !weak.has("privacy") },
    {
      key: c.adblock === false ? "adblock" : "blocker",
      label: t.blocker,
      value: c.adblock === false ? t.blockerOff : c.blocker === undefined || c.blocker === "max" ? t.blockerMax : c.blocker === "lite" ? t.blockerLite : t.blockerStandard,
      ok: !weak.has("adblock") && !weak.has("blocker"),
    },
    { key: "doh", label: t.dns, value: c.doh === "off" ? t.off : typeof c.doh === "string" ? c.doh : "quad9", ok: !weak.has("doh") },
    { key: "https_only", label: t.https, value: c.https_only === false ? t.httpsFirst : t.httpsOnly, ok: !weak.has("https_only") },
    { key: "safe_browsing", label: t.safe, value: c.safe_browsing === false ? t.off : t.on, ok: !weak.has("safe_browsing") },
  ];
  if (prefsCount) rows.push({ key: "prefs", label: t.prefs, value: t.prefsCount(prefsCount), ok: false });
  rows.push({ key: "agent_permissions", label: t.agents, value: t.agentsRules(rules), ok: true });
  const weakened = [...weak];
  return {
    title: t.title,
    state: weakened.length ? "lowered" : "full",
    headline: weakened.length ? t.lowered(weakened.length) : t.strong,
    weakened,
    rows,
  };
}

/**
 * The start page's banner text when protections are lowered, else `null`.
 * @param {Record<string, unknown> | null | undefined} config
 * @param {string} [lang]
 * @returns {string | null}
 */
export function loweredBanner(config, lang = "en") {
  if (!config) return null;
  const n = weakenedKeys(config).length;
  return n ? textFor(lang).banner(n) : null;
}

/**
 * A short status line for the sidebar (`Protection: full`).
 * @param {Record<string, unknown> | null | undefined} config
 * @param {string} [lang]
 * @returns {string}
 */
export function protectionLine(config, lang = "en") {
  return textFor(lang).short(weakenedKeys(config).length);
}
