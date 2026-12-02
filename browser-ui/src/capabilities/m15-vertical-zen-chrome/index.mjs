/**
 * m15 — Vertical Zen Chrome.
 *
 * 120fps collapsible vertical tabs, borderless Zen mode (`userChrome.css`),
 * and a Rust telemetry status bar.
 */

/**
 * Build a Zen chrome configuration.
 * @param {{ zen?: boolean, fps?: number }} [params]
 * @returns {object}
 */
function buildZen(params = {}) {
  return {
    fps: params.fps ?? 120,
    zenMode: params.zen ?? true,
    vertical: true,
    railWidth: 40,
    statusBar: true,
    telemetry: { fps: params.fps ?? 120, memory: "rust-ringbuffer" },
  };
}

export default {
  id: "m15",
  name: "Vertical Zen Chrome",
  summary: "120fps collapsible vertical tabs, borderless Zen mode, and a Rust telemetry status bar.",
  keyboardShortcut: "Cmd+Shift+Z",
  targetFiles: [
    "browser-ui/src/capabilities/m15-vertical-zen-chrome/index.mjs",
    "engine/chrome/slots/m15-vertical-zen-chrome.css",
    "crates/oxidefox-daemon/src/capabilities/m15_vertical_zen_chrome.rs",
    "docs/specs/m15.md",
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
    return buildZen(params);
  },
};
