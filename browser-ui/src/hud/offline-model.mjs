// @ts-check
/**
 * offline-model.mjs — offline copies for the reading list: when a page goes
 * to *Read Later*, its main text (the Markdown that *Copy Page as Markdown*
 * makes) is kept in the extension's storage, and `pages/reader.html` shows
 * it without the network: text, headings, lists, quotes, code and tables;
 * links stay clickable, images are named (they are not kept).
 *
 * The Markdown is turned into blocks of plain segments, never into HTML: the
 * reader builds DOM nodes from them, so nothing in a saved page can run.
 *
 * Pure: no browser API here.
 */

/** Storage key: `{ [url]: { title, markdown, saved } }`. */
export const OFFLINE_KEY = "oxidefox:offline-copies";

/** Limits: copies kept, characters per copy, characters for all of them. */
export const OFFLINE_LIMITS = Object.freeze({ copies: 60, chars: 120000, total: 4000000 });

/**
 * The copies with one more (or replaced), the oldest dropped beyond the
 * limits. An empty text keeps nothing.
 * @param {Record<string, { title: string, markdown: string, saved: number }>} copies
 * @param {{ url: string, title?: string, markdown?: string }} page
 * @param {number} now
 * @returns {Record<string, { title: string, markdown: string, saved: number }>}
 */
export function addCopy(copies, page, now) {
  const markdown = String(page?.markdown ?? "").slice(0, OFFLINE_LIMITS.chars);
  const url = String(page?.url ?? "");
  const rest = Object.entries(copies ?? {}).filter(([key]) => key !== url);
  if (!markdown.trim() || !/^(https?|file):\/\//i.test(url)) return Object.fromEntries(rest);
  /** @type {[string, { title: string, markdown: string, saved: number }][]} */
  const all = [[url, { title: String(page.title || url).slice(0, 300), markdown, saved: now }], ...rest.sort(([, a], [, b]) => b.saved - a.saved)];
  const kept = [];
  let total = 0;
  for (const entry of all) {
    total += entry[1].markdown.length;
    if (kept.length >= OFFLINE_LIMITS.copies || total > OFFLINE_LIMITS.total) break;
    kept.push(entry);
  }
  return Object.fromEntries(kept);
}

/**
 * The copies without `url`.
 * @param {Record<string, object>} copies
 * @param {string} url
 */
export function removeCopy(copies, url) {
  return Object.fromEntries(Object.entries(copies ?? {}).filter(([key]) => key !== url));
}

/**
 * The reader page's address for a saved `url`.
 * @param {(path: string) => string} getURL `browser.runtime.getURL`
 * @param {string} url
 * @returns {string}
 */
export function readerUrl(getURL, url) {
  return `${getURL("pages/reader.html")}#${encodeURIComponent(url)}`;
}

/** Link schemes kept clickable in the reader. */
const SAFE_LINK = /^(https?:|mailto:)/i;

/**
 * Inline Markdown as segments: `code`, [links](https://…), ![images](…)
 * (named, not shown), **bold**, _italic_ / *italic*, plain text.
 * @param {string} text
 * @returns {{ text: string, href?: string, code?: boolean, strong?: boolean, em?: boolean, image?: boolean }[]}
 */
export function parseInline(text) {
  const out = [];
  const source = String(text ?? "");
  const pattern = /`([^`]+)`|!\[([^\]]*)\]\(([^)\s]*)\)|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|(?<![\w*])[*_]([^*_]+)[*_](?![\w*])/g;
  let last = 0;
  const plain = (t) => t && out.push({ text: t });
  for (const m of source.matchAll(pattern)) {
    plain(source.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1] !== undefined) out.push({ text: m[1], code: true });
    else if (m[2] !== undefined) out.push({ text: m[2] || "image", image: true });
    else if (m[4] !== undefined) {
      let href = "";
      try {
        href = decodeURIComponent(m[5]);
      } catch {
        href = m[5];
      }
      out.push(SAFE_LINK.test(href) ? { text: m[4], href } : { text: m[4] });
    } else if (m[6] !== undefined) out.push({ text: m[6], strong: true });
    else out.push({ text: m[7], em: true });
  }
  plain(source.slice(last));
  return out;
}

/**
 * Markdown as blocks: headings, paragraphs, lists (with depth), quotes,
 * fenced code, tables and rules.
 * @param {string} markdown
 * @returns {object[]}
 */
export function parseMarkdown(markdown) {
  const lines = String(markdown ?? "").replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let para = [];
  const flush = () => {
    const text = para.join(" ").trim();
    if (text) blocks.push({ type: "p", inline: parseInline(text) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^```([\w+-]*)\s*$/.exec(line);
    if (fence) {
      flush();
      const code = [];
      for (i += 1; i < lines.length && !/^```\s*$/.test(lines[i]); i++) code.push(lines[i]);
      blocks.push({ type: "code", lang: fence[1], text: code.join("\n") });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ type: "heading", level: heading[1].length, inline: parseInline(heading[2].trim()) });
      continue;
    }
    if (/^(-{3,}|\*{3,})\s*$/.test(line)) {
      flush();
      blocks.push({ type: "hr" });
      continue;
    }
    const item = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(line);
    if (item) {
      flush();
      const entry = { depth: Math.floor(item[1].length / 2), inline: parseInline(item[3]) };
      const ordered = /\d/.test(item[2]);
      const prev = blocks.at(-1);
      if (prev?.type === "list" && (prev.ordered === ordered || entry.depth > 0)) prev.items.push(entry);
      else blocks.push({ type: "list", ordered, items: [entry] });
      continue;
    }
    if (line.startsWith(">")) {
      flush();
      const text = line.replace(/^>\s?/, "");
      const prev = blocks.at(-1);
      if (prev?.type === "quote") prev.lines.push(parseInline(text));
      else blocks.push({ type: "quote", lines: [parseInline(text)] });
      continue;
    }
    if (/^\|.*\|\s*$/.test(line)) {
      flush();
      if (/^\|(\s*:?-{3,}:?\s*\|)+\s*$/.test(line)) continue;
      const cells = line
        .trim()
        .slice(1, -1)
        .split(/(?<!\\)\|/)
        .map((c) => parseInline(c.trim().replace(/\\\|/g, "|")));
      const prev = blocks.at(-1);
      if (prev?.type === "table") prev.rows.push(cells);
      else blocks.push({ type: "table", rows: [cells] });
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return blocks;
}

/**
 * The title, the source address and the body of a saved copy: the header
 * lines `pageMarkdown` writes (`# Title`, `Source: <url>`) are taken out.
 * @param {string} markdown
 * @returns {{ title: string, source: string, body: string }}
 */
export function splitHeader(markdown) {
  const lines = String(markdown ?? "").split("\n");
  let title = "";
  let source = "";
  let i = 0;
  for (; i < Math.min(lines.length, 4); i++) {
    const line = lines[i];
    if (!title && /^# /.test(line)) title = line.slice(2).trim();
    else if (!source && /^Source: </.test(line)) source = line.replace(/^Source: <|>\s*$/g, "");
    else if (line.trim()) break;
  }
  return { title, source, body: lines.slice(i).join("\n") };
}

/** The reader's words. */
export const READER_STRINGS = Object.freeze({
  en: Object.freeze({
    title: "Offline copy",
    saved: (date) => `Saved ${date} · offline copy (text only; images are not kept)`,
    online: "Open the page online",
    image: (alt) => `[image: ${alt}]`,
    missing: "No offline copy of this page here. Copies are kept when a page goes to Read Later.",
    remove: "Remove this copy",
    removed: "Copy removed.",
  }),
  fr: Object.freeze({
    title: "Copie hors ligne",
    saved: (date) => `Enregistrée le ${date} · copie hors ligne (texte seul ; les images ne sont pas gardées)`,
    online: "Ouvrir la page en ligne",
    image: (alt) => `[image : ${alt}]`,
    missing: "Pas de copie hors ligne de cette page ici. Les copies sont gardées quand une page va dans « Lire plus tard ».",
    remove: "Supprimer cette copie",
    removed: "Copie supprimée.",
  }),
});
