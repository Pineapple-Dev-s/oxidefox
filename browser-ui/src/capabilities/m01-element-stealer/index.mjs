/**
 * m01 — Element Stealer.
 *
 * Alt+Click a live element to surgically extract its DOM structure, inline and
 * computed CSS, and motion, then emit a clean, multi-framework AI prompt.
 *
 * - {@link steal} is the pure entry point (a port of the Rust handler in
 *   `crates/oxidefox-daemon/src/capabilities/m01_element_stealer.rs`).
 * - {@link installElementStealer} wires Alt+Click, the keyboard fallback
 *   (focus + Alt+Enter), and multi-element steal (Alt+Shift+Click) on a page.
 * - {@link copyPrompt} copies a prompt to the clipboard.
 */

import { distillCapture, distillElement, resolveTarget } from "../../core/dom-distiller.mjs";

/** The deterministic sample capture (identical to the Rust sample). */
export const SAMPLE_CAPTURE = Object.freeze({
  tag: "header",
  path: [
    { tag: "header", classes: ["hero", "dark", "css-1q2w3e"], nthOfType: 1, ofTypeCount: 1 },
    { tag: "body" },
  ],
  attributes: [["class", "hero dark css-1q2w3e"], ["role", "banner"], ["data-api-key", "sk_live_123"]],
  classes: ["hero", "dark"],
  inlineStyles: [["color", "#09090B"]],
  text: "  OxideFox\n  The hardened, AI-native browser  ",
  childCount: 3,
  computed: [
    ["display", "flex"], ["align-items", "center"], ["justify-content", "space-between"],
    ["gap", "24px"], ["padding", "32px 48px"], ["color", "rgb(244, 244, 246)"],
    ["background-color", "rgb(9, 9, 11)"], ["border-color", "rgb(255, 79, 0)"],
    ["border-radius", "12px"], ["font-family", "Inter, system-ui, sans-serif"],
    ["font-size", "18px"], ["font-weight", "600"], ["line-height", "28px"],
    ["transition-property", "opacity, transform"], ["transition-duration", "0.2s, 200ms"],
    ["transition-timing-function", "ease-out"], ["animation-name", "none"],
    ["transform", "none"], ["visibility", "visible"], ["margin", "0px"],
  ],
});

/**
 * Pure m01 pipeline: one capture, a group of captures, or the sample.
 * @param {{ capture?: object, captures?: object[] }} [params]
 * @returns {object}
 */
export function steal(params = {}) {
  if (Array.isArray(params.captures) && params.captures.length) {
    const items = params.captures.map((c) => distillCapture(c));
    return {
      captures: items,
      count: items.length,
      group: true,
      prompt: `Recreate these ${items.length} elements as one cohesive component group. ${items
        .map((d, i) => `${i + 1}. ${d.prompt}`)
        .join(" ")}`,
      selectorGroup: items.map((d) => d.deepSelector).join(", "),
    };
  }
  if (params.capture && typeof params.capture === "object") return distillCapture(params.capture);
  return { ...distillCapture(SAMPLE_CAPTURE), notes: ["No capture was supplied; used the built-in sample."] };
}

/**
 * Copy a prompt to the clipboard. Resolves to `true` on success.
 * @param {string} prompt
 * @param {{ clipboard?: { writeText(text: string): Promise<void> } }} [options]
 */
export async function copyPrompt(prompt, options = {}) {
  const clipboard = options.clipboard ?? globalThis.navigator?.clipboard;
  if (!clipboard?.writeText) return false;
  try {
    await clipboard.writeText(prompt);
    return true;
  } catch {
    return false;
  }
}

/**
 * Install the Alt+Click element stealer on a document.
 *
 * - `Alt+Click` steals the element under the cursor.
 * - `Alt+Shift+Click` adds the element to a multi-element selection; releasing
 *   `Alt` emits the group.
 * - `Alt+Enter` steals the focused element (keyboard fallback).
 *
 * @param {Document} doc
 * @param {{ onCapture: (result: object) => void, highlightClass?: string }} options
 * @returns {() => void} uninstall function
 */
export function installElementStealer(doc, options) {
  const { onCapture } = options;
  const highlightClass = options.highlightClass ?? "ox-steal-highlight";
  let group = [];

  const emit = (result) => {
    try {
      onCapture(result);
    } catch {
      /* consumer errors must never break the page */
    }
  };

  const onClick = (event) => {
    if (!event.altKey) return;
    const target = resolveTarget(event);
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    const capture = distillElement(target);
    if (event.shiftKey) {
      group.push(capture);
      target.classList?.add(highlightClass);
      return;
    }
    emit(capture);
  };

  const onKeyDown = (event) => {
    if (event.altKey && event.key === "Enter" && doc.activeElement && doc.activeElement !== doc.body) {
      event.preventDefault();
      emit(distillElement(doc.activeElement));
    }
  };

  const onKeyUp = (event) => {
    if (event.key === "Alt" && group.length) {
      const captures = group;
      group = [];
      doc.querySelectorAll?.(`.${highlightClass}`).forEach((el) => el.classList.remove(highlightClass));
      emit(steal({ captures }));
    }
  };

  doc.addEventListener("click", onClick, true);
  doc.addEventListener("keydown", onKeyDown, true);
  doc.addEventListener("keyup", onKeyUp, true);
  return () => {
    doc.removeEventListener("click", onClick, true);
    doc.removeEventListener("keydown", onKeyDown, true);
    doc.removeEventListener("keyup", onKeyUp, true);
  };
}

export default {
  id: "m01",
  name: "Element Stealer",
  summary: "Alt+Click to surgically extract a DOM node, its CSS, and motion into a clean AI prompt.",
  keyboardShortcut: "Alt+Click",
  targetFiles: [
    "browser-ui/src/capabilities/m01-element-stealer/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m01_element_stealer.rs",
    "docs/specs/m01.md",
  ],

  ping() {
    return { id: this.id, name: this.name, ok: true };
  },

  describe() {
    return {
      id: this.id,
      name: this.name,
      summary: this.summary,
      keyboardShortcut: this.keyboardShortcut,
      targetFiles: [...this.targetFiles],
    };
  },

  /**
   * Steal a live element (`params.element`), a supplied capture, a group of
   * captures, or the deterministic sample.
   * @param {{ element?: Element, capture?: object, captures?: object[] }} [params]
   * @returns {object}
   */
  executeSample(params = {}) {
    if (params.element && typeof document !== "undefined") return distillElement(params.element);
    return steal(params);
  },
};
