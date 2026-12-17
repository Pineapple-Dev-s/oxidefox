// @ts-check
/**
 * download-model.mjs — downloads that survive a dropped connection, and a
 * check that a downloaded file is the one the site published.
 *
 * Resuming: Gecko keeps what was received when a download is cut; one cut
 * by the network (Wi-Fi lost, server reset) is resumed a few times, later
 * each time, when the server allows it (`canResume`).
 *
 * Checking: the launcher computes the file's SHA-256 (`browser.download.hash`,
 * an extension cannot read files); it is looked for in the page the file
 * came from, where projects publish it (or in the text the user selected).
 */

/** Waits before each automatic resume; their number is the attempts. */
export const RESUME_DELAYS_MS = Object.freeze([5_000, 20_000, 60_000]);

/** Download errors worth a retry: the network, not the file or the disk. */
const RETRYABLE = /^(NETWORK_|SERVER_FAILED$)/;

/** A SHA-256 written in hexadecimal, alone (not part of a longer string). */
const SHA256 = /(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/gi;

/**
 * How long to wait before resuming an interrupted download, or null when
 * it should stay as it is (cancelled by the user, a disk or file error,
 * a server that cannot resume, or the attempts used up).
 * @param {{ state?: string, error?: string, canResume?: boolean } | null | undefined} item
 * @param {number} attempts resumes already tried for this download
 * @returns {number | null}
 */
export function resumeDelay(item, attempts) {
  if (!item || item.state !== "interrupted" || item.canResume !== true) return null;
  if (!RETRYABLE.test(String(item.error ?? ""))) return null;
  const n = Number.isInteger(attempts) ? Math.max(0, attempts) : 0;
  return n < RESUME_DELAYS_MS.length ? RESUME_DELAYS_MS[n] : null;
}

/**
 * The newest finished download whose file is still there.
 * @param {{ id: number, state?: string, exists?: boolean, filename?: string, endTime?: string, referrer?: string }[] | null | undefined} items
 */
export function latestFinished(items) {
  const done = (items ?? []).filter((d) => d?.state === "complete" && d.exists !== false && d.filename);
  // No end time counts as the oldest; a tie goes to the newest id.
  const time = (d) => Date.parse(d.endTime ?? "") || 0;
  done.sort((a, b) => time(b) - time(a) || b.id - a.id);
  return done[0] ?? null;
}

/**
 * The base name of a downloaded file's path (Windows or Unix).
 * @param {string} path
 */
export function baseName(path) {
  return String(path ?? "").split(/[\\/]/).pop() ?? "";
}

/**
 * Page script for the download check: only the lines of the selection, or
 * of the page's text, that hold a SHA-256, so a large page sends a few
 * lines instead of megabytes (at most 500 lines; a longer line keeps
 * 2,000 characters on each side of its first SHA-256).
 */
export const HASH_LINES_PROBE = `(() => {
  const text = String(getSelection()) || (document.body ? document.body.innerText : "");
  const nl = String.fromCharCode(10);
  const out = [];
  for (const line of text.split(nl).map((l) => (l.endsWith(String.fromCharCode(13)) ? l.slice(0, -1) : l))) {
    const at = line.search(/[0-9a-fA-F]{64}/);
    if (at >= 0) {
      out.push(line.length > 4000 ? line.slice(Math.max(0, at - 2000), at + 2000) : line);
      if (out.length >= 500) break;
    }
  }
  return out.join(nl);
})()`;

/**
 * The SHA-256 values written in a text, lowercase and without duplicates,
 * and those on a line that names the file (a `SHA256SUMS` list, a table).
 * @param {string} text
 * @param {string} fileName
 * @returns {{ all: string[], forFile: string[] }}
 */
export function publishedHashes(text, fileName) {
  const all = new Set();
  const forFile = new Set();
  const name = String(fileName ?? "").toLowerCase();
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const found = line.match(SHA256) ?? [];
    for (const hex of found) all.add(hex.toLowerCase());
    if (name && line.toLowerCase().includes(name)) for (const hex of found) forFile.add(hex.toLowerCase());
  }
  return { all: [...all], forFile: [...forFile] };
}

/**
 * Whether the file is the published one.
 *  - match: the page shows this exact SHA-256;
 *  - mismatch: the page gives another SHA-256 for this file name;
 *  - other: the page has SHA-256 values, none for this file;
 *  - absent: no SHA-256 on the page.
 * @param {string} sha256 the file's, from the launcher
 * @param {string} text the page's text (or the selection)
 * @param {string} fileName
 * @param {string} [lang]
 * @returns {{ state: "match" | "mismatch" | "other" | "absent", line: string }}
 */
export function downloadVerdict(sha256, text, fileName, lang = "en") {
  const fr = String(lang).toLowerCase().startsWith("fr");
  const actual = String(sha256 ?? "").toLowerCase();
  const { all, forFile } = publishedHashes(text, fileName);
  const short = `${actual.slice(0, 12)}…`;
  if (all.includes(actual)) {
    return { state: "match", line: fr ? `${fileName} : SHA-256 identique à celle publiée sur la page (${short}).` : `${fileName}: SHA-256 matches the one published on the page (${short}).` };
  }
  if (forFile.length) {
    return {
      state: "mismatch",
      line: fr
        ? `${fileName} : la page donne une autre SHA-256 pour ce fichier. Ne l'ouvrez pas : téléchargement corrompu ou fichier remplacé.`
        : `${fileName}: the page gives another SHA-256 for this file. Do not open it: a corrupt download or a replaced file.`,
    };
  }
  if (all.length) {
    return { state: "other", line: fr ? `${fileName} : la page affiche des SHA-256, aucune pour ce fichier. Sa SHA-256 est copiée (${short}).` : `${fileName}: the page shows SHA-256 values, none for this file. Its SHA-256 is copied (${short}).` };
  }
  return { state: "absent", line: fr ? `${fileName} : aucune SHA-256 sur la page. Sa SHA-256 est copiée, à comparer à celle de l'éditeur (${short}).` : `${fileName}: no SHA-256 on the page. Its SHA-256 is copied, to compare with the publisher's (${short}).` };
}
