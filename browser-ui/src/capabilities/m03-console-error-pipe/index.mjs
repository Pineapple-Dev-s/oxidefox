/**
 * m03 — Console Error Pipe.
 *
 * Real-time pipe of localhost errors, unhandled rejections, and HTTP 5xx
 * responses to AI agents. Traps are fingerprinted and deduplicated so agents
 * do not drown in repeat noise.
 */

/**
 * Fingerprint a message by stripping volatile numbers and paths.
 * @param {string} message
 * @returns {string}
 */
function fingerprint(message) {
  return message.replace(/[0-9a-f]{16,}/gi, "<id>").replace(/:\d+/g, ":<n>").slice(0, 120);
}

/**
 * Deduplicate an incoming trap against a recent set.
 * @param {object} trap
 * @param {Set<string>} seen
 * @returns {{ deduplicated: boolean, trap: object }}
 */
function dedup(trap, seen) {
  const fp = fingerprint(trap.message);
  if (seen.has(fp)) return { deduplicated: true, trap };
  seen.add(fp);
  return { deduplicated: false, trap: { ...trap, fingerprint: fp } };
}

export default {
  id: "m03",
  name: "Console Error Pipe",
  summary: "Deduplicate localhost errors, unhandled rejections, and 5xx responses into a clean AI feed.",
  keyboardShortcut: "Alt+E",
  targetFiles: [
    "browser-ui/src/capabilities/m03-console-error-pipe/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m03_console_error_pipe.rs",
    "docs/specs/m03.md",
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
    const seen = new Set();
    const result = dedup(params.trap ?? { level: "error", message: "boom", source: "app.js", line: 12 }, seen);
    return { deduplicated: result.deduplicated, captured: 1, sample: result.trap.message };
  },
};
