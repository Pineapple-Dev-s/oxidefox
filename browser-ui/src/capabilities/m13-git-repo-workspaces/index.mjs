/**
 * m13 — Git Repo Workspaces.
 *
 * Git-repo-bound tab workspaces, a local dev-server port radar
 * (3000 / 5173 / 8080), and per-workspace cookie isolation.
 *
 * The pure pipeline (`group`) is a byte-for-byte twin of
 * `crates/oxidefox-daemon/src/capabilities/m13_git_repo_workspaces.rs`:
 *
 * 1. **Radar** — each radar port's probe is classified: open with an HTTP
 *    status is live (and fingerprinted), open without HTTP is a non-dev
 *    service that is never bound, closed is off.
 * 2. **Repo detection** — a working directory belongs to the innermost known
 *    repo root containing it, else to a directory workspace.
 * 3. **Grouping** — tabs join the workspace of their working directory, else
 *    of the live loopback server they load, else `Unsorted`; explicit moves
 *    win.
 * 4. **Isolation** — one cookie/storage partition per workspace. Cookies
 *    ignore ports, so workspaces on different localhost ports would share
 *    cookies without partitions; those pairs are reported.
 *
 * The live helpers probe loopback ports (`probePorts`) and render a
 * workspace switcher (`createWorkspaceSwitcher`).
 */

import { fnv1a } from "../../core/color.mjs";

/** Ports probed by default. */
export const RADAR_PORTS = Object.freeze([3000, 5173, 8080]);
/** At most this many ports are probed per snapshot. */
export const MAX_PORTS = 32;
/** At most this many tabs are grouped per snapshot. */
export const MAX_TABS = 500;
/** At most this many repositories are listed per snapshot. */
export const MAX_REPOS = 200;
/** Only this many characters of a probe body are fingerprinted. */
export const MAX_BODY = 4096;
/** Name of the workspace for tabs that belong nowhere. */
export const UNSORTED = "Unsorted";

/** The isolation boundary, as reported in the result. */
export const BOUNDARY =
  "Each workspace has its own cookie jar, localStorage, sessionStorage, IndexedDB, and cache partition. Tabs share state only within a workspace; moving a tab moves it to the target workspace's partition.";

/** Fingerprints, in priority order: [server, header, header needle, body needle]. */
const SIGNATURES = [
  ["SvelteKit", "", "", "__sveltekit"],
  ["Astro", "", "", 'content="astro'],
  ["Nuxt", "", "", "__nuxt"],
  ["Next.js", "x-powered-by", "next.js", "/_next/"],
  ["Vite", "server", "vite", "/@vite/client"],
  ["Angular", "", "", "ng-version"],
  ["webpack", "server", "webpack", "webpack-dev-server"],
  ["Parcel", "", "", "parcel"],
  ["Storybook", "", "", "storybook"],
];

// --- Helpers ---------------------------------------------------------------------

const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
function field(value, key) {
  return isObject(value) && own(value, key) ? value[key] : undefined;
}
const str = (v) => (typeof v === "string" ? v : undefined);
const asciiLower = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
const isWs = (c) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\v" || c === "\f";
function trimAscii(s) {
  let a = 0;
  let b = s.length;
  while (a < b && isWs(s[a])) a += 1;
  while (b > a && isWs(s[b - 1])) b -= 1;
  return s.slice(a, b);
}
const nonBlank = (s) => typeof s === "string" && trimAscii(s) !== "";
/** Compare strings by Unicode code points (Rust `str` order). */
function cmpStr(a, b) {
  const x = [...a];
  const y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
    const d = x[i].codePointAt(0) - y[i].codePointAt(0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return x.length - y.length;
}

/** Args-style lookup: nested `params` first, then the top level; `null` is absent. */
function arg(params, key) {
  const nested = field(params, "params");
  const v = isObject(nested) && own(nested, key) ? nested[key] : field(params, key);
  return v === null ? undefined : v;
}

function describe(v) {
  if (typeof v === "string") return `"${v}"`;
  if (typeof v === "number") return Number.isInteger(v) && Math.abs(v) < 1e15 ? String(v) : "a non-integer number";
  if (typeof v === "boolean") return String(v);
  if (v === null || v === undefined) return "null";
  return Array.isArray(v) ? "an array" : "an object";
}

function portOf(v) {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 65535 ? v : undefined;
}

// --- Paths and origins -----------------------------------------------------------

/**
 * Normalize a path: `\` → `/`, collapse `//`, resolve `.` and `..`, drop the
 * trailing slash, lowercase a drive letter. Relative paths → `null`.
 * @param {string} raw
 * @returns {string | null}
 */
export function normalizePath(raw) {
  const p = trimAscii(raw).replace(/\\/g, "/");
  let prefix;
  let rest;
  if (p.startsWith("/")) {
    prefix = "";
    rest = p;
  } else if (/^[A-Za-z]:(\/|$)/.test(p)) {
    prefix = asciiLower(p.slice(0, 2));
    rest = p.slice(2);
  } else {
    return null;
  }
  const parts = [];
  for (const seg of rest.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return `${prefix}/${parts.join("/")}`;
}

/**
 * Whether `path` is `root` or inside it (segment-aware).
 * @param {string} root
 * @param {string} path
 * @returns {boolean}
 */
export function containsPath(root, path) {
  return root === path || (path.startsWith(root) && (root.endsWith("/") || path[root.length] === "/"));
}

function basename(path) {
  const name = path.split("/").pop();
  return name === "" ? path : name;
}

/**
 * Parse a URL's origin: `{ scheme, host, port }` (default ports for http/https/ws/wss).
 * @param {string} url
 * @returns {{ scheme: string, host: string, port: number | null } | null}
 */
export function parseOrigin(url) {
  const u = trimAscii(url);
  const at = u.indexOf("://");
  if (at < 0) return null;
  const scheme = asciiLower(u.slice(0, at));
  const rest = u.slice(at + 3);
  const endMatch = rest.search(/[/?#]/);
  let authority = rest.slice(0, endMatch < 0 ? rest.length : endMatch);
  const userAt = authority.lastIndexOf("@");
  if (userAt >= 0) authority = authority.slice(userAt + 1);
  let host;
  let portText;
  if (authority.startsWith("[")) {
    const close = authority.indexOf("]", 1);
    if (close < 0) return null;
    host = `[${authority.slice(1, close)}]`;
    const tail = authority.slice(close + 1);
    portText = tail.startsWith(":") ? tail.slice(1) : undefined;
  } else {
    const colon = authority.lastIndexOf(":");
    if (colon >= 0) {
      host = authority.slice(0, colon);
      portText = authority.slice(colon + 1);
    } else {
      host = authority;
      portText = undefined;
    }
  }
  let port;
  if (portText !== undefined && portText !== "") {
    if (!/^[0-9]{1,5}$/.test(portText)) return null;
    const n = Number(portText);
    if (n < 1 || n > 65535) return null;
    port = n;
  } else {
    port = scheme === "http" || scheme === "ws" ? 80 : scheme === "https" || scheme === "wss" ? 443 : null;
  }
  return { scheme, host: asciiLower(host), port };
}

/**
 * Loopback hosts (cookies on them ignore the port).
 * @param {string} host
 * @returns {boolean}
 */
export function isLoopback(host) {
  return host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "[::1]" || host === "0.0.0.0";
}

function headerValues(headers, name) {
  if (!isObject(headers)) return "";
  return Object.keys(headers)
    .sort(cmpStr)
    .filter((k) => asciiLower(k) === name && typeof headers[k] === "string")
    .map((k) => asciiLower(headers[k]))
    .join(" ");
}

/**
 * Fingerprint a probe that answered HTTP (Next.js, Vite, webpack, …, or `http`).
 * @param {Record<string, string> | undefined} headers
 * @param {string} body
 * @returns {string}
 */
export function fingerprint(headers, body) {
  const b = asciiLower([...body].slice(0, MAX_BODY).join(""));
  for (const [server, header, needle, bodyNeedle] of SIGNATURES) {
    const inHeader = header !== "" && headerValues(headers, header).includes(needle);
    if (inHeader || b.includes(bodyNeedle)) return server;
  }
  return "http";
}

/**
 * The cookie/storage partition key of a workspace.
 * @param {{ kind: string, root: string | null }} workspace
 * @returns {string}
 */
export function partitionFor(workspace) {
  return workspace.root === null ? `oxf-${fnv1a("loose")}` : `oxf-${fnv1a(`${workspace.kind}:${workspace.root}`)}`;
}

// --- Pure pipeline -----------------------------------------------------------------

function sample() {
  return {
    repos: [
      { root: "/home/dev/oxidefox" },
      { root: "/home/dev/oxidefox/vendor/oxide-ui", name: "oxide-ui" },
      { root: "/home/dev/blog" },
    ],
    probes: [
      {
        port: 3000,
        open: true,
        status: 200,
        headers: { "X-Powered-By": "Next.js" },
        body: '<script src="/_next/static/chunks/main.js"></script>',
        cwd: "/home/dev/oxidefox/apps/web",
      },
      {
        port: 5173,
        open: true,
        status: 200,
        body: '<script type="module" src="/@vite/client"></script>',
        cwd: "/home/dev/oxidefox/vendor/oxide-ui",
      },
      { port: 8080, open: true, status: 200, headers: { Server: "webpack-dev-server" }, cwd: "/home/dev/blog" },
    ],
    tabs: [
      { url: "http://localhost:3000/" },
      { url: "http://localhost:5173/button", cwd: "/home/dev/oxidefox/vendor/oxide-ui/src" },
      { url: "http://127.0.0.1:8080/posts" },
      { url: "http://localhost:3000/docs", cwd: "/home/dev/blog" },
      { url: "file:///home/dev/notes/index.html", cwd: "/home/dev/notes" },
      { url: "https://developer.mozilla.org/en-US/docs/Web/CSS" },
    ],
    moves: [{ tab: "tab-6", workspace: "oxidefox" }],
  };
}

/**
 * Group tabs into workspaces from a snapshot (the capability sample).
 * @param {object} [params]  `repos`, `probes`, `tabs`, `ports`, `moves`, `active`, `isolate`.
 * @returns {object} The same JSON as the Rust slot.
 */
export function group(params = {}) {
  const fallback = sample();
  const snapshot = arg(params, "tabs") !== undefined || arg(params, "probes") !== undefined || arg(params, "repos") !== undefined;
  const src = (key) => (snapshot ? arg(params, key) : fallback[key]);
  const warnings = [];
  const conflicts = [];
  const conflict = (kind, port, message) => conflicts.push({ kind, port, message });

  // Radar ports.
  const radar = [];
  const portsRaw = arg(params, "ports");
  if (Array.isArray(portsRaw)) {
    for (const raw of portsRaw) {
      const p = portOf(raw);
      if (p === undefined) warnings.push(`Skipped invalid port ${describe(raw)}.`);
      else if (radar.includes(p)) continue;
      else if (radar.length === MAX_PORTS) warnings.push(`Only ${MAX_PORTS} ports are probed; skipped ${p}.`);
      else radar.push(p);
    }
  } else {
    radar.push(...RADAR_PORTS);
  }

  // Repos.
  const repos = [];
  const reposRaw = Array.isArray(src("repos")) ? src("repos") : [];
  if (reposRaw.length > MAX_REPOS) warnings.push(`Only the first ${MAX_REPOS} repos are used.`);
  for (const raw of reposRaw.slice(0, MAX_REPOS)) {
    let rootRaw;
    let name;
    if (typeof raw === "string") rootRaw = raw;
    else if (isObject(raw)) {
      rootRaw = str(field(raw, "root"));
      const n = field(raw, "name");
      name = nonBlank(n) ? n : undefined;
    }
    const root = rootRaw === undefined ? null : normalizePath(rootRaw);
    if (root === null) {
      warnings.push("Skipped a repo without an absolute root path.");
      continue;
    }
    if (repos.some((r) => r.root === root)) continue;
    repos.push({ root, name: name ?? basename(root) });
  }

  const workspaces = [];
  const resolve = (dir) => {
    let repo = null;
    for (const r of repos) if (containsPath(r.root, dir) && (!repo || r.root.length >= repo.root.length)) repo = r;
    const kind = repo ? "git" : "directory";
    const root = repo ? repo.root : dir;
    const base = repo ? repo.name : basename(dir);
    const found = workspaces.findIndex((w) => w.root === root);
    if (found >= 0) return found;
    let name = base;
    let n = 2;
    while (workspaces.some((w) => w.name === name) || name === UNSORTED) {
      name = `${base} (${n})`;
      n += 1;
    }
    workspaces.push({ name, kind, root, repo: repo ? repo.name : null, ports: [], tabs: [] });
    return workspaces.length - 1;
  };
  const cwdOf = (raw) => {
    const c = str(field(raw, "cwd"));
    return c === undefined ? null : normalizePath(c);
  };

  // Probes.
  const probesRaw = Array.isArray(src("probes")) ? src("probes") : [];
  const probeByPort = new Map();
  for (const raw of probesRaw) {
    const port = portOf(field(raw, "port"));
    if (port === undefined) {
      warnings.push("Skipped a probe without a valid port.");
      continue;
    }
    if (!radar.includes(port)) {
      warnings.push(`Ignored the probe for port ${port}: it is not on the radar.`);
      continue;
    }
    if (probeByPort.has(port)) {
      if (cwdOf(probeByPort.get(port)) !== cwdOf(raw)) {
        conflict("duplicate", port, `Port ${port} was reported by two servers; keeping the first.`);
      }
    } else probeByPort.set(port, raw);
  }
  const radarOut = [];
  const live = [];
  const openPorts = [];
  const portWs = new Map();
  for (const port of radar) {
    const probe = probeByPort.get(port);
    const open = field(probe, "open") === true;
    const s = field(probe, "status");
    const status = typeof s === "number" && Number.isInteger(s) && s >= 100 && s <= 599 ? s : null;
    const http = open && status !== null;
    const server = http ? fingerprint(field(probe, "headers"), str(field(probe, "body")) ?? "") : null;
    if (open) openPorts.push(port);
    if (open && !http) conflict("non-http", port, `Port ${port} is open but did not answer HTTP; tabs are not bound to it.`);
    const cwd = probe === undefined ? null : cwdOf(probe);
    let wsName = null;
    if (http) {
      live.push(port);
      if (cwd !== null) {
        const i = resolve(cwd);
        workspaces[i].ports.push(port);
        portWs.set(port, i);
        wsName = workspaces[i].name;
      }
    }
    radarOut.push({ port, open, http, status, server, workspace: wsName });
  }

  // Tabs.
  const tabsRaw = Array.isArray(src("tabs")) ? src("tabs") : [];
  if (tabsRaw.length > MAX_TABS) warnings.push(`Only the first ${MAX_TABS} tabs are grouped.`);
  const tabs = [];
  let unsorted = null;
  tabsRaw.slice(0, MAX_TABS).forEach((raw, i) => {
    const url = str(field(raw, "url"));
    if (url === undefined) {
      warnings.push(`Skipped tab ${i + 1}: it has no URL.`);
      return;
    }
    const given = field(raw, "id");
    let id = nonBlank(given) ? given : `tab-${i + 1}`;
    if (tabs.some((t) => t.id === id)) {
      const base = id;
      let n = 2;
      while (tabs.some((t) => t.id === id)) {
        id = `${base}-${n}`;
        n += 1;
      }
      warnings.push(`Renamed duplicate tab id ${base} to ${id}.`);
    }
    const origin = parseOrigin(url);
    const localPort = origin && isLoopback(origin.host) ? origin.port : null;
    const cwd = cwdOf(raw);
    let ws;
    let via;
    if (cwd !== null) {
      ws = resolve(cwd);
      if (localPort !== null && portWs.has(localPort) && portWs.get(localPort) !== ws) {
        const served = portWs.get(localPort);
        conflict(
          "mismatch",
          localPort,
          `Tab ${id} belongs to ${workspaces[ws].name} but loads port ${localPort}, served by ${workspaces[served].name}.`,
        );
      }
      via = "cwd";
    } else if (localPort !== null && portWs.has(localPort)) {
      ws = portWs.get(localPort);
      via = "port";
    } else {
      if (unsorted === null) {
        workspaces.push({ name: UNSORTED, kind: "loose", root: null, repo: null, ports: [], tabs: [] });
        unsorted = workspaces.length - 1;
      }
      ws = unsorted;
      via = "none";
    }
    if (localPort !== null && radar.includes(localPort) && !openPorts.includes(localPort)) {
      conflict("offline", localPort, `Tab ${id} loads port ${localPort}, but no dev server answers there.`);
    }
    tabs.push({ id, url, ws, via });
  });

  // Moves.
  const movesRaw = arg(params, "moves");
  const moves = Array.isArray(movesRaw) ? movesRaw : snapshot ? [] : fallback.moves;
  for (const raw of moves) {
    const tab = str(field(raw, "tab"));
    const target = str(field(raw, "workspace"));
    if (tab === undefined || target === undefined) {
      warnings.push("Skipped a move without tab and workspace names.");
      continue;
    }
    const t = tabs.findIndex((x) => x.id === tab);
    if (t < 0) {
      warnings.push(`Cannot move ${tab}: no such tab.`);
      continue;
    }
    const w = workspaces.findIndex((x) => x.name === target);
    if (w < 0) {
      warnings.push(`Cannot move ${tab} to ${target}: no such workspace.`);
      continue;
    }
    tabs[t].ws = w;
    tabs[t].via = "moved";
  }
  for (const t of tabs) workspaces[t.ws].tabs.push(t.id);

  // Isolation.
  const isolate = arg(params, "isolate");
  const isolated = typeof isolate === "boolean" ? isolate : true;
  const risks = [];
  live.forEach((p, i) => {
    for (const q of live.slice(i + 1)) {
      const x = portWs.get(p);
      const y = portWs.get(q);
      if (x !== undefined && y !== undefined && x !== y) {
        risks.push({ ports: [p, q], workspaces: [workspaces[x].name, workspaces[y].name], mitigated: isolated });
      }
    }
  });
  if (!isolated && risks.length > 0) {
    warnings.push(`Isolation is off: ${risks.length} pair(s) of workspaces share localhost cookies.`);
  }

  const visible = workspaces.filter((w) => w.kind !== "loose" || w.tabs.length > 0);
  const activeRaw = arg(params, "active");
  let active = visible.length ? visible[0].name : null;
  if (typeof activeRaw === "string" && activeRaw.trim() !== "") {
    if (visible.some((w) => w.name === activeRaw)) active = activeRaw;
    else warnings.push(`Unknown active workspace "${activeRaw}".`);
  }
  const activeWs = visible.find((w) => w.name === active);

  return {
    repo: activeWs ? activeWs.repo ?? activeWs.name : null,
    active,
    radarPorts: radar,
    livePorts: live,
    isolated,
    workspaces: visible.map((w) => ({
      name: w.name,
      kind: w.kind,
      root: w.root,
      repo: w.repo,
      ports: [...w.ports],
      port: w.ports.length ? w.ports[0] : null,
      bound: w.ports.length > 0,
      tabs: [...w.tabs],
      partition: isolated ? partitionFor(w) : "default",
    })),
    radar: radarOut,
    tabs: tabs.map((t) => ({ id: t.id, url: t.url, workspace: workspaces[t.ws].name, via: t.via })),
    conflicts,
    isolation: {
      mode: isolated ? "per-workspace" : "shared",
      boundary: BOUNDARY,
      partitions: isolated ? visible.length : 1,
      sharedCookieRisks: risks,
    },
    telemetry: { livePorts: [...live], workspaces: visible.length, tabs: tabs.length },
    warnings,
  };
}

// --- Live helpers ------------------------------------------------------------------

/**
 * Probe loopback ports for dev servers. Only `127.0.0.1` is ever contacted.
 * Opaque (no-CORS) answers count as HTTP 200 with unreadable headers/body.
 *
 * @param {{ fetch: typeof fetch, ports?: number[], timeoutMs?: number }} options
 * @returns {Promise<object[]>} Probe objects for {@link group}'s `probes` param (without `cwd`;
 *   the daemon, which can see processes, adds it).
 */
export async function probePorts({ fetch: fetchImpl, ports = RADAR_PORTS, timeoutMs = 400 }) {
  return Promise.all(
    ports.map(async (port) => {
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      try {
        const res = await fetchImpl(`http://127.0.0.1:${port}/`, { cache: "no-store", signal: controller?.signal });
        const opaque = res.type === "opaque";
        const headers = {};
        if (!opaque && res.headers?.forEach) res.headers.forEach((v, k) => (headers[k] = v));
        const body = opaque || typeof res.text !== "function" ? "" : (await res.text()).slice(0, MAX_BODY);
        return { port, open: true, status: opaque ? 200 : res.status || null, headers, body };
      } catch {
        return { port, open: false };
      } finally {
        if (timer) clearTimeout(timer);
      }
    }),
  );
}

/**
 * The workspace after (or before) `current` in a grouping result, wrapping around.
 * @param {{ workspaces: { name: string }[] }} result
 * @param {string | null} current
 * @param {number} [step]  +1 for next, -1 for previous.
 * @returns {string | null}
 */
export function nextWorkspace(result, current, step = 1) {
  const names = result.workspaces.map((w) => w.name);
  if (!names.length) return null;
  const i = names.indexOf(current);
  return names[(((i < 0 ? 0 : i + step) % names.length) + names.length) % names.length];
}

/**
 * Render a workspace switcher: one row per workspace (name, kind, live
 * ports, tab count) plus a "move here" target for the selected tab.
 * `Alt+W` / `Alt+Shift+W` cycle workspaces.
 *
 * @param {HTMLElement} container
 * @param {object} result  A {@link group} result.
 * @param {{ onSwitch?: (name: string) => void, onMove?: (tab: string, workspace: string) => void }} [handlers]
 * @returns {{ select: (name: string) => void, selectTab: (id: string | null) => void, destroy: () => void }}
 */
export function createWorkspaceSwitcher(container, result, handlers = {}) {
  const doc = container.ownerDocument;
  const root = doc.createElement("nav");
  root.className = "oxf-workspaces";
  root.setAttribute("aria-label", "Workspaces");
  let active = result.active;
  let selectedTab = null;
  const rows = new Map();

  const render = () => {
    for (const [name, row] of rows) {
      row.setAttribute("aria-current", name === active ? "true" : "false");
    }
  };
  for (const w of result.workspaces) {
    const row = doc.createElement("button");
    row.type = "button";
    const ports = w.ports.length ? ` · :${w.ports.join(", :")}` : "";
    row.textContent = `${w.name} (${w.kind})${ports} · ${w.tabs.length} tab${w.tabs.length === 1 ? "" : "s"}`;
    row.addEventListener("click", () => {
      if (selectedTab) {
        handlers.onMove?.(selectedTab, w.name);
        selectedTab = null;
      } else {
        select(w.name);
      }
    });
    rows.set(w.name, row);
    root.append(row);
  }
  function select(name) {
    if (!rows.has(name)) return;
    active = name;
    render();
    handlers.onSwitch?.(name);
  }
  const onKey = (e) => {
    if (!e.altKey || e.code !== "KeyW") return;
    e.preventDefault();
    select(nextWorkspace(result, active, e.shiftKey ? -1 : 1));
  };
  doc.addEventListener("keydown", onKey);
  container.append(root);
  render();
  return {
    select,
    selectTab(id) {
      selectedTab = id;
    },
    destroy() {
      doc.removeEventListener("keydown", onKey);
      root.remove();
    },
  };
}

export default {
  id: "m13",
  name: "Git Repo Workspaces",
  summary: "Group tabs by Git repo with a local dev-server port radar and per-workspace cookie isolation.",
  keyboardShortcut: "Alt+W",
  targetFiles: [
    "browser-ui/src/capabilities/m13-git-repo-workspaces/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m13_git_repo_workspaces.rs",
    "docs/specs/m13.md",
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
    return group(params);
  },
};
