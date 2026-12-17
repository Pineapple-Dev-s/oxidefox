//! Checks the Library panel runs on demand: which bookmarks no longer
//! answer (`browser.links.check`) and when an extension was last updated on
//! addons.mozilla.org (`browser.extensions.info`).
//!
//! Both run only when the user presses a button, go through the system
//! `curl` (and the system proxy), and never reach loopback or private
//! addresses: a page or an agent cannot use them to probe the local network.

use crate::update::{system_tool, with_proxy};
use oxidefox_protocol::json::Json;
use std::process::Stdio;
use std::sync::{Arc, Mutex};

/// Addresses checked in one call at most.
pub const MAX_LINKS: usize = 100;

/// Extensions looked up in one call at most.
pub const MAX_EXTENSIONS: usize = 50;

/// Checks running at the same time.
const PARALLEL: usize = 8;

/// Whether `url` may be checked: `http`/`https`, a host name or a public
/// address, never `localhost`, loopback, link-local or private ranges.
pub fn checkable_url(url: &str) -> bool {
    let rest = match url.split_once("://") {
        Some((scheme, rest))
            if scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https") =>
        {
            rest
        }
        _ => return false,
    };
    if url.len() > 2048 || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.contains('@') {
        return false;
    }
    let host = if let Some(v6) = authority.strip_prefix('[') {
        match v6.split_once(']') {
            Some((inner, _)) => inner.to_ascii_lowercase(),
            None => return false,
        }
    } else {
        authority
            .split(':')
            .next()
            .unwrap_or("")
            .to_ascii_lowercase()
    };
    let host = host.trim_end_matches('.');
    if host.is_empty()
        || host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
    {
        return false;
    }
    if let Ok(ip) = host.parse::<std::net::Ipv4Addr>() {
        return !(ip.is_loopback()
            || ip.is_private()
            || ip.is_link_local()
            || ip.is_unspecified()
            || ip.is_broadcast()
            || ip.octets()[0] == 100 && (64..128).contains(&ip.octets()[1]));
    }
    if let Ok(ip) = host.parse::<std::net::Ipv6Addr>() {
        let first = ip.segments()[0];
        return !(ip.is_loopback()
            || ip.is_unspecified()
            || (first & 0xfe00) == 0xfc00
            || (first & 0xffc0) == 0xfe80
            || ip.to_ipv4_mapped().is_some());
    }
    // Numeric forms such as `2130706433`, `0x7f000001` or `0177.0.0.1` are
    // IPv4 addresses too; no real top-level domain is a number.
    let last = host.rsplit('.').next().unwrap_or("");
    let numeric = |label: &str| {
        let hex = label
            .strip_prefix("0x")
            .or_else(|| label.strip_prefix("0X"));
        match hex {
            Some(digits) => digits.chars().all(|c| c.is_ascii_hexdigit()),
            None => !label.is_empty() && label.chars().all(|c| c.is_ascii_digit()),
        }
    };
    !numeric(last)
}

/// What an HTTP status means for a bookmark: `dead` (404, 410, or no
/// answer at all), `moved` (a redirect, not followed: it could point at
/// the local network), `blocked` (the site refuses automated checks: 401,
/// 403, 429), `error` (a server error, often temporary) or `ok`.
pub fn verdict(status: u16) -> &'static str {
    match status {
        0 => "dead",
        404 | 410 => "dead",
        300..=399 => "moved",
        401 | 403 | 429 | 999 => "blocked",
        500..=599 => "error",
        _ => "ok",
    }
}

/// The HTTP status of `url` (0 when it does not answer), fetching a single
/// byte and following no redirect.
fn status_of(url: &str) -> u16 {
    let mut command = system_tool("curl");
    with_proxy(&mut command);
    let null = if cfg!(windows) { "NUL" } else { "/dev/null" };
    let output = command
        .args([
            "-sS",
            "-r",
            "0-0",
            "--max-time",
            "10",
            "--connect-timeout",
            "6",
        ])
        .args(["--proto", "=http,https"])
        .args([
            "-A",
            "Mozilla/5.0 (OxideFox link check)",
            "-o",
            null,
            "-w",
            "%{http_code}",
        ])
        .arg("--")
        .arg(url)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output();
    output
        .ok()
        .and_then(|o| {
            String::from_utf8_lossy(&o.stdout)
                .trim()
                .parse::<u16>()
                .ok()
        })
        .unwrap_or(0)
}

/// Run `work` over `items` with [`PARALLEL`] threads, keeping the order.
fn parallel<T: Send + 'static>(items: Vec<String>, work: fn(&str) -> T) -> Vec<(String, T)> {
    let queue = Arc::new(Mutex::new(
        items.into_iter().enumerate().collect::<Vec<_>>(),
    ));
    let done = Arc::new(Mutex::new(Vec::new()));
    let threads: Vec<_> = (0..PARALLEL)
        .map(|_| {
            let queue = Arc::clone(&queue);
            let done = Arc::clone(&done);
            std::thread::spawn(move || loop {
                let next = queue.lock().ok().and_then(|mut q| q.pop());
                let Some((index, item)) = next else { break };
                let result = work(&item);
                if let Ok(mut d) = done.lock() {
                    d.push((index, item, result));
                }
            })
        })
        .collect();
    for thread in threads {
        let _ = thread.join();
    }
    let mut out = Arc::try_unwrap(done)
        .ok()
        .and_then(|m| m.into_inner().ok())
        .unwrap_or_default();
    out.sort_by_key(|(index, _, _)| *index);
    out.into_iter()
        .map(|(_, item, result)| (item, result))
        .collect()
}

/// Strings of `params[key]`, at most `max`, without duplicates.
fn strings(params: &Json, key: &str, max: usize) -> Result<Vec<String>, (i64, String)> {
    let Some(Json::Array(list)) = params.get(key) else {
        return Err((-32602, format!("{key} must be a list")));
    };
    let mut out: Vec<String> = Vec::new();
    for item in list {
        if let Json::String(s) = item {
            if !out.contains(s) {
                out.push(s.clone());
            }
        }
    }
    if out.len() > max {
        return Err((-32602, format!("at most {max} {key} per call")));
    }
    Ok(out)
}

/// `browser.links.check {urls}` → `{results: [{url, status, verdict}]}`;
/// refused addresses get `verdict: "skipped"` and are never contacted.
pub fn check(params: &Json) -> Result<Json, (i64, String)> {
    let urls = strings(params, "urls", MAX_LINKS)?;
    let (allowed, skipped): (Vec<String>, Vec<String>) =
        urls.into_iter().partition(|u| checkable_url(u));
    let mut results: Vec<Json> = parallel(allowed, status_of)
        .into_iter()
        .map(|(url, status)| {
            Json::obj(vec![
                ("url", Json::String(url)),
                ("status", Json::Number(f64::from(status))),
                ("verdict", Json::String(verdict(status).into())),
            ])
        })
        .collect();
    results.extend(skipped.into_iter().map(|url| {
        Json::obj(vec![
            ("url", Json::String(url)),
            ("status", Json::Null),
            ("verdict", Json::String("skipped".into())),
        ])
    }));
    Ok(Json::obj(vec![("results", Json::Array(results))]))
}

/// Whether `id` looks like a Firefox extension id (`name@host` or a GUID).
pub fn extension_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 200
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "@._-{}+".contains(c))
}

/// `last_updated` and the current version from an addons.mozilla.org
/// add-on document.
pub fn amo_fields(body: &str) -> Option<(String, String)> {
    let json = Json::parse(body).ok()?;
    let updated = match json.get("last_updated") {
        Some(Json::String(s)) => s.clone(),
        _ => return None,
    };
    let version = match json.get("current_version").and_then(|v| v.get("version")) {
        Some(Json::String(s)) => s.clone(),
        _ => String::new(),
    };
    Some((updated, version))
}

fn amo_lookup(id: &str) -> Option<(String, String)> {
    let url = format!(
        "https://addons.mozilla.org/api/v5/addons/addon/{}/",
        id.replace('{', "%7B")
            .replace('}', "%7D")
            .replace('@', "%40")
            .replace('+', "%2B")
    );
    crate::update::fetch(&url, None)
        .ok()
        .and_then(|body| amo_fields(&body))
}

/// `browser.extensions.info {ids}` → `{extensions: [{id, listed, lastUpdated, version}]}`
/// from addons.mozilla.org; an extension AMO does not know is `listed: false`.
pub fn extensions_info(params: &Json) -> Result<Json, (i64, String)> {
    let ids = strings(params, "ids", MAX_EXTENSIONS)?;
    if let Some(bad) = ids.iter().find(|id| !extension_id(id)) {
        return Err((-32602, format!("not an extension id: {bad}")));
    }
    let list = parallel(ids, amo_lookup)
        .into_iter()
        .map(|(id, found)| {
            let (listed, updated, version) = match found {
                Some((updated, version)) => (true, Json::String(updated), Json::String(version)),
                None => (false, Json::Null, Json::Null),
            };
            Json::obj(vec![
                ("id", Json::String(id)),
                ("listed", Json::Bool(listed)),
                ("lastUpdated", updated),
                ("version", version),
            ])
        })
        .collect();
    Ok(Json::obj(vec![("extensions", Json::Array(list))]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_public_web_addresses_are_checked() {
        for ok in [
            "https://example.org/a?b#c",
            "http://Example.ORG:8080/",
            "https://93.184.216.34/",
            "https://[2606:4700::1111]/",
        ] {
            assert!(checkable_url(ok), "{ok}");
        }
        for bad in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "http://localhost:3000/",
            "http://app.localhost/",
            "http://printer.local/",
            "http://127.0.0.1/",
            "http://10.0.0.8/",
            "http://192.168.1.1/",
            "http://172.20.0.1/",
            "http://169.254.169.254/latest/meta-data",
            "http://100.64.0.1/",
            "http://[::1]/",
            "http://[fd00::1]/",
            "http://[::ffff:127.0.0.1]/",
            "http://2130706433/",
            "http://0x7f000001/",
            "http://user@example.org/",
            "https://exa mple.org/",
        ] {
            assert!(!checkable_url(bad), "{bad}");
        }
    }

    #[test]
    fn statuses_become_verdicts() {
        assert_eq!(verdict(200), "ok");
        assert_eq!(verdict(206), "ok");
        assert_eq!(verdict(404), "dead");
        assert_eq!(verdict(0), "dead");
        assert_eq!(verdict(403), "blocked");
        assert_eq!(verdict(301), "moved");
        assert_eq!(verdict(503), "error");
    }

    #[test]
    fn refused_addresses_are_never_contacted() {
        let params =
            Json::parse(r#"{"urls":["http://127.0.0.1/","file:///c","http://127.0.0.1/"]}"#)
                .unwrap();
        let out = check(&params).unwrap();
        let Some(Json::Array(results)) = out.get("results") else {
            panic!()
        };
        assert_eq!(results.len(), 2, "duplicates are checked once");
        assert!(results
            .iter()
            .all(|r| matches!(r.get("verdict"), Some(Json::String(v)) if v == "skipped")));
        let too_many = Json::obj(vec![(
            "urls",
            Json::Array(
                (0..=MAX_LINKS)
                    .map(|i| Json::String(format!("https://e{i}.example/")))
                    .collect(),
            ),
        )]);
        assert!(check(&too_many).is_err());
        assert!(check(&Json::Null).is_err());
    }

    #[test]
    fn extension_ids_and_amo_documents_are_read() {
        assert!(extension_id("uBlock0@raymondhill.net"));
        assert!(extension_id("{446900e4-71c2-419f-a6a7-df9c091e268b}"));
        assert!(!extension_id("../../etc"));
        assert!(!extension_id(""));
        let body = r#"{"id":1,"last_updated":"2021-03-04T10:00:00Z","current_version":{"version":"1.2.3"}}"#;
        assert_eq!(
            amo_fields(body),
            Some(("2021-03-04T10:00:00Z".into(), "1.2.3".into()))
        );
        assert_eq!(amo_fields(r#"{"detail":"Not found."}"#), None);
        let bad = Json::parse(r#"{"ids":["a/b"]}"#).unwrap();
        assert!(extensions_info(&bad).is_err());
    }
}
