/**
 * m04 — Onion Skin Split.
 *
 * Reference ↔ localhost split-view with an onion-skin overlay, pixel-diff
 * blend, and alignment rulers.
 */

/**
 * Compute a blend mode for the overlay.
 * @param {{ mode?: string, blend?: string }} [params]
 * @returns {object}
 */
function buildView(params = {}) {
  const mode = params.mode ?? "split";
  const blend = params.blend ?? "pixel-diff";
  return {
    mode,
    blend,
    rulers: true,
    reference: params.referenceUrl ?? "about:blank",
    localhost: params.localhostUrl ?? "http://localhost:3000",
    opacity: params.opacity ?? 0.5,
  };
}

export default {
  id: "m04",
  name: "Onion Skin Split",
  summary: "Overlay a reference site over localhost with pixel-diff blending and alignment rulers.",
  keyboardShortcut: "Alt+O",
  targetFiles: [
    "browser-ui/src/capabilities/m04-onion-skin-split/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m04_onion_skin_split.rs",
    "docs/specs/m04.md",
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
    return buildView(params);
  },
};
