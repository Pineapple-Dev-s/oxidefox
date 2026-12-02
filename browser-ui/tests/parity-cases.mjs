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
];
