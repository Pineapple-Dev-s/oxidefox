//! `browser.*` JSON-RPC methods served by the launcher's in-process daemon,
//! so the HUD's settings page can read and change `config.json` and restart
//! the browser:
//!
//! | Method                 | Params                              | Result                         |
//! |------------------------|-------------------------------------|--------------------------------|
//! | `browser.info`         | —                                   | versions, paths, engine        |
//! | `browser.config.get`   | —                                   | [`BrowserHost::snapshot`]      |
//! | `browser.config.set`   | `{ "values": { key: value, … } }`   | snapshot after the change      |
//! | `browser.config.reset` | —                                   | snapshot with the defaults     |
//! | `browser.restart`      | —                                   | `{ "restarting": true }`       |
//! | `browser.default.get`  | —                                   | `{ supported, isDefault }`     |
//! | `browser.default.set`  | —                                   | `{ isDefault, confirmInSettings }` |
//! | `browser.update.get`   | —                                   | `{ state, message, pending, waitingFor, history, current, supported, progress }` |
//! | `browser.backup.list`  | —                                   | `{ backups: [{ name, label, taken, bytes }], pending, lastError }` |
//! | `browser.backup.request` | `{ action: "backup" \| "restore" \| "cancel", name? }` | like `browser.backup.list`; runs at the next restart |
//! | `browser.folder.open`  | `{ which: "data" \| "log" }`          | `{ opened, path }`             |
//! | `browser.update.start` | —                                   | starts check + download + stage |
//! | `browser.update.cancel`| —                                   | `{ cancelled }` (resumable)  |
//! | `browser.memory`       | —                                   | `{ running, processes, bytes, measure }` |
//! | `browser.disk`         | —                                   | `{ freeBytes, low, critical }` for the profile's disk (`freeBytes: null` when unknown) |
//! | `browser.users.get`    | —                                   | `{ current, users, canOpen }`  |
//! | `browser.users.create` | `{ name }`                          | like `browser.users.get`, plus `created` |
//! | `browser.users.open`   | `{ name }` (`"default"`: the main profile; `{ name: "guest", guest: true }`: a guest session) | `{ opened }` |
//! | `browser.users.remove` | `{ name }` (not the main or current one) | the profiles, `keptIn` |
//! | `browser.users.duplicate` | `{ from, name }` (`from` must be closed) | the profiles, `created` |
//!
//! `browser.config.set` validates every value first and writes nothing if
//! one is invalid. `browser.restart` only raises a flag: the HUD then closes
//! the browser windows, Gecko exits with the session saved, and the launcher
//! applies the new settings and starts Gecko again.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use oxidefox_daemon::server::{HostMethods, ERR_INVALID_PARAMS};
use oxidefox_protocol::json::Json;

use crate::config::{self, Config, DOH_RESOLVERS, KEYS, SEARCH_ENGINES};
use crate::default_browser::{self, Registered};

/// Error code for an I/O failure while saving the settings.
pub const ERR_SAVE_FAILED: i64 = -32010;
/// Tor Browser is not installed or did not start (`browser.tor.open`).
pub const ERR_TOR_MISSING: i64 = -32011;
/// The AI assistant may not use the API key yet (`browser.ai.allow` first),
/// or no provider is set.
pub const ERR_AI_NOT_ALLOWED: i64 = -32012;
/// The AI provider could not be reached or refused the request.
pub const ERR_AI_FAILED: i64 = -32013;
/// The agent is blocked after three denied prompts, or agent actions are
/// unavailable (an installed Firefox does not read OxideFox's policies).
pub const ERR_AGENT_REFUSED: i64 = -32014;
/// Nobody answered the agent's request in time (the user did not decide,
/// or the browser is closed).
pub const ERR_AGENT_TIMEOUT: i64 = -32015;
/// The API sandbox's request got no answer (`browser.http.send`).
pub const ERR_HTTP_FAILED: i64 = -32016;
/// An outside program (not the HUD) asked for what only the user may do.
pub const ERR_OUTSIDE_REFUSED: i64 = -32017;
/// The user declined, in the browser, what an outside program asked.
pub const ERR_OUTSIDE_DECLINED: i64 = -32018;

/// The name outside programs' confirmations go under in the agent bridge:
/// after three declined in a row they are blocked, until the user allows
/// them again from the sidebar like any agent.
pub const OUTSIDE_AGENT: &str = "outside-program";
/// How long an outside program's `act` call waits for the user.
pub const OUTSIDE_CONFIRM_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);

/// Interface languages offered by the settings page (Mozilla language packs
/// bundled with the engine, plus English).
pub const LANGUAGES: &[(&str, &str)] = &[
    ("auto", "Automatic (system)"),
    ("fr", "Français"),
    ("en-US", "English"),
    ("es-ES", "Español"),
    ("de", "Deutsch"),
    ("it", "Italiano"),
    ("pt-BR", "Português (Brasil)"),
    ("nl", "Nederlands"),
    ("pl", "Polski"),
];

/// State shared between the daemon thread and the launcher.
pub struct BrowserHost {
    config_file: PathBuf,
    info: Json,
    applied: Mutex<Config>,
    restart: Arc<AtomicBool>,
    safe_mode: AtomicBool,
    browser_exe: Option<PathBuf>,
    /// Self-update progress: (state, message); state is `idle`,
    /// `checking`, `downloading`, `ready`, `uptodate` or `error`.
    update: Arc<Mutex<(String, String)>>,
    /// The archive being downloaded and its full size, for the progress.
    download: Arc<Mutex<Option<(String, u64)>>>,
    /// How long the AI assistant may still use the API key.
    ai_session: Mutex<crate::ai::Session>,
    /// Agents' requests on real tabs, handed to the HUD.
    agents: crate::agent_bridge::Bridge,
}

impl BrowserHost {
    /// A host for `config_file`; `applied` is the config the running
    /// browser was started with; `info` is returned by `browser.info`.
    pub fn new(config_file: PathBuf, applied: Config, info: Json) -> Self {
        BrowserHost {
            config_file,
            info,
            applied: Mutex::new(applied),
            restart: Arc::new(AtomicBool::new(false)),
            safe_mode: AtomicBool::new(false),
            browser_exe: None,
            update: Arc::new(Mutex::new(("idle".into(), String::new()))),
            download: Arc::new(Mutex::new(None)),
            ai_session: Mutex::new(crate::ai::Session::default()),
            agents: crate::agent_bridge::Bridge::new(None),
        }
    }

    /// Hand agents' requests to the HUD that proves itself with `secret`
    /// (written to the policies of the bundled engine).
    pub fn with_agent_secret(mut self, secret: Option<String>) -> Self {
        self.agents = crate::agent_bridge::Bridge::new(secret);
        self
    }

    /// `browser.agent.act`: queue an agent's request for the HUD and wait
    /// for what the user allowed and the page answered.
    fn agent_act(&self, params: &Json) -> Result<Json, (i64, String)> {
        use crate::agent_bridge::{valid_agent, Refusal, DEFAULT_TIMEOUT, MAX_TIMEOUT};
        let agent = match params.get("agent") {
            Some(Json::String(a)) if valid_agent(a) => a.clone(),
            _ => {
                return Err((
                    ERR_INVALID_PARAMS,
                    "`agent` must name the agent: 1 to 40 letters, digits, `.`, `_` or `-`".into(),
                ))
            }
        };
        let request = crate::agent_bridge::request_from_params(params)
            .map_err(|e| (ERR_INVALID_PARAMS, e))?;
        let timeout = match params.get("timeoutMs") {
            None | Some(Json::Null) => DEFAULT_TIMEOUT,
            Some(Json::Number(ms)) if *ms >= 1000.0 => {
                std::time::Duration::from_millis(*ms as u64).min(MAX_TIMEOUT)
            }
            Some(_) => {
                return Err((
                    ERR_INVALID_PARAMS,
                    "`timeoutMs` must be at least 1000".into(),
                ))
            }
        };
        let actions = match request.get("actions") {
            Some(Json::Array(list)) => list.len(),
            _ => 0,
        };
        let target = match request.get("open") {
            // Only the site goes to the log, never the path or the query.
            Some(Json::String(url)) => url
                .split("://")
                .nth(1)
                .and_then(|rest| rest.split(['/', '?', '#']).next())
                .unwrap_or("")
                .to_string(),
            _ => "active tab".to_string(),
        };
        let outcome = self.agents.submit(&agent, request, timeout);
        let status = match &outcome {
            Ok(_) => "answered",
            Err(Refusal::Blocked) => "blocked",
            Err(Refusal::Timeout) => "timeout",
            Err(_) => "refused",
        };
        let entry = Json::obj(vec![
            ("action", Json::String("agent.act".into())),
            ("target", Json::String(target)),
            ("status", Json::String(status.into())),
            ("reason", Json::String(format!("{actions} actions"))),
            ("agent", Json::String(agent.clone())),
        ]);
        let _ = crate::agent_log::append(&self.data_dir(), &entry, crate::agent_log::now_ms());
        outcome.map_err(|refusal| match refusal {
            Refusal::Blocked => (
                ERR_AGENT_REFUSED,
                format!("agent `{agent}` is blocked after three denied prompts; the user can allow it again from the OxideFox sidebar"),
            ),
            Refusal::Unavailable => (
                ERR_AGENT_REFUSED,
                "agent actions need OxideFox's own engine (an installed Firefox does not read OxideFox's policies)".into(),
            ),
            Refusal::Busy => (
                ERR_AGENT_REFUSED,
                "too many agent requests are already waiting for the user".into(),
            ),
            Refusal::Timeout => (
                ERR_AGENT_TIMEOUT,
                "no answer in time: the user did not decide, or OxideFox is closed".into(),
            ),
        })
    }

    /// The HUD's own methods (`browser.agent.next`, `.done`, `.unblock`)
    /// need the per-launch secret.
    fn hud_only(&self, params: &Json) -> Result<(), (i64, String)> {
        match params.get("secret") {
            Some(Json::String(s)) if self.agents.is_hud(s) => Ok(()),
            _ => Err((
                ERR_AGENT_REFUSED,
                "only the OxideFox HUD may call this method".into(),
            )),
        }
    }

    /// `browser.agent.next`: the next agent request, or `null` after
    /// `waitMs` (at most 25 s).
    fn agent_next(&self, params: &Json) -> Result<Json, (i64, String)> {
        self.hud_only(params)?;
        let wait = match params.get("waitMs") {
            Some(Json::Number(ms)) if *ms >= 0.0 => std::time::Duration::from_millis(*ms as u64),
            _ => std::time::Duration::from_secs(0),
        };
        Ok(self.agents.next(wait).unwrap_or(Json::Null))
    }

    /// `browser.agent.done`: the HUD's answer to a request.
    fn agent_done(&self, params: &Json) -> Result<Json, (i64, String)> {
        self.hud_only(params)?;
        let count = |key: &str| match params.get(key) {
            Some(Json::Number(n)) if *n >= 0.0 => (*n as u32).min(100),
            _ => 0,
        };
        let id = match params.get("id") {
            Some(Json::Number(n)) if *n >= 1.0 => *n as u64,
            _ => return Err((ERR_INVALID_PARAMS, "`id` must be a request id".into())),
        };
        let agent = match params.get("agent") {
            Some(Json::String(a)) => a.clone(),
            _ => return Err((ERR_INVALID_PARAMS, "`agent` is required".into())),
        };
        let result = params.get("result").cloned().unwrap_or(Json::Null);
        let blocked = self
            .agents
            .done(id, &agent, result, count("denied"), count("allowed"));
        Ok(Json::obj(vec![
            ("accepted", Json::Bool(blocked.is_some())),
            ("blocked", Json::Bool(blocked == Some(true))),
        ]))
    }

    /// `browser.agent.unblock`: let a blocked agent ask again.
    fn agent_unblock(&self, params: &Json) -> Result<Json, (i64, String)> {
        self.hud_only(params)?;
        let agent = match params.get("agent") {
            Some(Json::String(a)) => a.clone(),
            _ => return Err((ERR_INVALID_PARAMS, "`agent` is required".into())),
        };
        let was = self.agents.unblock(&agent);
        let entry = Json::obj(vec![
            ("action", Json::String("agent.unblock".into())),
            ("status", Json::String("allowed".into())),
            ("agent", Json::String(agent)),
        ]);
        let _ = crate::agent_log::append(&self.data_dir(), &entry, crate::agent_log::now_ms());
        Ok(Json::obj(vec![("unblocked", Json::Bool(was))]))
    }

    /// `browser.ai.get`: the provider, whether a key is stored (never the
    /// key), how it is protected, and the seconds left in the session.
    fn ai_get(&self) -> Json {
        let c = config::load(&self.config_file).config;
        let left = self
            .ai_session
            .lock()
            .map_or(0, |s| s.remaining(std::time::Instant::now()));
        Json::obj(vec![
            ("endpoint", Json::String(c.ai_endpoint.clone())),
            ("model", Json::String(c.ai_model.clone())),
            ("host", Json::String(crate::ai::host(&c.ai_endpoint))),
            ("local", Json::Bool(crate::ai::is_local(&c.ai_endpoint))),
            (
                "keyStored",
                Json::Bool(crate::ai::has_key(&self.data_dir())),
            ),
            ("protection", Json::String(crate::ai::protection().into())),
            ("allowedSeconds", Json::Number(left as f64)),
        ])
    }

    /// `browser.ai.key.set`: store the key (encrypted); it is never returned.
    fn ai_key_set(&self, params: &Json) -> Result<Json, (i64, String)> {
        let Some(Json::String(key)) = params.get("key") else {
            return Err((ERR_INVALID_PARAMS, "key must be a string".into()));
        };
        if !crate::ai::valid_key(key.trim()) {
            return Err((
                ERR_INVALID_PARAMS,
                "that does not look like an API key (8–512 visible characters, no spaces or quotes)"
                    .into(),
            ));
        }
        crate::ai::save_key(&self.data_dir(), key).map_err(|e| (ERR_SAVE_FAILED, e))?;
        Ok(self.ai_get())
    }

    /// `browser.ai.key.clear`: delete the key and end the session.
    fn ai_key_clear(&self) -> Json {
        if let Ok(mut s) = self.ai_session.lock() {
            s.revoke();
        }
        let removed = crate::ai::forget_key(&self.data_dir());
        let mut out = self.ai_get();
        out["removed"] = Json::Bool(removed);
        out
    }

    /// `browser.ai.allow`: let the assistant use the key for `minutes`
    /// (`0` withdraws it). The browser calls it after the user agreed.
    fn ai_allow(&self, params: &Json) -> Result<Json, (i64, String)> {
        let minutes = match params.get("minutes") {
            Some(Json::Number(n)) if n.is_finite() && *n >= 0.0 && n.fract() == 0.0 => *n as u64,
            _ => return Err((ERR_INVALID_PARAMS, "minutes must be a whole number".into())),
        };
        {
            let mut s = self
                .ai_session
                .lock()
                .map_err(|_| (ERR_AI_FAILED, "session lock poisoned".to_string()))?;
            if minutes == 0 {
                s.revoke();
            } else {
                s.allow(minutes, std::time::Instant::now())
                    .map_err(|e| (ERR_INVALID_PARAMS, e))?;
            }
        }
        Ok(self.ai_get())
    }

    /// `browser.ai.chat`: send `messages` to the provider and return its
    /// reply. The key is used only during an allowed session; every request
    /// is written to the agent log (provider and size, never the content).
    fn ai_chat(&self, params: &Json) -> Result<Json, (i64, String)> {
        let c = config::load(&self.config_file).config;
        if c.ai_endpoint.is_empty() || c.ai_model.is_empty() {
            return Err((
                ERR_AI_NOT_ALLOWED,
                "choose an AI provider and a model in the assistant first".into(),
            ));
        }
        let messages = crate::ai::messages(params.get("messages").unwrap_or(&Json::Null))
            .map_err(|e| (ERR_INVALID_PARAMS, e))?;
        let dir = self.data_dir();
        let key = crate::ai::load_key(&dir);
        if crate::ai::has_key(&dir) && key.is_none() {
            return Err((
                ERR_AI_FAILED,
                "the stored API key cannot be read on this PC or account; save it again".into(),
            ));
        }
        if key.is_some() {
            let allowed = self
                .ai_session
                .lock()
                .is_ok_and(|s| s.allowed(std::time::Instant::now()));
            if !allowed {
                return Err((
                    ERR_AI_NOT_ALLOWED,
                    "allow the assistant to use your API key first".into(),
                ));
            }
        }
        let chars: usize = messages.iter().map(|(_, m)| m.chars().count()).sum();
        let result = crate::ai::chat(&c.ai_endpoint, &c.ai_model, key.as_deref(), &messages);
        let entry = Json::obj(vec![
            ("action", Json::String("ai.chat".into())),
            ("target", Json::String(crate::ai::host(&c.ai_endpoint))),
            (
                "status",
                Json::String(if result.is_ok() { "sent" } else { "failed" }.into()),
            ),
            (
                "reason",
                Json::String(format!("{chars} characters, model {}", c.ai_model)),
            ),
            ("agent", Json::String("assistant".into())),
        ]);
        let _ = crate::agent_log::append(&dir, &entry, crate::agent_log::now_ms());
        result.map(|r| r.to_json()).map_err(|e| (ERR_AI_FAILED, e))
    }

    fn data_dir(&self) -> PathBuf {
        self.config_file
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_default()
    }

    /// `browser.agent.log`: record one agent action (typed text is reduced
    /// to its length).
    fn agent_log(&self, params: &Json) -> Result<Json, (i64, String)> {
        let entry = params.get("entry").unwrap_or(params);
        crate::agent_log::append(&self.data_dir(), entry, crate::agent_log::now_ms()).map_err(|e| {
            let code = if e.contains("must be") {
                ERR_INVALID_PARAMS
            } else {
                ERR_SAVE_FAILED
            };
            (code, e)
        })
    }

    /// `browser.agent.log.get`: the newest entries, newest first.
    fn agent_log_get(&self, params: &Json) -> Result<Json, (i64, String)> {
        let limit = match params.get("limit") {
            None | Some(Json::Null) => crate::agent_log::DEFAULT_LIMIT,
            Some(Json::Number(n)) if n.is_finite() && *n >= 1.0 => *n as usize,
            Some(_) => return Err((ERR_INVALID_PARAMS, "limit must be a positive number".into())),
        };
        let entries = crate::agent_log::read(&self.data_dir(), limit);
        Ok(Json::obj(vec![
            ("count", Json::Number(entries.len() as f64)),
            ("entries", Json::Array(entries)),
            (
                "file",
                Json::String(
                    self.data_dir()
                        .join(crate::agent_log::FILE)
                        .display()
                        .to_string(),
                ),
            ),
        ]))
    }

    /// The OxideFox profiles: the current one (`null`: the main profile),
    /// the extra ones, and whether this launcher can start another.
    fn users_get(&self) -> Json {
        let env = |name: &str| std::env::var(name).ok();
        Json::obj(vec![
            (
                "current",
                crate::launch::current_user(&env).map_or(Json::Null, Json::String),
            ),
            (
                "users",
                Json::Array(
                    crate::launch::list_users(&env)
                        .into_iter()
                        .map(Json::String)
                        .collect(),
                ),
            ),
            ("canOpen", Json::Bool(self.browser_exe.is_some())),
        ])
    }

    fn user_name(params: &Json) -> Result<String, (i64, String)> {
        match params.get("name") {
            Some(Json::String(name)) => Ok(name.trim().to_string()),
            _ => Err((ERR_INVALID_PARAMS, "name must be a string".into())),
        }
    }

    /// Create a profile with Start-menu and desktop shortcuts.
    fn users_create(&self, params: &Json) -> Result<Json, (i64, String)> {
        let name = Self::user_name(params)?;
        let env = |name: &str| std::env::var(name).ok();
        let icon = self
            .browser_exe
            .as_deref()
            .and_then(Path::parent)
            .map(|dir| dir.join("gecko/browser/chrome/icons/default/default128.png"))
            .filter(|icon| !cfg!(windows) && icon.is_file());
        let launcher = self
            .browser_exe
            .as_deref()
            .map(|exe| (exe, icon.as_deref()));
        let created = crate::users::create(&env, &name, launcher, true)
            .map_err(|err| (ERR_INVALID_PARAMS, err))?;
        let mut reply = self.users_get();
        if let Json::Object(fields) = &mut reply {
            fields.insert(
                "created".into(),
                Json::obj(vec![
                    ("name", Json::String(name)),
                    ("dir", Json::String(created.dir.display().to_string())),
                    ("shortcuts", Json::Number(created.shortcuts.len() as f64)),
                ]),
            );
        }
        Ok(reply)
    }

    /// Copy a profile (`from`, `"default"`: the main one) into a new one
    /// (`name`), see [`crate::users::duplicate`].
    fn users_duplicate(&self, params: &Json) -> Result<Json, (i64, String)> {
        let name = Self::user_name(params)?;
        let from = match params.get("from") {
            Some(Json::String(f)) if !f.eq_ignore_ascii_case("default") => {
                Some(f.trim().to_string())
            }
            Some(Json::String(_)) | None => None,
            _ => return Err((ERR_INVALID_PARAMS, "from must be a string".into())),
        };
        let env = |name: &str| std::env::var(name).ok();
        let launcher = self.browser_exe.as_deref().map(|exe| (exe, None));
        let created = crate::users::duplicate(&env, from.as_deref(), &name, launcher)
            .map_err(|err| (ERR_INVALID_PARAMS, err))?;
        let mut reply = self.users_get();
        if let Json::Object(fields) = &mut reply {
            fields.insert(
                "created".into(),
                Json::obj(vec![
                    ("name", Json::String(name)),
                    ("dir", Json::String(created.dir.display().to_string())),
                ]),
            );
        }
        Ok(reply)
    }

    /// Remove another profile (its data is kept aside, see
    /// [`crate::users::remove`]).
    fn users_remove(&self, params: &Json) -> Result<Json, (i64, String)> {
        let name = Self::user_name(params)?;
        let env = |name: &str| std::env::var(name).ok();
        let current = crate::launch::current_user(&env);
        let kept = crate::users::remove(&env, &name, current.as_deref())
            .map_err(|err| (ERR_INVALID_PARAMS, err))?;
        let mut reply = self.users_get();
        if let Json::Object(fields) = &mut reply {
            fields.insert("keptIn".into(), Json::String(kept.display().to_string()));
        }
        Ok(reply)
    }

    /// Start OxideFox on another profile.
    fn users_open(&self, params: &Json) -> Result<Json, (i64, String)> {
        let name = Self::user_name(params)?;
        // "guest": a throw-away session (`OxideFox --guest`).
        if name.eq_ignore_ascii_case("guest") && params.get("guest") == Some(&Json::Bool(true)) {
            let Some(exe) = self.browser_exe.as_deref() else {
                return Err((
                    ERR_INVALID_PARAMS,
                    "only the OxideFox release can open a guest session".into(),
                ));
            };
            let opened = crate::users::open_guest(exe).is_ok();
            return Ok(Json::obj(vec![("opened", Json::Bool(opened))]));
        }
        let env = |name: &str| std::env::var(name).ok();
        let target = if name.is_empty() || name.eq_ignore_ascii_case("default") {
            None
        } else {
            let found = crate::launch::list_users(&env)
                .into_iter()
                .find(|u| u.eq_ignore_ascii_case(&name));
            Some(found.ok_or((ERR_INVALID_PARAMS, format!("no profile named {name}")))?)
        };
        let Some(exe) = self.browser_exe.as_deref() else {
            return Err((
                ERR_INVALID_PARAMS,
                "only the OxideFox release can open another profile".into(),
            ));
        };
        let url = match params.get("url") {
            Some(Json::String(url)) if crate::users::movable_url(url) => Some(url.as_str()),
            Some(Json::String(_)) => {
                return Err((ERR_INVALID_PARAMS, "url must be an http(s) address".into()))
            }
            _ => None,
        };
        let opened = crate::users::open_url(exe, target.as_deref(), url).is_ok();
        Ok(Json::obj(vec![("opened", Json::Bool(opened))]))
    }

    /// Where updates are staged: shared by all OxideFox profiles.
    fn update_home(&self) -> PathBuf {
        crate::launch::shared_dir(&self.data_dir())
    }

    /// Open one of the engine's own pages (`about:logins`…), which an
    /// extension may not open, in a new tab of the running browser: the
    /// engine is started again on the same profile and hands the address to
    /// the running instance.
    fn open_page(&self, params: &Json) -> Result<Json, (i64, String)> {
        let name = match params.get("page") {
            Some(Json::String(s)) => s.as_str(),
            _ => "",
        };
        let Some(url) = internal_page(name) else {
            let names: Vec<&str> = INTERNAL_PAGES.iter().map(|(n, _)| *n).collect();
            return Err((
                ERR_INVALID_PARAMS,
                format!("page must be one of: {}", names.join(", ")),
            ));
        };
        let field = |key: &str| match self.info.get(key) {
            Some(Json::String(s)) if !s.is_empty() => Some(PathBuf::from(s)),
            _ => None,
        };
        let (Some(engine), Some(profile)) = (field("engine"), field("profile")) else {
            return Err((
                ERR_INVALID_PARAMS,
                "the engine and profile of the running browser are unknown".into(),
            ));
        };
        let opened = std::process::Command::new(&engine)
            .arg("--profile")
            .arg(&profile)
            .arg("-new-tab")
            .arg(url)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .is_ok();
        Ok(Json::obj(vec![
            ("opened", Json::Bool(opened)),
            ("url", Json::String(url.into())),
        ]))
    }

    /// Show the data folder (profile, config, backups, logs) or the launch
    /// log in the system's file manager / text viewer.
    fn open_folder(&self, params: &Json) -> Result<Json, (i64, String)> {
        let which = match params.get("which") {
            Some(Json::String(s)) => s.as_str(),
            _ => "data",
        };
        let path = match which {
            "data" => self.data_dir(),
            // The launch log of the bundled release (Windows GUI); elsewhere
            // the folder holding the logs.
            "log" => {
                let log = self.data_dir().join("launch.log");
                if log.is_file() {
                    log
                } else {
                    self.data_dir()
                }
            }
            // The bookmarks as HTML (the copy Gecko writes in the profile at
            // every exit), saved in the Downloads folder; its folder opens.
            "bookmarks" => {
                let profile = match self.info.get("profile") {
                    Some(Json::String(p)) => PathBuf::from(p),
                    _ => self.data_dir().join("profile"),
                };
                let now = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default();
                let day = crate::resilience::timestamp(now)[..10].to_string();
                let into = downloads_dir().unwrap_or_else(|| self.data_dir());
                let saved =
                    export_bookmarks(&profile, &into, &day).map_err(|e| (ERR_SAVE_FAILED, e))?;
                let opened = open_with_system(&into).is_ok();
                return Ok(Json::obj(vec![
                    ("opened", Json::Bool(opened)),
                    ("path", Json::String(saved.display().to_string())),
                ]));
            }
            _ => {
                return Err((
                    ERR_INVALID_PARAMS,
                    "which must be \"data\", \"log\" or \"bookmarks\"".into(),
                ))
            }
        };
        let opened = open_with_system(&path).is_ok();
        Ok(Json::obj(vec![
            ("opened", Json::Bool(opened)),
            ("path", Json::String(path.display().to_string())),
        ]))
    }

    fn backups(&self) -> Json {
        use crate::backup;
        let dir = backup::backups_dir(&self.data_dir());
        let list = backup::list(&dir)
            .into_iter()
            .map(|b| {
                Json::obj(vec![
                    ("label", Json::String(backup::label_of(&b.name).to_string())),
                    ("name", Json::String(b.name)),
                    ("taken", Json::Number(b.taken as f64)),
                    ("bytes", Json::Number(b.bytes as f64)),
                ])
            })
            .collect();
        let pending = match backup::pending(&dir) {
            None => Json::Null,
            Some(backup::Pending::Backup) => {
                Json::obj(vec![("action", Json::String("backup".into()))])
            }
            Some(backup::Pending::Restore(name)) => Json::obj(vec![
                ("action", Json::String("restore".into())),
                ("name", Json::String(name)),
            ]),
        };
        Json::obj(vec![
            ("backups", Json::Array(list)),
            ("pending", pending),
            (
                "lastError",
                backup::last_error(&dir).map_or(Json::Null, Json::String),
            ),
        ])
    }

    fn backup_request(&self, params: &Json) -> Result<Json, (i64, String)> {
        use crate::backup;
        let dir = backup::backups_dir(&self.data_dir());
        let text = |key: &str| match params.get(key) {
            Some(Json::String(s)) => Some(s.clone()),
            _ => None,
        };
        let action = match text("action").as_deref() {
            Some("backup") => backup::Pending::Backup,
            Some("restore") => backup::Pending::Restore(text("name").unwrap_or_default()),
            Some("cancel") => {
                backup::cancel(&dir);
                return Ok(self.backups());
            }
            _ => {
                return Err((
                    ERR_INVALID_PARAMS,
                    "action must be \"backup\", \"restore\" or \"cancel\"".into(),
                ))
            }
        };
        backup::request(&dir, &action).map_err(|err| match err.kind() {
            std::io::ErrorKind::NotFound => (ERR_INVALID_PARAMS, err.to_string()),
            _ => (ERR_SAVE_FAILED, err.to_string()),
        })?;
        Ok(self.backups())
    }

    fn update_get(&self) -> Json {
        let (state, message) = self
            .update
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| ("error".into(), String::new()));
        let pending = crate::update::pending(&self.update_home());
        let progress = match self.download.lock().ok().and_then(|g| g.clone()) {
            Some((asset, total)) if state == "downloading" => {
                let (_, received) = crate::update::downloaded(&asset, &self.update_home());
                let percent = (received.min(total) * 100)
                    .checked_div(total)
                    .map_or(0.0, |p| p as f64);
                Json::obj(vec![
                    ("received", Json::Number(received as f64)),
                    ("total", Json::Number(total as f64)),
                    ("percent", Json::Number(percent)),
                ])
            }
            _ => Json::Null,
        };
        Json::obj(vec![
            ("progress", progress),
            (
                "state",
                Json::String(if pending.is_some() && state == "idle" {
                    "ready".into()
                } else {
                    state
                }),
            ),
            ("message", Json::String(message)),
            // Another OxideFox profile runs from this folder: the update
            // installs only once every profile is closed.
            (
                "waitingFor",
                pending
                    .as_ref()
                    .and_then(|_| crate::launch::running_profile(&|n| std::env::var(n).ok()))
                    .map_or(Json::Null, Json::String),
            ),
            ("pending", pending.map_or(Json::Null, Json::String)),
            (
                "history",
                Json::Array(
                    crate::update::history(&self.update_home())
                        .into_iter()
                        .take(10)
                        .map(Json::String)
                        .collect(),
                ),
            ),
            (
                "current",
                Json::String(crate::personalize::release_version().into()),
            ),
            (
                "supported",
                Json::Bool(self.browser_exe.is_some() && crate::update::asset_suffix().is_some()),
            ),
        ])
    }

    /// `browser.update.start {previous?, auto?}`: download the newest
    /// release (or, with `previous`, the one before this version, which
    /// automatic updates then skip); it installs at the next start.
    fn update_start(&self, params: &Json) -> Result<Json, (i64, String)> {
        let previous = params.get("previous") == Some(&Json::Bool(true));
        let auto = params.get("auto") == Some(&Json::Bool(true));
        if self.browser_exe.is_none() || crate::update::asset_suffix().is_none() {
            return Err((
                ERR_INVALID_PARAMS,
                "self-update needs the OxideFox release for Windows or Linux".into(),
            ));
        }
        let flatpak = std::env::var_os("FLATPAK_ID").is_some();
        if let Some(how) = self
            .browser_exe
            .as_deref()
            .and_then(|exe| crate::update::managed_by(exe, flatpak))
        {
            return Err((ERR_INVALID_PARAMS, format!("this copy is updated by {how}")));
        }
        {
            let mut state = self
                .update
                .lock()
                .map_err(|_| (ERR_SAVE_FAILED, "busy".to_string()))?;
            if state.0 == "checking" || state.0 == "downloading" {
                return Ok(self.update_get_locked(&state));
            }
            // Already downloaded and verified: nothing more to fetch.
            if let Some(tag) = crate::update::pending(&self.update_home()).filter(|_| !previous) {
                *state = ("ready".into(), tag);
                return Ok(self.update_get_locked(&state));
            }
            *state = ("checking".into(), String::new());
        }
        let shared = Arc::clone(&self.update);
        let download = Arc::clone(&self.download);
        let data = self.update_home();
        // The installed release folder, for the smaller update.
        let install = self
            .browser_exe
            .as_deref()
            .and_then(Path::parent)
            .filter(|dir| dir.join("gecko").is_dir())
            .map(Path::to_path_buf);
        crate::update::clear_cancel();
        let saved = crate::config::load(&crate::config::config_path(&self.data_dir())).config;
        let stable_only = saved.update_channel == "stable";
        let limit_kbs = saved.update_speed_limit;
        let set = move |state: &str, message: String| {
            if let Ok(mut g) = shared.lock() {
                *g = (state.to_string(), message);
            }
        };
        std::thread::Builder::new()
            .name("oxidefox-update".into())
            .spawn(move || {
                let current = crate::personalize::release_version();
                let found = if previous {
                    crate::update::previous_release(current).map(|r| {
                        if let Some(r) = &r {
                            crate::update::skip(&data, current);
                            crate::update::record(&data, &format!("going back to {}", r.tag));
                        }
                        r
                    })
                } else {
                    crate::update::check(current, stable_only).map(|r| {
                        r.filter(|r| {
                            !auto
                                || crate::update::skipped(&data).as_deref() != Some(r.tag.as_str())
                        })
                    })
                };
                match found {
                    // Cancelled while checking: do not start the download.
                    Ok(Some(_)) if crate::update::take_cancel() => set("cancelled", String::new()),
                    Ok(Some(release)) => {
                        if let Ok(mut g) = download.lock() {
                            *g = Some((release.asset.clone(), release.size));
                        }
                        set("downloading", release.tag.clone());
                        let mut ignore = |_: &str| {};
                        match crate::update::stage_limited(
                            &release,
                            &data,
                            install.as_deref(),
                            &mut ignore,
                            limit_kbs,
                        ) {
                            Ok(_) => set("ready", release.tag),
                            Err(err) if err == crate::update::CANCELLED => {
                                set("cancelled", String::new())
                            }
                            Err(err) => set("error", err),
                        }
                    }
                    Ok(None) => {
                        crate::update::record(&data, "checked: up to date");
                        set("uptodate", String::new())
                    }
                    Err(err) => {
                        crate::update::record(&data, &format!("check failed: {err}"));
                        set("error", err)
                    }
                }
            })
            .map_err(|e| (ERR_SAVE_FAILED, e.to_string()))?;
        Ok(Json::obj(vec![("state", Json::String("checking".into()))]))
    }

    /// The memory of the running browser (see [`crate::memory`]).
    fn memory(&self) -> Json {
        let text = |key: &str| match &self.info[key] {
            Json::String(s) => Some(PathBuf::from(s)),
            _ => None,
        };
        let profile = text("profile").unwrap_or_else(|| self.data_dir().join("profile"));
        let engine = text("engine");
        match crate::memory::browser_usage(&profile, engine.as_deref()) {
            Some(u) => {
                let (tabs, largest) = u.content();
                Json::obj(vec![
                    ("running", Json::Bool(true)),
                    ("processes", Json::Number(u.processes as f64)),
                    ("bytes", Json::Number(u.bytes as f64)),
                    ("measure", Json::String(u.measure.into())),
                    ("contentProcesses", Json::Number(tabs as f64)),
                    (
                        "largestContent",
                        largest.map_or(Json::Null, |p| Json::Number(p.bytes as f64)),
                    ),
                ])
            }
            None => Json::obj(vec![("running", Json::Bool(false))]),
        }
    }

    /// Free space on the disk holding the profile: `low` under
    /// [`crate::resilience::LOW_DISK_BYTES`], `critical` under a fifth of it
    /// (the profile, its backups and the session may fail to save).
    fn disk(&self) -> Json {
        let profile = match self.info.get("profile") {
            Some(Json::String(s)) => PathBuf::from(s),
            _ => self.data_dir().join("profile"),
        };
        let free = crate::resilience::free_space(&profile);
        let low = crate::resilience::LOW_DISK_BYTES;
        Json::obj(vec![
            (
                "freeBytes",
                free.map_or(Json::Null, |b| Json::Number(b as f64)),
            ),
            ("low", Json::Bool(free.is_some_and(|b| b < low))),
            ("critical", Json::Bool(free.is_some_and(|b| b < low / 5))),
        ])
    }

    /// Stop the download in progress (the partial archive stays, so the
    /// next `browser.update.start` resumes it).
    fn update_cancel(&self) -> Json {
        let downloading = self
            .update
            .lock()
            .map(|g| g.0 == "downloading" || g.0 == "checking")
            .unwrap_or(false);
        if downloading {
            crate::update::cancel();
        }
        Json::obj(vec![("cancelled", Json::Bool(downloading))])
    }

    fn update_get_locked(&self, state: &(String, String)) -> Json {
        Json::obj(vec![
            ("state", Json::String(state.0.clone())),
            ("message", Json::String(state.1.clone())),
        ])
    }

    /// The desktop entry point (`OxideFox.exe`) offered as the default
    /// browser; without one, `browser.default.*` report "unsupported".
    pub fn with_browser_exe(mut self, exe: Option<PathBuf>) -> Self {
        self.browser_exe = exe;
        self
    }

    /// Record whether the running browser was started in safe mode.
    pub fn set_safe_mode(&self, on: bool) {
        self.safe_mode.store(on, Ordering::SeqCst);
    }

    fn default_get(&self) -> Json {
        let supported = self.browser_exe.is_some() && !cfg!(target_os = "macos");
        let is_default = if supported {
            default_browser::is_default()
        } else {
            None
        };
        Json::obj(vec![
            ("supported", Json::Bool(supported)),
            ("isDefault", is_default.map_or(Json::Null, Json::Bool)),
        ])
    }

    fn default_set(&self) -> Result<Json, (i64, String)> {
        let exe = self.browser_exe.as_deref().ok_or((
            ERR_INVALID_PARAMS,
            "only the OxideFox release (OxideFox.exe) can become the default browser".to_string(),
        ))?;
        let icon = exe
            .parent()
            .map(|d| d.join("gecko/browser/chrome/icons/default/default128.png"))
            .filter(|p| p.is_file());
        match default_browser::register(exe, icon.as_deref().map(Path::new)) {
            Ok(done) => Ok(Json::obj(vec![
                ("isDefault", Json::Bool(done == Registered::Default)),
                (
                    "confirmInSettings",
                    Json::Bool(done == Registered::ConfirmInSettings),
                ),
            ])),
            Err(err) => Err((ERR_SAVE_FAILED, err.to_string())),
        }
    }

    /// Whether `browser.restart` was called; clears the flag.
    pub fn take_restart(&self) -> bool {
        self.restart.swap(false, Ordering::SeqCst)
    }

    /// Record the config the (re)started browser now runs with.
    pub fn set_applied(&self, config: Config) {
        if let Ok(mut applied) = self.applied.lock() {
            *applied = config;
        }
    }

    /// Everything the settings page needs: path, values, warnings, the key
    /// reference with selectable options, and whether a restart is pending.
    pub fn snapshot(&self) -> Json {
        let loaded = config::load_effective(&self.config_file);
        let values: Vec<(&str, Json)> = KEYS
            .iter()
            .filter_map(|doc| config::get(&loaded.config, doc.key).map(|v| (doc.key, v)))
            .collect();
        let defaults = config::Config::default();
        let keys = KEYS
            .iter()
            .map(|doc| {
                let mut entry = vec![
                    ("key", Json::String(doc.key.into())),
                    ("values", Json::String(doc.values.into())),
                    ("help", Json::String(doc.help.into())),
                ];
                if let Some(default) = config::get(&defaults, doc.key) {
                    entry.push(("default", default));
                }
                if let Some(options) = options(doc.key) {
                    entry.push(("options", options));
                }
                Json::obj(entry)
            })
            .collect();
        let restart_needed = self
            .applied
            .lock()
            .map(|applied| {
                // The assistant reads its provider live: no restart for it.
                let mut saved = loaded.config.clone();
                saved.ai_endpoint = applied.ai_endpoint.clone();
                saved.ai_model = applied.ai_model.clone();
                // Nor for what the HUD or the launcher's updater apply live.
                saved.history_days = applied.history_days;
                saved.locked = applied.locked.clone();
                saved.ua_compat = applied.ua_compat.clone();
                saved.update_speed_limit = applied.update_speed_limit;
                *applied != saved
            })
            .unwrap_or(false);
        Json::obj(vec![
            ("path", Json::String(self.config_file.display().to_string())),
            ("config", Json::obj(values)),
            (
                "warnings",
                Json::Array(loaded.warnings.into_iter().map(Json::String).collect()),
            ),
            ("keys", Json::Array(keys)),
            (
                "weakened",
                Json::Array(
                    config::weakened(&loaded.config)
                        .into_iter()
                        .map(|(key, cost)| {
                            Json::obj(vec![
                                ("key", Json::String(key.into())),
                                ("cost", Json::String(cost.into())),
                            ])
                        })
                        .collect(),
                ),
            ),
            ("restartNeeded", Json::Bool(restart_needed)),
            (
                "history",
                Json::Array(
                    config::history(&self.config_file)
                        .into_iter()
                        .take(15)
                        .map(Json::String)
                        .collect(),
                ),
            ),
        ])
    }

    /// The defaults, except locked settings (and the lock list), which keep
    /// their current values.
    fn reset_config(&self) -> Config {
        let current = config::load(&self.config_file).config;
        let mut fresh = Config::default();
        for key in config::locked_keys(&current) {
            if let Some(value) = config::get(&current, &key) {
                let _ = config::apply(&mut fresh, &key, &value);
            }
        }
        fresh.locked = current.locked;
        fresh
    }

    fn set(&self, params: &Json) -> Result<Json, (i64, String)> {
        let values = match params.get("values") {
            Some(Json::Object(map)) if !map.is_empty() => map,
            _ => {
                return Err((
                    ERR_INVALID_PARAMS,
                    "expected { \"values\": { key: value, … } }".into(),
                ))
            }
        };
        let mut next = config::load(&self.config_file).config;
        let mut errors = Vec::new();
        // Locked in config.json or by an administrator's policy.
        let locked = config::locked_keys(&config::load_effective(&self.config_file).config);
        for (key, value) in values {
            // A family profile's locked settings (and the lock list itself)
            // change only in config.json, never from the HUD or an agent.
            if key == "locked" || locked.iter().any(|k| k == key) {
                errors.push(format!("{key}: locked (edit config.json to change it)"));
                continue;
            }
            if let Err(err) = config::apply(&mut next, key, value) {
                errors.push(format!("{key}: {err}"));
            }
        }
        if next.daemon_port == next.rdp_port {
            errors.push("daemon_port and rdp_port must differ".into());
        }
        if !errors.is_empty() {
            return Err((ERR_INVALID_PARAMS, errors.join("; ")));
        }
        config::save(&self.config_file, &next).map_err(|e| (ERR_SAVE_FAILED, e))?;
        Ok(self.snapshot())
    }
}

/// Settings an outside program (a script, an agent, anything holding the
/// daemon's token) may not change: they weaken a protection, redirect the
/// browser, its data or its AI requests elsewhere, or open the daemon
/// further. The user changes them in the HUD or in config.json.
pub const OUTSIDE_PROTECTED_KEYS: &[&str] = &[
    "privacy",
    "passwords",
    "doh",
    "adblock",
    "blocker",
    "https_only",
    "https_exceptions",
    "safe_browsing",
    "homepage",
    "search",
    "download_dir",
    "backup_dir",
    "bookmarks_file",
    "daemon_port",
    "rdp_port",
    "daemon_token",
    "check_updates",
    "auto_update",
    "update_channel",
    "agent_permissions",
    "ai_endpoint",
    "primary_password",
    "sync",
    "ua_compat",
    "locked",
    "prefs",
];

/// Methods only the HUD may call: they delete data, reset every setting,
/// handle the AI key and what the AI may read, or erase the agents' log
/// (an agent must not wipe its own traces).
pub const HUD_ONLY_METHODS: &[&str] = &[
    "browser.config.reset",
    "browser.users.remove",
    "browser.ai.key.set",
    "browser.ai.key.clear",
    "browser.ai.allow",
    "browser.agent.log.clear",
];

/// Every launcher method and what it may do, from the least to the most
/// dangerous (docs/API.md › Who may call what lists the same):
/// - `read`: returns a state, changes nothing;
/// - `change`: changes OxideFox's own state, undoable (a harmless setting,
///   a queued backup, a new profile);
/// - `act`: does something visible on the PC or the network (opens a
///   window or a program, sends a request, spends the AI session);
/// - `supervised`: acts on a page only as the user's per-site agent rules
///   allow (`confirm_all` by default: the user approves every action);
/// - `hud`: needs the HUD's per-launch secret (-32014 otherwise);
/// - `user`: the user's alone, refused to outside programs with -32017
///   ([`HUD_ONLY_METHODS`]; `browser.config.set` refuses the
///   [`OUTSIDE_PROTECTED_KEYS`] the same way, `browser.update.start` the
///   downgrade and `browser.backup.request` the restore).
pub const METHOD_RISK: &[(&str, &str)] = &[
    ("browser.info", "read"),
    ("browser.config.get", "read"),
    ("browser.default.get", "read"),
    ("browser.update.get", "read"),
    ("browser.backup.list", "read"),
    ("browser.links.check", "read"),
    ("browser.extensions.info", "read"),
    ("browser.tor.get", "read"),
    ("browser.power.get", "read"),
    ("browser.download.hash", "read"),
    ("browser.network.check", "read"),
    ("browser.presets.get", "read"),
    ("browser.agent.log.get", "read"),
    ("browser.agent.status", "read"),
    ("browser.dev.docker", "read"),
    ("browser.dev.git", "read"),
    ("browser.dev.probe", "read"),
    ("browser.dev.clone", "read"),
    ("browser.ai.get", "read"),
    ("browser.memory", "read"),
    ("browser.disk", "read"),
    ("browser.users.get", "read"),
    ("browser.config.set", "change"),
    ("browser.agent.log", "change"),
    ("browser.backup.request", "change"),
    ("browser.update.cancel", "change"),
    ("browser.users.create", "change"),
    ("browser.users.duplicate", "change"),
    ("browser.restart", "act"),
    ("browser.default.set", "act"),
    ("browser.folder.open", "act"),
    ("browser.page.open", "act"),
    ("browser.tor.open", "act"),
    ("browser.http.send", "act"),
    ("browser.ai.chat", "act"),
    ("browser.update.start", "act"),
    ("browser.users.open", "act"),
    ("browser.agent.act", "supervised"),
    ("browser.agent.next", "hud"),
    ("browser.agent.done", "hud"),
    ("browser.agent.unblock", "hud"),
    ("browser.config.reset", "user"),
    ("browser.users.remove", "user"),
    ("browser.ai.key.set", "user"),
    ("browser.ai.key.clear", "user"),
    ("browser.ai.allow", "user"),
    ("browser.agent.log.clear", "user"),
];

/// A method's level in [`METHOD_RISK`].
pub fn method_risk(method: &str) -> Option<&'static str> {
    METHOD_RISK
        .iter()
        .find(|(m, _)| *m == method)
        .map(|(_, risk)| *risk)
}

/// What the confirmation shows of an outside call besides its method: the
/// site of an address (never its path or query), a profile or folder name,
/// an engine page; at most 80 characters, nothing for the rest (an AI
/// conversation, a request's headers or body stay out).
pub fn confirm_detail(method: &str, params: &Json) -> String {
    let text = |key: &str| match params.get(key) {
        Some(Json::String(v)) => v.trim().to_string(),
        _ => String::new(),
    };
    let site = |url: String| {
        url.split("://")
            .nth(1)
            .and_then(|rest| rest.split(['/', '?', '#']).next())
            .map(|host| host.rsplit('@').next().unwrap_or(host).to_string())
            .unwrap_or_default()
    };
    let detail = match method {
        "browser.http.send" => {
            let verb = text("method").to_ascii_uppercase();
            let host = site(text("url"));
            format!(
                "{} {host}",
                if verb.is_empty() { "GET".into() } else { verb }
            )
            .trim()
            .to_string()
        }
        "browser.tor.open" => site(text("url")),
        "browser.users.open" => {
            let host = site(text("url"));
            match (text("name"), host.is_empty()) {
                (name, true) => name,
                (name, false) => format!("{name} · {host}"),
            }
        }
        "browser.page.open" => text("page"),
        "browser.folder.open" => text("which"),
        _ => String::new(),
    };
    detail
        .chars()
        .filter(|c| !c.is_control())
        .take(80)
        .collect()
}

/// Why the current caller may not make this call, when it is an outside
/// program and the call is the user's alone (see [`OUTSIDE_PROTECTED_KEYS`]
/// and [`HUD_ONLY_METHODS`]); `None` when it may.
pub fn outside_refusal(method: &str, params: &Json) -> Option<String> {
    if oxidefox_daemon::server::caller_is_hud() {
        return None;
    }
    if HUD_ONLY_METHODS.contains(&method) {
        return Some(format!(
            "{method} is for the user only: use OxideFox's settings (outside programs and agents may not)"
        ));
    }
    // Going back to an older release (it may lack security fixes) and
    // replacing the profile with an old backup are the user's decisions.
    if method == "browser.update.start" && params.get("previous") == Some(&Json::Bool(true)) {
        return Some(
            "installing the previous release is for the user only: use OxideFox's settings (outside programs and agents may not)".into(),
        );
    }
    if method == "browser.backup.request"
        && params.get("action") == Some(&Json::String("restore".into()))
    {
        return Some(
            "restoring a backup is for the user only: use OxideFox's settings (outside programs and agents may not)".into(),
        );
    }
    if method == "browser.config.set" {
        if let Some(Json::Object(values)) = params.get("values") {
            let refused: Vec<&str> = values
                .keys()
                .map(String::as_str)
                .filter(|key| OUTSIDE_PROTECTED_KEYS.contains(key))
                .collect();
            if !refused.is_empty() {
                return Some(format!(
                    "{} may only be changed by the user, in OxideFox's settings or config.json (outside programs and agents may not)",
                    refused.join(", ")
                ));
            }
        }
    }
    None
}

/// The engine pages `browser.page.open` may open, by name. Extensions may
/// not open these privileged pages themselves.
pub const INTERNAL_PAGES: &[(&str, &str)] = &[
    ("logins", "about:logins"),
    ("privacy", "about:preferences#privacy"),
    ("permissions", "about:preferences#privacy"),
    ("https", "about:preferences#privacy"),
    ("import", "about:preferences#general"),
    ("sync", "about:preferences#sync"),
    ("protections", "about:protections"),
    ("crashes", "about:crashes"),
    ("addons", "about:addons"),
    ("support", "about:support"),
    ("memory", "about:memory"),
    ("processes", "about:processes"),
    ("translations", "about:translations"),
    ("downloads", "about:downloads"),
    ("policies", "about:policies"),
];

/// The address of the engine page called `name`.
pub fn internal_page(name: &str) -> Option<&'static str> {
    INTERNAL_PAGES
        .iter()
        .find(|(n, _)| *n == name)
        .map(|(_, url)| *url)
}

/// Selectable options for enumerated keys: `[{ value, label }]`.
fn options(key: &str) -> Option<Json> {
    let pairs: Vec<(String, String)> = match key {
        "search" => SEARCH_ENGINES
            .iter()
            .map(|e| (e.id.into(), e.name.into()))
            .collect(),
        "theme" => vec![
            ("dark".into(), "Nocturne (dark)".into()),
            ("light".into(), "Paper (light)".into()),
            ("system".into(), "System".into()),
        ],
        "privacy" => vec![
            ("balanced".into(), "Balanced".into()),
            ("strict".into(), "Strict".into()),
            ("paranoid".into(), "Paranoid".into()),
        ],
        "blocker" => vec![
            ("standard".into(), "uBlock Origin defaults".into()),
            ("max".into(), "Maximum".into()),
        ],
        "frame_rate" => vec![
            ("auto".into(), "Screen rate".into()),
            ("60".into(), "60 per second".into()),
            ("30".into(), "30 per second (battery)".into()),
        ],
        "translate_to" => config::TRANSLATION_TARGETS
            .iter()
            .map(|code| (code.to_string(), code.to_string()))
            .collect(),
        "doh" => std::iter::once(("off".to_string(), "Off".to_string()))
            .chain(
                DOH_RESOLVERS
                    .iter()
                    .map(|(id, _)| (id.to_string(), id.to_string())),
            )
            .collect(),
        "memory" => vec![
            ("standard".into(), "Standard".into()),
            ("saver".into(), "Saver".into()),
            ("extreme".into(), "Extreme".into()),
        ],
        "tab_sleep" => vec![
            ("off".into(), "Never".into()),
            ("10m".into(), "After 10 minutes".into()),
            ("30m".into(), "After 30 minutes".into()),
            ("1h".into(), "After 1 hour".into()),
            ("4h".into(), "After 4 hours".into()),
        ],
        "awake_tabs" => vec![
            ("off".into(), "No limit".into()),
            ("5".into(), "5 tabs".into()),
            ("10".into(), "10 tabs".into()),
            ("20".into(), "20 tabs".into()),
        ],
        "autoplay" => vec![
            ("allow".into(), "Allow".into()),
            ("block_audio".into(), "Silent until clicked".into()),
            ("block_all".into(), "Block".into()),
        ],
        "site_theme" => vec![
            ("browser".into(), "Like OxideFox".into()),
            ("system".into(), "Like the system".into()),
            ("dark".into(), "Dark".into()),
            ("light".into(), "Light".into()),
        ],
        "density" => vec![
            ("normal".into(), "Normal".into()),
            ("compact".into(), "Compact".into()),
            ("touch".into(), "Touch".into()),
        ],
        "bookmarks_bar" => vec![
            ("always".into(), "Always".into()),
            ("newtab".into(), "On new tabs".into()),
            ("never".into(), "Never".into()),
        ],
        "update_channel" => vec![
            ("preview".into(), "Every release (previews included)".into()),
            ("stable".into(), "Stable releases only".into()),
        ],
        "notifications" => vec![
            ("ask".into(), "Sites may ask".into()),
            ("block".into(), "Block the requests".into()),
        ],
        "clear_on_exit" => vec![
            ("none".into(), "Nothing".into()),
            ("cookies".into(), "Cookies and site data".into()),
            ("history".into(), "History and session".into()),
            ("all".into(), "Everything".into()),
        ],
        "language" => LANGUAGES
            .iter()
            .map(|(v, l)| (v.to_string(), l.to_string()))
            .collect(),
        _ => return None,
    };
    Some(Json::Array(
        pairs
            .into_iter()
            .map(|(value, label)| {
                Json::obj(vec![
                    ("value", Json::String(value)),
                    ("label", Json::String(label)),
                ])
            })
            .collect(),
    ))
}

impl HostMethods for BrowserHost {
    fn read_only(&self, method: &str) -> bool {
        METHOD_RISK
            .iter()
            .any(|(m, risk)| *m == method && *risk == "read")
    }

    fn call(&self, method: &str, params: &Json) -> Option<Result<Json, (i64, String)>> {
        let result = self.route(method, params)?;
        let dir = self.data_dir();
        if crate::audit::is_sensitive(method) && dir.is_dir() && dir != Path::new("") {
            crate::audit::record(&dir, method, result.as_ref().err().map(|e| e.0));
        }
        Some(result)
    }

    /// m10 always runs with the user's `agent_permissions`: a caller's own
    /// `permissions` are replaced, so an agent cannot widen its access.
    fn prepare_execute(&self, slot: &str, params: &Json) -> Option<Json> {
        if slot != "m10" {
            return None;
        }
        let rules = config::load(&self.config_file).config.agent_permissions;
        Some(with_agent_permissions(params, &rules))
    }
}

impl BrowserHost {
    /// S03: an outside program (a script, an agent; not the HUD, not the
    /// launcher itself) calling an `act` method waits until the user allows
    /// it in the browser. `None` lets the call go on; otherwise the error
    /// to answer. Without OxideFox's engine there is no HUD to ask (an
    /// installed Firefox does not read the per-launch secret): the call
    /// goes on, as before.
    fn outside_confirmation(&self, method: &str, params: &Json) -> Option<(i64, String)> {
        use crate::agent_bridge::Refusal;
        if !oxidefox_daemon::server::caller_is_outside()
            || oxidefox_daemon::server::caller_is_hud()
            || method_risk(method) != Some("act")
            || !self.agents.available()
        {
            return None;
        }
        let detail = confirm_detail(method, params);
        let request = Json::obj(vec![
            ("kind", Json::String("confirm".into())),
            ("method", Json::String(method.into())),
            ("detail", Json::String(detail.clone())),
        ]);
        let outcome = self
            .agents
            .submit(OUTSIDE_AGENT, request, OUTSIDE_CONFIRM_TIMEOUT);
        let allowed = matches!(&outcome, Ok(reply) if reply.get("allowed").and_then(Json::as_number).unwrap_or(0.0) > 0.0);
        // The window closed unanswered by time (the HUD says `answered:false`):
        // a timeout, not a refusal.
        let outcome = match outcome {
            Ok(reply) if !allowed && matches!(reply.get("answered"), Some(Json::Bool(false))) => {
                Err(Refusal::Timeout)
            }
            other => other,
        };
        let status = match &outcome {
            Ok(_) if allowed => "allowed",
            Ok(_) => "declined",
            Err(Refusal::Blocked) => "blocked",
            Err(Refusal::Timeout) => "timeout",
            Err(_) => "refused",
        };
        let entry = Json::obj(vec![
            ("action", Json::String("confirm".into())),
            ("target", Json::String(method.into())),
            ("status", Json::String(status.into())),
            ("reason", Json::String(detail)),
            ("agent", Json::String(OUTSIDE_AGENT.into())),
        ]);
        let _ = crate::agent_log::append(&self.data_dir(), &entry, crate::agent_log::now_ms());
        match outcome {
            Ok(_) if allowed => None,
            Ok(_) => Some((
                ERR_OUTSIDE_DECLINED,
                format!("the user declined {method} in OxideFox"),
            )),
            Err(Refusal::Blocked) => Some((
                ERR_AGENT_REFUSED,
                "outside programs are blocked after three declined confirmations; the user can allow them again from the OxideFox sidebar".into(),
            )),
            Err(Refusal::Busy) => Some((
                ERR_AGENT_REFUSED,
                "too many requests are already waiting for the user".into(),
            )),
            Err(Refusal::Timeout) => Some((
                ERR_AGENT_TIMEOUT,
                format!("no answer in time: the user did not confirm {method}, or OxideFox is closed"),
            )),
            Err(Refusal::Unavailable) => None,
        }
    }

    /// The answer to one host method, or `None` when it is not one.
    fn route(&self, method: &str, params: &Json) -> Option<Result<Json, (i64, String)>> {
        if let Some(refused) = outside_refusal(method, params) {
            return Some(Err((ERR_OUTSIDE_REFUSED, refused)));
        }
        if let Some(declined) = self.outside_confirmation(method, params) {
            return Some(Err(declined));
        }
        Some(match method {
            "browser.info" => {
                let mut info = self.info.clone();
                info["restartNeeded"] = self.snapshot()["restartNeeded"].clone();
                info["safeMode"] = Json::Bool(self.safe_mode.load(Ordering::SeqCst));
                Ok(info)
            }
            "browser.config.get" => Ok(self.snapshot()),
            "browser.config.set" => self.set(params),
            "browser.config.reset" => config::save(&self.config_file, &self.reset_config())
                .map(|_| self.snapshot())
                .map_err(|e| (ERR_SAVE_FAILED, e)),
            "browser.restart" => {
                self.restart.store(true, Ordering::SeqCst);
                Ok(Json::obj(vec![("restarting", Json::Bool(true))]))
            }
            "browser.default.get" => Ok(self.default_get()),
            "browser.default.set" => self.default_set(),
            "browser.update.get" => Ok(self.update_get()),
            "browser.backup.list" => Ok(self.backups()),
            "browser.folder.open" => self.open_folder(params),
            "browser.page.open" => self.open_page(params),
            "browser.links.check" => crate::links::check(params),
            "browser.extensions.info" => crate::links::extensions_info(params),
            "browser.tor.get" => Ok(tor_state()),
            "browser.power.get" => Ok(crate::power::current().to_json()),
            "browser.download.hash" => download_hash(params),
            "browser.network.check" => Ok(crate::netcheck::to_json(&crate::netcheck::run())),
            "browser.presets.get" => Ok(presets_json()),
            "browser.agent.log" => self.agent_log(params),
            "browser.agent.log.get" => self.agent_log_get(params),
            "browser.agent.log.clear" => Ok(Json::obj(vec![(
                "removed",
                Json::Number(crate::agent_log::clear(&self.data_dir()) as f64),
            )])),
            "browser.tor.open" => tor_open(params),
            "browser.dev.docker" => {
                Ok(crate::dev::containers_json(&crate::dev::docker_containers()))
            }
            "browser.dev.git" => dev_git(params),
            "browser.dev.probe" => dev_probe(params),
            "browser.dev.clone" => dev_clone(params),
            "browser.agent.act" => self.agent_act(params),
            "browser.agent.next" => self.agent_next(params),
            "browser.agent.done" => self.agent_done(params),
            "browser.agent.unblock" => self.agent_unblock(params),
            "browser.agent.status" => Ok(self.agents.status()),
            "browser.http.send" => crate::http_sandbox::request_from_params(params)
                .map_err(|e| (ERR_INVALID_PARAMS, e))
                .and_then(|r| crate::http_sandbox::send(&r).map_err(|e| (ERR_HTTP_FAILED, e))),
            "browser.ai.get" => Ok(self.ai_get()),
            "browser.ai.key.set" => self.ai_key_set(params),
            "browser.ai.key.clear" => Ok(self.ai_key_clear()),
            "browser.ai.allow" => self.ai_allow(params),
            "browser.ai.chat" => self.ai_chat(params),
            "browser.backup.request" => self.backup_request(params),
            "browser.update.start" => self.update_start(params),
            "browser.update.cancel" => Ok(self.update_cancel()),
            "browser.memory" => Ok(self.memory()),
            "browser.disk" => Ok(self.disk()),
            "browser.users.get" => Ok(self.users_get()),
            "browser.users.create" => self.users_create(params),
            "browser.users.open" => self.users_open(params),
            "browser.users.remove" => self.users_remove(params),
            "browser.users.duplicate" => self.users_duplicate(params),
            _ => return None,
        })
    }
}

/// `params` with `permissions` set to the user's rules.
pub fn with_agent_permissions(params: &Json, rules: &BTreeMap<String, String>) -> Json {
    let mut out = match params {
        Json::Object(map) => map.clone(),
        _ => BTreeMap::new(),
    };
    let mut permissions: BTreeMap<String, Json> = rules
        .iter()
        .map(|(k, v)| (k.clone(), Json::String(v.clone())))
        .collect();
    // An agent acts on what pages tell it, and a page can lie (prompt
    // injection): unless the user chose otherwise for every site, each
    // action but reading waits for the user's click.
    permissions
        .entry("*".into())
        .or_insert_with(|| Json::String(DEFAULT_AGENT_MODE.into()));
    out.insert("permissions".into(), Json::Object(permissions));
    Json::Object(out)
}

/// What agents may do on a site no rule names: every action but `read`
/// waits for the user.
pub const DEFAULT_AGENT_MODE: &str = "confirm_all";

/// `browser.presets.get`: the settings presets (`config::PRESETS`, the one
/// source), each `{ name, about, values }` with typed values, so the
/// settings page fills its form and saves through `browser.config.set`.
fn presets_json() -> Json {
    let presets = config::PRESETS
        .iter()
        .map(|(name, about, values)| {
            let values = values
                .iter()
                .map(|(key, raw)| (*key, config::value_from_cli(key, raw)))
                .collect();
            Json::obj(vec![
                ("name", Json::String((*name).into())),
                ("about", Json::String((*about).into())),
                ("values", Json::obj(values)),
            ])
        })
        .collect();
    Json::obj(vec![("presets", Json::Array(presets))])
}

/// `browser.dev.probe` `{ports: [1..65535], timeout_ms?}` (at most
/// [`crate::dev::MAX_PROBE_PORTS`] ports, 50 to 2,000 ms each, 400 by
/// default): what answers on each `127.0.0.1` port, read by the launcher so
/// the HUD needs no access to every local port (X02).
fn dev_probe(params: &Json) -> Result<Json, (i64, String)> {
    let bad = |m: &str| (ERR_INVALID_PARAMS, m.to_string());
    let Some(Json::Array(items)) = params.get("ports") else {
        return Err(bad("ports must be a list of port numbers"));
    };
    if items.len() > crate::dev::MAX_PROBE_PORTS {
        return Err(bad("at most 1024 ports at once"));
    }
    let mut ports = Vec::with_capacity(items.len());
    for item in items {
        match item {
            Json::Number(n) if n.fract() == 0.0 && *n >= 1.0 && *n <= 65535.0 => {
                let port = *n as u16;
                if !ports.contains(&port) {
                    ports.push(port);
                }
            }
            _ => return Err(bad("each port is a whole number from 1 to 65535")),
        }
    }
    let timeout = match params.get("timeout_ms") {
        None | Some(Json::Null) => 400.0,
        Some(Json::Number(n)) if (50.0..=2000.0).contains(n) => *n,
        _ => return Err(bad("timeout_ms is 50 to 2000")),
    };
    let probes = crate::dev::probe_ports(&ports, std::time::Duration::from_millis(timeout as u64));
    Ok(crate::dev::probes_json(&probes))
}

/// `browser.dev.git {path}`: the read-only Git state of an absolute folder
/// (branch, ahead/behind, changed files). Not a repository, or Git missing,
/// is `{repo: false, message}`, not an error.
fn dev_git(params: &Json) -> Result<Json, (i64, String)> {
    let Some(Json::String(raw)) = params.get("path") else {
        return Err((ERR_INVALID_PARAMS, "path must be a string".into()));
    };
    let path = Path::new(raw.trim());
    if !path.is_absolute() {
        return Err((ERR_INVALID_PARAMS, "path must be absolute".into()));
    }
    Ok(crate::dev::git_json(path, &crate::dev::git_status(path)))
}

/// `browser.dev.clone {host, owner, repo}`: the folder of the local clone
/// of a GitHub, GitLab or Codeberg repository, searched in the usual places
/// under the home folder (read-only, bounded: see `dev::find_clone`).
fn dev_clone(params: &Json) -> Result<Json, (i64, String)> {
    let text = |key: &str| match params.get(key) {
        Some(Json::String(s)) => Ok(s.trim().to_string()),
        _ => Err((ERR_INVALID_PARAMS, format!("{key} must be a string"))),
    };
    let (host, owner, repo) = (
        text("host")?.to_ascii_lowercase(),
        text("owner")?,
        text("repo")?,
    );
    if !crate::dev::CLONE_HOSTS.contains(&host.as_str()) {
        return Err((
            ERR_INVALID_PARAMS,
            "host must be github.com, gitlab.com or codeberg.org".into(),
        ));
    }
    if !crate::dev::valid_repo_part(&owner) || !crate::dev::valid_repo_part(&repo) {
        return Err((ERR_INVALID_PARAMS, "not a repository name".into()));
    }
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" });
    let roots = home.map_or_else(Vec::new, |h| crate::dev::clone_roots(Path::new(&h)));
    let found = crate::dev::find_clone(&roots, &host, &owner, &repo);
    Ok(Json::obj(vec![
        ("found", Json::Bool(found.is_some())),
        (
            "path",
            found.map_or(Json::Null, |p| Json::String(p.display().to_string())),
        ),
        ("searched", Json::Number(roots.len() as f64)),
    ]))
}

/// `browser.download.hash {path}`: the SHA-256 and size of a downloaded
/// file, read in full here (an extension cannot read files). Only an
/// absolute path to a regular file: no folder, device or pipe.
fn download_hash(params: &Json) -> Result<Json, (i64, String)> {
    let Some(Json::String(raw)) = params.get("path") else {
        return Err((ERR_INVALID_PARAMS, "path must be a string".into()));
    };
    let path = Path::new(raw.as_str());
    if !path.is_absolute() {
        return Err((ERR_INVALID_PARAMS, "path must be absolute".into()));
    }
    if crate::dev::is_network_path(raw) {
        return Err((ERR_INVALID_PARAMS, crate::dev::NETWORK_PATH_REFUSED.into()));
    }
    let meta = std::fs::metadata(path)
        .map_err(|err| (ERR_INVALID_PARAMS, format!("cannot read the file: {err}")))?;
    if !meta.is_file() {
        return Err((ERR_INVALID_PARAMS, "not a regular file".into()));
    }
    let sha256 = crate::update::sha256_file(path)
        .map_err(|err| (ERR_INVALID_PARAMS, format!("cannot read the file: {err}")))?;
    Ok(Json::obj(vec![
        ("sha256", Json::String(sha256)),
        ("bytes", Json::Number(meta.len() as f64)),
    ]))
}

/// `browser.tor.get`: whether the official Tor Browser is installed.
fn tor_state() -> Json {
    let found = crate::tor::find();
    Json::obj(vec![
        ("found", Json::Bool(found.is_some())),
        (
            "path",
            found.map_or(Json::Null, |p| Json::String(p.display().to_string())),
        ),
        ("download", Json::String(crate::tor::TOR_DOWNLOAD.into())),
    ])
}

/// `browser.tor.open {url?}`: start Tor Browser with an `http(s)` address.
fn tor_open(params: &Json) -> Result<Json, (i64, String)> {
    let url = match params.get("url") {
        None | Some(Json::Null) => None,
        Some(Json::String(s)) => Some(s.as_str()),
        Some(_) => return Err((ERR_INVALID_PARAMS, "url must be a string".into())),
    };
    if let Some(url) = url {
        crate::tor::check_url(url).map_err(|e| (ERR_INVALID_PARAMS, e))?;
    }
    // At most one start per second: a page or an agent cannot open a burst
    // of Tor Browser windows.
    static LAST_START: Mutex<Option<std::time::Instant>> = Mutex::new(None);
    {
        let mut last = LAST_START.lock().unwrap_or_else(|e| e.into_inner());
        if last.is_some_and(|t| t.elapsed() < std::time::Duration::from_secs(1)) {
            return Err((
                ERR_TOR_MISSING,
                "Tor Browser was just opened; wait a second".into(),
            ));
        }
        *last = Some(std::time::Instant::now());
    }
    let path = crate::tor::launch(url).map_err(|e| (ERR_TOR_MISSING, e))?;
    Ok(Json::obj(vec![
        ("opened", Json::Bool(true)),
        ("path", Json::String(path.display().to_string())),
    ]))
}

/// The user's Downloads folder, when it exists.
fn downloads_dir() -> Option<PathBuf> {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })?;
    let dir = PathBuf::from(home).join("Downloads");
    dir.is_dir().then_some(dir)
}

/// Copy the profile's `bookmarks.html` (written by Gecko at every exit,
/// `browser.bookmarks.autoExportHTML`) to `into` as
/// `OxideFox-bookmarks-<day>.html`, without replacing an existing file.
pub fn export_bookmarks(profile: &Path, into: &Path, day: &str) -> Result<PathBuf, String> {
    let source = profile.join("bookmarks.html");
    if !source.is_file() {
        return Err(format!(
            "no bookmarks.html in {} yet: it is written when OxideFox closes",
            profile.display()
        ));
    }
    let mut target = into.join(format!("OxideFox-bookmarks-{day}.html"));
    let mut n = 2;
    while target.exists() {
        target = into.join(format!("OxideFox-bookmarks-{day} ({n}).html"));
        n += 1;
    }
    std::fs::copy(&source, &target).map_err(|e| format!("{}: {e}", target.display()))?;
    Ok(target)
}

/// Open `path` with the desktop's default handler (Explorer, Finder,
/// xdg-open), without waiting for it.
fn open_with_system(path: &Path) -> std::io::Result<()> {
    let mut command = if cfg!(windows) {
        Command::new("explorer.exe")
    } else if cfg!(target_os = "macos") {
        Command::new("open")
    } else {
        Command::new("xdg-open")
    };
    command
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
}

#[cfg(test)]
// Tests change one setting at a time on top of the defaults, for readability.
#[allow(clippy::field_reassign_with_default)]
mod tests {
    use super::*;

    #[test]
    fn agent_permissions_replace_what_the_caller_sends() {
        let caller = Json::parse(r#"{"site":"bank.example","permissions":{"*":"ask"}}"#).unwrap();
        let mut rules = BTreeMap::new();
        rules.insert("*.bank.example".to_string(), "deny".to_string());
        let out = with_agent_permissions(&caller, &rules);
        assert_eq!(
            out.get("permissions"),
            Some(&Json::obj(vec![
                ("*", Json::String("confirm_all".into())),
                ("*.bank.example", Json::String("deny".into()))
            ]))
        );
        assert_eq!(out.get("site"), Some(&Json::String("bank.example".into())));
        // No rule: every action but reading waits for the user.
        let empty = with_agent_permissions(&Json::Null, &BTreeMap::new());
        assert_eq!(
            empty.get("permissions"),
            Some(&Json::obj(vec![("*", Json::String("confirm_all".into()))]))
        );
        // The user's own rule for every site is kept.
        let mut relaxed = BTreeMap::new();
        relaxed.insert("*".to_string(), "ask".to_string());
        assert_eq!(
            with_agent_permissions(&Json::Null, &relaxed).get("permissions"),
            Some(&Json::obj(vec![("*", Json::String("ask".into()))]))
        );
    }

    #[test]
    fn bookmarks_are_exported_beside_earlier_exports() {
        let root = std::env::temp_dir().join(format!("oxidefox-bm-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (profile, into) = (root.join("profile"), root.join("Downloads"));
        std::fs::create_dir_all(&profile).unwrap();
        std::fs::create_dir_all(&into).unwrap();
        let err = export_bookmarks(&profile, &into, "2026-12-02").unwrap_err();
        assert!(err.contains("written when OxideFox closes"), "{err}");
        std::fs::write(
            profile.join("bookmarks.html"),
            "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
        )
        .unwrap();
        let first = export_bookmarks(&profile, &into, "2026-12-02").unwrap();
        let second = export_bookmarks(&profile, &into, "2026-12-02").unwrap();
        assert!(first.ends_with("OxideFox-bookmarks-2026-12-02.html"));
        assert!(second.ends_with("OxideFox-bookmarks-2026-12-02 (2).html"));
        assert!(std::fs::read_to_string(second)
            .unwrap()
            .starts_with("<!DOCTYPE NETSCAPE"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn the_save_error_code_is_documented() {
        let api = include_str!("../../../docs/API.md");
        for code in [
            ERR_SAVE_FAILED,
            ERR_TOR_MISSING,
            ERR_AI_NOT_ALLOWED,
            ERR_AI_FAILED,
            ERR_AGENT_REFUSED,
            ERR_AGENT_TIMEOUT,
        ] {
            assert!(api.contains(&format!("| `{code}` |")), "{code}");
        }
    }

    #[test]
    fn agents_act_through_the_hud_which_alone_can_answer() {
        let (plain, _) = host("agent-plain");
        let act = Json::parse(
            r#"{"agent":"claude","actions":[{"type":"read","target":"n1"}],"timeoutMs":5000}"#,
        )
        .unwrap();
        assert_eq!(
            plain
                .call("browser.agent.act", &act)
                .unwrap()
                .unwrap_err()
                .0,
            ERR_AGENT_REFUSED,
            "an installed Firefox has no HUD secret"
        );
        let (host, dir) = host("agent");
        let host = Arc::new(host.with_agent_secret(Some("hud-secret".into())));
        let agent = {
            let host = Arc::clone(&host);
            std::thread::spawn(move || host.call("browser.agent.act", &act).unwrap())
        };
        let poll = |secret: &str| {
            host.call(
                "browser.agent.next",
                &Json::obj(vec![
                    ("secret", Json::String(secret.into())),
                    ("waitMs", Json::Number(5000.0)),
                ]),
            )
            .unwrap()
        };
        assert_eq!(poll("guess").unwrap_err().0, ERR_AGENT_REFUSED);
        let job = poll("hud-secret").unwrap();
        assert_eq!(job["agent"], Json::String("claude".into()));
        assert!(job["request"]["actions"]
            .to_string()
            .contains("\"target\":\"n1\""));
        let mut done = Json::obj(vec![
            ("id", job["id"].clone()),
            ("agent", Json::String("claude".into())),
            (
                "result",
                Json::obj(vec![("title", Json::String("Docs".into()))]),
            ),
            ("denied", Json::Number(0.0)),
        ]);
        assert_eq!(
            host.call("browser.agent.done", &done)
                .unwrap()
                .unwrap_err()
                .0,
            ERR_AGENT_REFUSED,
            "an agent cannot answer for the user"
        );
        if let Json::Object(map) = &mut done {
            map.insert("secret".into(), Json::String("hud-secret".into()));
        }
        let answered = host.call("browser.agent.done", &done).unwrap().unwrap();
        assert_eq!(answered["accepted"], Json::Bool(true));
        let result = agent.join().unwrap().unwrap();
        assert_eq!(result["title"], Json::String("Docs".into()));
        let status = host
            .call("browser.agent.status", &Json::Null)
            .unwrap()
            .unwrap();
        assert_eq!(status["available"], Json::Bool(true));
        assert_eq!(status["pending"], Json::Number(0.0));
        // The request is in the agent log, with its site only.
        let log = crate::agent_log::read(&dir, 10);
        assert!(log
            .iter()
            .any(|e| e["action"] == Json::String("agent.act".into())));
        let bad = Json::parse(r#"{"agent":"a b"}"#).unwrap();
        assert_eq!(
            host.call("browser.agent.act", &bad).unwrap().unwrap_err().0,
            ERR_INVALID_PARAMS
        );
    }

    #[test]
    fn the_ai_key_is_stored_never_returned_and_gated_by_a_session() {
        // These calls come from the HUD (the user's settings).
        oxidefox_daemon::server::set_caller_is_hud(true);
        let (host, dir) = host("ai");
        let get = host.call("browser.ai.get", &Json::Null).unwrap().unwrap();
        assert_eq!(get["keyStored"], Json::Bool(false));
        let chat = Json::obj(vec![(
            "messages",
            Json::Array(vec![Json::obj(vec![
                ("role", Json::String("user".into())),
                ("content", Json::String("hi".into())),
            ])]),
        )]);
        assert_eq!(
            host.call("browser.ai.chat", &chat).unwrap().unwrap_err().0,
            ERR_AI_NOT_ALLOWED,
            "no provider yet"
        );
        let set = |k: &str, v: &str| {
            host.call(
                "browser.config.set",
                &Json::obj(vec![(
                    "values",
                    Json::obj(vec![(k, Json::String(v.into()))]),
                )]),
            )
            .unwrap()
            .unwrap();
        };
        set("ai_endpoint", "https://api.example/v1");
        set("ai_model", "m-1");
        assert_eq!(
            host.call("browser.config.get", &Json::Null)
                .unwrap()
                .unwrap()["restartNeeded"],
            Json::Bool(false),
            "the assistant's provider applies without a restart"
        );
        let key = Json::obj(vec![("key", Json::String("sk-test-0123456789".into()))]);
        let stored = host.call("browser.ai.key.set", &key).unwrap().unwrap();
        assert_eq!(stored["keyStored"], Json::Bool(true));
        assert_eq!(stored["host"], Json::String("api.example".into()));
        assert!(
            !stored.to_string().contains("sk-test"),
            "the key is never returned"
        );
        assert!(!host
            .call("browser.ai.get", &Json::Null)
            .unwrap()
            .unwrap()
            .to_string()
            .contains("sk-test"));
        assert_eq!(
            host.call("browser.ai.chat", &chat).unwrap().unwrap_err().0,
            ERR_AI_NOT_ALLOWED,
            "a stored key needs the user's go-ahead"
        );
        let minutes = |n: f64| Json::obj(vec![("minutes", Json::Number(n))]);
        assert!(host
            .call("browser.ai.allow", &minutes(1.5))
            .unwrap()
            .is_err());
        let allowed = host
            .call("browser.ai.allow", &minutes(30.0))
            .unwrap()
            .unwrap();
        assert!(allowed["allowedSeconds"].as_number().unwrap() > 1700.0);
        let revoked = host
            .call("browser.ai.allow", &minutes(0.0))
            .unwrap()
            .unwrap();
        assert_eq!(revoked["allowedSeconds"], Json::Number(0.0));
        let bad = Json::obj(vec![("key", Json::String("has space 123".into()))]);
        assert_eq!(
            host.call("browser.ai.key.set", &bad)
                .unwrap()
                .unwrap_err()
                .0,
            ERR_INVALID_PARAMS
        );
        let cleared = host
            .call("browser.ai.key.clear", &Json::Null)
            .unwrap()
            .unwrap();
        assert_eq!(cleared["removed"], Json::Bool(true));
        assert_eq!(cleared["keyStored"], Json::Bool(false));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn every_method_has_a_documented_risk() {
        // The methods `route` answers, read from this file.
        let source = include_str!("browser_host.rs");
        let start = source.find("fn route(").expect("route");
        let end = start + source[start..].find("_ => return None").expect("end");
        let routed: std::collections::BTreeSet<&str> = source[start..end]
            .split('"')
            .skip(1)
            .step_by(2)
            .filter(|s| s.starts_with("browser.") && !s.contains(' '))
            .collect();
        let listed: std::collections::BTreeSet<&str> =
            METHOD_RISK.iter().map(|(m, _)| *m).collect();
        assert_eq!(routed, listed, "METHOD_RISK must list every routed method");
        assert_eq!(listed.len(), METHOD_RISK.len(), "no duplicate");
        let levels = ["read", "change", "act", "supervised", "hud", "user"];
        let mut users: Vec<&str> = Vec::new();
        for (method, risk) in METHOD_RISK {
            assert!(levels.contains(risk), "{method}: {risk}");
            if *risk == "user" {
                users.push(method);
            }
        }
        let mut hud_only = HUD_ONLY_METHODS.to_vec();
        hud_only.sort_unstable();
        users.sort_unstable();
        assert_eq!(users, hud_only);
        // docs/API.md › Who may call what: the same level for each method.
        let api = include_str!("../../../docs/API.md");
        let section = &api[api.find("### Who may call what").expect("section")..];
        for (method, risk) in METHOD_RISK {
            let row = section
                .lines()
                .find(|l| l.starts_with(&format!("| `{method}` |")))
                .unwrap_or_else(|| panic!("docs/API.md: no row for {method}"));
            assert!(
                row.contains(&format!("| {risk} |")),
                "{method} should be {risk}: {row}"
            );
        }
    }

    #[test]
    fn with_the_token_off_only_read_methods_stay_open() {
        let (host, dir) = host("readonly");
        assert!(host.read_only("browser.config.get"));
        assert!(host.read_only("browser.memory"));
        for method in [
            "browser.config.set",
            "browser.restart",
            "browser.http.send",
            "browser.agent.act",
            "browser.users.remove",
            "browser.nope",
        ] {
            assert!(!host.read_only(method), "{method}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn hud_methods_need_the_secret() {
        let (host, dir) = host("hudsecret");
        for (method, risk) in METHOD_RISK {
            if *risk == "hud" {
                let err = host
                    .call(
                        method,
                        &Json::obj(vec![("agent", Json::String("a".into()))]),
                    )
                    .expect("routed")
                    .unwrap_err();
                assert_eq!(err.0, ERR_AGENT_REFUSED, "{method}");
            }
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn host(tag: &str) -> (BrowserHost, PathBuf) {
        let dir = std::env::temp_dir().join(format!("oxidefox-host-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let file = config::config_path(&dir);
        (
            BrowserHost::new(
                file.clone(),
                Config::default(),
                Json::obj(vec![("version", Json::String("x".into()))]),
            ),
            dir,
        )
    }

    #[test]
    fn a_downloaded_file_is_hashed_only_by_absolute_path_to_a_regular_file() {
        let (h, dir) = host("hash");
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("setup.exe");
        std::fs::write(&file, b"abc").unwrap();
        let call = |path: &str| {
            h.call(
                "browser.download.hash",
                &Json::obj(vec![("path", Json::String(path.into()))]),
            )
            .expect("a known method")
        };
        let got = call(&file.display().to_string()).unwrap();
        // SHA-256 of "abc" (FIPS 180-2 test vector).
        assert_eq!(
            got["sha256"],
            Json::String("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad".into())
        );
        assert_eq!(got["bytes"], Json::Number(3.0));
        assert!(call("setup.exe").unwrap_err().1.contains("absolute"));
        assert!(call(&dir.display().to_string())
            .unwrap_err()
            .1
            .contains("regular file"));
        assert!(call(&dir.join("gone.zip").display().to_string())
            .unwrap_err()
            .1
            .contains("cannot read"));
        assert!(h
            .call("browser.download.hash", &Json::obj(vec![]))
            .unwrap()
            .is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn values(pairs: Vec<(&str, Json)>) -> Json {
        Json::obj(vec![("values", Json::obj(pairs))])
    }

    #[test]
    fn the_settings_page_knows_every_weakened_protection() {
        let mut c = Config::default();
        c.privacy = config::Privacy::Balanced;
        c.https_only = false;
        c.safe_browsing = false;
        c.doh = "off".into();
        c.prefs.insert("x".into(), Json::Bool(true));
        c.sync = "mozilla".into();
        c.https_exceptions = "printer.lan".into();
        let mut keys: Vec<&str> = config::weakened(&c).into_iter().map(|(k, _)| k).collect();
        c.blocker = "standard".into();
        keys.extend(config::weakened(&c).into_iter().map(|(k, _)| k));
        c.adblock = false;
        keys.extend(config::weakened(&c).into_iter().map(|(k, _)| k));
        keys.sort();
        keys.dedup();
        assert_eq!(keys.len(), 9);
        let js = include_str!("../../../browser-ui/src/hud/settings-model.mjs");
        let costs = &js[js.find("export const WEAKENED_COST").unwrap()..];
        let costs = &costs[..costs.find("});").unwrap()];
        for key in keys {
            assert_eq!(costs.matches(&format!("    {key}: \"")).count(), 2, "{key}");
        }
        let (host, dir) = host("weakened");
        let snap = host.snapshot();
        assert_eq!(snap["weakened"], Json::Array(vec![]));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn outside_programs_cannot_weaken_protections_or_delete_data() {
        let values = |pairs: Vec<(&str, Json)>| {
            Json::obj(vec![(
                "values",
                Json::Object(pairs.into_iter().map(|(k, v)| (k.to_string(), v)).collect()),
            )])
        };
        oxidefox_daemon::server::set_caller_is_hud(false);
        for key in [
            "daemon_token",
            "prefs",
            "adblock",
            "ai_endpoint",
            "agent_permissions",
        ] {
            let refused = outside_refusal(
                "browser.config.set",
                &values(vec![(key, Json::Bool(false))]),
            );
            assert!(refused.is_some_and(|r| r.contains(key)), "{key}");
        }
        // Harmless settings stay open to scripts and agents.
        assert!(outside_refusal(
            "browser.config.set",
            &values(vec![("theme", Json::String("dark".into()))])
        )
        .is_none());
        for method in HUD_ONLY_METHODS {
            assert!(outside_refusal(method, &Json::Null).is_some(), "{method}");
        }
        // No downgrade and no restore from outside; a normal update check
        // and a new backup stay open.
        let p = |k: &str, v: Json| Json::obj(vec![(k, v)]);
        assert!(
            outside_refusal("browser.update.start", &p("previous", Json::Bool(true))).is_some()
        );
        assert!(outside_refusal("browser.update.start", &p("auto", Json::Bool(true))).is_none());
        assert!(outside_refusal(
            "browser.backup.request",
            &p("action", Json::String("restore".into()))
        )
        .is_some());
        assert!(outside_refusal(
            "browser.backup.request",
            &p("action", Json::String("backup".into()))
        )
        .is_none());
        assert!(outside_refusal("browser.config.get", &Json::Null).is_none());
        // The HUD (the user) may do all of it.
        oxidefox_daemon::server::set_caller_is_hud(true);
        assert!(outside_refusal("browser.users.remove", &Json::Null).is_none());
        assert!(outside_refusal(
            "browser.config.set",
            &values(vec![("daemon_token", Json::Bool(false))])
        )
        .is_none());
        oxidefox_daemon::server::set_caller_is_hud(false);
    }

    #[test]
    fn locked_settings_change_only_in_the_file() {
        // These calls come from the HUD (the user's settings).
        oxidefox_daemon::server::set_caller_is_hud(true);
        let (host, dir) = host("locked");
        let mut c = Config::default();
        config::apply(&mut c, "locked", &Json::String("privacy, adblock".into())).unwrap();
        config::save(&config::config_path(&dir), &c).unwrap();
        let err = host
            .call(
                "browser.config.set",
                &values(vec![
                    ("privacy", Json::String("balanced".into())),
                    ("theme", Json::String("light".into())),
                ]),
            )
            .unwrap()
            .unwrap_err();
        assert!(err.1.contains("privacy: locked"), "{}", err.1);
        let err = host
            .call(
                "browser.config.set",
                &values(vec![("locked", Json::String(String::new()))]),
            )
            .unwrap()
            .unwrap_err();
        assert!(err.1.contains("locked: locked"), "{}", err.1);
        // Nothing is saved when one key is refused.
        assert_eq!(
            config::load(&config::config_path(&dir)).config.theme,
            config::Theme::Dark
        );
        let ok = host
            .call(
                "browser.config.set",
                &values(vec![("theme", Json::String("light".into()))]),
            )
            .unwrap();
        assert!(ok.is_ok());
        // A reset keeps the locked values and the lock.
        let mut file = config::load(&config::config_path(&dir)).config;
        file.adblock = false;
        config::save(&config::config_path(&dir), &file).unwrap();
        host.call("browser.config.reset", &Json::Null)
            .unwrap()
            .unwrap();
        let after = config::load(&config::config_path(&dir)).config;
        assert!(!after.adblock, "locked value kept");
        assert_eq!(after.theme, config::Theme::Dark, "unlocked value reset");
        assert_eq!(after.locked, "privacy, adblock");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn engine_pages_come_from_a_fixed_list() {
        assert_eq!(internal_page("logins"), Some("about:logins"));
        assert_eq!(internal_page("protections"), Some("about:protections"));
        assert_eq!(internal_page("about:config"), None);
        assert!(INTERNAL_PAGES
            .iter()
            .all(|(_, url)| url.starts_with("about:")));
        let (host, dir) = host("pages");
        let bad = Json::obj(vec![("page", Json::String("javascript:alert(1)".into()))]);
        let err = host.call("browser.page.open", &bad).unwrap().unwrap_err();
        assert_eq!(err.0, ERR_INVALID_PARAMS);
        assert!(err.1.contains("logins"), "{}", err.1);
        let ok = Json::obj(vec![("page", Json::String("logins".into()))]);
        let err = host.call("browser.page.open", &ok).unwrap().unwrap_err();
        assert!(
            err.1.contains("unknown"),
            "no engine in this test: {}",
            err.1
        );
        // The settings page offers only pages the launcher knows.
        let js = include_str!("../../../browser-ui/src/hud/settings-model.mjs");
        let list = &js[js.find("export const ENGINE_PAGES").unwrap()..];
        let list = &list[..list.find("]);").unwrap()];
        for name in list.split('"').skip(1).step_by(2) {
            assert!(internal_page(name).is_some(), "{name}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn tor_open_refuses_non_web_addresses() {
        for url in [
            "file:///C:/Windows",
            "javascript:alert(1)",
            "ftp://x.onion/",
        ] {
            let params = Json::obj(vec![("url", Json::String(url.into()))]);
            assert_eq!(
                tor_open(&params).unwrap_err().0,
                ERR_INVALID_PARAMS,
                "{url}"
            );
        }
        let params = Json::obj(vec![("url", Json::Number(1.0))]);
        assert_eq!(tor_open(&params).unwrap_err().0, ERR_INVALID_PARAMS);
    }

    #[test]
    fn every_browser_method_is_documented() {
        let api = include_str!("../../../docs/API.md");
        let source = include_str!("browser_host.rs");
        let call = &source[source.find("fn route(&self, method: &str").unwrap()..];
        let call = &call[..call.find("\n}\n").unwrap()];
        let mut count = 0;
        for line in call.lines() {
            let line = line.trim();
            if let Some(rest) = line.strip_prefix("\"browser.") {
                let method = format!("browser.{}", rest.split('"').next().unwrap());
                assert!(
                    api.contains(&format!("`{method}`")),
                    "{method} is not in docs/API.md"
                );
                count += 1;
            }
        }
        assert!(count >= 25, "{count}");
    }

    #[test]
    fn presets_are_served_typed_and_accepted_by_config_set() {
        // These calls come from the HUD (the user's settings).
        oxidefox_daemon::server::set_caller_is_hud(true);
        let (host, dir) = host("presets");
        let got = host
            .call("browser.presets.get", &Json::Null)
            .unwrap()
            .unwrap();
        let Some(Json::Array(presets)) = got.get("presets") else {
            panic!("presets: {got}");
        };
        assert_eq!(presets.len(), config::PRESETS.len());
        let dev = presets
            .iter()
            .find(|p| p["name"] == Json::String("dev".into()))
            .unwrap();
        assert_eq!(dev["values"]["full_urls"], Json::Bool(true));
        assert_eq!(dev["values"]["privacy"], Json::String("strict".into()));
        for preset in presets {
            let values = preset["values"].clone();
            let set = host
                .call("browser.config.set", &Json::obj(vec![("values", values)]))
                .unwrap();
            assert!(set.is_ok(), "{}", preset["name"]);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn agent_actions_are_logged_without_typed_text() {
        let (host, dir) = host("agentlog");
        let logged = host
            .call(
                "browser.agent.log",
                &Json::parse(r#"{"entry":{"action":"type","target":"n2","text":"sk-secret"}}"#)
                    .unwrap(),
            )
            .unwrap()
            .unwrap();
        assert_eq!(logged["textLength"], Json::Number(9.0));
        let got = host
            .call(
                "browser.agent.log.get",
                &Json::parse(r#"{"limit":5}"#).unwrap(),
            )
            .unwrap()
            .unwrap();
        assert_eq!(got["count"], Json::Number(1.0));
        assert!(!got.to_string().contains("sk-secret"));
        let bad = host
            .call(
                "browser.agent.log",
                &Json::parse(r#"{"target":"n1"}"#).unwrap(),
            )
            .unwrap();
        assert_eq!(bad.unwrap_err().0, ERR_INVALID_PARAMS);
        // An agent may not erase its traces; the user (the HUD) may.
        let refused = host.call("browser.agent.log.clear", &Json::Null).unwrap();
        assert_eq!(refused.unwrap_err().0, ERR_OUTSIDE_REFUSED);
        oxidefox_daemon::server::set_caller_is_hud(true);
        let cleared = host
            .call("browser.agent.log.clear", &Json::Null)
            .unwrap()
            .unwrap();
        oxidefox_daemon::server::set_caller_is_hud(false);
        assert_eq!(cleared["removed"], Json::Number(1.0));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn disk_reports_free_space_of_the_profile_disk() {
        let (host, dir) = host("disk");
        let disk = host.call("browser.disk", &Json::Null).unwrap().unwrap();
        // Known on CI machines (df / dir); never negative, flags consistent.
        if let Json::Number(free) = disk["freeBytes"] {
            assert!(free > 0.0);
            let low = free < crate::resilience::LOW_DISK_BYTES as f64;
            assert_eq!(disk["low"], Json::Bool(low));
        } else {
            assert_eq!(disk["low"], Json::Bool(false));
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn get_set_reset_round_trip_and_track_pending_restart() {
        // These calls come from the HUD (the user's settings).
        oxidefox_daemon::server::set_caller_is_hud(true);
        let (host, dir) = host("roundtrip");
        let snap = host
            .call("browser.config.get", &Json::Null)
            .unwrap()
            .unwrap();
        assert_eq!(snap["config"]["theme"], Json::String("dark".into()));
        assert_eq!(snap["restartNeeded"], Json::Bool(false));
        assert!(snap["keys"].to_string().contains("\"options\""));
        assert!(snap["keys"].to_string().contains("\"default\":\"saver\""));

        let after = host
            .call(
                "browser.config.set",
                &values(vec![
                    ("theme", Json::String("light".into())),
                    ("accent", Json::String("#2563eb".into())),
                ]),
            )
            .unwrap()
            .unwrap();
        assert_eq!(after["config"]["accent"], Json::String("#2563eb".into()));
        assert_eq!(after["restartNeeded"], Json::Bool(true));

        let info = host.call("browser.info", &Json::Null).unwrap().unwrap();
        assert_eq!(info["restartNeeded"], Json::Bool(true));

        let reset = host
            .call("browser.config.reset", &Json::Null)
            .unwrap()
            .unwrap();
        assert_eq!(reset["config"]["theme"], Json::String("dark".into()));
        assert_eq!(reset["restartNeeded"], Json::Bool(false));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn backups_are_listed_and_requests_validated() {
        let (host, dir) = host("backups");
        // The user's settings page: restoring is the user's alone.
        oxidefox_daemon::server::set_caller_is_hud(true);
        let profile = dir.join("profile");
        std::fs::create_dir_all(&profile).unwrap();
        std::fs::write(profile.join("places.sqlite"), "bookmarks").unwrap();
        let backups = crate::backup::backups_dir(&dir);
        let taken = crate::backup::create(&profile, &backups, "manual").unwrap();

        let list = host
            .call("browser.backup.list", &Json::Null)
            .unwrap()
            .unwrap();
        let Json::Array(items) = &list["backups"] else {
            panic!("backups is an array")
        };
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["name"], Json::String(taken.name.clone()));
        assert_eq!(items[0]["label"], Json::String("manual".into()));
        assert_eq!(list["pending"], Json::Null);

        let ask = |action: &str, name: &str| {
            host.call(
                "browser.backup.request",
                &Json::obj(vec![
                    ("action", Json::String(action.into())),
                    ("name", Json::String(name.into())),
                ]),
            )
            .unwrap()
        };
        assert_eq!(ask("restore", "../etc").unwrap_err().0, ERR_INVALID_PARAMS);
        assert_eq!(ask("explode", "").unwrap_err().0, ERR_INVALID_PARAMS);
        let queued = ask("restore", &taken.name).unwrap();
        assert_eq!(queued["pending"]["action"], Json::String("restore".into()));
        assert_eq!(queued["pending"]["name"], Json::String(taken.name.clone()));
        assert_eq!(ask("cancel", "").unwrap()["pending"], Json::Null);
        oxidefox_daemon::server::set_caller_is_hud(false);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn folder_requests_are_validated() {
        let (host, dir) = host("folder");
        let err = host
            .call(
                "browser.folder.open",
                &Json::obj(vec![("which", Json::String("../../etc".into()))]),
            )
            .unwrap()
            .unwrap_err();
        assert_eq!(err.0, ERR_INVALID_PARAMS);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn update_status_without_a_bundled_engine() {
        let (host, dir) = host("update");
        let state = host
            .call("browser.update.get", &Json::Null)
            .unwrap()
            .unwrap();
        assert_eq!(state["state"], Json::String("idle".into()));
        assert_eq!(state["supported"], Json::Bool(false));
        assert_eq!(state["pending"], Json::Null);
        let err = host
            .call("browser.update.start", &Json::Null)
            .unwrap()
            .unwrap_err();
        assert_eq!(err.0, ERR_INVALID_PARAMS);
        let cancel = host
            .call("browser.update.cancel", &Json::Null)
            .unwrap()
            .unwrap();
        assert_eq!(cancel["cancelled"], Json::Bool(false), "nothing to cancel");
        // While downloading, the progress comes from the partial archive.
        let staging = crate::update::update_dir(&host.update_home());
        std::fs::create_dir_all(&staging).unwrap();
        std::fs::write(staging.join("OxideFox-v9-windows-x64.zip"), [0u8; 250]).unwrap();
        *host.download.lock().unwrap() = Some(("OxideFox-v9-windows-x64.zip".into(), 1000));
        *host.update.lock().unwrap() = ("downloading".into(), "v9".into());
        let state = host
            .call("browser.update.get", &Json::Null)
            .unwrap()
            .unwrap();
        assert_eq!(state["progress"]["percent"], Json::Number(25.0));
        assert_eq!(state["progress"]["total"], Json::Number(1000.0));
        let _ = std::fs::remove_dir_all(&staging);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn invalid_values_write_nothing() {
        let (host, dir) = host("invalid");
        let err = host
            .call(
                "browser.config.set",
                &values(vec![
                    ("theme", Json::String("light".into())),
                    ("accent", Json::String("red".into())),
                ]),
            )
            .unwrap()
            .unwrap_err();
        assert_eq!(err.0, ERR_INVALID_PARAMS);
        assert!(err.1.contains("accent"));
        assert!(!config::config_path(&dir).exists());
        assert!(host
            .call("browser.config.set", &Json::Null)
            .unwrap()
            .is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn restart_flag_and_unknown_methods() {
        let (host, _dir) = host("restart");
        assert!(!host.take_restart());
        host.call("browser.restart", &Json::Null).unwrap().unwrap();
        assert!(host.take_restart());
        assert!(!host.take_restart(), "the flag is consumed");
        assert!(host.call("browser.nope", &Json::Null).is_none());
    }

    #[test]
    fn the_confirmation_shows_only_the_site_and_short_names() {
        let p = |json: &str| Json::parse(json).unwrap();
        assert_eq!(
            confirm_detail(
                "browser.http.send",
                &p(
                    r#"{"method":"post","url":"https://user:pw@api.example.com/v1/x?key=sk-1","headers":{"Authorization":"Bearer sk-2"},"body":"secret"}"#
                )
            ),
            "POST api.example.com"
        );
        assert_eq!(
            confirm_detail(
                "browser.http.send",
                &p(r#"{"url":"http://127.0.0.1:3000/"}"#)
            ),
            "GET 127.0.0.1:3000"
        );
        assert_eq!(confirm_detail("browser.http.send", &p("{}")), "GET");
        assert_eq!(
            confirm_detail(
                "browser.tor.open",
                &p(r#"{"url":"http://abc.onion/path#x"}"#)
            ),
            "abc.onion"
        );
        assert_eq!(
            confirm_detail(
                "browser.users.open",
                &p(r#"{"name":"work","url":"https://mail.example.org/inbox"}"#)
            ),
            "work · mail.example.org"
        );
        assert_eq!(
            confirm_detail("browser.users.open", &p(r#"{"name":"guest"}"#)),
            "guest"
        );
        assert_eq!(
            confirm_detail("browser.page.open", &p(r#"{"page":"about:support"}"#)),
            "about:support"
        );
        assert_eq!(
            confirm_detail("browser.folder.open", &p(r#"{"which":"profile"}"#)),
            "profile"
        );
        assert_eq!(
            confirm_detail(
                "browser.ai.chat",
                &p(r#"{"messages":[{"role":"user","content":"my secret"}]}"#)
            ),
            ""
        );
        assert_eq!(confirm_detail("browser.restart", &Json::Null), "");
        let long = format!(r#"{{"page":"{}\u0007x"}}"#, "a".repeat(100));
        let got = confirm_detail("browser.page.open", &p(&long));
        assert_eq!(got.chars().count(), 80);
        assert!(!got.contains('\u{7}'));
        assert_eq!(method_risk("browser.restart"), Some("act"));
        assert_eq!(method_risk("browser.info"), Some("read"));
        assert_eq!(method_risk("browser.nope"), None);
    }

    #[test]
    fn an_outside_programs_act_call_waits_for_the_user() {
        use oxidefox_daemon::server::{set_caller_is_hud, set_caller_is_outside};
        let (host, dir) = host("confirm");
        let host = Arc::new(host.with_agent_secret(Some("hud-secret".into())));
        // An outside program asks for a restart from its own connection.
        let outside = |method: &'static str, params: Json| {
            let host = Arc::clone(&host);
            std::thread::spawn(move || {
                set_caller_is_hud(false);
                set_caller_is_outside(true);
                host.call(method, &params).unwrap()
            })
        };
        let answer = |allowed: bool| {
            let job = host
                .agents
                .next(std::time::Duration::from_secs(5))
                .expect("a job");
            assert_eq!(job["agent"], Json::String(OUTSIDE_AGENT.into()));
            assert_eq!(job["request"]["kind"], Json::String("confirm".into()));
            let id = job["id"].as_number().unwrap() as u64;
            let reply = Json::obj(vec![(
                "allowed",
                Json::Number(if allowed { 1.0 } else { 0.0 }),
            )]);
            host.agents
                .done(
                    id,
                    OUTSIDE_AGENT,
                    reply,
                    u32::from(!allowed),
                    u32::from(allowed),
                )
                .unwrap();
            job
        };
        let call = outside("browser.restart", Json::Null);
        let job = answer(false);
        assert_eq!(
            job["request"]["method"],
            Json::String("browser.restart".into())
        );
        assert_eq!(call.join().unwrap().unwrap_err().0, ERR_OUTSIDE_DECLINED);
        assert!(!host.take_restart(), "declined: nothing happened");
        let call = outside("browser.restart", Json::Null);
        answer(true);
        assert!(call.join().unwrap().is_ok());
        assert!(host.take_restart(), "allowed: it happened");
        // The window timed out unanswered: a timeout, not a refusal.
        let call = outside("browser.restart", Json::Null);
        let job = host
            .agents
            .next(std::time::Duration::from_secs(5))
            .expect("a job");
        let id = job["id"].as_number().unwrap() as u64;
        let unanswered = Json::parse(r#"{"allowed":0,"denied":0,"answered":false}"#).unwrap();
        host.agents
            .done(id, OUTSIDE_AGENT, unanswered, 0, 0)
            .unwrap();
        assert_eq!(call.join().unwrap().unwrap_err().0, ERR_AGENT_TIMEOUT);
        assert!(!host.take_restart(), "unanswered: nothing happened");
        // The detail shows the site only.
        let call = outside(
            "browser.tor.open",
            Json::parse(r#"{"url":"ftp://x.onion/secret"}"#).unwrap(),
        );
        let job = answer(false);
        assert_eq!(job["request"]["detail"], Json::String("x.onion".into()));
        assert_eq!(call.join().unwrap().unwrap_err().0, ERR_OUTSIDE_DECLINED);
        // Three declined in a row (the allowed one reset the count) block
        // outside programs until the user allows them again.
        for _ in 0..2 {
            let call = outside("browser.restart", Json::Null);
            answer(false);
            assert_eq!(call.join().unwrap().unwrap_err().0, ERR_OUTSIDE_DECLINED);
        }
        let call = outside("browser.restart", Json::Null);
        assert_eq!(
            call.join().unwrap().unwrap_err().0,
            ERR_AGENT_REFUSED,
            "blocked"
        );
        assert!(host.agents.unblock(OUTSIDE_AGENT));
        // Reading needs no confirmation; nor do the HUD's calls, nor the
        // launcher's own (its threads are neither outside nor the HUD).
        let read = outside("browser.info", Json::Null);
        assert!(read.join().unwrap().is_ok());
        let hud = {
            let host = Arc::clone(&host);
            std::thread::spawn(move || {
                set_caller_is_hud(true);
                set_caller_is_outside(false);
                host.call("browser.restart", &Json::Null).unwrap()
            })
        };
        assert!(hud.join().unwrap().is_ok());
        assert!(host.take_restart());
        let own = {
            let host = Arc::clone(&host);
            std::thread::spawn(move || host.call("browser.restart", &Json::Null).unwrap())
        };
        assert!(own.join().unwrap().is_ok());
        assert!(host.take_restart());
        // Each decision is in the agent log, with the method.
        let log = host
            .call(
                "browser.agent.log.get",
                &Json::parse(r#"{"limit":20}"#).unwrap(),
            )
            .unwrap()
            .unwrap()
            .to_string();
        assert!(
            log.contains("\"status\":\"declined\"")
                && log.contains("\"status\":\"allowed\"")
                && log.contains("\"status\":\"blocked\""),
            "{log}"
        );
        assert!(!log.contains("secret"), "{log}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn without_the_hud_an_outside_call_goes_on_as_before() {
        use oxidefox_daemon::server::{set_caller_is_hud, set_caller_is_outside};
        let (host, dir) = host("confirm-none");
        let host = Arc::new(host);
        let call = {
            let host = Arc::clone(&host);
            std::thread::spawn(move || {
                set_caller_is_hud(false);
                set_caller_is_outside(true);
                host.call("browser.restart", &Json::Null).unwrap()
            })
        };
        assert!(
            call.join().unwrap().is_ok(),
            "an installed Firefox has no HUD to ask"
        );
        assert!(host.take_restart());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
