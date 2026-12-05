//! `m11` — Raycast Command Bar: a zero-dependency, `<10 ms` `Cmd+K` fuzzy
//! command bar with an origin nuke, a loopback port scanner, and theme/DPR
//! toggles.
//!
//! The module is built from small, pure pieces so that each behavior can be
//! tested in isolation:
//!
//! * [`COMMANDS`] — the static command registry (24 entries with metadata).
//! * [`fuzzy_score`] and [`rank`] — the subsequence matcher and the ranking.
//! * [`BarState`] — the `Cmd+K` open/close and keyboard-navigation state
//!   machine.
//! * [`execute`] — deterministic command effects: the origin-nuke plan, the
//!   loopback port scan, the theme and DPR toggles, and slot dispatch.
//!
//! `execute_sample` wires these pieces together without touching the network,
//! a live daemon, or the wall clock. Match latency is reported from a
//! deterministic cost model, so the output is reproducible byte for byte.

use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::time::Duration;

use oxidefox_protocol::Json;

use super::impl_handler;

/// Upper bound for one match-and-render cycle, in milliseconds.
const BUDGET_MS: f64 = 10.0;

/// Modeled cost of one dynamic-programming cell, in nanoseconds. The figure
/// is deliberately pessimistic so the reported latency is an upper bound.
const NANOS_PER_CELL: u64 = 50;

/// Maximum number of ports a single scan may probe.
const MAX_SCAN_PORTS: usize = 1024;

/// Ports probed when the caller does not supply a list.
const DEFAULT_SCAN_PORTS: [u16; 11] = [
    3000, 3001, 4200, 5000, 5173, 5432, 6379, 8000, 8080, 8888, 9229,
];

/// Ports the deterministic fixture probe reports as open by default.
const FIXTURE_OPEN_PORTS: [u16; 3] = [3000, 5173, 9229];

/// Origin targeted by the origin nuke when the caller does not supply one.
const DEFAULT_ORIGIN: &str = "http://localhost:3000";

/// Storage buckets cleared by the origin nuke.
const NUKED_STORAGE: [&str; 6] = [
    "cookies",
    "localStorage",
    "sessionStorage",
    "indexedDB",
    "cacheStorage",
    "serviceWorkers",
];

/// Device-pixel-ratio steps cycled by the DPR toggle.
const DPR_STEPS: [f64; 3] = [1.0, 2.0, 3.0];

/// The Gecko preference that overrides the device pixel ratio.
const DPR_PREF: &str = "layout.css.devPixelsPerPx";

/// The Gecko preference that overrides `prefers-color-scheme` for content.
const THEME_PREF: &str = "layout.css.prefers-color-scheme.content-override";

/// What a command does when it is executed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    /// Clear all client-side state for one loopback origin.
    NukeOrigin,
    /// Probe a list of loopback ports.
    ScanPorts,
    /// Flip the content color scheme between dark and light.
    ToggleTheme,
    /// Cycle the device-pixel-ratio override.
    ToggleDpr,
    /// Dispatch `capability.execute` to another slot.
    Slot(&'static str),
    /// Run a built-in browser action.
    Browser(&'static str),
}

/// One entry in the command registry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Command {
    /// Stable, kebab-case identifier; this is the string the matcher scores.
    pub id: &'static str,
    /// Human-readable title rendered in the bar.
    pub title: &'static str,
    /// Grouping used by the renderer (`power`, `display`, `capability`, `browser`).
    pub category: &'static str,
    /// The effect produced on execution.
    pub action: Action,
}

const fn cmd(
    id: &'static str,
    title: &'static str,
    category: &'static str,
    action: Action,
) -> Command {
    Command {
        id,
        title,
        category,
        action,
    }
}

const fn slot(id: &'static str, title: &'static str, slot: &'static str) -> Command {
    cmd(id, title, "capability", Action::Slot(slot))
}

const fn browser(id: &'static str, title: &'static str, action: &'static str) -> Command {
    cmd(id, title, "browser", Action::Browser(action))
}

/// The command registry. Order matters: it is the tie-breaker for equal
/// scores and the display order for an empty query.
///
/// Kept as a one-row-per-command table for readability, so rustfmt is told
/// not to reflow it.
#[rustfmt::skip]
pub const COMMANDS: [Command; 24] = [
    cmd("nuke-origin", "Nuke Localhost Origin", "power", Action::NukeOrigin),
    cmd("scan-ports", "Scan Local Ports", "power", Action::ScanPorts),
    cmd("toggle-theme", "Toggle Theme", "display", Action::ToggleTheme),
    cmd("toggle-dpr", "Toggle Device Pixel Ratio", "display", Action::ToggleDpr),
    slot("steal-element", "Steal Element", "m01"),
    slot("extract-skill", "Extract Skill", "m02"),
    slot("pipe-console", "Pipe Console Errors", "m03"),
    slot("onion-skin", "Onion Skin Split", "m04"),
    slot("tweak-vibe", "Tweak Visual Vibe", "m05"),
    slot("sync-wall", "Responsive Sync Wall", "m06"),
    slot("shader-radar", "WebGL Shader Radar", "m07"),
    slot("network-to-code", "Network to Code", "m08"),
    slot("open-vault", "Open Prompt Vault", "m09"),
    slot("pilot-tabs", "Agent Tab Pilot", "m10"),
    slot("slop-xray", "Anti-Slop X-Ray", "m12"),
    slot("git-workspaces", "Git Repo Workspaces", "m13"),
    slot("test-armory", "Dev Test Armory", "m14"),
    slot("zen-mode", "Vertical Zen Mode", "m15"),
    browser("hard-reload", "Hard Reload (Bypass Cache)", "reload-bypass-cache"),
    browser("copy-url", "Copy Page URL", "copy-url"),
    browser("clear-console", "Clear Console", "clear-console"),
    browser("toggle-devtools", "Toggle DevTools", "toggle-devtools"),
    browser("screenshot", "Screenshot Viewport", "screenshot-viewport"),
    browser("open-settings", "Open Settings", "open-settings"),
];

// ---------------------------------------------------------------------------
// Fuzzy matching
// ---------------------------------------------------------------------------

/// The optimal alignment of a query against one candidate.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Scored {
    /// Total score; higher is better.
    pub score: u32,
    /// Character index in the candidate of each matched query character.
    pub positions: Vec<usize>,
}

/// Characters that separate words inside a command identifier.
fn is_separator(c: char) -> bool {
    matches!(c, '-' | '_' | ' ' | '.' | '/' | ':')
}

/// A query space matches any separator; every other character, including
/// punctuation, must match literally.
fn chars_match(q: char, c: char) -> bool {
    q == c || (q == ' ' && is_separator(c))
}

/// Lowercase a string into a vector of Unicode scalar values, accented
/// Latin letters folded to their base letter ("Écran" matches "ecran") one
/// for one, so match positions still line up with the original.
fn fold(text: &str) -> Vec<char> {
    text.chars()
        .flat_map(char::to_lowercase)
        .map(base_letter)
        .collect()
}

/// The base letter of an accented lowercase Latin letter (same table as
/// the UI module).
fn base_letter(c: char) -> char {
    match c {
        'à'..='å' => 'a',
        'ç' => 'c',
        'è'..='ë' => 'e',
        'ì'..='ï' => 'i',
        'ñ' => 'n',
        'ò'..='ö' | 'ø' => 'o',
        'ù'..='ü' => 'u',
        'ý' | 'ÿ' => 'y',
        _ => c,
    }
}

/// Score `query` as a case-insensitive subsequence of `candidate`.
///
/// Every matched character earns 1 point, plus 1 if it starts a word (index
/// 0 or right after a separator), plus 1 if it immediately follows the
/// previously matched character. The alignment maximizing the total is found
/// by dynamic programming, so a greedy early match never hides a better one.
/// Returns `None` when `query` is not a subsequence of `candidate`.
///
/// This is the convenience entry point for one-off scoring; [`rank`] folds
/// the query once and reuses it across the whole registry.
#[cfg_attr(not(test), allow(dead_code))]
pub fn fuzzy_score(query: &str, candidate: &str) -> Option<Scored> {
    score_folded(&fold(query), &fold(candidate))
}

fn score_folded(q: &[char], c: &[char]) -> Option<Scored> {
    if q.is_empty() {
        return Some(Scored {
            score: 0,
            positions: Vec::new(),
        });
    }
    if q.len() > c.len() {
        return None;
    }
    let n = c.len();
    // best[i * n + j]: best score for q[..=i] with q[i] matched at c[j].
    // from[i * n + j]: where q[i - 1] sits in that optimal alignment.
    let mut best: Vec<Option<u32>> = vec![None; q.len() * n];
    let mut from: Vec<usize> = vec![0; q.len() * n];
    for (i, &qc) in q.iter().enumerate() {
        // Best non-adjacent predecessor seen so far, as (score, position).
        let mut gap: Option<(u32, usize)> = None;
        for j in 0..n {
            if i > 0 && j >= 2 {
                if let Some(s) = best[(i - 1) * n + j - 2] {
                    if gap.map_or(true, |(g, _)| s > g) {
                        gap = Some((s, j - 2));
                    }
                }
            }
            if !chars_match(qc, c[j]) {
                continue;
            }
            let base = 1 + u32::from(j == 0 || is_separator(c[j - 1]));
            if i == 0 {
                best[j] = Some(base);
                continue;
            }
            let adjacent = if j >= 1 {
                best[(i - 1) * n + j - 1].map(|s| (s + 1, j - 1))
            } else {
                None
            };
            let pick = match (adjacent, gap) {
                (Some(a), Some(g)) => Some(if a.0 >= g.0 { a } else { g }),
                (a, g) => a.or(g),
            };
            if let Some((s, k)) = pick {
                best[i * n + j] = Some(base + s);
                from[i * n + j] = k;
            }
        }
    }
    let last = q.len() - 1;
    let mut end: Option<(u32, usize)> = None;
    for j in 0..n {
        if let Some(s) = best[last * n + j] {
            if end.map_or(true, |(e, _)| s > e) {
                end = Some((s, j));
            }
        }
    }
    let (score, mut j) = end?;
    let mut positions = vec![0; q.len()];
    for i in (0..q.len()).rev() {
        positions[i] = j;
        if i > 0 {
            j = from[i * n + j];
        }
    }
    Some(Scored { score, positions })
}

/// One ranked match, pointing back into the candidate list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ranked {
    /// Index of the candidate in the list passed to [`rank`].
    pub index: usize,
    /// Fuzzy score (0 for an empty query).
    pub score: u32,
    /// Matched character positions, for highlighting.
    pub positions: Vec<usize>,
}

/// The ranked matches plus the work performed, for telemetry.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RankOutcome {
    /// Matches sorted by descending score, ties broken by candidate order.
    pub matches: Vec<Ranked>,
    /// Number of dynamic-programming cells evaluated.
    pub cells: u64,
}

/// Rank `candidates` against `query`.
///
/// Leading and trailing whitespace in the query is ignored. An empty query
/// lists every candidate, unranked, in registry order.
pub fn rank(query: &str, candidates: &[&str]) -> RankOutcome {
    let q = fold(query.trim());
    let mut cells = 0u64;
    let mut matches = Vec::new();
    for (index, candidate) in candidates.iter().enumerate() {
        let c = fold(candidate);
        if !q.is_empty() && q.len() <= c.len() {
            cells += (q.len() * c.len()) as u64;
        }
        if let Some(scored) = score_folded(&q, &c) {
            matches.push(Ranked {
                index,
                score: scored.score,
                positions: scored.positions,
            });
        }
    }
    // `sort_by` is stable, but the explicit index comparison documents the
    // tie-break and keeps it independent of the input order of `matches`.
    matches.sort_by(|a, b| b.score.cmp(&a.score).then(a.index.cmp(&b.index)));
    RankOutcome { matches, cells }
}

/// Modeled match latency in milliseconds, rounded up to the microsecond.
pub fn modeled_latency_ms(cells: u64) -> f64 {
    let micros = (cells * NANOS_PER_CELL + 999) / 1000;
    micros as f64 / 1000.0
}

fn command_ids() -> Vec<&'static str> {
    COMMANDS.iter().map(|c| c.id).collect()
}

// ---------------------------------------------------------------------------
// Bar state machine
// ---------------------------------------------------------------------------

/// The result of feeding one key to [`BarState::press`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyOutcome {
    /// The key had no effect in the current state.
    Ignored,
    /// The visible state changed.
    Updated,
    /// The user confirmed the command at this registry index; the bar closed.
    Execute(usize),
}

/// Whether `key` is the open/close chord (`Cmd+K`, `Ctrl+K`, `Meta+K`, or
/// the platform-neutral `Mod+K`).
pub fn is_toggle_chord(key: &str) -> bool {
    let normalized: String = key
        .chars()
        .filter(|c| !c.is_whitespace())
        .flat_map(char::to_lowercase)
        .collect();
    matches!(normalized.as_str(), "cmd+k" | "ctrl+k" | "meta+k" | "mod+k")
}

/// The command bar's visible state.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct BarState {
    /// Whether the bar is visible.
    pub open: bool,
    /// The raw text typed by the user.
    pub query: String,
    /// Index into `matches` of the highlighted item.
    pub active: usize,
    /// The current ranked matches.
    pub matches: Vec<Ranked>,
    /// Cells evaluated by the most recent ranking.
    pub cells: u64,
}

impl BarState {
    /// A closed, empty bar.
    pub fn new() -> Self {
        Self::default()
    }

    fn refresh(&mut self) {
        let outcome = rank(&self.query, &command_ids());
        self.matches = outcome.matches;
        self.cells = outcome.cells;
        self.active = 0;
    }

    /// Show the bar with an empty query and the full command list.
    pub fn open(&mut self) {
        self.open = true;
        self.query.clear();
        self.refresh();
    }

    /// Hide the bar and reset its state.
    pub fn close(&mut self) {
        *self = Self::new();
    }

    /// Replace the query and re-rank. Ignored while the bar is closed.
    pub fn set_query(&mut self, query: &str) {
        if self.open {
            self.query = query.to_string();
            self.refresh();
        }
    }

    /// The highlighted match, if any.
    pub fn active_match(&self) -> Option<&Ranked> {
        self.matches.get(self.active)
    }

    /// Whether the bar should show its empty-state message.
    pub fn is_empty_state(&self) -> bool {
        self.open && self.matches.is_empty()
    }

    /// Feed one key, using DOM `KeyboardEvent.key` names for special keys.
    ///
    /// Arrow keys wrap around, `Home`/`End` jump to the ends, `Enter`
    /// confirms, `Escape` closes, `Backspace` deletes one character, and any
    /// other single-character key is appended to the query.
    pub fn press(&mut self, key: &str) -> KeyOutcome {
        if is_toggle_chord(key) {
            if self.open {
                self.close();
            } else {
                self.open();
            }
            return KeyOutcome::Updated;
        }
        if !self.open {
            return KeyOutcome::Ignored;
        }
        let len = self.matches.len();
        match key {
            "Escape" => self.close(),
            "ArrowDown" | "ArrowUp" | "Home" | "End" if len == 0 => return KeyOutcome::Ignored,
            "ArrowDown" => self.active = (self.active + 1) % len,
            "ArrowUp" => self.active = (self.active + len - 1) % len,
            "Home" => self.active = 0,
            "End" => self.active = len - 1,
            "Enter" => {
                return match self.active_match() {
                    Some(m) => {
                        let index = m.index;
                        self.close();
                        KeyOutcome::Execute(index)
                    }
                    None => KeyOutcome::Ignored,
                };
            }
            "Backspace" => {
                if self.query.pop().is_none() {
                    return KeyOutcome::Ignored;
                }
                self.refresh();
            }
            _ if key.chars().count() == 1 => {
                self.query.push_str(key);
                self.refresh();
            }
            _ => return KeyOutcome::Ignored,
        }
        KeyOutcome::Updated
    }
}

/// The empty-state message shown when nothing matches.
pub fn empty_state_message(query: &str) -> String {
    format!(
        "No commands match \"{}\". Try fewer characters, or press Escape to close.",
        query.trim()
    )
}

// ---------------------------------------------------------------------------
// Command effects
// ---------------------------------------------------------------------------

/// Whether `host` (already lowercased, IPv6 without brackets) is loopback.
fn is_loopback_host(host: &str) -> bool {
    if host == "localhost" || host.ends_with(".localhost") || host == "::1" {
        return true;
    }
    let octets: Vec<&str> = host.split('.').collect();
    octets.len() == 4 && octets[0] == "127" && octets.iter().all(|o| is_octet(o))
}

/// Whether `text` is a decimal IPv4 octet (`0`–`255`, at most three digits).
fn is_octet(text: &str) -> bool {
    let digits = !text.is_empty() && text.len() <= 3 && text.bytes().all(|b| b.is_ascii_digit());
    digits && text.parse::<u16>().map_or(false, |v| v <= 255)
}

/// Parse and normalize an `http(s)` origin, accepting only loopback hosts.
///
/// The result is `scheme://host[:port]` with the default port elided. Paths,
/// queries, and fragments are discarded; credentials are rejected.
pub fn parse_loopback_origin(input: &str) -> Result<String, String> {
    let trimmed = input.trim();
    let lower = trimmed.to_ascii_lowercase();
    let (scheme, rest, default_port) = if let Some(rest) = lower.strip_prefix("http://") {
        ("http", rest, 80)
    } else if let Some(rest) = lower.strip_prefix("https://") {
        ("https", rest, 443)
    } else {
        return Err(format!(
            "unsupported origin \"{trimmed}\": expected http:// or https://"
        ));
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.contains('@') {
        return Err("origins with credentials are rejected".to_string());
    }
    let (host, port) = if let Some(after) = authority.strip_prefix('[') {
        let close = after
            .find(']')
            .ok_or_else(|| format!("malformed IPv6 origin \"{trimmed}\""))?;
        let tail = &after[close + 1..];
        let port = match tail.strip_prefix(':') {
            Some(p) => Some(p),
            None if tail.is_empty() => None,
            None => return Err(format!("malformed IPv6 origin \"{trimmed}\"")),
        };
        (&after[..close], port)
    } else {
        match authority.rsplit_once(':') {
            Some((h, p)) => (h, Some(p)),
            None => (authority, None),
        }
    };
    if host.is_empty() {
        return Err(format!("origin \"{trimmed}\" has no host"));
    }
    let port = match port {
        None => None,
        Some(p) => {
            let valid = !p.is_empty() && p.len() <= 5 && p.bytes().all(|b| b.is_ascii_digit());
            match p.parse::<u32>() {
                Ok(v) if valid && (1..=65535).contains(&v) => Some(v),
                _ => return Err(format!("invalid port in origin \"{trimmed}\"")),
            }
        }
    };
    if !is_loopback_host(host) {
        return Err(format!(
            "refusing to nuke non-loopback origin \"{trimmed}\"; allowed hosts are \
             localhost, *.localhost, 127.0.0.0/8, and [::1]"
        ));
    }
    let display_host = if host.contains(':') {
        format!("[{host}]")
    } else {
        host.to_string()
    };
    Ok(match port {
        Some(p) if p != default_port => format!("{scheme}://{display_host}:{p}"),
        _ => format!("{scheme}://{display_host}"),
    })
}

/// Answers whether a loopback port accepts connections.
pub trait PortProbe {
    /// Whether `127.0.0.1:port` is accepting connections.
    fn is_open(&self, port: u16) -> bool;
}

/// A deterministic probe backed by a fixed set of open ports.
pub struct FixtureProbe {
    open: Vec<u16>,
}

impl FixtureProbe {
    /// A probe that reports exactly `open` as listening.
    pub fn new(open: Vec<u16>) -> Self {
        FixtureProbe { open }
    }
}

impl PortProbe for FixtureProbe {
    fn is_open(&self, port: u16) -> bool {
        self.open.contains(&port)
    }
}

/// A live probe that attempts a TCP connection to `127.0.0.1`. It never
/// leaves the loopback interface. `execute_sample` does not use it, so the
/// sample stays deterministic; it is reserved for live execution paths.
#[cfg_attr(not(test), allow(dead_code))]
pub struct LoopbackProbe {
    timeout: Duration,
}

#[cfg_attr(not(test), allow(dead_code))]
impl LoopbackProbe {
    /// A live probe with the given per-port connect timeout.
    pub fn new(timeout: Duration) -> Self {
        LoopbackProbe { timeout }
    }
}

impl PortProbe for LoopbackProbe {
    fn is_open(&self, port: u16) -> bool {
        let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
        TcpStream::connect_timeout(&addr, self.timeout).is_ok()
    }
}

/// A validated list of ports to probe.
#[derive(Debug, Clone, PartialEq)]
pub struct ScanPlan {
    /// Sorted, de-duplicated ports in `1..=65535`.
    pub ports: Vec<u16>,
    /// Requested values that were not valid port numbers.
    pub rejected: Vec<Json>,
    /// Whether the list was cut to [`MAX_SCAN_PORTS`].
    pub truncated: bool,
}

/// Split JSON values into valid ports and rejected values.
fn parse_ports(values: &[Json]) -> (Vec<u16>, Vec<Json>) {
    let mut ports = Vec::new();
    let mut rejected = Vec::new();
    for value in values {
        match value.as_number() {
            Some(n) if n.fract() == 0.0 && (1.0..=65535.0).contains(&n) => ports.push(n as u16),
            _ => rejected.push(value.clone()),
        }
    }
    (ports, rejected)
}

/// Validate a requested port list. Anything other than a JSON array falls
/// back to the default development ports.
pub fn plan_port_scan(requested: Option<&Json>) -> ScanPlan {
    let (mut ports, rejected) = match requested {
        Some(Json::Array(values)) => parse_ports(values),
        _ => (DEFAULT_SCAN_PORTS.to_vec(), Vec::new()),
    };
    ports.sort_unstable();
    ports.dedup();
    let truncated = ports.len() > MAX_SCAN_PORTS;
    ports.truncate(MAX_SCAN_PORTS);
    ScanPlan {
        ports,
        rejected,
        truncated,
    }
}

/// Run a scan plan against a probe and return the open ports in order.
pub fn scan_ports(plan: &ScanPlan, probe: &dyn PortProbe) -> Vec<u16> {
    plan.ports
        .iter()
        .copied()
        .filter(|&p| probe.is_open(p))
        .collect()
}

/// A best-effort label for a well-known development port.
pub fn service_label(port: u16) -> &'static str {
    match port {
        3000 => "Node / React dev server",
        3001 => "Node dev server (alternate)",
        3306 => "MySQL",
        4200 => "Angular CLI",
        5000 => "Flask / generic dev server",
        5173 => "Vite",
        5432 => "PostgreSQL",
        6379 => "Redis",
        8000 => "Django / Python HTTP",
        8080 => "HTTP alternate",
        8888 => "Jupyter",
        9229 => "Node.js inspector",
        27017 => "MongoDB",
        _ => "unknown",
    }
}

/// Toggle the effective color scheme. Returns `(from, to)` with `from`
/// normalized. `system` is treated as light, the CSS initial value of
/// `prefers-color-scheme`, so toggling it yields dark.
pub fn next_theme(current: &str) -> Result<(&'static str, &'static str), String> {
    match current.trim().to_ascii_lowercase().as_str() {
        "dark" => Ok(("dark", "light")),
        "light" => Ok(("light", "dark")),
        "system" => Ok(("system", "dark")),
        other => Err(format!(
            "unknown theme \"{other}\": expected dark, light, or system"
        )),
    }
}

/// Cycle the device pixel ratio through [`DPR_STEPS`]: the next step above
/// `current`, wrapping back to the first. Off-step values snap upward.
pub fn next_dpr(current: f64) -> Result<f64, String> {
    if !current.is_finite() || current <= 0.0 {
        return Err("dpr must be a positive, finite number".to_string());
    }
    Ok(DPR_STEPS
        .iter()
        .copied()
        .find(|&step| step > current + 1e-9)
        .unwrap_or(DPR_STEPS[0]))
}

fn str_param<'a>(params: &'a Json, key: &str) -> Option<&'a str> {
    params
        .get(key)
        .and_then(Json::as_string)
        .map(String::as_str)
}

fn port_array(ports: &[u16]) -> Json {
    Json::Array(ports.iter().map(|&p| Json::Number(f64::from(p))).collect())
}

fn outcome(command: &Command, result: Result<Vec<(&str, Json)>, String>) -> Json {
    let mut pairs = vec![("command", Json::String(command.id.into()))];
    match result {
        Ok(fields) => {
            pairs.push(("ok", Json::Bool(true)));
            pairs.extend(fields);
        }
        Err(message) => {
            pairs.push(("ok", Json::Bool(false)));
            pairs.push(("error", Json::String(message)));
        }
    }
    Json::obj(pairs)
}

/// Execute `command` deterministically, reading optional context from
/// `params`: `origin` (nuke), `ports` and `open` (port scan), `theme`, and
/// `dpr`. The port scan always uses a [`FixtureProbe`].
pub fn execute(command: &Command, params: &Json) -> Json {
    let result = match command.action {
        Action::NukeOrigin => {
            let origin = str_param(params, "origin").unwrap_or(DEFAULT_ORIGIN);
            parse_loopback_origin(origin).map(|origin| {
                let cleared = NUKED_STORAGE
                    .iter()
                    .map(|s| Json::String((*s).into()))
                    .collect();
                let blast_radius = format!(
                    "Clears client-side state for {origin} only. Other origins, \
                     history, bookmarks, and saved passwords are untouched."
                );
                vec![
                    ("origin", Json::String(origin)),
                    ("cleared", Json::Array(cleared)),
                    ("blast_radius", Json::String(blast_radius)),
                ]
            })
        }
        Action::ScanPorts => {
            let plan = plan_port_scan(params.get("ports"));
            let fixture = match params.get("open") {
                Some(Json::Array(values)) => parse_ports(values).0,
                _ => FIXTURE_OPEN_PORTS.to_vec(),
            };
            let open = scan_ports(&plan, &FixtureProbe::new(fixture));
            let services = open
                .iter()
                .map(|&p| {
                    Json::obj(vec![
                        ("port", Json::Number(f64::from(p))),
                        ("service", Json::String(service_label(p).into())),
                    ])
                })
                .collect();
            Ok(vec![
                ("host", Json::String("127.0.0.1".into())),
                ("scanned", port_array(&plan.ports)),
                ("open", Json::Array(services)),
                (
                    "closed",
                    Json::Number((plan.ports.len() - open.len()) as f64),
                ),
                ("rejected", Json::Array(plan.rejected)),
                ("truncated", Json::Bool(plan.truncated)),
            ])
        }
        Action::ToggleTheme => {
            next_theme(str_param(params, "theme").unwrap_or("dark")).map(|(from, to)| {
                let value = if to == "dark" { 0.0 } else { 1.0 };
                vec![
                    ("from", Json::String(from.into())),
                    ("to", Json::String(to.into())),
                    ("pref", Json::String(THEME_PREF.into())),
                    ("value", Json::Number(value)),
                ]
            })
        }
        Action::ToggleDpr => {
            let current = match params.get("dpr") {
                None => Ok(1.0),
                Some(v) => v
                    .as_number()
                    .ok_or_else(|| "dpr must be a number".to_string()),
            };
            current.and_then(|from| {
                next_dpr(from).map(|to| {
                    vec![
                        ("from", Json::Number(from)),
                        ("to", Json::Number(to)),
                        ("pref", Json::String(DPR_PREF.into())),
                        ("value", Json::String(format!("{to:.1}"))),
                    ]
                })
            })
        }
        Action::Slot(slot) => Ok(vec![
            ("kind", Json::String("slot".into())),
            ("target", Json::String(slot.into())),
            ("dispatch", Json::String("capability.execute".into())),
        ]),
        Action::Browser(action) => Ok(vec![
            ("kind", Json::String("browser".into())),
            ("target", Json::String(action.into())),
        ]),
    };
    outcome(command, result)
}

// ---------------------------------------------------------------------------
// Sample
// ---------------------------------------------------------------------------

fn matches_json(matches: &[Ranked]) -> Json {
    Json::Array(
        matches
            .iter()
            .map(|m| {
                let command = &COMMANDS[m.index];
                Json::obj(vec![
                    ("command", Json::String(command.id.into())),
                    ("title", Json::String(command.title.into())),
                    ("category", Json::String(command.category.into())),
                    ("score", Json::Number(f64::from(m.score))),
                    (
                        "positions",
                        Json::Array(
                            m.positions
                                .iter()
                                .map(|&p| Json::Number(p as f64))
                                .collect(),
                        ),
                    ),
                ])
            })
            .collect(),
    )
}

/// Open the bar, type `query`, replay `keys`, and report the visible state.
///
/// When a key executes a command, the reported view is the one the user saw
/// when confirming it, and `executed` carries the command's effect.
fn run_sample(params: &Json) -> Json {
    let mut bar = BarState::new();
    bar.press("Cmd+K");
    bar.set_query(str_param(params, "query").unwrap_or(""));

    let mut view = bar.clone();
    let mut executed = Json::Null;
    if let Some(Json::Array(keys)) = params.get("keys") {
        for key in keys.iter().filter_map(Json::as_string) {
            let before = bar.clone();
            if let KeyOutcome::Execute(index) = bar.press(key) {
                view = before;
                executed = execute(&COMMANDS[index], params);
            } else {
                view = bar.clone();
            }
        }
    }

    let latency_ms = modeled_latency_ms(view.cells);
    let empty_state = if view.is_empty_state() {
        Json::String(empty_state_message(&view.query))
    } else {
        Json::Null
    };
    let active = view.active_match();
    Json::obj(vec![
        ("latency_ms", Json::Number(latency_ms)),
        ("commands", Json::Number(COMMANDS.len() as f64)),
        ("fuzzy", Json::Bool(true)),
        ("query", Json::String(view.query.clone())),
        ("open", Json::Bool(view.open)),
        ("matched", matches_json(&view.matches)),
        ("empty_state", empty_state),
        (
            "active",
            active.map_or(Json::Null, |_| Json::Number(view.active as f64)),
        ),
        (
            "active_command",
            active.map_or(Json::Null, |m| Json::String(COMMANDS[m.index].id.into())),
        ),
        ("executed", executed),
        (
            "telemetry",
            Json::obj(vec![
                ("cells", Json::Number(view.cells as f64)),
                ("latency_ms", Json::Number(latency_ms)),
                ("budget_ms", Json::Number(BUDGET_MS)),
                ("within_budget", Json::Bool(latency_ms < BUDGET_MS)),
                ("model", Json::String("50 ns per DP cell".into())),
            ]),
        ),
    ])
}

/// The `m11` capability handler.
pub struct RaycastCommandBar;

impl_handler!(
    RaycastCommandBar,
    id = "m11",
    name = "Raycast Command Bar",
    summary =
        "A zero-dependency Cmd+K fuzzy command bar with origin nuke, port scanner, and toggles.",
    shortcut = "Cmd+K",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m11_raycast_command_bar.rs",
        "browser-ui/src/capabilities/m11-raycast-command-bar/index.mjs",
        "docs/specs/m11.md",
    ],
    sample = |params: &Json| run_sample(params)
);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accents_are_ignored_and_positions_line_up() {
        assert!(fuzzy_score("ZÉN", "zen-mode").is_some());
        assert!(fuzzy_score("ecran", "Écran").is_some());
        let scored = fuzzy_score("é", "café").unwrap();
        assert_eq!(scored.positions, vec![3]);
    }
    use crate::CapabilityHandler;
    use std::net::TcpListener;

    fn params(text: &str) -> Json {
        Json::parse(text).expect("valid test JSON")
    }

    fn ranked_ids(query: &str) -> Vec<&'static str> {
        rank(query, &command_ids())
            .matches
            .iter()
            .map(|m| COMMANDS[m.index].id)
            .collect()
    }

    fn command(id: &str) -> &'static Command {
        COMMANDS.iter().find(|c| c.id == id).expect("known command")
    }

    // --- Handler contract -------------------------------------------------

    #[test]
    fn reports_slot_identity() {
        let cap = RaycastCommandBar;
        assert_eq!(cap.id(), "m11");
        assert_eq!(cap.keyboard_shortcut(), "Cmd+K");
        assert_eq!(cap.ping().get("ok").and_then(Json::as_bool), Some(true));
    }

    #[test]
    fn describe_lists_target_files() {
        let cap = RaycastCommandBar;
        assert!(cap.target_files().iter().any(|f| f.contains("m11")));
        let described = cap.describe();
        assert_eq!(described["keyboard_shortcut"], Json::String("Cmd+K".into()));
    }

    #[test]
    fn sample_latency_is_under_10ms() {
        let cap = RaycastCommandBar;
        let out = cap.execute_sample(&Json::Null);
        let ms = out.get("latency_ms").unwrap().as_number().unwrap();
        assert!(ms < 10.0);
        assert_eq!(out["telemetry"]["within_budget"], Json::Bool(true));
    }

    #[test]
    fn sample_is_deterministic() {
        let cap = RaycastCommandBar;
        let p = params(r#"{"query":"tog","keys":["ArrowDown","Enter"]}"#);
        assert_eq!(
            cap.execute_sample(&p).to_string(),
            cap.execute_sample(&p).to_string()
        );
    }

    #[test]
    fn sample_matches_the_spec_contract() {
        let out = RaycastCommandBar.execute_sample(&params(r#"{"id":"m11","query":"nuk"}"#));
        assert_eq!(out["commands"], Json::Number(24.0));
        assert_eq!(out["fuzzy"], Json::Bool(true));
        assert_eq!(out["query"], Json::String("nuk".into()));
        let Json::Array(matched) = &out["matched"] else {
            panic!("matched must be an array");
        };
        assert_eq!(matched.len(), 1);
        assert_eq!(matched[0]["command"], Json::String("nuke-origin".into()));
        assert_eq!(matched[0]["score"], Json::Number(6.0));
        assert_eq!(out["empty_state"], Json::Null);
        assert_eq!(out["executed"], Json::Null);
    }

    #[test]
    fn sample_with_empty_query_lists_every_command_unranked() {
        let out = RaycastCommandBar.execute_sample(&Json::Null);
        let Json::Array(matched) = &out["matched"] else {
            panic!("matched must be an array");
        };
        assert_eq!(matched.len(), COMMANDS.len());
        for (entry, command) in matched.iter().zip(COMMANDS.iter()) {
            assert_eq!(entry["command"], Json::String(command.id.into()));
            assert_eq!(entry["score"], Json::Number(0.0));
        }
        assert_eq!(out["telemetry"]["cells"], Json::Number(0.0));
    }

    #[test]
    fn sample_reports_an_empty_state() {
        let out = RaycastCommandBar.execute_sample(&params(r#"{"query":"qqqq"}"#));
        assert_eq!(out["matched"], Json::Array(vec![]));
        assert_eq!(out["active"], Json::Null);
        let message = out["empty_state"].as_string().expect("empty-state message");
        assert!(message.contains("\"qqqq\""));
    }

    #[test]
    fn sample_executes_via_keyboard() {
        let out = RaycastCommandBar.execute_sample(&params(
            r#"{"query":"toggle","keys":["ArrowDown","Enter"],"dpr":2}"#,
        ));
        assert_eq!(out["active_command"], Json::String("toggle-dpr".into()));
        let executed = &out["executed"];
        assert_eq!(executed["command"], Json::String("toggle-dpr".into()));
        assert_eq!(executed["to"], Json::Number(3.0));
        assert_eq!(executed["value"], Json::String("3.0".into()));
    }

    // --- Registry -----------------------------------------------------------

    #[test]
    fn registry_has_24_unique_well_formed_commands() {
        assert_eq!(COMMANDS.len(), 24);
        for (i, a) in COMMANDS.iter().enumerate() {
            assert!(!a.title.is_empty());
            assert!(a.id.bytes().all(|b| b.is_ascii_lowercase() || b == b'-'));
            assert!(COMMANDS[i + 1..].iter().all(|b| b.id != a.id), "{}", a.id);
        }
        for id in ["nuke-origin", "scan-ports", "toggle-theme", "toggle-dpr"] {
            assert!(matches!(command(id).category, "power" | "display"), "{id}");
        }
    }

    // --- Fuzzy matching -----------------------------------------------------

    #[test]
    fn scores_word_starts_and_consecutive_runs() {
        let scored = fuzzy_score("nuk", "nuke-origin").unwrap();
        assert_eq!(scored.score, 6);
        assert_eq!(scored.positions, vec![0, 1, 2]);
    }

    #[test]
    fn rejects_non_subsequences() {
        assert_eq!(fuzzy_score("kun", "nuke-origin"), None);
        assert_eq!(fuzzy_score("nuke-origin-x", "nuke-origin"), None);
    }

    #[test]
    fn empty_query_matches_with_zero_score() {
        let scored = fuzzy_score("", "zen-mode").unwrap();
        assert_eq!(scored.score, 0);
        assert!(scored.positions.is_empty());
    }

    #[test]
    fn matching_is_case_insensitive() {
        assert_eq!(
            fuzzy_score("ZEN", "zen-mode"),
            fuzzy_score("zen", "zen-mode")
        );
        assert_eq!(
            fuzzy_score("zen", "ZEN-MODE"),
            fuzzy_score("zen", "zen-mode")
        );
        assert_eq!(ranked_ids("NuKe"), vec!["nuke-origin"]);
    }

    #[test]
    fn finds_the_optimal_alignment_rather_than_the_greedy_one() {
        // A greedy matcher would take the `o` in "mode" and the final `m`,
        // scoring 2. The optimal alignment uses the word-start run "om".
        let scored = fuzzy_score("om", "zen-mode-om").unwrap();
        assert_eq!(scored.positions, vec![9, 10]);
        assert_eq!(scored.score, 4);
        let scored = fuzzy_score("tt", "toggle-theme").unwrap();
        assert_eq!(scored.positions, vec![0, 7]);
        assert_eq!(scored.score, 4);
    }

    #[test]
    fn special_characters_are_literal_tokens() {
        assert!(fuzzy_score("e-o", "nuke-origin").is_some());
        assert_eq!(fuzzy_score("e_o", "nuke-origin"), None);
        assert_eq!(fuzzy_score(".*", "nuke-origin"), None);
        assert_eq!(ranked_ids("(x)"), Vec::<&str>::new());
    }

    #[test]
    fn a_query_space_matches_any_separator() {
        assert_eq!(ranked_ids("toggle theme"), vec!["toggle-theme"]);
        assert_eq!(ranked_ids("  nuk  "), vec!["nuke-origin"]);
    }

    #[test]
    fn handles_unicode_without_panicking() {
        assert_eq!(fuzzy_score("ж", "nuke-origin"), None);
        // Accents fold to the base letter: "ü" finds the "u" of "nuke".
        assert!(fuzzy_score("ü", "nuke-origin").is_some());
        assert!(fuzzy_score("É", "café-é").is_some());
    }

    // --- Ranking ------------------------------------------------------------

    #[test]
    fn ranks_by_descending_score() {
        let ids = ranked_ids("tt");
        assert_eq!(ids[0], "toggle-theme");
        let outcome = rank("tt", &command_ids());
        for pair in outcome.matches.windows(2) {
            assert!(pair[0].score >= pair[1].score);
        }
    }

    #[test]
    fn breaks_ties_by_registry_order() {
        let ids = ranked_ids("toggle");
        assert_eq!(ids, vec!["toggle-theme", "toggle-dpr", "toggle-devtools"]);
        let outcome = rank("ab", &["xaxb", "yayb"]);
        assert_eq!(outcome.matches[0].score, outcome.matches[1].score);
        assert_eq!(outcome.matches[0].index, 0);
    }

    #[test]
    fn counts_cells_for_telemetry() {
        let outcome = rank("ab", &["abc", "a", "xyzw"]);
        // "a" is shorter than the query and is skipped without DP work.
        assert_eq!(outcome.cells, 2 * 3 + 2 * 4);
        assert_eq!(rank("", &["abc"]).cells, 0);
    }

    #[test]
    fn modeled_latency_rounds_up_to_the_microsecond() {
        assert_eq!(modeled_latency_ms(0), 0.0);
        assert_eq!(modeled_latency_ms(1), 0.001);
        assert_eq!(modeled_latency_ms(20), 0.001);
        assert_eq!(modeled_latency_ms(21), 0.002);
        let worst = rank("aaaaaaaaaaaaaaa", &command_ids());
        assert!(modeled_latency_ms(worst.cells) < BUDGET_MS);
    }

    #[test]
    fn long_queries_are_rejected_cheaply() {
        let huge = "a".repeat(100_000);
        let outcome = rank(&huge, &command_ids());
        assert!(outcome.matches.is_empty());
        assert_eq!(outcome.cells, 0);
    }

    // --- Open/close and keyboard navigation --------------------------------

    #[test]
    fn toggle_chord_opens_and_closes() {
        let mut bar = BarState::new();
        assert!(!bar.open);
        assert_eq!(bar.press("Cmd+K"), KeyOutcome::Updated);
        assert!(bar.open);
        assert_eq!(bar.matches.len(), 24);
        assert_eq!(bar.press("ctrl + k"), KeyOutcome::Updated);
        assert!(!bar.open);
        for chord in ["Meta+K", "Mod+k", "CTRL+K"] {
            assert!(is_toggle_chord(chord), "{chord}");
        }
        for chord in ["K", "Alt+K", "Cmd+J", "Cmd+Shift+K"] {
            assert!(!is_toggle_chord(chord), "{chord}");
        }
    }

    #[test]
    fn keys_are_ignored_while_closed() {
        let mut bar = BarState::new();
        for key in ["a", "ArrowDown", "Enter", "Escape"] {
            assert_eq!(bar.press(key), KeyOutcome::Ignored);
        }
        bar.set_query("nuk");
        assert!(bar.query.is_empty());
    }

    #[test]
    fn typing_filters_and_resets_the_active_item() {
        let mut bar = BarState::new();
        bar.open();
        bar.press("ArrowDown");
        assert_eq!(bar.active, 1);
        for key in ["z", "e", "n"] {
            bar.press(key);
        }
        assert_eq!(bar.query, "zen");
        assert_eq!(bar.active, 0);
        assert_eq!(COMMANDS[bar.active_match().unwrap().index].id, "zen-mode");
        assert_eq!(bar.press("Backspace"), KeyOutcome::Updated);
        assert_eq!(bar.query, "ze");
    }

    #[test]
    fn arrow_keys_wrap_and_home_end_jump() {
        let mut bar = BarState::new();
        bar.open();
        bar.set_query("toggle");
        assert_eq!(bar.matches.len(), 3);
        bar.press("ArrowUp");
        assert_eq!(bar.active, 2);
        bar.press("ArrowDown");
        assert_eq!(bar.active, 0);
        bar.press("End");
        assert_eq!(bar.active, 2);
        bar.press("Home");
        assert_eq!(bar.active, 0);
        assert_eq!(bar.press("Tab"), KeyOutcome::Ignored);
    }

    #[test]
    fn navigation_and_enter_are_safe_on_an_empty_list() {
        let mut bar = BarState::new();
        bar.open();
        bar.set_query("qqqq");
        assert!(bar.is_empty_state());
        assert_eq!(bar.press("ArrowDown"), KeyOutcome::Ignored);
        assert_eq!(bar.press("End"), KeyOutcome::Ignored);
        assert_eq!(bar.press("Enter"), KeyOutcome::Ignored);
        assert!(bar.open);
    }

    #[test]
    fn enter_executes_and_escape_closes() {
        let mut bar = BarState::new();
        bar.open();
        bar.set_query("scan");
        assert_eq!(bar.press("Enter"), KeyOutcome::Execute(1));
        assert!(!bar.open);
        bar.open();
        bar.set_query("zen");
        assert_eq!(bar.press("Escape"), KeyOutcome::Updated);
        assert!(!bar.open);
        assert!(bar.query.is_empty());
    }

    // --- Origin nuke --------------------------------------------------------

    #[test]
    fn normalizes_loopback_origins() {
        let cases = [
            ("http://localhost:3000", "http://localhost:3000"),
            ("HTTP://LocalHost:3000/path?q#f", "http://localhost:3000"),
            ("http://localhost:80", "http://localhost"),
            ("https://app.localhost:443", "https://app.localhost"),
            ("http://127.0.0.1:8080", "http://127.0.0.1:8080"),
            ("http://127.10.0.254", "http://127.10.0.254"),
            ("http://[::1]:5173", "http://[::1]:5173"),
            ("  https://[::1]  ", "https://[::1]"),
        ];
        for (input, expected) in cases {
            assert_eq!(
                parse_loopback_origin(input).as_deref(),
                Ok(expected),
                "{input}"
            );
        }
    }

    #[test]
    fn refuses_non_loopback_or_malformed_origins() {
        for input in [
            "https://example.com",
            "http://localhost.evil.com",
            "http://128.0.0.1",
            "http://127.0.0.256",
            "http://127.0.0",
            "http://[::2]",
            "http://user@localhost",
            "ftp://localhost",
            "localhost:3000",
            "http://",
            "http://localhost:0",
            "http://localhost:65536",
            "http://localhost:30a0",
            "http://[::1",
            "http://[::1]x",
        ] {
            assert!(parse_loopback_origin(input).is_err(), "{input}");
        }
    }

    #[test]
    fn nuke_reports_its_blast_radius() {
        let out = execute(command("nuke-origin"), &Json::Null);
        assert_eq!(out["ok"], Json::Bool(true));
        assert_eq!(out["origin"], Json::String(DEFAULT_ORIGIN.into()));
        let Json::Array(cleared) = &out["cleared"] else {
            panic!("cleared must be an array");
        };
        assert_eq!(cleared.len(), NUKED_STORAGE.len());
        assert!(out["blast_radius"].as_string().unwrap().contains("only"));

        let hostile = params(r#"{"origin":"https://example.com"}"#);
        let refused = execute(command("nuke-origin"), &hostile);
        assert_eq!(refused["ok"], Json::Bool(false));
        assert!(refused["error"]
            .as_string()
            .unwrap()
            .contains("non-loopback"));
    }

    // --- Port scanner -------------------------------------------------------

    #[test]
    fn plans_scans_with_validation_dedup_and_defaults() {
        let plan = plan_port_scan(None);
        assert_eq!(plan.ports, DEFAULT_SCAN_PORTS.to_vec());

        let requested = params(r#"[8080, 3000, 3000, 0, 70000, 1.5, "x", 65535]"#);
        let plan = plan_port_scan(Some(&requested));
        assert_eq!(plan.ports, vec![3000, 8080, 65535]);
        assert_eq!(plan.rejected.len(), 4);
        assert!(!plan.truncated);

        let many = Json::Array((1..=2000).map(|p| Json::Number(f64::from(p))).collect());
        let plan = plan_port_scan(Some(&many));
        assert_eq!(plan.ports.len(), MAX_SCAN_PORTS);
        assert!(plan.truncated);
    }

    #[test]
    fn scans_against_the_fixture_probe() {
        let out = execute(command("scan-ports"), &Json::Null);
        assert_eq!(out["host"], Json::String("127.0.0.1".into()));
        let Json::Array(open) = &out["open"] else {
            panic!("open must be an array");
        };
        let ports: Vec<f64> = open
            .iter()
            .map(|o| o["port"].as_number().unwrap())
            .collect();
        assert_eq!(ports, vec![3000.0, 5173.0, 9229.0]);
        assert_eq!(open[1]["service"], Json::String("Vite".into()));
        assert_eq!(out["closed"], Json::Number(8.0));

        let custom = execute(
            command("scan-ports"),
            &params(r#"{"ports":[1,2,3],"open":[2,99]}"#),
        );
        assert_eq!(custom["closed"], Json::Number(2.0));
        assert_eq!(
            custom["open"].to_string(),
            r#"[{"port":2,"service":"unknown"}]"#
        );
    }

    #[test]
    fn loopback_probe_detects_a_listening_port() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).expect("bind loopback");
        let port = listener.local_addr().unwrap().port();
        let probe = LoopbackProbe::new(Duration::from_millis(250));
        let plan = ScanPlan {
            ports: vec![port],
            rejected: Vec::new(),
            truncated: false,
        };
        assert_eq!(scan_ports(&plan, &probe), vec![port]);
    }

    // --- Theme and DPR toggles ----------------------------------------------

    #[test]
    fn theme_toggle_flips_and_validates() {
        assert_eq!(next_theme("dark"), Ok(("dark", "light")));
        assert_eq!(next_theme(" LIGHT "), Ok(("light", "dark")));
        assert_eq!(next_theme("system"), Ok(("system", "dark")));
        assert!(next_theme("sepia").is_err());

        let out = execute(command("toggle-theme"), &Json::Null);
        assert_eq!(out["to"], Json::String("light".into()));
        assert_eq!(out["value"], Json::Number(1.0));
        assert_eq!(out["pref"], Json::String(THEME_PREF.into()));
    }

    #[test]
    fn dpr_toggle_cycles_snaps_and_validates() {
        assert_eq!(next_dpr(1.0), Ok(2.0));
        assert_eq!(next_dpr(2.0), Ok(3.0));
        assert_eq!(next_dpr(3.0), Ok(1.0));
        assert_eq!(next_dpr(1.5), Ok(2.0));
        assert_eq!(next_dpr(4.0), Ok(1.0));
        assert!(next_dpr(0.0).is_err());
        assert!(next_dpr(-1.0).is_err());
        assert!(next_dpr(f64::NAN).is_err());

        let out = execute(command("toggle-dpr"), &Json::Null);
        assert_eq!(out["value"], Json::String("2.0".into()));
        let bad = execute(command("toggle-dpr"), &params(r#"{"dpr":"two"}"#));
        assert_eq!(bad["ok"], Json::Bool(false));
    }

    #[test]
    fn slot_and_browser_commands_dispatch() {
        let out = execute(command("open-vault"), &Json::Null);
        assert_eq!(out["kind"], Json::String("slot".into()));
        assert_eq!(out["target"], Json::String("m09".into()));
        let out = execute(command("hard-reload"), &Json::Null);
        assert_eq!(out["kind"], Json::String("browser".into()));
        assert_eq!(out["target"], Json::String("reload-bypass-cache".into()));
    }
}
