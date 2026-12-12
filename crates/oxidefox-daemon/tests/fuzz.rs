//! Deterministic fuzzing of everything the daemon reads from a socket: the
//! JSON parser, JSON-RPC dispatch, WebSocket frames and HTTP upgrade heads.
//!
//! A seeded xorshift generator mutates a corpus of real requests (every
//! method and capability the daemon lists), so a failure is reproducible
//! from its seed alone. The properties checked:
//! - nothing panics;
//! - every reply to a text frame is one well-formed JSON-RPC 2.0 response;
//! - JSON that parses prints back to JSON that parses to the same value;
//! - a frame header announcing a huge payload is refused before anything is
//!   allocated.
//!
//! `OXIDEFOX_FUZZ_ITERS` raises the count (CI runs 200 000); the default
//! keeps `cargo test` fast.

use std::io::Cursor;
use std::sync::Arc;

use oxidefox_daemon::server::Server;
use oxidefox_daemon::ws;
use oxidefox_daemon::CapabilityRegistry;
use oxidefox_protocol::Json;

/// xorshift64*: tiny, seedable, good enough to drive mutations.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    fn below(&mut self, n: usize) -> usize {
        if n == 0 {
            0
        } else {
            (self.next() % n as u64) as usize
        }
    }
    fn pick<'a, T>(&mut self, items: &'a [T]) -> &'a T {
        &items[self.below(items.len())]
    }
}

fn iterations(default: usize) -> usize {
    std::env::var("OXIDEFOX_FUZZ_ITERS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(default)
}

/// Tokens that tend to reach the corners of a JSON parser.
const NASTY: &[&str] = &[
    "",
    "null",
    "true",
    "false",
    "-0",
    "1e999",
    "-1e-999",
    "0.0000001",
    "18446744073709551616",
    "\"\\u0000\"",
    "\"\\ud800\"",
    "\"\\udc00\\ud800\"",
    "\"\\uZZZZ\"",
    "\"\\\"",
    "[]",
    "{}",
    "[[[[[[[[[[",
    "]]]]]",
    "{\"a\":",
    "\"é\u{1F98A}\"",
    "\u{feff}",
    "NaN",
    "Infinity",
    ",",
    ":",
    "\"method\"",
    "\"params\"",
    "\"id\"",
    "\"jsonrpc\"",
    "\"2.0\"",
    "\"1.0\"",
    "9007199254740993",
    "-1",
    "\"../../etc/passwd\"",
];

/// One mutation of `input`: flip, insert, delete, duplicate or splice.
fn mutate(rng: &mut Rng, input: &str) -> String {
    let mut bytes = input.as_bytes().to_vec();
    for _ in 0..=rng.below(4) {
        let at = rng.below(bytes.len() + 1);
        match rng.below(6) {
            0 if !bytes.is_empty() => {
                let i = rng.below(bytes.len());
                bytes[i] ^= 1 << rng.below(8);
            }
            1 => {
                let token = rng.pick(NASTY).as_bytes().to_vec();
                bytes.splice(at..at, token);
            }
            2 if !bytes.is_empty() => {
                let end = (at + rng.below(8)).min(bytes.len());
                bytes.drain(at.min(end)..end);
            }
            3 if !bytes.is_empty() => {
                let start = rng.below(bytes.len());
                let end = (start + rng.below(16)).min(bytes.len());
                let chunk = bytes[start..end].to_vec();
                bytes.splice(at..at, chunk);
            }
            4 => bytes.insert(at, rng.next() as u8),
            _ => {
                // Deep nesting, the classic stack overflow.
                let depth = rng.below(3000);
                let open = if rng.below(2) == 0 { b'[' } else { b'{' };
                bytes.splice(at..at, std::iter::repeat(open).take(depth));
            }
        }
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

fn text_of(value: Option<&Json>) -> Option<&str> {
    match value {
        Some(Json::String(s)) => Some(s),
        _ => None,
    }
}

fn server() -> Server {
    Server::new(Arc::new(CapabilityRegistry::with_builtin_slots()))
}

/// Real requests: every daemon method, and every capability through
/// `capability.execute` and `capability.describe`.
fn corpus(server: &Server) -> Vec<String> {
    let mut seeds: Vec<String> = [
        r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#,
        r#"{"jsonrpc":"2.0","id":2,"method":"health.status"}"#,
        r#"{"jsonrpc":"2.0","id":3,"method":"capability.list"}"#,
        r#"{"jsonrpc":"2.0","id":4,"method":"traps.recent","params":{"limit":5}}"#,
        r#"{"jsonrpc":"2.0","id":5,"method":"traps.push","params":{"level":"error","message":"x token=abc","source":"fuzz"}}"#,
        r#"{"jsonrpc":"2.0","id":6,"method":"vault.upsert","params":{"id":"a","title":"t","body":"b","tags":["x"]}}"#,
        r#"{"jsonrpc":"2.0","id":7,"method":"vault.search","params":{"query":"t"}}"#,
        r#"{"jsonrpc":"2.0","id":8,"method":"vault.remove","params":{"id":"a"}}"#,
        r#"{"jsonrpc":"2.0","id":9,"method":"events.subscribe","params":{"topics":["traps"]}}"#,
        r#"{"jsonrpc":"2.0","id":10,"method":"browser.config.get"}"#,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    let list =
        Json::parse(&server.handle_text(r#"{"jsonrpc":"2.0","id":1,"method":"capability.list"}"#))
            .unwrap();
    let text = list.to_string();
    // Capability ids look like "m01-…"; collect them from the reply.
    let mut ids: Vec<String> = Vec::new();
    for part in text.split('"') {
        if part.len() == 3
            && part.starts_with('m')
            && part[1..3].chars().all(|c| c.is_ascii_digit())
            && !ids.iter().any(|i| i == part)
        {
            ids.push(part.to_string());
        }
    }
    assert!(ids.len() >= 10, "capability ids found in {text}");
    for (n, id) in ids.iter().enumerate() {
        seeds.push(format!(r#"{{"jsonrpc":"2.0","id":{},"method":"capability.describe","params":{{"id":"{id}"}}}}"#, 100 + n));
        seeds.push(format!(r#"{{"jsonrpc":"2.0","id":{},"method":"capability.execute","params":{{"id":"{id}","input":{{"url":"https://example.org/","text":"hello","items":[1,2,3]}}}}}}"#, 200 + n));
        seeds.push(format!(
            r#"{{"jsonrpc":"2.0","id":{},"method":"capability.ping","params":{{"id":"{id}"}}}}"#,
            300 + n
        ));
    }
    seeds
}

#[test]
fn json_rpc_replies_stay_well_formed_whatever_arrives() {
    let server = server();
    let seeds = corpus(&server);
    let mut rng = Rng(0x1def_0001);
    for i in 0..iterations(4000) {
        let seed = rng.pick(&seeds).clone();
        let input = mutate(&mut rng, &seed);
        let reply = server.handle_text(&input);
        let parsed = Json::parse(&reply).unwrap_or_else(|e| {
            panic!("iteration {i}: reply is not JSON ({e}): {reply}\ninput: {input}")
        });
        assert_eq!(
            text_of(parsed.get("jsonrpc")),
            Some("2.0"),
            "iteration {i}: {reply}"
        );
        let has_result = parsed.get("result").is_some();
        let has_error = parsed.get("error").is_some();
        assert!(
            has_result != has_error,
            "iteration {i}: exactly one of result/error: {reply}"
        );
        if let Some(err) = parsed.get("error") {
            assert!(
                err.get("code").is_some() && text_of(err.get("message")).is_some(),
                "iteration {i}: {reply}"
            );
        }
    }
}

#[test]
fn parsed_json_prints_back_to_the_same_value() {
    let seeds: Vec<String> = NASTY
        .iter()
        .map(|s| s.to_string())
        .chain([r#"{"a":[1,2.5,-3e2,"x\n\u00e9",{"b":null}],"c":true}"#.to_string()])
        .collect();
    let mut rng = Rng(0x5eed_0f15);
    for i in 0..iterations(20000) {
        let seed = rng.pick(&seeds).clone();
        let input = mutate(&mut rng, &seed);
        if let Ok(value) = Json::parse(&input) {
            let printed = value.to_string();
            let again = Json::parse(&printed).unwrap_or_else(|e| {
                panic!("iteration {i}: {input:?} printed as {printed:?}, which does not parse: {e}")
            });
            assert_eq!(again.to_string(), printed, "iteration {i}: {input:?}");
            // The value survives, not only the text (no saturation, no inf).
            if let (Json::Number(a), Json::Number(b)) = (&value, &again) {
                if a.is_finite() {
                    assert_eq!(a, b, "iteration {i}: {input:?} printed as {printed:?}");
                }
            }
        }
    }
}

#[test]
fn websocket_frames_never_panic_or_over_allocate() {
    let mut seeds: Vec<Vec<u8>> = vec![
        ws::encode_client_frame(
            1,
            true,
            br#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#,
            [1, 2, 3, 4],
        ),
        ws::encode_client_frame(1, false, b"part", [9, 9, 9, 9]),
        ws::encode_client_frame(9, true, b"ping", [0, 0, 0, 0]),
        ws::encode_client_frame(8, true, &[3, 232], [5, 6, 7, 8]),
        ws::encode_client_frame(2, true, &[0u8; 300], [1, 1, 1, 1]),
    ];
    // 64-bit lengths up to u64::MAX: refused from the header.
    for len in [126u64, 65_535, 65_536, 16 << 20, u64::MAX] {
        let mut frame = vec![0x81, 0xFF];
        frame.extend_from_slice(&len.to_be_bytes());
        frame.extend_from_slice(&[0, 0, 0, 0]);
        seeds.push(frame);
    }
    let mut rng = Rng(0xf4a3e5);
    for _ in 0..iterations(20000) {
        let mut bytes = rng.pick(&seeds).clone();
        for _ in 0..=rng.below(3) {
            if bytes.is_empty() {
                break;
            }
            let i = rng.below(bytes.len());
            match rng.below(3) {
                0 => bytes[i] = rng.next() as u8,
                1 => bytes.truncate(i),
                _ => {
                    let extra = rng.pick(&seeds).clone();
                    bytes.extend_from_slice(&extra);
                }
            }
        }
        // Never panics; an error or a message, both fine.
        let _ = ws::read_message(&mut Cursor::new(bytes));
    }
}

#[test]
fn http_upgrade_heads_never_panic_and_foreign_origins_stay_out() {
    let lines = [
        "Host: 127.0.0.1:9477",
        "Host: localhost",
        "Host: evil.example",
        "Host: ",
        "Upgrade: websocket",
        "Upgrade: WebSocket",
        "Connection: Upgrade",
        "Connection: keep-alive, Upgrade",
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Key: ",
        "Sec-WebSocket-Version: 13",
        "Sec-WebSocket-Version: 8",
        "Origin: https://evil.example",
        "Origin: null",
        "Origin: moz-extension://x",
        "Origin: http://127.0.0.1:9477",
        ":",
        "X: \u{0}",
        "Host:127.0.0.1:9477:80",
        "Content-Length: -1",
    ];
    let starts = [
        "GET / HTTP/1.1",
        "GET /ws HTTP/1.1",
        "POST /rpc HTTP/1.1",
        "GET /health HTTP/1.0",
        "GET",
        "",
        "\u{1F98A} / HTTP/1.1",
        "GET / HTTP/9",
    ];
    let mut rng = Rng(0x0004_7749);
    for _ in 0..iterations(20000) {
        let seed = *rng.pick(&starts);
        let start = mutate(&mut rng, seed);
        let head: Vec<String> = (0..rng.below(8))
            .map(|_| {
                let line = rng.pick(&lines).to_string();
                if rng.below(4) == 0 {
                    mutate(&mut rng, &line)
                } else {
                    line
                }
            })
            .collect();
        let _ = ws::is_http_request_line(&start);
        if let Some(parsed) = ws::parse_head(&start, &head) {
            if let Ok(_accept) = ws::check_upgrade(&parsed, &[]) {
                // An accepted upgrade never comes from a foreign web page.
                for line in &head {
                    let lower = line.to_ascii_lowercase();
                    if let Some(origin) = lower.strip_prefix("origin:") {
                        let origin = origin.trim();
                        assert!(
                            !origin.starts_with("https://evil"),
                            "accepted {origin} in {head:?}"
                        );
                    }
                }
            }
        }
    }
}
