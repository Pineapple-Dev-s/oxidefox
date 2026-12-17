// @ts-check
/**
 * tools-model.mjs — pure rules behind the HUD's everyday tools (command
 * bar, Alt+K): forget a site, a page table as CSV, the page's speed
 * figures, a full-page capture, "remind me tomorrow", page watches and the
 * Zen mode's distraction block. The background page runs them with the
 * WebExtension APIs; everything here is unit-tested in Node.
 */

/**
 * The host names to clear when forgetting the site of `url`: its host and
 * the `www.` twin (Firefox clears site data host by host). Null for
 * anything but a web page.
 * @param {string} url
 * @returns {{ host: string, hostnames: string[] } | null}
 */
export function forgetTargets(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol) || !u.hostname) return null;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const bare = host.replace(/^www\./, "");
  const hostnames = [...new Set([host, bare, /^[\d.]+$|:/.test(bare) ? bare : `www.${bare}`])];
  return { host: bare, hostnames };
}

/**
 * Whether a history entry belongs to one of `hostnames`.
 * @param {string} url
 * @param {string[]} hostnames
 * @returns {boolean}
 */
export function onHosts(url, hostnames) {
  try {
    return hostnames.includes(new URL(url).hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Rows and columns read from a page table at most. */
export const TABLE_LIMITS = Object.freeze({ rows: 5000, cols: 100 });

/**
 * Code run in the page: the cells of the table holding the selection, else
 * of the biggest table, as text (`null` when the page has no table).
 */
export const TABLE_PROBE = `(() => {
  const tables = [...document.querySelectorAll("table")];
  if (!tables.length) return null;
  const sel = getSelection();
  const node = sel && sel.anchorNode ? (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement) : null;
  const picked = (node && node.closest && node.closest("table")) || tables.reduce((a, b) => (b.rows.length * (b.rows[0] ? b.rows[0].cells.length : 0) > a.rows.length * (a.rows[0] ? a.rows[0].cells.length : 0) ? b : a));
  const caption = picked.caption ? picked.caption.innerText.trim() : "";
  const rows = [...picked.rows].slice(0, ${TABLE_LIMITS.rows}).map((r) => [...r.cells].slice(0, ${TABLE_LIMITS.cols}).map((c) => c.innerText.replace(/\\s+/g, " ").trim()));
  return { caption, rows, tables: tables.length };
})()`;

/**
 * Rows as CSV (RFC 4180: quotes doubled, fields with commas, quotes or
 * line breaks quoted, CRLF between rows). A cell that a spreadsheet would
 * run as a formula (`=`, `+`, `-`, `@`, tab, CR) gets a leading `'`, so a
 * page cannot plant a formula in the file.
 * @param {unknown[][]} rows
 * @returns {string}
 */
export function tableToCsv(rows) {
  const field = (value) => {
    let text = String(value ?? "");
    if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(?:[.,]\d+)?$/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return (Array.isArray(rows) ? rows : []).map((row) => (Array.isArray(row) ? row : []).map(field).join(",")).join("\r\n");
}

/**
 * A file name for a download from a page title: letters, digits, spaces
 * and dashes only, at most 60 characters.
 * @param {string} title
 * @param {string} ext
 * @returns {string}
 */
export function fileNameFor(title, ext) {
  const base =
    String(title ?? "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\w\s-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60)
      .trim() || "oxidefox";
  return `${base}.${ext}`;
}

/**
 * Code run in the page: the speed figures the browser already measured
 * (time to first byte, first and largest contentful paint, layout shift),
 * read from the performance timeline. Resolves within half a second.
 */
export const VITALS_PROBE = `new Promise((resolve) => {
  const out = { lcp: null, cls: 0, fcp: null, ttfb: null };
  const nav = performance.getEntriesByType("navigation")[0];
  if (nav) out.ttfb = Math.round(nav.responseStart - nav.startTime);
  const fcp = performance.getEntriesByName("first-contentful-paint")[0];
  if (fcp) out.fcp = Math.round(fcp.startTime);
  const watch = (type, f) => {
    try {
      new PerformanceObserver((list) => list.getEntries().forEach(f)).observe({ type, buffered: true });
    } catch (e) {}
  };
  watch("largest-contentful-paint", (e) => (out.lcp = Math.round(e.startTime)));
  watch("layout-shift", (e) => {
    if (!e.hadRecentInput) out.cls += e.value;
  });
  setTimeout(() => resolve({ ...out, cls: Math.round(out.cls * 1000) / 1000 }), 500);
})`;

/** Google's thresholds: [good up to, poor above]. */
export const VITALS_LIMITS = Object.freeze({ lcp: [2500, 4000], cls: [0.1, 0.25], fcp: [1800, 3000], ttfb: [800, 1800] });

/**
 * Each figure rated `good`, `needs-work` or `poor` (null: not measured),
 * and a one-line summary.
 * @param {{ lcp?: number | null, cls?: number | null, fcp?: number | null, ttfb?: number | null }} v
 * @param {string} [lang]
 * @returns {{ ratings: Record<string, string | null>, line: string }}
 */
export function vitalsVerdict(v, lang = "en") {
  const fr = /^fr\b/i.test(String(lang));
  /** @type {Record<string, string | null>} */
  const ratings = {};
  const parts = [];
  const words = fr ? { good: "bon", "needs-work": "à améliorer", poor: "mauvais" } : { good: "good", "needs-work": "needs work", poor: "poor" };
  for (const [key, [good, poor]] of Object.entries(VITALS_LIMITS)) {
    const value = v?.[key];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      ratings[key] = null;
      continue;
    }
    ratings[key] = value <= good ? "good" : value > poor ? "poor" : "needs-work";
    const shown = key === "cls" ? String(value) : `${(value / 1000).toFixed(2)} s`;
    parts.push(`${key.toUpperCase()} ${shown} (${words[ratings[key]]})`);
  }
  return { ratings, line: parts.length ? parts.join(" · ") : fr ? "Rien de mesuré sur cette page." : "Nothing measured on this page." };
}

/** Code run in the page: its full size in CSS pixels. */
export const PAGE_SIZE_PROBE = `({ width: Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0), height: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0) })`;

/** The tallest full-page capture (Gecko's canvas limit is 32767 px). */
export const MAX_CAPTURE = 16384;

/**
 * The rectangle and scale for a full-page capture: the whole page, scaled
 * down when it is taller than {@link MAX_CAPTURE} device pixels.
 * @param {{ width?: number, height?: number }} size CSS pixels
 * @param {number} [dpr]
 * @returns {{ rect: { x: number, y: number, width: number, height: number }, scale: number } | null}
 */
export function fullPagePlan(size, dpr = 1) {
  const width = Math.round(Number(size?.width) || 0);
  const height = Math.round(Number(size?.height) || 0);
  if (width <= 0 || height <= 0) return null;
  const ratio = Number(dpr) > 0 ? Number(dpr) : 1;
  const scale = Math.min(ratio, MAX_CAPTURE / height, MAX_CAPTURE / width);
  return { rect: { x: 0, y: 0, width, height }, scale: Math.floor(scale * 1000) / 1000 };
}

/**
 * Tomorrow at `hour` o'clock, local time (a reminder for "tomorrow").
 * @param {number} now ms
 * @param {number} [hour]
 * @returns {number} ms
 */
export function tomorrowAt(now, hour = 9) {
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
}

/** Reminders kept at most. */
export const MAX_REMINDERS = 100;

/**
 * Reminders split into those due now and those still waiting.
 * @template {{ due: number }} T
 * @param {T[]} list
 * @param {number} now
 * @returns {{ due: T[], waiting: T[] }}
 */
export function splitDue(list, now) {
  const items = Array.isArray(list) ? list.filter((r) => r && Number.isFinite(r.due)) : [];
  return { due: items.filter((r) => r.due <= now), waiting: items.filter((r) => r.due > now) };
}

/** Pages watched at most, and how often they are fetched again. */
export const WATCH_LIMITS = Object.freeze({ pages: 20, everyMs: 6 * 60 * 60 * 1000 });

/**
 * A fingerprint of a page's visible text (scripts, styles, tags, and
 * numbers that change on every load such as times removed), to tell
 * whether the page changed since the last look. FNV-1a, 32 bits.
 * @param {string} html
 * @returns {string}
 */
export function pageFingerprint(html) {
  const text = String(html ?? "")
    .replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${hash.toString(16).padStart(8, "0")}:${text.length}`;
}

/** Sites blocked while the Zen mode's focus timer runs (by default). */
export const DISTRACTIONS = Object.freeze(["youtube.com", "x.com", "twitter.com", "facebook.com", "instagram.com", "tiktok.com", "reddit.com", "twitch.tv", "netflix.com"]);

/**
 * Whether `url` is on a distracting site (the site or a subdomain).
 * @param {string} url
 * @param {readonly string[]} [sites]
 * @returns {boolean}
 */
export function isDistraction(url, sites = DISTRACTIONS) {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return sites.some((s) => host === s || host.endsWith(`.${s}`));
}

/**
 * The online editor for a code-hosting page: a GitHub repository, file or
 * pull request opens in github.dev (VS Code in the browser, same path), a
 * GitLab one in its Web IDE. Null elsewhere.
 * @param {string} url
 * @returns {string | null}
 */
export function editorUrl(url) {
  let u;
  try {
    u = new URL(String(url));
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (u.hostname === "github.com" && parts.length >= 2 && !["settings", "orgs", "marketplace", "explore", "notifications", "login", "search", "sponsors", "topics"].includes(parts[0])) {
    return `https://github.dev${u.pathname}`;
  }
  if (u.hostname === "gitlab.com" && parts.length >= 2) {
    const dash = parts.indexOf("-");
    const project = (dash > 0 ? parts.slice(0, dash) : parts).join("/");
    const rest = dash > 0 ? parts.slice(dash + 1) : [];
    // /-/blob/<ref>/<path> or /-/tree/<ref>/<path>
    if ((rest[0] === "blob" || rest[0] === "tree") && rest[1]) return `https://gitlab.com/-/ide/project/${project}/edit/${rest[1]}/-/${rest.slice(2).join("/")}`;
    return `https://gitlab.com/-/ide/project/${project}/edit`;
  }
  return null;
}

/**
 * The repository, file and line of a GitHub, GitLab or Codeberg page, to
 * find its local clone: `/owner/repo/blob/<ref>/<path>#L12` (GitHub),
 * `/owner/repo/-/blob/<ref>/<path>#L12` (GitLab, two-part projects),
 * `/owner/repo/src/branch/<ref>/<path>#L12` (Codeberg). The branch is one
 * path segment; a file path never climbs (`..`). Null elsewhere.
 * @param {string} url
 * @returns {{ host: string, owner: string, repo: string, file: string, line: number } | null}
 */
export function cloneTarget(url) {
  let u;
  try {
    u = new URL(String(url));
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== "https:" || !["github.com", "gitlab.com", "codeberg.org"].includes(host)) return null;
  let parts;
  try {
    parts = u.pathname
      .split("/")
      .flatMap((p) => decodeURIComponent(p).split("/"))
      .filter(Boolean);
  } catch {
    return null;
  }
  const name = /^[A-Za-z0-9._-]{1,100}$/;
  const [owner, rawRepo] = parts;
  const repo = String(rawRepo ?? "").replace(/\.git$/, "");
  if (!name.test(owner ?? "") || !name.test(repo) || [owner, repo].some((p) => p === "." || p === "..")) return null;
  if (host === "github.com" && ["settings", "orgs", "marketplace", "explore", "notifications", "login", "search", "sponsors", "topics"].includes(owner)) return null;
  let rest = parts.slice(2);
  if (host === "gitlab.com") {
    if (rest[0] && rest[0] !== "-") return null; // a nested group: not two parts
    rest = rest.slice(1);
  }
  if (host === "codeberg.org" && rest[0] === "src") rest = ["blob", ...rest.slice(2)];
  const file = rest[0] === "blob" || rest[0] === "tree" ? rest.slice(2) : [];
  if (file.some((p) => p === ".." || p === "." || p.includes("\\"))) return null;
  const line = Number(/^#L(\d{1,7})/.exec(u.hash)?.[1] ?? 0);
  return { host, owner, repo, file: file.join("/"), line };
}

/**
 * The `vscode://file/…` address that opens a folder, or a file of it at a
 * line, in VS Code (its documented URL handler). Windows paths get forward
 * slashes; each segment is escaped.
 * @param {string} dir absolute folder of the clone
 * @param {string} [file] path inside it
 * @param {number} [line]
 * @returns {string | null}
 */
export function vscodeUrl(dir, file = "", line = 0) {
  const base = String(dir ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  const drive = /^[A-Za-z]:\//.test(base);
  if (!base || (!base.startsWith("/") && !drive)) return null;
  const segments = [...base.split("/"), ...String(file ?? "").split("/")].filter(Boolean);
  if (segments.some((s) => s === "..")) return null;
  const path = segments.map((s, i) => (i === 0 && drive ? s : encodeURIComponent(s))).join("/");
  const at = file && Number.isInteger(line) && line > 0 ? `:${line}` : "";
  return `vscode://file/${path}${at}`;
}

/**
 * Page script: what the page itself can read about you (it runs in the
 * page's context, so the fingerprinting protection that applies to the page
 * applies to it). The canvas test writes known pixels and reads them back:
 * altered pixels mean the readback is randomized.
 */
export const FINGERPRINT_PROBE = `(() => {
  const n = navigator;
  let canvas = "blocked";
  try {
    const c = document.createElement("canvas");
    c.width = 16;
    c.height = 16;
    const x = c.getContext("2d");
    const img = x.createImageData(16, 16);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = (i * 7) % 256;
      img.data[i + 1] = (i * 13) % 256;
      img.data[i + 2] = (i * 29) % 256;
      img.data[i + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    const back = x.getImageData(0, 0, 16, 16).data;
    let altered = 0;
    for (let i = 0; i < back.length; i += 1) if (back[i] !== img.data[i]) altered += 1;
    canvas = altered ? "randomized" : "exact";
  } catch (e) {
    canvas = "blocked";
  }
  let webgl = null;
  try {
    const g = document.createElement("canvas").getContext("webgl");
    if (g) {
      const ext = g.getExtension("WEBGL_debug_renderer_info");
      webgl = String(g.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : g.RENDERER));
    }
  } catch (e) {
    webgl = null;
  }
  return {
    ua: n.userAgent,
    languages: Array.from(n.languages || []),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    screen: [screen.width, screen.height],
    dpr: devicePixelRatio,
    cores: n.hardwareConcurrency,
    gpc: n.globalPrivacyControl === true,
    canvas,
    webgl,
  };
})()`;

/**
 * One line out of {@link FINGERPRINT_PROBE}'s answer: what the page can read,
 * and what is protected.
 * @param {{ ua?: string, languages?: string[], timezone?: string, screen?: number[], dpr?: number, cores?: number, gpc?: boolean, canvas?: string, webgl?: string | null } | null} r
 * @param {string} [lang]
 * @returns {{ line: string, protectedCount: number }}
 */
export function fingerprintVerdict(r, lang = "en") {
  const fr = String(lang).startsWith("fr");
  if (!r) return { line: fr ? "Cette page n'a pas pu être examinée." : "This page could not be examined.", protectedCount: 0 };
  const ua = String(r.ua ?? "");
  const system = /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "macOS" : /Android/.test(ua) ? "Android" : /Linux/.test(ua) ? "Linux" : "?";
  const browser = (ua.match(/Firefox\/(\d+)/) || [])[1];
  const sees = [`${system}${browser ? ` · Firefox ${browser}` : ""}`, (r.languages ?? []).slice(0, 3).join(", ") || "?", r.timezone || "?", Array.isArray(r.screen) ? `${r.screen[0]}×${r.screen[1]}` : "?", r.cores ? `${r.cores} ${fr ? "cœurs" : "cores"}` : null].filter(Boolean);
  const kept = [];
  if (r.canvas === "randomized") kept.push(fr ? "dessins (canvas) brouillés à la lecture" : "canvas readings scrambled");
  if (r.canvas === "blocked") kept.push(fr ? "canvas refusé" : "canvas refused");
  const generic = !r.webgl || /^(Mozilla|WebKit WebGL|ANGLE \(Intel, Intel\(R\) HD Graphics Direct3D11 vs_5_0 ps_5_0\)|llvmpipe)/i.test(String(r.webgl));
  if (generic) kept.push(fr ? "carte graphique masquée" : "graphics card hidden");
  if (r.gpc) kept.push(fr ? "Global Privacy Control envoyé" : "Global Privacy Control sent");
  const open = [];
  if (r.canvas === "exact") open.push(fr ? "canvas lisible tel quel" : "canvas readable as is");
  if (!generic) open.push(`${fr ? "carte graphique" : "graphics card"}: ${String(r.webgl).slice(0, 60)}`);
  const line = `${fr ? "Cette page peut lire" : "This page can read"}: ${sees.join(" · ")}. ${fr ? "Protégé" : "Protected"}: ${kept.join(", ") || (fr ? "rien de plus" : "nothing more")}.${open.length ? ` ${fr ? "Visible" : "Visible"}: ${open.join(", ")}.` : ""}`;
  return { line, protectedCount: kept.length };
}
