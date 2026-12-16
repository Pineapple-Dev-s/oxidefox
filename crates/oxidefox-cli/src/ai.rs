//! # AI assistant: provider key and chat requests
//!
//! The assistant talks to any OpenAI-compatible provider (`ai_endpoint`,
//! `ai_model` in the config). Two rules shape this module:
//!
//! - **The API key never leaves this process.** It is stored next to
//!   `config.json` in [`KEY_FILE`], encrypted with Windows DPAPI (only the
//!   same Windows user on the same PC can decrypt it); elsewhere the file is
//!   readable by the user alone. No RPC method returns it: the daemon sends
//!   the request itself, through the system `curl` (no TLS code in OxideFox,
//!   zero dependencies), and the key goes to `curl` on its standard input,
//!   never on a command line or in a file.
//! - **Nothing is sent without a user action.** The browser asks before the
//!   key is used in a session ([`Session`]); the CLI's `oxidefox ai ask` is
//!   itself that action.
//!
//! Honest limit: a program running as the same user can ask DPAPI too, as it
//! can read the browser profile; the encryption protects the key at rest
//! (copied files, backups, another account), not against malware.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use oxidefox_protocol::json::Json;

/// The encrypted key, next to `config.json`.
pub const KEY_FILE: &str = "ai-key.bin";
/// Longest accepted key.
pub const MAX_KEY_CHARS: usize = 512;
/// Most characters sent in one request (all messages together).
pub const MAX_REQUEST_CHARS: usize = 200_000;
/// Longest a request may take, in seconds.
pub const TIMEOUT_SECS: u64 = 180;
/// Longest a session authorization may last, in minutes.
pub const MAX_ALLOW_MINUTES: u64 = 480;

/// How the key is protected on this system, for the user.
pub fn protection() -> &'static str {
    if cfg!(windows) {
        "dpapi"
    } else {
        "file-permissions"
    }
}

/// Whether `key` looks like an API key: printable ASCII without spaces,
/// quotes or backslashes, 8 to [`MAX_KEY_CHARS`] characters.
pub fn valid_key(key: &str) -> bool {
    (8..=MAX_KEY_CHARS).contains(&key.len())
        && key
            .bytes()
            .all(|b| b.is_ascii_graphic() && b != b'"' && b != b'\\')
}

fn key_path(data_dir: &Path) -> PathBuf {
    data_dir.join(KEY_FILE)
}

/// Store `key` (trimmed), replacing any earlier one.
pub fn save_key(data_dir: &Path, key: &str) -> Result<(), String> {
    let key = key.trim();
    if !valid_key(key) {
        return Err(
            "that does not look like an API key (8–512 visible characters, no spaces or quotes)"
                .into(),
        );
    }
    fs::create_dir_all(data_dir)
        .map_err(|e| format!("cannot create {}: {e}", data_dir.display()))?;
    let bytes = protect(key.as_bytes())?;
    let path = key_path(data_dir);
    let tmp = data_dir.join(format!("{KEY_FILE}.tmp"));
    write_private(&tmp, &bytes).map_err(|e| format!("cannot write {}: {e}", tmp.display()))?;
    fs::rename(&tmp, &path).map_err(|e| format!("cannot save {}: {e}", path.display()))
}

/// The stored key, if any (and readable by this user on this PC).
pub fn load_key(data_dir: &Path) -> Option<String> {
    let bytes = fs::read(key_path(data_dir)).ok()?;
    let plain = unprotect(&bytes).ok()?;
    String::from_utf8(plain).ok().filter(|k| valid_key(k))
}

/// Whether a key is stored.
pub fn has_key(data_dir: &Path) -> bool {
    key_path(data_dir).is_file()
}

/// Delete the stored key; true when there was one.
pub fn forget_key(data_dir: &Path) -> bool {
    fs::remove_file(key_path(data_dir)).is_ok()
}

pub(crate) fn write_private(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    restrict_to_owner(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

/// Keep other accounts of this PC out of a secret file (the AI key, the
/// daemon's client token): on Windows, a protected ACL that grants the file
/// owner and SYSTEM only, set before anything is written. A portable copy
/// may live in a shared folder whose inherited rights let every user read.
/// On Unix the file is created with mode 0600 instead.
pub(crate) fn restrict_to_owner(path: &Path) -> io::Result<()> {
    #[cfg(windows)]
    {
        owner_acl::apply(path)
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Ok(())
    }
}

#[cfg(windows)]
#[allow(unsafe_code)]
mod owner_acl {
    use std::io;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;

    /// Owner rights and SYSTEM, full control; "P": inherited entries dropped.
    const SDDL: &str = "D:P(A;;FA;;;OW)(A;;FA;;;SY)";
    const SDDL_REVISION_1: u32 = 1;
    const DACL_SECURITY_INFORMATION: u32 = 0x4;
    const PROTECTED_DACL_SECURITY_INFORMATION: u32 = 0x8000_0000;

    #[link(name = "advapi32")]
    extern "system" {
        fn ConvertStringSecurityDescriptorToSecurityDescriptorW(
            sddl: *const u16,
            revision: u32,
            descriptor: *mut *mut core::ffi::c_void,
            size: *mut u32,
        ) -> i32;
        fn SetFileSecurityW(
            file: *const u16,
            information: u32,
            descriptor: *mut core::ffi::c_void,
        ) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(memory: *mut core::ffi::c_void) -> *mut core::ffi::c_void;
    }

    fn wide(text: &std::ffi::OsStr) -> Vec<u16> {
        text.encode_wide().chain(std::iter::once(0)).collect()
    }

    pub fn apply(path: &Path) -> io::Result<()> {
        let sddl = wide(std::ffi::OsStr::new(SDDL));
        let file = wide(path.as_os_str());
        let mut descriptor: *mut core::ffi::c_void = core::ptr::null_mut();
        // SAFETY: both strings are NUL-terminated UTF-16 buffers that outlive
        // the calls; the descriptor is allocated by the system and freed once.
        unsafe {
            if ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(),
                SDDL_REVISION_1,
                &mut descriptor,
                core::ptr::null_mut(),
            ) == 0
            {
                return Err(io::Error::last_os_error());
            }
            let done = SetFileSecurityW(
                file.as_ptr(),
                DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
                descriptor,
            );
            let error = io::Error::last_os_error();
            LocalFree(descriptor);
            if done == 0 {
                return Err(error);
            }
        }
        Ok(())
    }
}

#[cfg(windows)]
#[allow(unsafe_code)]
mod dpapi {
    #[repr(C)]
    pub struct Blob {
        pub len: u32,
        pub data: *mut u8,
    }

    #[link(name = "crypt32")]
    extern "system" {
        pub fn CryptProtectData(
            input: *mut Blob,
            description: *const u16,
            entropy: *mut Blob,
            reserved: *mut core::ffi::c_void,
            prompt: *mut core::ffi::c_void,
            flags: u32,
            output: *mut Blob,
        ) -> i32;
        pub fn CryptUnprotectData(
            input: *mut Blob,
            description: *mut *mut u16,
            entropy: *mut Blob,
            reserved: *mut core::ffi::c_void,
            prompt: *mut core::ffi::c_void,
            flags: u32,
            output: *mut Blob,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        pub fn LocalFree(mem: *mut core::ffi::c_void) -> *mut core::ffi::c_void;
    }

    /// Never show a DPAPI dialog.
    pub const UI_FORBIDDEN: u32 = 0x1;
    /// Extra entropy, so another program's DPAPI blobs do not decrypt here
    /// by accident (not a secret).
    pub const ENTROPY: &[u8] = b"OxideFox AI key v1";

    /// Run one DPAPI call and copy its output.
    pub fn run(input: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
        let mut data = input.to_vec();
        let mut entropy_bytes = ENTROPY.to_vec();
        let mut blob_in = Blob {
            len: data.len() as u32,
            data: data.as_mut_ptr(),
        };
        let mut entropy = Blob {
            len: entropy_bytes.len() as u32,
            data: entropy_bytes.as_mut_ptr(),
        };
        let mut out = Blob {
            len: 0,
            data: core::ptr::null_mut(),
        };
        // SAFETY: the input and entropy blobs point to live buffers of the
        // stated lengths; DPAPI allocates `out` with LocalAlloc, copied then
        // freed below.
        let ok = unsafe {
            if encrypt {
                CryptProtectData(
                    &mut blob_in,
                    core::ptr::null(),
                    &mut entropy,
                    core::ptr::null_mut(),
                    core::ptr::null_mut(),
                    UI_FORBIDDEN,
                    &mut out,
                )
            } else {
                CryptUnprotectData(
                    &mut blob_in,
                    core::ptr::null_mut(),
                    &mut entropy,
                    core::ptr::null_mut(),
                    core::ptr::null_mut(),
                    UI_FORBIDDEN,
                    &mut out,
                )
            }
        };
        if ok == 0 || out.data.is_null() {
            return Err(format!(
                "Windows could not {} the key ({})",
                if encrypt { "encrypt" } else { "decrypt" },
                std::io::Error::last_os_error()
            ));
        }
        // SAFETY: on success `out` holds `out.len` bytes allocated by DPAPI.
        let bytes = unsafe { std::slice::from_raw_parts(out.data, out.len as usize).to_vec() };
        // SAFETY: `out.data` came from LocalAlloc inside DPAPI.
        unsafe { LocalFree(out.data.cast()) };
        Ok(bytes)
    }
}

#[cfg(windows)]
fn protect(plain: &[u8]) -> Result<Vec<u8>, String> {
    dpapi::run(plain, true)
}

#[cfg(windows)]
fn unprotect(stored: &[u8]) -> Result<Vec<u8>, String> {
    dpapi::run(stored, false)
}

#[cfg(not(windows))]
fn protect(plain: &[u8]) -> Result<Vec<u8>, String> {
    Ok(plain.to_vec())
}

#[cfg(not(windows))]
fn unprotect(stored: &[u8]) -> Result<Vec<u8>, String> {
    Ok(stored.to_vec())
}

/// The text of a JSON string.
fn json_str(value: &Json) -> Option<&str> {
    match value {
        Json::String(s) => Some(s.as_str()),
        _ => None,
    }
}

/// Whether `endpoint` is on this computer (a local model needs no key).
pub fn is_local(endpoint: &str) -> bool {
    ["http://localhost", "http://127.0.0.1", "http://[::1]"]
        .iter()
        .any(|p| {
            endpoint.strip_prefix(p).is_some_and(|rest| {
                rest.is_empty() || rest.starts_with(':') || rest.starts_with('/')
            })
        })
}

/// The provider's host name, for consent prompts and the agent log.
pub fn host(endpoint: &str) -> String {
    endpoint
        .split("://")
        .nth(1)
        .unwrap_or(endpoint)
        .split('/')
        .next()
        .unwrap_or("")
        .to_string()
}

/// The chat messages from JSON (`[{role, content}]`), checked: roles are
/// `system`, `user` or `assistant`, contents are text, and the whole stays
/// under [`MAX_REQUEST_CHARS`].
pub fn messages(value: &Json) -> Result<Vec<(String, String)>, String> {
    let Json::Array(items) = value else {
        return Err("messages must be a list of {role, content}".into());
    };
    if items.is_empty() {
        return Err("messages is empty".into());
    }
    let mut out = Vec::new();
    let mut total = 0;
    for item in items {
        let role = item.get("role").and_then(json_str).unwrap_or("");
        if !matches!(role, "system" | "user" | "assistant") {
            return Err("each message has a role: system, user or assistant".into());
        }
        let Some(content) = item.get("content").and_then(json_str) else {
            return Err("each message has a text content".into());
        };
        total += content.chars().count();
        out.push((role.to_string(), content.to_string()));
    }
    if total > MAX_REQUEST_CHARS {
        return Err(format!(
            "the request is too long ({total} characters, {MAX_REQUEST_CHARS} at most)"
        ));
    }
    Ok(out)
}

/// The request: the `/chat/completions` address and the JSON body.
pub fn request(endpoint: &str, model: &str, messages: &[(String, String)]) -> (String, String) {
    let url = format!("{}/chat/completions", endpoint.trim_end_matches('/'));
    let body = Json::obj(vec![
        ("model", Json::String(model.into())),
        (
            "messages",
            Json::Array(
                messages
                    .iter()
                    .map(|(role, content)| {
                        Json::obj(vec![
                            ("role", Json::String(role.clone())),
                            ("content", Json::String(content.clone())),
                        ])
                    })
                    .collect(),
            ),
        ),
        ("stream", Json::Bool(false)),
    ]);
    (url, body.to_string())
}

/// A provider's answer.
#[derive(Clone, Debug, PartialEq)]
pub struct Reply {
    /// The assistant's text.
    pub text: String,
    /// The model that answered (as the provider names it).
    pub model: String,
    /// Tokens counted by the provider (`prompt`, `completion`), when given.
    pub tokens: Option<(u64, u64)>,
}

impl Reply {
    /// The reply as RPC JSON: `{ reply, model, promptTokens?, completionTokens? }`.
    pub fn to_json(&self) -> Json {
        let mut pairs = vec![
            ("reply", Json::String(self.text.clone())),
            ("model", Json::String(self.model.clone())),
        ];
        if let Some((p, c)) = self.tokens {
            pairs.push(("promptTokens", Json::Number(p as f64)));
            pairs.push(("completionTokens", Json::Number(c as f64)));
        }
        Json::obj(pairs)
    }
}

/// Read a provider response: the HTTP status and the body.
pub fn parse_reply(status: u16, body: &str) -> Result<Reply, String> {
    let json = Json::parse(body).ok();
    let provider_error = json.as_ref().and_then(|j| j.get("error")).map(|e| {
        e.get("message")
            .and_then(json_str)
            .map(str::to_string)
            .or_else(|| json_str(e).map(str::to_string))
            .unwrap_or_else(|| e.to_string())
    });
    if !(200..300).contains(&status) || provider_error.is_some() {
        let detail = provider_error.unwrap_or_else(|| body.chars().take(200).collect());
        let hint = match status {
            401 | 403 => " — check the API key",
            404 => " — check the address and the model name",
            429 => " — the provider's rate limit or credit is exhausted; try later",
            _ => "",
        };
        return Err(format!(
            "the provider answered {status}: {}{hint}",
            detail.trim()
        ));
    }
    let json = json.ok_or("the provider's answer is not JSON")?;
    let text = json
        .get("choices")
        .and_then(|c| match c {
            Json::Array(items) => items.first(),
            _ => None,
        })
        .and_then(|c| c.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(json_str)
        .ok_or("the provider's answer has no message")?
        .to_string();
    let model = json
        .get("model")
        .and_then(json_str)
        .unwrap_or("")
        .to_string();
    let count = |k: &str| {
        json.get("usage")
            .and_then(|u| u.get(k))
            .and_then(Json::as_number)
            .filter(|n| n.is_finite() && *n >= 0.0)
            .map(|n| n as u64)
    };
    let tokens = count("prompt_tokens").zip(count("completion_tokens"));
    Ok(Reply {
        text,
        model,
        tokens,
    })
}

/// Send `messages` to `endpoint` with the system `curl`. `key` (when given)
/// reaches `curl` on its standard input as a config line; the body goes
/// through a temporary file removed right after.
pub fn chat(
    endpoint: &str,
    model: &str,
    key: Option<&str>,
    messages: &[(String, String)],
) -> Result<Reply, String> {
    if endpoint.is_empty() {
        return Err("no AI provider is set (ai_endpoint)".into());
    }
    if model.is_empty() {
        return Err("no AI model is set (ai_model)".into());
    }
    if let Some(k) = key {
        if !valid_key(k) {
            return Err("the stored API key is not valid; save it again".into());
        }
    }
    let (url, body) = request(endpoint, model, messages);
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let body_file =
        std::env::temp_dir().join(format!("oxidefox-ai-{}-{stamp}.json", std::process::id()));
    write_private(&body_file, body.as_bytes())
        .map_err(|e| format!("cannot prepare the request: {e}"))?;
    let result = run_curl(&url, key, &body_file);
    let _ = fs::remove_file(&body_file);
    let (status, text) = result?;
    parse_reply(status, &text)
}

fn run_curl(url: &str, key: Option<&str>, body_file: &Path) -> Result<(u16, String), String> {
    let mut command = curl();
    crate::update::with_proxy(&mut command);
    command
        .args(["-sS", "--connect-timeout", "15", "--max-time"])
        .arg(TIMEOUT_SECS.to_string())
        .args([
            "-A",
            "OxideFox-assistant",
            "-H",
            "Content-Type: application/json",
        ])
        .arg("--data-binary")
        .arg(format!("@{}", body_file.display()))
        .args(["-w", "\n%{http_code}", "-K", "-"])
        .arg(url)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|e| format!("curl is needed for the AI assistant ({e})"))?;
    let config = key
        .map(|k| format!("header = \"Authorization: Bearer {k}\"\n"))
        .unwrap_or_default();
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(config.as_bytes())
            .map_err(|e| format!("cannot pass the key to curl: {e}"))?;
    }
    let output = child
        .wait_with_output()
        .map_err(|e| format!("curl failed: {e}"))?;
    let out = String::from_utf8_lossy(&output.stdout).into_owned();
    let (body, code) = out.rsplit_once('\n').unwrap_or(("", out.as_str()));
    let status: u16 = code.trim().parse().unwrap_or(0);
    if status == 0 {
        let err = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "the provider could not be reached ({})",
            err.trim().trim_start_matches("curl: ")
        ));
    }
    Ok((status, body.to_string()))
}

/// The system `curl` (System32's copy on Windows, without a console).
pub(crate) fn curl() -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
        let exe = PathBuf::from(root).join("System32").join("curl.exe");
        let mut command = Command::new(if exe.is_file() {
            exe
        } else {
            PathBuf::from("curl.exe")
        });
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        command
    }
    #[cfg(not(windows))]
    {
        Command::new("curl")
    }
}

/// The browser's authorization to use the key, for a limited time.
#[derive(Debug, Default)]
pub struct Session {
    until: Option<Instant>,
}

impl Session {
    /// Allow the key for `minutes` (1 to [`MAX_ALLOW_MINUTES`]) from `now`.
    pub fn allow(&mut self, minutes: u64, now: Instant) -> Result<(), String> {
        if !(1..=MAX_ALLOW_MINUTES).contains(&minutes) {
            return Err(format!("minutes must be 1 to {MAX_ALLOW_MINUTES}"));
        }
        self.until = Some(now + Duration::from_secs(minutes * 60));
        Ok(())
    }

    /// Withdraw the authorization.
    pub fn revoke(&mut self) {
        self.until = None;
    }

    /// Seconds left at `now` (0 when not allowed).
    pub fn remaining(&self, now: Instant) -> u64 {
        self.until
            .and_then(|u| u.checked_duration_since(now))
            .map_or(0, |d| d.as_secs())
    }

    /// Whether the key may be used at `now`.
    pub fn allowed(&self, now: Instant) -> bool {
        self.until.is_some_and(|u| now < u)
    }
}

#[cfg(test)]
// Tests change one setting at a time on top of the defaults, for readability.
#[allow(clippy::field_reassign_with_default)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read};
    use std::net::TcpListener;

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("oxidefox-ai-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn keys_are_stored_protected_and_forgotten() {
        let dir = temp_dir("key");
        assert!(!has_key(&dir));
        assert!(save_key(&dir, "short").is_err());
        assert!(save_key(&dir, "sk-has space inside").is_err());
        save_key(&dir, "  sk-test-0123456789abcdef  ").unwrap();
        assert!(has_key(&dir));
        assert_eq!(load_key(&dir).as_deref(), Some("sk-test-0123456789abcdef"));
        let raw = fs::read(dir.join(KEY_FILE)).unwrap();
        if cfg!(windows) {
            assert!(
                !String::from_utf8_lossy(&raw).contains("sk-test"),
                "DPAPI encrypts the key at rest"
            );
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(dir.join(KEY_FILE))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o077, 0, "only the user can read the key file");
        }
        #[cfg(windows)]
        {
            // S08: an owner-only ACL, nothing inherited from the folder.
            let out = Command::new("icacls")
                .arg(dir.join(KEY_FILE))
                .output()
                .unwrap();
            // The entries only, after the file name: the path holds "Users".
            let text = String::from_utf8_lossy(&out.stdout).to_string();
            let acl = text
                .split_once(KEY_FILE)
                .map_or(text.as_str(), |(_, rest)| rest);
            assert!(acl.contains("OWNER RIGHTS:(F)"), "{acl}");
            assert!(acl.contains("NT AUTHORITY\\SYSTEM:(F)"), "{acl}");
            for open in ["Users", "Everyone", "Authenticated", "(I)"] {
                assert!(!acl.contains(open), "{open} in {acl}");
            }
        }
        assert!(forget_key(&dir));
        assert!(!forget_key(&dir));
        assert_eq!(load_key(&dir), None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn endpoints_hosts_and_messages() {
        assert!(is_local("http://localhost:11434/v1"));
        assert!(is_local("http://127.0.0.1"));
        assert!(!is_local("http://localhost.evil.example/v1"));
        assert!(!is_local("https://api.openai.com/v1"));
        assert_eq!(host("https://openrouter.ai/api/v1"), "openrouter.ai");
        assert_eq!(host("http://localhost:11434/v1"), "localhost:11434");
        let ok = Json::parse(
            r#"[{"role":"system","content":"Be brief."},{"role":"user","content":"Hi"}]"#,
        )
        .unwrap();
        assert_eq!(messages(&ok).unwrap().len(), 2);
        for bad in [
            r#"[]"#,
            r#"{}"#,
            r#"[{"role":"tool","content":"x"}]"#,
            r#"[{"role":"user","content":1}]"#,
        ] {
            assert!(messages(&Json::parse(bad).unwrap()).is_err(), "{bad}");
        }
        let long = Json::Array(vec![Json::obj(vec![
            ("role", Json::String("user".into())),
            ("content", Json::String("x".repeat(MAX_REQUEST_CHARS + 1))),
        ])]);
        assert!(messages(&long).unwrap_err().contains("too long"));
        let (url, body) = request("https://api.example/v1/", "m-1", &messages(&ok).unwrap());
        assert_eq!(url, "https://api.example/v1/chat/completions");
        let body = Json::parse(&body).unwrap();
        assert_eq!(body["model"], Json::String("m-1".into()));
        assert_eq!(body["stream"], Json::Bool(false));
    }

    #[test]
    fn replies_and_provider_errors_are_read() {
        let r = parse_reply(
            200,
            r#"{"model":"m-1","choices":[{"message":{"role":"assistant","content":"Bonjour"}}],"usage":{"prompt_tokens":12,"completion_tokens":3}}"#,
        )
        .unwrap();
        assert_eq!(r.text, "Bonjour");
        assert_eq!(r.tokens, Some((12, 3)));
        assert_eq!(r.to_json()["completionTokens"], Json::Number(3.0));
        let e = parse_reply(401, r#"{"error":{"message":"Incorrect API key"}}"#).unwrap_err();
        assert!(
            e.contains("Incorrect API key") && e.contains("check the API key"),
            "{e}"
        );
        assert!(parse_reply(429, "busy").unwrap_err().contains("rate limit"));
        assert!(parse_reply(200, r#"{"choices":[]}"#).is_err());
        assert!(parse_reply(200, "<html>").is_err());
    }

    #[test]
    fn sessions_expire() {
        let start = Instant::now();
        let mut s = Session::default();
        assert!(!s.allowed(start));
        assert!(s.allow(0, start).is_err());
        assert!(s.allow(MAX_ALLOW_MINUTES + 1, start).is_err());
        s.allow(30, start).unwrap();
        assert!(s.allowed(start + Duration::from_secs(29 * 60)));
        assert!(!s.allowed(start + Duration::from_secs(30 * 60)));
        assert_eq!(s.remaining(start), 30 * 60);
        s.revoke();
        assert!(!s.allowed(start));
    }

    /// A one-shot HTTP server: returns what it received and answers `reply`.
    fn serve_once(status: &str, reply: &'static str) -> (String, std::thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let status = status.to_string();
        let handle = std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut head = String::new();
            let mut length = 0;
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    length = v.trim().parse().unwrap();
                }
                head.push_str(&line);
                if line == "\r\n" {
                    break;
                }
            }
            let mut body = vec![0; length];
            reader.read_exact(&mut body).unwrap();
            let mut stream = stream;
            write!(
                stream,
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}",
                reply.len()
            )
            .unwrap();
            head + &String::from_utf8_lossy(&body)
        });
        (format!("http://127.0.0.1:{}/v1", addr.port()), handle)
    }

    #[test]
    fn chat_goes_through_curl_with_the_key_on_stdin() {
        if Command::new(if cfg!(windows) { "curl.exe" } else { "curl" })
            .arg("--version")
            .output()
            .is_err()
        {
            eprintln!("curl missing: skipped");
            return;
        }
        let (endpoint, server) = serve_once(
            "200 OK",
            r#"{"model":"local-1","choices":[{"message":{"content":"Résumé : ok"}}]}"#,
        );
        let msgs = vec![("user".to_string(), "Résume \"ceci\"".to_string())];
        let reply = chat(&endpoint, "local-1", Some("sk-test-0123456789"), &msgs).unwrap();
        assert_eq!(reply.text, "Résumé : ok");
        let seen = server.join().unwrap();
        assert!(seen.starts_with("POST /v1/chat/completions"), "{seen}");
        assert!(
            seen.contains("Authorization: Bearer sk-test-0123456789"),
            "{seen}"
        );
        assert!(seen.contains(r#""content":"Résume \"ceci\"""#), "{seen}");

        let (endpoint, server) =
            serve_once("401 Unauthorized", r#"{"error":{"message":"bad key"}}"#);
        let err = chat(&endpoint, "m", None, &msgs).unwrap_err();
        assert!(err.contains("401") && err.contains("bad key"), "{err}");
        assert!(
            !server.join().unwrap().contains("Authorization"),
            "no key, no header"
        );

        assert!(chat("", "m", None, &msgs)
            .unwrap_err()
            .contains("ai_endpoint"));
        assert!(chat("http://127.0.0.1:9", "", None, &msgs)
            .unwrap_err()
            .contains("ai_model"));
    }
}
