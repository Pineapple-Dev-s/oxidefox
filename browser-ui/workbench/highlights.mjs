/**
 * Workbench highlights: the few numbers worth showing first for each slot.
 *
 * Pure and DOM-free, so the workbench overview, the slot pages, and the
 * tests all read the same summary of an `executeSample` result.
 */

const pct = (n) => `${n}%`;
const list = (a, n = 3) => (Array.isArray(a) ? a.slice(0, n).join(", ") + (a.length > n ? "…" : "") : "—");

/**
 * Summarize a slot result as `{ label, value, tone }` tiles.
 * `tone` is `ok`, `warn`, `err`, or `info`.
 * @param {string} id   Slot id (`m01` … `m15`).
 * @param {object} out  The slot's `executeSample` result.
 * @returns {{ label: string, value: string, tone: "ok" | "warn" | "err" | "info" }[]}
 */
export function highlights(id, out) {
  if (!out || typeof out !== "object") return [];
  const known = slotHighlights(id, out).filter((x) => x.value !== "—" && !/undefined|NaN/.test(x.value));
  return known.length >= 2 ? known : genericHighlights(out);
}

/** Primitive top-level fields, for results that are not a full sample. */
function genericHighlights(out) {
  return Object.entries(out)
    .filter(([, v]) => v !== null && ["string", "number", "boolean"].includes(typeof v) && String(v).length <= 48)
    .slice(0, 4)
    .map(([label, v]) => ({ label, value: String(v), tone: v === false ? "warn" : "info" }));
}

function slotHighlights(id, out) {
  const t = (label, value, tone = "info") => ({ label, value: String(value), tone });
  switch (id) {
    case "m01":
      return [
        t("element", `<${out.tag}>`),
        t("selector", out.selector),
        t("computed", out.computedTotal),
        t("palette", out.palette?.length ?? 0),
      ];
    case "m02":
      return [
        t("colors", out.palette?.length ?? 0),
        t("scheme", out.scheme ?? "—"),
        t("type scale", out.typeScale ? `${out.typeScale.name} ×${out.typeScale.ratio}` : "—"),
        t("samples", out.sampled),
      ];
    case "m03":
      return [
        t("captured", out.captured),
        t("forwarded", out.forwarded, "ok"),
        t("collapsed", out.collapsed),
        t("redactions", out.redactions, out.redactions ? "warn" : "ok"),
      ];
    case "m04": {
      if (!out.diff) return [t("mode", out.mode), t("diff", "degraded", "warn")];
      const tone = { identical: "ok", minor: "ok", drift: "warn", major: "err", empty: "info" }[out.diff.verdict] ?? "info";
      return [
        t("verdict", out.diff.verdict, tone),
        t("changed", pct(out.diff.percentage), tone),
        t("regions", out.diff.regionCount),
        t("drift", out.drift?.detected ? `${out.drift.dx}, ${out.drift.dy} px` : "none", out.drift?.detected ? "warn" : "ok"),
      ];
    }
    case "m05":
      return [
        t("mutations", out.mutations?.length ?? 0),
        t("undo", out.undoable ? "yes" : "no", out.undoable ? "ok" : "info"),
        t("rejected", out.rejected?.length ?? 0, out.rejected?.length ? "err" : "ok"),
        t("changes", out.changes?.length ?? 0),
      ];
    case "m06":
      return [
        t("viewports", out.viewports?.length ?? 0),
        t("sync", out.sync),
        t("coalesced", out.stats?.coalesced ?? 0),
        t("redacted", out.stats?.redacted ?? 0, out.stats?.redacted ? "warn" : "ok"),
      ];
    case "m07":
      return [
        t("fps", out.fps, out.overbudget ? "err" : "ok"),
        t("p95", out.frames ? `${out.frames.p95Ms} ms` : "—", out.overbudget ? "err" : "ok"),
        t("RAF loops", out.loopCount, out.multiRaf ? "warn" : "ok"),
        t("shaders", `${out.shaders} · ${out.gpu ?? "no GPU"}`),
      ];
    case "m08":
      return [
        t("endpoint", `${out.method} ${out.endpoint}`),
        t("status", out.status, out.status < 400 ? "ok" : "err"),
        t("interfaces", out.interface_count),
        t("outputs", list(out.outputs)),
      ];
    case "m09":
      return [
        t("latency", `${out.latencyMs} ms`, out.latencyMs <= out.budgetMs ? "ok" : "err"),
        t("results", out.total),
        t("entries", out.entries),
        t("index", out.index),
      ];
    case "m10":
      return [
        t("opt-in", out.optIn ? "granted" : "required", out.optIn ? "ok" : "warn"),
        t("compression", pct(Math.round((out.compression ?? 0) * 100))),
        t("nodes", `${out.compressedNodes}/${out.treeNodes}`),
        t("token", out.token?.status ?? "—", out.token?.status === "active" ? "ok" : "warn"),
      ];
    case "m11":
      return [
        t("commands", out.commands),
        t("matched", out.matched?.length ?? 0),
        t("latency", `${out.latencyMs} ms`, out.telemetry?.withinBudget === false ? "err" : "ok"),
        t("active", out.activeCommand ?? "—"),
      ];
    case "m12": {
      const tone = { pass: "ok", warn: "warn", fail: "err" }[out.severity] ?? "info";
      return [
        t("score", `${out.score}/100`, tone),
        t("severity", out.severity, tone),
        t("level", out.level),
        t("signals", out.signals?.length ?? 0, out.signals?.length ? "warn" : "ok"),
      ];
    }
    case "m13":
      return [
        t("repo", out.repo ?? "—"),
        t("live ports", list(out.livePorts, 4) || "none", out.livePorts?.length ? "ok" : "info"),
        t("workspaces", out.workspaces?.length ?? 0),
        t("conflicts", out.conflicts?.length ?? 0, out.conflicts?.length ? "warn" : "ok"),
      ];
    case "m14":
      return [
        t("uuidv7", out.uuid),
        t("ulid", out.ulid),
        t("jwt", out.jwt?.status ?? "—", out.jwt?.status === "active" ? "ok" : "warn"),
        t("color", out.hexToOklch ?? "—"),
      ];
    case "m15":
      return [
        t("fps", out.telemetry?.fps ?? out.fps, out.telemetry?.stale ? "warn" : "ok"),
        t("zen", out.zenMode ? "on" : "off"),
        t("rail", `${out.railWidth} px`),
        t("ring", `${out.telemetry?.buffered ?? 0}/${out.telemetry?.capacity ?? 0}`),
      ];
    default:
      return [];
  }
}

/**
 * The headline metric of a slot (the first highlight), for overview cards.
 * @param {string} id
 * @param {object} out
 * @returns {{ label: string, value: string, tone: string } | null}
 */
export function headline(id, out) {
  return highlights(id, out)[0] ?? null;
}

/**
 * Parse the params editor's text. Empty text means `{}`.
 * @param {string} text
 * @returns {{ ok: true, value: object } | { ok: false, error: string }}
 */
export function parseParams(text) {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: true, value: {} };
  try {
    const value = JSON.parse(trimmed);
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return { ok: false, error: "Params must be a JSON object." };
    }
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error: `Invalid JSON: ${error.message}` };
  }
}

/**
 * Resolve a location hash to a route: the overview or one slot.
 * @param {string} hash   e.g. `""`, `"#m04"`, `"#/m04"`.
 * @param {readonly string[]} ids
 * @returns {{ view: "overview" } | { view: "slot", id: string }}
 */
export function route(hash, ids) {
  const id = String(hash || "").replace(/^#\/?/, "").toLowerCase();
  return ids.includes(id) ? { view: "slot", id } : { view: "overview" };
}
