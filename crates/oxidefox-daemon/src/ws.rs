//! A minimal, std-only WebSocket (RFC 6455) server transport.
//!
//! Browser extensions cannot open raw TCP sockets, so the daemon also accepts
//! WebSocket upgrades on its JSON-RPC port. Each text message carries one
//! JSON-RPC request; each response is sent back as one text message.
//!
//! Only what the daemon needs is implemented: the opening handshake
//! (SHA-1 + base64 by hand, no dependencies), masked client frames,
//! fragmentation, ping/pong, and close. Binary messages are refused.
//!
//! Security: the daemon executes capabilities for whoever connects, so
//! [`check_upgrade`] only accepts loopback `Host` headers (DNS-rebinding
//! guard) and refuses `Origin`s that belong to ordinary websites. Extension
//! origins (`moz-extension://`, `chrome-extension://`) and clients that send
//! no `Origin` (CLI tools, agents) are allowed.

use std::io::{self, Read};

/// The GUID appended to `Sec-WebSocket-Key` (RFC 6455 §1.3).
const WS_GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/// Largest accepted message (after reassembly), in bytes.
pub const MAX_MESSAGE: usize = 16 * 1024 * 1024;

/// SHA-1 digest of `data` (FIPS 180-1). Used only for the handshake.
pub fn sha1(data: &[u8]) -> [u8; 20] {
    let mut h: [u32; 5] = [
        0x6745_2301,
        0xEFCD_AB89,
        0x98BA_DCFE,
        0x1032_5476,
        0xC3D2_E1F0,
    ];
    let mut msg = data.to_vec();
    let bit_len = (data.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 80];
        for (i, word) in chunk.chunks(4).enumerate() {
            w[i] = u32::from_be_bytes([word[0], word[1], word[2], word[3]]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let (mut a, mut b, mut c, mut d, mut e) = (h[0], h[1], h[2], h[3], h[4]);
        for (i, wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | (!b & d), 0x5A82_7999),
                20..=39 => (b ^ c ^ d, 0x6ED9_EBA1),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1B_BCDC),
                _ => (b ^ c ^ d, 0xCA62_C1D6),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(*wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
    }
    let mut out = [0u8; 20];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

/// Standard base64 (RFC 4648) with padding.
pub fn base64(data: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for chunk in data.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(ALPHABET[(n >> 18) as usize & 63] as char);
        out.push(ALPHABET[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 {
            ALPHABET[(n >> 6) as usize & 63] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            ALPHABET[n as usize & 63] as char
        } else {
            '='
        });
    }
    out
}

/// The `Sec-WebSocket-Accept` value for a client key.
pub fn accept_key(client_key: &str) -> String {
    base64(&sha1(
        format!("{}{}", client_key.trim(), WS_GUID).as_bytes(),
    ))
}

/// A parsed HTTP request head (request line + headers).
#[derive(Debug, Clone, PartialEq)]
pub struct RequestHead {
    pub method: String,
    pub path: String,
    /// Header names are lowercased; values are trimmed.
    pub headers: Vec<(String, String)>,
}

impl RequestHead {
    /// The first header named `name` (case-insensitive).
    pub fn header(&self, name: &str) -> Option<&str> {
        let lower = name.to_ascii_lowercase();
        self.headers
            .iter()
            .find(|(k, _)| *k == lower)
            .map(|(_, v)| v.as_str())
    }
}

/// Whether `line` looks like an HTTP/1.x request line (`GET / HTTP/1.1`).
pub fn is_http_request_line(line: &str) -> bool {
    let mut parts = line.trim_end().split(' ');
    let method = parts.next().unwrap_or("");
    let _path = parts.next();
    let version = parts.next().unwrap_or("");
    !method.is_empty()
        && method.bytes().all(|b| b.is_ascii_uppercase())
        && version.starts_with("HTTP/1.")
}

/// Headers that must appear at most once: two `Host` lines are a 400 in
/// HTTP/1.1 (RFC 9112 §3.2), and two `Origin`, `Content-Length` or
/// `Sec-WebSocket-Key` lines leave the guard and the reader disagreeing on
/// which one counts (the shape of request smuggling).
pub const SINGLE_HEADERS: [&str; 4] = ["host", "origin", "content-length", "sec-websocket-key"];

/// Parse a request line plus header lines (without the blank terminator).
/// A repeated [`SINGLE_HEADERS`] entry makes the whole request invalid.
pub fn parse_head(request_line: &str, header_lines: &[String]) -> Option<RequestHead> {
    let mut parts = request_line.trim_end().split(' ');
    let method = parts.next()?.to_string();
    let path = parts.next()?.to_string();
    let mut headers: Vec<(String, String)> = Vec::new();
    for line in header_lines {
        let (k, v) = line.split_once(':')?;
        let name = k.trim().to_ascii_lowercase();
        if SINGLE_HEADERS.contains(&name.as_str()) && headers.iter().any(|(n, _)| *n == name) {
            return None;
        }
        headers.push((name, v.trim().to_string()));
    }
    Some(RequestHead {
        method,
        path,
        headers,
    })
}

/// Whether a `Host` header names a loopback interface (any port).
pub fn is_loopback_host(host: &str) -> bool {
    let host = host.trim().to_ascii_lowercase();
    let name = if let Some(rest) = host.strip_prefix('[') {
        rest.split(']').next().unwrap_or("")
    } else {
        host.rsplit_once(':').map(|(h, _)| h).unwrap_or(&host)
    };
    name == "localhost"
        || name == "::1"
        || name.ends_with(".localhost")
        || (name.starts_with("127.")
            && name.split('.').count() == 4
            && name.split('.').all(|o| o.parse::<u8>().is_ok()))
}

/// Whether an `Origin` may talk to the daemon. Clients that send no `Origin`
/// (CLI tools, agents) and extension origins are allowed; everything else,
/// including the opaque `null` origin and any `http(s)` website, is refused
/// unless it is listed in `extra` (e.g. a local dashboard).
pub fn origin_allowed(origin: Option<&str>, extra: &[String]) -> bool {
    match origin {
        None => true,
        Some(o) => {
            let o = o.trim();
            o.starts_with("moz-extension://")
                || o.starts_with("chrome-extension://")
                || extra.iter().any(|e| e == o)
        }
    }
}

/// Why an upgrade was refused (mapped to an HTTP status).
#[derive(Debug, Clone, PartialEq)]
pub enum UpgradeError {
    /// Not a WebSocket upgrade request (400).
    NotWebSocket,
    /// `Host` is not loopback (421 Misdirected Request).
    BadHost,
    /// `Origin` is a website (403).
    ForbiddenOrigin,
}

/// Validate an upgrade request; returns the `Sec-WebSocket-Accept` value.
pub fn check_upgrade(head: &RequestHead, extra_origins: &[String]) -> Result<String, UpgradeError> {
    let upgrade = head.header("upgrade").unwrap_or("").to_ascii_lowercase();
    let connection = head.header("connection").unwrap_or("").to_ascii_lowercase();
    let key = head.header("sec-websocket-key");
    if head.method != "GET"
        || upgrade != "websocket"
        || !connection.split(',').any(|t| t.trim() == "upgrade")
        || key.is_none()
    {
        return Err(UpgradeError::NotWebSocket);
    }
    if !head.header("host").is_some_and(is_loopback_host) {
        return Err(UpgradeError::BadHost);
    }
    if !origin_allowed(head.header("origin"), extra_origins) {
        return Err(UpgradeError::ForbiddenOrigin);
    }
    Ok(accept_key(key.unwrap_or("")))
}

/// The `101 Switching Protocols` response.
pub fn handshake_response(accept: &str) -> String {
    format!(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n"
    )
}

/// A plain HTTP response with a body.
pub fn http_response(status: &str, content_type: &str, body: &str) -> String {
    format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n{body}",
        body.len()
    )
}

/// One decoded message.
#[derive(Debug, Clone, PartialEq)]
pub enum Message {
    Text(String),
    Binary(Vec<u8>),
    Ping(Vec<u8>),
    Pong(Vec<u8>),
    Close,
}

fn read_exact_vec<R: Read>(r: &mut R, n: usize) -> io::Result<Vec<u8>> {
    let mut buf = vec![0u8; n];
    r.read_exact(&mut buf)?;
    Ok(buf)
}

/// Read one frame: `(fin, opcode, payload)`. Client frames must be masked.
fn read_frame<R: Read>(r: &mut R) -> io::Result<(bool, u8, Vec<u8>)> {
    let mut head = [0u8; 2];
    r.read_exact(&mut head)?;
    let fin = head[0] & 0x80 != 0;
    if head[0] & 0x70 != 0 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "reserved bits set",
        ));
    }
    let opcode = head[0] & 0x0F;
    let masked = head[1] & 0x80 != 0;
    let mut len = (head[1] & 0x7F) as u64;
    if len == 126 {
        let b = read_exact_vec(r, 2)?;
        len = u16::from_be_bytes([b[0], b[1]]) as u64;
    } else if len == 127 {
        let b = read_exact_vec(r, 8)?;
        let mut a = [0u8; 8];
        a.copy_from_slice(&b);
        len = u64::from_be_bytes(a);
    }
    if !masked {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "client frame not masked",
        ));
    }
    if len > MAX_MESSAGE as u64 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "frame too large",
        ));
    }
    // RFC 6455 §5.5: control frames (close, ping, pong) carry at most 125
    // bytes and are never fragmented, so a 16 MB "ping" is refused before
    // its payload is read.
    if opcode >= 0x8 && (len > 125 || !fin) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "oversized or fragmented control frame",
        ));
    }
    let mask = read_exact_vec(r, 4)?;
    let mut payload = read_exact_vec(r, len as usize)?;
    for (i, byte) in payload.iter_mut().enumerate() {
        *byte ^= mask[i % 4];
    }
    Ok((fin, opcode, payload))
}

/// Errors that end a WebSocket with a close code (RFC 6455 §7.4.1).
const ERR_UTF8: &str = "invalid UTF-8";
const ERR_TOO_LARGE: &str = "message too large";

fn invalid(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

/// The close code to send before hanging up on a peer whose frames broke
/// the protocol: 1007 for text that is not UTF-8, 1009 for a message over
/// [`MAX_MESSAGE`], 1002 for anything else malformed. `None` for an I/O
/// failure (the peer left or timed out: nothing to say).
pub fn close_code(err: &io::Error) -> Option<u16> {
    if err.kind() != io::ErrorKind::InvalidData {
        return None;
    }
    Some(match err.to_string().as_str() {
        ERR_UTF8 => 1007,
        ERR_TOO_LARGE | "frame too large" => 1009,
        _ => 1002,
    })
}

/// RFC 6455 §7.4: the close codes a peer may send (1004–1006 and 1015 are
/// reserved for reports, never sent on the wire).
fn valid_close_code(code: u16) -> bool {
    matches!(code, 1000..=1003 | 1007..=1011 | 3000..=4999)
}

/// Reads messages from one connection, keeping a fragmented message in
/// progress across the control frames that may arrive between its
/// fragments (a ping in the middle of a long message is answered, and the
/// message still arrives whole).
#[derive(Default)]
pub struct MessageReader {
    buffer: Vec<u8>,
    kind: Option<u8>,
}

impl MessageReader {
    /// Read the next complete message, or a control frame.
    pub fn read<R: Read>(&mut self, r: &mut R) -> io::Result<Message> {
        loop {
            let (fin, opcode, payload) = read_frame(r)?;
            match opcode {
                0x8 => return close_message(&payload),
                0x9 => return Ok(Message::Ping(payload)),
                0xA => return Ok(Message::Pong(payload)),
                0x1 | 0x2 => {
                    if self.kind.is_some() {
                        return Err(invalid("interleaved message"));
                    }
                    self.kind = Some(opcode);
                    self.buffer = payload;
                }
                0x0 => {
                    if self.kind.is_none() {
                        return Err(invalid("orphan continuation"));
                    }
                    if self.buffer.len() + payload.len() > MAX_MESSAGE {
                        return Err(invalid(ERR_TOO_LARGE));
                    }
                    self.buffer.extend_from_slice(&payload);
                }
                _ => return Err(invalid("unknown opcode")),
            }
            if fin {
                let buffer = std::mem::take(&mut self.buffer);
                return match self.kind.take() {
                    Some(0x1) => String::from_utf8(buffer)
                        .map(Message::Text)
                        .map_err(|_| invalid(ERR_UTF8)),
                    _ => Ok(Message::Binary(buffer)),
                };
            }
        }
    }
}

/// A close frame: empty, or a valid code then a UTF-8 reason.
fn close_message(payload: &[u8]) -> io::Result<Message> {
    match payload {
        [] => Ok(Message::Close),
        [_] => Err(invalid("close frame with a 1-byte payload")),
        [a, b, reason @ ..] => {
            if !valid_close_code(u16::from_be_bytes([*a, *b])) {
                return Err(invalid("invalid close code"));
            }
            std::str::from_utf8(reason).map_err(|_| invalid(ERR_UTF8))?;
            Ok(Message::Close)
        }
    }
}

/// Read one complete message, reassembling fragments, on a connection that
/// has no message in progress (see [`MessageReader`] to keep one across
/// control frames).
pub fn read_message<R: Read>(r: &mut R) -> io::Result<Message> {
    MessageReader::default().read(r)
}

/// Encode one unmasked server frame.
pub fn encode_frame(opcode: u8, payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(payload.len() + 10);
    out.push(0x80 | (opcode & 0x0F));
    let len = payload.len();
    if len < 126 {
        out.push(len as u8);
    } else if len <= u16::MAX as usize {
        out.push(126);
        out.extend_from_slice(&(len as u16).to_be_bytes());
    } else {
        out.push(127);
        out.extend_from_slice(&(len as u64).to_be_bytes());
    }
    out.extend_from_slice(payload);
    out
}

/// Encode a masked client frame (used by tests and by Rust clients).
pub fn encode_client_frame(opcode: u8, fin: bool, payload: &[u8], mask: [u8; 4]) -> Vec<u8> {
    let mut out = Vec::with_capacity(payload.len() + 14);
    out.push(if fin { 0x80 } else { 0 } | (opcode & 0x0F));
    let len = payload.len();
    if len < 126 {
        out.push(0x80 | len as u8);
    } else if len <= u16::MAX as usize {
        out.push(0x80 | 126);
        out.extend_from_slice(&(len as u16).to_be_bytes());
    } else {
        out.push(0x80 | 127);
        out.extend_from_slice(&(len as u64).to_be_bytes());
    }
    out.extend_from_slice(&mask);
    out.extend(payload.iter().enumerate().map(|(i, b)| b ^ mask[i % 4]));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A masked client frame header (mask 0) for `len` payload bytes.
    #[test]
    fn repeated_host_or_origin_headers_invalidate_the_request() {
        let lines = |l: &[&str]| l.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let ok = parse_head(
            "GET / HTTP/1.1",
            &lines(&["Host: 127.0.0.1", "Origin: moz-extension://x"]),
        );
        assert!(ok.is_some());
        for dup in [
            ["Origin: moz-extension://x", "Origin: https://evil.example"],
            ["Host: 127.0.0.1", "host: evil.example"],
            ["Content-Length: 5", "Content-Length: 500"],
        ] {
            let mut all = vec!["Host: localhost"];
            if dup[0].starts_with("Host") {
                all.clear();
            }
            all.extend(dup);
            assert!(
                parse_head("GET / HTTP/1.1", &lines(&all)).is_none(),
                "{all:?}"
            );
        }
        // Other headers may repeat.
        assert!(parse_head(
            "GET / HTTP/1.1",
            &lines(&["Host: localhost", "Accept: a", "Accept: b"])
        )
        .is_some());
    }

    fn header(fin: bool, opcode: u8, len: u64) -> Vec<u8> {
        let mut out = vec![if fin { 0x80 } else { 0 } | opcode];
        if len < 126 {
            out.push(0x80 | len as u8);
        } else if len <= u16::MAX as u64 {
            out.push(0x80 | 126);
            out.extend_from_slice(&(len as u16).to_be_bytes());
        } else {
            out.push(0x80 | 127);
            out.extend_from_slice(&len.to_be_bytes());
        }
        out.extend_from_slice(&[0, 0, 0, 0]);
        out
    }

    #[test]
    fn oversized_frames_are_refused_before_their_payload_is_read() {
        // Only the header is there: a reader that trusted the length would
        // try to allocate and read 16 MB + 1 (or 2^63) and fail differently.
        for len in [MAX_MESSAGE as u64 + 1, u64::MAX >> 1] {
            let err = read_message(&mut &header(true, 0x2, len)[..]).unwrap_err();
            assert_eq!(err.to_string(), "frame too large", "{len}");
        }
        // Fragments that each fit but add up to more than the limit.
        let half = MAX_MESSAGE / 2 + 1;
        let mut stream = header(false, 0x2, half as u64);
        stream.extend(std::iter::repeat(0u8).take(half));
        stream.extend(header(true, 0x0, half as u64));
        stream.extend(std::iter::repeat(0u8).take(half));
        let err = read_message(&mut &stream[..]).unwrap_err();
        assert_eq!(err.to_string(), "message too large");
    }

    #[test]
    fn a_ping_between_fragments_keeps_the_message_in_progress() {
        // Autobahn 5.6-5.9: "Hel", ping, "lo" arrives as one "Hello".
        let mask = [9, 8, 7, 6];
        let mut wire = encode_client_frame(0x1, false, b"Hel", mask);
        wire.extend(encode_client_frame(0x9, true, b"p", mask));
        wire.extend(encode_client_frame(0x0, true, b"lo", mask));
        let mut input = &wire[..];
        let mut reader = MessageReader::default();
        assert!(matches!(reader.read(&mut input).unwrap(), Message::Ping(p) if p == b"p"));
        assert!(matches!(reader.read(&mut input).unwrap(), Message::Text(t) if t == "Hello"));
        // A character split across two fragments is whole once assembled.
        let mut wire = encode_client_frame(0x1, false, &[0xC3], mask);
        wire.extend(encode_client_frame(0x0, true, &[0xA9], mask));
        assert!(matches!(read_message(&mut &wire[..]).unwrap(), Message::Text(t) if t == "é"));
        // A continuation that would pass the limit is refused (1009).
        let mut reader = MessageReader {
            buffer: vec![0; MAX_MESSAGE],
            kind: Some(0x1),
        };
        let err = reader
            .read(&mut &encode_client_frame(0x0, true, b"x", mask)[..])
            .unwrap_err();
        assert_eq!(close_code(&err), Some(1009));
    }

    #[test]
    fn broken_frames_get_the_close_code_the_rfc_names() {
        let mask = [1, 2, 3, 4];
        let code = |wire: Vec<u8>| close_code(&read_message(&mut &wire[..]).unwrap_err());
        assert_eq!(
            code(encode_client_frame(0x1, true, &[0xFF], mask)),
            Some(1007)
        );
        assert_eq!(code(encode_client_frame(0x3, true, b"", mask)), Some(1002));
        assert_eq!(code(encode_client_frame(0x0, true, b"x", mask)), Some(1002));
        assert_eq!(code(header(true, 0x1, MAX_MESSAGE as u64 + 1)), Some(1009));
        // Close frames: empty, or a valid code and a UTF-8 reason.
        let close =
            |payload: &[u8]| read_message(&mut &encode_client_frame(0x8, true, payload, mask)[..]);
        assert!(matches!(close(b""), Ok(Message::Close)));
        assert!(matches!(
            close(&[0x03, 0xE8, b'o', b'k']),
            Ok(Message::Close)
        ));
        assert!(matches!(close(&3000u16.to_be_bytes()), Ok(Message::Close)));
        assert_eq!(close_code(&close(&[0x03]).unwrap_err()), Some(1002));
        for bad in [0u16, 999, 1004, 1005, 1006, 1012, 1015, 2999, 5000] {
            assert_eq!(
                close_code(&close(&bad.to_be_bytes()).unwrap_err()),
                Some(1002),
                "{bad}"
            );
        }
        assert_eq!(
            close_code(&close(&[0x03, 0xE8, 0xFF]).unwrap_err()),
            Some(1007)
        );
        // A peer that left: nothing to send.
        assert_eq!(
            close_code(&read_message(&mut &[0x81][..]).unwrap_err()),
            None
        );
    }

    #[test]
    fn control_frames_are_small_and_whole() {
        let mut ping = header(true, 0x9, 4);
        ping.extend_from_slice(b"ping");
        assert!(matches!(read_message(&mut &ping[..]), Ok(Message::Ping(p)) if p == b"ping"));
        let err = read_message(&mut &header(true, 0x9, 126)[..]).unwrap_err();
        assert_eq!(err.to_string(), "oversized or fragmented control frame");
        let err = read_message(&mut &header(false, 0x8, 0)[..]).unwrap_err();
        assert_eq!(err.to_string(), "oversized or fragmented control frame");
    }

    #[test]
    fn fuzz_frames_and_request_heads_never_panic() {
        let mut state: u64 = 0x0bad_f00d;
        let mut next = move || {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            state
        };
        for _ in 0..20000 {
            // Random frames, sometimes starting with a valid header byte.
            let len = (next() % 40) as usize;
            let mut bytes: Vec<u8> = (0..len).map(|_| next() as u8).collect();
            if !bytes.is_empty() && next() % 2 == 0 {
                bytes[0] = [0x81, 0x82, 0x88, 0x89, 0x8A, 0x01, 0x80][(next() % 7) as usize];
            }
            let _ = read_message(&mut &bytes[..]);
            // Random request lines and headers.
            let words = [
                "GET",
                "/",
                "HTTP/1.1",
                "Host:",
                "Upgrade:",
                "websocket",
                "\u{0}",
                "é",
                ":",
                " ",
                "Origin:",
                "moz-extension://x",
            ];
            let line: String = (0..next() % 6)
                .map(|_| words[(next() % words.len() as u64) as usize])
                .collect::<Vec<_>>()
                .join(" ");
            let headers: Vec<String> = (0..next() % 4)
                .map(|_| {
                    (0..next() % 4)
                        .map(|_| words[(next() % words.len() as u64) as usize])
                        .collect::<Vec<_>>()
                        .join("")
                })
                .collect();
            let _ = is_http_request_line(&line);
            if let Some(head) = parse_head(&line, &headers) {
                let _ = check_upgrade(&head, &[]);
            }
        }
    }

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn sha1_known_vectors() {
        assert_eq!(hex(&sha1(b"")), "da39a3ee5e6b4b0d3255bfef95601890afd80709");
        assert_eq!(
            hex(&sha1(b"abc")),
            "a9993e364706816aba3e25717850c26c9cd0d89d"
        );
        assert_eq!(
            hex(&sha1(
                b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"
            )),
            "84983e441c3bd26ebaae4aa1f95129e5e54670f1"
        );
        let million = vec![b'a'; 1_000_000];
        assert_eq!(
            hex(&sha1(&million)),
            "34aa973cd4c4daa4f61eeb2bdbad27316534016f"
        );
    }

    #[test]
    fn base64_known_vectors() {
        for (input, expected) in [
            ("", ""),
            ("f", "Zg=="),
            ("fo", "Zm8="),
            ("foo", "Zm9v"),
            ("foob", "Zm9vYg=="),
            ("fooba", "Zm9vYmE="),
            ("foobar", "Zm9vYmFy"),
        ] {
            assert_eq!(base64(input.as_bytes()), expected);
        }
    }

    #[test]
    fn rfc6455_handshake_example() {
        assert_eq!(
            accept_key("dGhlIHNhbXBsZSBub25jZQ=="),
            "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="
        );
    }

    fn head(headers: &[(&str, &str)]) -> RequestHead {
        let lines: Vec<String> = headers.iter().map(|(k, v)| format!("{k}: {v}")).collect();
        parse_head("GET / HTTP/1.1", &lines).unwrap()
    }

    fn upgrade_with(extra: &[(&str, &str)]) -> Vec<(&'static str, String)> {
        let mut h: Vec<(&'static str, String)> = vec![
            ("Host", "127.0.0.1:9477".into()),
            ("Upgrade", "websocket".into()),
            ("Connection", "keep-alive, Upgrade".into()),
            ("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ==".into()),
            ("Sec-WebSocket-Version", "13".into()),
        ];
        for (k, v) in extra {
            if let Some(slot) = h.iter_mut().find(|(name, _)| name.eq_ignore_ascii_case(k)) {
                slot.1 = v.to_string();
            } else {
                let name: &'static str = Box::leak(k.to_string().into_boxed_str());
                h.push((name, v.to_string()));
            }
        }
        h
    }

    fn check(extra: &[(&str, &str)]) -> Result<String, UpgradeError> {
        let pairs = upgrade_with(extra);
        let refs: Vec<(&str, &str)> = pairs.iter().map(|(k, v)| (*k, v.as_str())).collect();
        check_upgrade(&head(&refs), &[])
    }

    #[test]
    fn upgrade_accepts_extensions_and_originless_clients() {
        assert_eq!(check(&[]).unwrap(), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
        assert!(check(&[("Origin", "moz-extension://4b2e-uuid")]).is_ok());
        assert!(check(&[("Origin", "chrome-extension://abc")]).is_ok());
        assert!(check(&[("Host", "localhost:9477")]).is_ok());
        assert!(check(&[("Host", "[::1]:9477")]).is_ok());
    }

    #[test]
    fn upgrade_refuses_websites_and_rebinding() {
        assert_eq!(
            check(&[("Origin", "https://evil.example")]),
            Err(UpgradeError::ForbiddenOrigin)
        );
        assert_eq!(
            check(&[("Origin", "null")]),
            Err(UpgradeError::ForbiddenOrigin)
        );
        assert_eq!(
            check(&[("Origin", "http://localhost:3000")]),
            Err(UpgradeError::ForbiddenOrigin)
        );
        assert_eq!(
            check(&[("Host", "evil.example:9477")]),
            Err(UpgradeError::BadHost)
        );
        assert_eq!(
            check(&[("Host", "127.0.0.1.evil.example")]),
            Err(UpgradeError::BadHost)
        );
        assert_eq!(
            check(&[("Upgrade", "h2c")]),
            Err(UpgradeError::NotWebSocket)
        );
    }

    #[test]
    fn extra_origins_are_opt_in() {
        let pairs = upgrade_with(&[("Origin", "http://localhost:8000")]);
        let refs: Vec<(&str, &str)> = pairs.iter().map(|(k, v)| (*k, v.as_str())).collect();
        let h = head(&refs);
        assert!(check_upgrade(&h, &["http://localhost:8000".to_string()]).is_ok());
        assert!(check_upgrade(&h, &[]).is_err());
    }

    #[test]
    fn http_request_line_detection() {
        assert!(is_http_request_line("GET / HTTP/1.1"));
        assert!(is_http_request_line("POST /x HTTP/1.0\r\n"));
        assert!(!is_http_request_line(
            r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#
        ));
        assert!(!is_http_request_line("get / HTTP/1.1"));
    }

    #[test]
    fn frames_round_trip_with_fragmentation_and_control() {
        let mut wire = Vec::new();
        wire.extend(encode_client_frame(0x1, false, b"{\"a\":", [1, 2, 3, 4]));
        wire.extend(encode_client_frame(0x9, true, b"hi", [9, 9, 9, 9]));
        wire.extend(encode_client_frame(0x0, true, b"1}", [5, 6, 7, 8]));
        let big = "x".repeat(70_000);
        wire.extend(encode_client_frame(
            0x1,
            true,
            big.as_bytes(),
            [0xAA, 0xBB, 0xCC, 0xDD],
        ));
        wire.extend(encode_client_frame(0x8, true, b"", [0, 0, 0, 0]));
        let mut r = &wire[..];
        // The ping interleaved between fragments is surfaced first; the
        // fragment buffer restarts with the continuation (we reject it).
        assert!(matches!(read_message(&mut r), Ok(Message::Ping(p)) if p == b"hi"));
        assert!(read_message(&mut r).is_err());

        let mut wire = Vec::new();
        wire.extend(encode_client_frame(0x1, false, b"{\"a\":", [1, 2, 3, 4]));
        wire.extend(encode_client_frame(0x0, true, b"1}", [5, 6, 7, 8]));
        wire.extend(encode_client_frame(
            0x1,
            true,
            big.as_bytes(),
            [0xAA, 0xBB, 0xCC, 0xDD],
        ));
        wire.extend(encode_client_frame(0x8, true, b"", [0, 0, 0, 0]));
        let mut r = &wire[..];
        assert_eq!(
            read_message(&mut r).unwrap(),
            Message::Text("{\"a\":1}".into())
        );
        assert_eq!(read_message(&mut r).unwrap(), Message::Text(big));
        assert_eq!(read_message(&mut r).unwrap(), Message::Close);
    }

    #[test]
    fn unmasked_client_frames_are_refused() {
        let frame = encode_frame(0x1, b"hello");
        assert!(read_message(&mut &frame[..]).is_err());
    }

    #[test]
    fn server_frame_lengths() {
        assert_eq!(encode_frame(0x1, &[0; 125])[1], 125);
        assert_eq!(&encode_frame(0x1, &[0; 126])[1..4], &[126, 0, 126]);
        assert_eq!(encode_frame(0x1, &[0; 70_000])[1], 127);
    }
}
