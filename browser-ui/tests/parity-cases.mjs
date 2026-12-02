/**
 * Shared Rust ↔ UI parity cases. `scripts/parity.mjs` runs each case through
 * `oxidefox exec <slot>` and the UI module and requires identical JSON.
 * Add a case whenever a slot gains a code path that both sides implement.
 */
export const PARITY_CASES = [
  { slot: "m01", name: "sample", params: {} },
  {
    slot: "m01",
    name: "shadow + frame",
    params: { capture: { tag: "button", selector: "button.primary", hostSelector: "ox-card", crossOrigin: true } },
  },
  {
    slot: "m01",
    name: "path + redaction + motion",
    params: {
      capture: {
        tag: "a",
        path: [
          { tag: "a", classes: ["Card_link__9xk2P"], attributes: [["data-testid", "cta"]], nthOfType: 2, ofTypeCount: 4 },
          { tag: "nav", id: "main-nav" },
        ],
        attributes: [["href", "/pricing"], ["data-session-token", "abc"], ["aria-label", "Pricing"]],
        computed: [
          ["color", "oklch(70% 0.18 40)"], ["animation-name", "pulse"], ["animation-duration", "1.5s"],
          ["animation-iteration-count", "infinite"], ["transform", "translateY(-2px)"],
        ],
        text: "Pricing",
      },
    },
  },
  {
    slot: "m01",
    name: "group",
    params: { captures: [{ tag: "h1", selector: "h1.title" }, { tag: "p", selector: "p.lead", text: "Hi" }] },
  },
  { slot: "m02", name: "sample", params: {} },
  { slot: "m02", name: "fallback", params: { samples: [], name: "Empty Site!" } },
  {
    slot: "m02",
    name: "capped rainbow + light scheme",
    params: {
      name: "rainbow",
      maxColors: 5,
      scheme: "light",
      samples: Array.from({ length: 24 }, (_, i) => ({
        color: `hsl(${i * 15}, 80%, 45%)`,
        backgroundColor: i % 3 === 0 ? "#ffffff" : "rgba(255,255,255,0.5)",
        fontFamily: i % 2 ? "'Söhne', sans-serif" : "Georgia, serif",
        fontSize: `${12 + i}px`,
        fontWeight: String(100 * ((i % 9) + 1)),
        weight: (i % 4) + 0.5,
      })),
    },
  },
  {
    slot: "m02",
    name: "variables + odd input",
    params: {
      variables: { "--bg": "var(--base)", "--base": "oklch(98% 0.01 90)", "--fg": "#111" },
      samples: [
        { backgroundColor: "var(--bg)", color: "var(--fg)", fontFamily: "var(--font, 'IBM Plex Sans')", fontSize: "1rem", weight: 5 },
        { color: "var(--missing)", fontSize: "bogus", fontWeight: "bold" },
        null,
        { color: "oklch(60% 0.5 300)", backgroundColor: "currentColor" },
      ],
    },
  },
];
