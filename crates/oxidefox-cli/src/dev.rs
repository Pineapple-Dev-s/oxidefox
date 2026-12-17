//! Developer context for the HUD and the CLI: running Docker containers and
//! their published ports, the Git state of a project folder, and the local
//! development servers that answer on the usual ports.
//!
//! Everything here is read-only and bounded: each external tool (`docker`,
//! `git`) runs with a hard time limit ([`TOOL_TIMEOUT`]) and without a
//! console window, and a missing or stopped tool is reported as a message,
//! never as an error that blocks the caller.

use oxidefox_protocol::json::Json;
use std::io::Read;
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// The longest an external tool may run before it is stopped.
pub const TOOL_TIMEOUT: Duration = Duration::from_secs(3);
/// At most this many containers are reported.
pub const MAX_CONTAINERS: usize = 64;
/// At most this many changed files are listed by [`git_status`].
pub const MAX_GIT_FILES: usize = 50;
/// Ports where development servers usually listen, probed by [`local_servers`].
pub const DEV_PORTS: [u16; 14] = [
    1313, 3000, 3001, 4200, 4321, 5000, 5173, 5174, 6006, 8000, 8080, 8081, 8888, 9000,
];

/// `git -c core.fsmonitor=false`: no repository may start its monitor.
const NO_FSMONITOR: [&str; 2] = ["-c", "core.fsmonitor=false"];

/// Why [`git_status`] leaves a repository with a filter driver alone.
pub const FILTER_REFUSED: &str =
    "This repository's settings run a filter program; OxideFox does not run Git there.";

/// Why a network or device path is refused.
pub const NETWORK_PATH_REFUSED: &str = r"Network and device paths (\\server\share, \\?\...) are refused: opening one would connect this PC to that server.";

/// A UNC or device path (`\\server\share`, `//server/share`, `\\?\…`,
/// `\\.\…`): on Windows, merely opening one connects to the server (and
/// may send the user's NTLM credentials), so paths that come from a page
/// or a program are refused when they start with two separators.
pub fn is_network_path(path: &str) -> bool {
    let mut chars = path.trim_start().chars();
    matches!(
        (chars.next(), chars.next()),
        (Some('\\' | '/'), Some('\\' | '/'))
    )
}

/// The output of `program args…`, or a short reason when it is missing,
/// fails, or runs longer than `timeout` (it is then killed).
pub fn run_bounded(
    program: &str,
    args: &[&str],
    cwd: Option<&Path>,
    timeout: Duration,
) -> Result<String, String> {
    let mut command = Command::new(program);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(dir) = cwd {
        command.current_dir(dir);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("{program} is not available ({e})"))?;
    // Drain both pipes on threads so a chatty tool never blocks on a full pipe.
    let mut stdout = child.stdout.take();
    let mut stderr = child.stderr.take();
    let out = std::thread::spawn(move || {
        let mut text = String::new();
        if let Some(pipe) = stdout.as_mut() {
            let _ = pipe.read_to_string(&mut text);
        }
        text
    });
    let err = std::thread::spawn(move || {
        let mut text = String::new();
        if let Some(pipe) = stderr.as_mut() {
            let _ = pipe.read_to_string(&mut text);
        }
        text
    });
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() >= timeout => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!(
                    "{program} did not answer within {} s",
                    timeout.as_secs()
                ));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(e) => return Err(format!("{program} could not be watched ({e})")),
        }
    };
    let stdout = out.join().unwrap_or_default();
    let stderr = err.join().unwrap_or_default();
    if status.success() {
        Ok(stdout)
    } else {
        let reason = stderr.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
        Err(format!("{program} failed: {}", reason.trim()))
    }
}

/// One published port of a container: `host` on the PC → `container`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PublishedPort {
    /// The port on the PC.
    pub host: u16,
    /// The port inside the container.
    pub container: u16,
    /// `tcp` or `udp`.
    pub proto: String,
}

/// A running container as listed by `docker ps`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Container {
    /// Short container id.
    pub id: String,
    /// Container name.
    pub name: String,
    /// Image the container runs.
    pub image: String,
    /// Human status, e.g. `Up 3 minutes (healthy)`.
    pub status: String,
    /// Ports published on the PC, without duplicates (IPv4 and IPv6 bindings
    /// of the same port count once).
    pub ports: Vec<PublishedPort>,
}

/// Parse the `Ports` column of `docker ps`
/// (`0.0.0.0:5432->5432/tcp, :::5432->5432/tcp, 9000/tcp`): only ports
/// published on the PC are kept.
pub fn parse_ports(column: &str) -> Vec<PublishedPort> {
    let mut ports: Vec<PublishedPort> = Vec::new();
    for item in column.split(',').map(str::trim) {
        let Some((left, right)) = item.split_once("->") else {
            continue; // exposed but not published
        };
        let host_part = left.rsplit(':').next().unwrap_or(left);
        let (container_part, proto) = right.split_once('/').unwrap_or((right, "tcp"));
        // Ranges (`8000-8002->8000-8002/tcp`) expand port by port.
        let (h_lo, h_hi) = range(host_part);
        let (c_lo, _) = range(container_part);
        let (Some(h_lo), Some(h_hi), Some(c_lo)) = (h_lo, h_hi, c_lo) else {
            continue;
        };
        for (offset, host) in (h_lo..=h_hi).enumerate().take(32) {
            let port = PublishedPort {
                host,
                container: c_lo.saturating_add(offset as u16),
                proto: proto.to_string(),
            };
            if !ports.contains(&port) {
                ports.push(port);
            }
        }
    }
    ports
}

fn range(text: &str) -> (Option<u16>, Option<u16>) {
    match text.split_once('-') {
        Some((lo, hi)) => {
            let lo = lo.trim().parse::<u16>().ok();
            let hi = hi.trim().parse::<u16>().ok();
            match (lo, hi) {
                (Some(l), Some(h)) if l <= h => (Some(l), Some(h)),
                _ => (None, None),
            }
        }
        None => {
            let p = text.trim().parse::<u16>().ok();
            (p, p)
        }
    }
}

/// The `docker ps` format [`parse_containers`] reads: tab-separated
/// id, name, image, status and ports.
pub const DOCKER_FORMAT: &str = "{{.ID}}\t{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}";

/// Parse `docker ps --format DOCKER_FORMAT` output, at most
/// [`MAX_CONTAINERS`] rows.
pub fn parse_containers(text: &str) -> Vec<Container> {
    text.lines()
        .filter_map(|line| {
            let mut cols = line.split('\t');
            let id = cols.next()?.trim();
            if id.is_empty() {
                return None;
            }
            Some(Container {
                id: id.chars().take(12).collect(),
                name: cols.next().unwrap_or("").trim().to_string(),
                image: cols.next().unwrap_or("").trim().to_string(),
                status: cols.next().unwrap_or("").trim().to_string(),
                ports: parse_ports(cols.next().unwrap_or("")),
            })
        })
        .take(MAX_CONTAINERS)
        .collect()
}

/// The JSON shape of a container list (`browser.dev.docker`, `oxidefox dev`).
pub fn containers_json(result: &Result<Vec<Container>, String>) -> Json {
    let (available, list, message) = match result {
        Ok(list) => (true, list.as_slice(), None),
        Err(message) => (false, &[][..], Some(message.clone())),
    };
    let containers = list
        .iter()
        .map(|c| {
            let ports = c
                .ports
                .iter()
                .map(|p| {
                    Json::obj(vec![
                        ("host", Json::Number(f64::from(p.host))),
                        ("container", Json::Number(f64::from(p.container))),
                        ("proto", Json::String(p.proto.clone())),
                    ])
                })
                .collect();
            Json::obj(vec![
                ("id", Json::String(c.id.clone())),
                ("name", Json::String(c.name.clone())),
                ("image", Json::String(c.image.clone())),
                ("status", Json::String(c.status.clone())),
                ("ports", Json::Array(ports)),
            ])
        })
        .collect();
    Json::obj(vec![
        ("available", Json::Bool(available)),
        ("containers", Json::Array(containers)),
        ("message", message.map_or(Json::Null, Json::String)),
    ])
}

/// Running containers through the `docker` command (Docker Desktop, Rancher
/// Desktop and Podman's `docker` alias all answer it), bounded by
/// [`TOOL_TIMEOUT`]. A missing or stopped Docker is an `Err` with a reason
/// for the user, never a hang.
pub fn docker_containers() -> Result<Vec<Container>, String> {
    run_bounded(
        "docker",
        &["ps", "--no-trunc", "--format", DOCKER_FORMAT],
        None,
        TOOL_TIMEOUT,
    )
    .map(|text| parse_containers(&text))
    .map_err(|e| {
        if e.contains("not available") {
            "Docker is not installed (or not on PATH).".to_string()
        } else if e.contains("did not answer") {
            "Docker did not answer within 3 s (is Docker Desktop starting?).".to_string()
        } else {
            format!("Docker is not running: {e}")
        }
    })
}

/// The Git state of a folder, parsed from
/// `git status --porcelain=v2 --branch`.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct GitState {
    /// Current branch, or `(detached)`.
    pub branch: String,
    /// Upstream branch, when one is set.
    pub upstream: Option<String>,
    /// Commits ahead of the upstream.
    pub ahead: u32,
    /// Commits behind the upstream.
    pub behind: u32,
    /// Files staged or modified (tracked).
    pub changed: u32,
    /// Untracked files.
    pub untracked: u32,
    /// Files with merge conflicts.
    pub conflicts: u32,
    /// The first [`MAX_GIT_FILES`] paths with their two-letter state
    /// (`M.`, `.M`, `??`, `UU`…).
    pub files: Vec<(String, String)>,
}

/// Parse `git status --porcelain=v2 --branch` output.
pub fn parse_git_status(text: &str) -> GitState {
    let mut state = GitState::default();
    for line in text.lines() {
        if let Some(head) = line.strip_prefix("# branch.head ") {
            state.branch = head.trim().to_string();
        } else if let Some(up) = line.strip_prefix("# branch.upstream ") {
            state.upstream = Some(up.trim().to_string());
        } else if let Some(ab) = line.strip_prefix("# branch.ab ") {
            for part in ab.split_whitespace() {
                if let Some(n) = part.strip_prefix('+') {
                    state.ahead = n.parse().unwrap_or(0);
                } else if let Some(n) = part.strip_prefix('-') {
                    state.behind = n.parse().unwrap_or(0);
                }
            }
        } else if let Some(path) = line.strip_prefix("? ") {
            state.untracked += 1;
            push_file(&mut state, "??", path);
        } else if let Some(rest) = line.strip_prefix("u ") {
            state.conflicts += 1;
            let xy = rest.get(..2).unwrap_or("UU");
            push_file(&mut state, xy, rest.rsplit(' ').next().unwrap_or(""));
        } else if let Some(rest) = line.strip_prefix("1 ").or_else(|| line.strip_prefix("2 ")) {
            state.changed += 1;
            let xy = rest.get(..2).unwrap_or("..");
            // Renames (`2 …`) end with `path<TAB>origPath`; keep the new path.
            let tail = rest.split('\t').next().unwrap_or(rest);
            let path = if line.starts_with("2 ") {
                tail.splitn(9, ' ').nth(8).unwrap_or(tail)
            } else {
                tail.splitn(8, ' ').nth(7).unwrap_or(tail)
            };
            push_file(&mut state, xy, path);
        }
    }
    if state.branch.is_empty() {
        state.branch = "(unknown)".into();
    }
    state
}

fn push_file(state: &mut GitState, xy: &str, path: &str) {
    if state.files.len() < MAX_GIT_FILES && !path.is_empty() {
        state.files.push((xy.to_string(), path.to_string()));
    }
}

/// The JSON shape of a Git state (`browser.dev.git`, `oxidefox dev`).
pub fn git_json(path: &Path, result: &Result<GitState, String>) -> Json {
    let mut fields = vec![("path", Json::String(path.display().to_string()))];
    match result {
        Ok(s) => {
            fields.push(("repo", Json::Bool(true)));
            fields.push(("branch", Json::String(s.branch.clone())));
            fields.push((
                "upstream",
                s.upstream.clone().map_or(Json::Null, Json::String),
            ));
            fields.push(("ahead", Json::Number(f64::from(s.ahead))));
            fields.push(("behind", Json::Number(f64::from(s.behind))));
            fields.push(("changed", Json::Number(f64::from(s.changed))));
            fields.push(("untracked", Json::Number(f64::from(s.untracked))));
            fields.push(("conflicts", Json::Number(f64::from(s.conflicts))));
            fields.push((
                "files",
                Json::Array(
                    s.files
                        .iter()
                        .map(|(xy, p)| {
                            Json::obj(vec![
                                ("state", Json::String(xy.clone())),
                                ("path", Json::String(p.clone())),
                            ])
                        })
                        .collect(),
                ),
            ));
            fields.push(("message", Json::Null));
        }
        Err(message) => {
            fields.push(("repo", Json::Bool(false)));
            fields.push(("message", Json::String(message.clone())));
        }
    }
    Json::obj(fields)
}

/// The Git state of `dir` (an existing absolute folder), bounded by
/// [`TOOL_TIMEOUT`]. Read-only: `git status` with optional locks off, so it
/// never competes with the user's own Git commands.
pub fn git_status(dir: &Path) -> Result<GitState, String> {
    if !dir.is_absolute() {
        return Err("the path must be absolute".into());
    }
    if is_network_path(&dir.to_string_lossy()) {
        return Err(NETWORK_PATH_REFUSED.into());
    }
    if !dir.is_dir() {
        return Err("no such folder".into());
    }
    // S09: a folder's own `.git/config` can make `git status` run a
    // program (a `filter.*.clean` driver, `core.fsmonitor`), and the folder
    // may come from a downloaded archive. Reading the configuration runs
    // nothing; a repository whose own settings (its `config`, the files it
    // includes, its `config.worktree`) define a filter is left alone. The
    // user's global and system settings are theirs and not checked: Git
    // for Windows and Git LFS put `filter.lfs.*` there for everyone.
    // fsmonitor is forced off (Git passes `-c` on to the Git processes it
    // starts) and submodules, whose configuration is not checked, are not
    // entered.
    for scope in ["--local", "--worktree"] {
        match run_bounded(
            "git",
            &[
                NO_FSMONITOR[0],
                NO_FSMONITOR[1],
                "config",
                scope,
                "--includes",
                "--get-regexp",
                r"^filter\.",
            ],
            Some(dir),
            TOOL_TIMEOUT,
        ) {
            Ok(found) if !found.trim().is_empty() => return Err(FILTER_REFUSED.into()),
            Err(e)
                if e.contains("not a git repository") || e.contains("inside a git repository") =>
            {
                return Err("Not a Git repository.".into())
            }
            // Exit 1 with nothing printed: no filter.
            _ => {}
        }
    }
    run_bounded(
        "git",
        &[
            NO_FSMONITOR[0],
            NO_FSMONITOR[1],
            "--no-optional-locks",
            "status",
            "--porcelain=v2",
            "--branch",
            "--untracked-files=normal",
            "--ignore-submodules=all",
        ],
        Some(dir),
        TOOL_TIMEOUT,
    )
    .map(|text| parse_git_status(&text))
    .map_err(|e| {
        if e.contains("not available") {
            "Git is not installed (or not on PATH).".to_string()
        } else if e.contains("not a git repository") {
            "Not a Git repository.".to_string()
        } else {
            e
        }
    })
}

/// Ports of [`DEV_PORTS`] (plus `extra`) that accept a TCP connection on
/// `127.0.0.1`, each tried for at most `per_port`.
pub fn local_servers(extra: &[u16], per_port: Duration) -> Vec<u16> {
    let mut ports: Vec<u16> = DEV_PORTS.to_vec();
    for p in extra {
        if !ports.contains(p) {
            ports.push(*p);
        }
    }
    let handles: Vec<_> = ports
        .into_iter()
        .map(|port| {
            std::thread::spawn(move || {
                let addr = SocketAddr::from(([127, 0, 0, 1], port));
                TcpStream::connect_timeout(&addr, per_port)
                    .ok()
                    .map(|_| port)
            })
        })
        .collect();
    let mut open: Vec<u16> = handles
        .into_iter()
        .filter_map(|h| h.join().ok().flatten())
        .collect();
    open.sort_unstable();
    open
}

/// At most this many ports in one [`probe_ports`] call.
pub const MAX_PROBE_PORTS: usize = 1024;
/// At most this many bytes of a page are returned by [`probe_ports`] (the
/// HUD's fingerprints need only the start of the page).
pub const MAX_PROBE_BODY: usize = 4096;
/// At most this many ports are probed at once.
const PROBE_THREADS: usize = 64;

/// What answered on one loopback port.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Probe {
    /// The port.
    pub port: u16,
    /// Something accepted the connection.
    pub open: bool,
    /// The HTTP status, when it answered HTTP.
    pub status: Option<u16>,
    /// Its response headers, names in lower case.
    pub headers: Vec<(String, String)>,
    /// The start of its page.
    pub body: String,
}

/// An HTTP answer: status, headers (names in lower case), start of the body.
pub type HttpAnswer = (u16, Vec<(String, String)>, String);

/// Split an HTTP response into status, headers (names in lower case) and
/// the start of the body; `None` when it is not HTTP.
pub fn parse_http_response(raw: &[u8]) -> Option<HttpAnswer> {
    let text = String::from_utf8_lossy(raw);
    let (head, body) = match text.find("\r\n\r\n") {
        Some(i) => (&text[..i], &text[i + 4..]),
        None => (&text[..], ""),
    };
    let mut lines = head.split("\r\n");
    let status_line = lines.next()?;
    let mut parts = status_line.splitn(3, ' ');
    if !parts.next()?.starts_with("HTTP/") {
        return None;
    }
    let status = parts.next()?.parse::<u16>().ok()?;
    let headers = lines
        .filter_map(|line| line.split_once(':'))
        .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))
        .take(64)
        .collect();
    let body: String = body.chars().take(MAX_PROBE_BODY).collect();
    Some((status, headers, body))
}

/// Ask `127.0.0.1:port` for its home page (`GET /`, HTTP/1.0, no
/// compression), at most `timeout` to connect and as much again to read.
/// Only the loopback address is ever contacted.
pub fn probe_port(port: u16, timeout: Duration) -> Probe {
    use std::io::Write;
    let closed = Probe {
        port,
        open: false,
        status: None,
        headers: Vec::new(),
        body: String::new(),
    };
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, timeout) else {
        return closed;
    };
    let open = Probe {
        open: true,
        ..closed
    };
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));
    let request = format!(
        "GET / HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\nUser-Agent: OxideFox port radar\r\nAccept: text/html,*/*\r\nConnection: close\r\n\r\n"
    );
    if stream.write_all(request.as_bytes()).is_err() {
        return open;
    }
    let deadline = Instant::now() + timeout;
    let mut raw = Vec::new();
    let mut buf = [0u8; 2048];
    // Headers plus the start of the page, then stop.
    while raw.len() < MAX_PROBE_BODY + 8192 && Instant::now() < deadline {
        match stream.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => raw.extend_from_slice(&buf[..n]),
        }
    }
    match parse_http_response(&raw) {
        Some((status, headers, body)) => Probe {
            status: Some(status),
            headers,
            body,
            ..open
        },
        None => open,
    }
}

/// [`probe_port`] for each of `ports` (at most [`MAX_PROBE_PORTS`]), in
/// their order, [`PROBE_THREADS`] at a time.
pub fn probe_ports(ports: &[u16], timeout: Duration) -> Vec<Probe> {
    let ports: Vec<u16> = ports.iter().copied().take(MAX_PROBE_PORTS).collect();
    let mut out = Vec::with_capacity(ports.len());
    for chunk in ports.chunks(PROBE_THREADS) {
        let handles: Vec<_> = chunk
            .iter()
            .map(|&port| std::thread::spawn(move || probe_port(port, timeout)))
            .collect();
        for (h, &port) in handles.into_iter().zip(chunk) {
            out.push(h.join().unwrap_or(Probe {
                port,
                open: false,
                status: None,
                headers: Vec::new(),
                body: String::new(),
            }));
        }
    }
    out
}

/// `browser.dev.probe`'s answer: `{probes: [{port, open, status, headers,
/// body}]}`, the shape the HUD's radar reads.
pub fn probes_json(probes: &[Probe]) -> Json {
    Json::obj(vec![(
        "probes",
        Json::Array(
            probes
                .iter()
                .map(|p| {
                    let mut fields = vec![
                        ("port", Json::Number(f64::from(p.port))),
                        ("open", Json::Bool(p.open)),
                    ];
                    if p.open {
                        fields.push((
                            "status",
                            p.status.map_or(Json::Null, |s| Json::Number(f64::from(s))),
                        ));
                        fields.push((
                            "headers",
                            Json::Object(
                                p.headers
                                    .iter()
                                    .map(|(k, v)| (k.clone(), Json::String(v.clone())))
                                    .collect(),
                            ),
                        ));
                        fields.push(("body", Json::String(p.body.clone())));
                    }
                    Json::obj(fields)
                })
                .collect(),
        ),
    )])
}

/// Code hosts whose repositories can be matched with a local clone.
pub const CLONE_HOSTS: [&str; 3] = ["github.com", "gitlab.com", "codeberg.org"];

/// At most this many folders are looked at in one search for a clone, so a
/// huge home folder never stalls the launcher.
pub const CLONE_SCAN_LIMIT: usize = 4000;

/// Whether `name` can be a GitHub, GitLab or Codeberg owner or repository
/// name (letters, digits, `.`, `-`, `_`; not `.` or `..`).
pub fn valid_repo_part(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 100
        && name != "."
        && name != ".."
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

/// `host/owner/repo` (lower case, no `.git`) of a Git remote address:
/// `https://github.com/o/r.git`, `git@github.com:o/r`, `ssh://git@host/o/r`.
pub fn remote_slug(url: &str) -> Option<String> {
    let url = url.trim();
    let rest = if let Some(i) = url.find("://") {
        let after = &url[i + 3..];
        // Drop credentials (`user@`) and a port.
        let after = after.rsplit_once('@').map_or(after, |(_, r)| r);
        let (host, path) = after.split_once('/')?;
        let host = host.split(':').next().unwrap_or(host);
        format!("{host}/{path}")
    } else {
        // scp-like: [user@]host:owner/repo
        let after = url.rsplit_once('@').map_or(url, |(_, r)| r);
        let (host, path) = after.split_once(':')?;
        format!("{host}/{}", path.trim_start_matches('/'))
    };
    let rest = rest.trim_end_matches('/');
    let rest = rest.strip_suffix(".git").unwrap_or(rest);
    let parts: Vec<&str> = rest.split('/').collect();
    if parts.len() != 3 || !parts[1..].iter().all(|p| valid_repo_part(p)) {
        return None;
    }
    Some(rest.to_ascii_lowercase())
}

/// Whether a `.git/config` has a remote pointing to `slug` (`host/owner/repo`).
pub fn config_has_remote(config: &str, slug: &str) -> bool {
    let slug = slug.to_ascii_lowercase();
    config.lines().any(|line| {
        let line = line.trim();
        line.strip_prefix("url")
            .map(str::trim_start)
            .and_then(|r| r.strip_prefix('='))
            .and_then(remote_slug)
            .is_some_and(|found| found == slug)
    })
}

/// The usual folders clones live in, under `home`: `src`, `code`, `dev`,
/// `git`, `repos`, `projects`, `Projects`, `Code`, `source/repos` (Visual
/// Studio), `Documents/GitHub` (GitHub Desktop), `GitHub`, `ghq`, `go/src`,
/// and `home` itself; only those that exist.
pub fn clone_roots(home: &Path) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = [
        "src",
        "code",
        "dev",
        "git",
        "repos",
        "projects",
        "Projects",
        "Code",
        "source/repos",
        "Documents/GitHub",
        "GitHub",
        "ghq",
        "go/src",
    ]
    .iter()
    .map(|d| home.join(d))
    .filter(|d| d.is_dir())
    .collect();
    // Case-insensitive file systems list `Code` and `code` twice.
    let mut seen = Vec::new();
    roots.retain(|d| {
        let key = std::fs::canonicalize(d).unwrap_or_else(|_| d.clone());
        let new = !seen.contains(&key);
        seen.push(key);
        new
    });
    roots.push(home.to_path_buf());
    roots
}

/// Whether `dir` is a clone of `slug` (`host/owner/repo`).
fn is_clone_of(dir: &Path, slug: &str) -> bool {
    let config = dir.join(".git").join("config");
    std::fs::metadata(&config).is_ok_and(|m| m.is_file() && m.len() <= 256 * 1024)
        && std::fs::read_to_string(&config).is_ok_and(|text| config_has_remote(&text, slug))
}

/// The local clone of `host/owner/repo` under `roots`: first the usual
/// places (`<root>/<repo>`, `<root>/<owner>/<repo>`, `<root>/<host>/<owner>/<repo>`),
/// then every folder two levels deep (a clone may have been renamed), never
/// following more than [`CLONE_SCAN_LIMIT`] folders. Hidden folders and
/// `node_modules` are skipped.
pub fn find_clone(roots: &[PathBuf], host: &str, owner: &str, repo: &str) -> Option<PathBuf> {
    let slug = format!("{host}/{owner}/{repo}").to_ascii_lowercase();
    for root in roots {
        for dir in [
            root.join(repo),
            root.join(owner).join(repo),
            root.join(host).join(owner).join(repo),
        ] {
            if is_clone_of(&dir, &slug) {
                return Some(dir);
            }
        }
    }
    let mut budget = CLONE_SCAN_LIMIT;
    let children = |dir: &Path, budget: &mut usize| -> Vec<PathBuf> {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for entry in entries.flatten() {
            if *budget == 0 {
                break;
            }
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name.starts_with('.') || name == "node_modules" {
                continue;
            }
            // `file_type` does not follow links: a link loop cannot be walked.
            if entry.file_type().is_ok_and(|t| t.is_dir()) {
                *budget -= 1;
                out.push(entry.path());
            }
        }
        out.sort();
        out
    };
    for root in roots {
        for child in children(root, &mut budget) {
            if is_clone_of(&child, &slug) {
                return Some(child);
            }
            if child.join(".git").exists() {
                continue;
            }
            for grandchild in children(&child, &mut budget) {
                if is_clone_of(&grandchild, &slug) {
                    return Some(grandchild);
                }
            }
        }
        if budget == 0 {
            break;
        }
    }
    None
}

#[cfg(test)]
// Tests change one setting at a time on top of the defaults, for readability.
#[allow(clippy::field_reassign_with_default)]
mod tests {

    #[test]
    fn network_and_device_paths_are_recognised() {
        for path in [
            r"\\evil\share",
            "//evil/share",
            r"\\?\UNC\evil\s",
            r"\\.\pipe\x",
            r"/\evil",
            "  \\\\evil",
        ] {
            assert!(is_network_path(path), "{path}");
        }
        for path in [
            r"C:\Users\me\a.zip",
            "/home/me/a.zip",
            r"\Users\me",
            "",
            "a",
        ] {
            assert!(!is_network_path(path), "{path}");
        }
        assert!(git_status(Path::new(if cfg!(windows) {
            r"\\evil\share"
        } else {
            "//evil/share"
        }))
        .unwrap_err()
        .contains("Network"));
    }

    /// A fresh repository in a temporary folder, or None without Git.
    fn scratch_repo(name: &str) -> Option<PathBuf> {
        let dir = std::env::temp_dir().join(format!("oxidefox-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).ok()?;
        run_bounded("git", &["init", "-q"], Some(&dir), TOOL_TIMEOUT).ok()?;
        std::fs::write(dir.join("a.txt"), "x").ok()?;
        Some(dir)
    }

    #[test]
    fn a_repository_whose_settings_run_a_filter_is_left_alone() {
        let Some(dir) = scratch_repo("filter") else {
            return; // no Git on this machine
        };
        assert!(git_status(&dir).is_ok());
        let set = |k: &str, v: &str| {
            run_bounded("git", &["config", k, v], Some(&dir), TOOL_TIMEOUT).unwrap()
        };
        // A filter in a file the repository includes counts too.
        let extra = dir.join("extra.cfg");
        std::fs::write(&extra, "[filter \"x\"]\n\tclean = anything\n").unwrap();
        set("include.path", &extra.display().to_string());
        assert_eq!(git_status(&dir).unwrap_err(), FILTER_REFUSED);
        run_bounded(
            "git",
            &["config", "--unset", "include.path"],
            Some(&dir),
            TOOL_TIMEOUT,
        )
        .unwrap();
        assert!(git_status(&dir).is_ok());
        set("filter.x.clean", "anything");
        assert_eq!(git_status(&dir).unwrap_err(), FILTER_REFUSED);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_users_own_git_filters_do_not_count() {
        // Git LFS installs `filter.lfs.*` in the global settings (Git for
        // Windows in the system ones): every repository would be refused.
        let Some(dir) = scratch_repo("globalfilter") else {
            return;
        };
        let global = dir.with_extension("gitconfig");
        std::fs::write(&global, "[filter \"lfs\"]\n\tclean = git-lfs clean -- %f\n").unwrap();
        let seen = std::process::Command::new("git")
            .args(["config", "--get-regexp", r"^filter\."])
            .current_dir(&dir)
            .env("GIT_CONFIG_GLOBAL", &global)
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).contains("filter.lfs"))
            .unwrap_or(false);
        if seen {
            // This Git reads GIT_CONFIG_GLOBAL (2.32+): the same lookup as
            // git_status, with that global file, finds nothing.
            for scope in ["--local", "--worktree"] {
                let out = std::process::Command::new("git")
                    .args(["config", scope, "--includes", "--get-regexp", r"^filter\."])
                    .current_dir(&dir)
                    .env("GIT_CONFIG_GLOBAL", &global)
                    .output()
                    .unwrap();
                assert!(
                    String::from_utf8_lossy(&out.stdout).trim().is_empty(),
                    "{scope}"
                );
            }
        }
        assert!(git_status(&dir).is_ok());
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_file(&global);
    }

    #[cfg(unix)]
    #[test]
    fn a_repository_cannot_start_its_fsmonitor_hook() {
        use std::os::unix::fs::PermissionsExt;
        let Some(dir) = scratch_repo("fsmonitor") else {
            return;
        };
        let marker = dir.with_extension("fired");
        let hook = dir.with_extension("hook.sh");
        std::fs::write(&hook, format!("#!/bin/sh\ntouch '{}'\n", marker.display())).unwrap();
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
        let hook_path = hook.display().to_string();
        run_bounded(
            "git",
            &["config", "core.fsmonitor", &hook_path],
            Some(&dir),
            TOOL_TIMEOUT,
        )
        .unwrap();
        let state = git_status(&dir).unwrap();
        assert_eq!(state.untracked, 1, "{:?}", state.files);
        assert!(!marker.exists(), "the repository's hook ran");
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_file(&hook);
    }

    use super::*;

    #[test]
    fn published_ports_are_parsed_once_and_exposed_ones_skipped() {
        let ports = parse_ports("0.0.0.0:5432->5432/tcp, :::5432->5432/tcp, 9000/tcp");
        assert_eq!(
            ports,
            vec![PublishedPort {
                host: 5432,
                container: 5432,
                proto: "tcp".into()
            }]
        );
        let ranged = parse_ports("127.0.0.1:8000-8002->80-82/tcp, [::]:5353->53/udp");
        let hosts: Vec<u16> = ranged.iter().map(|p| p.host).collect();
        assert_eq!(hosts, vec![8000, 8001, 8002, 5353]);
        assert_eq!(ranged[2].container, 82);
        assert_eq!(ranged[3].proto, "udp");
        assert!(parse_ports("").is_empty());
        assert!(parse_ports("0.0.0.0:x->1/tcp, 9-1->1/tcp").is_empty());
    }

    #[test]
    fn docker_ps_rows_become_containers() {
        let text =
            "0123456789abcdef\tdb\tpostgres:16\tUp 2 minutes (healthy)\t0.0.0.0:5432->5432/tcp\n\
                    \n\
                    fedcba987654\tweb\tnginx\tUp 1 second\t\n";
        let list = parse_containers(text);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].id, "0123456789ab");
        assert_eq!(list[0].name, "db");
        assert_eq!(list[0].ports[0].host, 5432);
        assert!(list[1].ports.is_empty());
        let json = containers_json(&Ok(list));
        assert_eq!(json.get("available"), Some(&Json::Bool(true)));
        let down = containers_json(&Err("Docker is not running".into()));
        assert_eq!(down.get("available"), Some(&Json::Bool(false)));
        assert_eq!(down.get("containers"), Some(&Json::Array(vec![])));
    }

    #[test]
    fn git_porcelain_v2_is_summarised() {
        let text = "# branch.oid 1234\n# branch.head main\n# branch.upstream origin/main\n# branch.ab +2 -1\n\
                    1 .M N... 100644 100644 100644 aaa bbb src/lib.rs\n\
                    1 M. N... 100644 100644 100644 aaa bbb docs/a b.md\n\
                    2 R. N... 100644 100644 100644 aaa bbb R100 new.rs\told.rs\n\
                    u UU N... 100644 100644 100644 100644 a b c conflict.rs\n\
                    ? notes.txt\n";
        let s = parse_git_status(text);
        assert_eq!(s.branch, "main");
        assert_eq!(s.upstream.as_deref(), Some("origin/main"));
        assert_eq!((s.ahead, s.behind), (2, 1));
        assert_eq!((s.changed, s.untracked, s.conflicts), (3, 1, 1));
        assert_eq!(s.files[0], (".M".to_string(), "src/lib.rs".to_string()));
        assert_eq!(s.files[1].1, "docs/a b.md");
        assert_eq!(s.files[2].1, "new.rs");
        assert_eq!(s.files[3], ("UU".to_string(), "conflict.rs".to_string()));
        assert_eq!(s.files[4], ("??".to_string(), "notes.txt".to_string()));
        assert_eq!(parse_git_status("").branch, "(unknown)");
    }

    #[test]
    fn git_status_refuses_relative_or_missing_folders() {
        assert!(git_status(Path::new("relative/dir")).is_err());
        let missing = std::env::temp_dir().join("oxidefox-no-such-dir-4242");
        assert_eq!(git_status(&missing), Err("no such folder".into()));
    }

    #[test]
    fn a_missing_tool_is_a_message_not_a_hang() {
        let started = Instant::now();
        let r = run_bounded("oxidefox-no-such-tool", &[], None, Duration::from_secs(1));
        assert!(r.unwrap_err().contains("not available"));
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    #[cfg(unix)]
    #[test]
    fn a_slow_tool_is_stopped_at_the_limit() {
        let started = Instant::now();
        let r = run_bounded("sleep", &["5"], None, Duration::from_millis(300));
        assert!(r.unwrap_err().contains("did not answer"));
        assert!(started.elapsed() < Duration::from_secs(3));
    }

    #[test]
    fn an_http_answer_is_split_into_status_headers_and_page() {
        let raw = b"HTTP/1.1 200 OK\r\nServer: Vite\r\nX-Powered-By: Express\r\nContent-Type: text/html\r\n\r\n<title>App</title>";
        let (status, headers, body) = parse_http_response(raw).unwrap();
        assert_eq!(status, 200);
        assert!(headers.contains(&("server".into(), "Vite".into())));
        assert!(headers.contains(&("x-powered-by".into(), "Express".into())));
        assert_eq!(body, "<title>App</title>");
        assert!(parse_http_response(b"SSH-2.0-OpenSSH_9.6\r\n").is_none());
        assert!(parse_http_response(b"").is_none());
        assert!(parse_http_response(b"HTTP/1.1 abc\r\n\r\n").is_none());
        let long = [b"HTTP/1.0 404 Not Found\r\n\r\n".as_slice(), &[b'a'; 9000]].concat();
        assert_eq!(parse_http_response(&long).unwrap().2.len(), MAX_PROBE_BODY);
    }

    #[test]
    fn the_radar_reads_a_local_server_and_a_closed_port() {
        use std::io::Write;
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut conn, _) = listener.accept().unwrap();
            let mut req = [0u8; 512];
            let n = conn.read(&mut req).unwrap();
            let req = String::from_utf8_lossy(&req[..n]).to_string();
            conn.write_all(b"HTTP/1.1 200 OK\r\nServer: next.js\r\n\r\n<div id=\"__next\"></div>")
                .unwrap();
            req
        });
        // A port just freed: nothing listens there.
        let closed = {
            let l = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
            l.local_addr().unwrap().port()
        };
        let probes = probe_ports(&[port, closed], Duration::from_secs(2));
        let request = server.join().unwrap();
        assert!(request.starts_with("GET / HTTP/1.0\r\n"), "{request}");
        assert!(request.contains(&format!("Host: 127.0.0.1:{port}")));
        assert_eq!(probes[0].port, port);
        assert!(probes[0].open);
        assert_eq!(probes[0].status, Some(200));
        assert!(probes[0].body.contains("__next"));
        assert_eq!(probes[1].port, closed);
        assert!(!probes[1].open);
        let json = probes_json(&probes).to_string();
        assert!(json.contains("\"server\":\"next.js\""), "{json}");
        assert!(
            json.contains(&format!("{{\"open\":false,\"port\":{closed}}}")),
            "{json}"
        );
        let many: Vec<u16> = (1..=2000).collect();
        assert_eq!(many.iter().take(MAX_PROBE_PORTS).count(), MAX_PROBE_PORTS);
    }

    #[test]
    fn a_closed_port_is_not_reported() {
        // Bind then drop a listener: the port is (almost certainly) closed.
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .and_then(|l| l.local_addr())
            .map(|a| a.port())
            .unwrap_or(1);
        let open = local_servers(&[port], Duration::from_millis(200));
        assert!(!open.contains(&port));
        let live = std::net::TcpListener::bind("127.0.0.1:0").ok();
        if let Some(l) = live {
            let p = l.local_addr().map(|a| a.port()).unwrap_or(0);
            assert!(local_servers(&[p], Duration::from_millis(500)).contains(&p));
        }
    }

    #[test]
    fn remote_addresses_are_read_in_every_form() {
        for url in [
            "https://github.com/Pineapple-Dev-s/oxidefox.git",
            "https://github.com/Pineapple-Dev-s/oxidefox",
            "https://github.com/Pineapple-Dev-s/oxidefox/",
            "https://user:token@github.com/Pineapple-Dev-s/oxidefox.git",
            "git@github.com:Pineapple-Dev-s/oxidefox.git",
            "ssh://git@github.com:22/Pineapple-Dev-s/oxidefox",
            "github.com:Pineapple-Dev-s/oxidefox",
        ] {
            assert_eq!(
                remote_slug(url).as_deref(),
                Some("github.com/pineapple-dev-s/oxidefox"),
                "{url}"
            );
        }
        for url in [
            "",
            "/home/me/repo",
            "https://github.com/only-owner",
            "https://github.com/a/b/c",
            "https://github.com/a/..",
            "git@github.com:a/b c",
        ] {
            assert_eq!(remote_slug(url), None, "{url}");
        }
        let config = "[core]\n\tbare = false\n[remote \"origin\"]\n\turl = git@github.com:Me/Tool.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n";
        assert!(config_has_remote(config, "github.com/me/tool"));
        assert!(config_has_remote(config, "GitHub.com/Me/Tool"));
        assert!(!config_has_remote(config, "gitlab.com/me/tool"));
        assert!(!config_has_remote(config, "github.com/me/tool2"));
        assert!(!config_has_remote(
            "[core]\n\turlx = git@github.com:Me/Tool\n",
            "github.com/me/tool"
        ));
        assert!(valid_repo_part("oxide-fox_2.0"));
        for bad in ["", ".", "..", "a/b", "a b", "é"] {
            assert!(!valid_repo_part(bad), "{bad}");
        }
    }

    #[test]
    fn a_clone_is_found_where_it_usually_is_or_renamed() {
        let home = std::env::temp_dir().join(format!("oxidefox-clones-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let clone = |dir: &Path, url: &str| {
            std::fs::create_dir_all(dir.join(".git")).unwrap();
            std::fs::write(
                dir.join(".git").join("config"),
                format!("[remote \"origin\"]\n\turl = {url}\n"),
            )
            .unwrap();
        };
        clone(
            &home.join("src").join("tool"),
            "https://github.com/me/tool.git",
        );
        clone(
            // `repos`: no other spelling of it in the list (Windows ignores case).
            &home.join("repos").join("work").join("renamed"),
            "git@gitlab.com:team/app.git",
        );
        // Same name, other owner: not a match.
        clone(
            &home.join("code").join("fork"),
            "https://github.com/other/fork",
        );
        std::fs::create_dir_all(home.join("node_modules").join("x")).unwrap();
        let roots = clone_roots(&home);
        assert_eq!(roots.last(), Some(&home));
        assert!(roots.contains(&home.join("src")) && !roots.contains(&home.join("ghq")));
        assert_eq!(
            find_clone(&roots, "github.com", "Me", "tool"),
            Some(home.join("src").join("tool"))
        );
        assert_eq!(
            find_clone(&roots, "gitlab.com", "team", "app"),
            Some(home.join("repos").join("work").join("renamed"))
        );
        assert_eq!(find_clone(&roots, "github.com", "me", "fork"), None);
        assert_eq!(find_clone(&roots, "github.com", "me", "none"), None);
        let _ = std::fs::remove_dir_all(&home);
    }
}
