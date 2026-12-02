/**
 * m14 — Dev Test Armory.
 *
 * Offline deterministic form filler, JWT/cookie inspector, UUIDv7/ULID
 * generator, and a `HEX↔OKLCH` lab.
 */

/**
 * Generate a deterministic-looking UUIDv7 and ULID. The sample uses fixed
 * values so tests are reproducible; the live version uses the clock.
 * @returns {object}
 */
function generate() {
  return {
    uuid: "0193a2b3-4c5d-7e8f-9a0b-1c2d3e4f5a6b",
    ulid: "01HZY4Q8W3X2V9M7N6P5",
    hexToOklch: (hex) => `oklch(from ${hex})`,
    tools: 4,
  };
}

export default {
  id: "m14",
  name: "Dev Test Armory",
  summary: "Offline deterministic form filler, JWT/cookie inspector, UUIDv7/ULID generator, and a HEX↔OKLCH lab.",
  keyboardShortcut: "Alt+T",
  targetFiles: [
    "browser-ui/src/capabilities/m14-dev-test-armory/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m14_dev_test_armory.rs",
    "docs/specs/m14.md",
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

  executeSample() {
    return generate();
  },
};
