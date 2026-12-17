// @ts-check
/**
 * page-tools.mjs
 *
 * The palette's tools that read or save the page in a tab, out of
 * background.mjs (JS01): screenshots (visible part and whole page), the
 * accessibility, fingerprint and Web Vitals checks, a table to CSV, forget
 * this site, a download's SHA-256 against the page it came from, and the
 * page's repository in an editor or a local clone. What each one computes
 * lives in its model (tools-model, a11y-model, download-model); this module
 * only reaches the tab, the downloads and the launcher.
 */

import { isScriptableUrl } from "./protocol.mjs";
import { forgetTargets, onHosts, TABLE_PROBE, tableToCsv, fileNameFor, VITALS_PROBE, vitalsVerdict, PAGE_SIZE_PROBE, fullPagePlan, editorUrl, cloneTarget, vscodeUrl, FINGERPRINT_PROBE, fingerprintVerdict } from "./tools-model.mjs";
import { A11Y_PROBE, a11ySummary } from "./a11y-model.mjs";
import { latestFinished, baseName, downloadVerdict, HASH_LINES_PROBE } from "./download-model.mjs";

/** @param {Record<string, unknown>} [fields] */
const ok = (fields = {}) => ({ ok: true, ...fields });
/**
 * @param {any} error
 * @param {Record<string, unknown>} [fields]
 */
const fail = (error, fields = {}) => ({ ok: false, error: String(error?.message ?? error), ...fields });

/** The commands this module answers. */
export const PAGE_TOOLS = Object.freeze(["screenshot", "a11y-check", "open-in-editor", "open-local-clone", "fingerprint-check", "verify-download", "forget-site", "page-to-csv", "page-vitals", "screenshot-full"]);

/**
 * The page tools, around the WebExtension API and the launcher's connection.
 * @param {any} browser the WebExtension API (or a test fake)
 * @param {{ call: (method: string, params?: any) => Promise<any> }} daemon
 * @param {{ timers?: any, clipboard?: any }} [deps]
 */
export function createPageTools(browser, daemon, deps = {}) {

  /**
   * Decode a `data:` URL into a blob URL (the CSP keeps `fetch(data:)` off).
   * @param {string} dataUrl
   */
  function blobUrlOf(dataUrl) {
    const [head, payload = ""] = String(dataUrl).split(",", 2);
    const type = /^data:([^;,]+)/.exec(head)?.[1] ?? "application/octet-stream";
    const binary = head.includes(";base64") ? atob(payload) : decodeURIComponent(payload);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return URL.createObjectURL(new Blob([bytes], { type }));
  }

  /**
   * Run one page tool; undefined when `id` is not one of them.
   * @param {string} id
   * @param {any} tab the tab the command was run from
   * @returns {Promise<{ ok: boolean, [field: string]: unknown } | undefined>}
   */
  async function run(id, tab) {
    switch (id) {
      case "screenshot": {
        const dataUrl = await browser.tabs.captureVisibleTab(tab?.windowId, { format: "png" });
        const url = blobUrlOf(dataUrl);
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const downloadId = await browser.downloads.download({ url, filename: `oxidefox-${stamp}.png`, saveAs: false });
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        return ok({ command: id, downloadId });
      }
      case "a11y-check": {
        if (!tab || !isScriptableUrl(tab.url)) return fail("Open a web page to check it.");
        const [problems] = (await browser.tabs.executeScript(tab.id, { code: A11Y_PROBE }).catch(() => [null])) ?? [null];
        if (!Array.isArray(problems)) return fail("This page could not be checked.");
        const summary = a11ySummary(problems, browser.i18n?.getUILanguage?.() ?? "en");
        return ok({ command: id, problems, counts: summary.counts, hint: summary.line });
      }
      case "open-in-editor": {
        const target = editorUrl(tab?.url ?? "");
        if (!target) return fail("Open a GitHub or GitLab repository, file or pull request.");
        await browser.tabs.create({ url: target, index: (tab?.index ?? 0) + 1 });
        return ok({ command: id, url: target, hint: `Opened in ${new URL(target).hostname}.` });
      }
      case "open-local-clone": {
        const target = cloneTarget(tab?.url ?? "");
        if (!target) return fail("Open a GitHub, GitLab or Codeberg repository or file.");
        const answer = await daemon.call("browser.dev.clone", { host: target.host, owner: target.owner, repo: target.repo }).catch(() => null);
        if (!answer?.result) return fail("Start OxideFox with its launcher to find your clones.");
        const url = answer.result.found ? vscodeUrl(answer.result.path, target.file, target.line) : null;
        if (!url) return fail(`No clone of ${target.owner}/${target.repo} in your code folders (src, code, Projects, source/repos…). Open in Editor uses github.dev instead.`);
        // VS Code's URL handler: Gecko asks once before opening an app.
        await browser.tabs.update(tab.id, { url });
        return ok({ command: id, url, path: answer.result.path, hint: `Opening ${answer.result.path} in VS Code.` });
      }
      case "fingerprint-check": {
        if (!tab || !isScriptableUrl(tab.url)) return fail("Open a web page to see what it can read.");
        const [report] = (await browser.tabs.executeScript(tab.id, { code: FINGERPRINT_PROBE }).catch(() => [null])) ?? [null];
        const verdict = fingerprintVerdict(report, browser.i18n?.getUILanguage?.() ?? "en");
        return report ? ok({ command: id, report, hint: verdict.line }) : fail(verdict.line);
      }
      case "verify-download": {
        const recent = (await browser.downloads.search({ state: "complete", orderBy: ["-endTime"], limit: 10 }).catch(() => [])) ?? [];
        const item = latestFinished(recent);
        if (!item) return fail("No finished download to check.");
        const answer = await daemon.call("browser.download.hash", { path: item.filename }).catch(() => null);
        const sha256 = answer?.result?.sha256;
        if (!sha256) return fail("The launcher could not read the file: start OxideFox with its launcher to check downloads.");
        // The page the file came from when it is still open, else this tab:
        // the lines holding a SHA-256 in what the user selected there, or in its text.
        const open = (await browser.tabs.query({}).catch(() => [])) ?? [];
        const source = open.find((t) => item.referrer && t.url === item.referrer) ?? tab;
        let text = "";
        if (source && isScriptableUrl(source.url)) {
          const [found] = (await browser.tabs.executeScript(source.id, { code: HASH_LINES_PROBE }).catch(() => [""])) ?? [""];
          text = String(found ?? "");
        }
        const file = baseName(item.filename);
        const verdict = downloadVerdict(sha256, text, file, browser.i18n?.getUILanguage?.() ?? "en");
        if (verdict.state === "other" || verdict.state === "absent") {
          await Promise.resolve((deps.clipboard ?? globalThis.navigator?.clipboard)?.writeText?.(sha256)).catch(() => {});
        }
        const fields = { command: id, file, sha256, bytes: answer.result.bytes ?? null, state: verdict.state };
        return verdict.state === "mismatch" ? fail(verdict.line, fields) : ok({ ...fields, hint: verdict.line });
      }
      case "forget-site": {
        const target = forgetTargets(tab?.url ?? "");
        if (!target) return fail("Forget this site works on web pages (http or https).");
        await browser.browsingData.remove({ hostnames: target.hostnames, since: 0 }, { cookies: true, localStorage: true, indexedDB: true, serviceWorkers: true, cache: true });
        const visits = (await browser.history?.search?.({ text: target.host, startTime: 0, maxResults: 10000 })?.catch?.(() => [])) ?? [];
        const gone = visits.filter((v) => onHosts(v.url, target.hostnames));
        for (const v of gone) await browser.history.deleteUrl({ url: v.url }).catch(() => {});
        if (tab?.id != null) await browser.tabs.reload(tab.id).catch(() => {});
        return ok({ command: id, host: target.host, history: gone.length, hint: `${target.host} forgotten: cookies, site storage, cache and ${gone.length} history ${gone.length === 1 ? "entry" : "entries"}.` });
      }
      case "page-to-csv": {
        if (!tab || !isScriptableUrl(tab.url)) return fail("Open a web page with a table.");
        const [found] = (await browser.tabs.executeScript(tab.id, { code: TABLE_PROBE }).catch(() => [null])) ?? [null];
        if (!found?.rows?.length) return fail("This page has no table.");
        // A byte-order mark so that Excel reads the accents right.
        const url = URL.createObjectURL(new Blob(["\ufeff", tableToCsv(found.rows)], { type: "text/csv;charset=utf-8" }));
        const downloadId = await browser.downloads.download({ url, filename: fileNameFor(found.caption || tab.title, "csv"), saveAs: false });
        (deps.timers ?? globalThis).setTimeout?.(() => URL.revokeObjectURL(url), 60000);
        return ok({ command: id, rows: found.rows.length, tables: found.tables, downloadId, hint: `${found.rows.length} rows saved as CSV.` });
      }
      case "page-vitals": {
        if (!tab || !isScriptableUrl(tab.url)) return fail("Open a web page to measure it.");
        const [vitals] = (await browser.tabs.executeScript(tab.id, { code: VITALS_PROBE }).catch(() => [null])) ?? [null];
        if (!vitals) return fail("This page could not be measured.");
        const verdict = vitalsVerdict(vitals, browser.i18n?.getUILanguage?.() ?? "en");
        return ok({ command: id, vitals, ratings: verdict.ratings, hint: verdict.line });
      }
      case "screenshot-full": {
        if (!tab || !isScriptableUrl(tab.url)) return fail("Open a web page to capture it whole.");
        const [size] = (await browser.tabs.executeScript(tab.id, { code: PAGE_SIZE_PROBE }).catch(() => [null])) ?? [null];
        const plan = fullPagePlan(size, (await browser.tabs.executeScript(tab.id, { code: "devicePixelRatio" }).catch(() => [1]))?.[0] ?? 1);
        if (!plan) return fail("This page could not be measured.");
        const dataUrl = await browser.tabs.captureTab(tab.id, { format: "png", rect: plan.rect, scale: plan.scale });
        const url = blobUrlOf(dataUrl);
        const downloadId = await browser.downloads.download({ url, filename: fileNameFor(`${tab.title || "page"} full`, "png"), saveAs: false });
        (deps.timers ?? globalThis).setTimeout?.(() => URL.revokeObjectURL(url), 60000);
        return ok({ command: id, downloadId, width: plan.rect.width, height: plan.rect.height, scale: plan.scale });
      }
      default:
        return undefined;
    }
  }

  return { run };
}
