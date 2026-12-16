//! `m14` — Offline deterministic form filler, JWT/cookie inspector,
//! UUIDv7/ULID generator, and `HEX↔OKLCH` lab.
//!
//! Every tool is pure and offline, and this module produces exactly the same
//! JSON as its UI twin (`browser-ui/src/capabilities/m14-dev-test-armory/`):
//!
//! - **Randomness** comes from `mulberry32`, seeded with the FNV-1a hash of a
//!   seed string, so the same seed always yields the same ids and form values.
//!   Each form field gets its own stream (`seed|name`), so adding a field never
//!   changes the values of the others.
//! - **Time** comes from the `timestamp` parameter (Unix ms), never the clock.
//!   The UI's live generator feeds the real clock into the same algorithm.
//! - **Monotonicity:** ids generated within the same millisecond increment a
//!   counter (UUIDv7 `rand_a`, RFC 9562 method 1) or the 80-bit randomness
//!   (ULID). If the clock goes backwards, the last timestamp is reused and the
//!   counter keeps increasing, so ids stay sortable; this is reported as
//!   `skewCorrections`. A counter overflow advances the timestamp by 1 ms.
//! - **JWTs are decoded, never verified**: `verified` is always `false`.

use oxidefox_protocol::Json;

use super::impl_handler;
use crate::color::Oklch;
use crate::color::{format_oklch, parse_color, parse_color_full, rgb_to_oklch, to_hex};
use crate::params::{fmt_num, fnv1a_hex, round_to, Args};

pub struct DevTestArmory;

impl_handler!(
    DevTestArmory,
    id = "m14",
    name = "Dev Test Armory",
    summary = "Offline deterministic form filler, JWT/cookie inspector, UUIDv7/ULID generator, and a HEX↔OKLCH lab.",
    shortcut = "Alt+K (command bar)",
    files = [
        "crates/oxidefox-daemon/src/capabilities/m14_dev_test_armory.rs",
        "browser-ui/src/capabilities/m14-dev-test-armory/index.mjs",
        "docs/specs/m14.md",
    ],
    sample = |params: &Json| armory(params)
);

/// Default seed for every generator.
pub const DEFAULT_SEED: &str = "oxidefox";
/// Default timestamp (Unix ms): 2024-12-07T19:57:59.773Z.
pub const DEFAULT_TIMESTAMP: u64 = 0x0193_a2b3_4c5d;
/// Largest timestamp a UUIDv7/ULID can hold (48 bits).
pub const MAX_TIMESTAMP: u64 = (1 << 48) - 1;
/// At most this many ids are generated per call.
pub const MAX_IDS: usize = 32;

const CROCKFORD: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const SAMPLE_JWT: &str = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzQyIiwibmFtZSI6IkFkYSBMb3ZlbGFjZSIsInJvbGUiOiJhZG1pbiIsImlhdCI6MTczMzYwMDAwMCwiZXhwIjoxNzMzNjAzNjAwfQ.AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
const SAMPLE_COOKIE: &str =
    "theme=dark; session_id=abc123; theme=light; \"quoted\"=x; lang=fr%2DGP; flag";
const SAMPLE_SET_COOKIES: [&str; 2] = [
    "__Host-sid=xyz; Path=/; Secure; HttpOnly; SameSite=Lax",
    "tracker=1; SameSite=None; Domain=.Example.com; Max-Age=3600; Foo",
];

// --- Deterministic randomness ----------------------------------------------

/// `mulberry32`: a tiny 32-bit PRNG with identical Rust and JS implementations.
pub struct Rng(u32);

impl Rng {
    /// Seed from the FNV-1a hash of `seed`.
    pub fn from_seed(seed: &str) -> Rng {
        Rng(u32::from_str_radix(&fnv1a_hex(seed), 16).unwrap_or(0))
    }

    /// The next 32-bit output.
    pub fn next_u32(&mut self) -> u32 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        t ^ (t >> 14)
    }

    /// A value in `0..n` (`n > 0`).
    pub fn below(&mut self, n: usize) -> usize {
        (self.next_u32() % n as u32) as usize
    }

    fn bytes(&mut self, n: usize) -> Vec<u8> {
        let mut out = Vec::with_capacity(n);
        while out.len() < n {
            for b in self.next_u32().to_be_bytes() {
                if out.len() < n {
                    out.push(b);
                }
            }
        }
        out
    }
}

// --- Dates -------------------------------------------------------------------

/// Civil date from days since 1970-01-01 (proleptic Gregorian).
fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

fn ymd(days: i64) -> String {
    let (y, m, d) = civil_from_days(days);
    format!("{:04}-{:02}-{:02}", y, m, d)
}

/// ISO-8601 UTC for a Unix-ms instant, or `None` outside years 0–9999.
pub fn iso_ms(ms: f64) -> Option<String> {
    if !ms.is_finite() {
        return None;
    }
    let ms = ms.floor();
    if !(-62_167_219_200_000.0..=253_402_300_799_999.0).contains(&ms) {
        return None;
    }
    let ms = ms as i64;
    let days = ms.div_euclid(86_400_000);
    let rem = ms.rem_euclid(86_400_000);
    Some(format!(
        "{}T{:02}:{:02}:{:02}.{:03}Z",
        ymd(days),
        rem / 3_600_000,
        rem / 60_000 % 60,
        rem / 1000 % 60,
        rem % 1000
    ))
}

// --- UUIDv7 / ULID ---------------------------------------------------------

fn uuid_string(bytes: &[u8; 16]) -> String {
    let hex: String = bytes.iter().map(|b| format!("{:02x}", b)).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    )
}

fn ulid_string(ts: u64, random: &[u8]) -> String {
    let mut out = vec![b'0'; 26];
    let mut t = ts;
    for slot in out.iter_mut().take(10).rev() {
        *slot = CROCKFORD[(t % 32) as usize];
        t /= 32;
    }
    let (mut acc, mut bits, mut pos) = (0u32, 0u32, 10);
    for &b in random {
        acc = (acc << 8) | u32::from(b);
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out[pos] = CROCKFORD[((acc >> bits) & 31) as usize];
            pos += 1;
        }
        acc &= (1 << bits) - 1;
    }
    String::from_utf8(out).unwrap_or_default()
}

/// Generate monotonic UUIDv7s and ULIDs for a timestamp sequence.
fn generate_ids(seed: &str, timestamps: &[u64]) -> (Vec<String>, Vec<String>, usize) {
    let mut rng = Rng::from_seed(&format!("{}|ids", seed));
    let mut skew = 0;

    let mut uuids = Vec::new();
    let mut last: Option<u64> = None;
    let mut counter = 0u32;
    for &t in timestamps {
        let mut t = match last {
            Some(l) if t < l => {
                skew += 1;
                l
            }
            _ => t,
        };
        if Some(t) == last {
            counter += 1;
            if counter > 0xfff {
                t = (t + 1).min(MAX_TIMESTAMP);
                counter = rng.next_u32() & 0x7ff;
            }
        } else {
            // Fresh counter with the top bit clear leaves room to increment.
            counter = rng.next_u32() & 0x7ff;
        }
        last = Some(t);
        let mut b = [0u8; 16];
        b[..6].copy_from_slice(&t.to_be_bytes()[2..]);
        b[6] = 0x70 | ((counter >> 8) as u8 & 0x0f);
        b[7] = (counter & 0xff) as u8;
        b[8..].copy_from_slice(&rng.bytes(8));
        b[8] = (b[8] & 0x3f) | 0x80;
        uuids.push(uuid_string(&b));
    }

    let mut ulids = Vec::new();
    let mut last: Option<u64> = None;
    let mut random: Vec<u8> = Vec::new();
    for &t in timestamps {
        let mut t = last.map_or(t, |l| t.max(l));
        if Some(t) == last {
            // Increment the 80-bit randomness as a big-endian integer.
            let mut carry = true;
            for byte in random.iter_mut().rev() {
                if !carry {
                    break;
                }
                let (v, overflow) = byte.overflowing_add(1);
                *byte = v;
                carry = overflow;
            }
            if carry {
                t = (t + 1).min(MAX_TIMESTAMP);
                random = rng.bytes(10);
            }
        } else {
            random = rng.bytes(10);
        }
        last = Some(t);
        ulids.push(ulid_string(t, &random));
    }
    (uuids, ulids, skew)
}

fn ids_section(a: &Args, seed: &str, timestamp: u64) -> Json {
    let valid_ts = |v: &Json| {
        v.as_number()
            .filter(|n| n.is_finite() && *n >= 0.0 && *n <= MAX_TIMESTAMP as f64)
            .map(|n| n.floor() as u64)
    };
    let timestamps: Vec<u64> = match a.array("timestamps") {
        Some(list) => list.iter().filter_map(valid_ts).take(MAX_IDS).collect(),
        None => {
            let count = a
                .num("count")
                .map(|c| c.clamp(1.0, MAX_IDS as f64) as usize)
                .unwrap_or(3);
            vec![timestamp; count]
        }
    };
    let (uuids, ulids, skew) = generate_ids(seed, &timestamps);
    Json::obj(vec![
        ("timestamp", Json::Number(timestamp as f64)),
        (
            "iso",
            iso_ms(timestamp as f64).map_or(Json::Null, Json::String),
        ),
        ("uuidv7", Json::strings(uuids)),
        ("ulid", Json::strings(ulids)),
        ("skewCorrections", Json::Number(skew as f64)),
    ])
}

// --- JWT -----------------------------------------------------------------------

/// Lenient base64url (also accepts `+` and `/`) decoding; padding optional.
pub fn base64url_decode(input: &str) -> Option<Vec<u8>> {
    let s = input.trim_end_matches('=');
    if s.len() % 4 == 1 {
        return None;
    }
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0u32);
    for c in s.chars() {
        let v = match c {
            'A'..='Z' => c as u32 - 'A' as u32,
            'a'..='z' => c as u32 - 'a' as u32 + 26,
            '0'..='9' => c as u32 - '0' as u32 + 52,
            '-' | '+' => 62,
            '_' | '/' => 63,
            _ => return None,
        };
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    Some(out)
}

fn decode_segment(segment: &str, label: &str) -> Result<Json, String> {
    let bytes = base64url_decode(segment).ok_or(format!("{} is not valid base64url.", label))?;
    let text = String::from_utf8(bytes).map_err(|_| format!("{} is not valid UTF-8.", label))?;
    match Json::parse(&text) {
        Ok(v @ Json::Object(_)) => Ok(v),
        _ => Err(format!("{} is not a JSON object.", label)),
    }
}

fn is_ws(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\r' | '\u{0b}' | '\u{0c}')
}

/// Decode (never verify) a JWT, judging time claims against `now` (Unix s).
pub fn decode_jwt(token: &str, now: f64) -> Json {
    let mut t = token.trim_matches(is_ws);
    if t.get(..7)
        .is_some_and(|p| p.eq_ignore_ascii_case("bearer "))
    {
        t = t[7..].trim_matches(is_ws);
    }
    let error = |msg: String| {
        Json::obj(vec![
            ("valid", Json::Bool(false)),
            ("verified", Json::Bool(false)),
            ("error", Json::String(msg)),
        ])
    };
    let parts: Vec<&str> = t.split('.').collect();
    if parts.len() != 3 {
        return error(format!(
            "Expected 3 dot-separated segments (header.payload.signature), found {}.",
            parts.len()
        ));
    }
    let header = match decode_segment(parts[0], "Header") {
        Ok(h) => h,
        Err(e) => return error(e),
    };
    let payload = match decode_segment(parts[1], "Payload") {
        Ok(p) => p,
        Err(e) => return error(e),
    };
    let Some(signature) = base64url_decode(parts[2]) else {
        return error("Signature is not valid base64url.".into());
    };
    let alg = header
        .get("alg")
        .and_then(Json::as_string)
        .cloned()
        .unwrap_or_default();
    let claim = |k: &str| {
        payload
            .get(k)
            .and_then(Json::as_number)
            .filter(|n| n.is_finite())
    };
    let iso_claim = |k: &str| {
        claim(k)
            .and_then(|s| iso_ms(s * 1000.0))
            .map_or(Json::Null, Json::String)
    };
    let (exp, nbf) = (claim("exp"), claim("nbf"));
    let status = match (exp, nbf) {
        (_, Some(n)) if n > now => "not-yet-valid",
        (Some(e), _) if e <= now => "expired",
        (Some(_), _) => "active",
        (None, _) => "no-expiry",
    };
    let mut warnings = Vec::new();
    if alg.eq_ignore_ascii_case("none") || alg.is_empty() {
        warnings.push("Unsigned token (alg: none); anyone can forge it.".to_string());
    }
    if exp.is_none() {
        warnings.push("No exp claim; the token never expires.".to_string());
    }
    if signature.is_empty() && !alg.eq_ignore_ascii_case("none") && !alg.is_empty() {
        warnings.push(format!(
            "The header says {} but the signature is empty.",
            alg
        ));
    }
    Json::obj(vec![
        ("valid", Json::Bool(true)),
        ("verified", Json::Bool(false)),
        ("header", header.clone()),
        ("payload", payload.clone()),
        ("algorithm", Json::String(alg)),
        ("signatureBytes", Json::Number(signature.len() as f64)),
        ("status", Json::String(status.into())),
        ("issuedAt", iso_claim("iat")),
        ("expiresAt", iso_claim("exp")),
        ("notBefore", iso_claim("nbf")),
        (
            "expiresIn",
            exp.map_or(Json::Null, |e| Json::Number(round_to(e - now, 0))),
        ),
        ("warnings", Json::strings(warnings)),
    ])
}

// --- Cookies -------------------------------------------------------------------

fn is_token_char(c: char) -> bool {
    c.is_ascii() && !c.is_ascii_control() && !" ()<>@,;:\\\"/[]?={}".contains(c)
}

/// Percent-decode to UTF-8; `None` when nothing is encoded or bytes are invalid.
pub fn percent_decode(value: &str) -> Option<String> {
    if !value.contains('%') {
        return None;
    }
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && bytes[i + 1].is_ascii_hexdigit()
            && bytes[i + 2].is_ascii_hexdigit()
        {
            let hex = |b: u8| (b as char).to_digit(16).unwrap_or(0) as u8;
            out.push(hex(bytes[i + 1]) * 16 + hex(bytes[i + 2]));
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    let decoded = String::from_utf8(out).ok()?;
    (decoded != value).then_some(decoded)
}

fn looks_like(value: &str) -> Json {
    let b = value.as_bytes();
    if value.starts_with("eyJ") && value.matches('.').count() == 2 {
        return Json::String("jwt".into());
    }
    if b.len() == 36
        && b.iter().enumerate().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                *c == b'-'
            } else {
                c.is_ascii_hexdigit()
            }
        })
    {
        return Json::String("uuid".into());
    }
    Json::Null
}

fn is_sensitive_cookie(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    ["session", "token", "auth", "jwt", "csrf", "xsrf"]
        .iter()
        .any(|f| lower.contains(f))
        || lower == "sid"
        || lower.ends_with("-sid")
        || lower.ends_with("_sid")
}

/// Split `name=value` leniently; returns `(name, value, quoted, had_equals)`.
fn split_pair(segment: &str) -> (String, String, bool, bool) {
    let (name, value, eq) = match segment.find('=') {
        Some(i) => (&segment[..i], &segment[i + 1..], true),
        None => ("", segment, false),
    };
    let name = name.trim_matches(is_ws).to_string();
    let mut value = value.trim_matches(is_ws).to_string();
    let quoted = value.len() >= 2 && value.starts_with('"') && value.ends_with('"');
    if quoted {
        value = value[1..value.len() - 1].to_string();
    }
    (name, value, quoted, eq)
}

fn cookie_json(name: &str, value: &str, quoted: bool) -> Json {
    Json::obj(vec![
        ("name", Json::String(name.into())),
        ("value", Json::String(value.into())),
        ("quoted", Json::Bool(quoted)),
        (
            "decoded",
            percent_decode(value).map_or(Json::Null, Json::String),
        ),
        ("sensitive", Json::Bool(is_sensitive_cookie(name))),
        ("looksLike", looks_like(value)),
    ])
}

fn name_anomaly(name: &str) -> Option<String> {
    (!name.is_empty() && !name.chars().all(is_token_char)).then(|| {
        format!(
            "Cookie name \"{}\" contains characters outside the RFC 6265 token set.",
            name
        )
    })
}

/// Parse a `Cookie` request header leniently.
pub fn parse_cookie_header(header: &str) -> (Vec<Json>, Vec<String>) {
    let mut cookies = Vec::new();
    let mut anomalies = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    for raw in header.split(';') {
        let segment = raw.trim_matches(is_ws);
        if segment.is_empty() {
            continue;
        }
        let (name, value, quoted, eq) = split_pair(segment);
        if !eq {
            anomalies.push(format!(
                "Segment \"{}\" has no '='; browsers treat it as a nameless value.",
                segment
            ));
        }
        anomalies.extend(name_anomaly(&name));
        if !name.is_empty() && seen.contains(&name) {
            anomalies.push(format!(
                "Duplicate cookie \"{}\"; servers usually read the first.",
                name
            ));
        }
        seen.push(name.clone());
        cookies.push(cookie_json(&name, &value, quoted));
    }
    (cookies, anomalies)
}

/// Parse one `Set-Cookie` header leniently and flag policy problems.
pub fn parse_set_cookie(line: &str) -> Json {
    let mut segments = line.split(';');
    let first = segments.next().unwrap_or("").trim_matches(is_ws);
    let (name, value, quoted, eq) = split_pair(first);
    let mut anomalies = Vec::new();
    if !eq {
        anomalies.push(format!(
            "\"{}\" has no '='; browsers treat it as a nameless value.",
            first
        ));
    }
    anomalies.extend(name_anomaly(&name));
    let (mut path, mut domain, mut expires, mut max_age, mut same_site) =
        (Json::Null, Json::Null, Json::Null, Json::Null, Json::Null);
    let (mut secure, mut http_only, mut partitioned) = (false, false, false);
    for raw in segments {
        let seg = raw.trim_matches(is_ws);
        if seg.is_empty() {
            continue;
        }
        let (key, val) = match seg.find('=') {
            Some(i) => (&seg[..i], seg[i + 1..].trim_matches(is_ws)),
            None => (seg, ""),
        };
        let key_lower = key.trim_matches(is_ws).to_ascii_lowercase();
        match key_lower.as_str() {
            "path" => path = Json::String(val.into()),
            "domain" => {
                domain = Json::String(val.trim_start_matches('.').to_ascii_lowercase());
            }
            "expires" => expires = Json::String(val.into()),
            "max-age" => {
                let digits = val.strip_prefix('-').unwrap_or(val);
                if !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()) {
                    let n: f64 = digits.parse().unwrap_or(0.0);
                    let v = if val.starts_with('-') { -n } else { n };
                    max_age = Json::Number(if v == 0.0 { 0.0 } else { v });
                } else {
                    anomalies.push(format!("Invalid Max-Age \"{}\".", val));
                }
            }
            "secure" => secure = true,
            "httponly" => http_only = true,
            "partitioned" => partitioned = true,
            "samesite" => match val.to_ascii_lowercase().as_str() {
                "strict" => same_site = Json::String("Strict".into()),
                "lax" => same_site = Json::String("Lax".into()),
                "none" => same_site = Json::String("None".into()),
                _ => anomalies.push(format!("Invalid SameSite \"{}\".", val)),
            },
            _ => anomalies.push(format!(
                "Unknown attribute \"{}\".",
                key.trim_matches(is_ws)
            )),
        }
    }
    if same_site == Json::String("None".into()) && !secure {
        anomalies.push("SameSite=None requires Secure; browsers reject this cookie.".into());
    }
    if same_site == Json::Null {
        anomalies.push("No SameSite attribute; browsers default to Lax.".into());
    }
    if name.starts_with("__Secure-") && !secure {
        anomalies.push("The __Secure- prefix requires the Secure attribute.".into());
    }
    if name.starts_with("__Host-")
        && (!secure || path != Json::String("/".into()) || domain != Json::Null)
    {
        anomalies.push("The __Host- prefix requires Secure, Path=/, and no Domain.".into());
    }
    if partitioned && !secure {
        anomalies.push("Partitioned cookies require Secure.".into());
    }
    let mut out = cookie_json(&name, &value, quoted);
    out["attributes"] = Json::obj(vec![
        ("path", path),
        ("domain", domain),
        ("expires", expires),
        ("maxAge", max_age),
        ("secure", Json::Bool(secure)),
        ("httpOnly", Json::Bool(http_only)),
        ("sameSite", same_site),
        ("partitioned", Json::Bool(partitioned)),
    ]);
    out["anomalies"] = Json::strings(anomalies);
    out
}

fn cookies_section(a: &Args) -> Json {
    let given_header = a.get("cookie").and_then(Json::as_string);
    let given_set = a.strings("setCookie");
    let (header, set): (String, Vec<String>) = if given_header.is_none() && given_set.is_none() {
        (
            SAMPLE_COOKIE.into(),
            SAMPLE_SET_COOKIES.iter().map(|s| s.to_string()).collect(),
        )
    } else {
        (
            given_header.cloned().unwrap_or_default(),
            given_set.unwrap_or_default(),
        )
    };
    let (cookies, anomalies) = parse_cookie_header(&header);
    Json::obj(vec![
        ("cookies", Json::Array(cookies)),
        ("anomalies", Json::strings(anomalies)),
        (
            "setCookies",
            Json::Array(set.iter().map(|l| parse_set_cookie(l)).collect()),
        ),
    ])
}

// --- Form filler -------------------------------------------------------------

const FIRST: [&str; 12] = [
    "Ada", "Grace", "Alan", "Linus", "Margaret", "Dennis", "Barbara", "Ken", "Radia", "Tim",
    "Hedy", "Edsger",
];
const LAST: [&str; 12] = [
    "Lovelace",
    "Hopper",
    "Turing",
    "Torvalds",
    "Hamilton",
    "Ritchie",
    "Liskov",
    "Thompson",
    "Perlman",
    "Berners-Lee",
    "Lamarr",
    "Dijkstra",
];
const CITIES: [&str; 8] = [
    "Pointe-à-Pitre",
    "Lyon",
    "Montréal",
    "Berlin",
    "Tokyo",
    "Austin",
    "Lisbon",
    "Nairobi",
];
const COUNTRIES: [&str; 8] = [
    "Guadeloupe",
    "France",
    "Canada",
    "Germany",
    "Japan",
    "United States",
    "Portugal",
    "Kenya",
];
const STREETS: [&str; 6] = [
    "Rue des Abymes",
    "Market Street",
    "Hauptstraße",
    "Sakura-dori",
    "Avenue Foch",
    "Elm Street",
];
const COMPANIES: [&str; 4] = ["Oxide Labs", "Fox & Co", "Acme Rust", "Pineapple Dev"];
const WORDS: [&str; 12] = [
    "lorem",
    "ipsum",
    "dolor",
    "sit",
    "amet",
    "consectetur",
    "adipiscing",
    "elit",
    "sed",
    "do",
    "eiusmod",
    "tempor",
];
const EXPLICIT_KINDS: [&str; 13] = [
    "email",
    "tel",
    "url",
    "number",
    "range",
    "date",
    "time",
    "datetime-local",
    "month",
    "password",
    "checkbox",
    "radio",
    "color",
];
const SKIPPED_KINDS: [&str; 6] = ["hidden", "file", "submit", "button", "reset", "image"];
const HINTS: [(&str, &str); 19] = [
    ("email", "email"),
    ("phone", "tel"),
    ("mobile", "tel"),
    ("tel", "tel"),
    ("password", "password"),
    ("first", "firstName"),
    ("given", "firstName"),
    ("last", "lastName"),
    ("surname", "lastName"),
    ("family", "lastName"),
    ("company", "company"),
    ("organization", "company"),
    ("name", "fullName"),
    ("zip", "postalCode"),
    ("postal", "postalCode"),
    ("city", "city"),
    ("country", "country"),
    ("address", "street"),
    ("street", "street"),
];

/// Hints of an API key or token field: filled with an obvious placeholder.
const SECRET_HINTS: [&str; 6] = ["api key", "api_key", "apikey", "api-key", "token", "secret"];

/// Infer what a field wants from its type, then from name/label/placeholder.
pub fn field_kind(field_type: &str, hint: &str) -> String {
    let t = field_type.to_ascii_lowercase();
    if SKIPPED_KINDS.contains(&t.as_str()) {
        return "skip".into();
    }
    if t == "select" || t == "select-one" {
        return "select".into();
    }
    if t == "textarea" {
        return "paragraph".into();
    }
    if EXPLICIT_KINDS.contains(&t.as_str()) {
        return t;
    }
    let h = hint.to_ascii_lowercase();
    if h.contains("birth") || h.contains("dob") {
        return "date".into();
    }
    if h.contains("website") || h.contains("url") {
        return "url".into();
    }
    if SECRET_HINTS.iter().any(|n| h.contains(n)) {
        return "apiKey".into();
    }
    for (needle, kind) in HINTS {
        if h.contains(needle) {
            return kind.into();
        }
    }
    "text".into()
}

fn pick<'a>(rng: &mut Rng, list: &[&'a str]) -> &'a str {
    list[rng.below(list.len())]
}

fn capitalize_words(rng: &mut Rng, n: usize) -> String {
    let words: Vec<&str> = (0..n).map(|_| pick(rng, &WORDS)).collect();
    let mut s = words.join(" ");
    if let Some(first) = s.get(0..1) {
        s = first.to_ascii_uppercase() + &s[1..];
    }
    s
}

fn fill_value(kind: &str, field: &Json, rng: &mut Rng) -> Json {
    let num = |k: &str| {
        field
            .get(k)
            .and_then(Json::as_number)
            .filter(|n| n.is_finite())
    };
    let s = |v: String| Json::String(v);
    match kind {
        "firstName" => s(pick(rng, &FIRST).into()),
        "lastName" => s(pick(rng, &LAST).into()),
        "fullName" => {
            let f = pick(rng, &FIRST);
            s(format!("{} {}", f, pick(rng, &LAST)))
        }
        "email" => {
            let f = pick(rng, &FIRST).to_ascii_lowercase();
            let l = pick(rng, &LAST).to_ascii_lowercase();
            s(format!("{}.{}+{}@example.test", f, l, rng.below(1000)))
        }
        "tel" => s(format!("+1-555-01{:02}", rng.below(100))),
        "url" => s(format!("https://example.test/{}", pick(rng, &WORDS))),
        "postalCode" => s(format!("{:05}", 10_000 + rng.below(90_000))),
        "city" => s(pick(rng, &CITIES).into()),
        "country" => s(pick(rng, &COUNTRIES).into()),
        "street" => s(format!("{} {}", 1 + rng.below(250), pick(rng, &STREETS))),
        "company" => s(pick(rng, &COMPANIES).into()),
        "number" | "range" => {
            let (mut lo, mut hi) = (num("min").unwrap_or(0.0), num("max").unwrap_or(100.0));
            if lo > hi {
                std::mem::swap(&mut lo, &mut hi);
            }
            let (clo, fhi) = (lo.ceil(), hi.floor());
            if fhi < clo {
                return Json::Number(lo);
            }
            // Scale a 32-bit draw onto the span so wide ranges stay uniform.
            let unit = rng.next_u32() as f64 / 4_294_967_296.0;
            Json::Number(clo + (unit * (fhi - clo + 1.0)).floor())
        }
        "date" => s(ymd(7305 + rng.below(12_000) as i64)),
        "time" => {
            let h = rng.below(24);
            s(format!("{:02}:{:02}", h, rng.below(60)))
        }
        "datetime-local" => {
            let d = ymd(7305 + rng.below(12_000) as i64);
            let h = rng.below(24);
            s(format!("{}T{:02}:{:02}", d, h, rng.below(60)))
        }
        "month" => s(ymd(7305 + rng.below(12_000) as i64)[..7].to_string()),
        // Low entropy and self-describing on purpose: secret scanners and
        // reviewers never mistake it for a leaked credential.
        "apiKey" => s(format!("EXAMPLE-NOT-A-REAL-KEY-{:04}", rng.below(10_000))),
        "password" => {
            const ALL: &[u8] =
                b"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_";
            let mut p: Vec<u8> = (0..16).map(|_| ALL[rng.below(ALL.len())]).collect();
            p[0] = b"ABCDEFGHJKLMNPQRSTUVWXYZ"[rng.below(24)];
            p[1] = b"abcdefghijkmnopqrstuvwxyz"[rng.below(25)];
            p[2] = b"23456789"[rng.below(8)];
            p[3] = b"!@#$%^&*-_"[rng.below(10)];
            s(String::from_utf8(p).unwrap_or_default())
        }
        "checkbox" => {
            let required = field.get("required").and_then(Json::as_bool) == Some(true);
            Json::Bool(required || rng.below(2) == 0)
        }
        "radio" | "select" => {
            let options: Vec<String> = field
                .get("options")
                .and_then(Json::as_array)
                .map(|o| o.iter().filter_map(|v| v.as_string().cloned()).collect())
                .unwrap_or_default();
            if options.is_empty() {
                Json::Null
            } else {
                s(options[rng.below(options.len())].clone())
            }
        }
        "color" => s(format!("#{:06x}", rng.next_u32() & 0x00ff_ffff)),
        "paragraph" => s(format!("{}.", capitalize_words(rng, 8))),
        _ => s(capitalize_words(rng, 2)),
    }
}

/// Fill form field descriptors deterministically.
pub fn fill_form(seed: &str, fields: &[Json]) -> Json {
    let mut out = Vec::new();
    let (mut filled, mut skipped) = (0, 0);
    let mut notes = Vec::new();
    for (i, field) in fields.iter().enumerate() {
        let text = |k: &str| {
            field
                .get(k)
                .and_then(Json::as_string)
                .cloned()
                .unwrap_or_default()
        };
        let name = text("name");
        let ftype = match text("type") {
            t if t.is_empty() => "text".to_string(),
            t => t,
        };
        let hint = format!(
            "{} {} {} {}",
            name,
            text("id"),
            text("label"),
            text("placeholder")
        );
        let kind = field_kind(&ftype, &hint);
        let key = if name.is_empty() {
            format!("#{}", i)
        } else {
            name.clone()
        };
        if kind == "skip" {
            skipped += 1;
            continue;
        }
        let mut rng = Rng::from_seed(&format!("{}|{}", seed, key));
        let mut value = fill_value(&kind, field, &mut rng);
        if let (Json::String(v), Some(max)) = (
            &value,
            field
                .get("maxLength")
                .and_then(Json::as_number)
                .filter(|n| n.is_finite() && *n >= 0.0),
        ) {
            let cut: String = v.chars().take(max.floor() as usize).collect();
            value = Json::String(cut.trim_end_matches(' ').to_string());
        }
        if value == Json::Null {
            notes.push(format!("Field \"{}\" has no options to choose from.", key));
        } else {
            filled += 1;
        }
        out.push(Json::obj(vec![
            ("name", Json::String(key)),
            ("kind", Json::String(kind)),
            ("value", value),
        ]));
    }
    if fields.is_empty() {
        notes.push("The form has no fillable inputs.".into());
    }
    Json::obj(vec![
        ("filled", Json::Number(filled as f64)),
        ("skipped", Json::Number(skipped as f64)),
        ("fields", Json::Array(out)),
        ("notes", Json::strings(notes)),
    ])
}

fn sample_fields() -> Json {
    Json::parse(
        r#"[
          { "name": "fullName", "type": "text", "label": "Full name" },
          { "name": "email", "type": "email", "required": true },
          { "name": "phone", "type": "tel" },
          { "name": "dob", "type": "text", "label": "Date of birth" },
          { "name": "plan", "type": "select", "options": ["Hobby", "Pro", "Team"] },
          { "name": "seats", "type": "number", "min": 1, "max": 50 },
          { "name": "terms", "type": "checkbox", "required": true },
          { "name": "bio", "type": "textarea", "maxLength": 40 },
          { "name": "csrf", "type": "hidden" }
        ]"#,
    )
    .expect("valid sample")
}

// --- HEX ↔ OKLCH ---------------------------------------------------------------

/// `oklch()` with enough precision (L 0.001 %, C 0.00001, H 0.01°, alpha
/// 0.0001) to round-trip every 8-bit sRGB color.
pub fn format_oklch_precise(c: Oklch) -> String {
    let base = format!(
        "oklch({}% {} {}",
        fmt_num(c.l * 100.0, 3),
        fmt_num(c.c, 5),
        fmt_num(c.h, 2)
    );
    if c.alpha < 1.0 {
        format!("{} / {})", base, fmt_num(c.alpha, 4))
    } else {
        format!("{})", base)
    }
}

/// Validate and convert a hex color to OKLCH. `oklch` is the compact display
/// form; `oklchPrecise` round-trips losslessly (`roundTrip`, `lossless`).
pub fn hex_to_oklch(input: &str) -> Json {
    let trimmed = input.trim_matches(is_ws);
    let digits = trimmed.strip_prefix('#').unwrap_or(trimmed);
    let well_formed =
        matches!(digits.len(), 3 | 4 | 6 | 8) && digits.chars().all(|c| c.is_ascii_hexdigit());
    let parsed = if well_formed {
        parse_color(&format!("#{}", digits))
    } else {
        None
    };
    let Some(rgb) = parsed else {
        return Json::obj(vec![
            ("input", Json::String(input.into())),
            ("valid", Json::Bool(false)),
            (
                "error",
                Json::String(format!(
                    "Invalid hex color \"{}\": expected #rgb, #rgba, #rrggbb, or #rrggbbaa.",
                    input
                )),
            ),
        ]);
    };
    let hex = to_hex(rgb);
    let o = rgb_to_oklch(rgb);
    let oklch = format_oklch(o);
    let precise = format_oklch_precise(o);
    let round_trip = parse_color(&precise).map(to_hex).unwrap_or_default();
    let display_round_trip = parse_color(&oklch).map(to_hex).unwrap_or_default();
    Json::obj(vec![
        ("input", Json::String(input.into())),
        ("valid", Json::Bool(true)),
        ("hex", Json::String(hex.clone())),
        ("oklch", Json::String(oklch)),
        ("oklchPrecise", Json::String(precise)),
        ("l", Json::Number(round_to(o.l, 4))),
        ("c", Json::Number(round_to(o.c, 4))),
        ("h", Json::Number(round_to(o.h, 2))),
        ("roundTrip", Json::String(round_trip.clone())),
        ("lossless", Json::Bool(round_trip == hex)),
        ("displayRoundTrip", Json::String(display_round_trip)),
    ])
}

/// Convert an `oklch()` color to hex, flagging gamut clipping.
pub fn oklch_to_hex(input: &str) -> Json {
    let trimmed = input.trim_matches(is_ws);
    let is_oklch = trimmed.len() > 6
        && trimmed
            .get(..6)
            .is_some_and(|p| p.eq_ignore_ascii_case("oklch("));
    match parse_color_full(trimmed).filter(|_| is_oklch) {
        Some((rgb, clipped)) => Json::obj(vec![
            ("input", Json::String(input.into())),
            ("valid", Json::Bool(true)),
            ("hex", Json::String(to_hex(rgb))),
            ("clipped", Json::Bool(clipped)),
        ]),
        None => Json::obj(vec![
            ("input", Json::String(input.into())),
            ("valid", Json::Bool(false)),
            (
                "error",
                Json::String(format!(
                    "Invalid OKLCH color \"{}\": expected oklch(L% C H).",
                    input
                )),
            ),
        ]),
    }
}

// --- Entry point -----------------------------------------------------------------

/// Entry point for `execute_sample`.
pub fn armory(params: &Json) -> Json {
    let a = Args::new(params);
    let seed = a
        .get("seed")
        .and_then(Json::as_string)
        .cloned()
        .unwrap_or_else(|| DEFAULT_SEED.to_string());
    let timestamp = a
        .num("timestamp")
        .filter(|t| *t >= 0.0 && *t <= MAX_TIMESTAMP as f64)
        .map(|t| t.floor() as u64)
        .unwrap_or(DEFAULT_TIMESTAMP);
    let now = a.num("now").unwrap_or(timestamp as f64 / 1000.0);

    let ids = ids_section(&a, &seed, timestamp);
    let jwt = decode_jwt(a.str("jwt").unwrap_or(SAMPLE_JWT), now);
    let cookies = cookies_section(&a);
    let sample = sample_fields();
    let fields = a
        .get("form")
        .and_then(|f| f.get("fields"))
        .and_then(Json::as_array)
        .or_else(|| a.array("fields"))
        .or_else(|| sample.as_array());
    let form = fill_form(&seed, fields.map(Vec::as_slice).unwrap_or(&[]));
    let color = hex_to_oklch(
        a.get("hex")
            .and_then(Json::as_string)
            .map(String::as_str)
            .unwrap_or("#ff4f00"),
    );

    let mut out = Json::obj(vec![
        (
            "uuid",
            ids["uuidv7"]
                .as_array()
                .and_then(|l| l.first())
                .cloned()
                .unwrap_or(Json::Null),
        ),
        (
            "ulid",
            ids["ulid"]
                .as_array()
                .and_then(|l| l.first())
                .cloned()
                .unwrap_or(Json::Null),
        ),
        (
            "hexToOklch",
            color.get("oklch").cloned().unwrap_or(Json::Null),
        ),
        ("tools", Json::Number(4.0)),
        ("seed", Json::String(seed.clone())),
        ("offline", Json::Bool(true)),
        ("ids", ids),
        ("jwt", jwt),
        ("cookies", cookies),
        ("form", form),
        ("color", color),
    ]);
    if let Some(o) = a.get("oklch").and_then(Json::as_string) {
        out["oklchToHex"] = oklch_to_hex(o);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CapabilityHandler;

    fn run(src: &str) -> Json {
        armory(&Json::parse(src).unwrap())
    }

    #[test]
    fn reports_slot_identity() {
        let cap = DevTestArmory;
        assert_eq!(cap.id(), "m14");
        assert!(cap.target_files().iter().any(|f| f.contains("m14")));
    }

    #[test]
    fn sample_is_deterministic_and_complete() {
        let cap = DevTestArmory;
        let a = cap.execute_sample(&Json::Null);
        assert_eq!(a.to_string(), cap.execute_sample(&Json::Null).to_string());
        assert_eq!(a["tools"], Json::Number(4.0));
        assert_eq!(
            a["hexToOklch"],
            Json::String("oklch(67% 0.222 37.4)".into())
        );
        assert!(a["uuid"]
            .as_string()
            .unwrap()
            .starts_with("0193a2b3-4c5d-7"));
        assert_eq!(
            a["ids"]["iso"],
            Json::String("2024-12-07T19:57:59.773Z".into())
        );
        assert_eq!(a["jwt"]["status"], Json::String("active".into()));
    }

    #[test]
    fn uuidv7_format_and_monotonicity() {
        let out = run(r#"{"count":5}"#);
        let ids: Vec<String> = out["ids"]["uuidv7"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_string().unwrap().clone())
            .collect();
        assert_eq!(ids.len(), 5);
        for id in &ids {
            let b = id.as_bytes();
            assert_eq!(id.len(), 36);
            assert_eq!(b[14], b'7', "version nibble: {id}");
            assert!(matches!(b[19], b'8' | b'9' | b'a' | b'b'), "variant: {id}");
        }
        let mut sorted = ids.clone();
        sorted.sort();
        assert_eq!(sorted, ids, "same-millisecond ids sort in creation order");
    }

    #[test]
    fn ulid_format_and_monotonicity() {
        let out = run(r#"{"timestamps":[1000, 1000, 999, 2000]}"#);
        let ids: Vec<String> = out["ids"]["ulid"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_string().unwrap().clone())
            .collect();
        for id in &ids {
            assert_eq!(id.len(), 26);
            assert!(id.bytes().all(|c| CROCKFORD.contains(&c)), "{id}");
        }
        assert!(ids.windows(2).all(|w| w[0] < w[1]), "{ids:?}");
        assert_eq!(&ids[0][..10], "00000000Z8");
        assert_eq!(out["ids"]["skewCorrections"], Json::Number(1.0));
        assert_eq!(ulid_string(0, &[0xff; 10]), "0000000000ZZZZZZZZZZZZZZZZ");
    }

    #[test]
    fn rng_and_dates_are_stable() {
        let mut r = Rng::from_seed("oxidefox");
        let first = r.next_u32();
        assert_eq!(Rng::from_seed("oxidefox").next_u32(), first);
        assert_ne!(Rng::from_seed("oxidefoy").next_u32(), first);
        assert_eq!(iso_ms(0.0).unwrap(), "1970-01-01T00:00:00.000Z");
        assert_eq!(
            iso_ms(951_782_400_000.0).unwrap(),
            "2000-02-29T00:00:00.000Z"
        );
        assert_eq!(iso_ms(-1.0).unwrap(), "1969-12-31T23:59:59.999Z");
        assert_eq!(iso_ms(1e20), None);
    }

    #[test]
    fn jwt_decoding_and_malformed_tokens() {
        let ok = decode_jwt(&format!("Bearer {}", SAMPLE_JWT), 1_733_601_479.773);
        assert_eq!(ok["valid"], Json::Bool(true));
        assert_eq!(ok["verified"], Json::Bool(false));
        assert_eq!(ok["payload"]["sub"], Json::String("user_42".into()));
        assert_eq!(ok["signatureBytes"], Json::Number(32.0));
        assert_eq!(
            ok["expiresAt"],
            Json::String("2024-12-07T20:33:20.000Z".into())
        );
        assert_eq!(ok["expiresIn"], Json::Number(2120.0));
        let expired = decode_jwt(SAMPLE_JWT, 1_733_603_600.0);
        assert_eq!(expired["status"], Json::String("expired".into()));
        for (token, msg) in [
            ("abc", "found 1"),
            ("a.b.c.d", "found 4"),
            ("!!.e30.", "Header is not valid base64url."),
            ("WzFd.e30.", "Header is not a JSON object."),
            ("e30.gA.", "Payload is not valid UTF-8."),
            ("e30.e30.*", "Signature is not valid base64url."),
        ] {
            let out = decode_jwt(token, 0.0);
            assert_eq!(out["valid"], Json::Bool(false), "{token}");
            assert!(
                out["error"].as_string().unwrap().contains(msg),
                "{token}: {out}"
            );
        }
        let unsigned = decode_jwt("eyJhbGciOiJub25lIn0.e30.", 0.0);
        assert_eq!(unsigned["status"], Json::String("no-expiry".into()));
        assert_eq!(unsigned["warnings"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn cookies_parse_leniently_with_anomalies() {
        let out = run("{}");
        let c = &out["cookies"];
        let cookies = c["cookies"].as_array().unwrap();
        assert_eq!(cookies.len(), 6);
        assert_eq!(cookies[1]["sensitive"], Json::Bool(true));
        assert_eq!(cookies[4]["decoded"], Json::String("fr-GP".into()));
        let anomalies = c["anomalies"].as_array().unwrap();
        assert!(anomalies.iter().any(|a| a
            .as_string()
            .unwrap()
            .contains("Duplicate cookie \"theme\"")));
        assert!(anomalies
            .iter()
            .any(|a| a.as_string().unwrap().contains("\"flag\" has no '='")));
        let set = c["setCookies"].as_array().unwrap();
        assert_eq!(set[0]["anomalies"].as_array().unwrap().len(), 0);
        assert_eq!(
            set[1]["attributes"]["domain"],
            Json::String("example.com".into())
        );
        assert_eq!(set[1]["attributes"]["maxAge"], Json::Number(3600.0));
        let a1: Vec<&String> = set[1]["anomalies"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| a.as_string().unwrap())
            .collect();
        assert!(a1.iter().any(|a| a.contains("Unknown attribute \"Foo\"")));
        assert!(a1
            .iter()
            .any(|a| a.contains("SameSite=None requires Secure")));
        assert_eq!(percent_decode("%E2%82%AC"), Some("€".into()));
        assert_eq!(percent_decode("%FF"), None);
        assert_eq!(percent_decode("100%"), None);
    }

    #[test]
    fn form_fill_is_deterministic_and_field_independent() {
        let out = run("{}");
        let form = &out["form"];
        assert_eq!(form["filled"], Json::Number(8.0));
        assert_eq!(form["skipped"], Json::Number(1.0));
        let fields = form["fields"].as_array().unwrap();
        let by_name = |n: &str| {
            fields
                .iter()
                .find(|f| f["name"] == Json::String(n.into()))
                .unwrap()["value"]
                .clone()
        };
        assert!(by_name("email")
            .as_string()
            .unwrap()
            .ends_with("@example.test"));
        assert_eq!(by_name("terms"), Json::Bool(true));
        assert!(by_name("bio").as_string().unwrap().chars().count() <= 40);
        let seats = by_name("seats").as_number().unwrap();
        assert!((1.0..=50.0).contains(&seats));
        let solo = run(r#"{"fields":[{"name":"email","type":"email"}]}"#);
        assert_eq!(
            solo["form"]["fields"].as_array().unwrap()[0]["value"],
            by_name("email")
        );
        let other = run(r#"{"seed":"x","fields":[{"name":"email","type":"email"}]}"#);
        assert_ne!(
            other["form"]["fields"].as_array().unwrap()[0]["value"],
            by_name("email")
        );
        let empty = run(r#"{"fields":[]}"#);
        assert_eq!(empty["form"]["filled"], Json::Number(0.0));
    }

    #[test]
    fn field_kinds_are_inferred() {
        assert_eq!(field_kind("text", "given-name First name"), "firstName");
        assert_eq!(field_kind("text", "billing_zip"), "postalCode");
        assert_eq!(field_kind("text", "Date of birth"), "date");
        assert_eq!(field_kind("TEXTAREA", ""), "paragraph");
        assert_eq!(field_kind("submit", "name"), "skip");
        assert_eq!(field_kind("search", "query"), "text");
        assert_eq!(field_kind("text", "OpenAI API key"), "apiKey");
        assert_eq!(field_kind("text", "access_token"), "apiKey");
        assert_eq!(field_kind("password", "client secret"), "password");
    }

    #[test]
    fn api_key_fields_get_obvious_placeholders() {
        let field = Json::Null;
        for seed in ["a", "b", "c"] {
            let v = fill_value("apiKey", &field, &mut Rng::from_seed(seed));
            let v = v.as_string().unwrap().to_string();
            assert!(v.starts_with("EXAMPLE-NOT-A-REAL-KEY-"), "{v}");
            assert_eq!(v.len(), "EXAMPLE-NOT-A-REAL-KEY-".len() + 4);
        }
    }

    #[test]
    fn hex_oklch_roundtrip_and_validation() {
        let mut rng = Rng::from_seed("roundtrip");
        for i in 0..20000 {
            let hex = if i % 3 == 0 {
                format!("#{:08x}", rng.next_u32())
            } else {
                format!("#{:06x}", rng.next_u32() & 0xff_ffff)
            };
            let out = hex_to_oklch(&hex);
            let expect = to_hex(parse_color(&hex).unwrap());
            assert_eq!(out["roundTrip"], Json::String(expect), "{hex}");
            assert_eq!(out["lossless"], Json::Bool(true), "{hex}");
        }
        for hex in [
            "#ff4f00", "#09090b", "#10b981", "#663399", "#ffffff", "#000000",
        ] {
            let out = hex_to_oklch(hex);
            assert_eq!(out["valid"], Json::Bool(true));
            let back = oklch_to_hex(out["oklch"].as_string().unwrap());
            assert_eq!(back["hex"], out["displayRoundTrip"]);
        }
        assert_eq!(hex_to_oklch("FFF")["hex"], Json::String("#ffffff".into()));
        for bad in ["#ggg", "#12345", "", "red"] {
            let out = hex_to_oklch(bad);
            assert_eq!(out["valid"], Json::Bool(false));
            assert!(out["error"]
                .as_string()
                .unwrap()
                .starts_with("Invalid hex color"));
        }
        assert_eq!(
            oklch_to_hex("oklch(70% 0.4 150)")["clipped"],
            Json::Bool(true)
        );
        assert_eq!(oklch_to_hex("#fff")["valid"], Json::Bool(false));
    }
}
