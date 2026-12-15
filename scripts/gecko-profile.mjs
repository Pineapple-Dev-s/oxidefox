// E02: where a Gecko thread's CPU goes, from a profile in Gecko's own
// format (`Services.profiler.getProfileDataAsync()`), with no symbols: the
// label frames (C++ entry points Gecko names itself) and JS functions are
// enough to tell a timer, the session store or the HUD apart.

/**
 * The columns of one Gecko table (`{ schema, data }`), by name.
 * @param {{ schema?: object, data?: any[] } | undefined} table
 * @returns {{ rows: any[], col: (name: string) => number }}
 */
function table(table) {
  const schema = table?.schema ?? {};
  return { rows: Array.isArray(table?.data) ? table.data : [], col: (name) => (Number.isInteger(schema[name]) ? schema[name] : -1) };
}

/** A JS frame: `name (scheme://…/file.js:line:column)`, maybe more after. */
const JS_FRAME = /^(.*?)\s*\(([a-z][a-z0-9+.-]*:\/\/?[^()]*)\)/i;

/**
 * A frame's location, short: `fn (SessionStore.sys.mjs:120)` for JS, the
 * label itself otherwise; `null` for an unsymbolicated address.
 * @param {string} location
 * @returns {string | null}
 */
export function shortFrame(location) {
  const text = String(location ?? "").trim();
  if (!text || /^0x[0-9a-f]+$/i.test(text)) return null;
  const js = text.match(JS_FRAME);
  if (js) {
    const [, file = "", line] = js[2].match(/([^/]*?)(?::(\d+))?(?::\d+)?$/) ?? [];
    return `${js[1] || "(anonymous)"} (${file || js[2].slice(0, 40)}${line ? `:${line}` : ""})`;
  }
  return text.length > 70 ? `${text.slice(0, 69)}…` : text;
}

/**
 * Whether a location is a JS function (`name (url:line:column)`).
 * @param {string} location
 */
export function isJsFrame(location) {
  return JS_FRAME.test(String(location ?? "").trim());
}

/**
 * Whether the innermost frame is the thread waiting for work (its CPU then
 * is the wake-up, not work): `nsAppShell::ProcessNextNativeEvent::Wait`,
 * `TaskController::GetRunnableForMTTask::Wait`…
 * @param {string | null} label
 */
export function isWaitFrame(label) {
  return /(?:::|\b)Wait$/.test(String(label ?? ""));
}

/**
 * The CPU of one thread by its innermost named frame (`self`) and by its
 * innermost JS function (`js`), each as a share of the thread's sampled CPU
 * (threadCPUDelta when the profile has it, one per sample otherwise).
 * Samples waiting for work are left out (`waiting`: their share, in %).
 * @param {object} thread a thread of a Gecko-format profile
 * @param {number} [top]
 * @returns {{ samples: number, weight: number, waiting: number, self: [string, number][], js: [string, number][] }}
 */
export function threadHotspots(thread, top = 8) {
  const strings = thread?.stringTable ?? thread?.stringArray ?? [];
  const samples = table(thread?.samples);
  const stacks = table(thread?.stackTable);
  const frames = table(thread?.frameTable);
  const sStack = samples.col("stack");
  const sCpu = samples.col("threadCPUDelta");
  const kPrefix = stacks.col("prefix");
  const kFrame = stacks.col("frame");
  const fLocation = frames.col("location");
  const location = (frame) => {
    const value = frames.rows[frame]?.[fLocation];
    return typeof value === "number" ? strings[value] : value;
  };
  const self = new Map();
  const js = new Map();
  let weight = 0;
  let waiting = 0;
  let counted = 0;
  for (const sample of samples.rows) {
    const stack = sample?.[sStack];
    if (stack === null || stack === undefined) continue;
    const w = sCpu >= 0 ? Number(sample[sCpu] ?? 0) : 1;
    if (!(w > 0)) continue;
    let selfKey = null;
    let jsKey = null;
    for (let s = stack, guard = 0; s !== null && s !== undefined && guard < 4096 && (selfKey === null || jsKey === null); guard += 1) {
      const row = stacks.rows[s];
      if (!row) break;
      const where = location(row[kFrame]);
      if (selfKey === null) selfKey = shortFrame(where);
      if (jsKey === null && isJsFrame(where)) jsKey = shortFrame(where);
      s = row[kPrefix];
    }
    if (isWaitFrame(selfKey)) {
      waiting += w;
      continue;
    }
    weight += w;
    counted += 1;
    self.set(selfKey ?? "(no label)", (self.get(selfKey ?? "(no label)") ?? 0) + w);
    js.set(jsKey ?? "(no JS)", (js.get(jsKey ?? "(no JS)") ?? 0) + w);
  }
  const rank = (map) =>
    [...map]
      .sort((a, b) => b[1] - a[1])
      .slice(0, top)
      .map(([name, w]) => [name, weight > 0 ? Math.round((1000 * w) / weight) / 10 : 0]);
  const total = weight + waiting;
  return { samples: counted, weight, waiting: total > 0 ? Math.round((1000 * waiting) / total) / 10 : 0, self: rank(self), js: rank(js) };
}

/**
 * One line per thread for the lab: `main self: a 31% · b 12% | js: …`.
 * @param {string} name
 * @param {ReturnType<typeof threadHotspots>} spots
 */
export function hotspotLine(name, spots) {
  const fmt = (rows) => rows.map(([n, pct]) => `${n} ${pct}%`).join(" · ");
  return `${name} (${spots.samples} working samples, waits ${spots.waiting}% left out) self: ${fmt(spots.self)} | js: ${fmt(spots.js)}`;
}
