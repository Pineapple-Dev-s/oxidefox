// @ts-check
/**
 * The current page as Markdown, for an AI agent or a note: headings,
 * paragraphs, lists, links, code, quotes and tables of the main content.
 *
 * Only what a reader sees is kept: hidden elements (`hidden`,
 * `aria-hidden="true"`, `inert`, inline `display:none` or
 * `visibility:hidden`), scripts, styles, forms, navigation, footers and
 * asides are left out, which also drops most text hidden for agents.
 * Addresses go through {@link redactUrl}, so tokens in links are masked.
 * Read-only and bounded ({@link MARKDOWN_MAX_CHARS}).
 */

import { redactUrl } from "../core/dom-distiller.mjs";

/** Longest Markdown produced, in characters (the rest is cut with a note). */
export const MARKDOWN_MAX_CHARS = 60000;
/** Elements visited at most, so a huge page stays quick. */
export const MARKDOWN_MAX_NODES = 20000;
/**
 * Deeper than this, a subtree is kept as its plain text: a page whose
 * elements nest thousands of levels deep (a broken template, or one made to
 * do it) overflowed the call stack and the page could not be saved or
 * summarised at all.
 */
export const MARKDOWN_MAX_DEPTH = 200;

/** Elements left out with everything inside them. */
const SKIPPED = new Set([
  "script", "style", "noscript", "template", "svg", "canvas", "iframe", "object", "embed",
  "nav", "footer", "aside", "form", "button", "input", "select", "textarea", "dialog", "head", "menu",
]);
const BLOCKS = new Set(["p", "div", "section", "article", "main", "header", "figure", "figcaption", "details", "summary", "dl", "dd", "dt", "address", "center"]);

const tagOf = (node) => String(node?.tagName ?? node?.nodeName ?? "").toLowerCase();
const attr = (node, name) => (typeof node?.getAttribute === "function" ? node.getAttribute(name) : null);

/**
 * Whether an element is hidden from readers by its own attributes.
 * @param {Element} el
 */
function hiddenElement(el) {
  if (attr(el, "hidden") !== null || attr(el, "inert") !== null) return true;
  if (String(attr(el, "aria-hidden") ?? "").toLowerCase() === "true") return true;
  const style = String(attr(el, "style") ?? "").toLowerCase().replace(/\s+/g, "");
  return /(^|;)display:none/.test(style) || /(^|;)visibility:hidden/.test(style);
}

/** Collapse whitespace like a browser renders inline text. */
const squash = (s) => String(s ?? "").replace(/[\s\u00a0]+/g, " ");

/** Absolute, redacted address; null for script and data addresses. */
function address(href, base) {
  const raw = String(href ?? "").trim();
  if (!raw || /^(javascript|data|vbscript):/i.test(raw)) return null;
  let url = raw;
  try {
    url = new URL(raw, base || undefined).href;
  } catch {
    /* keep it as written */
  }
  return redactUrl(url);
}

/**
 * Convert a DOM subtree to Markdown.
 * @param {Element} root usually `document.querySelector("main, article") ?? document.body`
 * @param {{ base?: string, title?: string, url?: string, maxChars?: number }} [options]
 *   `base` resolves relative links; `title` and `url` add a heading and a source line
 * @returns {{ markdown: string, truncated: boolean, links: number, nodes: number }}
 */
export function pageMarkdown(root, { base = "", title = "", url = "", maxChars = MARKDOWN_MAX_CHARS } = {}) {
  let nodes = 0;
  let links = 0;
  let level = 0;
  /** @template T @param {() => T} walk @param {() => T} flat @returns {T} */
  const deeper = (walk, flat) => {
    if (level >= MARKDOWN_MAX_DEPTH) return flat();
    level += 1;
    try {
      return walk();
    } finally {
      level -= 1;
    }
  };
  /** Inline content of a node, as one line (its plain text past the depth limit). */
  const inline = (node) => deeper(() => inlineNode(node), () => (node.nodeType === 1 && (SKIPPED.has(tagOf(node)) || hiddenElement(node)) ? "" : squash(node.textContent ?? "")));

  const inlineNode = (node) => {
    if (nodes >= MARKDOWN_MAX_NODES) return "";
    nodes += 1;
    if (node.nodeType === 3) return squash(node.nodeValue ?? node.textContent);
    if (node.nodeType !== 1) return "";
    const tag = tagOf(node);
    if (SKIPPED.has(tag) || hiddenElement(node)) return "";
    const inner = () => Array.from(node.childNodes ?? [], inline).join("");
    switch (tag) {
      case "br":
        return "  \n";
      case "strong":
      case "b": {
        const t = inner().trim();
        return t ? `**${t}**` : "";
      }
      case "em":
      case "i": {
        const t = inner().trim();
        return t ? `*${t}*` : "";
      }
      case "code":
      case "kbd":
      case "samp": {
        const t = squash(node.textContent).trim();
        return t ? `\`${t.replace(/`/g, "ˋ")}\`` : "";
      }
      case "a": {
        const text = inner().trim();
        const href = address(attr(node, "href"), base);
        if (!href || !text) return text;
        links += 1;
        return `[${text.replace(/[[\]]/g, "")}](${href.replace(/[()]/g, encodeURIComponent)})`;
      }
      case "img": {
        const alt = squash(attr(node, "alt")).trim();
        const src = address(attr(node, "src"), base);
        return alt && src ? `![${alt.replace(/[[\]]/g, "")}](${src.replace(/[()]/g, encodeURIComponent)})` : "";
      }
      default:
        return inner();
    }
  };

  /** Block content: an array of Markdown blocks (one paragraph of plain text past the depth limit). */
  const blocks = (node, out, depth = 0) =>
    deeper(
      () => blocksNode(node, out, depth),
      () => {
        const t = node.nodeType === 1 && (SKIPPED.has(tagOf(node)) || hiddenElement(node)) ? "" : squash(node.textContent ?? "").trim();
        if (t) out.push(t);
        return out;
      },
    );

  const blocksNode = (node, out, depth = 0) => {
    if (nodes >= MARKDOWN_MAX_NODES) return out;
    if (node.nodeType === 3) {
      const t = squash(node.nodeValue ?? node.textContent).trim();
      if (t) out.push({ inline: t });
      return out;
    }
    if (node.nodeType !== 1 && node.nodeType !== 9 && node.nodeType !== 11) return out;
    const tag = tagOf(node);
    if (node.nodeType === 1 && (SKIPPED.has(tag) || hiddenElement(node))) return out;
    nodes += 1;
    const heading = /^h([1-6])$/.exec(tag);
    if (heading) {
      const t = inline(node).trim();
      if (t) out.push(`${"#".repeat(Number(heading[1]))} ${t}`);
      return out;
    }
    switch (tag) {
      case "p": {
        const t = inline(node).trim();
        if (t) out.push(t);
        return out;
      }
      case "hr":
        out.push("---");
        return out;
      case "pre": {
        const code = String(node.textContent ?? "").replace(/\s+$/, "");
        const lang = /language-([\w+-]+)/.exec(String(attr(node.firstElementChild ?? node, "class") ?? ""))?.[1] ?? "";
        if (code) out.push(`\`\`\`${lang}\n${code.replace(/```/g, "ˋˋˋ")}\n\`\`\``);
        return out;
      }
      case "blockquote": {
        const inner = blocks({ nodeType: 11, childNodes: node.childNodes, textContent: node.textContent }, [], depth).map(flatten);
        if (inner.length) out.push(inner.join("\n\n").split("\n").map((l) => `> ${l}`.trimEnd()).join("\n"));
        return out;
      }
      case "ul":
      case "ol": {
        const items = [];
        let n = Number(attr(node, "start")) || 1;
        for (const li of Array.from(node.childNodes ?? [])) {
          if (li.nodeType !== 1 || tagOf(li) !== "li" || hiddenElement(li)) continue;
          const mark = tag === "ol" ? `${n++}.` : "-";
          const parts = [];
          const nested = [];
          for (const child of Array.from(li.childNodes ?? [])) {
            if (child.nodeType === 1 && (tagOf(child) === "ul" || tagOf(child) === "ol")) nested.push(...blocks(child, [], depth + 1));
            else parts.push(inline(child));
          }
          const text = squash(parts.join("")).trim();
          const pad = "  ".repeat(depth);
          if (text) items.push(`${pad}${mark} ${text}`);
          items.push(...nested.map(flatten));
        }
        if (items.length) out.push(items.join("\n"));
        return out;
      }
      case "table": {
        const rows = [];
        const collect = (n) => {
          for (const c of Array.from(n.childNodes ?? [])) {
            if (c.nodeType !== 1) continue;
            const t = tagOf(c);
            if (t === "tr") rows.push(Array.from(c.childNodes ?? []).filter((x) => x.nodeType === 1 && /^t[dh]$/.test(tagOf(x))).map((x) => inline(x).trim().replace(/\|/g, "\\|") || " "));
            else if (t === "thead" || t === "tbody" || t === "tfoot") collect(c);
          }
        };
        collect(node);
        if (rows.length) {
          const width = Math.max(...rows.map((r) => r.length));
          const line = (r) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? " ").join(" | ")} |`;
          out.push([line(rows[0]), `|${" --- |".repeat(width)}`, ...rows.slice(1).map(line)].join("\n"));
        }
        return out;
      }
      default:
        break;
    }
    // Containers: block children become blocks, runs of inline children
    // become one paragraph.
    let run = "";
    const flush = () => {
      const t = run.replace(/[ \t]+/g, " ").trim();
      if (t) out.push(t);
      run = "";
    };
    for (const child of Array.from(node.childNodes ?? [])) {
      const t = child.nodeType === 1 ? tagOf(child) : "";
      const isBlock = t && (BLOCKS.has(t) || /^h[1-6]$/.test(t) || ["ul", "ol", "pre", "blockquote", "table", "hr", "p"].includes(t));
      if (isBlock) {
        flush();
        blocks(child, out, depth);
      } else {
        run += inline(child);
      }
    }
    flush();
    return out;
  };

  const flatten = (b) => (typeof b === "string" ? b : b.inline);
  const body = blocks(root ?? { nodeType: 11, childNodes: [] }, []).map(flatten).filter(Boolean);
  const head = [];
  if (title) head.push(`# ${squash(title).trim()}`);
  const source = url ? address(url, "") : null;
  if (source) head.push(`Source: <${source}>`);
  let markdown = [...head, ...body].join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
  let truncated = false;
  const max = Math.max(200, Number(maxChars) || MARKDOWN_MAX_CHARS);
  if (markdown.length > max) {
    const cut = markdown.lastIndexOf("\n\n", max);
    markdown = `${markdown.slice(0, cut > max / 2 ? cut : max).trimEnd()}\n\n[… cut at ${max} characters]`;
    truncated = true;
  }
  if (nodes >= MARKDOWN_MAX_NODES && !truncated) {
    markdown += `\n\n[… stopped after ${MARKDOWN_MAX_NODES} elements]`;
    truncated = true;
  }
  return { markdown: `${markdown}\n`, truncated, links, nodes };
}
