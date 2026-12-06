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
use std::path::Path;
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
    if !dir.is_dir() {
        return Err("no such folder".into());
    }
    run_bounded(
        "git",
        &[
            "--no-optional-locks",
            "status",
            "--porcelain=v2",
            "--branch",
            "--untracked-files=normal",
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

#[cfg(test)]
// Tests change one setting at a time on top of the defaults, for readability.
#[allow(clippy::field_reassign_with_default)]
mod tests {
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
}
