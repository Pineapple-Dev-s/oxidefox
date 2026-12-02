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
];
