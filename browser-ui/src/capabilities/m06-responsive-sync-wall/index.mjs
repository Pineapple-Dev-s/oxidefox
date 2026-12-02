/**
 * m06 — Responsive Sync Wall.
 *
 * Synchronized mobile / tablet / desktop multi-viewport matrix with scroll,
 * pointer, and input sync.
 */

const DEFAULT_VIEWPORTS = ["390x844", "768x1024", "1440x900"];

/**
 * Build a sync-wall configuration across a set of viewports.
 * @param {{ viewports?: string[], sync?: string }} [params]
 * @returns {object}
 */
function buildWall(params = {}) {
  return {
    viewports: params.viewports ?? DEFAULT_VIEWPORTS,
    sync: params.sync ?? "scroll+pointer+input",
    master: params.master ?? params.viewports?.[0] ?? DEFAULT_VIEWPORTS[0],
  };
}

export default {
  id: "m06",
  name: "Responsive Sync Wall",
  summary: "Drive mobile, tablet, and desktop viewports with synchronized scroll, pointer, and input.",
  keyboardShortcut: "Alt+R",
  targetFiles: [
    "browser-ui/src/capabilities/m06-responsive-sync-wall/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m06_responsive_sync_wall.rs",
    "docs/specs/m06.md",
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
    return buildWall(params);
  },
};
