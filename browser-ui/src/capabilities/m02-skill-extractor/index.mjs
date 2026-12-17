/**
 * m02 — Skill Extractor.
 *
 * One-click live website design-system scanner. It samples a bounded set of
 * visible elements, clusters their colors perceptually in OKLab, converts the
 * palette to OKLCH, extracts the typography stack and type scale, and
 * compiles a ready-to-use `SKILL.md` blueprint (plus an `m09` vault entry).
 *
 * - {@link scanDocument} reads the live page (read-only).
 * - {@link extract} compiles samples; it is a faithful port of
 *   `crates/oxidefox-daemon/src/capabilities/m02_skill_extractor.rs` and
 *   produces identical output.
 * - {@link renderSwatchesHtml} renders a palette preview.
 *
 * The OKLCH math lives in `../../core/color.mjs` (documented there).
 */

import { contrastRatio, deltaEOk, formatNumber, formatOklch, parseColorFull, rgbToOklch, roundTo, toHex } from "../../core/color.mjs";

/** At most this many elements are sampled per extraction. */
export const MAX_SAMPLES = 512;
/** Palette size when `maxColors` is not given. */
export const DEFAULT_MAX_COLORS = 8;
/** Largest `maxColors` accepted. */
export const MAX_COLORS_LIMIT = 16;
/** Colors closer than this OKLab distance (ΔE OK) merge into one cluster. */
export const CLUSTER_THRESHOLD = 0.04;
/** Least OKLCH chroma for a color to count as an accent. */
export const ACCENT_MIN_CHROMA = 0.08;
/** WCAG AA contrast ratio for body text. */
export const AA_TEXT = 4.5;

const NAMED_SCALES = [
  [1.067, "minor second"], [1.125, "major second"], [1.2, "minor third"], [1.25, "major third"],
  [1.333, "perfect fourth"], [1.414, "augmented fourth"], [1.5, "perfect fifth"], [1.618, "golden ratio"],
];
const FALLBACK_COLORS = [["background", "#fafafa"], ["foreground", "#171717"], ["support-1", "#737373"]];
const FLOAT = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The deterministic sample input (identical to the Rust sample). */
export const SAMPLE_INPUT = Object.freeze({
  name: "oxidefox",
  variables: { "--ox-rust": "#ff4f00", "--ox-obsidian": "#09090b", "--ox-titanium": "#f4f4f6" },
  samples: [
    { tag: "body", backgroundColor: "var(--ox-obsidian)", color: "var(--ox-titanium)", fontFamily: "Inter, system-ui, sans-serif", fontSize: "16px", fontWeight: "400", weight: 6 },
    { tag: "main", backgroundColor: "#0a0a0c", color: "#f4f4f6", fontFamily: "Inter, sans-serif", fontSize: "16px", fontWeight: "400", weight: 4 },
    { tag: "h1", color: "#f4f4f6", fontFamily: "\"Inter Display\", Inter, sans-serif", fontSize: "48.83px", fontWeight: "800" },
    { tag: "h2", color: "#f4f4f6", fontFamily: "\"Inter Display\", Inter, sans-serif", fontSize: "39.06px", fontWeight: "700" },
    { tag: "h3", color: "#f4f4f6", fontFamily: "Inter, sans-serif", fontSize: "1.5625rem", fontWeight: "700" },
    { tag: "p", color: "#a1a1aa", fontFamily: "Inter, sans-serif", fontSize: "16px", fontWeight: "400", weight: 3 },
    { tag: "small", color: "#a1a1aa", fontFamily: "Inter, sans-serif", fontSize: "12.8px", fontWeight: "400" },
    { tag: "h4", color: "#f4f4f6", fontFamily: "Inter, sans-serif", fontSize: "20px", fontWeight: "600" },
    { tag: "button", backgroundColor: "var(--ox-rust)", color: "#09090b", fontFamily: "Inter, sans-serif", fontSize: "14px", fontWeight: "700" },
    { tag: "a", color: "#ff5a0d", fontFamily: "Inter, sans-serif", fontSize: "16px", fontWeight: "500" },
    { tag: "code", backgroundColor: "#121216", color: "#ffb000", fontFamily: "\"JetBrains Mono\", ui-monospace, monospace", fontSize: "14px", fontWeight: "400" },
    { tag: "hr", backgroundColor: "#27272a", weight: 0.5 },
    { tag: "div", backgroundColor: "rgba(0, 0, 0, 0)", color: "#0b0b0d" },
    { tag: "span", color: "oklch(70% 0.4 145)", fontFamily: "Inter, sans-serif", fontSize: "16px", weight: 0.2 },
  ],
});

/**
 * Resolve `var(--name[, fallback])` references (depth-limited to 8).
 * @param {string} value
 * @param {Record<string, string>} vars
 */
export function resolveVars(value, vars) {
  let current = String(value).trim();
  for (let round = 0; round < 8; round += 1) {
    const start = current.indexOf("var(");
    if (start === -1) break;
    let depth = 0;
    let end = -1;
    for (let i = start; i < current.length; i += 1) {
      if (current[i] === "(") depth += 1;
      else if (current[i] === ")") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end === -1) break;
    const inner = current.slice(start + 4, end);
    const comma = inner.indexOf(",");
    const name = (comma === -1 ? inner : inner.slice(0, comma)).trim();
    const fallback = comma === -1 ? null : inner.slice(comma + 1).trim();
    const replacement = Object.prototype.hasOwnProperty.call(vars, name)
      ? String(vars[name]).trim()
      : fallback ?? "";
    current = `${current.slice(0, start)}${replacement}${current.slice(end + 1)}`;
  }
  return current.trim();
}

/** Parse a CSS font size into pixels (`px`, `rem`/`em` at 16px, bare numbers). */
export function parsePx(value) {
  const v = String(value).trim();
  let num = v;
  let factor = 1;
  if (v.endsWith("px")) num = v.slice(0, -2);
  else if (v.endsWith("rem")) [num, factor] = [v.slice(0, -3), 16];
  else if (v.endsWith("em")) [num, factor] = [v.slice(0, -2), 16];
  num = num.trim();
  if (!FLOAT.test(num)) return null;
  const parsed = Number(num) * factor;
  return Number.isFinite(parsed) && parsed > 0 ? roundTo(parsed, 2) : null;
}

/** The primary family of a `font-family` list, unquoted. */
export function primaryFamily(value) {
  const first = String(value).split(",")[0].trim();
  const unquoted = first.replace(/^["']+|["']+$/g, "").trim();
  return unquoted || null;
}

/**
 * Fit a modular type scale.
 * @param {number[]} sizes
 * @returns {{ base: number, ratio: number, name: string, steps: number[] }}
 */
export function fitTypeScale(sizes) {
  if (!sizes.length) return { base: 16, ratio: 1, name: "flat", steps: [16] };
  const counts = [];
  for (const s of sizes) {
    const hit = counts.find(([v]) => v === s);
    if (hit) hit[1] += 1;
    else counts.push([s, 1]);
  }
  counts.sort((a, b) => b[1] - a[1] || Math.abs(a[0] - 16) - Math.abs(b[0] - 16) || a[0] - b[0]);
  const base = counts[0][0];
  const steps = counts.map(([v]) => v).sort((a, b) => a - b);
  const ratios = [];
  for (let i = 1; i < steps.length; i += 1) {
    const r = steps[i] / steps[i - 1];
    if (r >= 1.05) ratios.push(r);
  }
  if (!ratios.length) return { base, ratio: 1, name: "flat", steps };
  ratios.sort((a, b) => a - b);
  const mid = Math.floor(ratios.length / 2);
  const median = ratios.length % 2 === 0 ? (ratios[mid - 1] + ratios[mid]) / 2 : ratios[mid];
  let nearest = NAMED_SCALES[0];
  for (const scale of NAMED_SCALES) {
    if (Math.abs(scale[0] - median) < Math.abs(nearest[0] - median)) nearest = scale;
  }
  if (Math.abs(nearest[0] - median) <= 0.03) return { base, ratio: nearest[0], name: nearest[1], steps };
  return { base, ratio: roundTo(median, 3), name: "custom", steps };
}

function slugify(name) {
  let out = "";
  for (const c of String(name)) {
    if (/[A-Za-z0-9]/.test(c)) out += c.toLowerCase();
    else if (out && !out.endsWith("-")) out += "-";
  }
  out = out.replace(/-+$/, "");
  return out || "site";
}

function clusterObservations(obs) {
  const merged = [];
  for (const o of obs) {
    const hit = merged.find((m) => m.hex === o.hex && m.bg === o.bg);
    if (hit) hit.weight += o.weight;
    else merged.push({ ...o });
  }
  const totals = new Map();
  for (const o of merged) {
    const e = totals.get(o.hex) ?? { w: 0, bg: 0, fg: 0 };
    e.w += o.weight;
    if (o.bg) e.bg += o.weight;
    else e.fg += o.weight;
    totals.set(o.hex, e);
  }
  const unique = [...totals.entries()]
    .sort(([a], [b]) => cmp(a, b))
    .map(([hex, t]) => {
      const first = merged.find((m) => m.hex === hex);
      return { hex, rgb: first.rgb, clipped: first.clipped, ...t };
    })
    .sort((a, b) => b.w - a.w || cmp(a.hex, b.hex));
  const clusters = [];
  for (const u of unique) {
    const hit = clusters.find((c) => deltaEOk(c.rgb, u.rgb) < CLUSTER_THRESHOLD);
    if (hit) {
      hit.weight += u.w;
      hit.bgWeight += u.bg;
      hit.fgWeight += u.fg;
      hit.clipped = hit.clipped || u.clipped;
    } else {
      clusters.push({ rgb: u.rgb, hex: u.hex, weight: u.w, bgWeight: u.bg, fgWeight: u.fg, clipped: u.clipped, role: "" });
    }
  }
  return clusters;
}

function pickMax(clusters, key) {
  let best = -1;
  clusters.forEach((c, i) => {
    if (c.role || key(c) <= 0) return;
    if (best === -1 || key(c) > key(clusters[best])) best = i;
  });
  return best;
}

function assignRoles(clusters) {
  let i = pickMax(clusters, (c) => c.bgWeight);
  if (i !== -1) clusters[i].role = "background";
  i = pickMax(clusters, (c) => c.fgWeight);
  if (i !== -1) clusters[i].role = "foreground";
  i = pickMax(clusters, (c) => {
    const chroma = rgbToOklch(c.rgb).c;
    return chroma >= ACCENT_MIN_CHROMA ? chroma : 0;
  });
  if (i !== -1) clusters[i].role = "accent";
  const rank = (role) => ({ background: 0, foreground: 1, accent: 2 })[role] ?? 3;
  clusters.sort((a, b) => rank(a.role) - rank(b.role) || b.weight - a.weight || cmp(a.hex, b.hex));
}

/**
 * Compile design-system samples into a palette, typography, and `SKILL.md`.
 * @param {{ samples?: object[], variables?: Record<string,string>, name?: string,
 *   scheme?: "dark"|"light", maxColors?: number }} [params]
 */
export function extract(params = {}) {
  const usingSample = !Array.isArray(params.samples);
  const src = usingSample ? SAMPLE_INPUT : params;
  const nonBlank = (v) => (typeof v === "string" && v.trim() ? v : null);
  const name = nonBlank(params.name) ?? nonBlank(src.name) ?? "site";
  const maxColors = Number.isFinite(params.maxColors)
    ? Math.trunc(Math.min(MAX_COLORS_LIMIT, Math.max(1, params.maxColors)))
    : DEFAULT_MAX_COLORS;
  const vars = {};
  if (src.variables && typeof src.variables === "object" && !Array.isArray(src.variables)) {
    for (const [k, v] of Object.entries(src.variables)) if (typeof v === "string") vars[k] = v;
  }
  const allSamples = src.samples ?? [];
  const notes = [];
  if (usingSample) notes.push("No samples were supplied; used the built-in deterministic sample.");
  if (allSamples.length > MAX_SAMPLES) {
    notes.push(`Sampled the first ${MAX_SAMPLES} of ${allSamples.length} elements to stay within budget.`);
  }
  const samples = allSamples.slice(0, MAX_SAMPLES);

  const observations = [];
  const clippedInputs = [];
  for (const s of samples) {
    if (!s || typeof s !== "object") continue;
    const weight = Number.isFinite(s.weight) && s.weight > 0 ? s.weight : 1;
    for (const [key, bg, factor] of [["color", false, 1], ["backgroundColor", true, 2], ["background-color", true, 2]]) {
      if (typeof s[key] !== "string") continue;
      const value = resolveVars(s[key], vars);
      const parsed = parseColorFull(value);
      if (!parsed || parsed.rgb.a === 0) continue;
      if (parsed.clipped && !clippedInputs.includes(value)) clippedInputs.push(value);
      const opaque = { ...parsed.rgb, a: 1 };
      observations.push({ hex: toHex(opaque), rgb: opaque, weight: weight * factor * parsed.rgb.a, bg, clipped: parsed.clipped });
    }
  }
  const fallback = observations.length === 0;
  let clusters;
  if (fallback) {
    notes.push("No usable colors were found; emitted a neutral default palette.");
    clusters = FALLBACK_COLORS.map(([role, hex]) => ({
      rgb: parseColorFull(hex).rgb, hex, weight: 1, bgWeight: 0, fgWeight: 0, clipped: false, role,
    }));
  } else {
    clusters = clusterObservations(observations);
    assignRoles(clusters);
  }
  const totalWeight = clusters.reduce((sum, c) => sum + c.weight, 0);
  const background = clusters.find((c) => c.role === "background")?.rgb;
  if (background) {
    const before = clusters.length;
    clusters = clusters.filter(
      (c) =>
        c.role === "background" || c.role === "foreground" ||
        contrastRatio(c.rgb, background) >= 1.1 || c.weight / totalWeight >= 0.05
    );
    const pruned = before - clusters.length;
    if (pruned > 0) notes.push(`Pruned ${pruned} near-invisible color(s) (contrast < 1.1:1 against the background).`);
  }
  if (clusters.length > maxColors) {
    notes.push(`Capped the palette at ${maxColors} of ${clusters.length} clusters.`);
    clusters = clusters.slice(0, maxColors);
  }
  let n = 0;
  for (const c of clusters) if (!c.role) c.role = `support-${(n += 1)}`;
  if (clippedInputs.length) {
    notes.push(`Clipped ${clippedInputs.length} out-of-gamut color(s) to sRGB by reducing OKLCH chroma: ${clippedInputs.join(", ")}.`);
  }
  const bgRgb = background ?? { r: 1, g: 1, b: 1, a: 1 };
  const scheme = params.scheme === "dark" || params.scheme === "light"
    ? params.scheme
    : rgbToOklch(bgRgb).l < 0.5 ? "dark" : "light";

  const colors = clusters.map((c) => {
    const contrast = contrastRatio(c.rgb, bgRgb);
    return {
      clipped: c.clipped,
      contrast: roundTo(contrast, 2),
      hex: c.hex,
      oklch: formatOklch(rgbToOklch(c.rgb)),
      role: c.role,
      share: roundTo(totalWeight > 0 ? c.weight / totalWeight : 0, 3),
      textSafe: contrast >= AA_TEXT,
    };
  });
  const palette = colors.map((c) => c.oklch);

  let families = [];
  const sizes = [];
  const weights = [];
  for (const s of samples) {
    if (!s || typeof s !== "object") continue;
    if (typeof s.fontFamily === "string") {
      const stack = resolveVars(s.fontFamily, vars);
      const family = primaryFamily(stack);
      if (family) {
        const hit = families.find((f) => f[0] === family);
        if (hit) hit[1] += 1;
        else families.push([family, 1, stack]);
      }
    }
    if (typeof s.fontSize === "string") {
      const px = parsePx(resolveVars(s.fontSize, vars));
      if (px !== null) sizes.push(px);
    }
    if (typeof s.fontWeight === "string" && /^\d+$/.test(s.fontWeight.trim())) {
      const w = Number(s.fontWeight.trim());
      if (w <= 0xffffffff && !weights.includes(w)) weights.push(w);
    }
  }
  families.sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]));
  weights.sort((a, b) => a - b);
  if (!families.length) {
    notes.push("No font families were observed; defaulted to system-ui.");
    families = [["system-ui", 0, "system-ui, sans-serif"]];
  }
  const typography = families.map((f) => f[0]);
  const scale = fitTypeScale(sizes);
  const slug = slugify(name);
  const markup = compileSkillMd({
    name, slug, scheme, colors, families, weights,
    base: scale.base, ratio: scale.ratio, scaleName: scale.name, steps: scale.steps,
  });
  const tags = ["design-system", "palette", "typography", scheme, ...typography.slice(0, 2).map(slugify)];
  return {
    blueprint: { markup, name: slug, palette: [...palette], typography: [...typography], version: "1.0.0" },
    colors,
    fallback,
    markup,
    name,
    notes,
    palette,
    sampled: samples.length,
    scheme,
    skillFile: "SKILL.md",
    typeScale: { base: scale.base, name: scale.name, ratio: scale.ratio, steps: scale.steps },
    typography,
    vaultEntry: { body: markup, kind: "skill", name: `${slug}-design-system.md`, tags },
    weights,
  };
}

function compileSkillMd(d) {
  let md = `---\nname: ${d.slug}-design-system\ndescription: Design system extracted from ${d.name} by the OxideFox m02 Skill Extractor. Load it before writing UI for this project.\nversion: 1.0.0\n---\n\n`;
  md += `# SKILL — ${d.name} design system\n\n`;
  md += `Color scheme: **${d.scheme}**. All colors are OKLCH; hex is provided for tooling only.\n\n`;
  md += "## Palette\n\n| Role | OKLCH | Hex | Share | Contrast vs background |\n|---|---|---|---|---|\n";
  for (const c of d.colors) {
    const contrast = c.role === "background"
      ? "—"
      : `${formatNumber(c.contrast, 2)}:1${c.contrast >= AA_TEXT ? " (AA text)" : ""}`;
    md += `| ${c.role} | \`${c.oklch}\` | \`${c.hex}\` | ${formatNumber(c.share * 100, 1)}% | ${contrast} |\n`;
  }
  md += "\n## Typography\n\n";
  d.families.forEach(([family, count, stack], i) => {
    const label = i === 0 ? "Primary" : i === 1 ? "Secondary" : "Also used";
    md += `- ${label}: **${family}** — \`${stack}\` (${count} element${count === 1 ? "" : "s"})\n`;
  });
  if (d.weights.length) md += `- Weights: ${d.weights.join(", ")}\n`;
  md += `- Type scale: base ${formatNumber(d.base, 2)}px, ratio ${formatNumber(d.ratio, 3)} (${d.scaleName}); observed steps: ${d.steps.map((s) => formatNumber(s, 2)).join(", ")}px\n`;
  md += "\n## Tokens\n\n```css\n:root {\n";
  for (const c of d.colors) md += `  --color-${c.role}: ${c.oklch};\n`;
  if (d.families.length) md += `  --font-primary: ${d.families[0][2]};\n`;
  md += `  --text-base: ${formatNumber(d.base, 2)}px;\n`;
  md += `  --text-ratio: ${formatNumber(d.ratio, 3)};\n`;
  md += "}\n```\n\n## Usage rules\n\n";
  const fg = d.colors.find((c) => c.role === "foreground");
  if (fg) {
    md += `- Body text uses \`--color-foreground\` on \`--color-background\` (${formatNumber(fg.contrast, 2)}:1, ${fg.contrast >= AA_TEXT ? "passes WCAG AA" : "FAILS WCAG AA — fix before shipping"}).\n`;
  }
  if (d.colors.some((c) => c.role === "accent")) {
    md += "- Reserve `--color-accent` for interactive and focus states; never for body text blocks.\n";
  }
  md += "- Do not introduce colors outside this palette. Derive tints and shades by changing OKLCH lightness only, keeping chroma and hue.\n";
  md += "- Size text with the type scale: `calc(var(--text-base) * pow(var(--text-ratio), n))`.\n";
  md += "- Use the primary family for UI and body copy; secondary families only where the source uses them.\n";
  return md;
}

/**
 * Sample a live document's design system (read-only). Hidden and zero-area
 * elements are skipped; each sample is weighted by its on-screen area.
 * @param {Document} doc
 * @param {{ maxSamples?: number, view?: Window }} [options]
 * @returns {{ samples: object[], variables: Record<string,string>, scheme: "dark"|"light"|undefined, name: string }}
 */
export function scanDocument(doc, options = {}) {
  const view = options.view ?? doc.defaultView ?? globalThis;
  const maxSamples = Math.min(options.maxSamples ?? MAX_SAMPLES, MAX_SAMPLES);
  const samples = [];
  const viewportArea = Math.max(1, (view.innerWidth || 1280) * (view.innerHeight || 800));
  const elements = doc.body ? [doc.body, ...doc.body.querySelectorAll("*")] : [];
  for (const el of elements) {
    if (samples.length >= maxSamples) break;
    const rect = el.getBoundingClientRect?.();
    const area = rect ? rect.width * rect.height : 0;
    if (!area) continue;
    const cs = view.getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) === 0) continue;
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const sample = {
      tag: el.tagName.toLowerCase(),
      backgroundColor: cs.backgroundColor,
      weight: roundTo(Math.min(10, Math.max(0.1, (area / viewportArea) * 10)), 2),
    };
    if (hasText) {
      Object.assign(sample, { color: cs.color, fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: String(cs.fontWeight) });
    }
    samples.push(sample);
  }
  const variables = {};
  const root = doc.documentElement ? view.getComputedStyle(doc.documentElement) : null;
  if (root) {
    for (const prop of root) {
      if (prop.startsWith("--")) variables[prop] = root.getPropertyValue(prop).trim();
    }
  }
  let scheme;
  if (typeof view.matchMedia === "function") {
    scheme = view.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return { name: doc.location?.hostname || doc.title || "site", samples, scheme, variables };
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/**
 * Render a palette preview (one swatch per color) as an HTML fragment.
 * @param {ReturnType<typeof extract>} result
 */
export function renderSwatchesHtml(result) {
  return `<div class="m02-swatches">${result.colors
    .map(
      (c) =>
        `<figure class="m02-swatch" data-role="${escapeHtml(c.role)}">` +
        `<span class="m02-chip" style="background:${escapeHtml(c.oklch)}"></span>` +
        `<figcaption><strong>${escapeHtml(c.role)}</strong><code>${escapeHtml(c.oklch)}</code>` +
        `<small>${escapeHtml(c.hex)} · ${escapeHtml(formatNumber(c.contrast, 2))}:1</small></figcaption></figure>`
    )
    .join("")}</div>`;
}

export default {
  id: "m02",
  name: "Skill Extractor",
  summary: "Scan a live site's design system into an OKLCH palette, typography, and a SKILL.md blueprint.",
  keyboardShortcut: "Alt+K (command bar)",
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
      targetFiles: [...this.targetFiles],
    };
  },

  /**
   * Scan `params.document` when given, otherwise compile `params.samples`
   * (or the deterministic sample).
   * @param {object} [params]
   */
  executeSample(params = {}) {
    if (params.document) {
      const scanned = scanDocument(params.document, params);
      return extract({ ...scanned, name: params.name ?? scanned.name, maxColors: params.maxColors });
    }
    return extract(params);
  },
};
