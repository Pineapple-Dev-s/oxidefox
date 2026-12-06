//! Tor Browser hand-off.
//!
//! OxideFox does not route traffic through Tor itself: a hardened, regular
//! browser and Tor Browser defend against different things, and mixing them
//! in one profile would make OxideFox users stand out on Tor and leak on the
//! clear web. Instead `.onion` addresses and "open in Tor Browser" requests
//! are handed to the official Tor Browser, installed separately from
//! <https://www.torproject.org/download/> (or with winget, Scoop or
//! Chocolatey). This module finds that install and starts it with a URL.

use std::path::{Path, PathBuf};
use std::process::Command;

/// The official download page.
pub const TOR_DOWNLOAD: &str = "https://www.torproject.org/download/";

/// Environment variable that points at a Tor Browser executable, for
/// installs in unusual places.
pub const TOR_ENV: &str = "OXIDEFOX_TOR_BROWSER";

/// Package-manager commands that install the official Tor Browser.
pub const INSTALL_HINTS: &[&str] = if cfg!(windows) {
    &[
        "winget install --id TorProject.TorBrowser",
        "scoop bucket add extras; scoop install extras/tor-browser",
        "choco install tor-browser",
    ]
} else if cfg!(target_os = "macos") {
    &["brew install --cask tor-browser"]
} else {
    &["flatpak install flathub org.torproject.torbrowser-launcher"]
};

/// Where Tor Browser usually lives, given an environment lookup (so tests
/// can pass their own). The first existing candidate wins.
pub fn candidates(env: &dyn Fn(&str) -> Option<String>) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(path) = env(TOR_ENV).filter(|p| !p.is_empty()) {
        out.push(PathBuf::from(path));
    }
    if cfg!(windows) {
        let exe = Path::new("Tor Browser").join("Browser").join("firefox.exe");
        // The real Desktop first (it follows OneDrive or a move), then the
        // usual names.
        if let Some(desktop) = env(crate::shortcuts::DESKTOP_KEY).filter(|d| !d.is_empty()) {
            out.push(PathBuf::from(desktop).join(&exe));
        }
        if let Some(home) = env("USERPROFILE") {
            let home = PathBuf::from(home);
            for desktop in ["Desktop", "OneDrive\\Desktop", "OneDrive\\Bureau", "Bureau"] {
                out.push(home.join(desktop).join(&exe));
            }
            out.push(
                home.join("scoop")
                    .join("apps")
                    .join("tor-browser")
                    .join("current")
                    .join("Browser")
                    .join("firefox.exe"),
            );
        }
        if let Some(local) = env("LOCALAPPDATA") {
            out.push(PathBuf::from(local).join(&exe));
        }
        if let Some(programs) = env("ProgramFiles") {
            out.push(PathBuf::from(programs).join(&exe));
        }
        let choco =
            env("ChocolateyInstall").unwrap_or_else(|| "C:\\ProgramData\\chocolatey".into());
        out.push(
            PathBuf::from(choco)
                .join("lib")
                .join("tor-browser")
                .join("tools")
                .join("tor-browser")
                .join("Browser")
                .join("firefox.exe"),
        );
    } else if cfg!(target_os = "macos") {
        out.push(PathBuf::from(
            "/Applications/Tor Browser.app/Contents/MacOS/firefox",
        ));
    } else {
        if let Some(home) = env("HOME") {
            let home = PathBuf::from(home);
            out.push(
                home.join(
                    ".local/share/torbrowser/tbb/x86_64/tor-browser/Browser/start-tor-browser",
                ),
            );
            out.push(home.join("tor-browser/Browser/start-tor-browser"));
            out.push(home.join(".local/opt/tor-browser/Browser/start-tor-browser"));
        }
        out.push(PathBuf::from("/opt/tor-browser/Browser/start-tor-browser"));
        out.push(PathBuf::from("/usr/bin/torbrowser-launcher"));
    }
    out
}

/// The installed Tor Browser executable, if any.
pub fn find() -> Option<PathBuf> {
    candidates(&crate::shortcuts::system_env)
        .into_iter()
        .find(|p| p.is_file())
}

/// Whether `url` is an `http(s)` address on a `.onion` host.
pub fn is_onion_url(url: &str) -> bool {
    let rest = match url.split_once("://") {
        Some((scheme, rest))
            if scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https") =>
        {
            rest
        }
        _ => return false,
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = authority.rsplit('@').next().unwrap_or("");
    let host = host.split(':').next().unwrap_or("").trim_end_matches('.');
    host.len() > ".onion".len() && host.to_ascii_lowercase().ends_with(".onion")
}

/// Check that `url` may be passed to Tor Browser: `http(s)://` and no
/// whitespace or control characters, so it can never be read as an option.
pub fn check_url(url: &str) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return Err("only http:// and https:// addresses open in Tor Browser".into());
    }
    if url.len() > 4096 || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("the address contains spaces or control characters".into());
    }
    Ok(())
}

/// Start Tor Browser, with `url` when given. Returns the executable used.
pub fn launch(url: Option<&str>) -> Result<PathBuf, String> {
    if let Some(url) = url {
        check_url(url)?;
    }
    let exe = find().ok_or_else(|| {
        format!(
            "Tor Browser is not installed: get it from {TOR_DOWNLOAD} or with `{}`",
            INSTALL_HINTS[0]
        )
    })?;
    let mut command = Command::new(&exe);
    if let Some(url) = url {
        command.arg(url);
    }
    if let Some(dir) = exe.parent() {
        command.current_dir(dir);
    }
    command
        .spawn()
        .map_err(|e| format!("cannot start {}: {e}", exe.display()))?;
    Ok(exe)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tor_browser_is_found_under_a_user_folder_with_accents() {
        let home = std::env::temp_dir().join(format!("Hélène Gérard-Ñúñez {}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let exe = if cfg!(windows) {
            home.join("OneDrive")
                .join("Bureau")
                .join("Tor Browser")
                .join("Browser")
                .join("firefox.exe")
        } else if cfg!(target_os = "macos") {
            home.join("Tor Browser.app").join("firefox")
        } else {
            home.join("tor-browser")
                .join("Browser")
                .join("start-tor-browser")
        };
        std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
        std::fs::write(&exe, "").unwrap();
        let home_str = home.display().to_string();
        let exe_str = exe.display().to_string();
        let env = |name: &str| match name {
            "USERPROFILE" | "HOME" => Some(home_str.clone()),
            // macOS only looks in /Applications; the variable covers it.
            TOR_ENV if cfg!(target_os = "macos") => Some(exe_str.clone()),
            _ => None,
        };
        let found = candidates(&env).into_iter().find(|p| p.is_file());
        assert_eq!(found.as_deref(), Some(exe.as_path()));
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn no_unwrap_outside_tests_and_every_public_item_documented() {
        let src = include_str!("tor.rs");
        let code = &src[..src.find("#[cfg(test)]").unwrap_or(src.len())];
        assert!(!code.contains(".unwrap()") && !code.contains(".expect("));
        let lines: Vec<&str> = code.lines().collect();
        for (i, line) in lines.iter().enumerate() {
            if line.starts_with("pub ") {
                let mut j = i;
                while j > 0 && lines[j - 1].starts_with("#[") {
                    j -= 1;
                }
                assert!(
                    j > 0 && lines[j - 1].starts_with("///"),
                    "undocumented: {line}"
                );
            }
        }
    }

    #[test]
    fn onion_urls_are_recognised() {
        assert!(is_onion_url(
            "http://duckduckgogg42xjoc72x3sjasowoarfbgcmvfimaftt6twagswzczad.onion/"
        ));
        assert!(is_onion_url("HTTPS://user@abc.ONION.:8080/path?q=1"));
        assert!(!is_onion_url("https://onion.example.com/"));
        assert!(!is_onion_url("https://example.com/x.onion"));
        assert!(!is_onion_url("ftp://abc.onion/"));
        assert!(!is_onion_url("https://.onion/"));
    }

    #[test]
    fn only_plain_web_addresses_are_handed_over() {
        assert!(check_url("https://example.org/a?b=c").is_ok());
        assert!(check_url("file:///etc/passwd").is_err());
        assert!(check_url("-profile /tmp/x").is_err());
        assert!(check_url("https://a.onion/ -new-instance").is_err());
    }

    #[test]
    fn the_override_comes_first() {
        let env = |k: &str| match k {
            TOR_ENV => Some("/custom/tor".to_string()),
            "USERPROFILE" | "HOME" => Some("/home/zoe".to_string()),
            _ => None,
        };
        let list = candidates(&env);
        assert_eq!(list[0], PathBuf::from("/custom/tor"));
        // macOS has a single standard place; Windows and Linux have several.
        assert!(list.len() >= 2);
    }
}
