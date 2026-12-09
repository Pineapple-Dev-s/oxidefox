//! # API sandbox: one HTTP request, outside the browser
//!
//! `browser.http.send` sends a request built in the HUD's API sandbox page
//! through the system `curl` (no TLS code in OxideFox, zero dependencies):
//!
//! - **Isolated from the browser:** no cookies, no logged-in session, no
//!   cache; only what the user typed is sent. The browser's own pages could
//!   not do this anyway: their content security policy allows a few hosts.
//! - **Nothing on a command line:** the address and the headers (a token,
//!   often) reach `curl` on its standard input as a config file, so other
//!   users' process lists never show them; the body goes through a file
//!   readable by the user alone, removed right after.
//! - **Bounded:** `http` and `https` only (redirects too), at most 50 header
//!   lines without line breaks, a 1 MiB body, 2 MiB of answer kept, a time
//!   limit. Nothing is stored or logged.

use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::{SystemTime, UNIX_EPOCH};

use oxidefox_protocol::json::Json;

/// Methods the sandbox sends.
pub const METHODS: &[&str] = &["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
/// Header lines in one request, at most.
pub const MAX_HEADERS: usize = 50;
/// Request body, at most.
pub const MAX_BODY: usize = 1 << 20;
/// Answer body kept (the rest is counted, not returned).
pub const MAX_ANSWER: usize = 2 << 20;
/// Address length, at most.
pub const MAX_URL: usize = 8192;
/// Time limit when none is given, and the longest allowed (ms).
pub const DEFAULT_TIMEOUT_MS: u64 = 30_000;
pub const MAX_TIMEOUT_MS: u64 = 120_000;

/// A checked request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Request {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: String,
    pub follow: bool,
    pub timeout_ms: u64,
}

fn token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || "!#$%&'*+-.^_`|~".contains(c)
}

/// The request in `params`, or why it is refused.
pub fn request_from_params(params: &Json) -> Result<Request, String> {
    let text = |key: &str| match params.get(key) {
        None | Some(Json::Null) => Ok(None),
        Some(Json::String(s)) => Ok(Some(s.clone())),
        Some(_) => Err(format!("`{key}` must be a string")),
    };
    let method = text("method")?
        .unwrap_or_else(|| "GET".into())
        .to_ascii_uppercase();
    if !METHODS.contains(&method.as_str()) {
        return Err(format!("`method` must be one of {}", METHODS.join(", ")));
    }
    let url = text("url")?.unwrap_or_default().trim().to_string();
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://"))
        || url.len() <= "http://".len()
    {
        return Err("`url` must be an http:// or https:// address".into());
    }
    if url.len() > MAX_URL || url.chars().any(|c| c.is_control() || c == ' ') {
        return Err("`url` is too long or contains spaces or control characters".into());
    }
    let mut headers = Vec::new();
    match params.get("headers") {
        None | Some(Json::Null) => {}
        Some(Json::Array(list)) => {
            for item in list {
                let pair = match item {
                    Json::Array(p) if p.len() == 2 => (&p[0], &p[1]),
                    _ => return Err("`headers` must be a list of [name, value] pairs".into()),
                };
                let (Json::String(name), Json::String(value)) = pair else {
                    return Err("`headers` names and values must be strings".into());
                };
                let name = name.trim();
                if name.is_empty() || !name.chars().all(token_char) {
                    return Err(format!("`{name}` is not a valid header name"));
                }
                if value.chars().any(|c| c.is_control() && c != '\t') {
                    return Err(format!("the value of `{name}` contains a line break"));
                }
                headers.push((name.to_string(), value.trim().to_string()));
            }
        }
        Some(_) => return Err("`headers` must be a list of [name, value] pairs".into()),
    }
    if headers.len() > MAX_HEADERS {
        return Err(format!("at most {MAX_HEADERS} headers"));
    }
    let body = text("body")?.unwrap_or_default();
    if body.len() > MAX_BODY {
        return Err("the body is larger than 1 MiB".into());
    }
    if method == "HEAD" && !body.is_empty() {
        return Err("a HEAD request has no body".into());
    }
    let follow = match params.get("follow") {
        None | Some(Json::Null) => false,
        Some(Json::Bool(b)) => *b,
        Some(_) => return Err("`follow` must be true or false".into()),
    };
    let timeout_ms = match params.get("timeoutMs") {
        None | Some(Json::Null) => DEFAULT_TIMEOUT_MS,
        Some(Json::Number(n)) if *n >= 1000.0 && *n <= MAX_TIMEOUT_MS as f64 => *n as u64,
        Some(_) => return Err("`timeoutMs` must be between 1000 and 120000".into()),
    };
    Ok(Request {
        method,
        url,
        headers,
        body,
        follow,
        timeout_ms,
    })
}

/// A value inside a `curl` config file (`"…"` with `\` and `"` escaped).
pub fn quoted(value: &str) -> String {
    let mut out = String::from("\"");
    for c in value.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\t' => out.push_str("\\t"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// The `curl` config (read on standard input) for `request`.
pub fn curl_config(request: &Request) -> String {
    let mut out = format!("url = {}\n", quoted(&request.url));
    match request.method.as_str() {
        "GET" => {}
        "HEAD" => out.push_str("head\n"),
        m => out.push_str(&format!("request = {}\n", quoted(m))),
    }
    for (name, value) in &request.headers {
        // `Name;` sends an empty header; `Name:` alone would remove it.
        let line = if value.is_empty() {
            format!("{name};")
        } else {
            format!("{name}: {value}")
        };
        out.push_str(&format!("header = {}\n", quoted(&line)));
    }
    out
}

/// The headers of the last response in a `curl -D` dump (after redirects):
/// `(status line, [(name, value)])`.
pub fn last_response(dump: &str) -> (String, Vec<(String, String)>) {
    let mut status = String::new();
    let mut headers = Vec::new();
    for line in dump.lines() {
        let line = line.trim_end_matches('\r');
        if line.starts_with("HTTP/") {
            status = line.to_string();
            headers.clear();
        } else if let Some((name, value)) = line.split_once(':') {
            headers.push((name.trim().to_string(), value.trim().to_string()));
        }
    }
    (status, headers)
}

/// The reason phrase of a status line (`HTTP/1.1 404 Not Found` →
/// `Not Found`; HTTP/2 has none).
pub fn status_text(line: &str) -> String {
    line.splitn(3, ' ').nth(2).unwrap_or("").trim().to_string()
}

/// Send `request` and describe the answer.
pub fn send(request: &Request) -> Result<Json, String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let temp = |what: &str| -> PathBuf {
        std::env::temp_dir().join(format!(
            "oxidefox-api-{}-{stamp}-{what}",
            std::process::id()
        ))
    };
    let (body_in, head_out, body_out) = (temp("in"), temp("head"), temp("out"));
    let result = run(request, &body_in, &head_out, &body_out);
    for file in [&body_in, &head_out, &body_out] {
        let _ = fs::remove_file(file);
    }
    result
}

fn run(
    request: &Request,
    body_in: &PathBuf,
    head_out: &PathBuf,
    body_out: &PathBuf,
) -> Result<Json, String> {
    let mut command = crate::ai::curl();
    crate::update::with_proxy(&mut command);
    command
        .args(["-sS", "--compressed", "--proto", "=http,https"])
        .args(["--proto-redir", "=http,https", "--connect-timeout", "15"])
        .arg("--max-time")
        .arg(format!("{:.1}", request.timeout_ms as f64 / 1000.0))
        .args(["-A", "OxideFox-API-sandbox"])
        .arg("-D")
        .arg(head_out)
        .arg("-o")
        .arg(body_out)
        .args([
            "-w",
            "%{http_code} %{time_total} %{size_download}\\n%{url_effective}",
        ]);
    if request.follow {
        command.args(["-L", "--max-redirs", "10"]);
    }
    if !request.body.is_empty() {
        crate::ai::write_private(body_in, request.body.as_bytes())
            .map_err(|e| format!("cannot prepare the body: {e}"))?;
        command
            .arg("--data-binary")
            .arg(format!("@{}", body_in.display()));
    }
    command
        .args(["-K", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|e| format!("curl is needed for the API sandbox ({e})"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(curl_config(request).as_bytes())
            .map_err(|e| format!("cannot pass the request to curl: {e}"))?;
    }
    let output = child
        .wait_with_output()
        .map_err(|e| format!("curl failed: {e}"))?;
    let out = String::from_utf8_lossy(&output.stdout).into_owned();
    let (stats, url) = out.split_once('\n').unwrap_or((out.as_str(), ""));
    let mut stats = stats.split_whitespace();
    let status: u16 = stats.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let seconds: f64 = stats.next().and_then(|s| s.parse().ok()).unwrap_or(0.0);
    if status == 0 {
        let err = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "no answer ({})",
            err.trim().trim_start_matches("curl: ")
        ));
    }
    let dump = fs::read(head_out).unwrap_or_default();
    let (line, headers) = last_response(&String::from_utf8_lossy(&dump));
    let bytes = fs::read(body_out).unwrap_or_default();
    let size = bytes.len();
    let kept = &bytes[..size.min(MAX_ANSWER)];
    // Cut on a character boundary: a truncated answer stays valid text.
    let (body, binary) = match std::str::from_utf8(kept) {
        Ok(text) => (text.to_string(), false),
        Err(e) if size > MAX_ANSWER && e.error_len().is_none() => (
            String::from_utf8_lossy(&kept[..e.valid_up_to()]).into_owned(),
            false,
        ),
        Err(_) => (String::from_utf8_lossy(kept).into_owned(), true),
    };
    Ok(Json::obj(vec![
        ("status", Json::Number(f64::from(status))),
        ("statusText", Json::String(status_text(&line))),
        (
            "headers",
            Json::Array(
                headers
                    .into_iter()
                    .map(|(n, v)| Json::Array(vec![Json::String(n), Json::String(v)]))
                    .collect(),
            ),
        ),
        ("body", Json::String(body)),
        ("binary", Json::Bool(binary)),
        ("size", Json::Number(size as f64)),
        ("truncated", Json::Bool(size > MAX_ANSWER)),
        ("timeMs", Json::Number((seconds * 1000.0).round())),
        ("url", Json::String(url.trim().to_string())),
    ]))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read};
    use std::net::TcpListener;

    fn params(text: &str) -> Json {
        Json::parse(text).unwrap()
    }

    #[test]
    fn requests_are_checked_before_anything_is_sent() {
        let r = request_from_params(&params(
            r#"{"method":"post","url":" https://api.example/v1?q=1 ","headers":[["Authorization","Bearer x"],["X-Empty",""]],"body":"{}","follow":true,"timeoutMs":5000}"#,
        ))
        .unwrap();
        assert_eq!(r.method, "POST");
        assert_eq!(r.url, "https://api.example/v1?q=1");
        assert_eq!(r.headers.len(), 2);
        assert!(r.follow);
        assert_eq!(r.timeout_ms, 5000);
        let plain = request_from_params(&params(r#"{"url":"http://localhost:3000"}"#)).unwrap();
        assert_eq!(
            (plain.method.as_str(), plain.follow, plain.timeout_ms),
            ("GET", false, DEFAULT_TIMEOUT_MS)
        );
        for (bad, why) in [
            (r#"{"url":"file:///etc/passwd"}"#, "http"),
            (r#"{"url":"ftp://x"}"#, "http"),
            (r#"{"url":"http://"}"#, "http"),
            (r#"{}"#, "http"),
            (r#"{"url":"https://a b"}"#, "spaces"),
            (r#"{"url":"https://a\nb"}"#, "control"),
            (r#"{"method":"TRACE","url":"https://a"}"#, "method"),
            (r#"{"method":7,"url":"https://a"}"#, "string"),
            (
                r#"{"url":"https://a","headers":[["Bad Name","x"]]}"#,
                "header name",
            ),
            (
                r#"{"url":"https://a","headers":[["X","a\r\nInjected: 1"]]}"#,
                "line break",
            ),
            (r#"{"url":"https://a","headers":[["X"]]}"#, "pairs"),
            (r#"{"url":"https://a","headers":{"X":"y"}}"#, "pairs"),
            (r#"{"url":"https://a","headers":[["X",1]]}"#, "strings"),
            (r#"{"method":"HEAD","url":"https://a","body":"x"}"#, "HEAD"),
            (r#"{"url":"https://a","timeoutMs":999}"#, "timeoutMs"),
            (r#"{"url":"https://a","timeoutMs":120001}"#, "timeoutMs"),
            (r#"{"url":"https://a","follow":"yes"}"#, "follow"),
        ] {
            let err = request_from_params(&params(bad)).unwrap_err();
            assert!(err.contains(why), "{bad}: {err}");
        }
        let many: Vec<String> = (0..=MAX_HEADERS)
            .map(|i| format!(r#"["X-{i}","v"]"#))
            .collect();
        let err = request_from_params(&params(&format!(
            r#"{{"url":"https://a","headers":[{}]}}"#,
            many.join(",")
        )))
        .unwrap_err();
        assert!(err.contains("at most 50"), "{err}");
        let big = "x".repeat(MAX_BODY + 1);
        assert!(request_from_params(&params(&format!(
            r#"{{"method":"POST","url":"https://a","body":"{big}"}}"#
        )))
        .unwrap_err()
        .contains("1 MiB"));
        let long = format!("https://a/{}", "x".repeat(MAX_URL));
        assert!(request_from_params(&params(&format!(r#"{{"url":"{long}"}}"#))).is_err());
    }

    #[test]
    fn the_curl_config_escapes_and_keeps_secrets_off_the_command_line() {
        let r = Request {
            method: "PATCH".into(),
            url: "https://a/\"x\"\\y".into(),
            headers: vec![
                ("Authorization".into(), "Bearer t\"ok".into()),
                ("X-Empty".into(), String::new()),
            ],
            body: String::new(),
            follow: false,
            timeout_ms: 1000,
        };
        assert_eq!(
            curl_config(&r),
            "url = \"https://a/\\\"x\\\"\\\\y\"\nrequest = \"PATCH\"\nheader = \"Authorization: Bearer t\\\"ok\"\nheader = \"X-Empty;\"\n"
        );
        let head = Request {
            method: "HEAD".into(),
            headers: vec![],
            ..r.clone()
        };
        assert!(curl_config(&head).contains("\nhead\n"));
        let get = Request {
            method: "GET".into(),
            headers: vec![],
            ..r
        };
        assert_eq!(curl_config(&get).lines().count(), 1);
        assert_eq!(quoted("a\tb"), "\"a\\tb\"");
    }

    #[test]
    fn the_last_response_wins_after_redirects() {
        let dump = "HTTP/1.1 301 Moved Permanently\r\nLocation: /b\r\n\r\nHTTP/2 200\r\ncontent-type: application/json\r\nx-a: 1:2\r\n\r\n";
        let (line, headers) = last_response(dump);
        assert_eq!(line, "HTTP/2 200");
        assert_eq!(
            headers,
            vec![
                ("content-type".to_string(), "application/json".to_string()),
                ("x-a".to_string(), "1:2".to_string())
            ]
        );
        assert_eq!(status_text("HTTP/1.1 404 Not Found"), "Not Found");
        assert_eq!(status_text("HTTP/2 200"), "");
        assert_eq!(last_response(""), (String::new(), vec![]));
    }

    /// A one-shot HTTP server: returns what it received.
    fn serve_once(answer: &'static str) -> (String, std::thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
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
            stream.write_all(answer.as_bytes()).unwrap();
            head + &String::from_utf8_lossy(&body)
        });
        (format!("http://127.0.0.1:{port}"), handle)
    }

    #[test]
    fn a_request_goes_through_curl_and_the_answer_comes_back() {
        if std::process::Command::new(if cfg!(windows) { "curl.exe" } else { "curl" })
            .arg("--version")
            .output()
            .is_err()
        {
            eprintln!("curl missing: skipped");
            return;
        }
        let (base, server) = serve_once(
            "HTTP/1.1 201 Created\r\nContent-Type: application/json\r\nX-Trace: abc\r\nContent-Length: 11\r\nConnection: close\r\n\r\n{\"ok\":true}",
        );
        let request = request_from_params(&params(&format!(
            r#"{{"method":"POST","url":"{base}/items?x=1","headers":[["Authorization","Bearer secret-1"],["Content-Type","application/json"]],"body":"{{\"name\":\"é\"}}","timeoutMs":10000}}"#
        )))
        .unwrap();
        let answer = send(&request).unwrap();
        let seen = server.join().unwrap();
        assert!(seen.starts_with("POST /items?x=1 HTTP/1.1"), "{seen}");
        assert!(seen.contains("Authorization: Bearer secret-1"), "{seen}");
        assert!(seen.contains("User-Agent: OxideFox-API-sandbox"), "{seen}");
        assert!(!seen.to_ascii_lowercase().contains("cookie"), "{seen}");
        assert!(seen.ends_with("{\"name\":\"é\"}"), "{seen}");
        assert_eq!(answer["status"], Json::Number(201.0));
        assert_eq!(answer["statusText"], Json::String("Created".into()));
        assert_eq!(answer["body"], Json::String("{\"ok\":true}".into()));
        assert_eq!(answer["size"], Json::Number(11.0));
        assert_eq!(answer["truncated"], Json::Bool(false));
        assert_eq!(answer["binary"], Json::Bool(false));
        let Json::Array(headers) = &answer["headers"] else {
            panic!("{answer:?}")
        };
        assert!(headers.contains(&Json::Array(vec![
            Json::String("X-Trace".into()),
            Json::String("abc".into())
        ])));
        assert!(matches!(&answer["url"], Json::String(u) if u.ends_with("/items?x=1")));
        // Nothing left behind in the temporary folder.
        let leftovers = fs::read_dir(std::env::temp_dir())
            .unwrap()
            .flatten()
            .filter(|e| {
                e.file_name()
                    .to_string_lossy()
                    .starts_with(&format!("oxidefox-api-{}-", std::process::id()))
            })
            .count();
        assert_eq!(leftovers, 0);
        // Nobody listening: an error, not a fake answer.
        let closed = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = closed.local_addr().unwrap().port();
        drop(closed);
        let err = send(
            &request_from_params(&params(&format!(
                r#"{{"url":"http://127.0.0.1:{port}/","timeoutMs":3000}}"#
            )))
            .unwrap(),
        )
        .unwrap_err();
        assert!(err.starts_with("no answer"), "{err}");
    }
}
