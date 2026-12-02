//! `m13` — Git-repo-bound tab workspaces, local dev-server port radar
//! (3000/5173/8080), and cookie isolation.
//!
//! The pure pipeline groups a snapshot of tabs, known repository roots, and
//! port-probe results, exactly as the UI does with live data:
//!
//! 1. **Radar.** Each radar port's probe is classified: open with an HTTP
//!    status is *live* (and fingerprinted: Next.js, Vite, webpack, …), open
//!    without HTTP is a non-dev service and is never bound, closed is off.
//! 2. **Repo detection.** A working directory belongs to the innermost known
//!    repo root containing it (segment-aware); otherwise it falls back to a
//!    directory workspace.
//! 3. **Grouping.** Tabs join the workspace of their working directory, else
//!    of the live loopback server they load, else `Unsorted`. Explicit moves
//!    override the grouping.
//! 4. **Isolation.** Every workspace gets its own cookie partition. Browsers
//!    scope cookies by host but not by port, so without partitions two
//!    workspaces served on different localhost ports would share cookies;
//!    those pairs are reported.

use std::collections::HashMap;

use oxidefox_protocol::Json;

use super::impl_handler;
use crate::params::{fnv1a_hex, Args};

pub struct GitRepoWorkspaces;

impl_handler!(
    GitRepoWorkspaces,
    id = "m13",
    name = "Git Repo Workspaces",
    summary = "Group tabs by Git repo with a local dev-server port radar and per-workspace cookie isolation.",
    shortcut = "Alt+W",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m13_git_repo_workspaces.rs",
        "browser-ui/src/capabilities/m13-git-repo-workspaces/index.mjs",
        "docs/specs/m13.md",
    ],
    sample = |params: &Json| group(params)
);

/// Ports probed by default.
pub const RADAR_PORTS: [u16; 3] = [3000, 5173, 8080];
/// Limits on the snapshot size.
pub const MAX_PORTS: usize = 32;
pub const MAX_TABS: usize = 500;
pub const MAX_REPOS: usize = 200;
/// Only this many characters of a probe body are fingerprinted.
pub const MAX_BODY: usize = 4096;
/// Name of the workspace for tabs that belong nowhere.
pub const UNSORTED: &str = "Unsorted";

/// The isolation boundary, as reported in the result.
pub const BOUNDARY: &str = "Each workspace has its own cookie jar, localStorage, sessionStorage, IndexedDB, and cache partition. Tabs share state only within a workspace; moving a tab moves it to the target workspace's partition.";

/// Fingerprints, in priority order: (server, header, header needle, body needle).
const SIGNATURES: [(&str, &str, &str, &str); 9] = [
    ("SvelteKit", "", "", "__sveltekit"),
    ("Astro", "", "", "content=\"astro"),
    ("Nuxt", "", "", "__nuxt"),
    ("Next.js", "x-powered-by", "next.js", "/_next/"),
    ("Vite", "server", "vite", "/@vite/client"),
    ("Angular", "", "", "ng-version"),
    ("webpack", "server", "webpack", "webpack-dev-server"),
    ("Parcel", "", "", "parcel"),
    ("Storybook", "", "", "storybook"),
];

fn is_ws(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\r' | '\u{0b}' | '\u{0c}')
}

/// Normalize a path: `\` → `/`, collapse `//`, resolve `.` and `..`, drop
/// the trailing slash, lowercase a drive letter. Relative paths → `None`.
pub fn normalize_path(raw: &str) -> Option<String> {
    let p = raw.trim_matches(is_ws).replace('\\', "/");
    let bytes = p.as_bytes();
    let (prefix, rest) = if p.starts_with('/') {
        (String::new(), &p[..])
    } else if bytes.len() >= 2
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes.len() == 2 || bytes[2] == b'/')
    {
        (p[..2].to_ascii_lowercase(), &p[2..])
    } else {
        return None;
    };
    let mut parts: Vec<&str> = Vec::new();
    for seg in rest.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            s => parts.push(s),
        }
    }
    Some(format!("{}/{}", prefix, parts.join("/")))
}

/// Whether `path` is `root` or inside it.
pub fn contains(root: &str, path: &str) -> bool {
    root == path
        || (path.starts_with(root)
            && (root.ends_with('/') || path.as_bytes().get(root.len()) == Some(&b'/')))
}

fn basename(path: &str) -> String {
    let name = path.rsplit('/').next().unwrap_or("");
    if name.is_empty() {
        path.to_string()
    } else {
        name.to_string()
    }
}

/// Parsed URL origin parts: (scheme, host, port).
pub fn parse_origin(url: &str) -> Option<(String, String, Option<u16>)> {
    let url = url.trim_matches(is_ws);
    let (scheme, rest) = url.split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    let end = rest
        .find(|c| c == '/' || c == '?' || c == '#')
        .unwrap_or(rest.len());
    let authority = &rest[..end];
    let authority = authority.rsplit_once('@').map_or(authority, |(_, a)| a);
    let (host, port_text) = if let Some(after) = authority.strip_prefix('[') {
        let (h, tail) = after.split_once(']')?;
        (format!("[{}]", h), tail.strip_prefix(':'))
    } else {
        match authority.rsplit_once(':') {
            Some((h, p)) => (h.to_string(), Some(p)),
            None => (authority.to_string(), None),
        }
    };
    let port = match port_text {
        Some(p) if !p.is_empty() => {
            if p.len() > 5 || !p.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            Some(p.parse::<u32>().ok().filter(|n| *n >= 1 && *n <= 65535)? as u16)
        }
        _ => match scheme.as_str() {
            "http" | "ws" => Some(80),
            "https" | "wss" => Some(443),
            _ => None,
        },
    };
    Some((scheme, host.to_ascii_lowercase(), port))
}

/// Loopback hosts (cookies on them ignore the port).
pub fn is_loopback(host: &str) -> bool {
    host == "localhost"
        || host.ends_with(".localhost")
        || host == "127.0.0.1"
        || host == "[::1]"
        || host == "0.0.0.0"
}

fn header_values(headers: Option<&Json>, name: &str) -> String {
    let mut out: Vec<String> = Vec::new();
    if let Some(Json::Object(map)) = headers {
        for (k, v) in map {
            if k.eq_ignore_ascii_case(name) {
                if let Some(s) = v.as_string() {
                    out.push(s.to_ascii_lowercase());
                }
            }
        }
    }
    out.join(" ")
}

/// Fingerprint a probe that answered HTTP.
pub fn fingerprint(headers: Option<&Json>, body: &str) -> String {
    let body: String = body
        .chars()
        .take(MAX_BODY)
        .collect::<String>()
        .to_ascii_lowercase();
    for (server, header, needle, body_needle) in SIGNATURES {
        let in_header = !header.is_empty() && header_values(headers, header).contains(needle);
        if in_header || body.contains(body_needle) {
            return server.to_string();
        }
    }
    "http".to_string()
}

#[derive(Clone, Debug)]
struct Repo {
    root: String,
    name: String,
}

#[derive(Clone, Debug)]
struct Workspace {
    name: String,
    kind: &'static str,
    root: Option<String>,
    repo: Option<String>,
    ports: Vec<u16>,
    tabs: Vec<String>,
}

fn sample() -> Json {
    Json::parse(
        r##"{
          "repos": [
            { "root": "/home/dev/oxidefox" },
            { "root": "/home/dev/oxidefox/vendor/oxide-ui", "name": "oxide-ui" },
            { "root": "/home/dev/blog" }
          ],
          "probes": [
            { "port": 3000, "open": true, "status": 200, "headers": { "X-Powered-By": "Next.js" },
              "body": "<script src=\"/_next/static/chunks/main.js\"></script>", "cwd": "/home/dev/oxidefox/apps/web" },
            { "port": 5173, "open": true, "status": 200,
              "body": "<script type=\"module\" src=\"/@vite/client\"></script>", "cwd": "/home/dev/oxidefox/vendor/oxide-ui" },
            { "port": 8080, "open": true, "status": 200, "headers": { "Server": "webpack-dev-server" },
              "cwd": "/home/dev/blog" }
          ],
          "tabs": [
            { "url": "http://localhost:3000/" },
            { "url": "http://localhost:5173/button", "cwd": "/home/dev/oxidefox/vendor/oxide-ui/src" },
            { "url": "http://127.0.0.1:8080/posts" },
            { "url": "http://localhost:3000/docs", "cwd": "/home/dev/blog" },
            { "url": "file:///home/dev/notes/index.html", "cwd": "/home/dev/notes" },
            { "url": "https://developer.mozilla.org/en-US/docs/Web/CSS" }
          ],
          "moves": [{ "tab": "tab-6", "workspace": "oxidefox" }]
        }"##,
    )
    .expect("valid sample")
}

fn describe(v: &Json) -> String {
    match v {
        Json::String(s) => format!("\"{}\"", s),
        Json::Number(n) if n.fract() == 0.0 && n.abs() < 1e15 => format!("{}", *n as i64),
        Json::Number(_) => "a non-integer number".into(),
        Json::Bool(b) => b.to_string(),
        Json::Null => "null".into(),
        Json::Array(_) => "an array".into(),
        Json::Object(_) => "an object".into(),
    }
}

fn port_of(v: &Json) -> Option<u16> {
    v.as_number()
        .filter(|n| n.fract() == 0.0 && *n >= 1.0 && *n <= 65535.0)
        .map(|n| n as u16)
}

fn nums(ports: &[u16]) -> Json {
    Json::Array(ports.iter().map(|p| Json::Number(f64::from(*p))).collect())
}

fn opt_str(v: &Option<String>) -> Json {
    v.as_ref().map_or(Json::Null, |s| Json::String(s.clone()))
}

/// Entry point for `execute_sample`.
pub fn group(params: &Json) -> Json {
    let fallback = sample();
    let a = Args::new(params);
    let snapshot = a.get("tabs").is_some() || a.get("probes").is_some() || a.get("repos").is_some();
    let src = |key: &str| -> Option<Json> {
        if snapshot {
            a.get(key).cloned()
        } else {
            fallback.get(key).cloned()
        }
    };
    let mut warnings: Vec<String> = Vec::new();
    let mut conflicts: Vec<Json> = Vec::new();
    let mut conflict = |kind: &str, port: Option<u16>, message: String| {
        conflicts.push(Json::obj(vec![
            ("kind", Json::String(kind.into())),
            (
                "port",
                port.map_or(Json::Null, |p| Json::Number(f64::from(p))),
            ),
            ("message", Json::String(message)),
        ]));
    };

    // Radar ports.
    let mut radar: Vec<u16> = Vec::new();
    match a.array("ports") {
        Some(list) => {
            for raw in list {
                match port_of(raw) {
                    Some(p) if radar.contains(&p) => {}
                    Some(p) if radar.len() == MAX_PORTS => warnings.push(format!(
                        "Only {} ports are probed; skipped {}.",
                        MAX_PORTS, p
                    )),
                    Some(p) => radar.push(p),
                    None => warnings.push(format!("Skipped invalid port {}.", describe(raw))),
                }
            }
        }
        None => radar.extend(RADAR_PORTS),
    }

    // Repos.
    let mut repos: Vec<Repo> = Vec::new();
    let repos_raw = src("repos")
        .and_then(|r| r.as_array().cloned())
        .unwrap_or_default();
    if repos_raw.len() > MAX_REPOS {
        warnings.push(format!("Only the first {} repos are used.", MAX_REPOS));
    }
    for raw in repos_raw.iter().take(MAX_REPOS) {
        let (root_raw, name) = match raw {
            Json::String(s) => (Some(s.clone()), None),
            Json::Object(_) => (
                raw.get("root").and_then(Json::as_string).cloned(),
                raw.get("name")
                    .and_then(Json::as_string)
                    .filter(|s| !s.trim_matches(is_ws).is_empty())
                    .cloned(),
            ),
            _ => (None, None),
        };
        let Some(root) = root_raw.as_deref().and_then(normalize_path) else {
            warnings.push("Skipped a repo without an absolute root path.".into());
            continue;
        };
        if repos.iter().any(|r| r.root == root) {
            continue;
        }
        let name = name.unwrap_or_else(|| basename(&root));
        repos.push(Repo { root, name });
    }

    let mut workspaces: Vec<Workspace> = Vec::new();
    // Resolve a working directory to a workspace index, creating it on demand.
    let resolve = |workspaces: &mut Vec<Workspace>, dir: &str| -> usize {
        let repo = repos
            .iter()
            .filter(|r| contains(&r.root, dir))
            .max_by_key(|r| r.root.len());
        let (kind, root, repo_name, base) = match repo {
            Some(r) => ("git", r.root.clone(), Some(r.name.clone()), r.name.clone()),
            None => ("directory", dir.to_string(), None, basename(dir)),
        };
        if let Some(i) = workspaces
            .iter()
            .position(|w| w.root.as_deref() == Some(&root))
        {
            return i;
        }
        let mut name = base.clone();
        let mut n = 2;
        while workspaces.iter().any(|w| w.name == name) || name == UNSORTED {
            name = format!("{} ({})", base, n);
            n += 1;
        }
        workspaces.push(Workspace {
            name,
            kind,
            root: Some(root),
            repo: repo_name,
            ports: Vec::new(),
            tabs: Vec::new(),
        });
        workspaces.len() - 1
    };

    // Probes.
    let probes_raw = src("probes")
        .and_then(|r| r.as_array().cloned())
        .unwrap_or_default();
    let mut probe_by_port: HashMap<u16, &Json> = HashMap::new();
    for raw in &probes_raw {
        let Some(port) = raw.get("port").and_then(port_of) else {
            warnings.push("Skipped a probe without a valid port.".into());
            continue;
        };
        if !radar.contains(&port) {
            warnings.push(format!(
                "Ignored the probe for port {}: it is not on the radar.",
                port
            ));
            continue;
        }
        match probe_by_port.get(&port) {
            Some(first) => {
                let cwd = |p: &Json| {
                    p.get("cwd")
                        .and_then(Json::as_string)
                        .and_then(|s| normalize_path(s))
                };
                if cwd(first) != cwd(raw) {
                    conflict(
                        "duplicate",
                        Some(port),
                        format!(
                            "Port {} was reported by two servers; keeping the first.",
                            port
                        ),
                    );
                }
            }
            None => {
                probe_by_port.insert(port, raw);
            }
        }
    }
    let mut radar_json = Vec::new();
    let mut live: Vec<u16> = Vec::new();
    let mut open_ports: Vec<u16> = Vec::new();
    let mut port_ws: HashMap<u16, usize> = HashMap::new();
    for port in &radar {
        let probe = probe_by_port.get(port).copied();
        let open = probe
            .and_then(|p| p.get("open"))
            .and_then(Json::as_bool)
            .unwrap_or(false);
        let status = probe
            .and_then(|p| p.get("status"))
            .and_then(Json::as_number)
            .filter(|s| s.fract() == 0.0 && *s >= 100.0 && *s <= 599.0);
        let http = open && status.is_some();
        let server = http.then(|| {
            fingerprint(
                probe.and_then(|p| p.get("headers")),
                probe
                    .and_then(|p| p.get("body"))
                    .and_then(Json::as_string)
                    .map_or("", String::as_str),
            )
        });
        if open {
            open_ports.push(*port);
        }
        if open && !http {
            conflict(
                "non-http",
                Some(*port),
                format!(
                    "Port {} is open but did not answer HTTP; tabs are not bound to it.",
                    port
                ),
            );
        }
        let cwd = probe
            .and_then(|p| p.get("cwd"))
            .and_then(Json::as_string)
            .and_then(|s| normalize_path(s));
        let mut ws_name = Json::Null;
        if http {
            live.push(*port);
            if let Some(dir) = &cwd {
                let i = resolve(&mut workspaces, dir);
                workspaces[i].ports.push(*port);
                port_ws.insert(*port, i);
                ws_name = Json::String(workspaces[i].name.clone());
            }
        }
        radar_json.push(Json::obj(vec![
            ("port", Json::Number(f64::from(*port))),
            ("open", Json::Bool(open)),
            ("http", Json::Bool(http)),
            ("status", status.map_or(Json::Null, Json::Number)),
            ("server", opt_str(&server)),
            ("workspace", ws_name),
        ]));
    }

    // Tabs.
    let tabs_raw = src("tabs")
        .and_then(|r| r.as_array().cloned())
        .unwrap_or_default();
    if tabs_raw.len() > MAX_TABS {
        warnings.push(format!("Only the first {} tabs are grouped.", MAX_TABS));
    }
    let mut tabs: Vec<(String, String, Option<usize>, &'static str)> = Vec::new();
    let mut unsorted: Option<usize> = None;
    for (i, raw) in tabs_raw.iter().take(MAX_TABS).enumerate() {
        let Some(url) = raw.get("url").and_then(Json::as_string).cloned() else {
            warnings.push(format!("Skipped tab {}: it has no URL.", i + 1));
            continue;
        };
        let mut id = raw
            .get("id")
            .and_then(Json::as_string)
            .filter(|s| !s.trim_matches(is_ws).is_empty())
            .cloned()
            .unwrap_or_else(|| format!("tab-{}", i + 1));
        if tabs.iter().any(|t| t.0 == id) {
            let base = id.clone();
            let mut n = 2;
            while tabs.iter().any(|t| t.0 == id) {
                id = format!("{}-{}", base, n);
                n += 1;
            }
            warnings.push(format!("Renamed duplicate tab id {} to {}.", base, id));
        }
        let origin = parse_origin(&url);
        let local_port = origin
            .as_ref()
            .filter(|(_, h, _)| is_loopback(h))
            .and_then(|(_, _, p)| *p);
        let cwd = raw
            .get("cwd")
            .and_then(Json::as_string)
            .and_then(|s| normalize_path(s));
        let (ws, via) = if let Some(dir) = &cwd {
            let w = resolve(&mut workspaces, dir);
            if let Some(port) = local_port {
                match port_ws.get(&port) {
                    Some(&served) if served != w => conflict(
                        "mismatch",
                        Some(port),
                        format!(
                            "Tab {} belongs to {} but loads port {}, served by {}.",
                            id, workspaces[w].name, port, workspaces[served].name
                        ),
                    ),
                    _ => {}
                }
            }
            (w, "cwd")
        } else if let Some(&w) = local_port.and_then(|p| port_ws.get(&p)) {
            (w, "port")
        } else {
            let w = *unsorted.get_or_insert_with(|| {
                workspaces.push(Workspace {
                    name: UNSORTED.into(),
                    kind: "loose",
                    root: None,
                    repo: None,
                    ports: Vec::new(),
                    tabs: Vec::new(),
                });
                workspaces.len() - 1
            });
            (w, "none")
        };
        if let Some(port) = local_port {
            if radar.contains(&port) && !open_ports.contains(&port) {
                conflict(
                    "offline",
                    Some(port),
                    format!(
                        "Tab {} loads port {}, but no dev server answers there.",
                        id, port
                    ),
                );
            }
        }
        tabs.push((id, url, Some(ws), via));
    }

    // Moves.
    for raw in a
        .array("moves")
        .or_else(|| {
            if snapshot {
                None
            } else {
                fallback.get("moves").and_then(Json::as_array)
            }
        })
        .map(Vec::as_slice)
        .unwrap_or(&[])
    {
        let tab = raw.get("tab").and_then(Json::as_string);
        let target = raw.get("workspace").and_then(Json::as_string);
        let (Some(tab), Some(target)) = (tab, target) else {
            warnings.push("Skipped a move without tab and workspace names.".into());
            continue;
        };
        let Some(t) = tabs.iter().position(|x| x.0 == *tab) else {
            warnings.push(format!("Cannot move {}: no such tab.", tab));
            continue;
        };
        let Some(w) = workspaces.iter().position(|x| x.name == *target) else {
            warnings.push(format!(
                "Cannot move {} to {}: no such workspace.",
                tab, target
            ));
            continue;
        };
        tabs[t].2 = Some(w);
        tabs[t].3 = "moved";
    }
    for (id, _, ws, _) in &tabs {
        if let Some(w) = ws {
            workspaces[*w].tabs.push(id.clone());
        }
    }
    // Drop workspaces left empty by moves (Unsorted only).
    let keep: Vec<bool> = workspaces
        .iter()
        .map(|w| w.kind != "loose" || !w.tabs.is_empty())
        .collect();

    // Isolation.
    let isolated = a.bool("isolate").unwrap_or(true);
    let partition = |w: &Workspace| match &w.root {
        Some(root) => format!("oxf-{}", fnv1a_hex(&format!("{}:{}", w.kind, root))),
        None => format!("oxf-{}", fnv1a_hex("loose")),
    };
    let mut risks = Vec::new();
    for (i, p) in live.iter().enumerate() {
        for q in &live[i + 1..] {
            if let (Some(&x), Some(&y)) = (port_ws.get(p), port_ws.get(q)) {
                if x != y {
                    risks.push(Json::obj(vec![
                        ("ports", nums(&[*p, *q])),
                        (
                            "workspaces",
                            Json::strings(vec![
                                workspaces[x].name.clone(),
                                workspaces[y].name.clone(),
                            ]),
                        ),
                        ("mitigated", Json::Bool(isolated)),
                    ]));
                }
            }
        }
    }
    if !isolated && !risks.is_empty() {
        warnings.push(format!(
            "Isolation is off: {} pair(s) of workspaces share localhost cookies.",
            risks.len()
        ));
    }

    let visible: Vec<&Workspace> = workspaces
        .iter()
        .zip(&keep)
        .filter(|(_, k)| **k)
        .map(|(w, _)| w)
        .collect();
    let active = match a.str("active") {
        Some(name) if visible.iter().any(|w| w.name == name) => Some(name.to_string()),
        Some(name) => {
            warnings.push(format!("Unknown active workspace \"{}\".", name));
            visible.first().map(|w| w.name.clone())
        }
        None => visible.first().map(|w| w.name.clone()),
    };
    let active_ws = visible.iter().find(|w| Some(&w.name) == active.as_ref());
    let repo = active_ws.map_or(Json::Null, |w| {
        Json::String(w.repo.clone().unwrap_or_else(|| w.name.clone()))
    });

    let ws_json: Vec<Json> = visible
        .iter()
        .map(|w| {
            Json::obj(vec![
                ("name", Json::String(w.name.clone())),
                ("kind", Json::String(w.kind.into())),
                ("root", opt_str(&w.root)),
                ("repo", opt_str(&w.repo)),
                ("ports", nums(&w.ports)),
                (
                    "port",
                    w.ports
                        .first()
                        .map_or(Json::Null, |p| Json::Number(f64::from(*p))),
                ),
                ("bound", Json::Bool(!w.ports.is_empty())),
                ("tabs", Json::strings(w.tabs.clone())),
                (
                    "partition",
                    if isolated {
                        Json::String(partition(w))
                    } else {
                        Json::String("default".into())
                    },
                ),
            ])
        })
        .collect();
    let tabs_json: Vec<Json> = tabs
        .iter()
        .map(|(id, url, ws, via)| {
            Json::obj(vec![
                ("id", Json::String(id.clone())),
                ("url", Json::String(url.clone())),
                (
                    "workspace",
                    ws.map_or(Json::Null, |w| Json::String(workspaces[w].name.clone())),
                ),
                ("via", Json::String((*via).into())),
            ])
        })
        .collect();

    Json::obj(vec![
        ("repo", repo),
        ("active", opt_str(&active)),
        ("radarPorts", nums(&radar)),
        ("livePorts", nums(&live)),
        ("isolated", Json::Bool(isolated)),
        ("workspaces", Json::Array(ws_json)),
        ("radar", Json::Array(radar_json)),
        ("tabs", Json::Array(tabs_json)),
        ("conflicts", Json::Array(conflicts)),
        (
            "isolation",
            Json::obj(vec![
                (
                    "mode",
                    Json::String(if isolated { "per-workspace" } else { "shared" }.into()),
                ),
                ("boundary", Json::String(BOUNDARY.into())),
                (
                    "partitions",
                    Json::Number(if isolated { visible.len() } else { 1 } as f64),
                ),
                ("sharedCookieRisks", Json::Array(risks)),
            ]),
        ),
        (
            "telemetry",
            Json::obj(vec![
                ("livePorts", nums(&live)),
                ("workspaces", Json::Number(visible.len() as f64)),
                ("tabs", Json::Number(tabs.len() as f64)),
            ]),
        ),
        ("warnings", Json::strings(warnings)),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    fn run(src: &str) -> Json {
        group(&Json::parse(src).unwrap())
    }

    fn names(out: &Json) -> Vec<String> {
        out["workspaces"]
            .as_array()
            .unwrap()
            .iter()
            .map(|w| w["name"].as_string().unwrap().clone())
            .collect()
    }

    #[test]
    fn reports_slot_identity() {
        let cap = GitRepoWorkspaces;
        assert_eq!(cap.id(), "m13");
    }

    #[test]
    fn sample_radars_standard_ports() {
        let cap = GitRepoWorkspaces;
        let out = cap.execute_sample(&Json::Null);
        let ports = out.get("radarPorts").unwrap();
        assert!(matches!(ports, Json::Array(a) if a.len() == 3));
        assert_eq!(out["livePorts"].to_string(), "[3000,5173,8080]");
        assert_eq!(out["repo"], Json::String("oxidefox".into()));
        assert_eq!(out["isolated"], Json::Bool(true));
        let ws = &out["workspaces"].as_array().unwrap()[0];
        assert_eq!(ws["port"], Json::Number(3000.0));
        assert_eq!(ws["bound"], Json::Bool(true));
        assert_eq!(ws["repo"], Json::String("oxidefox".into()));
        assert_eq!(ws["tabs"].to_string(), r#"["tab-1","tab-6"]"#);
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = GitRepoWorkspaces;
        assert!(cap.target_files().iter().any(|f| f.contains("m13")));
    }

    #[test]
    fn paths_and_origins() {
        assert_eq!(normalize_path("/a//b/./c/../d/").as_deref(), Some("/a/b/d"));
        assert_eq!(
            normalize_path("C:\\work\\app").as_deref(),
            Some("c:/work/app")
        );
        assert_eq!(normalize_path("/").as_deref(), Some("/"));
        assert_eq!(normalize_path("src/app"), None);
        assert!(contains("/a/b", "/a/b/c"));
        assert!(!contains("/a/b", "/a/bc"));
        assert!(contains("/", "/x"));
        assert_eq!(
            parse_origin("http://user@LOCALHOST:5173/x?y"),
            Some(("http".into(), "localhost".into(), Some(5173)))
        );
        assert_eq!(
            parse_origin("https://[::1]/"),
            Some(("https".into(), "[::1]".into(), Some(443)))
        );
        assert_eq!(parse_origin("http://h:99999/"), None);
        assert!(is_loopback("app.localhost"));
        assert!(!is_loopback("example.com"));
    }

    #[test]
    fn grouping_prefers_innermost_repo_and_falls_back() {
        let out = group(&Json::Null);
        assert_eq!(names(&out), vec!["oxidefox", "oxide-ui", "blog", "notes"]);
        let tabs = out["tabs"].as_array().unwrap();
        assert_eq!(tabs[1]["workspace"], Json::String("oxide-ui".into()));
        assert_eq!(tabs[2]["via"], Json::String("port".into()));
        assert_eq!(tabs[5]["via"], Json::String("moved".into()));
        let notes = &out["workspaces"].as_array().unwrap()[3];
        assert_eq!(notes["kind"], Json::String("directory".into()));
        assert_eq!(notes["repo"], Json::Null);
        let conflicts = out["conflicts"].as_array().unwrap();
        assert_eq!(conflicts.len(), 1);
        assert_eq!(conflicts[0]["kind"], Json::String("mismatch".into()));
    }

    #[test]
    fn port_radar_classifies_probes() {
        let out = run(r#"{"ports":[3000,5173,8080,5432,3000,0],"probes":[
              {"port":3000,"open":true,"status":200,"body":"<div id=\"__nuxt\"></div>","cwd":"/w/a"},
              {"port":3000,"open":true,"status":200,"cwd":"/w/b"},
              {"port":5173,"open":true,"status":404,"headers":{"server":"Vite/5"},"cwd":"/w/a/pkg"},
              {"port":8080,"open":false},
              {"port":5432,"open":true},
              {"port":9999,"open":true,"status":200}
            ],"repos":["/w/a"],"tabs":[{"url":"http://localhost:8080/"},{"url":"http://localhost:5432/"}]}"#);
        assert_eq!(out["livePorts"].to_string(), "[3000,5173]");
        let radar = out["radar"].as_array().unwrap();
        assert_eq!(radar[0]["server"], Json::String("Nuxt".into()));
        assert_eq!(radar[1]["server"], Json::String("Vite".into()));
        assert_eq!(radar[3]["http"], Json::Bool(false));
        let kinds: Vec<String> = out["conflicts"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["kind"].as_string().unwrap().clone())
            .collect();
        assert_eq!(kinds, vec!["duplicate", "non-http", "offline"]);
        assert_eq!(names(&out), vec!["a", "Unsorted"]);
        assert_eq!(
            out["workspaces"].as_array().unwrap()[0]["ports"].to_string(),
            "[3000,5173]"
        );
        assert_eq!(out["warnings"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn isolation_partitions_and_cookie_risks() {
        let out = group(&Json::Null);
        let risks = out["isolation"]["sharedCookieRisks"].as_array().unwrap();
        assert_eq!(risks.len(), 3);
        assert_eq!(risks[0]["mitigated"], Json::Bool(true));
        let ws = out["workspaces"].as_array().unwrap();
        assert_eq!(
            ws[0]["partition"],
            Json::String(format!("oxf-{}", fnv1a_hex("git:/home/dev/oxidefox")))
        );
        let off = run(
            r#"{"isolate":false,"probes":[{"port":3000,"open":true,"status":200,"cwd":"/a"},{"port":5173,"open":true,"status":200,"cwd":"/b"}]}"#,
        );
        assert_eq!(off["isolated"], Json::Bool(false));
        assert_eq!(off["isolation"]["partitions"], Json::Number(1.0));
        assert_eq!(off["warnings"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn moves_and_switching() {
        let out = run(r#"{"repos":[{"root":"/x/app"},{"root":"/y/app"}],"tabs":[
              {"id":"t","url":"https://a.test","cwd":"/x/app"},{"id":"t","url":"https://b.test","cwd":"/y/app/src"},
              {"url":"https://c.test"}],
              "moves":[{"tab":"tab-3","workspace":"app (2)"},{"tab":"nope","workspace":"app"},{"tab":"t","workspace":"zzz"}],
              "active":"app (2)"}"#);
        assert_eq!(names(&out), vec!["app", "app (2)"]);
        assert_eq!(out["active"], Json::String("app (2)".into()));
        assert_eq!(out["repo"], Json::String("app".into()));
        assert_eq!(
            out["workspaces"].as_array().unwrap()[1]["tabs"].to_string(),
            r#"["t-2","tab-3"]"#
        );
        assert_eq!(out["warnings"].as_array().unwrap().len(), 3);
    }
}
