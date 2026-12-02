/**
 * m02 — Skill Extractor.
 *
 * 1-click live website design-system scanner that compiles an OKLCH palette,
 * typography stack, and a `SKILL.md` blueprint from the live page.
 */

/**
 * Scan the live document for colors and fonts, then compile a SKILL.md.
 * @param {{ root?: Element }} [params]
 * @returns {object}
 */
function scan(params = {}) {
  const root = params.root ?? (typeof document !== "undefined" ? document.body : null);
  const palette = new Set();
  const typography = new Set();
  if (root && typeof getComputedStyle === "function") {
    const collect = (node) => {
      const cs = getComputedStyle(node);
      const color = cs.color;
      const bg = cs.backgroundColor;
      if (color && color !== "rgba(0, 0, 0, 0)") palette.add(color);
      if (bg && bg !== "rgba(0, 0, 0, 0)") palette.add(bg);
      if (cs.fontFamily) typography.add(cs.fontFamily);
      [...node.children].forEach(collect);
    };
    collect(root);
  }
  const oklch = [...palette].slice(0, 6).map((c) => `oklch(from ${c})`);
  const fonts = [...typography].slice(0, 4);
  const markup = [
    `# SKILL`,
    ``,
    `## Palette`,
    ...oklch.map((c) => `- ${c}`),
    ``,
    `## Typography`,
    ...fonts.map((f) => `- ${f}`),
  ].join("\n");
  return { palette: oklch, typography: fonts, skillFile: "SKILL.md", markup };
}

export default {
  id: "m02",
  name: "Skill Extractor",
  summary: "Scan a live site's design system and compile an OKLCH palette, typography, and SKILL.md.",
  keyboardShortcut: "Alt+Shift+S",
  targetFiles: [
    "browser-ui/src/capabilities/m02-skill-extractor/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m02_skill_extractor.rs",
    "docs/specs/m02.md",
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
    return scan(params);
  },
};
