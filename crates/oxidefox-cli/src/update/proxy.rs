//! The system proxy (Windows settings), passed to the downloads.

#[allow(unused_imports)]
use super::*;

/// The HTTPS proxy from `reg query` output for Windows' Internet Settings
/// (`ProxyEnable` and `ProxyServer`, which is `host:port` or
/// `http=h:p;https=h:p;…`), as `http://host:port`; `None` when the proxy is
/// off or unset.
pub fn proxy_from_reg(output: &str) -> Option<String> {
    let value = |name: &str| {
        output.lines().find_map(|line| {
            let mut parts = line.split_whitespace();
            (parts.next()? == name).then(|| {
                parts.next();
                parts.collect::<Vec<_>>().join(" ")
            })
        })
    };
    let enabled = value("ProxyEnable")?;
    if enabled.trim() == "0x0" || enabled.trim() == "0" {
        return None;
    }
    let server = value("ProxyServer")?;
    let server = server.trim();
    let chosen = if server.contains('=') {
        let pick = |scheme: &str| {
            server.split(';').find_map(|part| {
                let (k, v) = part.split_once('=')?;
                (k.trim().eq_ignore_ascii_case(scheme)).then(|| v.trim().to_string())
            })
        };
        pick("https").or_else(|| pick("http"))?
    } else {
        server.to_string()
    };
    if chosen.is_empty() || chosen.contains(char::is_whitespace) {
        return None;
    }
    Some(if chosen.contains("://") {
        chosen
    } else {
        format!("http://{chosen}")
    })
}

/// The system proxy curl should use: none when `HTTPS_PROXY` / `ALL_PROXY`
/// is set (curl reads those itself); on Windows, the proxy set in Settings >
/// Network > Proxy (curl does not read it); elsewhere none.
pub(crate) fn system_proxy() -> Option<String> {
    let set = |k: &str| std::env::var_os(k).is_some_and(|v| !v.is_empty());
    if ["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"]
        .iter()
        .any(|k| set(k))
    {
        return None;
    }
    if !cfg!(windows) {
        return None;
    }
    let output = system_tool("reg")
        .args([
            "query",
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings",
        ])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    proxy_from_reg(&String::from_utf8_lossy(&output.stdout))
}

/// Add `--proxy` for the system proxy, when there is one (local addresses,
/// such as a local AI model, never go through it).
pub fn with_proxy(command: &mut Command) {
    if let Some(proxy) = system_proxy() {
        command
            .arg("--proxy")
            .arg(proxy)
            .args(["--noproxy", "localhost,127.0.0.1,::1"]);
    }
}
