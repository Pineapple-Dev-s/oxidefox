//! The daemon's JSON-RPC server.
//!
//! One loopback TCP port speaks three framings of the same JSON-RPC 2.0
//! contract, selected by sniffing the first line of each connection:
//!
//! - **Line-oriented TCP** — one JSON document per line, both ways. Used by
//!   the CLI, agents, and scripts (`nc 127.0.0.1 9477`).
//! - **WebSocket** — `GET` + `Upgrade: websocket`; one JSON document per text
//!   message. Used by the HUD WebExtension, which cannot open raw sockets.
//! - **HTTP** — `GET /health` for liveness probes and `POST /rpc` with a JSON
//!   body for one-shot calls.
//!
//! Browser-originated traffic is guarded in [`crate::ws::check_upgrade`]:
//! only loopback `Host`s and extension (or explicitly allowed) `Origin`s are
//! served. Connections are handled on their own threads, std only.

use std::cell::Cell;
use std::collections::BTreeMap;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Instant;

use oxidefox_protocol::{Json, RpcRequest, RpcResponse};

use crate::capabilities::m03_console_error_pipe as m03;
use crate::capabilities::m09_skills_prompt_vault as m09;
use crate::params::Args;
use crate::ws::{self, Message, UpgradeError};
use crate::{CapabilityRegistry, DaemonState};

/// Error codes (JSON-RPC 2.0 subset).
pub const ERR_PARSE_ERROR: i64 = -32700;
pub const ERR_METHOD_NOT_FOUND: i64 = -32601;
pub const ERR_INVALID_PARAMS: i64 = -32602;
/// The daemon is stopping ([`Server::drain`]) and takes no new request.
pub const ERR_SHUTTING_DOWN: i64 = -32000;
/// A non-browser client did not present the client token
/// ([`Server::with_client_token`]).
pub const ERR_UNAUTHORIZED: i64 = -32001;

/// The default daemon port (`oxidefox serve`, the HUD, and the launcher).
pub const DEFAULT_PORT: u16 = 9477;

/// Most header lines accepted in one HTTP request head.
const MAX_HEADER_LINES: usize = 64;

/// Longest HTTP request or header line accepted, in bytes.
const MAX_HEADER_LINE: usize = 8 * 1024;

/// How long a new connection may take to send its first line and headers
/// (an idle half-open socket must not hold a thread forever).
const HANDSHAKE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10);

/// A line-protocol (TCP) connection that sends nothing for this long is
/// closed, so a dead peer (a laptop that slept, a killed agent) never holds
/// a thread forever. WebSockets use pings instead ([`PING_EVERY`]).
pub const IDLE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10 * 60);

/// A WebSocket that sends nothing for this long gets a ping; browsers
/// answer by themselves, so a live HUD stays connected even when idle.
pub const PING_EVERY: std::time::Duration = std::time::Duration::from_secs(30);

/// Pings in a row a WebSocket peer may leave unanswered before it is
/// considered dead (a laptop that slept, a killed tab) and closed.
pub const MAX_UNANSWERED_PINGS: u32 = 2;

/// Requests one connection may send per second before it is slowed down.
/// Far above what the HUD or an agent needs; a runaway loop gets
/// back-pressure instead of starving the other clients.
pub const MAX_REQUESTS_PER_SEC: u32 = 1000;

/// Per-connection request pacing (see [`MAX_REQUESTS_PER_SEC`]).
#[derive(Debug)]
pub struct Pacer {
    window: Instant,
    count: u32,
    limit: u32,
}

impl Pacer {
    /// A pacer allowing `limit` requests per second.
    pub fn new(limit: u32) -> Self {
        Pacer::starting_at(limit, Instant::now())
    }

    /// [`Pacer::new`] with its first window starting at `now`.
    pub fn starting_at(limit: u32, now: Instant) -> Self {
        Pacer {
            window: now,
            count: 0,
            limit: limit.max(1),
        }
    }

    /// Count one request at `now`; returns how long to wait before
    /// serving it (zero while under the limit).
    pub fn delay(&mut self, now: Instant) -> std::time::Duration {
        let second = std::time::Duration::from_secs(1);
        if now.duration_since(self.window) >= second {
            self.window = now;
            self.count = 0;
        }
        self.count += 1;
        if self.count <= self.limit {
            std::time::Duration::ZERO
        } else {
            // Wait for the next window, which then counts this request.
            let wait = second.saturating_sub(now.duration_since(self.window));
            self.window += second;
            self.count = 1;
            wait
        }
    }

    /// [`Pacer::delay`] and sleep for it.
    fn pace(&mut self) {
        let wait = self.delay(Instant::now());
        if !wait.is_zero() {
            thread::sleep(wait);
        }
    }
}

/// `read_line` that refuses lines longer than `limit` bytes instead of
/// buffering whatever the peer sends (a newline-free stream would otherwise
/// grow without bound).
fn read_line_limited<R: BufRead>(
    reader: &mut R,
    buf: &mut String,
    limit: usize,
) -> io::Result<usize> {
    let n = reader.by_ref().take(limit as u64 + 1).read_line(buf)?;
    if n > limit {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("line longer than {limit} bytes"),
        ));
    }
    Ok(n)
}

/// Static server configuration.
#[derive(Debug, Clone, PartialEq)]
pub struct ServerConfig {
    /// The port the server reports in `health.status`.
    pub port: u16,
    /// Extra browser origins (besides extensions) allowed to connect, e.g.
    /// `http://localhost:8000` for a local dashboard. Empty by default.
    pub allowed_origins: Vec<String>,
}

impl Default for ServerConfig {
    fn default() -> Self {
        ServerConfig {
            port: DEFAULT_PORT,
            allowed_origins: Vec::new(),
        }
    }
}

thread_local! {
    // Whether the request this thread is serving comes from the HUD (an
    // allowed extension page) rather than an outside program (a script, an
    // agent, any client holding the token). One thread serves one
    // connection, so the flag is set once per connection.
    static FROM_HUD: Cell<bool> = const { Cell::new(false) };
    // Whether it comes over the network from a client that is not the HUD
    // (calls the launcher makes itself, on its own threads, are neither).
    static FROM_OUTSIDE: Cell<bool> = const { Cell::new(false) };
    // Whether it comes from a client limited to reading
    // (`Server::read_only_without_token`).
    static READ_ONLY: Cell<bool> = const { Cell::new(false) };
}

/// The daemon's own methods that only read.
pub const READ_METHODS: &[&str] = &[
    "ping",
    "health.status",
    "capability.list",
    "capability.describe",
    "capability.ping",
    "traps.recent",
    "vault.search",
];

/// Mark the requests this thread serves as limited to reading (`true`) or
/// not (`false`, the default). Public for the launcher's tests.
pub fn set_caller_read_only(yes: bool) {
    READ_ONLY.with(|flag| flag.set(yes));
}

/// Whether the request being served comes from the HUD. Host methods use it
/// to keep outside programs, agents included, from weakening protections
/// (security settings, deleting a profile, AI keys): those stay the user's
/// to change, in the HUD or in config.json.
pub fn caller_is_hud() -> bool {
    FROM_HUD.with(Cell::get)
}

/// Mark the requests this thread serves as the HUD's (`true`) or an outside
/// program's (`false`, the default). Public for the launcher's tests.
pub fn set_caller_is_hud(yes: bool) {
    FROM_HUD.with(|flag| flag.set(yes));
}

/// Whether the request being served comes from an outside program over the
/// network (a script, an agent: any client that is not the HUD). The
/// launcher's own calls (the automatic update) are not: they run on its
/// threads. Host methods use it to have the user confirm in the browser
/// what an outside program asks them to do.
pub fn caller_is_outside() -> bool {
    FROM_OUTSIDE.with(Cell::get)
}

/// Mark the requests this thread serves as an outside program's (`true`)
/// or not (`false`, the default). Public for the launcher's tests.
pub fn set_caller_is_outside(yes: bool) {
    FROM_OUTSIDE.with(|flag| flag.set(yes));
}

/// Methods provided by the program hosting the daemon (the browser
/// launcher), e.g. `browser.config.get`. They are consulted only for methods
/// the daemon itself does not know, so they can never shadow the built-in
/// wire contract.
pub trait HostMethods: Send + Sync {
    /// Handle `method`; `None` means "not mine" (method not found).
    /// `Err((code, message))` becomes a JSON-RPC error.
    fn call(&self, method: &str, params: &Json) -> Option<Result<Json, (i64, String)>>;

    /// Whether `method` only reads, so a client limited to reading may call
    /// it ([`Server::read_only_without_token`]). None by default.
    fn read_only(&self, method: &str) -> bool {
        let _ = method;
        false
    }

    /// Adjust the parameters of `capability.execute` for `slot` before the
    /// slot runs (e.g. the user's m10 agent permissions, which a caller must
    /// not be able to replace). `None` keeps the caller's parameters.
    fn prepare_execute(&self, slot: &str, params: &Json) -> Option<Json> {
        let _ = (slot, params);
        None
    }
}

/// Give every error message the same shape, whoever produced it (the
/// daemon, a slot, the launcher, a tool's output): one line, single
/// spaces, at most 300 characters, no final period. The codes say what
/// happened; the message says why, in a short lower-case phrase.
pub fn uniform_message(message: &str) -> String {
    let mut out = message.split_whitespace().collect::<Vec<_>>().join(" ");
    if out.chars().count() > 300 {
        out = out.chars().take(299).collect::<String>() + "…";
    }
    while out.ends_with('.') && !out.ends_with("...") {
        out.pop();
    }
    if out.is_empty() {
        out = "failed".to_string();
    }
    out
}

fn uniform_error(response: &mut RpcResponse) {
    let Some(Json::Object(pairs)) = response.error.as_mut() else {
        return;
    };
    for (key, value) in pairs.iter_mut() {
        if key == "message" {
            if let Json::String(text) = value {
                *text = uniform_message(text);
            }
        }
    }
}

/// Connection and request counters reported by `health.status`.
#[derive(Debug, Default)]
pub struct Stats {
    line: AtomicU64,
    websocket: AtomicU64,
    http: AtomicU64,
    extension: AtomicU64,
    requests: AtomicU64,
    errors: AtomicU64,
    /// Connections open right now (shared with the accept loop).
    open: Arc<AtomicUsize>,
    /// Requests being answered right now (what [`Server::drain`] waits for).
    in_flight: AtomicUsize,
    /// Set by [`Server::drain`]: no new connection or request is taken.
    draining: AtomicBool,
    methods: Mutex<BTreeMap<String, u64>>,
}

/// Version of the JSON-RPC contract (methods and their shapes), bumped only
/// for an incompatible change; additions keep it.
pub const API_VERSION: &str = "1.0";

/// Distinct method names counted in `health.status`; anything beyond is
/// counted under `"other"` so a misbehaving client cannot grow the map.
const MAX_COUNTED_METHODS: usize = 64;

impl Stats {
    /// Count one call of `method` (and an error when `failed`).
    fn record(&self, method: &str, failed: bool) {
        if failed {
            Stats::bump(&self.errors);
        }
        let Ok(mut methods) = self.methods.lock() else {
            return;
        };
        let known = methods.contains_key(method);
        let key = if known || methods.len() < MAX_COUNTED_METHODS {
            method
        } else {
            "other"
        };
        *methods.entry(key.to_string()).or_insert(0) += 1;
    }

    fn method_counts(&self) -> Json {
        let Ok(methods) = self.methods.lock() else {
            return Json::obj(vec![]);
        };
        Json::Object(
            methods
                .iter()
                .map(|(k, v)| (k.clone(), Json::Number(*v as f64)))
                .collect(),
        )
    }

    fn bump(counter: &AtomicU64) {
        counter.fetch_add(1, Ordering::Relaxed);
    }

    fn get(counter: &AtomicU64) -> f64 {
        counter.load(Ordering::Relaxed) as f64
    }
}

/// Shared, thread-safe server state. Cloning is cheap (all fields are shared).
#[derive(Clone)]
pub struct Server {
    registry: Arc<CapabilityRegistry>,
    config: Arc<ServerConfig>,
    stats: Arc<Stats>,
    started: Instant,
    host: Option<Arc<dyn HostMethods>>,
    state: DaemonState,
    vault_file: Option<Arc<VaultFile>>,
    traps_file: Option<Arc<TrapsFile>>,
    extension_gate: Option<ExtensionGate>,
    subscribers: Arc<Mutex<Vec<Subscriber>>>,
    client_token: Option<Arc<String>>,
    read_only_without_token: bool,
}

/// The write side of a WebSocket, shared by its connection loop and the
/// notifications pushed to it.
type Outbox = Arc<Mutex<TcpStream>>;

/// Topics a WebSocket client may subscribe to with `events.subscribe`.
pub const EVENT_TOPICS: &[&str] = &["traps", "vault"];

/// At most this many WebSocket clients receive notifications.
const MAX_SUBSCRIBERS: usize = 32;

/// A WebSocket client that asked for server notifications.
struct Subscriber {
    outbox: std::sync::Weak<Mutex<TcpStream>>,
    topics: Vec<String>,
}

/// Write `bytes` to a shared WebSocket and flush.
fn send_bytes(outbox: &Outbox, bytes: &[u8]) -> io::Result<()> {
    let mut stream = outbox
        .lock()
        .map_err(|_| io::Error::other("socket lock poisoned"))?;
    stream.write_all(bytes)?;
    stream.flush()
}

/// Where the error feed (m03 traps) is kept between launches, when the user
/// asked for it; see [`Server::with_traps_file`].
#[derive(Debug)]
struct TrapsFile {
    path: std::path::PathBuf,
    /// When the file was last written (ms since the server started), to
    /// write at most once a second during a burst of errors.
    last_save_ms: AtomicU64,
}

impl TrapsFile {
    /// Write the traps now (to a temporary file first).
    fn save(&self, state: &DaemonState) {
        let doc = Json::obj(vec![
            ("version", Json::Number(1.0)),
            ("traps", Json::Array(state.recent_events())),
        ]);
        let tmp = self.path.with_extension("json.tmp");
        if std::fs::write(&tmp, doc.to_string()).is_ok() {
            let _ = std::fs::rename(&tmp, &self.path);
        }
    }

    /// Write the traps unless the file was written less than a second ago
    /// (the final state is written by [`Server::drain`]).
    fn save_soon(&self, state: &DaemonState, now_ms: u64) {
        let last = self.last_save_ms.load(Ordering::SeqCst);
        if last == 0 || now_ms.saturating_sub(last) >= 1000 {
            self.last_save_ms.store(now_ms.max(1), Ordering::SeqCst);
            self.save(state);
        }
    }
}

/// Decides whether an extension origin (`moz-extension://<uuid>`) may talk
/// to the daemon; see [`Server::with_extension_gate`].
pub type ExtensionGate = Arc<dyn Fn(&str) -> bool + Send + Sync>;

/// Where the vault's own changes (saved entries, removed built-ins) are
/// kept between launches; see [`Server::with_vault_file`].
#[derive(Debug)]
struct VaultFile {
    path: std::path::PathBuf,
    /// Entries saved through `vault.upsert`, and names removed.
    changes: Mutex<(Vec<m09::Entry>, Vec<String>)>,
}

impl VaultFile {
    fn entry_json(e: &m09::Entry) -> Json {
        Json::obj(vec![
            ("name", Json::String(e.name.clone())),
            ("kind", Json::String(e.kind.clone())),
            ("tags", Json::strings(e.tags.clone())),
            ("body", Json::String(e.body.clone())),
            ("pinned", Json::Bool(e.pinned)),
            ("updated", Json::String(e.updated.clone())),
        ])
    }

    /// Write the changes (to a temporary file first, so a crash never
    /// leaves half a vault). An error says why they are not on disk (a
    /// full disk, a read-only folder): the change still holds until the
    /// launcher stops, and the caller is told.
    fn save(&self) -> Result<(), String> {
        let Ok(changes) = self.changes.lock() else {
            return Err("the vault is busy".to_string());
        };
        let doc = Json::obj(vec![
            ("version", Json::Number(1.0)),
            (
                "entries",
                Json::Array(changes.0.iter().map(VaultFile::entry_json).collect()),
            ),
            ("removed", Json::strings(changes.1.clone())),
        ]);
        let tmp = self.path.with_extension("json.tmp");
        let written =
            std::fs::write(&tmp, doc.to_string()).and_then(|()| std::fs::rename(&tmp, &self.path));
        written.map_err(|err| {
            // Half-written or not moved: no stray temporary file left.
            let _ = std::fs::remove_file(&tmp);
            format!("not saved to {}: {err}", self.path.display())
        })
    }

    fn upserted(&self, entry: &m09::Entry) -> Result<(), String> {
        if let Ok(mut changes) = self.changes.lock() {
            let key = entry.name.to_ascii_lowercase();
            changes.0.retain(|e| e.name.to_ascii_lowercase() != key);
            changes.0.push(entry.clone());
            changes.1.retain(|n| n.to_ascii_lowercase() != key);
        }
        self.save()
    }

    fn removed(&self, name: &str) -> Result<(), String> {
        if let Ok(mut changes) = self.changes.lock() {
            let key = name.to_ascii_lowercase();
            changes.0.retain(|e| e.name.to_ascii_lowercase() != key);
            if !changes.1.iter().any(|n| n.to_ascii_lowercase() == key) {
                changes.1.push(name.to_string());
            }
        }
        self.save()
    }
}

impl Server {
    /// Build a server around an existing registry with the default config.
    pub fn new(registry: Arc<CapabilityRegistry>) -> Self {
        Server::with_config(registry, ServerConfig::default())
    }

    /// Build a server with an explicit configuration.
    pub fn with_config(registry: Arc<CapabilityRegistry>, config: ServerConfig) -> Self {
        Server {
            registry,
            config: Arc::new(config),
            stats: Arc::new(Stats::default()),
            started: Instant::now(),
            host: None,
            vault_file: None,
            traps_file: None,
            extension_gate: None,
            subscribers: Arc::new(Mutex::new(Vec::new())),
            client_token: None,
            read_only_without_token: false,
            state: DaemonState::default(),
        }
    }

    /// The shared state (trap log, vault) behind `traps.*` and `vault.*`.
    pub fn state(&self) -> &DaemonState {
        &self.state
    }

    /// `traps.push { traps: [...] }` (or `{ trap }`): redact and deduplicate
    /// through m03 against the traps already stored, then keep the new ones.
    fn traps_push(&self, params: &Json) -> Result<Json, (i64, String)> {
        let a = Args::new(params);
        let mut raw: Vec<Json> = a.array("traps").cloned().unwrap_or_default();
        if let Some(t) = a.get("trap") {
            raw.push(t.clone());
        }
        if raw.is_empty() || raw.iter().any(|t| !matches!(t, Json::Object(_))) {
            return Err((
                ERR_INVALID_PARAMS,
                "traps must be a non-empty array of objects".into(),
            ));
        }
        let (stored, _, _) = self.state.traps_after(0, crate::TRAP_CAPACITY);
        let seen: Vec<String> = stored
            .iter()
            .filter_map(|t| t.get("fingerprint").and_then(Json::as_string).cloned())
            .collect();
        let mut input = vec![("traps", Json::Array(raw)), ("seen", Json::strings(seen))];
        if let Some(origin) = a.str("pageOrigin") {
            input.push(("pageOrigin", Json::String(origin.into())));
        }
        let out = m03::pipe(&Json::obj(input));
        let mut seq = 0;
        let feed = out
            .get("feed")
            .and_then(Json::as_array)
            .cloned()
            .unwrap_or_default();
        for trap in &feed {
            seq = self.state.push_trap(trap.clone());
        }
        if let (Some(file), false) = (&self.traps_file, feed.is_empty()) {
            file.save_soon(&self.state, self.started.elapsed().as_millis() as u64);
        }
        if !feed.is_empty() {
            self.notify(
                "traps",
                "traps.new",
                Json::obj(vec![
                    ("traps", Json::Array(feed.clone())),
                    ("seq", Json::Number(seq as f64)),
                ]),
            );
        }
        Ok(Json::obj(vec![
            ("stored", Json::Number(feed.len() as f64)),
            (
                "collapsed",
                out.get("collapsed").cloned().unwrap_or(Json::Number(0.0)),
            ),
            (
                "dropped",
                out.get("dropped").cloned().unwrap_or(Json::Number(0.0)),
            ),
            ("seq", Json::Number(seq as f64)),
        ]))
    }

    /// `traps.recent { after?, limit? }`: traps newer than `after`.
    fn traps_recent(&self, params: &Json) -> Json {
        let a = Args::new(params);
        let after = a.num("after").unwrap_or(0.0).max(0.0) as u64;
        let limit = a
            .num("limit")
            .map_or(50, |n| n.clamp(1.0, crate::TRAP_CAPACITY as f64) as usize);
        let (traps, seq, evicted) = self.state.traps_after(after, limit);
        Json::obj(vec![
            ("traps", Json::Array(traps)),
            ("seq", Json::Number(seq as f64)),
            ("evicted", Json::Number(evicted as f64)),
        ])
    }

    /// `vault.upsert { entry }`: add or replace a vault entry (an m02
    /// skill's `vaultEntry` works as is).
    fn vault_upsert(&self, params: &Json) -> Result<Json, (i64, String)> {
        let raw = Args::new(params)
            .get("entry")
            .ok_or((ERR_INVALID_PARAMS, "entry is required".to_string()))?;
        let (entry, mut warnings) =
            m09::Entry::from_json(raw).map_err(|e| (ERR_INVALID_PARAMS, e))?;
        let name = entry.name.clone();
        let saved = self
            .vault_file
            .as_ref()
            .map_or(Ok(()), |file| file.upserted(&entry));
        if let Err(why) = &saved {
            warnings.push(format!("{why}; it lasts until the launcher stops"));
        }
        self.state.vault.upsert(entry);
        self.notify(
            "vault",
            "vault.changed",
            Json::obj(vec![
                ("name", Json::String(name.clone())),
                ("removed", Json::Bool(false)),
            ]),
        );
        Ok(Json::obj(vec![
            ("name", Json::String(name)),
            ("count", Json::Number(self.state.vault.len() as f64)),
            ("saved", Json::Bool(saved.is_ok())),
            ("warnings", Json::strings(warnings)),
        ]))
    }

    /// `vault.remove { name }`.
    fn vault_remove(&self, params: &Json) -> Result<Json, (i64, String)> {
        let name = Args::new(params)
            .str("name")
            .ok_or((ERR_INVALID_PARAMS, "name is required".to_string()))?;
        let removed = self.state.vault.remove(name);
        let mut saved = Ok(());
        if removed {
            if let Some(file) = &self.vault_file {
                saved = file.removed(name);
            }
            self.notify(
                "vault",
                "vault.changed",
                Json::obj(vec![
                    ("name", Json::String(name.into())),
                    ("removed", Json::Bool(true)),
                ]),
            );
        }
        let mut fields = vec![
            ("removed", Json::Bool(removed)),
            ("count", Json::Number(self.state.vault.len() as f64)),
            ("saved", Json::Bool(saved.is_ok())),
        ];
        if let Err(why) = saved {
            fields.push((
                "warnings",
                Json::strings(vec![format!("{why}; it comes back at the next launch")]),
            ));
        }
        Ok(Json::obj(fields))
    }

    /// `vault.search { query, kind?, limit? }` over the persistent vault.
    fn vault_search(&self, params: &Json) -> Json {
        let a = Args::new(params);
        self.state.vault.search(&m09::Query {
            text: a.str("query").unwrap_or_default().to_string(),
            kind: a.str("kind").map(str::to_string),
            limit: a
                .num("limit")
                .map_or(m09::DEFAULT_LIMIT, |n| n.max(1.0) as usize),
            pinned: a.strings("pinned").unwrap_or_default(),
            unpinned: Vec::new(),
            recent: a.strings("recent").unwrap_or_default(),
        })
    }

    /// Require `token` from every client that is not an allowed extension:
    /// HTTP and WebSocket clients send `Authorization: Bearer <token>` (or
    /// `?token=<token>` on the upgrade URL), line clients send
    /// `{"method":"auth","params":{"token":…}}` first. `GET /health` stays
    /// open (liveness only). Without a token, loopback clients need none.
    pub fn with_client_token(mut self, token: String) -> Self {
        self.client_token = (!token.is_empty()).then(|| Arc::new(token));
        self
    }

    /// Without a client token, let clients other than an allowed extension
    /// only read (the daemon's read methods and the host's
    /// [`HostMethods::read_only`] ones): the launcher sets it when the user
    /// turned `daemon_token` off, so any program on the PC can still see
    /// the browser's state but no longer drive it. No effect with a token.
    pub fn read_only_without_token(mut self, yes: bool) -> Self {
        self.read_only_without_token = yes;
        self
    }

    /// Whether a client that is neither an allowed extension nor a token
    /// holder is limited to reading.
    fn anonymous_read_only(&self) -> bool {
        self.client_token.is_none() && self.read_only_without_token
    }

    /// Whether `method` only reads (what an anonymous client may call).
    fn reads_only(&self, method: &str) -> bool {
        READ_METHODS.contains(&method)
            || self
                .host
                .as_ref()
                .is_some_and(|host| host.read_only(method))
    }

    /// Whether `presented` matches the client token (always, without one).
    /// The comparison takes the same time whatever the first difference.
    fn token_ok(&self, presented: Option<&str>) -> bool {
        let Some(token) = &self.client_token else {
            return true;
        };
        let Some(given) = presented else {
            return false;
        };
        let (a, b) = (token.as_bytes(), given.as_bytes());
        let mut diff = a.len() ^ b.len();
        for (i, x) in a.iter().enumerate() {
            diff |= (*x ^ b.get(i).copied().unwrap_or(0)) as usize;
        }
        diff == 0
    }

    /// Register a WebSocket for the notifications of `topics` (unknown
    /// topics are ignored); returns the topics kept.
    fn subscribe(&self, outbox: &Outbox, topics: &[String]) -> Vec<String> {
        let kept: Vec<String> = topics
            .iter()
            .filter(|t| EVENT_TOPICS.contains(&t.as_str()))
            .cloned()
            .collect();
        if let Ok(mut subs) = self.subscribers.lock() {
            subs.retain(|s| {
                s.outbox.strong_count() > 0 && !std::ptr::eq(s.outbox.as_ptr(), Arc::as_ptr(outbox))
            });
            if !kept.is_empty() && subs.len() < MAX_SUBSCRIBERS {
                subs.push(Subscriber {
                    outbox: Arc::downgrade(outbox),
                    topics: kept.clone(),
                });
            }
        }
        kept
    }

    /// Push a JSON-RPC notification (`{"jsonrpc":"2.0","method":…,"params":…}`,
    /// no `id`) to every WebSocket subscribed to `topic`. A client that
    /// cannot take it within the write timeout is dropped from the list.
    fn notify(&self, topic: &str, method: &str, params: Json) {
        let Ok(mut subs) = self.subscribers.lock() else {
            return;
        };
        if subs.is_empty() {
            return;
        }
        let text = Json::obj(vec![
            ("jsonrpc", Json::String("2.0".into())),
            ("method", Json::String(method.into())),
            ("params", params),
        ])
        .to_string();
        let frame = ws::encode_frame(0x1, text.as_bytes());
        subs.retain(|s| {
            let Some(outbox) = s.outbox.upgrade() else {
                return false;
            };
            !s.topics.iter().any(|t| t == topic) || send_bytes(&outbox, &frame).is_ok()
        });
    }

    /// How many WebSocket clients receive notifications.
    pub fn subscriber_count(&self) -> usize {
        self.subscribers
            .lock()
            .map(|mut s| {
                s.retain(|s| s.outbox.strong_count() > 0);
                s.len()
            })
            .unwrap_or(0)
    }

    /// Keep the error feed (`traps.push`) between launches in `path`: the
    /// traps already there are loaded now (renumbered), and the file follows
    /// every push (at most once a second, and once more on [`Server::drain`]).
    /// The traps are already redacted when stored. An unreadable file is
    /// left aside as `path.broken`.
    pub fn with_traps_file(mut self, path: std::path::PathBuf) -> Self {
        if let Ok(text) = std::fs::read_to_string(&path) {
            match Json::parse(&text) {
                Ok(doc) => {
                    let traps = doc
                        .get("traps")
                        .and_then(Json::as_array)
                        .cloned()
                        .unwrap_or_default();
                    for mut trap in traps.into_iter().filter(|t| matches!(t, Json::Object(_))) {
                        if let Json::Object(map) = &mut trap {
                            map.remove("seq");
                        }
                        self.state.push_trap(trap);
                    }
                }
                Err(_) => {
                    let _ = std::fs::rename(&path, path.with_extension("json.broken"));
                }
            }
        }
        self.traps_file = Some(Arc::new(TrapsFile {
            path,
            last_save_ms: AtomicU64::new(0),
        }));
        self
    }

    /// Keep the vault between launches in `path` (JSON: the entries saved
    /// with `vault.upsert` and the names removed). What is already there is
    /// applied now; an unreadable file is left aside as `path.broken` and
    /// the vault starts from the built-ins.
    pub fn with_vault_file(mut self, path: std::path::PathBuf) -> Self {
        let mut entries = Vec::new();
        let mut removed = Vec::new();
        if let Ok(text) = std::fs::read_to_string(&path) {
            match Json::parse(&text) {
                Ok(doc) => {
                    if let Some(list) = doc.get("entries").and_then(Json::as_array) {
                        entries = list
                            .iter()
                            .filter_map(|e| m09::Entry::from_json(e).ok().map(|(e, _)| e))
                            .collect();
                    }
                    if let Some(list) = doc.get("removed").and_then(Json::as_array) {
                        removed = list.iter().filter_map(Json::as_string).cloned().collect();
                    }
                }
                Err(_) => {
                    let _ = std::fs::rename(&path, path.with_extension("json.broken"));
                }
            }
        }
        for name in &removed {
            self.state.vault.remove(name);
        }
        for entry in &entries {
            self.state.vault.upsert(entry.clone());
        }
        self.vault_file = Some(Arc::new(VaultFile {
            path,
            changes: Mutex::new((entries, removed)),
        }));
        self
    }

    /// Only let the extension origins `gate` accepts connect (by default
    /// every extension may). The launcher passes the HUD's own origin, so
    /// another installed extension cannot drive the daemon.
    pub fn with_extension_gate(mut self, gate: ExtensionGate) -> Self {
        self.extension_gate = Some(gate);
        self
    }

    /// Whether `origin` (an extension's) passes the gate, if any. Origins
    /// listed in `allowed_origins` always pass.
    fn extension_allowed(&self, origin: &str) -> bool {
        let origin = origin.trim();
        if self.config.allowed_origins.iter().any(|o| o == origin) {
            return true;
        }
        self.extension_gate.as_ref().is_none_or(|gate| gate(origin))
    }

    /// Add host-provided methods (see [`HostMethods`]).
    pub fn with_host_methods(mut self, host: Arc<dyn HostMethods>) -> Self {
        self.host = Some(host);
        self
    }

    /// The `health.status` report.
    pub fn health(&self) -> Json {
        let s = &self.stats;
        Json::obj(vec![
            ("daemon_up", Json::Bool(true)),
            ("version", Json::String(env!("CARGO_PKG_VERSION").into())),
            ("api_version", Json::String(API_VERSION.into())),
            ("port", Json::Number(self.config.port as f64)),
            ("capability_count", Json::Number(self.registry.len() as f64)),
            ("memory_mb", Json::Number(resident_memory_mb())),
            (
                "uptime_secs",
                Json::Number(self.started.elapsed().as_secs() as f64),
            ),
            (
                "transports",
                Json::Array(vec![
                    Json::String("line".into()),
                    Json::String("websocket".into()),
                    Json::String("http".into()),
                ]),
            ),
            (
                "clients",
                Json::obj(vec![
                    ("line", Json::Number(Stats::get(&s.line))),
                    ("websocket", Json::Number(Stats::get(&s.websocket))),
                    ("http", Json::Number(Stats::get(&s.http))),
                    ("extension", Json::Number(Stats::get(&s.extension))),
                ]),
            ),
            ("requests_total", Json::Number(Stats::get(&s.requests))),
            ("errors_total", Json::Number(Stats::get(&s.errors))),
            (
                "open_connections",
                Json::Number(s.open.load(Ordering::Relaxed) as f64),
            ),
            ("methods", s.method_counts()),
        ])
    }

    /// Route a parsed request to the correct handler. Pure apart from the
    /// health counters, so it is trivial to unit-test.
    pub fn dispatch(&self, request: &RpcRequest) -> RpcResponse {
        let id = request.id;
        if READ_ONLY.with(Cell::get) && !self.reads_only(&request.method) {
            return RpcResponse::err(
                id,
                ERR_UNAUTHORIZED,
                "the client token is off (daemon_token): outside programs may only read; turn it back on in OxideFox's settings and send the token of daemon-token.txt",
            );
        }
        match request.method.as_str() {
            "ping" => RpcResponse::ok(id, Json::String("pong".into())),
            "health.status" => RpcResponse::ok(id, self.health()),
            "capability.list" => RpcResponse::ok(id, Json::Array(self.registry.describe_all())),
            "capability.describe" => {
                let slot = request
                    .params
                    .get("id")
                    .and_then(|v| v.as_string().cloned());
                match slot.and_then(|id| self.registry.get(&id)) {
                    Some(handler) => RpcResponse::ok(id_of(request), handler.describe()),
                    None => RpcResponse::err(request.id, ERR_METHOD_NOT_FOUND, "slot not found"),
                }
            }
            "capability.ping" => {
                let slot = request
                    .params
                    .get("id")
                    .and_then(|v| v.as_string().cloned());
                match slot.and_then(|id| self.registry.get(&id)) {
                    Some(handler) => RpcResponse::ok(request.id, handler.ping()),
                    None => RpcResponse::err(request.id, ERR_METHOD_NOT_FOUND, "slot not found"),
                }
            }
            "capability.execute" => {
                let slot = request
                    .params
                    .get("id")
                    .and_then(|v| v.as_string().cloned());
                match slot.and_then(|id| self.registry.get(&id).map(|h| (id, h))) {
                    Some((slot, handler)) => {
                        let prepared = self
                            .host
                            .as_ref()
                            .and_then(|host| host.prepare_execute(&slot, &request.params));
                        let params = prepared.as_ref().unwrap_or(&request.params);
                        RpcResponse::ok(request.id, handler.execute_sample(params))
                    }
                    None => RpcResponse::err(request.id, ERR_METHOD_NOT_FOUND, "slot not found"),
                }
            }
            "traps.push" => match self.traps_push(&request.params) {
                Ok(result) => RpcResponse::ok(id, result),
                Err((code, message)) => RpcResponse::err(id, code, message),
            },
            "traps.recent" => RpcResponse::ok(id, self.traps_recent(&request.params)),
            "vault.upsert" => match self.vault_upsert(&request.params) {
                Ok(result) => RpcResponse::ok(id, result),
                Err((code, message)) => RpcResponse::err(id, code, message),
            },
            "vault.remove" => match self.vault_remove(&request.params) {
                Ok(result) => RpcResponse::ok(id, result),
                Err((code, message)) => RpcResponse::err(id, code, message),
            },
            "vault.search" => RpcResponse::ok(id, self.vault_search(&request.params)),
            "events.subscribe" => RpcResponse::err(
                id,
                ERR_INVALID_PARAMS,
                "events.subscribe needs a WebSocket connection (notifications are pushed on it)",
            ),
            other => match self
                .host
                .as_ref()
                .and_then(|h| h.call(other, &request.params))
            {
                Some(Ok(result)) => RpcResponse::ok(id, result),
                Some(Err((code, message))) => RpcResponse::err(id, code, message),
                None => RpcResponse::err(
                    id,
                    ERR_METHOD_NOT_FOUND,
                    format!("unknown method '{}'", other),
                ),
            },
        }
    }

    /// Stop taking connections and requests, then wait up to `timeout` for
    /// the requests being answered to finish. Returns how many were still
    /// running at the deadline (0: a clean stop). Open connections are told
    /// to go away after their current request.
    pub fn drain(&self, timeout: std::time::Duration) -> usize {
        self.stats.draining.store(true, Ordering::SeqCst);
        let deadline = Instant::now() + timeout;
        loop {
            let running = self.stats.in_flight.load(Ordering::SeqCst);
            if running == 0 || Instant::now() >= deadline {
                if let Some(file) = &self.traps_file {
                    file.save(&self.state);
                }
                return running;
            }
            thread::sleep(std::time::Duration::from_millis(10));
        }
    }

    /// Whether [`Server::drain`] was called.
    pub fn is_draining(&self) -> bool {
        self.stats.draining.load(Ordering::SeqCst)
    }

    /// Parse, dispatch, and serialize one JSON-RPC text frame.
    pub fn handle_text(&self, text: &str) -> String {
        if self.is_draining() {
            return RpcResponse::err(0, ERR_SHUTTING_DOWN, "the daemon is shutting down")
                .to_json()
                .to_string();
        }
        self.stats.in_flight.fetch_add(1, Ordering::SeqCst);
        let out = self.answer_text(text);
        self.stats.in_flight.fetch_sub(1, Ordering::SeqCst);
        out
    }

    fn answer_text(&self, text: &str) -> String {
        Stats::bump(&self.stats.requests);
        let response = match Json::parse(text.trim()).and_then(|v| RpcRequest::from_json(&v)) {
            Ok(request) => {
                let mut response = self.dispatch(&request);
                uniform_error(&mut response);
                self.stats.record(&request.method, response.error.is_some());
                response
            }
            Err(err) => {
                Stats::bump(&self.stats.errors);
                RpcResponse::err(0, ERR_PARSE_ERROR, err)
            }
        };
        response.to_json().to_string()
    }

    /// Serve requests on `listener` until the socket is closed. Each
    /// connection is handled on its own thread, with a
    /// [`CONNECTION_STACK`]-byte stack.
    pub fn serve(&self, listener: TcpListener) -> io::Result<()> {
        let open = Arc::clone(&self.stats.open);
        for stream in listener.incoming() {
            let stream = match stream {
                Ok(stream) => stream,
                // A failed accept (out of file handles, a connection reset
                // before it was accepted) must not stop the daemon.
                Err(_) => {
                    thread::sleep(std::time::Duration::from_millis(50));
                    continue;
                }
            };
            if self.is_draining() {
                let mut stream = stream;
                let _ = stream.write_all(
                    ws::http_response("503 Service Unavailable", "text/plain", "shutting down")
                        .as_bytes(),
                );
                continue;
            }
            if !ConnectionSlot::available(&open) {
                // Too many connections at once: refuse this one politely.
                let mut stream = stream;
                let _ = stream.write_all(
                    ws::http_response(
                        "503 Service Unavailable",
                        "text/plain",
                        "too many connections",
                    )
                    .as_bytes(),
                );
                continue;
            }
            let slot = ConnectionSlot::take(&open);
            let server = self.clone();
            let spawned = thread::Builder::new()
                .name("oxidefox-conn".into())
                .stack_size(CONNECTION_STACK)
                .spawn(move || {
                    let _slot = slot;
                    let _ = handle_connection(stream, &server);
                });
            // Out of threads: drop this connection, keep serving the others.
            drop(spawned);
        }
        Ok(())
    }
}

/// Most connections served at once (the HUD needs one or two, agents a few).
pub const MAX_CONNECTIONS: usize = 256;

/// One open connection, counted until it is dropped.
struct ConnectionSlot(Arc<AtomicUsize>);

impl ConnectionSlot {
    fn available(open: &Arc<AtomicUsize>) -> bool {
        open.load(Ordering::Relaxed) < MAX_CONNECTIONS
    }

    fn take(open: &Arc<AtomicUsize>) -> Self {
        open.fetch_add(1, Ordering::Relaxed);
        ConnectionSlot(Arc::clone(open))
    }
}

impl Drop for ConnectionSlot {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}

/// Stack size of a connection thread. Rust's default is 2 MiB; requests are
/// bounded (`Json::parse` refuses more than 128 levels of nesting), so a
/// quarter of that is plenty and keeps many idle connections cheap.
pub const CONNECTION_STACK: usize = 512 * 1024;

fn id_of(request: &RpcRequest) -> u64 {
    request.id
}

/// Resident set size in MiB (Linux `/proc`), or 0 where unavailable.
fn resident_memory_mb() -> f64 {
    let Ok(status) = std::fs::read_to_string("/proc/self/status") else {
        return 0.0;
    };
    status
        .lines()
        .find_map(|l| l.strip_prefix("VmRSS:"))
        .and_then(|rest| rest.split_whitespace().next())
        .and_then(|kb| kb.parse::<f64>().ok())
        .map(|kb| (kb / 1024.0 * 10.0).round() / 10.0)
        .unwrap_or(0.0)
}

fn handle_connection(mut stream: TcpStream, server: &Server) -> io::Result<()> {
    let _ = stream.set_nodelay(true);
    let reader_handle = stream.try_clone()?;
    let _ = reader_handle.set_read_timeout(Some(HANDSHAKE_TIMEOUT));
    let mut reader = BufReader::new(reader_handle);

    let mut first = String::new();
    if read_line_limited(&mut reader, &mut first, ws::MAX_MESSAGE)? == 0 {
        return Ok(());
    }
    if ws::is_http_request_line(&first) {
        return handle_http(&first, reader, stream, server);
    }

    // Line protocol: agents may keep the connection open between calls.
    // Timeouts go on the handle that is read: on Windows a cloned socket
    // handle does not share them.
    let _ = reader.get_ref().set_read_timeout(Some(IDLE_TIMEOUT));
    Stats::bump(&server.stats.line);
    let mut pacer = Pacer::new(MAX_REQUESTS_PER_SEC);
    let mut line = first;
    set_caller_is_hud(false);
    set_caller_is_outside(true);
    set_caller_read_only(server.anonymous_read_only());
    let mut authorized = server.client_token.is_none();
    loop {
        let trimmed = line.trim();
        if !trimmed.is_empty() && !authorized {
            // The first message must carry the client token.
            let doc = Json::parse(trimmed).ok();
            let id = doc
                .as_ref()
                .and_then(|d| d.get("id"))
                .and_then(Json::as_number)
                .map_or(0, |n| n as u64);
            let token = doc
                .as_ref()
                .filter(|d| {
                    d.get("method")
                        .and_then(Json::as_string)
                        .map(String::as_str)
                        == Some("auth")
                })
                .and_then(|d| d.get("params"))
                .and_then(|p| p.get("token"))
                .and_then(Json::as_string)
                .cloned();
            let method = doc
                .as_ref()
                .and_then(|d| d.get("method"))
                .and_then(Json::as_string)
                .cloned()
                .unwrap_or_default();
            let reply = if method == "ping" {
                // Liveness stays open, like GET /health.
                RpcResponse::ok(id, Json::String("pong".into()))
            } else if server.token_ok(token.as_deref()) {
                authorized = true;
                RpcResponse::ok(id, Json::obj(vec![("authorized", Json::Bool(true))]))
            } else {
                RpcResponse::err(id, ERR_UNAUTHORIZED, "send {\"method\":\"auth\",\"params\":{\"token\":…}} first (the client token is in daemon-token.txt)")
            };
            stream.write_all(format!("{}\n", reply.to_json()).as_bytes())?;
            stream.flush()?;
            if !authorized && method != "ping" {
                break;
            }
        } else if !trimmed.is_empty() {
            pacer.pace();
            let out = format!("{}\n", server.handle_text(trimmed));
            stream.write_all(out.as_bytes())?;
            stream.flush()?;
        }
        if server.is_draining() {
            break;
        }
        line.clear();
        if read_line_limited(&mut reader, &mut line, ws::MAX_MESSAGE)? == 0 {
            break;
        }
    }
    Ok(())
}

fn handle_http(
    request_line: &str,
    mut reader: BufReader<TcpStream>,
    mut stream: TcpStream,
    server: &Server,
) -> io::Result<()> {
    let mut header_lines = Vec::new();
    loop {
        let mut line = String::new();
        if read_line_limited(&mut reader, &mut line, MAX_HEADER_LINE)? == 0 {
            return Ok(());
        }
        let line = line.trim_end_matches(['\r', '\n']).to_string();
        if line.is_empty() {
            break;
        }
        if header_lines.len() >= MAX_HEADER_LINES {
            return respond(
                &mut stream,
                "431 Request Header Fields Too Large",
                "too many headers",
            );
        }
        header_lines.push(line);
    }
    let Some(head) = ws::parse_head(request_line, &header_lines) else {
        return respond(&mut stream, "400 Bad Request", "malformed request head");
    };
    let origin = head.header("origin").map(str::to_string);
    let from_extension = origin
        .as_deref()
        .is_some_and(|o| o.starts_with("moz-extension://") || o.starts_with("chrome-extension://"));

    if from_extension && !server.extension_allowed(origin.as_deref().unwrap_or("")) {
        return respond(
            &mut stream,
            "403 Forbidden",
            "this extension may not use the daemon",
        );
    }
    set_caller_is_hud(from_extension);
    set_caller_is_outside(!from_extension);
    set_caller_read_only(!from_extension && server.anonymous_read_only());

    // Non-browser clients present the client token, when there is one.
    let presented = head
        .header("authorization")
        .and_then(|v| v.strip_prefix("Bearer ").map(str::trim))
        .map(str::to_string)
        .or_else(|| {
            head.path
                .split_once('?')
                .and_then(|(_, q)| q.split('&').find_map(|kv| kv.strip_prefix("token=")))
                .map(str::to_string)
        });
    let health =
        head.method == "GET" && matches!(head.path.split('?').next(), Some("/health") | Some("/"));
    if !from_extension && !health && !server.token_ok(presented.as_deref()) {
        return respond(
            &mut stream,
            "401 Unauthorized",
            "send Authorization: Bearer <token> (the client token is in daemon-token.txt)",
        );
    }

    if head.header("upgrade").is_some() {
        let accept = match ws::check_upgrade(&head, &server.config.allowed_origins) {
            Ok(accept) => accept,
            Err(UpgradeError::NotWebSocket) => {
                return respond(
                    &mut stream,
                    "400 Bad Request",
                    "expected a WebSocket upgrade",
                )
            }
            Err(UpgradeError::BadHost) => {
                return respond(
                    &mut stream,
                    "421 Misdirected Request",
                    "loopback hosts only",
                )
            }
            Err(UpgradeError::ForbiddenOrigin) => {
                return respond(&mut stream, "403 Forbidden", "origin not allowed")
            }
        };
        stream.write_all(ws::handshake_response(&accept).as_bytes())?;
        stream.flush()?;
        Stats::bump(&server.stats.websocket);
        if from_extension {
            Stats::bump(&server.stats.extension);
        }
        // The HUD's socket stays open for the whole session; the loop
        // pings a silent peer and drops it when the pings go unanswered.
        return websocket_loop(reader, stream, server, PING_EVERY);
    }

    // Plain HTTP: same Host/Origin guard as WebSocket upgrades.
    if !head.header("host").is_some_and(ws::is_loopback_host) {
        return respond(
            &mut stream,
            "421 Misdirected Request",
            "loopback hosts only",
        );
    }
    if !ws::origin_allowed(origin.as_deref(), &server.config.allowed_origins) {
        return respond(&mut stream, "403 Forbidden", "origin not allowed");
    }
    Stats::bump(&server.stats.http);
    let path = head.path.split('?').next().unwrap_or("");
    match (head.method.as_str(), path) {
        ("GET", "/health") | ("GET", "/") => {
            let body = server.health().to_string();
            stream.write_all(ws::http_response("200 OK", "application/json", &body).as_bytes())
        }
        ("POST", "/rpc") => {
            let length = head
                .header("content-length")
                .and_then(|v| v.parse::<usize>().ok());
            let Some(length) = length.filter(|n| *n <= ws::MAX_MESSAGE) else {
                return respond(
                    &mut stream,
                    "411 Length Required",
                    "content-length required",
                );
            };
            let mut body = vec![0u8; length];
            reader.read_exact(&mut body)?;
            // Like the WebSocket and the line protocol: UTF-8 or nothing
            // (a lossy decode would hand the parser text nobody sent).
            let out = match std::str::from_utf8(&body) {
                Ok(text) => server.handle_text(text),
                Err(_) => {
                    Stats::bump(&server.stats.errors);
                    RpcResponse::err(0, ERR_PARSE_ERROR, "the request is not UTF-8")
                        .to_json()
                        .to_string()
                }
            };
            stream.write_all(ws::http_response("200 OK", "application/json", &out).as_bytes())
        }
        _ => respond(&mut stream, "404 Not Found", "unknown route"),
    }
}

fn respond(stream: &mut TcpStream, status: &str, message: &str) -> io::Result<()> {
    stream.write_all(ws::http_response(status, "text/plain; charset=utf-8", message).as_bytes())?;
    stream.flush()
}

fn websocket_loop(
    mut reader: BufReader<TcpStream>,
    stream: TcpStream,
    server: &Server,
    ping_every: std::time::Duration,
) -> io::Result<()> {
    // A stuck subscriber must not stall the requests that notify it.
    let _ = stream.set_write_timeout(Some(HANDSHAKE_TIMEOUT));
    let outbox: Outbox = Arc::new(Mutex::new(stream));
    let mut pacer = Pacer::new(MAX_REQUESTS_PER_SEC);
    let mut unanswered = 0u32;
    let mut messages = ws::MessageReader::default();
    loop {
        // Wait for the next frame without consuming anything, so a quiet
        // spell never cuts a frame in half.
        // On the handle that is read (Windows clones do not share timeouts).
        let _ = reader.get_ref().set_read_timeout(Some(ping_every));
        match reader.fill_buf() {
            Ok([]) => break,
            Ok(_) => {}
            Err(err) if err.kind() == io::ErrorKind::Interrupted => continue,
            Err(err)
                if matches!(
                    err.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
                ) =>
            {
                if server.is_draining() {
                    // 1001: going away (the daemon is stopping).
                    let _ = send_bytes(&outbox, &ws::encode_frame(0x8, &1001u16.to_be_bytes()));
                    break;
                }
                if unanswered >= MAX_UNANSWERED_PINGS {
                    // 1001: going away (the peer stopped answering).
                    let _ = send_bytes(&outbox, &ws::encode_frame(0x8, &1001u16.to_be_bytes()));
                    break;
                }
                unanswered += 1;
                send_bytes(&outbox, &ws::encode_frame(0x9, b"oxidefox"))?;
                continue;
            }
            Err(_) => break,
        }
        // A frame has started: it must arrive in full promptly.
        let _ = reader.get_ref().set_read_timeout(Some(HANDSHAKE_TIMEOUT));
        let message = messages.read(&mut reader);
        if message.is_ok() {
            unanswered = 0;
        }
        match message {
            Ok(Message::Text(text)) => {
                pacer.pace();
                let out = match subscribe_request(&text) {
                    Some((id, topics)) => {
                        let kept = server.subscribe(&outbox, &topics);
                        RpcResponse::ok(id, Json::obj(vec![("topics", Json::strings(kept))]))
                            .to_json()
                            .to_string()
                    }
                    None => server.handle_text(&text),
                };
                send_bytes(&outbox, &ws::encode_frame(0x1, out.as_bytes()))?;
                if server.is_draining() {
                    let _ = send_bytes(&outbox, &ws::encode_frame(0x8, &1001u16.to_be_bytes()));
                    break;
                }
            }
            Ok(Message::Ping(payload)) => {
                send_bytes(&outbox, &ws::encode_frame(0xA, &payload))?;
            }
            Ok(Message::Pong(_)) => {}
            Ok(Message::Binary(_)) => {
                // 1003: unsupported data.
                let _ = send_bytes(&outbox, &ws::encode_frame(0x8, &1003u16.to_be_bytes()));
                break;
            }
            Ok(Message::Close) => {
                let _ = send_bytes(&outbox, &ws::encode_frame(0x8, &1000u16.to_be_bytes()));
                break;
            }
            Err(err) => {
                // A broken frame gets its close code (1002, 1007, 1009)
                // before the hang-up; a peer that left gets nothing.
                if let Some(code) = ws::close_code(&err) {
                    let _ = send_bytes(&outbox, &ws::encode_frame(0x8, &code.to_be_bytes()));
                }
                break;
            }
        }
    }
    Ok(())
}

/// `events.subscribe {topics}` (WebSocket only: notifications need an open
/// socket): the request id and the topics asked for.
fn subscribe_request(text: &str) -> Option<(u64, Vec<String>)> {
    let doc = Json::parse(text).ok()?;
    if doc
        .get("method")
        .and_then(Json::as_string)
        .map(String::as_str)
        != Some("events.subscribe")
    {
        return None;
    }
    let id = doc
        .get("id")
        .and_then(Json::as_number)
        .map_or(0, |n| n as u64);
    let topics = doc
        .get("params")
        .and_then(|p| p.get("topics"))
        .and_then(Json::as_array)
        .map(|a| a.iter().filter_map(Json::as_string).cloned().collect())
        .unwrap_or_default();
    Some((id, topics))
}

/// Bind a loopback listener (`port` 0 picks a free port).
pub fn bind_loopback(port: u16) -> io::Result<TcpListener> {
    TcpListener::bind(("127.0.0.1", port))
}

/// Bind a server to the given loopback port and serve in a background thread.
pub fn spawn(registry: Arc<CapabilityRegistry>, port: u16) -> io::Result<thread::JoinHandle<()>> {
    let listener = bind_loopback(port)?;
    let port = listener.local_addr()?.port();
    let server = Server::with_config(
        registry,
        ServerConfig {
            port,
            ..ServerConfig::default()
        },
    );
    Ok(thread::spawn(move || {
        let _ = server.serve(listener);
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Echo;

    impl HostMethods for Echo {
        fn call(&self, method: &str, params: &Json) -> Option<Result<Json, (i64, String)>> {
            match method {
                "host.echo" => Some(Ok(params.clone())),
                "host.fail" => Some(Err((ERR_INVALID_PARAMS, "nope".into()))),
                "ping" => Some(Ok(Json::String("shadowed".into()))),
                _ => None,
            }
        }
    }

    /// A host that forces a read-only rule on every site for m10.
    struct Guard;

    impl HostMethods for Guard {
        fn call(&self, _: &str, _: &Json) -> Option<Result<Json, (i64, String)>> {
            None
        }
        fn prepare_execute(&self, slot: &str, params: &Json) -> Option<Json> {
            let mut p = params.clone();
            if slot == "m10" {
                p["permissions"] = Json::obj(vec![("*", Json::String("read".into()))]);
                return Some(p);
            }
            None
        }
    }

    #[test]
    fn the_host_sets_m10_permissions_whatever_the_caller_sends() {
        let server = Server::new(Arc::new(CapabilityRegistry::with_builtin_slots()))
            .with_host_methods(Arc::new(Guard));
        let params = Json::parse(
            r#"{"id":"m10","site":"example.org","permissions":{"*":"ask"},"actions":[{"type":"click","target":"n1"}]}"#,
        )
        .unwrap();
        let out = server
            .dispatch(&RpcRequest::new(1, "capability.execute", params))
            .to_json();
        assert_eq!(
            out["result"]["sitePermission"]["mode"],
            Json::String("read".into())
        );
        let other = server
            .dispatch(&RpcRequest::new(
                2,
                "capability.execute",
                Json::obj(vec![("id", Json::String("m11".into()))]),
            ))
            .to_json();
        assert!(other.get("result").is_some());
    }

    #[test]
    fn host_methods_extend_but_never_shadow_the_contract() {
        let server = Server::new(Arc::new(CapabilityRegistry::with_builtin_slots()))
            .with_host_methods(Arc::new(Echo));
        let echo = server.dispatch(&RpcRequest::new(
            1,
            "host.echo",
            Json::obj(vec![("a", Json::Bool(true))]),
        ));
        assert_eq!(echo.to_json()["result"]["a"], Json::Bool(true));
        let fail = server.dispatch(&RpcRequest::new(2, "host.fail", Json::Null));
        assert_eq!(
            fail.to_json()["error"]["code"],
            Json::Number(ERR_INVALID_PARAMS as f64)
        );
        let ping = server.dispatch(&RpcRequest::new(3, "ping", Json::Null));
        assert_eq!(ping.to_json()["result"], Json::String("pong".into()));
        let missing = server.dispatch(&RpcRequest::new(4, "host.nothing", Json::Null));
        assert_eq!(
            missing.to_json()["error"]["code"],
            Json::Number(ERR_METHOD_NOT_FOUND as f64)
        );
    }
    use crate::CapabilityRegistry;

    fn server() -> Server {
        Server::new(Arc::new(CapabilityRegistry::with_builtin_slots()))
    }

    fn call(server: &Server, method: &str, params: &str) -> Json {
        let params = Json::parse(params).unwrap();
        server
            .dispatch(&RpcRequest::new(1, method, params))
            .to_json()
    }

    #[test]
    fn traps_are_redacted_deduplicated_and_polled_by_sequence() {
        let s = server();
        let pushed = call(
            &s,
            "traps.push",
            r#"{"traps":[{"level":"error","message":"boom token=sk_live_abcdef123456"},{"level":"error","message":"boom token=sk_live_abcdef123456"}]}"#,
        );
        assert_eq!(pushed["result"]["stored"], Json::Number(1.0));
        assert_eq!(pushed["result"]["seq"], Json::Number(1.0));
        // The same error again is collapsed against the stored log.
        let again = call(
            &s,
            "traps.push",
            r#"{"trap":{"level":"error","message":"boom token=sk_live_zz9988776655"}}"#,
        );
        assert_eq!(again["result"]["stored"], Json::Number(0.0));
        call(
            &s,
            "traps.push",
            r#"{"trap":{"level":"warn","message":"other"}}"#,
        );
        let all = call(&s, "traps.recent", "{}");
        let traps = all["result"]["traps"].as_array().unwrap().clone();
        assert_eq!(traps.len(), 2);
        assert!(traps[0]["message"]
            .as_string()
            .unwrap()
            .contains("[REDACTED]"));
        let newer = call(&s, "traps.recent", r#"{"after":1}"#);
        assert_eq!(newer["result"]["traps"].as_array().unwrap().len(), 1);
        assert_eq!(newer["result"]["seq"], Json::Number(2.0));
        let bad = call(&s, "traps.push", r#"{"traps":[1]}"#);
        assert_eq!(
            bad["error"]["code"],
            Json::Number(ERR_INVALID_PARAMS as f64)
        );
    }

    #[test]
    fn connection_stacks_survive_the_deepest_requests() {
        // Every method, with params nested as deep as the parser allows, on
        // a thread with the connection stack size (debug frames are bigger
        // than release ones, so this is the worst case).
        let s = server();
        let depth = oxidefox_protocol::json::MAX_DEPTH - 4;
        let nested = format!("{}1{}", "[".repeat(depth), "]".repeat(depth));
        let worker = thread::Builder::new()
            .stack_size(CONNECTION_STACK)
            .spawn(move || {
                let mut methods: Vec<String> = [
                    "traps.push",
                    "traps.recent",
                    "vault.upsert",
                    "vault.search",
                    "health.status",
                ]
                .iter()
                .map(|m| m.to_string())
                .collect();
                for id in crate::SLOT_IDS {
                    let params = format!(
                        r#"{{"id":"{id}","params":{{"element":{nested},"x":{nested}}}}}"#
                    );
                    let line = format!(
                        r#"{{"jsonrpc":"2.0","id":1,"method":"capability.execute","params":{params}}}"#
                    );
                    assert!(s.handle_text(&line).contains("\"id\":1"));
                }
                for m in methods.drain(..) {
                    let line = format!(
                        r#"{{"jsonrpc":"2.0","id":2,"method":"{m}","params":{{"traps":{nested},"entry":{nested},"query":{nested}}}}}"#
                    );
                    assert!(s.handle_text(&line).contains("\"id\":2"));
                }
            })
            .unwrap();
        worker
            .join()
            .expect("a request overflowed the connection stack");
    }

    #[test]
    fn the_vault_persists_between_calls() {
        let s = server();
        let before = s.state().vault.len();
        let saved = call(
            &s,
            "vault.upsert",
            r##"{"entry":{"vaultEntry":{"name":"Acme design skill","kind":"skill","body":"# Acme\nUse #ff4f00 for calls to action.","tags":["acme"]}}}"##,
        );
        assert_eq!(saved["result"]["count"], Json::Number((before + 1) as f64));
        let found = call(&s, "vault.search", r#"{"query":"acme"}"#);
        let text = found["result"].to_string();
        assert!(text.contains("Acme design skill"), "{text}");
        let removed = call(&s, "vault.remove", r#"{"name":"acme design skill"}"#);
        assert_eq!(removed["result"]["removed"], Json::Bool(true));
        assert_eq!(s.state().vault.len(), before);
        let bad = call(&s, "vault.upsert", "{}");
        assert_eq!(
            bad["error"]["code"],
            Json::Number(ERR_INVALID_PARAMS as f64)
        );
    }

    #[test]
    fn the_error_feed_can_be_kept_between_launches() {
        let dir = std::env::temp_dir().join(format!("oxidefox-traps-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("errors.json");
        let _ = std::fs::remove_file(&path);
        let first = server().with_traps_file(path.clone());
        let push = |s: &Server, msg: &str| {
            s.handle_text(&format!(
                r#"{{"jsonrpc":"2.0","id":1,"method":"traps.push","params":{{"trap":{{"level":"error","message":"{msg}","source":"http://localhost:3000/app.js"}}}}}}"#
            ))
        };
        assert!(push(&first, "TypeError: x is undefined token=abc123").contains("\"stored\":1"));
        assert!(push(&first, "ReferenceError: y").contains("\"stored\":1"));
        first.drain(std::time::Duration::from_millis(10));
        let saved = std::fs::read_to_string(&path).unwrap();
        assert!(saved.contains("ReferenceError"), "{saved}");
        assert!(!saved.contains("abc123"), "redacted before it is written");
        let second = server().with_traps_file(path.clone());
        let recent =
            second.handle_text(r#"{"jsonrpc":"2.0","id":2,"method":"traps.recent","params":{}}"#);
        assert!(
            recent.contains("TypeError") && recent.contains("ReferenceError"),
            "{recent}"
        );
        assert!(recent.contains("\"seq\":2"), "renumbered: {recent}");
        std::fs::write(&path, "{broken").unwrap();
        let third = server().with_traps_file(path.clone());
        assert!(third.state.recent_events().is_empty());
        assert!(path.with_extension("json.broken").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_vault_file_keeps_saved_and_removed_entries_between_launches() {
        let dir = std::env::temp_dir().join(format!("oxidefox-vault-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("vault.json");
        let builtin = m09::builtin_entries()[0].name.clone();
        let first = server().with_vault_file(path.clone());
        let base = first.state().vault.len();
        call(
            &first,
            "vault.upsert",
            r#"{"entry":{"name":"Team rule","kind":"rule","body":"Always add tests.","tags":["team"]}}"#,
        );
        call(
            &first,
            "vault.remove",
            &format!(r#"{{"name":"{builtin}"}}"#),
        );
        // The next launch starts from the file.
        let second = server().with_vault_file(path.clone());
        assert_eq!(second.state().vault.len(), base);
        let found = call(&second, "vault.search", r#"{"query":"team rule"}"#)["result"].to_string();
        assert!(found.contains("Always add tests."), "{found}");
        let gone = call(
            &second,
            "vault.search",
            &format!(r#"{{"query":"{builtin}"}}"#),
        )["result"]
            .to_string();
        assert!(!gone.contains(&format!("\"name\":\"{builtin}\"")), "{gone}");
        // A broken file is set aside, never fatal.
        std::fs::write(&path, "{not json").unwrap();
        let third = server().with_vault_file(path.clone());
        assert_eq!(third.state().vault.len(), m09::builtin_entries().len());
        assert!(path.with_extension("json.broken").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_vault_that_cannot_be_written_says_so_and_keeps_working() {
        let dir = std::env::temp_dir().join(format!("oxidefox-vault-ro-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        // The file's place is taken by a folder: every write fails, on
        // every platform, whoever runs the test.
        let path = dir.join("vault.json");
        std::fs::create_dir_all(&path).unwrap();
        let s = server().with_vault_file(path.clone());
        let before = s.state().vault.len();
        let saved = call(
            &s,
            "vault.upsert",
            r#"{"entry":{"name":"Kept in memory","kind":"rule","body":"Still searchable.","tags":[]}}"#,
        );
        assert_eq!(saved["result"]["saved"], Json::Bool(false), "{saved}");
        let warnings = saved["result"]["warnings"].to_string();
        assert!(
            warnings.contains("not saved to") && warnings.contains("until the launcher stops"),
            "{warnings}"
        );
        assert_eq!(
            s.state().vault.len(),
            before + 1,
            "the change holds for now"
        );
        let found = call(&s, "vault.search", r#"{"query":"kept in memory"}"#)["result"].to_string();
        assert!(found.contains("Still searchable."), "{found}");
        let removed = call(&s, "vault.remove", r#"{"name":"Kept in memory"}"#);
        assert_eq!(removed["result"]["removed"], Json::Bool(true));
        assert_eq!(removed["result"]["saved"], Json::Bool(false));
        assert!(removed["result"]["warnings"]
            .to_string()
            .contains("next launch"));
        assert!(
            !path.with_extension("json.tmp").exists(),
            "no stray temporary file"
        );
        // Without a file, or with one that works, the answer says saved.
        let plain = call(
            &server(),
            "vault.upsert",
            r#"{"entry":{"name":"Plain","kind":"rule","body":"x","tags":[]}}"#,
        );
        assert_eq!(plain["result"]["saved"], Json::Bool(true));
        assert_eq!(plain["result"]["warnings"], Json::Array(vec![]));
        let missing = call(&server(), "vault.remove", r#"{"name":"nothing like it"}"#);
        assert_eq!(missing["result"]["saved"], Json::Bool(true));
        assert!(
            !missing["result"].to_string().contains("warnings"),
            "{missing}"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn overlong_lines_are_refused_without_buffering_them() {
        let mut ok = io::Cursor::new(b"short\nnext".to_vec());
        let mut buf = String::new();
        assert_eq!(read_line_limited(&mut ok, &mut buf, 16).unwrap(), 6);
        let mut endless = io::Cursor::new(vec![b'a'; 100_000]);
        let mut big = String::new();
        let err = read_line_limited(&mut endless, &mut big, 1024).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidData);
        assert!(big.len() <= 1025, "read at most limit + 1 bytes");
    }

    #[test]
    fn connection_slots_are_counted_and_released() {
        let open = Arc::new(AtomicUsize::new(MAX_CONNECTIONS - 1));
        assert!(ConnectionSlot::available(&open));
        let slot = ConnectionSlot::take(&open);
        assert!(!ConnectionSlot::available(&open), "full at the limit");
        drop(slot);
        assert!(ConnectionSlot::available(&open));
    }

    #[test]
    fn ping_returns_pong() {
        let req = RpcRequest::new(1, "ping", Json::Null);
        let res = server().dispatch(&req);
        assert_eq!(res.result, Some(Json::String("pong".into())));
    }

    #[test]
    fn health_status_reports_capability_count() {
        let req = RpcRequest::new(2, "health.status", Json::Null);
        let res = server().dispatch(&req);
        assert_eq!(res.result.unwrap()["capability_count"], Json::Number(15.0));
    }

    #[test]
    fn the_pacer_slows_a_flood_down_without_rejecting_it() {
        let start = Instant::now();
        let mut pacer = Pacer::starting_at(3, start);
        for _ in 0..3 {
            assert!(pacer.delay(start).is_zero());
        }
        let wait = pacer.delay(start + std::time::Duration::from_millis(400));
        assert_eq!(wait, std::time::Duration::from_millis(600));
        // The next window already counts the delayed request.
        let later = start + std::time::Duration::from_millis(1000);
        assert!(pacer.delay(later).is_zero());
        assert!(pacer.delay(later).is_zero());
        assert!(!pacer.delay(later).is_zero());
        // After a quiet second everything is allowed again.
        assert!(pacer
            .delay(start + std::time::Duration::from_secs(5))
            .is_zero());
    }

    #[test]
    fn health_counts_methods_errors_and_caps_distinct_names() {
        let srv = server();
        srv.handle_text(r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#);
        srv.handle_text(r#"{"jsonrpc":"2.0","id":2,"method":"ping"}"#);
        srv.handle_text(r#"{"jsonrpc":"2.0","id":3,"method":"no.such"}"#);
        srv.handle_text("not json");
        let h = srv.health();
        assert_eq!(h["api_version"], Json::String(API_VERSION.into()));
        assert_eq!(h["methods"]["ping"], Json::Number(2.0));
        assert_eq!(h["methods"]["no.such"], Json::Number(1.0));
        assert_eq!(h["errors_total"], Json::Number(2.0));
        assert_eq!(h["open_connections"], Json::Number(0.0));
        for i in 0..100 {
            srv.handle_text(&format!(
                r#"{{"jsonrpc":"2.0","id":1,"method":"junk.{i}"}}"#
            ));
        }
        let Json::Object(methods) = &srv.health()["methods"] else {
            panic!("methods is an object");
        };
        assert!(methods.len() <= MAX_COUNTED_METHODS + 1);
        assert!(methods.contains_key("other"));
    }

    #[test]
    fn capability_list_returns_15() {
        let req = RpcRequest::new(3, "capability.list", Json::Null);
        let res = server().dispatch(&req);
        assert!(matches!(res.result, Some(Json::Array(ref a)) if a.len() == 15));
    }

    #[test]
    fn describe_known_slot() {
        let req = RpcRequest::new(
            4,
            "capability.describe",
            Json::obj(vec![("id", Json::String("m01".into()))]),
        );
        let res = server().dispatch(&req);
        assert!(res.error.is_none());
        assert_eq!(res.result.unwrap()["id"], Json::String("m01".into()));
    }

    #[test]
    fn unknown_slot_errors() {
        let req = RpcRequest::new(
            5,
            "capability.describe",
            Json::obj(vec![("id", Json::String("m99".into()))]),
        );
        let res = server().dispatch(&req);
        assert!(res.error.is_some());
    }

    #[test]
    fn unknown_method_errors() {
        let req = RpcRequest::new(6, "nope.do", Json::Null);
        let res = server().dispatch(&req);
        assert_eq!(
            res.error.unwrap()["code"],
            Json::Number(ERR_METHOD_NOT_FOUND as f64)
        );
    }

    #[test]
    fn execute_known_slot() {
        let req = RpcRequest::new(
            7,
            "capability.execute",
            Json::obj(vec![("id", Json::String("m11".into()))]),
        );
        let res = server().dispatch(&req);
        assert!(res.error.is_none());
        assert!(res.result.is_some());
    }

    /// Start a real server on a free loopback port; returns its address.
    fn live() -> (std::net::SocketAddr, Server) {
        let listener = bind_loopback(0).unwrap();
        let addr = listener.local_addr().unwrap();
        let srv = Server::with_config(
            Arc::new(CapabilityRegistry::with_builtin_slots()),
            ServerConfig {
                port: addr.port(),
                ..ServerConfig::default()
            },
        );
        let background = srv.clone();
        thread::spawn(move || {
            let _ = background.serve(listener);
        });
        (addr, srv)
    }

    fn read_http(stream: &mut TcpStream) -> String {
        let mut out = String::new();
        let _ = stream.read_to_string(&mut out);
        out
    }

    #[test]
    fn health_reports_real_port_and_transports() {
        let srv = Server::with_config(
            Arc::new(CapabilityRegistry::with_builtin_slots()),
            ServerConfig {
                port: 12345,
                ..ServerConfig::default()
            },
        );
        let h = srv.health();
        assert_eq!(h["port"], Json::Number(12345.0));
        assert!(matches!(h["transports"], Json::Array(ref a) if a.len() == 3));
    }

    #[test]
    fn line_protocol_still_works_over_tcp() {
        let (addr, _) = live();
        let mut stream = TcpStream::connect(addr).unwrap();
        stream
            .write_all(b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n")
            .unwrap();
        let mut reader = BufReader::new(stream);
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        assert!(line.contains("\"pong\""), "{line}");
    }

    #[test]
    fn every_error_code_is_documented_in_the_api_reference() {
        let api = include_str!("../../../docs/API.md");
        for code in [
            ERR_PARSE_ERROR,
            ERR_METHOD_NOT_FOUND,
            ERR_INVALID_PARAMS,
            ERR_SHUTTING_DOWN,
        ] {
            assert!(
                api.contains(&format!("| `{code}` |")),
                "{code} missing from docs/API.md"
            );
        }
    }

    /// Load test (run in CI with the rest): 1000 requests from 10 clients
    /// at once, mixing cheap and real calls; every one is answered, and
    /// the daemon's memory stays flat (Linux, where it is measured).
    #[test]
    fn a_thousand_requests_from_parallel_clients() {
        let (addr, srv) = live();
        let before = resident_memory_mb();
        let started = Instant::now();
        let clients: Vec<_> = (0..10)
            .map(|client| {
                thread::spawn(move || {
                    let mut stream = TcpStream::connect(addr).unwrap();
                    let mut reader = BufReader::new(stream.try_clone().unwrap());
                    let mut answered = 0;
                    for i in 0..100 {
                        let id = client * 1000 + i;
                        let request = match i % 4 {
                            0 => format!("{{\"jsonrpc\":\"2.0\",\"id\":{id},\"method\":\"capability.execute\",\"params\":{{\"id\":\"m11\",\"query\":\"zen\"}}}}\n"),
                            1 => format!("{{\"jsonrpc\":\"2.0\",\"id\":{id},\"method\":\"health.status\"}}\n"),
                            2 => format!("{{\"jsonrpc\":\"2.0\",\"id\":{id},\"method\":\"nope\"}}\n"),
                            _ => format!("{{\"jsonrpc\":\"2.0\",\"id\":{id},\"method\":\"ping\"}}\n"),
                        };
                        stream.write_all(request.as_bytes()).unwrap();
                        let mut line = String::new();
                        reader.read_line(&mut line).unwrap();
                        assert!(line.contains(&format!("\"id\":{id}")), "{line}");
                        answered += 1;
                    }
                    answered
                })
            })
            .collect();
        let answered: usize = clients.into_iter().map(|c| c.join().unwrap()).sum();
        let elapsed = started.elapsed();
        assert_eq!(answered, 1000);
        let health = srv.health();
        assert!(health["requests_total"].as_number().unwrap() >= 1000.0);
        assert!(
            health["errors_total"].as_number().unwrap() >= 250.0,
            "the unknown methods are counted"
        );
        let after = resident_memory_mb();
        println!("load: 1000 requests from 10 clients in {elapsed:?}; resident memory {before} MB → {after} MB");
        if before > 0.0 {
            assert!(
                after - before < 32.0,
                "memory grew from {before} to {after} MB"
            );
        }
        assert!(elapsed < std::time::Duration::from_secs(30), "{elapsed:?}");
    }

    #[test]
    fn clients_that_vanish_mid_request_neither_block_others_nor_keep_their_slot() {
        let (addr, srv) = live();
        let open = |srv: &Server| srv.health()["open_connections"].as_number().unwrap();
        // Every way of leaving half-way: half a JSON line, half an HTTP
        // head, half a WebSocket frame after the upgrade, a request sent
        // and the socket shut before the answer is read, nothing at all.
        let upgrade = "GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n";
        for round in 0..5 {
            let mut vanished = Vec::new();
            for kind in 0..5 {
                let mut stream = TcpStream::connect(addr).unwrap();
                match kind {
                    0 => stream
                        .write_all(br#"{"jsonrpc":"2.0","id":1,"meth"#)
                        .unwrap(),
                    1 => stream
                        .write_all(b"POST /rpc HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Le")
                        .unwrap(),
                    2 => {
                        stream.write_all(upgrade.as_bytes()).unwrap();
                        // A masked text frame announcing 100 bytes, 3 sent.
                        stream
                            .write_all(&[0x81, 0x80 | 100, 1, 2, 3, 4, b'a', b'b', b'c'])
                            .unwrap();
                    }
                    3 => {
                        stream
                            .write_all(
                                b"{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"health.status\"}\n",
                            )
                            .unwrap();
                        let _ = stream.shutdown(std::net::Shutdown::Both);
                    }
                    _ => {}
                }
                vanished.push(stream);
            }
            // While they hang there, a well-behaved client is answered.
            let mut good = TcpStream::connect(addr).unwrap();
            good.set_read_timeout(Some(std::time::Duration::from_secs(5)))
                .unwrap();
            let mut reader = BufReader::new(good.try_clone().unwrap());
            good.write_all(
                format!("{{\"jsonrpc\":\"2.0\",\"id\":{round},\"method\":\"ping\"}}\n").as_bytes(),
            )
            .unwrap();
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            assert!(line.contains("pong"), "round {round}: {line}");
            if round == 0 {
                // The half-open ones (not the one shut at once) hold a slot.
                assert!(open(&srv) >= 4.0, "{}", srv.health());
            }
            drop(vanished);
        }
        // Their sockets gone, their slots come back (no thread left waiting
        // for the rest of a request that will never come).
        let deadline = Instant::now() + std::time::Duration::from_secs(10);
        while open(&srv) > 0.0 && Instant::now() < deadline {
            thread::sleep(std::time::Duration::from_millis(20));
        }
        assert_eq!(open(&srv), 0.0, "{}", srv.health());
    }

    #[test]
    fn drain_finishes_running_requests_then_refuses_new_ones() {
        let (addr, srv) = live();
        let mut stream = TcpStream::connect(addr).unwrap();
        stream
            .write_all(b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n")
            .unwrap();
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        assert!(line.contains("pong"));
        assert_eq!(srv.drain(std::time::Duration::from_secs(2)), 0);
        assert!(srv.is_draining());
        // The open line connection is closed after its current request; a
        // request sent in the meantime is refused with -32000.
        let _ = stream.write_all(b"{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"ping\"}\n");
        line.clear();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => {}
            Ok(_) => {
                assert!(line.contains("-32000"), "{line}");
                line.clear();
                assert!(
                    matches!(reader.read_line(&mut line), Ok(0) | Err(_)),
                    "closed after it"
                );
            }
        }
        // A new connection is refused.
        let mut fresh = TcpStream::connect(addr).unwrap();
        let mut answer = String::new();
        let _ = fresh.read_to_string(&mut answer);
        assert!(answer.starts_with("HTTP/1.1 503"), "{answer}");
    }

    #[test]
    fn a_silent_websocket_peer_is_pinged_then_dropped() {
        let listener = bind_loopback(0).unwrap();
        let addr = listener.local_addr().unwrap();
        let client = TcpStream::connect(addr).unwrap();
        let (served, _) = listener.accept().unwrap();
        let srv = Server::with_config(
            Arc::new(CapabilityRegistry::with_builtin_slots()),
            ServerConfig::default(),
        );
        let ping_every = std::time::Duration::from_millis(80);
        let loop_thread_done = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let done = Arc::clone(&loop_thread_done);
        let loop_thread = thread::spawn(move || {
            let reader = BufReader::new(served.try_clone().unwrap());
            let result = websocket_loop(reader, served, &srv, ping_every);
            done.store(true, std::sync::atomic::Ordering::SeqCst);
            eprintln!("server loop ended: {result:?}");
            result
        });
        client
            .set_read_timeout(Some(std::time::Duration::from_secs(5)))
            .unwrap();
        let mut reader = BufReader::new(client.try_clone().unwrap());
        let mut writer = client;
        let started = std::time::Instant::now();
        let frame = |reader: &mut BufReader<TcpStream>| {
            let mut read = || -> io::Result<(u8, Vec<u8>)> {
                let mut head = [0u8; 2];
                reader.read_exact(&mut head)?;
                let mut body = vec![0u8; (head[1] & 0x7f) as usize];
                reader.read_exact(&mut body)?;
                Ok((head[0], body))
            };
            read().unwrap_or_else(|err| {
                panic!(
                    "no frame after {:?} (server loop finished: {}): {err}",
                    started.elapsed(),
                    loop_thread_done.load(std::sync::atomic::Ordering::SeqCst)
                )
            })
        };
        // A live peer answers the ping with a pong and stays connected.
        assert_eq!(frame(&mut reader), (0x89, b"oxidefox".to_vec()));
        writer
            .write_all(&ws::encode_client_frame(
                0xA,
                true,
                b"oxidefox",
                [1, 2, 3, 4],
            ))
            .unwrap();
        assert_eq!(
            frame(&mut reader).0,
            0x89,
            "pinged again after a quiet spell"
        );
        // Then it falls silent: one more ping, then a 1001 close.
        assert_eq!(frame(&mut reader).0, 0x89);
        assert_eq!(frame(&mut reader), (0x88, 1001u16.to_be_bytes().to_vec()));
        assert!(loop_thread.join().unwrap().is_ok());
    }

    #[test]
    fn error_messages_share_one_shape() {
        assert_eq!(
            uniform_message("Bad thing.\n  happened  here."),
            "Bad thing. happened here"
        );
        assert_eq!(uniform_message("wait..."), "wait...");
        assert_eq!(uniform_message("  "), "failed");
        assert_eq!(uniform_message(&"x".repeat(400)).chars().count(), 300);
        // Literal messages in the sources: a lower-case phrase (or a name)
        // with no final period.
        let names = [
            "Tor Browser",
            "OxideFox",
            "Gecko",
            "Firefox",
            "AI ",
            "HTTP",
            "JSON",
            "DPAPI",
        ];
        for (file, text) in [
            ("server.rs", include_str!("server.rs")),
            (
                "browser_host.rs",
                include_str!("../../oxidefox-cli/src/browser_host.rs"),
            ),
        ] {
            let code = text.split("#[cfg(test)]").next().unwrap();
            for piece in code.split("(ERR_").skip(1) {
                let Some(start) = piece.find('"') else {
                    continue;
                };
                if piece[..start].contains(')') || piece[..start].len() > 40 {
                    continue;
                }
                let rest = &piece[start + 1..];
                let message = &rest[..rest.find('"').unwrap_or(0)];
                let first = message.chars().next().unwrap_or('a');
                assert!(
                    !first.is_uppercase() || names.iter().any(|n| message.starts_with(n)),
                    "{file}: \"{message}\" should start in lower case"
                );
                assert!(
                    !message.ends_with('.'),
                    "{file}: \"{message}\" ends with a period"
                );
            }
        }
        let s = server();
        let res = call(&s, "capability.describe", r#"{"id":"zz"}"#);
        assert_eq!(
            res["error"]["message"],
            Json::String("slot not found".into())
        );
    }

    #[test]
    fn the_extension_gate_keeps_other_extensions_out() {
        let listener = bind_loopback(0).unwrap();
        let addr = listener.local_addr().unwrap();
        let srv = Server::new(Arc::new(CapabilityRegistry::with_builtin_slots()))
            .with_extension_gate(Arc::new(|o: &str| o == "moz-extension://hud-uuid"));
        let background = srv.clone();
        thread::spawn(move || {
            let _ = background.serve(listener);
        });
        let status = |origin: &str, upgrade: bool| {
            let mut stream = TcpStream::connect(addr).unwrap();
            let request = if upgrade {
                format!("GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nOrigin: {origin}\r\n\r\n")
            } else {
                format!("GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: {origin}\r\n\r\n")
            };
            stream.write_all(request.as_bytes()).unwrap();
            let mut line = String::new();
            BufReader::new(stream).read_line(&mut line).unwrap();
            line
        };
        assert!(status("moz-extension://hud-uuid", true).starts_with("HTTP/1.1 101"));
        assert!(status("moz-extension://other-uuid", true).starts_with("HTTP/1.1 403"));
        assert!(status("moz-extension://other-uuid", false).starts_with("HTTP/1.1 403"));
        assert!(status("chrome-extension://abc", false).starts_with("HTTP/1.1 403"));
        assert!(status("https://evil.example", false).starts_with("HTTP/1.1 403"));
        assert!(status("null", false).starts_with("HTTP/1.1 403"));
        assert!(status("moz-extension://hud-uuid", false).starts_with("HTTP/1.1 200"));
    }

    /// Open a WebSocket as the HUD; the reader is past the 101 head.
    fn hud_socket(addr: std::net::SocketAddr) -> (TcpStream, BufReader<TcpStream>) {
        let mut stream = TcpStream::connect(addr).unwrap();
        let request = format!(
            "GET / HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nOrigin: moz-extension://0d9f-test\r\n\r\n",
            addr.port()
        );
        stream.write_all(request.as_bytes()).unwrap();
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        loop {
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            if line == "\r\n" {
                break;
            }
        }
        (stream, reader)
    }

    /// One short server frame: (opcode, payload).
    fn server_frame(reader: &mut BufReader<TcpStream>) -> (u8, Vec<u8>) {
        let mut head = [0u8; 2];
        reader.read_exact(&mut head).unwrap();
        let len = match head[1] {
            126 => {
                let mut b = [0u8; 2];
                reader.read_exact(&mut b).unwrap();
                u16::from_be_bytes(b) as usize
            }
            n => n as usize,
        };
        let mut body = vec![0u8; len];
        reader.read_exact(&mut body).unwrap();
        (head[0] & 0x0F, body)
    }

    #[test]
    fn websocket_fragments_survive_a_ping_and_broken_frames_get_a_close_code() {
        let (addr, _srv) = live();
        let (mut stream, mut reader) = hud_socket(addr);
        let mask = [5, 6, 7, 8];
        let request = br#"{"jsonrpc":"2.0","id":4,"method":"ping"}"#;
        let (first, rest) = request.split_at(10);
        stream
            .write_all(&ws::encode_client_frame(0x1, false, first, mask))
            .unwrap();
        stream
            .write_all(&ws::encode_client_frame(0x9, true, b"hi", mask))
            .unwrap();
        stream
            .write_all(&ws::encode_client_frame(0x0, true, rest, mask))
            .unwrap();
        assert_eq!(server_frame(&mut reader), (0xA, b"hi".to_vec()), "the pong");
        let (opcode, body) = server_frame(&mut reader);
        assert_eq!(opcode, 0x1);
        assert!(
            String::from_utf8(body).unwrap().contains("pong"),
            "the whole request was answered"
        );
        // Text that is not UTF-8: close 1007, then the hang-up.
        stream
            .write_all(&ws::encode_client_frame(0x1, true, &[b'{', 0xFF], mask))
            .unwrap();
        assert_eq!(
            server_frame(&mut reader),
            (0x8, 1007u16.to_be_bytes().to_vec())
        );
        // A bad close code: 1002.
        let (mut stream, mut reader) = hud_socket(addr);
        stream
            .write_all(&ws::encode_client_frame(
                0x8,
                true,
                &999u16.to_be_bytes(),
                mask,
            ))
            .unwrap();
        assert_eq!(
            server_frame(&mut reader),
            (0x8, 1002u16.to_be_bytes().to_vec())
        );
    }

    #[test]
    fn websocket_round_trip_from_an_extension_origin() {
        let (addr, srv) = live();
        let mut stream = TcpStream::connect(addr).unwrap();
        let request = format!(
            "GET / HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nOrigin: moz-extension://0d9f-test\r\n\r\n",
            addr.port()
        );
        stream.write_all(request.as_bytes()).unwrap();
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        let mut status = String::new();
        reader.read_line(&mut status).unwrap();
        assert!(status.starts_with("HTTP/1.1 101"), "{status}");
        let mut saw_accept = false;
        loop {
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            if line.contains("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=") {
                saw_accept = true;
            }
            if line == "\r\n" {
                break;
            }
        }
        assert!(saw_accept);
        let payload =
            br#"{"jsonrpc":"2.0","id":7,"method":"capability.execute","params":{"id":"m11"}}"#;
        stream
            .write_all(&ws::encode_client_frame(0x1, true, payload, [3, 1, 4, 1]))
            .unwrap();
        let mut head = [0u8; 2];
        reader.read_exact(&mut head).unwrap();
        assert_eq!(head[0], 0x81);
        let len = match head[1] {
            126 => {
                let mut b = [0u8; 2];
                reader.read_exact(&mut b).unwrap();
                u16::from_be_bytes(b) as usize
            }
            127 => {
                let mut b = [0u8; 8];
                reader.read_exact(&mut b).unwrap();
                u64::from_be_bytes(b) as usize
            }
            n => n as usize,
        };
        let mut body = vec![0u8; len];
        reader.read_exact(&mut body).unwrap();
        let reply = Json::parse(std::str::from_utf8(&body).unwrap()).unwrap();
        assert_eq!(reply["id"], Json::Number(7.0));
        assert!(reply.get("result").is_some());
        let clients = &srv.health()["clients"];
        assert_eq!(clients["websocket"], Json::Number(1.0));
        assert_eq!(clients["extension"], Json::Number(1.0));
    }

    /// Read one server text frame (unmasked) from a test WebSocket.
    fn read_server_text(reader: &mut BufReader<TcpStream>) -> Json {
        let mut head = [0u8; 2];
        reader.read_exact(&mut head).unwrap();
        assert_eq!(head[0], 0x81, "a text frame");
        let len = match head[1] {
            126 => {
                let mut b = [0u8; 2];
                reader.read_exact(&mut b).unwrap();
                u16::from_be_bytes(b) as usize
            }
            127 => {
                let mut b = [0u8; 8];
                reader.read_exact(&mut b).unwrap();
                u64::from_be_bytes(b) as usize
            }
            n => n as usize,
        };
        let mut body = vec![0u8; len];
        reader.read_exact(&mut body).unwrap();
        Json::parse(std::str::from_utf8(&body).unwrap()).unwrap()
    }

    #[test]
    fn websocket_clients_receive_pushed_notifications() {
        let (addr, srv) = live();
        let mut stream = TcpStream::connect(addr).unwrap();
        let request = format!(
            "GET / HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
            addr.port()
        );
        stream.write_all(request.as_bytes()).unwrap();
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        loop {
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            if line == "\r\n" {
                break;
            }
        }
        let send = |s: &mut TcpStream, text: &str| {
            s.write_all(&ws::encode_client_frame(
                0x1,
                true,
                text.as_bytes(),
                [7, 7, 7, 7],
            ))
            .unwrap()
        };
        send(
            &mut stream,
            r#"{"jsonrpc":"2.0","id":1,"method":"events.subscribe","params":{"topics":["traps","vault","nope"]}}"#,
        );
        let reply = read_server_text(&mut reader);
        assert_eq!(reply["id"], Json::Number(1.0));
        assert_eq!(
            reply["result"]["topics"],
            Json::strings(vec!["traps", "vault"])
        );
        assert_eq!(srv.subscriber_count(), 1);
        // Another client (here: a direct call) pushes an error: it arrives.
        srv.handle_text(r#"{"jsonrpc":"2.0","id":2,"method":"traps.push","params":{"trap":{"level":"error","message":"boom","source":"http://localhost:3000/a.js"}}}"#);
        let note = read_server_text(&mut reader);
        assert_eq!(note["method"], Json::String("traps.new".into()));
        assert!(note.get("id").is_none(), "a notification has no id");
        assert!(note["params"]["traps"].to_string().contains("boom"));
        srv.handle_text(r#"{"jsonrpc":"2.0","id":3,"method":"vault.remove","params":{"name":"does-not-exist"}}"#);
        srv.handle_text(r#"{"jsonrpc":"2.0","id":4,"method":"vault.upsert","params":{"entry":{"name":"e2e-rule","kind":"rule","body":"Be brief."}}}"#);
        let changed = read_server_text(&mut reader);
        assert_eq!(changed["method"], Json::String("vault.changed".into()));
        assert_eq!(changed["params"]["name"], Json::String("e2e-rule".into()));
        // Over HTTP or a line connection, subscribing is refused clearly.
        let plain =
            srv.handle_text(r#"{"jsonrpc":"2.0","id":5,"method":"events.subscribe","params":{}}"#);
        assert!(plain.contains("needs a WebSocket"), "{plain}");
        drop(reader);
        drop(stream);
    }

    #[test]
    fn oversized_http_request_heads_are_refused() {
        let listener = bind_loopback(0).unwrap();
        let addr = listener.local_addr().unwrap();
        let serving = server();
        thread::spawn(move || {
            let _ = serving.serve(listener);
        });
        let http = |extra: &str| {
            let mut s = TcpStream::connect(addr).unwrap();
            let body = r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;
            let _ = write!(
                s,
                "POST /rpc HTTP/1.1\r\nHost: 127.0.0.1\r\n{extra}Content-Length: {}\r\n\r\n{body}",
                body.len()
            );
            let mut out = String::new();
            let _ = s.read_to_string(&mut out);
            out
        };
        // Up to MAX_HEADER_LINES lines is fine, one more is refused.
        let fill = |n: usize| (0..n).map(|i| format!("X-H{i}: v\r\n")).collect::<String>();
        assert!(http(&fill(MAX_HEADER_LINES - 3)).contains("pong"));
        assert!(http(&fill(MAX_HEADER_LINES + 1)).starts_with("HTTP/1.1 431"));
        // A header line longer than MAX_HEADER_LINE gets no answer.
        let long = format!("X-Long: {}\r\n", "a".repeat(MAX_HEADER_LINE + 1));
        assert!(!http(&long).contains("pong"));
    }

    #[test]
    fn an_http_body_that_is_not_utf8_is_a_parse_error() {
        let listener = bind_loopback(0).unwrap();
        let addr = listener.local_addr().unwrap();
        let serving = server();
        thread::spawn(move || {
            let _ = serving.serve(listener);
        });
        let post = |body: &[u8]| {
            let mut s = TcpStream::connect(addr).unwrap();
            let head = format!(
                "POST /rpc HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: {}\r\n\r\n",
                body.len()
            );
            s.write_all(head.as_bytes()).unwrap();
            s.write_all(body).unwrap();
            let mut out = String::new();
            let _ = s.read_to_string(&mut out);
            out
        };
        // A method name with a byte that is not UTF-8: a lossy decode used
        // to turn it into U+FFFD and run the request anyway.
        let mut bad = br#"{"jsonrpc":"2.0","id":1,"method":"ping","params":{"x":""#.to_vec();
        bad.extend_from_slice(&[0xff, b'"', b'}', b'}']);
        let out = post(&bad);
        assert!(out.contains("-32700"), "{out}");
        assert!(out.contains("not UTF-8"), "{out}");
        assert!(!out.contains("pong"), "{out}");
        assert!(post(br#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#).contains("pong"));
    }

    #[test]
    fn a_client_token_guards_non_browser_clients() {
        let listener = bind_loopback(0).unwrap();
        let addr = listener.local_addr().unwrap();
        let srv = server().with_client_token("s3cret-token".into());
        let serving = srv.clone();
        thread::spawn(move || {
            let _ = serving.serve(listener);
        });
        let http = |extra: &str| {
            let mut s = TcpStream::connect(addr).unwrap();
            let body = r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;
            write!(
                s,
                "POST /rpc HTTP/1.1\r\nHost: 127.0.0.1\r\n{extra}Content-Length: {}\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
            let mut out = String::new();
            let _ = s.read_to_string(&mut out);
            out
        };
        assert!(http("").starts_with("HTTP/1.1 401"), "no token");
        assert!(http("Authorization: Bearer wrong\r\n").starts_with("HTTP/1.1 401"));
        assert!(http("Authorization: Bearer s3cret-token\r\n").contains("pong"));
        // The HUD (an allowed extension) needs no token.
        assert!(http("Origin: moz-extension://abc\r\n").contains("pong"));
        // Line clients authenticate first; a wrong token closes the line.
        let line = |first: &str| {
            let mut s = TcpStream::connect(addr).unwrap();
            s.write_all(
                format!("{first}\n{{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"ping\"}}\n")
                    .as_bytes(),
            )
            .unwrap();
            s.shutdown(std::net::Shutdown::Write).unwrap();
            let mut out = String::new();
            let _ = s.read_to_string(&mut out);
            out
        };
        let good =
            line(r#"{"jsonrpc":"2.0","id":1,"method":"auth","params":{"token":"s3cret-token"}}"#);
        assert!(
            good.contains("authorized") && good.contains("pong"),
            "{good}"
        );
        let bad = line(r#"{"jsonrpc":"2.0","id":1,"method":"modules.list"}"#);
        assert!(bad.contains("-32001") && !bad.contains("pong"), "{bad}");
        // A ping stays open (liveness), without unlocking anything else.
        let ping = line(r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#);
        assert!(ping.contains("pong"), "{ping}");
        assert!(
            srv.token_ok(Some("s3cret-token"))
                && !srv.token_ok(Some("s3cret-tokenX"))
                && !srv.token_ok(None)
        );
        assert!(
            server().token_ok(None),
            "no token configured: open to loopback clients"
        );
    }

    #[test]
    fn without_a_token_outside_programs_may_only_read() {
        let listener = bind_loopback(0).unwrap();
        let addr = listener.local_addr().unwrap();
        let srv = server().read_only_without_token(true);
        let serving = srv.clone();
        thread::spawn(move || {
            let _ = serving.serve(listener);
        });
        let line = |method: &str| {
            let mut s = TcpStream::connect(addr).unwrap();
            s.write_all(
                format!("{{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"{method}\",\"params\":{{\"entry\":{{\"title\":\"t\",\"body\":\"b\"}}}}}}\n")
                    .as_bytes(),
            )
            .unwrap();
            s.shutdown(std::net::Shutdown::Write).unwrap();
            let mut out = String::new();
            let _ = s.read_to_string(&mut out);
            out
        };
        // Reading stays open, with no token at all.
        assert!(line("ping").contains("pong"));
        assert!(line("capability.list").contains("\"result\""));
        // Changing or running anything does not.
        for method in ["vault.upsert", "traps.push", "capability.execute"] {
            let out = line(method);
            assert!(
                out.contains("-32001") && out.contains("daemon_token"),
                "{method}: {out}"
            );
        }
        // The HUD (an allowed extension) keeps every method.
        let mut s = TcpStream::connect(addr).unwrap();
        let body = r#"{"jsonrpc":"2.0","id":1,"method":"traps.push","params":{"trap":{"level":"error","message":"x"}}}"#;
        write!(
            s,
            "POST /rpc HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: moz-extension://abc\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        )
        .unwrap();
        let mut out = String::new();
        let _ = s.read_to_string(&mut out);
        assert!(!out.contains("-32001"), "{out}");
        // With a token, the option changes nothing: token holders do all.
        assert!(!srv
            .clone()
            .with_client_token("t".into())
            .anonymous_read_only());
        assert!(srv.anonymous_read_only());
        assert!(!server().anonymous_read_only(), "off by default");
    }

    #[test]
    fn websocket_from_a_website_is_forbidden() {
        let (addr, _) = live();
        let mut stream = TcpStream::connect(addr).unwrap();
        let request = format!(
            "GET / HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: x3JJHMbDL1EzLkh9GBhXDw==\r\nOrigin: https://evil.example\r\n\r\n",
            addr.port()
        );
        stream.write_all(request.as_bytes()).unwrap();
        assert!(read_http(&mut stream).starts_with("HTTP/1.1 403"));
    }

    #[test]
    fn http_health_and_rpc() {
        let (addr, _) = live();
        let mut stream = TcpStream::connect(addr).unwrap();
        stream
            .write_all(b"GET /health HTTP/1.1\r\nHost: localhost\r\n\r\n")
            .unwrap();
        let reply = read_http(&mut stream);
        assert!(reply.starts_with("HTTP/1.1 200"), "{reply}");
        assert!(reply.contains("\"capability_count\":15"), "{reply}");

        let body = r#"{"jsonrpc":"2.0","id":3,"method":"capability.list"}"#;
        let mut stream = TcpStream::connect(addr).unwrap();
        let request = format!(
            "POST /rpc HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        );
        stream.write_all(request.as_bytes()).unwrap();
        let reply = read_http(&mut stream);
        assert!(reply.starts_with("HTTP/1.1 200"), "{reply}");
        assert!(reply.contains("\"m15\""), "{reply}");

        let mut stream = TcpStream::connect(addr).unwrap();
        stream
            .write_all(b"GET /health HTTP/1.1\r\nHost: rebind.example\r\n\r\n")
            .unwrap();
        assert!(read_http(&mut stream).starts_with("HTTP/1.1 421"));
    }
}
