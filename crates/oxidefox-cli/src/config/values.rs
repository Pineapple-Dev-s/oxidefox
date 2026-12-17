//! Reading and checking setting values: numbers, ports, choices, folders,
//! host lists, shortcuts, endpoints.

#[allow(unused_imports)]
use super::*;

/// A whole number between `min` and `max` from JSON or command-line text.
pub(crate) fn want_int(value: &Json, min: u16, max: u16) -> Result<u16, String> {
    let n = match value {
        Json::Number(n) => *n,
        Json::String(s) => s
            .trim()
            .trim_end_matches('%')
            .parse::<f64>()
            .map_err(|_| format!("'{s}' is not a number"))?,
        _ => return Err("expected a number".into()),
    };
    if n.fract() == 0.0 && (f64::from(min)..=f64::from(max)).contains(&n) {
        Ok(n as u16)
    } else {
        Err(format!("{n} is not a whole number between {min} and {max}"))
    }
}

/// An absolute folder path or `""` (no control characters).
pub(crate) fn want_folder(value: &Json) -> Result<String, String> {
    let Json::String(s) = value else {
        return Err("expected a folder path".into());
    };
    let s = s.trim();
    let absolute = s.starts_with('/')
        || s.starts_with("\\\\")
        || (s.len() > 2 && s.as_bytes()[1] == b':' && matches!(s.as_bytes()[2], b'\\' | b'/'));
    if s.is_empty() || (absolute && !s.chars().any(char::is_control)) {
        Ok(s.to_string())
    } else {
        Err(format!("'{s}' is not an absolute folder path"))
    }
}

/// `federated_search`: shortcut words (letters and digits), normalised to
/// `a, b, c`, without duplicates, at most [`FEDERATED_MAX`].
pub(crate) fn want_shortcuts(value: &Json) -> Result<String, String> {
    let Json::String(s) = value else {
        return Err("expected search shortcuts separated by commas".into());
    };
    let mut words: Vec<String> = Vec::new();
    for raw in s.split(|c: char| c == ',' || c.is_whitespace()) {
        let word = raw
            .trim()
            .trim_start_matches(['!', '@'])
            .to_ascii_lowercase();
        if word.is_empty() || words.contains(&word) {
            continue;
        }
        if word.len() > 16 || !word.chars().all(|c| c.is_ascii_alphanumeric()) {
            return Err(format!("'{raw}' is not a search shortcut"));
        }
        words.push(word);
    }
    if words.len() > FEDERATED_MAX {
        return Err(format!(
            "at most {FEDERATED_MAX} shortcuts (with your engine, {} tabs)",
            FEDERATED_MAX + 1
        ));
    }
    Ok(words.join(", "))
}

/// `ai_endpoint`: empty, an `https://` address, or plain `http://` on this
/// computer only (a local model); no spaces, no credentials in the address.
pub(crate) fn want_endpoint(value: &Json) -> Result<String, String> {
    let Json::String(s) = value else {
        return Err("expected an address (text)".into());
    };
    let s = s.trim().trim_end_matches('/');
    if s.is_empty() {
        return Ok(String::new());
    }
    let local = ["http://localhost", "http://127.0.0.1", "http://[::1]"]
        .iter()
        .any(|p| {
            s.strip_prefix(p).is_some_and(|rest| {
                rest.is_empty() || rest.starts_with(':') || rest.starts_with('/')
            })
        });
    let rest = s.strip_prefix("https://").unwrap_or("");
    let host = rest.split('/').next().unwrap_or("");
    if !(local || !host.is_empty()) {
        return Err("use an https:// address (or http://localhost for a local model)".into());
    }
    if s.len() > 300 || s.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("the address has spaces or is too long".into());
    }
    if s.split('/')
        .nth(2)
        .is_some_and(|authority| authority.contains('@'))
    {
        return Err("put the API key in the key store, not in the address".into());
    }
    Ok(s.into())
}

/// `ai_model`: empty or a model name (letters, digits, `.` `_` `-` `:` `/` `@`).
pub(crate) fn want_model(value: &Json) -> Result<String, String> {
    let Json::String(s) = value else {
        return Err("expected a model name (text)".into());
    };
    let s = s.trim();
    if s.len() > 120
        || !s
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "._-:/@".contains(c))
    {
        return Err("a model name uses letters, digits and . _ - : / @ (120 at most)".into());
    }
    Ok(s.into())
}

/// The `federated_search` shortcuts as a list.
pub fn federated_shortcuts(config: &Config) -> Vec<String> {
    config
        .federated_search
        .split(',')
        .map(|w| w.trim().to_string())
        .filter(|w| !w.is_empty())
        .collect()
}

pub(crate) fn want_hosts(value: &Json) -> Result<String, String> {
    let Json::String(s) = value else {
        return Err("expected host names separated by commas".into());
    };
    let mut hosts = Vec::new();
    for raw in s.split(|c: char| c == ',' || c.is_whitespace()) {
        // Lower-cased first: `HTTP://Router.Home/` is `router.home` too.
        let lower = raw.trim().to_ascii_lowercase();
        let host = lower
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .trim_end_matches('/')
            .to_string();
        if host.is_empty() {
            continue;
        }
        if host.len() > 253
            || !host
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
        {
            return Err(format!("'{raw}' is not a host name"));
        }
        if !hosts.contains(&host) {
            hosts.push(host);
        }
    }
    Ok(hosts.join(", "))
}

/// `"off"`, `"mozilla"` or an `https://` token-server address.
pub(crate) fn want_sync(value: &Json) -> Result<String, String> {
    let s = want_str(value)?.trim().to_string();
    match s.to_ascii_lowercase().as_str() {
        "off" | "" | "false" => Ok("off".into()),
        "mozilla" | "on" | "true" => Ok("mozilla".into()),
        _ if s.starts_with("https://")
            && s.len() > "https://".len()
            && !s
                .chars()
                .any(|c| c.is_whitespace() || c.is_control() || c == '"') =>
        {
            Ok(s)
        }
        _ => Err(format!(
            "'{s}' is not off, mozilla or the https:// address of a token server"
        )),
    }
}

/// Documented setting keys, comma-separated (`locked`).
pub(crate) fn want_keys(value: &Json) -> Result<String, String> {
    let Json::String(s) = value else {
        return Err("expected setting keys separated by commas".into());
    };
    let mut keys: Vec<String> = Vec::new();
    for raw in s.split(|c: char| c == ',' || c.is_whitespace()) {
        let key = raw.trim();
        if key.is_empty() {
            continue;
        }
        if key == "locked" {
            return Err("\"locked\" cannot lock itself".into());
        }
        if !KEYS.iter().any(|k| k.key == key) {
            return Err(format!("'{key}' is not a setting"));
        }
        if !keys.iter().any(|k| k == key) {
            keys.push(key.to_string());
        }
    }
    Ok(keys.join(", "))
}

/// The `locked` keys as a list.
pub fn locked_keys(config: &Config) -> Vec<String> {
    split_list(&config.locked)
}

/// The `ua_compat` host names as a list.
pub fn ua_compat_hosts(config: &Config) -> Vec<String> {
    split_list(&config.ua_compat)
}

/// The `https_exceptions` host names as a list.
pub fn https_exception_hosts(config: &Config) -> Vec<String> {
    split_list(&config.https_exceptions)
}

pub(crate) fn split_list(text: &str) -> Vec<String> {
    text.split(',')
        .map(|h| h.trim().to_string())
        .filter(|h| !h.is_empty())
        .collect()
}

/// The `keep_cookies` host names as a list.
pub fn keep_cookie_hosts(config: &Config) -> Vec<String> {
    config
        .keep_cookies
        .split(',')
        .map(|h| h.trim().to_string())
        .filter(|h| !h.is_empty())
        .collect()
}

/// The `sleep_exceptions` host names as a list.
pub fn sleep_exception_hosts(config: &Config) -> Vec<String> {
    config
        .sleep_exceptions
        .split(',')
        .map(|h| h.trim().to_string())
        .filter(|h| !h.is_empty())
        .collect()
}

/// An absolute path to an `.html` file, or `""` (off).
pub(crate) fn want_html_file(value: &Json) -> Result<String, String> {
    let Json::String(s) = value else {
        return Err("expected the path of an .html file".into());
    };
    let path = s.trim().trim_matches('"').to_string();
    if path.is_empty() {
        return Ok(path);
    }
    let bytes = path.as_bytes();
    let absolute = path.starts_with('/')
        || path.starts_with("\\\\")
        || (bytes.len() > 2
            && bytes[0].is_ascii_alphabetic()
            && bytes[1] == b':'
            && (bytes[2] == b'\\' || bytes[2] == b'/'));
    let lower = path.to_ascii_lowercase();
    if !absolute || !(lower.ends_with(".html") || lower.ends_with(".htm")) {
        return Err(format!(
            "expected the full path of an .html file, got '{path}'"
        ));
    }
    if path.chars().any(char::is_control) {
        return Err("the path may not contain control characters".into());
    }
    Ok(path)
}

pub(crate) fn want_bool(value: &Json) -> Result<bool, String> {
    match value {
        Json::Bool(b) => Ok(*b),
        Json::String(s) => parse_bool(s),
        _ => Err("expected true or false".into()),
    }
}

pub(crate) fn parse_bool(s: &str) -> Result<bool, String> {
    match s.trim().to_ascii_lowercase().as_str() {
        "true" | "yes" | "on" | "1" | "oui" => Ok(true),
        "false" | "no" | "off" | "0" | "non" => Ok(false),
        _ => Err(format!("expected true or false, got '{s}'")),
    }
}

pub(crate) fn want_str(value: &Json) -> Result<String, String> {
    match value {
        Json::String(s) => Ok(s.trim().to_string()),
        _ => Err("expected a string".into()),
    }
}

pub(crate) fn want_choice(value: &Json, choices: &[&str]) -> Result<String, String> {
    let s = want_str(value)?.to_ascii_lowercase();
    if choices.contains(&s.as_str()) {
        Ok(s)
    } else {
        Err(format!("'{s}' is not one of {}", choices.join(", ")))
    }
}

pub(crate) fn want_port(value: &Json) -> Result<u16, String> {
    let n = match value {
        Json::Number(n) => *n,
        Json::String(s) => s
            .trim()
            .parse::<f64>()
            .map_err(|_| format!("'{s}' is not a port"))?,
        _ => return Err("expected a port number".into()),
    };
    if n.fract() == 0.0 && (1024.0..=65535.0).contains(&n) {
        Ok(n as u16)
    } else {
        Err(format!("{n} is not a port between 1024 and 65535"))
    }
}

/// Whether `s` is `#rrggbb`.
pub fn is_hex_colour(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit())
}

/// Whether `s` is a plausible BCP-47 tag (`fr`, `en-US`, `pt-BR`, `zh-Hant`).
pub fn is_locale(s: &str) -> bool {
    let mut parts = s.split('-');
    let first = parts.next().unwrap_or("");
    (2..=3).contains(&first.len())
        && first.chars().all(|c| c.is_ascii_alphabetic())
        && parts.all(|p| (2..=8).contains(&p.len()) && p.chars().all(|c| c.is_ascii_alphanumeric()))
}

pub(crate) fn is_web_url(s: &str) -> bool {
    (s.starts_with("https://") || s.starts_with("http://"))
        && s.len() > 8
        && !s
            .chars()
            .any(|c| c.is_whitespace() || c == '"' || c == '\\')
}

/// `example.org`, `*.example.org`, `127.0.0.1`, `::1` or `*`.
pub(crate) fn is_site_pattern(pattern: &str) -> bool {
    let p = pattern.trim();
    let host = p.strip_prefix("*.").unwrap_or(p);
    p == "*"
        || (!host.is_empty()
            && host.len() <= 253
            && host
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "-.:".contains(c)))
}

pub(crate) fn is_pref_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 200
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "._-@{}".contains(c))
}
