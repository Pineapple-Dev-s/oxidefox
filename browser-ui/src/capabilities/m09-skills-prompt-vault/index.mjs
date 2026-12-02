/**
 * m09 — Skills Prompt Vault.
 *
 * A sub-2 ms Rust-indexed vault for `SKILL.md`, system rules, and reusable UI
 * snippets. The UI side issues a fast lookup; the index lives in the daemon.
 */

/**
 * Look up a vault entry by query. The sample is deterministic and offline.
 * @param {{ query?: string }} [params]
 * @returns {object}
 */
function lookup(params = {}) {
  const query = params.query ?? "button";
  const latencyMs = 1.2;
  const entry = {
    name: `${query}.md`,
    kind: query.toLowerCase().includes("skill") ? "skill" : "snippet",
    body: `# ${query}\n\nReusable ${query} snippet for OxideFox slots.`,
  };
  return { latencyMs, entries: 42, index: "rust-trie", query, entry };
}

export default {
  id: "m09",
  name: "Skills Prompt Vault",
  summary: "A sub-2ms Rust-indexed vault for SKILL.md, system rules, and reusable UI snippets.",
  keyboardShortcut: "Cmd+Shift+S",
  targetFiles: [
    "browser-ui/src/capabilities/m09-skills-prompt-vault/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m09_skills_prompt_vault.rs",
    "docs/specs/m09.md",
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
    return lookup(params);
  },
};
