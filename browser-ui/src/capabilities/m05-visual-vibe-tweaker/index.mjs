/**
 * m05 — Visual Vibe Tweaker.
 *
 * Live visual DOM/CSS inspector-editor with an undoable mutation AST that
 * emits an exact code-change prompt.
 */

/**
 * A mutation is a small AST node: set/remove a declaration on a selector.
 * @typedef {{ type: "set" | "remove", selector: string, prop: string, value?: string }} Mutation
 */

/**
 * Apply a mutation to a CSS rule slice and return a diff-style prompt.
 * @param {{ mutation?: Mutation }} [params]
 * @returns {object}
 */
function applyMutation(params = {}) {
  const mutation = params.mutation ?? { type: "set", selector: ".btn", prop: "color", value: "oklch(70% 0.18 40)" };
  const undoable = true;
  const prompt =
    mutation.type === "remove"
      ? `Remove the '${mutation.prop}' declaration from '${mutation.selector}'.`
      : `Change the ${mutation.prop} of '${mutation.selector}' to ${mutation.value}.`;
  return { mutation, undoable, prompt };
}

export default {
  id: "m05",
  name: "Visual Vibe Tweaker",
  summary: "Edit CSS visually with an undoable mutation AST and emit an exact code-change prompt.",
  keyboardShortcut: "Alt+V",
  targetFiles: [
    "browser-ui/src/capabilities/m05-visual-vibe-tweaker/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m05_visual_vibe_tweaker.rs",
    "docs/specs/m05.md",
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

  executeSample(params = {}) {
    return applyMutation(params);
  },
};
