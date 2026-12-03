/**
 * Tiny DOM helpers shared by the workbench shell and the slot demos.
 * No framework, no dependencies.
 */

/**
 * Create an element. `attrs` keys starting with `on` become listeners;
 * `class`, `style`, `html`, and `text` are special-cased; everything else is an
 * attribute. `false`, `null`, and `undefined` attributes are skipped.
 * @param {string} tag
 * @param {Record<string, unknown>} [attrs]
 * @param {...(Node | string | number | null | undefined | false)} children
 * @returns {HTMLElement}
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === false || value === null || value === undefined) continue;
    if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === "class") el.className = String(value);
    else if (key === "html") el.innerHTML = String(value);
    else if (key === "text") el.textContent = String(value);
    else if (key === "style" && typeof value === "object") Object.assign(el.style, value);
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  append(el, children);
  return el;
}

/**
 * Append children, skipping empty values and flattening arrays.
 * @param {Element} el
 * @param {unknown[]} children
 */
export function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

/**
 * HTML-escape a value.
 * @param {unknown} s
 * @returns {string}
 */
export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/**
 * Pretty-print JSON as syntax-highlighted HTML. Long strings are kept whole;
 * the caller's container scrolls.
 * @param {unknown} value
 * @returns {string}
 */
export function jsonHtml(value) {
  const text = JSON.stringify(value, (_, v) => (v instanceof Uint8Array ? `Uint8Array(${v.length})` : v), 2) ?? "undefined";
  return esc(text).replace(
    /(&quot;(?:\\.|[^&\\]|&(?!quot;))*&quot;)(\s*:)?|\b(true|false)\b|\bnull\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
    (match, str, colon, bool) => {
      if (str) return colon ? `<span class="k">${str}</span>${colon}` : `<span class="s">${str}</span>`;
      if (bool) return `<span class="b">${match}</span>`;
      if (match === "null") return `<span class="z">null</span>`;
      return `<span class="n">${match}</span>`;
    },
  );
}

/**
 * Copy text to the clipboard, falling back to a hidden textarea when the
 * async Clipboard API is unavailable (file://, older browsers).
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const ta = h("textarea", { style: { position: "fixed", opacity: "0" } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * A button that copies `getText()` and briefly confirms.
 * @param {string} label
 * @param {() => string} getText
 * @param {string} [cls]
 */
export function copyButton(label, getText, cls = "btn ghost") {
  const btn = h("button", { class: cls, type: "button" }, label);
  btn.addEventListener("click", async () => {
    const ok = await copyText(getText());
    btn.textContent = ok ? "Copied ✓" : "Copy failed";
    setTimeout(() => (btn.textContent = label), 1200);
  });
  return btn;
}

/**
 * A titled card.
 * @param {string} title
 * @param {...unknown} children
 */
export function card(title, ...children) {
  return h("div", { class: "card" }, title ? h("h3", {}, title) : null, ...children);
}

/**
 * Render `{ label, value, tone }` tiles.
 * @param {{ label: string, value: string, tone: string }[]} items
 */
export function tiles(items) {
  return h(
    "div",
    { class: "tiles" },
    items.map((t) => h("div", { class: `tile ${t.tone}`, title: `${t.label}: ${t.value}` }, h("div", { class: "label" }, t.label), h("div", { class: "value" }, t.value))),
  );
}

/**
 * A `<pre class="json">` showing a value.
 * @param {unknown} value
 */
export function jsonView(value) {
  return h("pre", { class: "json", html: jsonHtml(value) });
}

/**
 * A notice for features that need same-origin access (served over http).
 * @param {string} what
 */
export function needsHttp(what) {
  return h(
    "div",
    { class: "notice" },
    `${what} needs the workbench to be served over http(s) (same-origin frames and fetch). `,
    "Run ",
    h("code", {}, "node scripts/serve-workbench.mjs"),
    " or open the GitHub Pages build.",
  );
}
