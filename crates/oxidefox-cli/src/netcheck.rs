//! Network diagnosis: can this PC reach what OxideFox needs?
//!
//! Each target is resolved with the system resolver and reached with a TCP
//! connection on port 443 (no request is sent, nothing is downloaded), each
//! step bounded by [`TIMEOUT`]. The result tells apart "offline", "names do
//! not resolve" and "this one server is blocked" (a company network or a VPN
//! that blocks Quad9 makes encrypted DNS fall back or fail).

use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::time::{Duration, Instant};

use oxidefox_protocol::json::Json;

/// Longest wait for one connection.
pub const TIMEOUT: Duration = Duration::from_secs(3);

/// What is checked: `(host, what it is for)`.
pub const TARGETS: &[(&str, &str)] = &[
    ("dns.quad9.net", "encrypted DNS (doh: quad9)"),
    ("addons.mozilla.org", "uBlock Origin install and updates"),
    ("api.github.com", "OxideFox update check"),
];

/// The outcome for one host.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// Reached, in milliseconds.
    Reached(u64),
    /// The name did not resolve.
    NoName,
    /// Resolved, but no connection.
    Blocked,
}

/// Resolve and connect to `host:443`.
pub fn probe(host: &str) -> Outcome {
    let addrs: Vec<SocketAddr> = match (host, 443).to_socket_addrs() {
        Ok(a) => a.collect(),
        Err(_) => return Outcome::NoName,
    };
    if addrs.is_empty() {
        return Outcome::NoName;
    }
    let start = Instant::now();
    for addr in addrs.iter().take(2) {
        if TcpStream::connect_timeout(addr, TIMEOUT).is_ok() {
            return Outcome::Reached(start.elapsed().as_millis() as u64);
        }
    }
    Outcome::Blocked
}

/// One sentence about all the outcomes (in `TARGETS` order).
pub fn verdict(outcomes: &[Outcome]) -> String {
    let reached = outcomes
        .iter()
        .filter(|o| matches!(o, Outcome::Reached(_)))
        .count();
    if reached == outcomes.len() {
        return "every server OxideFox needs is reachable".into();
    }
    if outcomes.iter().all(|o| *o == Outcome::NoName) {
        return "no name resolves: this PC looks offline (or its DNS is down)".into();
    }
    if reached == 0 {
        return "names resolve but no server answers: a firewall, a proxy or a VPN blocks HTTPS"
            .into();
    }
    if outcomes
        .first()
        .map_or(false, |o| !matches!(o, Outcome::Reached(_)))
    {
        return "Quad9 is blocked on this network (common with company networks and some VPNs): \
                choose another resolver or `doh off` to use the network's own DNS"
            .into();
    }
    "some servers are blocked on this network: see the list".into()
}

/// Check every target (in parallel, so at most about [`TIMEOUT`] twice).
pub fn run() -> Vec<(&'static str, &'static str, Outcome)> {
    let handles: Vec<_> = TARGETS
        .iter()
        .map(|(host, why)| (*host, *why, std::thread::spawn(move || probe(host))))
        .collect();
    handles
        .into_iter()
        .map(|(host, why, h)| (host, why, h.join().unwrap_or(Outcome::Blocked)))
        .collect()
}

/// `browser.network.check` / `doctor --json` shape.
pub fn to_json(results: &[(&str, &str, Outcome)]) -> Json {
    let outcomes: Vec<Outcome> = results.iter().map(|(_, _, o)| o.clone()).collect();
    Json::obj(vec![
        (
            "ok",
            Json::Bool(outcomes.iter().all(|o| matches!(o, Outcome::Reached(_)))),
        ),
        ("verdict", Json::String(verdict(&outcomes))),
        (
            "targets",
            Json::Array(
                results
                    .iter()
                    .map(|(host, why, outcome)| {
                        let (state, ms) = match outcome {
                            Outcome::Reached(ms) => ("reached", Json::Number(*ms as f64)),
                            Outcome::NoName => ("no-name", Json::Null),
                            Outcome::Blocked => ("blocked", Json::Null),
                        };
                        Json::obj(vec![
                            ("host", Json::String(host.to_string())),
                            ("for", Json::String(why.to_string())),
                            ("state", Json::String(state.into())),
                            ("ms", ms),
                        ])
                    })
                    .collect(),
            ),
        ),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    use Outcome::*;

    #[test]
    fn the_verdict_tells_offline_from_a_blocked_resolver() {
        assert!(verdict(&[Reached(5), Reached(9), Reached(3)]).starts_with("every server"));
        assert!(verdict(&[NoName, NoName, NoName]).contains("offline"));
        assert!(verdict(&[Blocked, Blocked, NoName]).contains("firewall"));
        assert!(verdict(&[Blocked, Reached(9), Reached(3)]).contains("Quad9 is blocked"));
        assert!(verdict(&[Reached(1), Blocked, Reached(3)]).contains("some servers"));
        let json = to_json(&[
            ("dns.quad9.net", "dns", Blocked),
            ("a.example", "x", Reached(12)),
        ]);
        assert_eq!(json["ok"], Json::Bool(false));
        assert!(json.to_string().contains(r#""state":"blocked""#));
        assert!(json.to_string().contains(r#""ms":12"#));
    }

    #[test]
    fn an_invalid_name_does_not_resolve() {
        assert_eq!(probe("name.invalid"), NoName);
    }
}
