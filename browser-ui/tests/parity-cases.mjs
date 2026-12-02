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
  { slot: "m03", name: "sample", params: {} },
  { slot: "m03", name: "single trap", params: { trap: { message: "boom 1234abcdef" } } },
  {
    slot: "m03",
    name: "redaction shapes",
    params: {
      traps: [
        { message: "password: hunter2 and url?api_key=abc&x=1 with AKIAIOSFODNN7EXAMPLE" },
        { message: "gh ghp_16C7e42F292c6912E7710c838347Ae178B4a sha 3f786850e387550fdab836ed7e6dc881de23001b" },
        { message: "Unexpected token in JSON at position 0 — see https://example.com/a?session=x" },
        { message: "Authorization: Basic dXNlcjpwYXNz; Cookie= sid; secret_key=s3cr3t éèà 🦊" },
        { message: "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiI0MiJ9.c2lnbmF0dXJl and eyJ.short" },
      ],
    },
  },
  {
    slot: "m03",
    name: "stacks + source maps + origins",
    params: {
      pageOrigin: "http://localhost:5173/",
      traps: [
        { message: "a", stack: "f@http://localhost:5173/assets/index-4f2a.js:2:7\n@http://x/b.js:1:1" },
        { message: "b", stack: "Error\n    at http://localhost:5173/assets/index-4f2a.js?t=1:1:12" },
        { message: "c", stack: "no frames\n  at weird (file.js:+1:2)\n  at ok (http://cdn.test/v.js:99999999999:1)" },
        { message: "d", source: "http://localhost:5173/x.js", line: 1, column: 1, crossOrigin: true },
        { message: "e", source: "http://localhost:5173/bad.js", line: 1, column: 1 },
        { message: "f", source: "http://localhost:5173/null.js", line: 1, column: 1 },
        { message: "Script error", source: "" },
      ],
      sourceMaps: {
        "http://other/index-4f2a.js": { sources: ["src/main.ts", "src/app.vue"], mappings: "AAAA,KACA;ACCA,SAAS" },
        "http://localhost:5173/bad.js": { sources: ["x"], mappings: "g" },
        "http://localhost:5173/null.js": null,
      },
    },
  },
  {
    slot: "m03",
    name: "capacity + seen + odd traps",
    params: {
      params: { capacity: 2.9, seen: ["deadbeef", 7, "cafebabe", "00000000"] },
      traps: [null, 42, "str", [], { message: 5, level: "warn" }, { message: "x 1", line: -3 }, { message: "x 2", line: 1e12 }],
      records: [{ status: 500 }, { status: "502", method: "post" }, { status: 599.9, method: "straße", url: "http://h/ü" }],
    },
  },
  {
    slot: "m03",
    name: "long message + whitespace",
    params: { traps: [{ message: `${"é".repeat(2100)}` }, { message: `${"é".repeat(2000)}x` }, { message: "  a \t\n b  " }, { message: "a b" }] },
  },
  { slot: "m12", name: "sample", params: {} },
  {
    slot: "m12",
    name: "contrast + AAA + targets",
    params: {
      prefersContrast: "more",
      viewport: { width: 800 },
      pageBackground: "rgba(255, 255, 255, 0.5)",
      elements: [
        { text: "a", color: "#767676", background: "#ffffff" },
        { text: "b", color: "#777777", background: "#ffffff", fontSize: 19, fontWeight: 700 },
        { text: "c", color: "#949494", background: "#ffffff", fontSize: 24 },
        { text: "d", color: "rgba(0,0,0,0.3)", background: "rgba(0, 0, 255, 0.2)" },
        { text: "  e \n f ", color: "oklch(70% 0.18 40)", tag: "BUTTON", width: 20.25, height: 40 },
        { text: "g", color: "nope", background: "#000" },
        { tag: "a", width: 10, height: 10, inline: true },
        { tag: "a", width: 10, height: 10, x: 900, y: 0 },
        { tag: "div", role: "Button", width: 48, height: 48 },
        { tag: "div", interactive: true, width: 0, height: 30 },
        { tag: "span", interactive: false, width: 2, height: 2 },
        null, 7, "x", [],
      ],
    },
  },
  {
    slot: "m12",
    name: "cls windows + spacing + slop",
    params: {
      params: { spacingBase: 8 },
      layoutShifts: [
        { value: 0.05, startTime: 0 }, { value: 0.05, startTime: 900 }, { value: 0.3, startTime: 1000, hadRecentInput: true },
        { value: 0.07, startTime: 2500 }, { value: 0.06 }, { value: -1, startTime: 3000 }, { startTime: 9 }, null,
      ],
      elements: [
        { tag: "h2", text: "🚀 Supercharge your workflow", spacing: [16, 12, 12, 1.5, 7.98, "8"] },
        { tag: "H3", text: "✨ Seamless, effortless sync — leverage it", spacing: [24, 13] },
        { tag: "p", text: "Unlock next-level productivity. Leveraged.", radius: 16 },
        { tag: "section", backgroundImage: "linear-gradient(90deg, #7c3aed, RGB(236 72 153) 100%, hsl(270 80% 60%))" },
        { tag: "div", radius: 16, boxShadow: "rgba(124, 58, 237, 0.5) 0px 0px 40px 0px" },
        { tag: "div", radius: 16, boxShadow: "0 0 24.5px oklch(65% 0.2 300)" },
        { tag: "div", radius: 16, boxShadow: "0px 0px 1.2.3px #ff00ff, 30px 0 #f0f" },
        { tag: "div", radius: 16 },
        { tag: "div", radius: 12 },
      ],
    },
  },
  { slot: "m12", name: "cls only + negative", params: { cls: 0.175, prefersContrast: "  " } },
  { slot: "m12", name: "nothing measurable", params: { elements: [{ hidden: true, text: "x" }], cls: -1 } },
];
