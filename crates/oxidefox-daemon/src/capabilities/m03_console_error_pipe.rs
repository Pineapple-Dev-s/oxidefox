//! `m03` — real-time localhost error, unhandled rejection & HTTP 5xx
//! deduplicating pipe to AI agents.
//!
//! The UI (`browser-ui/src/capabilities/m03-console-error-pipe/`) hooks
//! `console.error`/`console.warn`, `error` and `unhandledrejection` events, and
//! the `m08` network sniffer. Every raw trap then runs through the same pure
//! pipeline, implemented identically here and in the UI:
//!
//! 1. **Locate** — fill `source`/`line`/`column` from the first parseable stack
//!    frame (V8 `at fn (url:l:c)` and Gecko `fn@url:l:c`).
//! 2. **Truncate** the message to 2000 characters.
//! 3. **Redact** secrets token by token: values after `Bearer`/`Basic`,
//!    `key=value` / `key: value` pairs with a sensitive key, JWTs, well-known
//!    key prefixes (`sk_live_`, `ghp_`, `xoxb-`, `AKIA…`), and long
//!    high-entropy strings.
//! 4. **Fingerprint** — words made only of hex digits and dashes with at least
//!    8 hex digits and one decimal digit become `<id>`; remaining digit runs
//!    become `<n>`; whitespace collapses. The fingerprint is FNV-1a over
//!    `level|message|source` (source without query, normalized the same way).
//!    Line and column are excluded, so rebuilds do not split a trap.
//! 5. **Deduplicate** in a bounded LRU (default 256 fingerprints): a repeat
//!    bumps the original entry's `count` instead of being forwarded.
//! 6. **Map** positions through supplied source maps (base64 VLQ `mappings`).
//! 7. **Label** cross-origin sources (origin differs from `pageOrigin`, or the
//!    opaque `Script error.`).
//!
//! HTTP records with a 5xx status become `network` traps. Bursts larger than
//! 1024 traps are cut and the excess is reported as `dropped` (backpressure).

use oxidefox_protocol::Json;

use super::impl_handler;
use crate::params::{fnv1a_hex, Args};

pub struct ConsoleErrorPipe;

impl_handler!(
    ConsoleErrorPipe,
    id = "m03",
    name = "Console Error Pipe",
    summary =
        "Deduplicate localhost errors, unhandled rejections, and 5xx responses into a clean AI feed.",
    shortcut = "Alt+E",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m03_console_error_pipe.rs",
        "browser-ui/src/capabilities/m03-console-error-pipe/index.mjs",
        "docs/specs/m03.md",
    ],
    sample = |params: &Json| pipe(params)
);

/// Messages longer than this (in characters) are truncated.
pub const MAX_MESSAGE: usize = 2000;
/// Default and maximum LRU capacities.
pub const DEFAULT_CAPACITY: usize = 256;
pub const MAX_CAPACITY: usize = 4096;
/// Traps beyond this many in one burst are dropped (backpressure).
pub const MAX_BURST: usize = 1024;

const DELIMITERS: [char; 16] = [
    ' ', '\t', '\n', '\r', '"', '\'', '`', ',', ';', '(', ')', '<', '>', '[', ']', '&',
];
const SENSITIVE_FRAGMENTS: [&str; 10] = [
    "token",
    "secret",
    "password",
    "passwd",
    "apikey",
    "auth",
    "session",
    "cookie",
    "credential",
    "privatekey",
];
const KEY_PREFIXES: [&str; 9] = [
    "sk_live_",
    "sk_test_",
    "rk_live_",
    "ghp_",
    "gho_",
    "ghs_",
    "github_pat_",
    "xoxb-",
    "xoxp-",
];

/// Whitespace as both runtimes agree on it (ASCII only, so Rust and JS match).
fn is_ws(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\r' | '\u{0b}' | '\u{0c}')
}

fn trim_ws(s: &str) -> &str {
    s.trim_matches(is_ws)
}

/// Parse a non-empty run of ASCII digits that fits in a `u32`.
fn parse_u32(s: &str) -> Option<u32> {
    if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    s.parse().ok()
}

fn is_delim(c: char) -> bool {
    DELIMITERS.contains(&c) || c == '{' || c == '}' || c == '?'
}

/// Whether a key name (as in `key=value`) marks a secret.
pub fn is_sensitive_key(key: &str) -> bool {
    let squashed: String = key
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>()
        .to_ascii_lowercase();
    !squashed.is_empty() && SENSITIVE_FRAGMENTS.iter().any(|f| squashed.contains(f))
}

fn redact_token(token: &str, prev: Option<&str>) -> String {
    const R: &str = "[REDACTED]";
    let lower_token = token.to_ascii_lowercase();
    if lower_token == "bearer" || lower_token == "basic" {
        // Keep the scheme word; the credential after it is redacted instead.
        return token.to_string();
    }
    if let Some(p) = prev {
        let lower = p.to_ascii_lowercase();
        if lower == "bearer" || lower == "basic" {
            return R.into();
        }
        if let Some(key) = p.strip_suffix(':').or_else(|| p.strip_suffix('=')) {
            if is_sensitive_key(key) {
                return R.into();
            }
        }
    }
    if let Some(idx) = token.find('=') {
        let (key, value) = (&token[..idx], &token[idx + 1..]);
        if idx > 0 && !value.is_empty() && is_sensitive_key(key) {
            return format!("{}={}", key, R);
        }
    }
    if let Some(idx) = token.find(':') {
        let (key, value) = (&token[..idx], &token[idx + 1..]);
        let wordy = key
            .chars()
            .all(|c| c.is_ascii_alphabetic() || c == '_' || c == '-');
        let scheme = matches!(
            key.to_ascii_lowercase().as_str(),
            "http" | "https" | "ws" | "wss" | "file" | "data" | "blob"
        );
        if idx > 0 && wordy && !scheme && !value.is_empty() && is_sensitive_key(key) {
            return format!("{}:{}", key, R);
        }
    }
    let jwt_chars = token
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.');
    if jwt_chars && token.starts_with("eyJ") && token.matches('.').count() == 2 && token.len() >= 20
    {
        return "[REDACTED:jwt]".into();
    }
    if KEY_PREFIXES
        .iter()
        .any(|p| token.starts_with(p) && token.len() > p.len())
    {
        return "[REDACTED:key]".into();
    }
    if token.len() == 20
        && token.starts_with("AKIA")
        && token[4..]
            .chars()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
    {
        return "[REDACTED:key]".into();
    }
    let chars = token.chars().count();
    if chars >= 32 && !token.starts_with('/') {
        let allowed = token
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "+/=_-".contains(c));
        let digits = token.chars().filter(char::is_ascii_digit).count();
        let letters = token.chars().filter(char::is_ascii_alphabetic).count();
        if allowed && digits >= 6 && letters >= 6 {
            return "[REDACTED:secret]".into();
        }
    }
    token.to_string()
}

/// Redact secrets from a message. Returns the redacted text and the number of
/// tokens replaced.
pub fn redact(message: &str) -> (String, usize) {
    let chars: Vec<char> = message.chars().collect();
    let mut out = String::with_capacity(message.len());
    let mut count = 0;
    let mut prev: Option<String> = None;
    let mut i = 0;
    while i < chars.len() {
        if is_delim(chars[i]) {
            out.push(chars[i]);
            i += 1;
            continue;
        }
        let start = i;
        while i < chars.len() && !is_delim(chars[i]) {
            i += 1;
        }
        let token: String = chars[start..i].iter().collect();
        let replaced = redact_token(&token, prev.as_deref());
        if replaced != token {
            count += 1;
        }
        out.push_str(&replaced);
        prev = Some(token);
    }
    (out, count)
}

/// Normalize volatile segments (ids, numbers, whitespace) for fingerprinting.
pub fn normalize(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let is_word = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-';
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if is_ws(c) {
            while i < chars.len() && is_ws(chars[i]) {
                i += 1;
            }
            out.push(' ');
            continue;
        }
        if !is_word(c) {
            out.push(c);
            i += 1;
            continue;
        }
        let start = i;
        while i < chars.len() && is_word(chars[i]) {
            i += 1;
        }
        let word = &chars[start..i];
        let hexish = word.iter().all(|c| c.is_ascii_hexdigit() || *c == '-');
        let hex_digits = word.iter().filter(|c| c.is_ascii_hexdigit()).count();
        let has_digit = word.iter().any(char::is_ascii_digit);
        if hexish && hex_digits >= 8 && has_digit {
            out.push_str("<id>");
            continue;
        }
        let mut j = 0;
        while j < word.len() {
            if word[j].is_ascii_digit() {
                while j < word.len() && word[j].is_ascii_digit() {
                    j += 1;
                }
                out.push_str("<n>");
            } else {
                out.push(word[j]);
                j += 1;
            }
        }
    }
    out.trim_matches(' ').to_string()
}

fn strip_query(url: &str) -> &str {
    let end = url.find(['?', '#']).unwrap_or(url.len());
    &url[..end]
}

/// Compute the stable fingerprint of a (truncated, redacted) trap.
pub fn fingerprint(level: &str, message: &str, source: &str) -> String {
    fnv1a_hex(&format!(
        "{}|{}|{}",
        level,
        normalize(message),
        normalize(strip_query(source))
    ))
}

/// Parse the first `url:line:column` frame of a V8 or Gecko stack.
pub fn parse_stack(stack: &str) -> Option<(String, u32, u32)> {
    for raw in stack.split('\n') {
        let line = trim_ws(raw).trim_end_matches(')');
        let Some((rest, col)) = line.rsplit_once(':') else {
            continue;
        };
        let Some((url_part, ln)) = rest.rsplit_once(':') else {
            continue;
        };
        let (Some(ln), Some(col)) = (parse_u32(ln), parse_u32(col)) else {
            continue;
        };
        let url = if let Some(idx) = url_part.rfind('(') {
            &url_part[idx + 1..]
        } else if let Some(idx) = url_part.rfind('@') {
            &url_part[idx + 1..]
        } else {
            trim_ws(url_part).trim_start_matches("at ")
        };
        let url = trim_ws(url);
        if !url.is_empty() {
            return Some((url.to_string(), ln, col));
        }
    }
    None
}

fn origin_of(url: &str) -> Option<String> {
    let (scheme, rest) = url.split_once("://")?;
    if scheme != "http" && scheme != "https" {
        return None;
    }
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    Some(format!("{}://{}", scheme, host))
}

/// Decode one base64-VLQ segment field list.
fn decode_vlq(segment: &str) -> Option<Vec<i64>> {
    let mut values = Vec::new();
    let mut value: i64 = 0;
    let mut shift = 0;
    for c in segment.chars() {
        let digit = match c {
            'A'..='Z' => c as i64 - 'A' as i64,
            'a'..='z' => c as i64 - 'a' as i64 + 26,
            '0'..='9' => c as i64 - '0' as i64 + 52,
            '+' => 62,
            '/' => 63,
            _ => return None,
        };
        value += (digit & 31) << shift;
        if digit & 32 != 0 {
            shift += 5;
            if shift > 30 {
                return None;
            }
        } else {
            let negative = value & 1 == 1;
            let magnitude = value >> 1;
            values.push(if negative { -magnitude } else { magnitude });
            value = 0;
            shift = 0;
        }
    }
    (shift == 0).then_some(values)
}

/// Resolve a 1-based generated position through a v3 source map. Returns the
/// original `(source, line, column)`, all 1-based.
pub fn resolve_source_map(map: &Json, line: u32, column: u32) -> Option<(String, u32, u32)> {
    let mappings = map.get("mappings")?.as_string()?;
    let sources = map.get("sources")?.as_array()?;
    if line == 0 {
        return None;
    }
    let target_line = (line - 1) as usize;
    let target_col = column.saturating_sub(1) as i64;
    let (mut src, mut oline, mut ocol) = (0i64, 0i64, 0i64);
    let mut best: Option<(i64, i64, i64, i64)> = None;
    for (gen_line, line_str) in mappings.split(';').enumerate() {
        let mut gcol = 0i64;
        for seg in line_str.split(',').filter(|s| !s.is_empty()) {
            let fields = decode_vlq(seg)?;
            gcol += *fields.first()?;
            if fields.len() >= 4 {
                src += fields[1];
                oline += fields[2];
                ocol += fields[3];
                if gen_line == target_line
                    && gcol <= target_col
                    && best.map_or(true, |b| gcol >= b.0)
                {
                    best = Some((gcol, src, oline, ocol));
                }
            }
        }
        if gen_line >= target_line {
            break;
        }
    }
    let (_, s, l, c) = best?;
    let limit = i64::from(u32::MAX) - 1;
    if !(0..=limit).contains(&l) || !(0..=limit).contains(&c) {
        return None;
    }
    let name = sources.get(usize::try_from(s).ok()?)?.as_string()?;
    Some((name.clone(), (l + 1) as u32, (c + 1) as u32))
}

fn find_map<'a>(maps: Option<&'a Json>, source: &str) -> Option<&'a Json> {
    let maps = maps?.as_object()?;
    let bare = strip_query(source);
    if let Some(m) = maps.get(bare) {
        return Some(m);
    }
    let base = bare.rsplit('/').next().unwrap_or(bare);
    maps.iter()
        .find(|(k, _)| strip_query(k).rsplit('/').next() == Some(base))
        .map(|(_, v)| v)
}

/// One trap in the outgoing feed.
#[derive(Debug, Clone)]
struct Trap {
    kind: String,
    level: String,
    message: String,
    source: String,
    line: u32,
    column: u32,
    fingerprint: String,
    count: u32,
    cross_origin: bool,
    truncated: bool,
    redactions: usize,
    original: Option<(String, u32, u32)>,
}

impl Trap {
    fn to_json(&self) -> Json {
        let mut out = Json::obj(vec![
            ("kind", Json::String(self.kind.clone())),
            ("level", Json::String(self.level.clone())),
            ("message", Json::String(self.message.clone())),
            ("source", Json::String(self.source.clone())),
            ("line", Json::Number(self.line as f64)),
            ("column", Json::Number(self.column as f64)),
            ("fingerprint", Json::String(self.fingerprint.clone())),
            ("count", Json::Number(self.count as f64)),
            ("crossOrigin", Json::Bool(self.cross_origin)),
            ("truncated", Json::Bool(self.truncated)),
            ("redactions", Json::Number(self.redactions as f64)),
        ]);
        if let Some((s, l, c)) = &self.original {
            out["original"] = Json::obj(vec![
                ("source", Json::String(s.clone())),
                ("line", Json::Number(*l as f64)),
                ("column", Json::Number(*c as f64)),
            ]);
        }
        out
    }
}

fn str_field<'a>(v: &'a Json, key: &str) -> Option<&'a str> {
    v.get(key).and_then(Json::as_string).map(String::as_str)
}

fn num_field(v: &Json, key: &str) -> u32 {
    v.get(key)
        .and_then(Json::as_number)
        .filter(|n| n.is_finite() && *n >= 0.0)
        .map(|n| n.min(u32::MAX as f64) as u32)
        .unwrap_or(0)
}

/// Normalize a raw trap object into a feed entry (before dedup).
fn build_trap(raw: &Json, page_origin: Option<&str>, maps: Option<&Json>) -> Trap {
    let level = str_field(raw, "level").unwrap_or("error").to_string();
    let mut source = str_field(raw, "source").unwrap_or("").to_string();
    let mut line = num_field(raw, "line");
    let mut column = num_field(raw, "column");
    if source.is_empty() || line == 0 {
        if let Some((s, l, c)) = str_field(raw, "stack").and_then(parse_stack) {
            if source.is_empty() {
                source = s;
            }
            if line == 0 {
                line = l;
                column = c;
            }
        }
    }
    let raw_message = str_field(raw, "message").unwrap_or("");
    let truncated = raw_message.chars().count() > MAX_MESSAGE;
    let clipped: String = raw_message.chars().take(MAX_MESSAGE).collect();
    let (message, redactions) = redact(&clipped);
    let kind = str_field(raw, "kind")
        .map(str::to_string)
        .unwrap_or_else(|| {
            if level == "network" {
                "network".into()
            } else {
                "console".into()
            }
        });
    let opaque = matches!(trim_ws(&message), "Script error." | "Script error");
    let cross_origin = raw.get("crossOrigin").and_then(Json::as_bool) == Some(true)
        || opaque
        || match (page_origin, origin_of(&source)) {
            (Some(page), Some(src)) => page.trim_end_matches('/') != src,
            _ => false,
        };
    let original = find_map(maps, &source).and_then(|m| resolve_source_map(m, line, column));
    Trap {
        fingerprint: fingerprint(&level, &message, &source),
        kind,
        level,
        message,
        source,
        line,
        column,
        count: 1,
        cross_origin,
        truncated,
        redactions,
        original,
    }
}

/// Turn 5xx network records into raw traps.
fn network_traps(records: &[Json]) -> Vec<Json> {
    records
        .iter()
        .filter(|r| num_field(r, "status") >= 500)
        .map(|r| {
            let method = str_field(r, "method").unwrap_or("GET").to_ascii_uppercase();
            let url = str_field(r, "url").unwrap_or("");
            let status = num_field(r, "status");
            Json::obj(vec![
                ("kind", Json::String("network".into())),
                ("level", Json::String("network".into())),
                (
                    "message",
                    Json::String(format!("HTTP {} {} {}", status, method, url)),
                ),
                ("source", Json::String(url.into())),
            ])
        })
        .collect()
}

fn sample_input() -> Json {
    Json::parse(
        r#"{
          "pageOrigin": "http://localhost:3000",
          "traps": [
            { "level": "error", "message": "TypeError: Cannot read properties of undefined (reading 'map')", "source": "http://localhost:3000/static/app.3f9a2b1c.js?v=17", "line": 12, "column": 4 },
            { "level": "error", "message": "TypeError: Cannot read properties of undefined (reading 'map')", "source": "http://localhost:3000/static/app.3f9a2b1c.js?v=18", "line": 14, "column": 9 },
            { "level": "error", "kind": "rejection", "message": "Unhandled rejection: Error: fetch failed for user 42 with token=sk_live_abcdef123456 Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiI0MiJ9.c2lnbmF0dXJl", "stack": "Error: fetch failed\n    at loadUser (http://localhost:3000/static/app.js:3:15)\n    at async main (http://localhost:3000/static/app.js:9:2)" },
            { "level": "warn", "message": "Warning: Each child in a list should have a unique \"key\" prop." },
            { "level": "error", "message": "Script error.", "source": "https://cdn.example.com/widget.js" }
          ],
          "records": [
            { "method": "get", "url": "http://localhost:3000/api/users?page=2", "status": 503 },
            { "method": "GET", "url": "http://localhost:3000/api/health", "status": 200 },
            { "method": "GET", "url": "http://localhost:3000/api/users?page=3", "status": 503 }
          ],
          "sourceMaps": {
            "http://localhost:3000/static/app.js": { "version": 3, "sources": ["src/api/user.ts"], "names": [], "mappings": ";;cAyCQ" }
          }
        }"#,
    )
    .expect("valid sample")
}

/// Entry point for `execute_sample`.
pub fn pipe(params: &Json) -> Json {
    let a = Args::new(params);
    let sample = sample_input();
    let has_input =
        a.array("traps").is_some() || a.array("records").is_some() || a.get("trap").is_some();
    let src = if has_input { a } else { Args::new(&sample) };
    let capacity = a
        .num("capacity")
        .map(|c| c.clamp(1.0, MAX_CAPACITY as f64) as usize)
        .unwrap_or(DEFAULT_CAPACITY);
    let page_origin = a.str("pageOrigin").or_else(|| src.str("pageOrigin"));
    let maps = src.get("sourceMaps");

    let mut raw: Vec<Json> = Vec::new();
    if let Some(t) = src.get("trap") {
        raw.push(t.clone());
    }
    raw.extend(src.array("traps").cloned().unwrap_or_default());
    raw.extend(network_traps(
        src.array("records").map(Vec::as_slice).unwrap_or(&[]),
    ));
    let captured = raw.len();
    let dropped = captured.saturating_sub(MAX_BURST);
    raw.truncate(MAX_BURST);

    // LRU of fingerprints, oldest first; entries point into `feed`.
    let mut lru: Vec<(String, Option<usize>)> = a
        .strings("seen")
        .unwrap_or_default()
        .into_iter()
        .map(|f| (f, None))
        .collect();
    while lru.len() > capacity {
        lru.remove(0);
    }
    let mut feed: Vec<Trap> = Vec::new();
    let mut evicted = 0;
    let mut collapsed = 0;
    let mut last_duplicate = false;
    for r in &raw {
        let trap = build_trap(r, page_origin, maps);
        if let Some(pos) = lru.iter().position(|(f, _)| *f == trap.fingerprint) {
            let entry = lru.remove(pos);
            if let Some(idx) = entry.1 {
                feed[idx].count += 1;
            }
            lru.push(entry);
            collapsed += 1;
            last_duplicate = true;
            continue;
        }
        last_duplicate = false;
        lru.push((trap.fingerprint.clone(), Some(feed.len())));
        feed.push(trap);
        if lru.len() > capacity {
            lru.remove(0);
            evicted += 1;
        }
    }
    let sample_line = feed
        .first()
        .map(|t| match (&t.original, t.line) {
            (Some((s, l, c)), _) => format!("{} at {}:{}:{}", t.message, s, l, c),
            (None, 0) if t.source.is_empty() => t.message.clone(),
            (None, 0) => format!("{} at {}", t.message, t.source),
            (None, l) => format!("{} at {}:{}:{}", t.message, t.source, l, t.column),
        })
        .unwrap_or_default();
    let mut out = Json::obj(vec![
        ("captured", Json::Number(captured as f64)),
        ("forwarded", Json::Number(feed.len() as f64)),
        ("collapsed", Json::Number(collapsed as f64)),
        ("deduplicated", Json::Bool(last_duplicate)),
        ("dropped", Json::Number(dropped as f64)),
        ("evicted", Json::Number(evicted as f64)),
        ("capacity", Json::Number(capacity as f64)),
        (
            "redactions",
            Json::Number(feed.iter().map(|t| t.redactions).sum::<usize>() as f64),
        ),
        (
            "feed",
            Json::Array(feed.iter().map(Trap::to_json).collect()),
        ),
        (
            "fingerprints",
            Json::strings(lru.iter().map(|(f, _)| f.clone())),
        ),
        ("sample", Json::String(sample_line)),
    ]);
    if !has_input {
        out["notes"] =
            Json::strings(["No traps were supplied; used the built-in deterministic burst."]);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    #[test]
    fn reports_slot_identity() {
        let cap = ConsoleErrorPipe;
        assert_eq!(cap.id(), "m03");
        assert_eq!(cap.keyboard_shortcut(), "Alt+E");
        assert!(cap.target_files().iter().any(|f| f.contains("m03")));
    }

    #[test]
    fn sample_burst_is_deduplicated_and_redacted() {
        let out = pipe(&Json::Null);
        assert_eq!(out["captured"], Json::Number(7.0));
        assert_eq!(out["forwarded"], Json::Number(5.0));
        assert_eq!(out["collapsed"], Json::Number(2.0));
        let feed = out["feed"].as_array().unwrap();
        assert_eq!(feed[0]["count"], Json::Number(2.0));
        let rejection = feed[1]["message"].as_string().unwrap();
        assert!(rejection.contains("token=[REDACTED]"));
        assert!(rejection.contains("Bearer [REDACTED]"));
        assert!(!rejection.contains("sk_live_"));
        assert!(!rejection.contains("eyJ"));
        assert_eq!(feed[1]["kind"], Json::String("rejection".into()));
        assert_eq!(feed[1]["line"], Json::Number(3.0));
        assert_eq!(
            feed[1]["original"]["source"],
            Json::String("src/api/user.ts".into())
        );
        assert_eq!(feed[1]["original"]["line"], Json::Number(42.0));
        assert_eq!(feed[1]["original"]["column"], Json::Number(9.0));
        assert_eq!(feed[3]["crossOrigin"], Json::Bool(true));
        assert_eq!(feed[4]["kind"], Json::String("network".into()));
        assert_eq!(feed[4]["count"], Json::Number(2.0));
    }

    #[test]
    fn single_trap_is_not_deduplicated() {
        let out = pipe(&Json::parse(r#"{"trap":{"message":"boom 1234abcdef"}}"#).unwrap());
        assert_eq!(out["deduplicated"], Json::Bool(false));
        assert_eq!(out["captured"], Json::Number(1.0));
    }

    #[test]
    fn seen_fingerprints_dedupe_across_calls() {
        let first = pipe(&Json::parse(r#"{"traps":[{"message":"boom"}]}"#).unwrap());
        let seen = first["fingerprints"].clone();
        let mut params = Json::parse(r#"{"traps":[{"message":"boom"}]}"#).unwrap();
        params["seen"] = seen;
        let second = pipe(&params);
        assert_eq!(second["deduplicated"], Json::Bool(true));
        assert_eq!(second["forwarded"], Json::Number(0.0));
    }

    #[test]
    fn fingerprints_ignore_volatile_segments() {
        let a = fingerprint(
            "error",
            "Failed id 550e8400-e29b-41d4-a716-446655440000 at 12:30",
            "http://x/app.1a2b3c4d.js?v=1",
        );
        let b = fingerprint(
            "error",
            "Failed id 123e4567-e89b-12d3-a456-426614174000 at 9:1",
            "http://x/app.9f8e7d6c.js?v=2",
        );
        assert_eq!(a, b);
        assert_ne!(
            a,
            fingerprint("warn", "Failed id 1 at 1:1", "http://x/app.js")
        );
        assert_eq!(
            normalize("a  12\tb deadbeef 0xdeadbeef1"),
            "a <n> b deadbeef <n>xdeadbeef<n>"
        );
    }

    #[test]
    fn redaction_covers_common_secret_shapes() {
        let cases = [
            ("password: hunter2", "password: [REDACTED]"),
            ("url?api_key=abc&x=1", "url?api_key=[REDACTED]&x=1"),
            ("key AKIAIOSFODNN7EXAMPLE used", "key [REDACTED:key] used"),
            (
                "gh ghp_16C7e42F292c6912E7710c838347Ae178B4a",
                "gh [REDACTED:key]",
            ),
            (
                "sha 3f786850e387550fdab836ed7e6dc881de23001b",
                "sha [REDACTED:secret]",
            ),
            (
                "Unexpected token in JSON at position 0",
                "Unexpected token in JSON at position 0",
            ),
            ("see https://example.com/a", "see https://example.com/a"),
        ];
        for (input, expected) in cases {
            assert_eq!(redact(input).0, expected, "{input}");
        }
    }

    #[test]
    fn long_messages_are_truncated_before_fingerprinting() {
        let long = "x".repeat(5000);
        let params = format!(
            r#"{{"traps":[{{"message":"{}"}},{{"message":"{}y"}}]}}"#,
            long, long
        );
        let out = pipe(&Json::parse(&params).unwrap());
        let feed = out["feed"].as_array().unwrap();
        assert_eq!(feed.len(), 1, "both truncate to the same 2000 chars");
        assert_eq!(feed[0]["truncated"], Json::Bool(true));
        assert_eq!(
            feed[0]["message"].as_string().unwrap().chars().count(),
            MAX_MESSAGE
        );
    }

    #[test]
    fn lru_is_bounded_and_bursts_are_cut() {
        let traps: Vec<String> = (0..1100)
            .map(|i| {
                format!(
                    r#"{{"message":"distinct message {}"}}"#,
                    ["a", "b", "c", "d", "e"][i % 5].repeat(i / 5 + 1)
                )
            })
            .collect();
        let params = format!(r#"{{"capacity":8,"traps":[{}]}}"#, traps.join(","));
        let out = pipe(&Json::parse(&params).unwrap());
        assert_eq!(out["dropped"], Json::Number(76.0));
        assert_eq!(out["fingerprints"].as_array().unwrap().len(), 8);
        assert_eq!(out["evicted"], Json::Number(1016.0));
    }

    #[test]
    fn stack_frames_parse_in_both_engines() {
        assert_eq!(
            parse_stack("Error: x\n    at f (http://h/app.js:10:5)"),
            Some(("http://h/app.js".into(), 10, 5))
        );
        assert_eq!(
            parse_stack("f@http://h/app.js:7:3\n@http://h/b.js:1:1"),
            Some(("http://h/app.js".into(), 7, 3))
        );
        assert_eq!(
            parse_stack("    at http://h/x.js:2:9"),
            Some(("http://h/x.js".into(), 2, 9))
        );
        assert_eq!(parse_stack("no frames here"), None);
    }

    #[test]
    fn vlq_and_source_maps_decode() {
        assert_eq!(decode_vlq("cAyCQ"), Some(vec![14, 0, 41, 8]));
        assert_eq!(decode_vlq("D"), Some(vec![-1]));
        assert_eq!(decode_vlq("g"), None, "dangling continuation");
        let map =
            Json::parse(r#"{"version":3,"sources":["a.ts","b.ts"],"mappings":"AAAA,KACA;ACCA"}"#)
                .unwrap();
        assert_eq!(resolve_source_map(&map, 1, 1), Some(("a.ts".into(), 1, 1)));
        assert_eq!(resolve_source_map(&map, 1, 9), Some(("a.ts".into(), 2, 1)));
        assert_eq!(resolve_source_map(&map, 2, 1), Some(("b.ts".into(), 3, 1)));
        assert_eq!(resolve_source_map(&map, 5, 1), None);
    }
}
