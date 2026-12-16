//! User configuration: `config.json` in the OxideFox data directory.
//!
//! The file is the single source of truth for everything a user can tune
//! without touching `about:config`: theme, accent colour, language, search
//! engine, privacy level, session restore, passwords, DRM, DNS over HTTPS,
//! the content blocker, and arbitrary extra prefs. `oxidefox launch` reads it
//! at every start and turns it into the generated parts of the profile
//! (`user.js`, `userChrome.css`, the enterprise policies and the HUD's
//! managed storage).
//!
//! Robustness rules:
//! - a missing file means "all defaults";
//! - an unknown key or an invalid value never prevents the browser from
//!   starting: the key falls back to its default and a warning is reported;
//! - `oxidefox config set` validates before writing and writes atomically.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use oxidefox_protocol::json::Json;

use crate::profile::{DEFAULT_DAEMON_PORT, DEFAULT_RDP_PORT};

/// Chrome colour scheme.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Theme {
    /// Obsidian: the dark industrial skin.
    Dark,
    /// Paper: the light variant of the same skin.
    Light,
    /// Follow the operating system (dark or light chrome palette via
    /// `prefers-color-scheme`).
    System,
}

/// Privacy level.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Privacy {
    /// Hardened, but tuned for everyday browsing (disk cache on, standard
    /// tracking protection with total cookie protection).
    Balanced,
    /// Strict tracking protection, cross-site referrers trimmed, punycode
    /// shown, no TLS early data, strict certificate pinning; signed-in sites
    /// (Google…) keep working. DNS over HTTPS without fallback when set.
    Strict,
    /// Strict plus Gecko's full fingerprinting resistance (UTC time zone,
    /// letterboxed windows, generic fonts) and a memory-only cache. Some
    /// sites and sign-ins break.
    Paranoid,
}

/// Every setting, with its effective value.
#[derive(Clone, Debug, PartialEq)]
pub struct Config {
    /// `"start"` (the OxideFox start page) or an `http(s)` URL.
    pub homepage: String,
    /// Search engine id (see [`SEARCH_ENGINES`]) or a custom query URL
    /// containing `{q}`.
    pub search: String,
    /// Chrome colour scheme.
    pub theme: Theme,
    /// Accent colour, `#rrggbb`.
    pub accent: String,
    /// `"auto"` (follow the OS) or a BCP-47 locale such as `"fr"`.
    pub language: String,
    /// Privacy level.
    pub privacy: Privacy,
    /// Reopen the previous session's tabs at start.
    pub restore_session: bool,
    /// Offer to save passwords.
    pub passwords: bool,
    /// Play DRM-protected media (Netflix, Spotify…).
    pub drm: bool,
    /// DNS over HTTPS: `"off"`, `"cloudflare"`, `"quad9"`, `"mullvad"`,
    /// `"nextdns"`, or an `https://` resolver URL.
    pub doh: String,
    /// Install the uBlock Origin content blocker.
    pub adblock: bool,
    /// uBlock Origin's lists: `"standard"` (its defaults) or `"max"` (plus
    /// annoyances, cookie notices, social widgets, URL tracking parameters,
    /// phishing, LAN-intrusion blocking and the regional list).
    pub blocker: String,
    /// Native vertical tabs.
    pub vertical_tabs: bool,
    /// Colour scheme web pages are asked for: `"browser"` (follow the
    /// OxideFox theme), `"system"`, `"dark"` or `"light"`.
    pub site_theme: String,
    /// Toolbar density: `"normal"`, `"compact"` or `"touch"`.
    pub density: String,
    /// Bookmarks toolbar: `"always"`, `"newtab"` or `"never"`.
    pub bookmarks_bar: String,
    /// Default font size for web pages, in pixels (10–32).
    pub font_size: u16,
    /// Smooth scrolling.
    pub smooth_scrolling: bool,
    /// Media autoplay: `"allow"`, `"block_audio"` (sound only after a
    /// click) or `"block_all"`.
    pub autoplay: String,
    /// Memory use: `"standard"` (Firefox's defaults), `"saver"` (trims what
    /// costs RAM without being noticed) or `"extreme"` (the smallest
    /// footprint: fewer content processes, isolation for sensitive sites
    /// only, no back/forward page cache).
    pub memory: String,
    /// Put tabs to sleep (unload them, they reload on click) after this long
    /// in the background: `"off"`, `"10m"`, `"30m"`, `"1h"` or `"4h"`.
    pub tab_sleep: String,
    /// The most tabs kept awake at once (`"off"`, `"5"`, `"10"`, `"20"`):
    /// past it, the least recently used background tabs sleep first.
    pub awake_tabs: String,
    /// Ask where to save each download instead of using the Downloads
    /// folder.
    pub downloads_ask: bool,
    /// The Picture-in-Picture button on videos.
    pub pip_button: bool,
    /// Container tabs (separate cookies for work, shopping, …).
    pub containers: bool,
    /// Offer to translate pages (Firefox's on-device translation: pages
    /// never leave the computer).
    pub translations: bool,
    /// Ask before closing a window with several tabs.
    pub warn_on_close: bool,
    /// Ctrl+Tab goes to the most recently used tab (with previews) instead
    /// of the next one.
    pub ctrl_tab_recent: bool,
    /// HTTPS-Only mode (plain-HTTP sites ask before loading).
    pub https_only: bool,
    /// Warn before dangerous and deceptive sites and downloads (Safe
    /// Browsing: lists of hashes downloaded and checked on the computer).
    pub safe_browsing: bool,
    /// Website notifications: `"ask"` (sites may ask) or `"block"` (sites
    /// cannot even ask).
    pub notifications: String,
    /// Show the full address (`https://`, `www.`) in the address bar.
    pub full_urls: bool,
    /// Where downloads are saved (`""`: the system Downloads folder).
    pub download_dir: String,
    /// Close a tab by double-clicking it.
    pub dblclick_close: bool,
    /// A separate search box next to the address bar.
    pub search_bar: bool,
    /// Text size of the browser's own interface, in percent (100–200).
    pub ui_text_scale: u16,
    /// Sites whose tabs never go to sleep, comma-separated host names
    /// (`mail.example.org, music.example`).
    pub sleep_exceptions: String,
    /// Sites whose cookies are kept when `clear_on_exit` erases cookies (to
    /// stay signed in), comma-separated host names.
    pub keep_cookies: String,
    /// Search shortcuts (`w`, `gh`, `so`…) that `!all` opens next to the
    /// default engine, comma-separated (at most [`FEDERATED_MAX`]).
    pub federated_search: String,
    /// How many profile backups are kept (1–30).
    pub backup_keep: u16,
    /// Days between automatic profile backups (1–90).
    pub backup_every: u16,
    /// Where profile backups go (`""`: `backups` in the data folder), e.g.
    /// an external drive.
    pub backup_dir: String,
    /// Which releases the update check offers: `"preview"` (every release)
    /// or `"stable"` (no pre-releases).
    pub update_channel: String,
    /// Turn off interface animations (tab opening, menus, panels) and ask
    /// sites for reduced motion.
    pub reduce_motion: bool,
    /// Search suggestions in the address bar (what you type is sent to the
    /// search engine as you type).
    pub search_suggestions: bool,
    /// What to erase when OxideFox closes: `"none"`, `"cookies"`,
    /// `"history"` or `"all"`.
    pub clear_on_exit: String,
    /// Daemon port.
    pub daemon_port: u16,
    /// Remote Debugging Protocol port.
    pub rdp_port: u16,
    /// Create Start-menu / application-menu shortcuts on first launch.
    pub shortcuts: bool,
    /// Let the start page check GitHub for a newer release.
    pub check_updates: bool,
    /// Download a new release in the background (a while after the start)
    /// so it installs at the next start; needs `check_updates`.
    pub auto_update: bool,
    /// AI-agent permission per site (`pattern → deny | read | confirm_all |
    /// ask`); sites without a rule use `ask`. Enforced by m10.
    pub agent_permissions: BTreeMap<String, String>,
    /// The AI assistant's provider: an OpenAI-compatible API base address
    /// (`https://…/v1`, or `http://localhost:…` for a local model); empty
    /// until the user picks one.
    pub ai_endpoint: String,
    /// The model name sent to `ai_endpoint` (`gpt-4o-mini`, `llama3.2`…).
    pub ai_model: String,
    /// Windows 11's translucent Mica backdrop behind the tab strip (with
    /// the System theme).
    pub mica: bool,
    /// Ask for a primary password that protects saved passwords (Gecko's
    /// `PrimaryPassword` policy).
    pub primary_password: bool,
    /// Keep the error feed (console errors of local sites, m03) between
    /// launches, in `errors.json` next to the settings. Off by default.
    pub keep_error_log: bool,
    /// Ask every daemon client other than the HUD for a token, written at
    /// each launch to `daemon-token.txt` next to the settings. Off by
    /// default: the daemon only listens on 127.0.0.1.
    pub daemon_token: bool,
    /// An `.html` file (for instance in a OneDrive or Dropbox folder) that
    /// Gecko writes the bookmarks to when it closes and that is imported at
    /// the next launch when another PC changed it; empty: off.
    pub bookmarks_file: String,
    /// Firefox Sync (end-to-end encrypted): `"off"`, `"mozilla"` (Mozilla's
    /// servers) or the `https://` token-server address of a self-hosted
    /// server. Off by default: data stays on the computer.
    pub sync: String,
    /// Erase history older than this many days (0: keep everything).
    pub history_days: u16,
    /// Downloads that may run at once; the others wait, paused, and resume
    /// in order (0: no limit).
    pub max_downloads: u16,
    /// Screen refresh rate the engine paints at: `"auto"` (the screen's),
    /// `"60"` or `"30"` (saves battery).
    pub frame_rate: String,
    /// Language pages are translated into: `"auto"` (the interface
    /// language) or a language code (`"fr"`, `"en"`, `"de"`…).
    pub translate_to: String,
    /// Settings that the HUD and agents cannot change, comma-separated keys
    /// (a family profile); only editing `config.json` changes them.
    pub locked: String,
    /// Sites that refuse Gecko and get Chrome's user-agent string instead,
    /// comma-separated host names (nowhere else).
    pub ua_compat: String,
    /// Sites allowed over plain HTTP despite HTTPS-Only mode,
    /// comma-separated host names (bundled engine).
    pub https_exceptions: String,
    /// Download speed limit for background updates in KB/s (0: no limit).
    pub update_speed_limit: u16,
    /// Extra Gecko prefs written last into `user.js`.
    pub prefs: BTreeMap<String, Json>,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            homepage: "start".into(),
            search: "duckduckgo".into(),
            theme: Theme::Dark,
            accent: "#ff4f00".into(),
            language: "auto".into(),
            privacy: Privacy::Strict,
            restore_session: true,
            passwords: true,
            drm: false,
            doh: "quad9".into(),
            adblock: true,
            blocker: "max".into(),
            vertical_tabs: true,
            site_theme: "browser".into(),
            density: "normal".into(),
            bookmarks_bar: "newtab".into(),
            font_size: 16,
            smooth_scrolling: true,
            autoplay: "block_audio".into(),
            memory: "saver".into(),
            tab_sleep: "off".into(),
            awake_tabs: "off".into(),
            downloads_ask: false,
            pip_button: true,
            containers: true,
            translations: true,
            warn_on_close: true,
            ctrl_tab_recent: false,
            https_only: true,
            safe_browsing: true,
            notifications: "ask".into(),
            full_urls: false,
            download_dir: String::new(),
            dblclick_close: false,
            search_bar: false,
            ui_text_scale: 100,
            sleep_exceptions: String::new(),
            keep_cookies: String::new(),
            federated_search: FEDERATED_DEFAULT.into(),
            backup_keep: 5,
            backup_every: 7,
            backup_dir: String::new(),
            update_channel: "preview".into(),
            reduce_motion: false,
            search_suggestions: true,
            clear_on_exit: "none".into(),
            daemon_port: DEFAULT_DAEMON_PORT,
            rdp_port: DEFAULT_RDP_PORT,
            shortcuts: true,
            check_updates: true,
            auto_update: false,
            agent_permissions: BTreeMap::new(),
            ai_endpoint: String::new(),
            ai_model: String::new(),
            mica: false,
            primary_password: false,
            keep_error_log: false,
            // On by default: without it any program on the PC (another
            // Windows account included) could drive the browser over
            // 127.0.0.1. The HUD needs no token; `oxidefox call` and the
            // examples read daemon-token.txt.
            daemon_token: true,
            bookmarks_file: String::new(),
            max_downloads: 0,
            sync: "off".into(),
            history_days: 0,
            frame_rate: "auto".into(),
            translate_to: "auto".into(),
            locked: String::new(),
            ua_compat: String::new(),
            https_exceptions: String::new(),
            update_speed_limit: 0,
            prefs: BTreeMap::new(),
        }
    }
}

/// A search engine: id, display name, and query URL (`{q}` = the terms).
pub struct SearchEngine {
    /// Config value.
    pub id: &'static str,
    /// Name Gecko knows the engine by.
    pub name: &'static str,
    /// Query URL template.
    pub url: &'static str,
}

/// The supported search engines.
pub const SEARCH_ENGINES: &[SearchEngine] = &[
    SearchEngine {
        id: "duckduckgo",
        name: "DuckDuckGo",
        url: "https://duckduckgo.com/?q={q}",
    },
    SearchEngine {
        id: "google",
        name: "Google",
        url: "https://www.google.com/search?q={q}",
    },
    SearchEngine {
        id: "bing",
        name: "Bing",
        url: "https://www.bing.com/search?q={q}",
    },
    SearchEngine {
        id: "qwant",
        name: "Qwant",
        url: "https://www.qwant.com/?q={q}",
    },
    SearchEngine {
        id: "startpage",
        name: "Startpage",
        url: "https://www.startpage.com/do/search?q={q}",
    },
    SearchEngine {
        id: "brave",
        name: "Brave Search",
        url: "https://search.brave.com/search?q={q}",
    },
    SearchEngine {
        id: "ecosia",
        name: "Ecosia",
        url: "https://www.ecosia.org/search?q={q}",
    },
    SearchEngine {
        id: "wikipedia",
        name: "Wikipedia",
        url: "https://wikipedia.org/w/index.php?search={q}",
    },
];

/// Search engines Firefox always ships under these exact names; the others
/// are added through the `SearchEngines` policy.
pub const BUILT_IN_ENGINES: &[&str] = &["duckduckgo", "google", "bing"];

/// Accepted `memory` values.
pub const MEMORY: &[&str] = &["standard", "saver", "extreme"];

/// Accepted `tab_sleep` values, with their length in minutes (0: never).
pub const TAB_SLEEP: &[(&str, u32)] = &[
    ("off", 0),
    ("10m", 10),
    ("30m", 30),
    ("1h", 60),
    ("4h", 240),
];

/// Minutes in the background before a tab sleeps (0: never).
pub fn tab_sleep_minutes(config: &Config) -> u32 {
    TAB_SLEEP
        .iter()
        .find(|(name, _)| *name == config.tab_sleep)
        .map_or(30, |(_, minutes)| *minutes)
}

/// Accepted `awake_tabs` values, with the tab count (0: no limit).
pub const AWAKE_TABS: &[(&str, u32)] = &[("off", 0), ("5", 5), ("10", 10), ("20", 20)];

/// The most tabs kept awake at once (0: no limit).
pub fn awake_tabs_limit(config: &Config) -> u32 {
    AWAKE_TABS
        .iter()
        .find(|(name, _)| *name == config.awake_tabs)
        .map_or(0, |(_, n)| *n)
}

/// Accepted `autoplay` values.
pub const AUTOPLAY: &[&str] = &["allow", "block_audio", "block_all"];

/// Accepted `notifications` values.
pub const NOTIFICATIONS: &[&str] = &["ask", "block"];

/// Accepted `blocker` values.
pub const BLOCKERS: &[&str] = &["standard", "max", "lite"];

/// Accepted `frame_rate` values.
pub const FRAME_RATES: &[&str] = &["auto", "60", "30"];

/// Languages Firefox's on-device translation can produce (`translate_to`).
pub const TRANSLATION_TARGETS: &[&str] = &[
    "auto", "fr", "en", "de", "es", "it", "pt", "nl", "pl", "cs", "da", "fi", "hu", "ro", "sv",
    "tr", "uk", "ru", "bg", "el", "et", "lt", "lv", "sk", "sl", "ca", "hr", "ja", "ko", "zh",
];

/// Accepted `update_channel` values.
pub const UPDATE_CHANNELS: &[&str] = &["preview", "stable"];

/// A whole number between `min` and `max` from JSON or command-line text.
fn want_int(value: &Json, min: u16, max: u16) -> Result<u16, String> {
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
fn want_folder(value: &Json) -> Result<String, String> {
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

/// Comma-separated host names, normalised to lower case, `", "`-joined.
/// The shortcuts `!all` opens besides the default engine, by default.
pub const FEDERATED_DEFAULT: &str = "w, gh, so, mdn, yt";
/// At most this many shortcuts in `federated_search` (6 tabs with the engine).
pub const FEDERATED_MAX: usize = 5;

/// `federated_search`: shortcut words (letters and digits), normalised to
/// `a, b, c`, without duplicates, at most [`FEDERATED_MAX`].
fn want_shortcuts(value: &Json) -> Result<String, String> {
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
fn want_endpoint(value: &Json) -> Result<String, String> {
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
fn want_model(value: &Json) -> Result<String, String> {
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

fn want_hosts(value: &Json) -> Result<String, String> {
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
fn want_sync(value: &Json) -> Result<String, String> {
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
fn want_keys(value: &Json) -> Result<String, String> {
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

fn split_list(text: &str) -> Vec<String> {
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

/// Accepted `site_theme` values.
pub const SITE_THEMES: &[&str] = &["browser", "system", "dark", "light"];

/// Accepted `density` values.
pub const DENSITIES: &[&str] = &["normal", "compact", "touch"];

/// Accepted `bookmarks_bar` values.
pub const BOOKMARKS_BAR: &[&str] = &["always", "newtab", "never"];

/// Accepted `clear_on_exit` values.
pub const CLEAR_ON_EXIT: &[&str] = &["none", "cookies", "history", "all"];

/// Named DNS-over-HTTPS resolvers.
pub const DOH_RESOLVERS: &[(&str, &str)] = &[
    ("cloudflare", "https://mozilla.cloudflare-dns.com/dns-query"),
    ("quad9", "https://dns.quad9.net/dns-query"),
    ("mullvad", "https://dns.mullvad.net/dns-query"),
    ("nextdns", "https://firefox.dns.nextdns.io/"),
];

/// One documented key: name, accepted values, description.
pub struct KeyDoc {
    /// Key name in `config.json`.
    pub key: &'static str,
    /// Accepted values.
    pub values: &'static str,
    /// What it does.
    pub help: &'static str,
}

/// Documentation of every key, in display order.
pub const KEYS: &[KeyDoc] = &[
    KeyDoc {
        key: "homepage",
        values: "start | https://…",
        help: "page opened at start and by the Home button",
    },
    KeyDoc {
        key: "search",
        values: "duckduckgo | google | bing | qwant | startpage | brave | ecosia | wikipedia | https://…{q}…",
        help: "default search engine (or your own query URL with {q})",
    },
    KeyDoc {
        key: "theme",
        values: "dark | light | system",
        help: "chrome colour scheme (Obsidian / Paper)",
    },
    KeyDoc {
        key: "accent",
        values: "#rrggbb",
        help: "accent colour (selected tab, focus rings, HUD)",
    },
    KeyDoc {
        key: "language",
        values: "auto | fr | en-US | de | es | it | …",
        help: "interface language (auto = the system's)",
    },
    KeyDoc {
        key: "privacy",
        values: "balanced | strict | paranoid",
        help: "strict: strict tracking protection, sign-ins keep working; paranoid adds fingerprinting resistance and a memory-only cache",
    },
    KeyDoc {
        key: "restore_session",
        values: "true | false",
        help: "reopen the previous tabs at start",
    },
    KeyDoc {
        key: "passwords",
        values: "true | false",
        help: "offer to save passwords",
    },
    KeyDoc {
        key: "drm",
        values: "true | false",
        help: "play DRM media (Netflix, Spotify, Disney+…)",
    },
    KeyDoc {
        key: "doh",
        values: "off | cloudflare | quad9 | mullvad | nextdns | https://…",
        help: "DNS over HTTPS (default quad9: encrypted, blocks known malicious domains; it bypasses a VPN's resolver)",
    },
    KeyDoc {
        key: "adblock",
        values: "true | false",
        help: "install the uBlock Origin content blocker (false removes it from the profile, its own filters with it)",
    },
    KeyDoc {
        key: "blocker",
        values: "standard | max | lite",
        help: "uBlock Origin lists: its defaults, or max (annoyances, cookie notices, phishing, LAN intrusion…); lite swaps it for uBlock Origin Lite (about 60 MB lighter, blocks less; removes uBlock Origin and its own filters)",
    },
    KeyDoc {
        key: "vertical_tabs",
        values: "true | false",
        help: "tabs in a vertical sidebar",
    },
    KeyDoc {
        key: "site_theme",
        values: "browser | system | dark | light",
        help: "colour scheme web pages are asked for (dark mode of sites)",
    },
    KeyDoc {
        key: "density",
        values: "normal | compact | touch",
        help: "spacing of the toolbar and tabs (compact saves room, touch suits touch screens)",
    },
    KeyDoc {
        key: "bookmarks_bar",
        values: "always | newtab | never",
        help: "when the bookmarks toolbar is shown",
    },
    KeyDoc {
        key: "font_size",
        values: "10–32",
        help: "default font size of web pages, in pixels",
    },
    KeyDoc {
        key: "smooth_scrolling",
        values: "true | false",
        help: "animate scrolling with the wheel and the keyboard",
    },
    KeyDoc {
        key: "memory",
        values: "standard | saver | extreme",
        help: "memory use: Firefox defaults, trimmed (default), or the smallest footprint (extreme also limits site isolation and turns the accessibility engine off)",
    },
    KeyDoc {
        key: "tab_sleep",
        values: "off | 10m | 30m | 1h | 4h",
        help: "unload background tabs after this long; they reload when clicked (default off: tabs are never unloaded)",
    },
    KeyDoc {
        key: "awake_tabs",
        values: "off | 5 | 10 | 20",
        help: "a memory budget: the most tabs kept loaded at once; past it the least recently used background tabs sleep first (never pinned, playing, sharing or holding unsent text; default off)",
    },
    KeyDoc {
        key: "autoplay",
        values: "allow | block_audio | block_all",
        help: "videos that start by themselves: allowed, silent until clicked, or blocked",
    },
    KeyDoc {
        key: "downloads_ask",
        values: "true | false",
        help: "ask where to save each download (otherwise the Downloads folder)",
    },
    KeyDoc {
        key: "pip_button",
        values: "true | false",
        help: "Picture-in-Picture button on videos",
    },
    KeyDoc {
        key: "containers",
        values: "true | false",
        help: "container tabs: separate cookies and logins per container",
    },
    KeyDoc {
        key: "translations",
        values: "true | false",
        help: "offer to translate pages, on the computer (nothing is sent online)",
    },
    KeyDoc {
        key: "warn_on_close",
        values: "true | false",
        help: "ask before closing a window with several tabs",
    },
    KeyDoc {
        key: "ctrl_tab_recent",
        values: "true | false",
        help: "Ctrl+Tab cycles through tabs in recently used order",
    },
    KeyDoc {
        key: "https_only",
        values: "true | false",
        help: "HTTPS-Only mode: plain-HTTP sites ask before loading",
    },
    KeyDoc {
        key: "safe_browsing",
        values: "true | false",
        help: "warn before dangerous and deceptive sites and downloads (lists checked on the computer)",
    },
    KeyDoc {
        key: "notifications",
        values: "ask | block",
        help: "website notifications: sites may ask, or they cannot even ask",
    },
    KeyDoc {
        key: "full_urls",
        values: "true | false",
        help: "show the full address (https://, www.) in the address bar",
    },
    KeyDoc {
        key: "download_dir",
        values: "empty | an absolute folder path",
        help: "where downloads are saved (empty: the Downloads folder)",
    },
    KeyDoc {
        key: "dblclick_close",
        values: "true | false",
        help: "close a tab by double-clicking it",
    },
    KeyDoc {
        key: "search_bar",
        values: "true | false",
        help: "a separate search box next to the address bar",
    },
    KeyDoc {
        key: "ui_text_scale",
        values: "100–200",
        help: "text size of the browser interface, in percent",
    },
    KeyDoc {
        key: "federated_search",
        values: "search shortcuts, comma-separated (w, gh, so…)",
        help: "what `!all <words>` opens besides your engine (at most 5)",
    },
    KeyDoc {
        key: "sleep_exceptions",
        values: "host names, comma-separated",
        help: "sites whose tabs never go to sleep",
    },
    KeyDoc {
        key: "backup_keep",
        values: "1–30",
        help: "how many profile backups are kept",
    },
    KeyDoc {
        key: "backup_every",
        values: "1–90",
        help: "days between automatic profile backups",
    },
    KeyDoc {
        key: "backup_dir",
        values: "empty | an absolute folder path",
        help: "where profile backups go, e.g. an external drive (empty: the data folder)",
    },
    KeyDoc {
        key: "reduce_motion",
        values: "true | false",
        help: "turn off interface animations and ask sites for reduced motion",
    },
    KeyDoc {
        key: "update_channel",
        values: "preview | stable",
        help: "releases offered by the update check: all of them, or no pre-releases",
    },
    KeyDoc {
        key: "search_suggestions",
        values: "true | false",
        help: "address-bar suggestions from the search engine (sends what you type)",
    },
    KeyDoc {
        key: "clear_on_exit",
        values: "none | cookies | history | all",
        help: "erase cookies and site data, history (and the session), or both when OxideFox closes",
    },
    KeyDoc {
        key: "keep_cookies",
        values: "host names, comma-separated",
        help: "sites whose cookies survive clear_on_exit, to stay signed in (google.com, accounts.google.com…)",
    },
    KeyDoc {
        key: "daemon_port",
        values: "1024–65535",
        help: "OxideFox daemon port",
    },
    KeyDoc {
        key: "rdp_port",
        values: "1024–65535",
        help: "debugger port (branded Firefox only)",
    },
    KeyDoc {
        key: "shortcuts",
        values: "true | false",
        help: "create Start-menu / app-menu shortcuts on first launch",
    },
    KeyDoc {
        key: "check_updates",
        values: "true | false",
        help: "show a notice on the start page when a release is out",
    },
    KeyDoc {
        key: "auto_update",
        values: "true | false",
        help: "download a new release in the background; it installs at the next start",
    },
    KeyDoc {
        key: "agent_permissions",
        values: "{\"site pattern\": \"deny|read|confirm_all|ask\", …}",
        help: "what AI agents may do per site (`*.bank.example`: deny); others ask",
    },
    KeyDoc {
        key: "ai_endpoint",
        values: "https://…/v1 | http://localhost:…/v1 | empty",
        help: "the AI assistant's OpenAI-compatible provider (the key is stored apart, encrypted)",
    },
    KeyDoc {
        key: "ai_model",
        values: "a model name",
        help: "the model the AI assistant asks",
    },
    KeyDoc {
        key: "mica",
        values: "true | false",
        help: "Windows 11: translucent Mica backdrop behind the tabs (with the System theme)",
    },
    KeyDoc {
        key: "keep_error_log",
        values: "true | false",
        help: "keep the error feed of local sites (m03) between launches, in errors.json next to the settings",
    },
    KeyDoc {
        key: "bookmarks_file",
        values: "path of an .html file | \"\"",
        help: "keep bookmarks in step between PCs through this file (in a OneDrive or Dropbox folder): written when OxideFox closes, imported at launch when another PC changed it",
    },
    KeyDoc {
        key: "daemon_token",
        values: "true | false",
        help: "daemon clients other than the HUD (scripts, agents, other programs) need the token of daemon-token.txt (default on; off lets any program on this PC drive the browser)",
    },
    KeyDoc {
        key: "primary_password",
        values: "true | false",
        help: "ask for a primary password that encrypts saved passwords and protects the profile",
    },
    KeyDoc {
        key: "sync",
        values: "off | mozilla | https://token-server",
        help: "Firefox Sync, end-to-end encrypted: off (data stays on the computer), Mozilla's servers or your own",
    },
    KeyDoc {
        key: "max_downloads",
        values: "0–20",
        help: "downloads that may run at once; the others wait, paused, and resume in order (0: no limit)",
    },
    KeyDoc {
        key: "history_days",
        values: "0–3650",
        help: "erase history older than this many days (0: keep everything)",
    },
    KeyDoc {
        key: "frame_rate",
        values: "auto | 60 | 30",
        help: "how often pages are repainted: the screen's rate, or 60/30 per second to save battery",
    },
    KeyDoc {
        key: "translate_to",
        values: "auto | fr | en | de | es | it | …",
        help: "language pages are translated into (auto: the interface language)",
    },
    KeyDoc {
        key: "locked",
        values: "setting keys, comma-separated",
        help: "settings the HUD and agents cannot change (a family profile); edit config.json to change them",
    },
    KeyDoc {
        key: "ua_compat",
        values: "host names, comma-separated",
        help: "sites that refuse Gecko get Chrome's user-agent string (only these sites)",
    },
    KeyDoc {
        key: "https_exceptions",
        values: "host names, comma-separated",
        help: "sites allowed over plain HTTP despite HTTPS-Only mode (each one is a lowered protection)",
    },
    KeyDoc {
        key: "update_speed_limit",
        values: "0–65535 (KB/s)",
        help: "speed limit of background update downloads (0: no limit)",
    },
    KeyDoc {
        key: "prefs",
        values: "{\"pref.name\": value, …}",
        help: "extra Gecko prefs (advanced)",
    },
];

/// The result of loading a config: the effective values plus warnings.
#[derive(Clone, Debug, PartialEq)]
pub struct Loaded {
    /// Effective configuration.
    pub config: Config,
    /// Human-readable problems; each one fell back to the default.
    pub warnings: Vec<String>,
}

/// `config.json` in the data directory.
pub fn config_path(data_dir: &Path) -> PathBuf {
    data_dir.join("config.json")
}

/// Load `path`. Never fails: problems become warnings.
pub fn load(path: &Path) -> Loaded {
    match fs::read_to_string(path) {
        Ok(text) => parse(&text),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Loaded {
            config: Config::default(),
            warnings: Vec::new(),
        },
        Err(err) => Loaded {
            config: Config::default(),
            warnings: vec![format!("{}: {err}; using the defaults", path.display())],
        },
    }
}

/// [`load`], then the administrator's policies on top (locked; see
/// [`crate::policies`]). What the browser runs with; save with [`load`].
pub fn load_effective(path: &Path) -> Loaded {
    let mut loaded = load(path);
    let policies = crate::policies::read();
    if !policies.is_empty() {
        let warnings = crate::policies::impose(&mut loaded.config, &policies);
        loaded.warnings.extend(warnings);
    }
    loaded
}

/// Parse a config document. Never fails: problems become warnings.
pub fn parse(text: &str) -> Loaded {
    let mut config = Config::default();
    let mut warnings = Vec::new();
    // Tolerate a UTF-8 byte-order mark (Notepad on older Windows adds one).
    let text = text.trim_start_matches('\u{feff}');
    if text.trim().is_empty() {
        return Loaded { config, warnings };
    }
    let root = match Json::parse(text.trim()) {
        Ok(Json::Object(map)) => map,
        Ok(_) => {
            warnings.push("config.json must contain a JSON object; using the defaults".into());
            return Loaded { config, warnings };
        }
        Err(err) => {
            warnings.push(format!(
                "config.json is not valid JSON ({err}); using the defaults"
            ));
            return Loaded { config, warnings };
        }
    };
    for (key, value) in &root {
        if key.starts_with('_') {
            continue; // comments: "_comment", "_help", …
        }
        if let Err(err) = apply(&mut config, key, value) {
            warnings.push(format!("{key}: {err}; using the default"));
        }
    }
    if config.daemon_port == config.rdp_port {
        warnings.push("daemon_port and rdp_port are equal; using the default ports".into());
        config.daemon_port = DEFAULT_DAEMON_PORT;
        config.rdp_port = DEFAULT_RDP_PORT;
    }
    Loaded { config, warnings }
}

/// An absolute path to an `.html` file, or `""` (off).
fn want_html_file(value: &Json) -> Result<String, String> {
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

fn want_bool(value: &Json) -> Result<bool, String> {
    match value {
        Json::Bool(b) => Ok(*b),
        Json::String(s) => parse_bool(s),
        _ => Err("expected true or false".into()),
    }
}

fn parse_bool(s: &str) -> Result<bool, String> {
    match s.trim().to_ascii_lowercase().as_str() {
        "true" | "yes" | "on" | "1" | "oui" => Ok(true),
        "false" | "no" | "off" | "0" | "non" => Ok(false),
        _ => Err(format!("expected true or false, got '{s}'")),
    }
}

fn want_str(value: &Json) -> Result<String, String> {
    match value {
        Json::String(s) => Ok(s.trim().to_string()),
        _ => Err("expected a string".into()),
    }
}

fn want_choice(value: &Json, choices: &[&str]) -> Result<String, String> {
    let s = want_str(value)?.to_ascii_lowercase();
    if choices.contains(&s.as_str()) {
        Ok(s)
    } else {
        Err(format!("'{s}' is not one of {}", choices.join(", ")))
    }
}

fn want_port(value: &Json) -> Result<u16, String> {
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

fn is_web_url(s: &str) -> bool {
    (s.starts_with("https://") || s.starts_with("http://"))
        && s.len() > 8
        && !s
            .chars()
            .any(|c| c.is_whitespace() || c == '"' || c == '\\')
}

/// Set one key from a JSON value, validating it.
pub fn apply(config: &mut Config, key: &str, value: &Json) -> Result<(), String> {
    match key {
        "homepage" => {
            let s = want_str(value)?;
            if s == "start" || is_web_url(&s) {
                config.homepage = s;
            } else {
                return Err(format!("'{s}' is neither \"start\" nor an http(s) URL"));
            }
        }
        "search" => {
            let raw = want_str(value)?;
            let s = raw.to_ascii_lowercase();
            if SEARCH_ENGINES.iter().any(|e| e.id == s) {
                config.search = s;
            } else if is_web_url(&raw) && (raw.contains("{q}") || raw.contains("%s")) {
                config.search = raw.replace("%s", "{q}");
            } else {
                return Err(format!(
                    "unknown search engine '{raw}' (or give a query URL containing {{q}})"
                ));
            }
        }
        "https_only" => config.https_only = want_bool(value)?,
        "safe_browsing" => config.safe_browsing = want_bool(value)?,
        "notifications" => config.notifications = want_choice(value, NOTIFICATIONS)?,
        "full_urls" => config.full_urls = want_bool(value)?,
        "download_dir" => config.download_dir = want_folder(value)?,
        "backup_dir" => config.backup_dir = want_folder(value)?,
        "dblclick_close" => config.dblclick_close = want_bool(value)?,
        "search_bar" => config.search_bar = want_bool(value)?,
        "ui_text_scale" => config.ui_text_scale = want_int(value, 100, 200)?,
        "sleep_exceptions" => config.sleep_exceptions = want_hosts(value)?,
        "keep_cookies" => config.keep_cookies = want_hosts(value)?,
        "ua_compat" => config.ua_compat = want_hosts(value)?,
        "https_exceptions" => config.https_exceptions = want_hosts(value)?,
        "mica" => config.mica = want_bool(value)?,
        "primary_password" => config.primary_password = want_bool(value)?,
        "keep_error_log" => config.keep_error_log = want_bool(value)?,
        "daemon_token" => config.daemon_token = want_bool(value)?,
        "bookmarks_file" => config.bookmarks_file = want_html_file(value)?,
        "sync" => config.sync = want_sync(value)?,
        "history_days" => config.history_days = want_int(value, 0, 3650)?,
        "max_downloads" => config.max_downloads = want_int(value, 0, 20)?,
        "frame_rate" => config.frame_rate = want_choice(value, FRAME_RATES)?,
        "translate_to" => config.translate_to = want_choice(value, TRANSLATION_TARGETS)?,
        "locked" => config.locked = want_keys(value)?,
        "update_speed_limit" => config.update_speed_limit = want_int(value, 0, 65535)?,
        "federated_search" => config.federated_search = want_shortcuts(value)?,
        "ai_endpoint" => config.ai_endpoint = want_endpoint(value)?,
        "ai_model" => config.ai_model = want_model(value)?,
        "backup_keep" => config.backup_keep = want_int(value, 1, 30)?,
        "backup_every" => config.backup_every = want_int(value, 1, 90)?,
        "update_channel" => config.update_channel = want_choice(value, UPDATE_CHANNELS)?,
        "reduce_motion" => config.reduce_motion = want_bool(value)?,
        "density" => config.density = want_choice(value, DENSITIES)?,
        "site_theme" => config.site_theme = want_choice(value, SITE_THEMES)?,
        "bookmarks_bar" => config.bookmarks_bar = want_choice(value, BOOKMARKS_BAR)?,
        "font_size" => {
            let n = match value {
                Json::Number(n) => *n,
                Json::String(s) => s
                    .trim()
                    .trim_end_matches("px")
                    .parse::<f64>()
                    .map_err(|_| format!("'{s}' is not a size"))?,
                _ => return Err("expected a size in pixels".into()),
            };
            if n.fract() == 0.0 && (10.0..=32.0).contains(&n) {
                config.font_size = n as u16;
            } else {
                return Err(format!("{n} is not a size between 10 and 32"));
            }
        }
        "smooth_scrolling" => config.smooth_scrolling = want_bool(value)?,
        "warn_on_close" => config.warn_on_close = want_bool(value)?,
        "autoplay" => config.autoplay = want_choice(value, AUTOPLAY)?,
        "memory" => config.memory = want_choice(value, MEMORY)?,
        "tab_sleep" => {
            let names: Vec<&str> = TAB_SLEEP.iter().map(|(name, _)| *name).collect();
            config.tab_sleep = want_choice(value, &names)?;
        }
        "awake_tabs" => {
            let raw = match value {
                Json::Number(n) => format!("{n}"),
                Json::Bool(false) => "off".into(),
                other => want_str(other)?,
            };
            let names: Vec<&str> = AWAKE_TABS.iter().map(|(name, _)| *name).collect();
            config.awake_tabs = want_choice(&Json::String(raw), &names)?;
        }
        "downloads_ask" => config.downloads_ask = want_bool(value)?,
        "pip_button" => config.pip_button = want_bool(value)?,
        "containers" => config.containers = want_bool(value)?,
        "translations" => config.translations = want_bool(value)?,
        "search_suggestions" => config.search_suggestions = want_bool(value)?,
        "ctrl_tab_recent" => config.ctrl_tab_recent = want_bool(value)?,
        "clear_on_exit" => {
            let s = want_str(value)?.to_ascii_lowercase();
            if CLEAR_ON_EXIT.contains(&s.as_str()) {
                config.clear_on_exit = s;
            } else {
                return Err(format!("'{s}' is not none, cookies, history or all"));
            }
        }
        "theme" => {
            config.theme = match want_str(value)?.to_ascii_lowercase().as_str() {
                "dark" | "obsidian" | "sombre" => Theme::Dark,
                "light" | "paper" | "clair" => Theme::Light,
                "system" | "auto" | "systeme" | "système" => Theme::System,
                other => return Err(format!("unknown theme '{other}'")),
            }
        }
        "accent" => {
            let s = want_str(value)?.to_ascii_lowercase();
            if is_hex_colour(&s) {
                config.accent = s;
            } else {
                return Err(format!("'{s}' is not a #rrggbb colour"));
            }
        }
        "language" => {
            let s = want_str(value)?;
            if s == "auto" || is_locale(&s) {
                config.language = s;
            } else {
                return Err(format!("'{s}' is not a language tag such as fr or en-US"));
            }
        }
        "privacy" => {
            config.privacy = match want_str(value)?.to_ascii_lowercase().as_str() {
                "balanced" | "equilibre" | "équilibré" => Privacy::Balanced,
                "strict" => Privacy::Strict,
                "paranoid" | "parano" => Privacy::Paranoid,
                other => return Err(format!("unknown privacy level '{other}'")),
            }
        }
        "restore_session" => config.restore_session = want_bool(value)?,
        "passwords" => config.passwords = want_bool(value)?,
        "drm" => config.drm = want_bool(value)?,
        "blocker" => config.blocker = want_choice(value, BLOCKERS)?,
        "doh" => {
            let s = want_str(value)?;
            let lower = s.to_ascii_lowercase();
            if lower == "off" || DOH_RESOLVERS.iter().any(|(id, _)| *id == lower) {
                config.doh = lower;
            } else if s.starts_with("https://") && is_web_url(&s) {
                config.doh = s;
            } else {
                return Err(format!(
                    "'{s}' is not off, a known resolver, or an https:// URL"
                ));
            }
        }
        "adblock" => config.adblock = want_bool(value)?,
        "vertical_tabs" => config.vertical_tabs = want_bool(value)?,
        "daemon_port" => config.daemon_port = want_port(value)?,
        "rdp_port" => config.rdp_port = want_port(value)?,
        "shortcuts" => config.shortcuts = want_bool(value)?,
        "check_updates" => config.check_updates = want_bool(value)?,
        "auto_update" => config.auto_update = want_bool(value)?,
        "agent_permissions" => match value {
            Json::Object(map) => {
                let mut rules = BTreeMap::new();
                for (pattern, mode) in map {
                    if !is_site_pattern(pattern) {
                        return Err(format!(
                            "'{pattern}' is not a site pattern (example.org, *.example.org or *)"
                        ));
                    }
                    match mode {
                        Json::String(m) if AGENT_MODES.contains(&m.as_str()) => {
                            rules.insert(pattern.trim().to_ascii_lowercase(), m.clone());
                        }
                        _ => {
                            return Err(format!(
                                "{pattern}: the mode is one of {}",
                                AGENT_MODES.join(", ")
                            ))
                        }
                    }
                }
                config.agent_permissions = rules;
            }
            _ => return Err("expected an object of site patterns to modes".into()),
        },
        "prefs" => match value {
            Json::Object(map) => {
                let mut prefs = BTreeMap::new();
                for (name, v) in map {
                    if !is_pref_name(name) {
                        return Err(format!("'{name}' is not a pref name"));
                    }
                    match v {
                        Json::Bool(_) | Json::String(_) => {}
                        Json::Number(n) if n.fract() == 0.0 && n.abs() < 2_147_483_648.0 => {}
                        _ => {
                            return Err(format!(
                                "{name}: prefs take true/false, an integer, or a string"
                            ))
                        }
                    }
                    prefs.insert(name.clone(), v.clone());
                }
                config.prefs = prefs;
            }
            _ => return Err("expected an object of pref names to values".into()),
        },
        _ => return Err("unknown key".into()),
    }
    Ok(())
}

/// AI-agent modes for a site, from the strictest (same as m10's `SITE_MODES`).
pub const AGENT_MODES: [&str; 4] = ["deny", "read", "confirm_all", "ask"];

/// `example.org`, `*.example.org`, `127.0.0.1`, `::1` or `*`.
fn is_site_pattern(pattern: &str) -> bool {
    let p = pattern.trim();
    let host = p.strip_prefix("*.").unwrap_or(p);
    p == "*"
        || (!host.is_empty()
            && host.len() <= 253
            && host
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "-.:".contains(c)))
}

fn is_pref_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 200
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "._-@{}".contains(c))
}

/// Parse a command-line value for `key` (`oxidefox config set key value`):
/// booleans and ports from plain words, `prefs` from JSON, the rest as text.
pub fn value_from_cli(key: &str, raw: &str) -> Json {
    match key {
        "daemon_port" | "rdp_port" | "font_size" | "ui_text_scale" | "backup_keep"
        | "backup_every" | "history_days" | "update_speed_limit" | "max_downloads" => raw
            .trim()
            .parse::<f64>()
            .map(Json::Number)
            .unwrap_or_else(|_| Json::String(raw.into())),
        "prefs" | "agent_permissions" => {
            Json::parse(raw).unwrap_or_else(|_| Json::String(raw.into()))
        }
        _ => match parse_bool(raw) {
            Ok(b)
                if !matches!(
                    key,
                    "homepage"
                        | "search"
                        | "theme"
                        | "accent"
                        | "language"
                        | "privacy"
                        | "doh"
                        | "clear_on_exit"
                        | "density"
                        | "site_theme"
                        | "autoplay"
                        | "memory"
                        | "tab_sleep"
                        | "awake_tabs"
                        | "bookmarks_bar"
                        | "notifications"
                        | "download_dir"
                        | "backup_dir"
                        | "sleep_exceptions"
                        | "keep_cookies"
                        | "federated_search"
                        | "ai_endpoint"
                        | "ai_model"
                        | "update_channel"
                        | "blocker"
                        | "sync"
                        | "frame_rate"
                        | "translate_to"
                        | "locked"
                        | "ua_compat"
                        | "https_exceptions"
                ) =>
            {
                Json::Bool(b)
            }
            _ => Json::String(raw.into()),
        },
    }
}

/// The effective value of `key` as JSON.
pub fn get(config: &Config, key: &str) -> Option<Json> {
    Some(match key {
        "homepage" => Json::String(config.homepage.clone()),
        "search" => Json::String(config.search.clone()),
        "theme" => Json::String(theme_name(config.theme).into()),
        "accent" => Json::String(config.accent.clone()),
        "language" => Json::String(config.language.clone()),
        "privacy" => Json::String(privacy_name(config.privacy).into()),
        "restore_session" => Json::Bool(config.restore_session),
        "passwords" => Json::Bool(config.passwords),
        "drm" => Json::Bool(config.drm),
        "blocker" => Json::String(config.blocker.clone()),
        "doh" => Json::String(config.doh.clone()),
        "adblock" => Json::Bool(config.adblock),
        "vertical_tabs" => Json::Bool(config.vertical_tabs),
        "https_only" => Json::Bool(config.https_only),
        "safe_browsing" => Json::Bool(config.safe_browsing),
        "notifications" => Json::String(config.notifications.clone()),
        "full_urls" => Json::Bool(config.full_urls),
        "download_dir" => Json::String(config.download_dir.clone()),
        "backup_dir" => Json::String(config.backup_dir.clone()),
        "dblclick_close" => Json::Bool(config.dblclick_close),
        "search_bar" => Json::Bool(config.search_bar),
        "ui_text_scale" => Json::Number(f64::from(config.ui_text_scale)),
        "sleep_exceptions" => Json::String(config.sleep_exceptions.clone()),
        "keep_cookies" => Json::String(config.keep_cookies.clone()),
        "federated_search" => Json::String(config.federated_search.clone()),
        "ai_endpoint" => Json::String(config.ai_endpoint.clone()),
        "ai_model" => Json::String(config.ai_model.clone()),
        "backup_keep" => Json::Number(f64::from(config.backup_keep)),
        "backup_every" => Json::Number(f64::from(config.backup_every)),
        "update_channel" => Json::String(config.update_channel.clone()),
        "reduce_motion" => Json::Bool(config.reduce_motion),
        "density" => Json::String(config.density.clone()),
        "site_theme" => Json::String(config.site_theme.clone()),
        "bookmarks_bar" => Json::String(config.bookmarks_bar.clone()),
        "font_size" => Json::Number(f64::from(config.font_size)),
        "smooth_scrolling" => Json::Bool(config.smooth_scrolling),
        "warn_on_close" => Json::Bool(config.warn_on_close),
        "autoplay" => Json::String(config.autoplay.clone()),
        "memory" => Json::String(config.memory.clone()),
        "tab_sleep" => Json::String(config.tab_sleep.clone()),
        "awake_tabs" => Json::String(config.awake_tabs.clone()),
        "downloads_ask" => Json::Bool(config.downloads_ask),
        "pip_button" => Json::Bool(config.pip_button),
        "containers" => Json::Bool(config.containers),
        "translations" => Json::Bool(config.translations),
        "search_suggestions" => Json::Bool(config.search_suggestions),
        "ctrl_tab_recent" => Json::Bool(config.ctrl_tab_recent),
        "clear_on_exit" => Json::String(config.clear_on_exit.clone()),
        "daemon_port" => Json::Number(config.daemon_port as f64),
        "rdp_port" => Json::Number(config.rdp_port as f64),
        "shortcuts" => Json::Bool(config.shortcuts),
        "check_updates" => Json::Bool(config.check_updates),
        "auto_update" => Json::Bool(config.auto_update),
        "agent_permissions" => Json::Object(
            config
                .agent_permissions
                .iter()
                .map(|(k, v)| (k.clone(), Json::String(v.clone())))
                .collect(),
        ),
        "mica" => Json::Bool(config.mica),
        "primary_password" => Json::Bool(config.primary_password),
        "keep_error_log" => Json::Bool(config.keep_error_log),
        "daemon_token" => Json::Bool(config.daemon_token),
        "bookmarks_file" => Json::String(config.bookmarks_file.clone()),
        "sync" => Json::String(config.sync.clone()),
        "history_days" => Json::Number(f64::from(config.history_days)),
        "max_downloads" => Json::Number(f64::from(config.max_downloads)),
        "frame_rate" => Json::String(config.frame_rate.clone()),
        "translate_to" => Json::String(config.translate_to.clone()),
        "locked" => Json::String(config.locked.clone()),
        "ua_compat" => Json::String(config.ua_compat.clone()),
        "https_exceptions" => Json::String(config.https_exceptions.clone()),
        "update_speed_limit" => Json::Number(f64::from(config.update_speed_limit)),
        "prefs" => Json::Object(config.prefs.clone()),
        _ => return None,
    })
}

/// Theme as its config word.
pub fn theme_name(theme: Theme) -> &'static str {
    match theme {
        Theme::Dark => "dark",
        Theme::Light => "light",
        Theme::System => "system",
    }
}

/// Privacy level as its config word.
pub fn privacy_name(privacy: Privacy) -> &'static str {
    match privacy {
        Privacy::Balanced => "balanced",
        Privacy::Strict => "strict",
        Privacy::Paranoid => "paranoid",
    }
}

/// The effective search engine.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ActiveEngine {
    /// Name shown in Gecko's search settings.
    pub name: String,
    /// Query URL template (`{q}` = the terms).
    pub url: String,
    /// Whether Firefox ships it under `name` (otherwise the policies add it).
    pub built_in: bool,
}

/// The configured search engine: a known one, or a custom query URL (named
/// after its host); falls back to DuckDuckGo.
pub fn search_engine(config: &Config) -> ActiveEngine {
    if let Some(engine) = SEARCH_ENGINES.iter().find(|e| e.id == config.search) {
        return ActiveEngine {
            name: engine.name.into(),
            url: engine.url.into(),
            built_in: BUILT_IN_ENGINES.contains(&engine.id),
        };
    }
    if config.search.contains("{q}") && is_web_url(&config.search) {
        let host = config
            .search
            .split("://")
            .nth(1)
            .and_then(|rest| rest.split(['/', '?', ':']).next())
            .unwrap_or("Custom")
            .trim_start_matches("www.");
        return ActiveEngine {
            name: host.to_string(),
            url: config.search.clone(),
            built_in: false,
        };
    }
    let fallback = &SEARCH_ENGINES[0];
    ActiveEngine {
        name: fallback.name.into(),
        url: fallback.url.into(),
        built_in: true,
    }
}

/// The DoH resolver URL, or `None` when DoH is off.
pub fn doh_url(config: &Config) -> Option<String> {
    match config.doh.as_str() {
        "off" => None,
        id => Some(
            DOH_RESOLVERS
                .iter()
                .find(|(name, _)| *name == id)
                .map(|(_, url)| url.to_string())
                .unwrap_or_else(|| id.to_string()),
        ),
    }
}

/// Keys tied to one computer (ports, shortcuts, backup drive): never exported, never
/// imported — the same list as the settings page's export.
/// The settings key closest to a mistyped one (`memmory` → `memory`): at
/// most 2 edits away, or a key it starts.
pub fn closest_key(typed: &str) -> Option<&'static str> {
    let typed = typed.to_ascii_lowercase().replace('-', "_");
    KEYS.iter()
        .map(|doc| {
            let d = if doc.key.starts_with(typed.as_str()) && typed.len() >= 4 {
                0
            } else {
                edit_distance(&typed, doc.key)
            };
            (d, doc.key)
        })
        .filter(|(d, _)| *d <= 2)
        .min_by_key(|(d, _)| *d)
        .map(|(_, key)| key)
}

/// Levenshtein distance between two short strings.
fn edit_distance(a: &str, b: &str) -> usize {
    let b: Vec<char> = b.chars().collect();
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.chars().enumerate() {
        let mut prev = row[0];
        row[0] = i + 1;
        for (j, cb) in b.iter().enumerate() {
            let cur = row[j + 1];
            row[j + 1] = (prev + usize::from(ca != *cb)).min(row[j] + 1).min(cur + 1);
            prev = cur;
        }
    }
    row[b.len()]
}

pub const MACHINE_KEYS: &[&str] = &["daemon_port", "rdp_port", "shortcuts", "backup_dir"];

/// Pretty-print a config as an editable `config.json`, with a help block.
pub fn to_document(config: &Config) -> String {
    document(config, false)
}

/// The settings to carry to another computer: [`to_document`] without the
/// [`MACHINE_KEYS`].
pub fn export_document(config: &Config) -> String {
    document(config, true)
}

/// Apply the settings of an exported (or hand-written) document on top of
/// `current`: keys the document does not mention, unknown keys and the
/// [`MACHINE_KEYS`] are left alone; bad values become warnings.
pub fn import_document(current: &Config, text: &str) -> Result<(Config, Vec<String>), String> {
    let text = text.trim_start_matches('\u{feff}').trim();
    let Ok(Json::Object(map)) = Json::parse(text) else {
        return Err("not a JSON object (expected an exported OxideFox settings file)".into());
    };
    let mut config = current.clone();
    let mut warnings = Vec::new();
    let mut applied = 0;
    for (key, value) in &map {
        if key.starts_with('_') || MACHINE_KEYS.contains(&key.as_str()) {
            continue;
        }
        if !KEYS.iter().any(|doc| doc.key == key) {
            warnings.push(format!("{key}: unknown key, skipped"));
            continue;
        }
        match apply(&mut config, key, value) {
            Ok(()) => applied += 1,
            Err(err) => warnings.push(format!("{key}: {err}")),
        }
    }
    if applied == 0 {
        return Err(if warnings.is_empty() {
            "no setting to import".into()
        } else {
            format!("no setting to import ({})", warnings.join("; "))
        });
    }
    Ok((config, warnings))
}

fn document(config: &Config, portable: bool) -> String {
    let mut out = String::from("{\n");
    out.push_str("  \"_help\": \"OxideFox settings. Edit, save, restart OxideFox. Reference: oxidefox config keys\",\n");
    let mut lines = Vec::new();
    for doc in KEYS
        .iter()
        .filter(|doc| !portable || !MACHINE_KEYS.contains(&doc.key))
    {
        if let Some(value) = get(config, doc.key) {
            lines.push(format!("  \"{}\": {}", doc.key, pretty(&value, 2)));
        }
    }
    out.push_str(&lines.join(",\n"));
    out.push_str("\n}\n");
    out
}

fn pretty(value: &Json, indent: usize) -> String {
    match value {
        Json::Object(map) if map.is_empty() => "{}".into(),
        Json::Object(map) => {
            let pad = " ".repeat(indent + 2);
            let items: Vec<String> = map
                .iter()
                .map(|(k, v)| {
                    format!(
                        "{pad}{}: {}",
                        Json::String(k.clone()),
                        pretty(v, indent + 2)
                    )
                })
                .collect();
            format!("{{\n{}\n{}}}", items.join(",\n"), " ".repeat(indent))
        }
        other => other.to_string(),
    }
}

/// Validate and store `key = value` in the file at `path` (atomically).
/// Returns the new effective config.
pub fn set(path: &Path, key: &str, value: &Json) -> Result<Config, String> {
    let loaded = load(path);
    let mut config = loaded.config;
    apply(&mut config, key, value)?;
    if config.daemon_port == config.rdp_port {
        return Err("daemon_port and rdp_port must differ".into());
    }
    save(path, &config)?;
    Ok(config)
}

/// Write `config` to `path` atomically (temp file + rename).
pub fn save(path: &Path, config: &Config) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    }
    // A hand-edited file that no longer parses is kept aside instead of
    // being silently replaced, so the user's edits are never lost.
    if let Ok(text) = fs::read_to_string(path) {
        let text = text.trim_start_matches('\u{feff}').trim();
        if !text.is_empty() && !matches!(Json::parse(text), Ok(Json::Object(_))) {
            let _ = fs::copy(path, broken_copy(path));
        }
    }
    let before = path.is_file().then(|| load(path).config);
    crate::atomic::write(path, to_document(config))
        .map_err(|e| format!("{}: {e}", path.display()))?;
    if let Some(before) = before {
        record_changes(path, &changes(&before, config));
    }
    Ok(())
}

/// Lines kept in the settings history ([`history`]).
const HISTORY_LINES: usize = 60;

/// Longest value shown in a history line, in characters.
const HISTORY_VALUE_CHARS: usize = 40;

/// Where [`save`] notes what changed: `config-history.txt` beside the file.
pub fn history_path(path: &Path) -> PathBuf {
    path.with_file_name("config-history.txt")
}

/// A preset: its name, what it is for, and its `(key, value)` settings.
pub type Preset = (
    &'static str,
    &'static str,
    &'static [(&'static str, &'static str)],
);

/// Ready-made sets of settings: `(name, what it is for, [(key, value)])`,
/// applied by `oxidefox config preset <name>`. Values use the command-line
/// syntax of `oxidefox config set`.
pub const PRESETS: &[Preset] = &[
    (
        "daily",
        "everyday browsing signed in to Google: strict protection, maximum blocker, \
         encrypted DNS, the session restored",
        &[
            ("privacy", "strict"),
            ("adblock", "true"),
            ("blocker", "max"),
            ("https_only", "true"),
            ("safe_browsing", "true"),
            ("doh", "quad9"),
            ("memory", "saver"),
            ("tab_sleep", "off"),
            ("restore_session", "true"),
            ("passwords", "true"),
            ("clear_on_exit", "none"),
        ],
    ),
    (
        "dev",
        "web development: the same protection, full addresses, compact toolbars, \
         no search suggestions, recent-order Ctrl+Tab, a teal accent so it is never \
         mistaken for the everyday profile",
        &[
            ("privacy", "strict"),
            ("adblock", "true"),
            ("blocker", "max"),
            ("https_only", "true"),
            ("safe_browsing", "true"),
            ("doh", "quad9"),
            ("memory", "saver"),
            ("tab_sleep", "off"),
            ("restore_session", "true"),
            ("full_urls", "true"),
            ("density", "compact"),
            ("search_suggestions", "false"),
            ("ctrl_tab_recent", "true"),
            ("accent", "#0d9488"),
        ],
    ),
    (
        "paranoid",
        "the most protection: paranoid level (sign-ins and some sites break), \
         everything erased at exit, no suggestions, no saved passwords",
        &[
            ("privacy", "paranoid"),
            ("adblock", "true"),
            ("blocker", "max"),
            ("https_only", "true"),
            ("safe_browsing", "true"),
            ("doh", "quad9"),
            ("clear_on_exit", "all"),
            ("search_suggestions", "false"),
            ("passwords", "false"),
            ("restore_session", "false"),
            ("notifications", "block"),
            ("autoplay", "block_all"),
        ],
    ),
];

/// `config` with the preset `name` applied, or why not.
pub fn apply_preset(config: &Config, name: &str) -> Result<Config, String> {
    let (_, _, values) = PRESETS.iter().find(|(n, _, _)| *n == name).ok_or_else(|| {
        let names: Vec<&str> = PRESETS.iter().map(|(n, _, _)| *n).collect();
        format!("unknown preset '{name}' ({})", names.join(", "))
    })?;
    let mut out = config.clone();
    for (key, raw) in *values {
        apply(&mut out, key, &value_from_cli(key, raw)).map_err(|e| format!("{key}: {e}"))?;
    }
    Ok(out)
}

/// The protections `config` lowers below OxideFox's defaults, as
/// `(key, what it costs)`. A stronger choice than the default (paranoid,
/// for instance) is not listed.
pub fn weakened(config: &Config) -> Vec<(&'static str, &'static str)> {
    let mut out = Vec::new();
    if config.privacy == Privacy::Balanced {
        out.push((
            "privacy",
            "balanced level: fewer trackers and fingerprinting scripts blocked than with strict",
        ));
    }
    if !config.adblock {
        out.push((
            "adblock",
            "no content blocker: ads, trackers and malware domains load",
        ));
    } else if config.blocker == "lite" {
        out.push((
            "blocker",
            "uBlock Origin Lite: no dynamic filtering, fewer lists, cosmetic filters only where allowed",
        ));
    } else if config.blocker != "max" {
        out.push((
            "blocker",
            "standard lists: fewer trackers, cookie notices and annoyances blocked",
        ));
    }
    if !config.https_only {
        out.push(("https_only", "plain-HTTP pages load without asking"));
    }
    if !config.safe_browsing {
        out.push((
            "safe_browsing",
            "no warning before dangerous sites and downloads",
        ));
    }
    if config.doh == "off" {
        out.push((
            "doh",
            "DNS requests are not encrypted (your network or VPN provider sees each site)",
        ));
    }
    if config.sync != "off" {
        out.push((
            "sync",
            "Firefox Sync copies bookmarks, history and passwords (encrypted) to a server",
        ));
    }
    if !config.https_exceptions.is_empty() {
        out.push((
            "https_exceptions",
            "some sites load over plain HTTP, readable and modifiable on the network",
        ));
    }
    if !config.prefs.is_empty() {
        out.push(("prefs", "custom Gecko prefs can override any protection"));
    }
    out
}

/// The security score of `config` out of 100 and, for each lowered
/// protection (see [`weakened`]), `(key, what it costs, points lost, the
/// command that restores it)`. Every protection at its default scores 100.
pub fn security_report(
    config: &Config,
) -> (u8, Vec<(&'static str, &'static str, u8, &'static str)>) {
    let mut lost = 0u8;
    let items: Vec<_> = weakened(config)
        .into_iter()
        .map(|(key, cost)| {
            let (points, fix) = match key {
                "adblock" => (25, "oxidefox config set adblock true"),
                "safe_browsing" => (20, "oxidefox config set safe_browsing true"),
                "https_only" => (15, "oxidefox config set https_only true"),
                "privacy" => (10, "oxidefox config set privacy strict"),
                "doh" => (10, "oxidefox config set doh quad9"),
                "blocker" => (5, "oxidefox config set blocker max"),
                "sync" => (5, "oxidefox config set sync off"),
                "https_exceptions" => (5, "oxidefox config set https_exceptions \"\""),
                _ => (5, "oxidefox config set prefs \"{}\""),
            };
            lost = lost.saturating_add(points);
            (key, cost, points, fix)
        })
        .collect();
    (100u8.saturating_sub(lost), items)
}

/// Gecko prefs that guard a protection (O03): a custom `prefs` entry under
/// one of these prefixes is named on its own (`config set`, `doctor`), not
/// only as "custom prefs". `(prefix, what it guards)`.
pub const PROTECTION_PREFS: &[(&str, &str)] = &[
    ("security.sandbox.", "the content sandbox"),
    ("fission.", "site isolation"),
    ("security.ssl.", "TLS checks"),
    ("security.tls.", "TLS versions"),
    ("security.cert_pinning.", "certificate pinning"),
    ("security.OCSP.", "certificate revocation"),
    ("security.pki.", "certificate checks"),
    (
        "security.remote_settings.crlite",
        "certificate revocation (CRLite)",
    ),
    ("security.mixed_content.", "mixed-content blocking"),
    ("dom.security.https_only", "HTTPS-Only"),
    ("browser.safebrowsing.", "Safe Browsing"),
    ("network.trr.", "encrypted DNS"),
    ("network.cookie.cookieBehavior", "Total Cookie Protection"),
    ("privacy.trackingprotection.", "tracking protection"),
    (
        "privacy.fingerprintingProtection",
        "fingerprinting protection",
    ),
    ("xpinstall.signatures.required", "extension signatures"),
    ("extensions.install_origins", "extension install origins"),
    ("devtools.debugger.remote-enabled", "remote debugging"),
    ("network.IDN_show_punycode", "look-alike address display"),
];

/// The custom prefs of `config` that touch a protection, as
/// `(pref, what it guards)`, in key order (see [`PROTECTION_PREFS`]).
pub fn protection_prefs(config: &Config) -> Vec<(String, &'static str)> {
    config
        .prefs
        .keys()
        .filter_map(|key| {
            PROTECTION_PREFS
                .iter()
                .find(|(prefix, _)| key.starts_with(prefix))
                .map(|(_, what)| (key.clone(), *what))
        })
        .collect()
}

/// The keys `after` weakens compared with `before`.
pub fn newly_weakened(before: &Config, after: &Config) -> Vec<(&'static str, &'static str)> {
    let old: Vec<&str> = weakened(before).into_iter().map(|(k, _)| k).collect();
    weakened(after)
        .into_iter()
        .filter(|(k, _)| !old.contains(k))
        .collect()
}

/// The documented keys whose value differs, as `key: old -> new`; a change
/// that lowers a protection ends with ` (less protection)`.
pub fn changes(before: &Config, after: &Config) -> Vec<String> {
    let lowered: Vec<&str> = newly_weakened(before, after)
        .into_iter()
        .map(|(k, _)| k)
        .collect();
    let show = |v: Option<Json>| {
        let text = v.map(|v| v.to_string()).unwrap_or_else(|| "-".into());
        if text.chars().count() > HISTORY_VALUE_CHARS {
            let cut: String = text.chars().take(HISTORY_VALUE_CHARS - 1).collect();
            format!("{cut}…")
        } else {
            text
        }
    };
    KEYS.iter()
        .filter_map(|doc| {
            let (old, new) = (get(before, doc.key), get(after, doc.key));
            (old != new).then(|| {
                let mark = if lowered.contains(&doc.key) {
                    " (less protection)"
                } else {
                    ""
                };
                format!("{}: {} -> {}{mark}", doc.key, show(old), show(new))
            })
        })
        .collect()
}

/// Append `lines`, with the time, to the settings history of the config
/// file at `path`; the oldest lines go beyond [`HISTORY_LINES`]. Best effort.
pub fn record_changes(path: &Path, lines: &[String]) {
    if lines.is_empty() {
        return;
    }
    let file = history_path(path);
    let mut kept: Vec<String> = fs::read_to_string(&file)
        .unwrap_or_default()
        .lines()
        .map(str::to_string)
        .collect();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    let stamp = crate::resilience::timestamp(now);
    kept.extend(
        lines
            .iter()
            .map(|l| format!("{stamp} {}", l.replace(['\r', '\n'], " "))),
    );
    let skip = kept.len().saturating_sub(HISTORY_LINES);
    let _ = fs::write(&file, kept[skip..].join("\n") + "\n");
}

/// The settings history of the config file at `path`, newest first.
pub fn history(path: &Path) -> Vec<String> {
    let text = fs::read_to_string(history_path(path)).unwrap_or_default();
    text.lines().rev().map(str::to_string).collect()
}

/// Where [`save`] keeps an unreadable config file (`config.broken.json`).
pub fn broken_copy(path: &Path) -> PathBuf {
    path.with_extension("broken.json")
}

#[cfg(test)]
// Tests change one setting at a time on top of the defaults, for readability.
#[allow(clippy::field_reassign_with_default)]
mod tests {
    use super::*;

    #[test]
    fn custom_prefs_that_touch_a_protection_are_named() {
        let mut c = Config::default();
        assert!(protection_prefs(&c).is_empty());
        c.prefs
            .insert("browser.tabs.warnOnClose".into(), Json::Bool(false));
        assert!(
            protection_prefs(&c).is_empty(),
            "a harmless pref is not named"
        );
        c.prefs
            .insert("security.sandbox.content.level".into(), Json::Number(2.0));
        c.prefs
            .insert("xpinstall.signatures.required".into(), Json::Bool(false));
        assert_eq!(
            protection_prefs(&c),
            vec![
                (
                    "security.sandbox.content.level".to_string(),
                    "the content sandbox"
                ),
                (
                    "xpinstall.signatures.required".to_string(),
                    "extension signatures"
                ),
            ]
        );
        // Every prefix names a real pref family: no empty or duplicate entry.
        let mut seen = std::collections::BTreeSet::new();
        for (prefix, what) in PROTECTION_PREFS {
            assert!(!prefix.is_empty() && !what.is_empty());
            assert!(seen.insert(*prefix), "{prefix} twice");
        }
    }

    #[test]
    fn the_new_settings_validate_their_values() {
        let mut c = Config::default();
        assert_eq!(c.sync, "off");
        for (key, good, bad) in [
            ("sync", "https://sync.example/token/1.0/sync/1.5", "ftp://x"),
            ("frame_rate", "30", "144"),
            ("translate_to", "de", "klingon"),
            ("history_days", "90", "-1"),
            ("update_speed_limit", "500", "70000"),
            ("locked", "privacy, adblock", "locked"),
            ("ua_compat", "bank.example", "a b/c"),
            ("https_exceptions", "printer.lan", "a/b c"),
            ("mica", "true", "maybe"),
            ("primary_password", "true", "maybe"),
            ("keep_error_log", "true", "maybe"),
            ("daemon_token", "true", "maybe"),
            ("max_downloads", "3", "21"),
            (
                "bookmarks_file",
                "/home/me/Dropbox/bookmarks.html",
                "bookmarks.txt",
            ),
        ] {
            let raw = |s: &str| value_from_cli(key, s);
            assert!(apply(&mut c, key, &raw(good)).is_ok(), "{key} = {good}");
            assert!(apply(&mut c, key, &raw(bad)).is_err(), "{key} = {bad}");
            assert!(get(&c, key).is_some(), "{key} readable");
        }
        assert!(apply(&mut c, "locked", &Json::String("nope".into())).is_err());
        assert_eq!(locked_keys(&c), vec!["privacy", "adblock"]);
        apply(&mut c, "sync", &Json::String("Mozilla".into())).unwrap();
        assert_eq!(c.sync, "mozilla");
        assert!(weakened(&c).iter().any(|(k, _)| *k == "sync"));
        assert!(weakened(&c).iter().any(|(k, _)| *k == "https_exceptions"));
        assert_eq!(https_exception_hosts(&c), vec!["printer.lan"]);
        assert_eq!(ua_compat_hosts(&c), vec!["bank.example"]);
    }

    #[test]
    fn a_preset_is_one_atomic_write_with_one_history_line_per_key() {
        let dir = std::env::temp_dir().join(format!("oxidefox-preset-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let file = dir.join("config.json");
        save(&file, &Config::default()).unwrap();
        let before = load(&file).config;
        let after = apply_preset(&before, "paranoid").unwrap();
        let changed = changes(&before, &after);
        assert!(!changed.is_empty());
        save(&file, &after).unwrap();
        assert!(
            !file.with_extension("json.tmp").exists(),
            "no temporary file left"
        );
        assert_eq!(load(&file).config, after);
        let lines = fs::read_to_string(history_path(&file)).unwrap();
        assert_eq!(lines.lines().count(), changed.len());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn ai_endpoint_and_model_are_checked() {
        let mut c = Config::default();
        let s = |v: &str| Json::String(v.into());
        apply(&mut c, "ai_endpoint", &s(" https://api.openai.com/v1/ ")).unwrap();
        assert_eq!(c.ai_endpoint, "https://api.openai.com/v1");
        apply(&mut c, "ai_endpoint", &s("http://localhost:11434/v1")).unwrap();
        apply(&mut c, "ai_endpoint", &s("http://127.0.0.1:1234/v1")).unwrap();
        for bad in [
            "http://api.openai.com/v1",
            "http://localhost.evil.example/v1",
            "ftp://x",
            "https://",
            "https://user:sk-123@api.example/v1",
            "https://a b",
        ] {
            assert!(apply(&mut c, "ai_endpoint", &s(bad)).is_err(), "{bad}");
        }
        apply(&mut c, "ai_endpoint", &s("")).unwrap();
        assert_eq!(c.ai_endpoint, "");
        apply(
            &mut c,
            "ai_model",
            &s("meta-llama/llama-3.3-70b-instruct:free"),
        )
        .unwrap();
        assert!(apply(&mut c, "ai_model", &s("rm -rf")).is_err());
        assert_eq!(value_from_cli("ai_model", "true"), s("true"));
    }

    #[test]
    fn federated_search_takes_shortcut_words_only() {
        let mut c = Config::default();
        assert_eq!(federated_shortcuts(&c), vec!["w", "gh", "so", "mdn", "yt"]);
        apply(
            &mut c,
            "federated_search",
            &Json::String("!W @gh,  gh so".into()),
        )
        .unwrap();
        assert_eq!(c.federated_search, "w, gh, so");
        assert!(apply(
            &mut c,
            "federated_search",
            &Json::String("a b c d e f".into())
        )
        .is_err());
        assert!(apply(&mut c, "federated_search", &Json::String("x/y".into())).is_err());
        apply(&mut c, "federated_search", &Json::String(String::new())).unwrap();
        assert!(federated_shortcuts(&c).is_empty());
    }

    #[test]
    fn the_defaults_protect_and_never_install_anything_unasked() {
        let c = Config::default();
        assert!(
            !c.auto_update,
            "updates are announced, never installed unasked"
        );
        assert!(c.check_updates);
        assert_eq!(c.privacy, Privacy::Strict);
        assert_eq!(c.blocker, "max");
        assert_eq!(c.doh, "quad9");
        assert_eq!(c.tab_sleep, "off", "no tab is unloaded by default");
        assert!(c.adblock && c.https_only && c.safe_browsing);
        assert!(weakened(&c).is_empty());
    }

    #[test]
    fn the_security_score_counts_each_lowered_protection_once() {
        let (score, items) = security_report(&Config::default());
        assert_eq!((score, items.len()), (100, 0), "the defaults score 100");
        let mut c = Config::default();
        c.https_only = false;
        c.safe_browsing = false;
        c.doh = "off".into();
        let (score, items) = security_report(&c);
        assert_eq!(score, 55);
        let keys: Vec<&str> = items.iter().map(|i| i.0).collect();
        assert_eq!(keys, ["https_only", "safe_browsing", "doh"]);
        // Every fix is a command that the config accepts and that restores
        // the protection.
        for (key, _, _, fix) in &items {
            // As the shell would hand it over: the quotes removed.
            let raw = fix.rsplit(' ').next().unwrap().trim_matches('"');
            let mut fixed = c.clone();
            apply(&mut fixed, key, &value_from_cli(key, raw)).unwrap();
            assert!(!weakened(&fixed).iter().any(|(k, _)| k == key), "{fix}");
        }
        let mut worst = Config::default();
        worst.adblock = false;
        worst.https_only = false;
        worst.safe_browsing = false;
        worst.privacy = Privacy::Balanced;
        worst.doh = "off".into();
        worst.sync = "mozilla".into();
        worst.https_exceptions = "router.home".into();
        worst.prefs.insert("a.b".into(), Json::Bool(true));
        for (key, _, _, fix) in security_report(&worst).1 {
            let raw = fix.rsplit(' ').next().unwrap().trim_matches('"');
            let mut fixed = worst.clone();
            apply(&mut fixed, key, &value_from_cli(key, raw)).unwrap();
            assert!(!weakened(&fixed).iter().any(|(k, _)| *k == key), "{fix}");
        }
        assert!(security_report(&worst).0 <= 15);
    }

    #[test]
    fn presets_hold_only_valid_keys_and_never_weaken_the_defaults() {
        for (name, about, values) in PRESETS {
            assert!(!about.is_empty());
            for (key, _) in *values {
                assert!(KEYS.iter().any(|d| d.key == *key), "{name}: {key}");
            }
            let applied = apply_preset(&Config::default(), name).unwrap();
            assert!(weakened(&applied).is_empty(), "{name}");
        }
        let paranoid = apply_preset(&Config::default(), "paranoid").unwrap();
        assert_eq!(paranoid.privacy, Privacy::Paranoid);
        assert_eq!(paranoid.clear_on_exit, "all");
        assert!(apply_preset(&Config::default(), "nope")
            .unwrap_err()
            .contains("daily, dev, paranoid"));
    }

    #[test]
    fn lowering_a_protection_is_detected_and_marked() {
        let base = Config::default();
        assert!(weakened(&base).is_empty(), "the defaults are the reference");
        let mut low = base.clone();
        low.privacy = Privacy::Balanced;
        low.https_only = false;
        low.blocker = "standard".into();
        low.doh = "off".into();
        let keys: Vec<&str> = newly_weakened(&base, &low)
            .into_iter()
            .map(|(k, _)| k)
            .collect();
        assert_eq!(keys, vec!["privacy", "blocker", "https_only", "doh"]);
        let lines = changes(&base, &low);
        assert!(lines
            .iter()
            .any(|l| l.starts_with("https_only:") && l.ends_with("(less protection)")));
        // Raising it back is not marked.
        assert!(changes(&low, &base)
            .iter()
            .all(|l| !l.contains("less protection")));
        let mut stronger = base.clone();
        stronger.privacy = Privacy::Paranoid;
        assert!(weakened(&stronger).is_empty());
        let mut none = base;
        none.adblock = false;
        assert_eq!(weakened(&none)[0].0, "adblock");
    }

    #[test]
    fn saving_notes_each_changed_setting_in_the_history() {
        let dir = std::env::temp_dir().join(format!("oxidefox-cfg-history-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let file = dir.join("config.json");
        // A first save (no file yet) has nothing to compare with.
        save(&file, &Config::default()).unwrap();
        assert!(history(&file).is_empty());
        let mut next = Config::default();
        next.theme = Theme::Light;
        next.font_size = 18;
        save(&file, &next).unwrap();
        // Saving the same values again adds nothing.
        save(&file, &next).unwrap();
        let lines = history(&file);
        assert_eq!(lines.len(), 2, "{lines:?}");
        assert!(
            lines
                .iter()
                .any(|l| l.ends_with(" theme: \"dark\" -> \"light\"")),
            "{lines:?}"
        );
        assert!(
            lines.iter().any(|l| l.ends_with(" font_size: 16 -> 18")),
            "{lines:?}"
        );
        for _ in 0..HISTORY_LINES {
            record_changes(&file, &["x".into()]);
        }
        assert_eq!(history(&file).len(), HISTORY_LINES);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn saving_over_a_broken_file_keeps_a_copy() {
        let dir =
            std::env::temp_dir().join(format!("oxidefox-config-broken-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("config.json");
        fs::write(&file, "{ \"theme\": \"light\", oops").unwrap();
        save(&file, &Config::default()).unwrap();
        assert_eq!(
            fs::read_to_string(broken_copy(&file)).unwrap(),
            "{ \"theme\": \"light\", oops"
        );
        assert_eq!(load(&file).config, Config::default());
        // A valid file is simply replaced.
        fs::remove_file(broken_copy(&file)).unwrap();
        save(&file, &Config::default()).unwrap();
        assert!(!broken_copy(&file).exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn empty_and_missing_mean_defaults() {
        assert_eq!(parse("").config, Config::default());
        assert_eq!(parse("\u{feff}{}").config, Config::default());
        let missing = load(Path::new("/definitely/not/here/config.json"));
        assert_eq!(missing.config, Config::default());
        assert!(missing.warnings.is_empty());
    }

    #[test]
    fn valid_values_apply_and_invalid_ones_fall_back_with_warnings() {
        let loaded = parse(
            r##"{
              "_comment": "ignored",
              "theme": "light", "accent": "#00AAFF", "search": "Qwant",
              "language": "fr", "privacy": "strict", "drm": "yes",
              "doh": "quad9", "daemon_port": 9600, "homepage": "https://example.org/",
              "prefs": {"browser.tabs.loadInBackground": false, "layout.css.devPixelsPerPx": "1.25"},
              "vertical_tabs": 3, "rdp_port": 80, "colour": "red", "homepage2": 1
            }"##,
        );
        let c = &loaded.config;
        assert_eq!(c.theme, Theme::Light);
        assert_eq!(c.accent, "#00aaff");
        assert_eq!(c.search, "qwant");
        assert!(c.https_only);
        assert_eq!(c.clear_on_exit, "none");
        assert_eq!(c.language, "fr");
        assert_eq!(c.privacy, Privacy::Strict);
        assert!(c.drm);
        assert_eq!(
            doh_url(c).as_deref(),
            Some("https://dns.quad9.net/dns-query")
        );
        assert_eq!(c.daemon_port, 9600);
        assert_eq!(c.homepage, "https://example.org/");
        assert_eq!(c.prefs.len(), 2);
        assert!(c.vertical_tabs, "invalid bool falls back to the default");
        assert_eq!(c.rdp_port, DEFAULT_RDP_PORT, "privileged port refused");
        let joined = loaded.warnings.join(" | ");
        assert_eq!(loaded.warnings.len(), 4, "{joined}");
        assert!(joined.contains("colour: unknown key"));
        assert!(joined.contains("rdp_port"));
    }

    #[test]
    fn broken_json_is_a_warning_not_a_failure() {
        let loaded = parse("{ \"theme\": ");
        assert_eq!(loaded.config, Config::default());
        assert!(loaded.warnings[0].contains("not valid JSON"));
    }

    #[test]
    fn rejects_bad_values() {
        let mut c = Config::default();
        for (key, value) in [
            ("accent", "red"),
            ("homepage", "javascript:alert(1)"),
            ("language", "français"),
            ("doh", "http://insecure"),
            ("search", "altavista"),
        ] {
            assert!(
                apply(&mut c, key, &Json::String(value.into())).is_err(),
                "{key}={value}"
            );
        }
        let bad_pref = Json::parse(r#"{"a b": 1}"#).unwrap();
        assert!(apply(&mut c, "prefs", &bad_pref).is_err());
        assert_eq!(c, Config::default());
    }

    #[test]
    fn document_round_trips() {
        let mut c = Config::default();
        c.theme = Theme::System;
        c.accent = "#10b981".into();
        c.prefs
            .insert("general.smoothScroll".into(), Json::Bool(false));
        let loaded = parse(&to_document(&c));
        assert!(loaded.warnings.is_empty(), "{:?}", loaded.warnings);
        assert_eq!(loaded.config, c);
        for doc in KEYS {
            assert!(get(&c, doc.key).is_some(), "{} has no getter", doc.key);
        }
    }

    #[test]
    fn set_validates_and_persists() {
        let dir = std::env::temp_dir().join(format!("oxidefox-config-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let path = config_path(&dir);
        set(&path, "theme", &value_from_cli("theme", "light")).unwrap();
        set(&path, "drm", &value_from_cli("drm", "on")).unwrap();
        set(&path, "daemon_port", &value_from_cli("daemon_port", "9700")).unwrap();
        assert!(set(&path, "accent", &value_from_cli("accent", "nope")).is_err());
        assert!(set(&path, "rdp_port", &value_from_cli("rdp_port", "9700")).is_err());
        let c = load(&path).config;
        assert_eq!((c.theme, c.drm, c.daemon_port), (Theme::Light, true, 9700));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn locale_tags() {
        for ok in ["fr", "en-US", "pt-BR", "zh-Hant", "ast"] {
            assert!(is_locale(ok), "{ok}");
        }
        for bad in ["", "f", "french!", "en_US", "e1"] {
            assert!(!is_locale(bad), "{bad}");
        }
    }

    #[test]
    fn custom_search_urls_and_new_privacy_keys() {
        let mut c = Config::default();
        apply(
            &mut c,
            "search",
            &Json::String("https://www.example.org/find?q=%s".into()),
        )
        .unwrap();
        let engine = search_engine(&c);
        assert_eq!(engine.name, "example.org");
        assert_eq!(engine.url, "https://www.example.org/find?q={q}");
        assert!(!engine.built_in);
        assert!(apply(
            &mut c,
            "search",
            &Json::String("https://no-placeholder.org/".into())
        )
        .is_err());
        apply(&mut c, "search", &Json::String("Google".into())).unwrap();
        assert!(search_engine(&c).built_in);
        apply(&mut c, "search", &Json::String("qwant".into())).unwrap();
        assert!(!search_engine(&c).built_in, "Qwant is added by policy");

        apply(&mut c, "clear_on_exit", &Json::String("All".into())).unwrap();
        assert_eq!(c.clear_on_exit, "all");
        assert!(apply(&mut c, "clear_on_exit", &Json::String("everything".into())).is_err());
        apply(&mut c, "https_only", &value_from_cli("https_only", "non")).unwrap();
        apply(&mut c, "density", &Json::String("Compact".into())).unwrap();
        assert!(apply(&mut c, "density", &Json::String("tiny".into())).is_err());
        apply(&mut c, "site_theme", &value_from_cli("site_theme", "Dark")).unwrap();
        assert_eq!(c.site_theme, "dark");
        assert!(apply(&mut c, "site_theme", &Json::String("sepia".into())).is_err());
        apply(&mut c, "autoplay", &value_from_cli("autoplay", "block_all")).unwrap();
        assert_eq!(c.autoplay, "block_all");
        assert!(apply(&mut c, "autoplay", &Json::String("sometimes".into())).is_err());
        assert_eq!((c.memory.as_str(), tab_sleep_minutes(&c)), ("saver", 0));
        // Other programs on the PC need the daemon's token unless the user
        // turns it off.
        assert!(c.daemon_token, "daemon_token is on by default");
        assert_eq!((c.privacy, c.blocker.as_str()), (Privacy::Strict, "max"));
        apply(&mut c, "privacy", &value_from_cli("privacy", "Paranoid")).unwrap();
        assert_eq!(c.privacy, Privacy::Paranoid);
        apply(&mut c, "blocker", &value_from_cli("blocker", "standard")).unwrap();
        assert!(apply(&mut c, "blocker", &Json::String("off".into())).is_err());
        apply(&mut c, "memory", &value_from_cli("memory", "extreme")).unwrap();
        apply(&mut c, "tab_sleep", &value_from_cli("tab_sleep", "10m")).unwrap();
        assert_eq!(awake_tabs_limit(&c), 0, "no budget by default");
        for (raw, n) in [("10", 10), ("20", 20), ("off", 0), ("5", 5)] {
            apply(&mut c, "awake_tabs", &value_from_cli("awake_tabs", raw)).unwrap();
            assert_eq!(awake_tabs_limit(&c), n, "{raw}");
        }
        // A hand-written number or false in config.json is understood too.
        apply(&mut c, "awake_tabs", &Json::Number(10.0)).unwrap();
        assert_eq!(awake_tabs_limit(&c), 10);
        apply(&mut c, "awake_tabs", &Json::Bool(false)).unwrap();
        assert_eq!(awake_tabs_limit(&c), 0);
        assert!(apply(&mut c, "awake_tabs", &Json::String("3".into())).is_err());
        assert_eq!((c.memory.as_str(), tab_sleep_minutes(&c)), ("extreme", 10));
        assert!(apply(&mut c, "memory", &Json::String("huge".into())).is_err());
        assert!(apply(&mut c, "tab_sleep", &Json::String("5m".into())).is_err());
        apply(
            &mut c,
            "downloads_ask",
            &value_from_cli("downloads_ask", "true"),
        )
        .unwrap();
        apply(&mut c, "notifications", &Json::String("block".into())).unwrap();
        assert!(apply(&mut c, "notifications", &Json::String("never".into())).is_err());
        apply(&mut c, "safe_browsing", &Json::Bool(false)).unwrap();
        apply(&mut c, "full_urls", &Json::Bool(true)).unwrap();
        assert!(c.notifications == "block" && !c.safe_browsing && c.full_urls);
        apply(
            &mut c,
            "download_dir",
            &Json::String("D:\\Téléchargements".into()),
        )
        .unwrap();
        assert_eq!(c.download_dir, "D:\\Téléchargements");
        assert!(apply(&mut c, "download_dir", &Json::String("relative/dir".into())).is_err());
        apply(&mut c, "download_dir", &Json::String(String::new())).unwrap();
        apply(
            &mut c,
            "ui_text_scale",
            &value_from_cli("ui_text_scale", "125"),
        )
        .unwrap();
        assert_eq!(c.ui_text_scale, 125);
        assert!(apply(&mut c, "ui_text_scale", &Json::Number(250.0)).is_err());
        apply(
            &mut c,
            "sleep_exceptions",
            &Json::String("Mail.Example.org, https://music.example/ mail.example.org".into()),
        )
        .unwrap();
        assert_eq!(c.sleep_exceptions, "mail.example.org, music.example");
        assert_eq!(sleep_exception_hosts(&c).len(), 2);
        assert!(apply(
            &mut c,
            "sleep_exceptions",
            &Json::String("bad host!".into())
        )
        .is_err());
        apply(&mut c, "backup_keep", &value_from_cli("backup_keep", "10")).unwrap();
        assert!(apply(&mut c, "backup_every", &Json::Number(0.0)).is_err());
        apply(
            &mut c,
            "update_channel",
            &value_from_cli("update_channel", "stable"),
        )
        .unwrap();
        assert_eq!((c.backup_keep, c.update_channel.as_str()), (10, "stable"));
        apply(&mut c, "pip_button", &Json::Bool(false)).unwrap();
        assert!(c.downloads_ask && !c.pip_button);
        apply(&mut c, "containers", &Json::Bool(false)).unwrap();
        apply(
            &mut c,
            "translations",
            &value_from_cli("translations", "false"),
        )
        .unwrap();
        assert!(!c.containers && !c.translations);
        apply(&mut c, "bookmarks_bar", &Json::String("always".into())).unwrap();
        apply(&mut c, "font_size", &value_from_cli("font_size", "18")).unwrap();
        assert_eq!(c.font_size, 18);
        assert!(apply(&mut c, "font_size", &Json::Number(64.0)).is_err());
        apply(&mut c, "smooth_scrolling", &Json::Bool(false)).unwrap();
        apply(
            &mut c,
            "warn_on_close",
            &value_from_cli("warn_on_close", "false"),
        )
        .unwrap();
        apply(&mut c, "ctrl_tab_recent", &Json::Bool(true)).unwrap();
        assert!(!c.warn_on_close && c.ctrl_tab_recent);
        apply(&mut c, "search_suggestions", &Json::Bool(false)).unwrap();
        assert!(!c.search_suggestions);
        assert!(apply(&mut c, "ctrl_tab_recent", &Json::String("maybe".into())).is_err());
        assert!(!c.https_only);
        assert_eq!(
            value_from_cli("clear_on_exit", "none"),
            Json::String("none".into())
        );
        let doc = to_document(&c);
        let reparsed = parse(&doc);
        assert!(reparsed.warnings.is_empty(), "{:?}", reparsed.warnings);
        assert_eq!(reparsed.config, c);
    }

    #[test]
    fn export_then_import_carries_settings_but_not_machine_keys() {
        let mut mine = Config::default();
        mine.theme = Theme::Light;
        mine.accent = "#10b981".into();
        mine.daemon_port = 9600;
        let exported = export_document(&mine);
        assert!(!exported.contains("daemon_port") && exported.contains("\"theme\": \"light\""));
        let mut other = Config::default();
        other.daemon_port = 9700;
        let (merged, warnings) = import_document(&other, &exported).unwrap();
        assert!(warnings.is_empty(), "{warnings:?}");
        assert_eq!(merged.theme, Theme::Light);
        assert_eq!(merged.accent, "#10b981");
        assert_eq!(merged.daemon_port, 9700);
        // Partial and partly wrong files: the good keys still apply.
        let (partial, warnings) =
            import_document(&other, r#"{"search": "qwant", "font_size": 99, "warp": 1}"#).unwrap();
        assert_eq!(partial.search, "qwant");
        assert_eq!(partial.font_size, other.font_size);
        assert_eq!(warnings.len(), 2);
        assert!(import_document(&other, "[1, 2]").is_err());
        assert!(import_document(&other, r#"{"rdp_port": 1}"#).is_err());
    }

    #[test]
    fn https_exceptions_are_host_names_whatever_the_case() {
        let mut c = Config::default();
        apply(
            &mut c,
            "https_exceptions",
            &Json::String("HTTP://Router.Home/, router.home printer.LAN".into()),
        )
        .unwrap();
        assert_eq!(c.https_exceptions, "router.home, printer.lan");
        assert!(apply(&mut c, "https_exceptions", &Json::String("a b/c".into())).is_err());
    }

    #[test]
    fn a_mistyped_key_gets_a_suggestion() {
        assert_eq!(closest_key("memmory"), Some("memory"));
        assert_eq!(closest_key("MEMORY"), Some("memory"));
        assert_eq!(closest_key("search-bar"), Some("search_bar"));
        assert_eq!(closest_key("https_except"), Some("https_exceptions"));
        assert_eq!(closest_key("zzzzzzzz"), None);
    }
}
