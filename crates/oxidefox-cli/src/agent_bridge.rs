//! # Agent bridge: supervised actions on real tabs
//!
//! An AI agent (Claude Code, Codex, a script…) asks the launcher to act on a
//! tab with `browser.agent.act`; the OxideFox HUD inside Gecko picks the
//! request up with `browser.agent.next` (a long poll), shows the user the m10
//! opt-in and confirmation prompts in the page, applies what was allowed and
//! answers with `browser.agent.done`. The agent's call returns that answer.
//!
//! The agent never supplies the confirmations: only the HUD, which proves
//! itself with a per-launch secret it reads from the enterprise policies
//! (`browser.storage.managed`, `agentSecret`), can pick requests up and
//! answer them. Denied prompts are counted per agent: after
//! [`DENIAL_LIMIT`] in a row the agent is blocked until the user allows it
//! again (`browser.agent.unblock`, from the sidebar).
//!
//! Honest limit: an agent that runs shell commands as the same Windows user
//! can read the secret like any other file of that user; the bridge
//! supervises what agents do *through the browser*, it is not a sandbox.

use std::collections::{BTreeMap, BTreeSet, HashMap, VecDeque};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};

use oxidefox_protocol::json::Json;

/// Denied prompts in a row that block an agent.
pub const DENIAL_LIMIT: u32 = 3;
/// Longest an agent waits for the user, by default and at most.
pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(120);
/// Upper bound for `timeoutMs`.
pub const MAX_TIMEOUT: Duration = Duration::from_secs(600);
/// Longest `browser.agent.next` waits before answering "nothing".
pub const MAX_POLL: Duration = Duration::from_secs(25);
/// Requests waiting at once (more are refused).
pub const MAX_PENDING: usize = 8;
/// Actions in one request (the m10 token budget).
pub const MAX_ACTIONS: usize = 24;

/// A request waiting for, or being handled by, the HUD.
struct Job {
    id: u64,
    agent: String,
    request: Json,
}

#[derive(Default)]
struct State {
    next_id: u64,
    queue: VecDeque<Job>,
    /// Requests the HUD took, by id (so a late answer to an abandoned
    /// request is ignored).
    taken: BTreeSet<u64>,
    results: HashMap<u64, Json>,
    denials: BTreeMap<String, u32>,
    blocked: BTreeSet<String>,
}

/// The queue shared by the agents' calls and the HUD's long poll.
pub struct Bridge {
    secret: Option<String>,
    state: Mutex<State>,
    changed: Condvar,
}

/// Why `submit` returned no answer.
#[derive(Debug, PartialEq, Eq)]
pub enum Refusal {
    /// The HUD cannot be reached (no secret: an installed Firefox).
    Unavailable,
    /// The agent is blocked after too many denials.
    Blocked,
    /// Too many requests already wait.
    Busy,
    /// Nobody answered in time (HUD closed, or the user did not decide).
    Timeout,
}

impl Bridge {
    /// A bridge whose HUD proves itself with `secret`; `None` disables it
    /// (the engine does not read OxideFox's policies).
    pub fn new(secret: Option<String>) -> Self {
        Bridge {
            secret,
            state: Mutex::new(State::default()),
            changed: Condvar::new(),
        }
    }

    /// Whether `given` is the HUD's secret.
    pub fn is_hud(&self, given: &str) -> bool {
        match &self.secret {
            Some(secret) => constant_time_eq(secret.as_bytes(), given.as_bytes()),
            None => false,
        }
    }

    /// Whether the HUD can be reached at all.
    pub fn available(&self) -> bool {
        self.secret.is_some()
    }

    /// Queue `request` for `agent` and wait for the HUD's answer.
    pub fn submit(&self, agent: &str, request: Json, timeout: Duration) -> Result<Json, Refusal> {
        if self.secret.is_none() {
            return Err(Refusal::Unavailable);
        }
        let deadline = Instant::now() + timeout.min(MAX_TIMEOUT);
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if state.blocked.contains(agent) {
            return Err(Refusal::Blocked);
        }
        if state.queue.len() + state.taken.len() >= MAX_PENDING {
            return Err(Refusal::Busy);
        }
        state.next_id += 1;
        let id = state.next_id;
        state.queue.push_back(Job {
            id,
            agent: agent.to_string(),
            request,
        });
        self.changed.notify_all();
        loop {
            if let Some(result) = state.results.remove(&id) {
                return Ok(result);
            }
            let now = Instant::now();
            if now >= deadline {
                state.queue.retain(|job| job.id != id);
                state.taken.remove(&id);
                return Err(Refusal::Timeout);
            }
            state = self
                .changed
                .wait_timeout(state, deadline - now)
                .unwrap_or_else(|e| e.into_inner())
                .0;
        }
    }

    /// The next request for the HUD (`{id, agent, request}`), waiting up to
    /// `wait` (at most [`MAX_POLL`]); `None` when nothing came.
    pub fn next(&self, wait: Duration) -> Option<Json> {
        let deadline = Instant::now() + wait.min(MAX_POLL);
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            if let Some(job) = state.queue.pop_front() {
                state.taken.insert(job.id);
                return Some(Json::obj(vec![
                    ("id", Json::Number(job.id as f64)),
                    ("agent", Json::String(job.agent)),
                    ("request", job.request),
                ]));
            }
            let now = Instant::now();
            if now >= deadline {
                return None;
            }
            state = self
                .changed
                .wait_timeout(state, deadline - now)
                .unwrap_or_else(|e| e.into_inner())
                .0;
        }
    }

    /// The HUD's answer to request `id` for `agent`: `denied` prompts the
    /// user refused, `allowed` prompts they accepted. Returns whether the
    /// agent is now blocked, or `None` for an unknown (abandoned) request.
    pub fn done(
        &self,
        id: u64,
        agent: &str,
        result: Json,
        denied: u32,
        allowed: u32,
    ) -> Option<bool> {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if !state.taken.remove(&id) {
            return None;
        }
        if allowed > 0 {
            state.denials.remove(agent);
        } else if denied > 0 {
            let count = state.denials.entry(agent.to_string()).or_insert(0);
            *count = (*count + denied).min(DENIAL_LIMIT);
            if *count >= DENIAL_LIMIT {
                state.blocked.insert(agent.to_string());
            }
        }
        let blocked = state.blocked.contains(agent);
        state.results.insert(id, result);
        self.changed.notify_all();
        Some(blocked)
    }

    /// Let a blocked agent ask again. Returns whether it was blocked.
    pub fn unblock(&self, agent: &str) -> bool {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        state.denials.remove(agent);
        state.blocked.remove(agent)
    }

    /// `{available, pending, blocked: [agents], denials: {agent: n}}`.
    pub fn status(&self) -> Json {
        let state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        Json::obj(vec![
            ("available", Json::Bool(self.secret.is_some())),
            (
                "pending",
                Json::Number((state.queue.len() + state.taken.len()) as f64),
            ),
            (
                "blocked",
                Json::Array(state.blocked.iter().cloned().map(Json::String).collect()),
            ),
            (
                "denials",
                Json::Object(
                    state
                        .denials
                        .iter()
                        .map(|(k, v)| (k.clone(), Json::Number(f64::from(*v))))
                        .collect(),
                ),
            ),
        ])
    }
}

/// Compare without stopping at the first difference.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// A fresh 128-bit secret as 32 hex digits, from the operating system's
/// randomness (the keys of std's `RandomState`).
pub fn new_secret() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let mut out = String::with_capacity(32);
    for round in 0..2u8 {
        let mut hasher = RandomState::new().build_hasher();
        hasher.write_u8(round);
        hasher.write_u128(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| d.as_nanos()),
        );
        out.push_str(&format!("{:016x}", hasher.finish()));
    }
    out
}

/// A valid agent name: 1 to 40 of `A-Z a-z 0-9 . _ -` (shown to the user).
pub fn valid_agent(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 40
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// Validate `browser.agent.act` params into the request the HUD receives:
/// `{actions, open?, fingerprint?}`.
pub fn request_from_params(params: &Json) -> Result<Json, String> {
    let mut out = Vec::new();
    let actions = match params.get("actions") {
        None | Some(Json::Null) => Vec::new(),
        Some(Json::Array(list)) => list.clone(),
        Some(_) => return Err("`actions` must be an array".into()),
    };
    if actions.len() > MAX_ACTIONS {
        return Err(format!("at most {MAX_ACTIONS} actions per request"));
    }
    for action in &actions {
        let kind = match action.get("type") {
            Some(Json::String(kind)) => kind.as_str(),
            _ => return Err("every action needs a `type`".into()),
        };
        if !matches!(kind, "click" | "focus" | "read" | "scroll" | "type") {
            return Err(format!(
                "unsupported action type `{kind}` (click, focus, read, scroll, type)"
            ));
        }
        if !matches!(action.get("target"), Some(Json::String(_))) {
            return Err("every action needs a `target` node id such as \"n12\"".into());
        }
    }
    out.push(("actions", Json::Array(actions)));
    match params.get("open") {
        None | Some(Json::Null) => {}
        Some(Json::String(url)) => {
            let lower = url.to_ascii_lowercase();
            if !(lower.starts_with("https://") || lower.starts_with("http://")) || url.len() > 2000
            {
                return Err("`open` must be an http(s) address of at most 2000 characters".into());
            }
            out.push(("open", Json::String(url.clone())));
        }
        Some(_) => return Err("`open` must be a string".into()),
    }
    match params.get("fingerprint") {
        None | Some(Json::Null) => {}
        Some(Json::String(f)) if f.len() <= 64 => {
            out.push(("fingerprint", Json::String(f.clone())));
        }
        Some(_) => return Err("`fingerprint` must be the string a previous answer gave".into()),
    }
    Ok(Json::obj(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::thread;

    fn hud(bridge: &Bridge, answer: Json, denied: u32, allowed: u32) -> Option<bool> {
        let job = bridge.next(Duration::from_secs(5)).expect("a request");
        let id = match job.get("id") {
            Some(Json::Number(n)) => *n as u64,
            _ => panic!("no id"),
        };
        let agent = match job.get("agent") {
            Some(Json::String(a)) => a.clone(),
            _ => panic!("no agent"),
        };
        bridge.done(id, &agent, answer, denied, allowed)
    }

    #[test]
    fn a_request_waits_for_the_hud_and_gets_its_answer() {
        let bridge = Arc::new(Bridge::new(Some("s3cret".into())));
        assert!(bridge.is_hud("s3cret"));
        assert!(!bridge.is_hud("s3cre"));
        assert!(!bridge.is_hud(""));
        let agent = {
            let bridge = Arc::clone(&bridge);
            thread::spawn(move || {
                bridge.submit("claude", Json::obj(vec![]), Duration::from_secs(5))
            })
        };
        assert_eq!(hud(&bridge, Json::String("ok".into()), 0, 0), Some(false));
        assert_eq!(agent.join().unwrap(), Ok(Json::String("ok".into())));
        assert_eq!(bridge.next(Duration::from_millis(10)), None);
    }

    #[test]
    fn three_denials_in_a_row_block_the_agent_until_unblocked() {
        let bridge = Arc::new(Bridge::new(Some("s".into())));
        for round in 1..=3u32 {
            let b = Arc::clone(&bridge);
            let agent =
                thread::spawn(move || b.submit("codex", Json::Null, Duration::from_secs(5)));
            assert_eq!(hud(&bridge, Json::Null, 1, 0), Some(round == 3));
            assert!(agent.join().unwrap().is_ok());
        }
        assert_eq!(
            bridge.submit("codex", Json::Null, Duration::from_secs(1)),
            Err(Refusal::Blocked)
        );
        assert!(bridge
            .status()
            .to_string()
            .contains("\"blocked\":[\"codex\"]"));
        assert!(bridge.unblock("codex"));
        assert!(!bridge.unblock("codex"));
        // An approval clears the streak.
        let b = Arc::clone(&bridge);
        let agent = thread::spawn(move || b.submit("codex", Json::Null, Duration::from_secs(5)));
        assert_eq!(hud(&bridge, Json::Null, 2, 0), Some(false));
        agent.join().unwrap().unwrap();
        let b = Arc::clone(&bridge);
        let agent = thread::spawn(move || b.submit("codex", Json::Null, Duration::from_secs(5)));
        assert_eq!(hud(&bridge, Json::Null, 0, 1), Some(false));
        agent.join().unwrap().unwrap();
        assert!(!bridge.status().to_string().contains("codex"));
    }

    #[test]
    fn no_answer_times_out_and_a_late_answer_is_ignored() {
        let bridge = Bridge::new(Some("s".into()));
        assert_eq!(
            bridge.submit("a", Json::Null, Duration::from_millis(30)),
            Err(Refusal::Timeout)
        );
        assert_eq!(
            bridge.next(Duration::from_millis(1)),
            None,
            "the request was withdrawn"
        );
        assert_eq!(bridge.done(1, "a", Json::Null, 0, 0), None);
        assert_eq!(
            Bridge::new(None).submit("a", Json::Null, Duration::from_secs(1)),
            Err(Refusal::Unavailable)
        );
        assert!(!Bridge::new(None).is_hud(""));
    }

    #[test]
    fn requests_and_agent_names_are_validated() {
        assert!(valid_agent("claude-code_2.1"));
        assert!(!valid_agent(""));
        assert!(!valid_agent("a b"));
        assert!(!valid_agent(&"x".repeat(41)));
        let ok = Json::parse(
            r#"{"actions":[{"type":"click","target":"n3"}],"open":"https://example.org/","fingerprint":"ab12","confirm":[0]}"#,
        )
        .unwrap();
        let request = request_from_params(&ok).unwrap();
        assert!(
            request.get("confirm").is_none(),
            "an agent cannot confirm for the user"
        );
        assert!(request.get("open").is_some());
        for bad in [
            r#"{"actions":[{"type":"submit","target":"n3"}]}"#,
            r#"{"actions":[{"type":"click"}]}"#,
            r#"{"actions":{}}"#,
            r#"{"open":"javascript:alert(1)"}"#,
            r#"{"open":"file:///C:/"}"#,
        ] {
            assert!(
                request_from_params(&Json::parse(bad).unwrap()).is_err(),
                "{bad}"
            );
        }
        let many = format!(
            r#"{{"actions":[{}]}}"#,
            vec![r#"{"type":"read","target":"n1"}"#; MAX_ACTIONS + 1].join(",")
        );
        assert!(request_from_params(&Json::parse(&many).unwrap()).is_err());
    }

    #[test]
    fn secrets_are_fresh_hex() {
        let (a, b) = (new_secret(), new_secret());
        assert_eq!(a.len(), 32);
        assert!(a.bytes().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }
}
