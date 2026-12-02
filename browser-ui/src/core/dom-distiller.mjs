/**
 * dom-distiller.mjs
 *
 * Turns a live DOM node into a clean, framework-agnostic capture object.
 * This is the shared engine behind `m01` (Element Stealer) and feeds the
 * `m05` (Visual Vibe Tweaker) mutation AST.
 */

/**
 * Compute a robust CSS selector for an element by walking up the tree and
 * preferring stable class/id/data attributes before falling back to tag+nth.
 * @param {Element} el
 * @returns {string}
 */
export function computeSelector(el) {
  const parts = [];
  let node = el;
  while (node && node.nodeType === 1 && parts.length < 6) {
    let part = node.tagName.toLowerCase();
    if (node.id) {
      parts.unshift(`#${cssEscape(node.id)}`);
      return parts.join(" > ");
    }
    const classes = [...node.classList].filter((c) => !c.startsWith("ox-"));
    if (classes.length) part += classes.map(cssEscape).map((c) => `.${c}`).join("");
    const dataId = node.getAttribute("data-id");
    if (dataId) part += `[data-id="${cssEscape(dataId)}"]`;
    if (node.parentElement) {
      const siblings = [...node.parentElement.children].filter((c) => c.tagName === node.tagName);
      if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(node) + 1})`;
    }
    parts.unshift(part);
    node = node.parentElement;
  }
  return parts.join(" > ");
}

/** Minimal CSS identifier escaper. */
function cssEscape(value) {
  return value.replace(/([^a-zA-Z0-9_-])/g, "\\$1");
}

/**
 * Capture an element into a framework-agnostic descriptor.
 * @param {Element} el
 * @param {{ includeComputed?: boolean }} [options]
 * @returns {object} a DomNodeCapture-shaped object
 */
export function distillElement(el, options = {}) {
  const includeComputed = options.includeComputed ?? true;
  const attributes = [...el.attributes].map(({ name, value }) => [name, value]);
  const classes = [...el.classList];
  const inlineStyles = el.getAttribute("style")
    ? [...el.style].map((prop) => [prop, el.style.getPropertyValue(prop)])
    : [];
  let computed = [];
  if (includeComputed && typeof getComputedStyle === "function") {
    const cs = getComputedStyle(el);
    computed = [...cs].map((prop) => [prop, cs.getPropertyValue(prop)]);
  }
  return {
    selector: computeSelector(el),
    tag: el.tagName.toLowerCase(),
    attributes,
    classes,
    inlineStyles,
    text: (el.textContent || "").trim().slice(0, 200),
    childCount: el.childElementCount,
    computed,
  };
}

/**
 * Render a distilled capture into a clean, multi-framework AI prompt.
 * @param {object} capture
 * @returns {string}
 */
export function captureToPrompt(capture) {
  const palette = capture.computed
    .filter(([prop]) => prop === "color" || prop === "background-color")
    .map(([, value]) => value)
    .filter(Boolean);
  const fonts = capture.computed
    .filter(([prop]) => prop === "font-family" || prop === "font-size")
    .map(([, value]) => value)
    .filter(Boolean);
  return [
    `Recreate this ${capture.tag} element (${capture.selector}).`,
    palette.length ? `Use this color palette: ${[...new Set(palette)].join(", ")}.` : null,
    fonts.length ? `Match this typography: ${fonts.join(", ")}.` : null,
    capture.classes.length ? `Preserve class hooks: ${capture.classes.join(", ")}.` : null,
    capture.text ? `Visible text: "${capture.text}".` : null,
  ]
    .filter(Boolean)
    .join(" ");
}
