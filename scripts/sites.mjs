#!/usr/bin/env node
/**
 * sites.mjs — "no broken sites": popular sites loaded in the real browser.
 *
 * `scripts/browser-e2e.mjs --site-check` opens every site of `TOP_SITES`
 * in OxideFox as users get it (uBlock Origin with its Maximum lists, or
 * without uBlock with `--adblock off`), runs `SITE_PROBE` in the page and
 * prints one line per site:
 *
 *     browser-e2e: site-check <label> <url> {json}
 *
 * This file classifies those probes (`siteVerdict`), and as a command
 * (`node scripts/sites.mjs sites.log [--summary file]`) it prints a table
 * and exits 1 when too many sites are broken (`siteGate`):
 *
 * - **error**: an error page (DNS, TLS, connection), or Marionette could
 *   not load the page;
 * - **blank**: the page loaded but shows almost nothing (no text, no image,
 *   no video): what a blocker that breaks a site usually leaves;
 * - **wall**: a bot check or "access denied" page. CI runs from a data
 *   centre, which many sites challenge; it is reported, not counted;
 * - **ok**: everything else.
 *
 * A site broken with uBlock but fine without it is the signal that matters
 * most (a filter breaks it): the gate allows at most `UBLOCK_ONLY_BUDGET`.
 */
import { readFileSync, appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Popular sites, worldwide and in France, none needing an account to show
 * their first page. Order: the most visited first.
 */
export const TOP_SITES = Object.freeze([
  "https://www.google.com/",
  "https://www.youtube.com/",
  "https://www.facebook.com/",
  "https://www.wikipedia.org/",
  "https://www.instagram.com/",
  "https://www.reddit.com/",
  "https://www.bing.com/",
  "https://x.com/",
  "https://www.amazon.com/",
  "https://www.yahoo.com/",
  "https://duckduckgo.com/",
  "https://www.linkedin.com/",
  "https://www.netflix.com/",
  "https://www.microsoft.com/",
  "https://www.apple.com/",
  "https://github.com/",
  "https://stackoverflow.com/questions",
  "https://www.twitch.tv/",
  "https://www.ebay.com/",
  "https://www.tiktok.com/",
  "https://www.pinterest.com/",
  "https://www.paypal.com/",
  "https://www.spotify.com/",
  "https://discord.com/",
  "https://zoom.us/",
  "https://www.office.com/",
  "https://www.adobe.com/",
  "https://wordpress.com/",
  "https://medium.com/",
  "https://www.quora.com/",
  "https://www.imdb.com/",
  "https://www.booking.com/",
  "https://www.airbnb.com/",
  "https://www.tripadvisor.com/",
  "https://www.cnn.com/",
  "https://www.bbc.com/news",
  "https://www.nytimes.com/",
  "https://www.theguardian.com/international",
  "https://www.espn.com/",
  "https://weather.com/",
  "https://www.canva.com/",
  "https://www.dropbox.com/",
  "https://www.mozilla.org/",
  "https://www.amazon.fr/",
  "https://www.lemonde.fr/",
  "https://www.lefigaro.fr/",
  "https://www.francetvinfo.fr/",
  "https://www.leboncoin.fr/",
  "https://www.orange.fr/",
  "https://www.free.fr/",
  "https://www.service-public.fr/",
  "https://www.impots.gouv.fr/",
  "https://www.ameli.fr/",
  "https://www.sncf-connect.com/",
  "https://www.doctolib.fr/",
  "https://www.laposte.fr/",
  "https://www.allocine.fr/",
  "https://www.marmiton.org/",
  "https://www.ouest-france.fr/",
  "https://www.rust-lang.org/",
  "https://www.whatsapp.com/",
  "https://telegram.org/",
  "https://chatgpt.com/",
  "https://www.naver.com/",
  "https://www.samsung.com/",
  "https://www.aliexpress.com/",
  "https://www.walmart.com/",
  "https://www.etsy.com/",
  "https://www.indeed.com/",
  "https://www.salesforce.com/",
  "https://www.nvidia.com/",
  "https://www.cloudflare.com/",
  "https://www.foxnews.com/",
  "https://www.washingtonpost.com/",
  "https://www.reuters.com/",
  "https://www.forbes.com/",
  "https://www.bloomberg.com/",
  "https://news.ycombinator.com/",
  "https://www.fandom.com/",
  "https://www.roblox.com/",
  "https://store.steampowered.com/",
  "https://www.epicgames.com/",
  "https://www.deepl.com/translator",
  "https://translate.google.com/",
  "https://www.google.com/maps",
  "https://www.openstreetmap.org/",
  "https://www.notion.so/",
  "https://www.figma.com/",
  "https://gitlab.com/explore",
  "https://www.npmjs.com/",
  "https://developer.mozilla.org/en-US/",
  "https://www.20minutes.fr/",
  "https://www.liberation.fr/",
  "https://www.cdiscount.com/",
  "https://www.fnac.com/",
  "https://www.francetravail.fr/",
  "https://www.caf.fr/",
  "https://www.boursorama.com/",
  // Sign-in pages: they must render with uBlock (signing in is not tried).
  "https://accounts.google.com/",
  "https://login.microsoftonline.com/",
]);

/** Sites broken (error or blank) with uBlock but fine without it. */
export const UBLOCK_ONLY_BUDGET = 2;
/** Share of the checked sites that may be broken, walls left out. */
export const BROKEN_SHARE_BUDGET = 0.15;

/**
 * Consent managers whose banner is told apart by its own element (name,
 * CSS selector): OneTrust, Didomi, Cookiebot, Quantcast, Funding Choices
 * (Google), Sourcepoint, Usercentrics, TrustArc, consentmanager, Axeptio,
 * CookieYes, Osano / Cookie Consent.
 */
export const CONSENT_SELECTORS = Object.freeze([
  ["onetrust", "#onetrust-banner-sdk, #onetrust-pc-sdk"],
  ["didomi", "#didomi-notice, #didomi-popup, .didomi-popup-container"],
  ["cookiebot", "#CybotCookiebotDialog"],
  ["quantcast", "#qc-cmp2-container, .qc-cmp2-container"],
  ["funding-choices", ".fc-consent-root"],
  ["sourcepoint", "[id^='sp_message_container']"],
  ["usercentrics", "#usercentrics-root, #usercentrics-cmp-ui"],
  ["trustarc", "#truste-consent-track, #truste-consent-content"],
  ["consentmanager", "#cmpbox"],
  ["axeptio", "#axeptio_overlay .axeptio_mount, #axeptio_main_button"],
  ["cookieyes", ".cky-consent-container"],
  ["cookieconsent", ".cc-window, #cc-main .cm"],
]);

/**
 * Content script (the body of a function) run in each loaded page: what is
 * on screen, enough to tell a working page from a blank or an error one,
 * and whether a cookie banner shows.
 */
export const SITE_PROBE = `
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.display !== "none" && s.visibility !== "hidden" && Number(s.opacity) > 0.05;
  };
  const body = document.body;
  const text = body ? (body.innerText || "").replace(/\\s+/g, " ").trim() : "";
  const media = [...document.querySelectorAll("img, video, canvas, svg, picture, iframe")].filter(visible).length;
  // A cookie-consent banner on screen: a known consent manager, else a
  // fixed or dialog box with a button that talks about cookies.
  let consent = null;
  for (const [name, selector] of ${JSON.stringify(CONSENT_SELECTORS)}) {
    const el = document.querySelector(selector);
    if (el && visible(el)) {
      consent = name;
      break;
    }
  }
  if (!consent && body) {
    const boxes = document.querySelectorAll("body > *, body > * > *, [role=dialog], [aria-modal=true], dialog[open]");
    for (const el of [...boxes].slice(0, 400)) {
      const st = getComputedStyle(el);
      const boxy = st.position === "fixed" || st.position === "sticky" || el.matches("[role=dialog], [aria-modal=true], dialog");
      if (!boxy || !visible(el) || !el.querySelector("button, [role=button]")) continue;
      if (/cookie|consent|gdpr|rgpd|traceurs|privacy choices|vos choix/i.test((el.innerText || "").slice(0, 3000))) {
        consent = "text";
        break;
      }
    }
  }
  return {
    consent,
    uri: String(document.documentURI || "").slice(0, 120),
    title: String(document.title || "").slice(0, 120),
    ready: document.readyState,
    text: text.length,
    head: text.slice(0, 160),
    media,
    elements: body ? body.getElementsByTagName("*").length : 0,
  };
`;

/** Words of bot checks and refusals: such a page is a wall, not a break. */
const WALL = /just a moment|attention required|access denied|accès refusé|captcha|are you a robot|not a robot|unusual traffic|verify you are human|pardon our interruption|request blocked|too many requests|vous avez été bloqué|you have been blocked|please enable js and disable any ad blocker|checking your browser/i;

/**
 * The verdict for one site.
 * @param {{ uri?: string, title?: string, text?: number, head?: string, media?: number, elements?: number } | null} probe
 * @param {string} [navError] Marionette's error, if the load failed
 * @returns {"ok" | "blank" | "error" | "wall"}
 */
export function siteVerdict(probe, navError = "") {
  if (!probe) return "error";
  const uri = String(probe.uri ?? "");
  if (/^about:(neterror|certerror|blocked|tabcrashed)/.test(uri)) return "error";
  if (WALL.test(`${probe.title ?? ""} ${probe.head ?? ""}`)) return "wall";
  if ((probe.text ?? 0) < 40 && (probe.media ?? 0) < 2) return navError && !/timeout/i.test(navError) ? "error" : "blank";
  return "ok";
}

/**
 * The site-check lines of a log, by label then URL.
 * @param {string} log
 * @returns {Map<string, Map<string, { verdict: string, probe: object | null, error: string }>>}
 */
export function parseSiteLog(log) {
  const runs = new Map();
  for (const line of String(log).split("\n")) {
    const m = line.match(/site-check (\S+) (https?:\/\/\S+) (\{.*\})\s*$/);
    if (!m) continue;
    let data;
    try {
      data = JSON.parse(m[3]);
    } catch {
      continue;
    }
    if (!runs.has(m[1])) runs.set(m[1], new Map());
    runs.get(m[1]).set(m[2], { verdict: siteVerdict(data.probe ?? null, data.error ?? ""), probe: data.probe ?? null, error: data.error ?? "" });
  }
  return runs;
}

/**
 * Cookie banners on screen without and with uBlock (information, not a
 * gate: CI runners are not in the EU, so many sites never show their EU
 * banner there).
 * @param {Map<string, { verdict: string, probe: object | null }>} without
 * @param {Map<string, { verdict: string, probe: object | null }>} withBlocker
 * @returns {string}
 */
export function consentLine(without, withBlocker) {
  const shown = (sites) => [...sites].filter(([, r]) => r.verdict === "ok" && r.probe?.consent).map(([url]) => url);
  const before = shown(without);
  const after = new Set(shown(withBlocker));
  const removed = before.filter((url) => !after.has(url)).length;
  const kept = before.filter((url) => after.has(url)).map((url) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""));
  return `info cookie banners on screen: ${before.length} without uBlock, ${after.size} with it (${removed} removed by uBlock${kept.length ? `; still shown: ${kept.join(", ")}` : ""}; runners outside the EU see fewer)`;
}

/**
 * Pass or fail: the broken share of each run, and the sites only uBlock
 * breaks (a run labelled `…+ublock` against the same label without it).
 * @param {ReturnType<typeof parseSiteLog>} runs
 * @returns {{ ok: boolean, lines: string[] }}
 */
export function siteGate(runs) {
  const lines = [];
  let ok = runs.size > 0;
  if (!ok) lines.push("no site-check lines: the check did not run");
  for (const [label, sites] of runs) {
    const counts = { ok: 0, blank: 0, error: 0, wall: 0 };
    for (const { verdict } of sites.values()) counts[verdict] += 1;
    const checked = sites.size - counts.wall;
    const broken = counts.blank + counts.error;
    const share = checked ? broken / checked : 1;
    const pass = share <= BROKEN_SHARE_BUDGET;
    ok &&= pass;
    lines.push(`${pass ? "ok  " : "FAIL"} ${label}: ${counts.ok} ok, ${counts.blank} blank, ${counts.error} error, ${counts.wall} bot walls (${(share * 100).toFixed(0)}% broken, budget ${BROKEN_SHARE_BUDGET * 100}%)`);
    for (const [url, r] of sites) if (r.verdict === "blank" || r.verdict === "error") lines.push(`       ${r.verdict} ${url}${r.error ? ` (${r.error.slice(0, 80)})` : ""}`);
  }
  for (const [label, sites] of runs) {
    if (!label.endsWith("+ublock")) continue;
    const without = runs.get(label.replace(/\+ublock$/, ""));
    if (!without) continue;
    const only = [...sites].filter(([url, r]) => (r.verdict === "blank" || r.verdict === "error") && without.get(url)?.verdict === "ok").map(([url]) => url);
    const pass = only.length <= UBLOCK_ONLY_BUDGET;
    ok &&= pass;
    lines.push(`${pass ? "ok  " : "FAIL"} broken only with uBlock: ${only.length} (budget ${UBLOCK_ONLY_BUDGET})${only.length ? `: ${only.join(", ")}` : ""}`);
    lines.push(consentLine(without, sites));
  }
  return { ok, lines };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [file, flag, out] = process.argv.slice(2);
  if (!file) {
    console.error("usage: node scripts/sites.mjs <site-check log> [--summary <file>]");
    process.exit(2);
  }
  const { ok, lines } = siteGate(parseSiteLog(readFileSync(file, "utf8")));
  for (const line of lines) process.stdout.write(`${line}\n`);
  if (flag === "--summary" && out) appendFileSync(out, `### Popular sites in the real browser\n\n\`\`\`\n${lines.join("\n")}\n\`\`\`\n`);
  process.exit(ok ? 0 : 1);
}
