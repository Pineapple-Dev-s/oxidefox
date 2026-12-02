/**
 * m01 — Element Stealer.
 *
 * Alt+Click a live element to surgically extract its DOM structure, inline and
 * computed CSS, and motion, then emit a clean, multi-framework AI prompt.
 */

import { distillElement, captureToPrompt } from "../../core/dom-distiller.mjs";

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
      targetFiles: this.targetFiles,
    };
  },

  /**
   * Steal the element under the cursor (or a provided element) and produce a
   * distilled capture plus a clean AI prompt.
   * @param {{ element?: Element }} [params]
   * @returns {object}
   */
  executeSample(params = {}) {
    if (typeof document === "undefined" || !params.element) {
      return {
        selector: "header.hero",
        tag: "header",
        prompt: "Recreate this header using semantic HTML and OKLCH colors.",
      };
    }
    const capture = distillElement(params.element);
    return { ...capture, prompt: captureToPrompt(capture) };
  },
};
