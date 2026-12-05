//! Turn a [`Config`] into the generated parts of a profile: `user.js` prefs,
//! the `userChrome.css` palette, and the enterprise policies (including the
//! HUD's `storage.managed` block).
//!
//! Everything here is a pure function of the configuration, so the output is
//! deterministic and unit-testable.

use std::collections::BTreeMap;

use oxidefox_protocol::json::Json;

use crate::config::{self, Config, Privacy, Theme};
use crate::profile::EXTENSION_ID;

/// The uBlock Origin add-on id.
pub const UBLOCK_ID: &str = "uBlock0@raymondhill.net";
/// uBlock Origin's latest signed release on addons.mozilla.org.
pub const UBLOCK_URL: &str =
    "https://addons.mozilla.org/firefox/downloads/latest/ublock-origin/latest.xpi";
/// Marks the HUD as a distribution add-on (see [`prefs`]).
pub const DISTRO_PREF: &str = "extensions.installedDistroAddon.oxidefox@oxidefox.dev";
/// Release feed the start page checks for updates.
pub const RELEASES_API: &str =
    "https://api.github.com/repos/Pineapple-Dev-s/oxidefox/releases?per_page=5";

/// The release this binary belongs to: the tag the release workflow builds
/// (`OXIDEFOX_RELEASE`, e.g. `v0.4.0-preview.1`), else the crate version.
pub fn release_version() -> &'static str {
    option_env!("OXIDEFOX_RELEASE")
        .filter(|v| !v.is_empty())
        .unwrap_or(env!("CARGO_PKG_VERSION"))
}

/// A pref value.
#[derive(Clone, Debug, PartialEq)]
pub enum Pref {
    /// `true` / `false`.
    Bool(bool),
    /// An integer.
    Int(i64),
    /// A string.
    Str(String),
}

impl Pref {
    fn literal(&self) -> String {
        match self {
            Pref::Bool(b) => b.to_string(),
            Pref::Int(n) => n.to_string(),
            Pref::Str(s) => Json::String(s.clone()).to_string(),
        }
    }
}

fn s(v: &str) -> Pref {
    Pref::Str(v.to_string())
}

/// Gecko prefs for a `memory` level. `standard` keeps Firefox's defaults.
///
/// `saver` removes memory that buys little: the spare pre-launched content
/// process, the preloaded new tab, tab warming, page thumbnails, the local
/// AI (ML) engine, Firefox Suggest's data, a deep back/forward cache, long
/// undo lists, processes kept alive for closed sites, link prefetching and
/// speculative connections; tabs unload early when the system runs low, and
/// the refresh driver follows the display instead of a fixed 120 Hz.
///
/// `extreme` adds: two shared content processes (none kept alive idle),
/// site isolation only for
/// high-value sites (those with logins), no back/forward page cache, no
/// background reader-mode parsing, no tab hover thumbnails and a 256 MB
/// image cache cap.
pub fn memory_prefs(level: &str) -> Vec<(&'static str, Pref)> {
    if level == "standard" {
        return Vec::new();
    }
    let extreme = level == "extreme";
    let mut out: Vec<(&'static str, Pref)> = vec![
        ("dom.ipc.processPrelaunch.enabled", Pref::Bool(false)),
        ("browser.newtab.preload", Pref::Bool(false)),
        ("browser.tabs.remote.warmup.enabled", Pref::Bool(false)),
        (
            "browser.pagethumbnails.capturing_disabled",
            Pref::Bool(true),
        ),
        ("browser.ml.enable", Pref::Bool(false)),
        ("browser.ml.chat.enabled", Pref::Bool(false)),
        ("browser.ml.linkPreview.enabled", Pref::Bool(false)),
        ("browser.tabs.groups.smart.enabled", Pref::Bool(false)),
        ("browser.urlbar.quicksuggest.enabled", Pref::Bool(false)),
        ("layout.frame_rate", Pref::Int(-1)),
        ("browser.tabs.unloadOnLowMemory", Pref::Bool(true)),
        (
            "browser.low_commit_space_threshold_mb",
            Pref::Int(if extreme { 1536 } else { 768 }),
        ),
        (
            "browser.tabs.min_inactive_duration_before_unload",
            Pref::Int(if extreme { 120_000 } else { 300_000 }),
        ),
        (
            "browser.sessionhistory.max_total_viewers",
            Pref::Int(if extreme { 0 } else { 2 }),
        ),
        (
            "browser.sessionstore.max_tabs_undo",
            Pref::Int(if extreme { 5 } else { 10 }),
        ),
        ("browser.sessionstore.max_windows_undo", Pref::Int(1)),
        // Closed sites give their process back instead of keeping it as a
        // cache for the next visit.
        (
            "dom.ipc.keepProcessesAlive.webIsolated.perOrigin",
            Pref::Int(0),
        ),
        // No pages fetched in the background "in case" (link prefetch and
        // speculative connections cost memory, data and battery).
        ("network.prefetch-next", Pref::Bool(false)),
        ("network.http.speculative-parallel-limit", Pref::Int(0)),
        (
            "browser.places.speculativeConnect.enabled",
            Pref::Bool(false),
        ),
        (
            "browser.urlbar.speculativeConnect.enabled",
            Pref::Bool(false),
        ),
        // A fixed 256 MB disk cache instead of "smart" sizing (up to 1 GB),
        // and session saves every 30 s instead of 15 s (fewer disk writes
        // and wake-ups on battery).
        ("browser.cache.disk.smart_size.enabled", Pref::Bool(false)),
        ("browser.cache.disk.capacity", Pref::Int(262_144)),
        ("browser.sessionstore.interval", Pref::Int(30_000)),
    ];
    if extreme {
        out.extend([
            ("dom.ipc.processCount", Pref::Int(2)),
            ("dom.ipc.keepProcessesAlive.web", Pref::Int(0)),
            ("fission.webContentIsolationStrategy", Pref::Int(2)),
            ("reader.parse-on-load.enabled", Pref::Bool(false)),
            (
                "browser.tabs.hoverPreview.showThumbnails",
                Pref::Bool(false),
            ),
            ("image.mem.surfacecache.max_size_kb", Pref::Int(262_144)),
        ]);
    }
    out
}

/// The prefs implied by `config`, in write order.
pub fn prefs(config: &Config) -> Vec<(&'static str, Pref)> {
    let mut out: Vec<(&'static str, Pref)> = Vec::new();
    let strict = config.privacy == Privacy::Strict;

    // Start-up and session.
    out.push((
        "browser.startup.page",
        Pref::Int(if config.restore_session { 3 } else { 1 }),
    ));
    out.push((
        "browser.sessionstore.resume_from_crash",
        Pref::Bool(config.restore_session),
    ));
    out.push(("browser.tabs.warnOnClose", Pref::Bool(config.warn_on_close)));
    // 0 allow, 1 block audible, 5 block all.
    let autoplay = match config.autoplay.as_str() {
        "allow" => 0,
        "block_all" => 5,
        _ => 1,
    };
    out.push(("media.autoplay.default", Pref::Int(autoplay)));
    out.push((
        "browser.download.useDownloadDir",
        Pref::Bool(!config.downloads_ask),
    ));
    out.push((
        "media.videocontrols.picture-in-picture.video-toggle.enabled",
        Pref::Bool(config.pip_button),
    ));
    out.push(("privacy.userContext.enabled", Pref::Bool(config.containers)));
    out.push((
        "privacy.userContext.ui.enabled",
        Pref::Bool(config.containers),
    ));
    out.push((
        "browser.translations.enable",
        Pref::Bool(config.translations),
    ));
    out.extend(memory_prefs(&config.memory));
    out.push((
        "browser.search.suggest.enabled",
        Pref::Bool(config.search_suggestions),
    ));
    out.push((
        "browser.urlbar.suggest.searches",
        Pref::Bool(config.search_suggestions),
    ));
    out.push((
        "browser.warnOnQuitShortcut",
        Pref::Bool(config.warn_on_close),
    ));
    out.push((
        "browser.ctrlTab.sortByRecentlyUsed",
        Pref::Bool(config.ctrl_tab_recent),
    ));
    if config.homepage != "start" {
        out.push(("browser.startup.homepage", s(&config.homepage)));
    }
    // The HUD provides the start page and the new tab page. Keep Gecko's new
    // tab machinery on so the override is honoured, and mark the HUD as a
    // distribution add-on: Firefox then skips the "an extension changed your
    // new tab page — keep / disable" doorhanger, whose "disable" would turn
    // the whole HUD off (ExtensionControlledPopup.userHasConfirmed).
    out.push(("browser.newtabpage.enabled", Pref::Bool(true)));
    out.push((DISTRO_PREF, Pref::Bool(true)));

    // Theme.
    let (theme_id, scheme, devtools) = match config.theme {
        Theme::Dark => ("firefox-compact-dark@mozilla.org", 0, "dark"),
        Theme::Light => ("firefox-compact-light@mozilla.org", 1, "light"),
        Theme::System => ("default-theme@mozilla.org", 2, "auto"),
    };
    out.push(("extensions.activeThemeID", s(theme_id)));
    out.push(("browser.theme.toolbar-theme", Pref::Int(scheme)));
    out.push(("browser.theme.content-theme", Pref::Int(scheme)));
    out.push((
        "layout.css.prefers-color-scheme.content-override",
        Pref::Int(scheme),
    ));
    out.push(("devtools.theme", s(devtools)));

    // Tabs, toolbars, reading comfort.
    out.push(("sidebar.revamp", Pref::Bool(true)));
    out.push(("sidebar.verticalTabs", Pref::Bool(config.vertical_tabs)));
    let density = match config.density.as_str() {
        "compact" => 1,
        "touch" => 2,
        _ => 0,
    };
    // 0 dark, 1 light, 2 system, 3 browser theme.
    let site_theme = match config.site_theme.as_str() {
        "dark" => 0,
        "light" => 1,
        "system" => 2,
        _ => 3,
    };
    out.push((
        "layout.css.prefers-color-scheme.content-override",
        Pref::Int(site_theme),
    ));
    out.push(("browser.compactmode.show", Pref::Bool(true)));
    out.push(("browser.uidensity", Pref::Int(density)));
    out.push((
        "browser.toolbars.bookmarks.visibility",
        s(&config.bookmarks_bar),
    ));
    out.push((
        "font.size.variable.x-western",
        Pref::Int(i64::from(config.font_size)),
    ));
    out.push(("general.smoothScroll", Pref::Bool(config.smooth_scrolling)));

    // Language: "" = follow the operating system.
    let requested = if config.language == "auto" {
        String::new()
    } else if config.language.starts_with("en") {
        config.language.clone()
    } else {
        format!("{},en-US", config.language)
    };
    out.push(("intl.locale.requested", Pref::Str(requested)));
    out.push(("intl.regional_prefs.use_os_locales", Pref::Bool(true)));
    if config.language != "auto" {
        let primary = config.language.split('-').next().unwrap_or("en");
        let accept = if config.language.contains('-') {
            format!("{}, {primary}, en-US, en", config.language)
        } else if primary == "en" {
            "en-US, en".to_string()
        } else {
            format!("{primary}, en-US, en")
        };
        out.push(("intl.accept_languages", Pref::Str(accept)));
    }

    // Privacy and performance.
    out.push(("signon.rememberSignons", Pref::Bool(config.passwords)));
    out.push(("browser.cache.disk.enable", Pref::Bool(!strict)));
    out.push(("privacy.resistFingerprinting", Pref::Bool(strict)));
    out.push(("privacy.fingerprintingProtection", Pref::Bool(true)));
    out.push((
        "browser.contentblocking.category",
        s(if strict { "strict" } else { "standard" }),
    ));
    out.push(("network.cookie.cookieBehavior", Pref::Int(5)));

    // Safe Browsing: local hash lists for phishing and malware. The remote
    // download lookup (which sends file metadata) stays off.
    for pref in [
        "browser.safebrowsing.malware.enabled",
        "browser.safebrowsing.phishing.enabled",
        "browser.safebrowsing.downloads.enabled",
    ] {
        out.push((pref, Pref::Bool(config.safe_browsing)));
    }
    out.push((
        "browser.safebrowsing.downloads.remote.enabled",
        Pref::Bool(false),
    ));
    // 0 = ask, 2 = block (sites cannot show the permission prompt).
    out.push((
        "permissions.default.desktop-notification",
        Pref::Int(if config.notifications == "block" {
            2
        } else {
            0
        }),
    ));
    out.push(("browser.urlbar.trimURLs", Pref::Bool(!config.full_urls)));
    // Downloads: a chosen folder (folderList 2) or the system Downloads (1).
    if config.download_dir.is_empty() {
        out.push(("browser.download.folderList", Pref::Int(1)));
    } else {
        out.push(("browser.download.folderList", Pref::Int(2)));
        out.push((
            "browser.download.dir",
            Pref::Str(config.download_dir.clone()),
        ));
    }
    out.push((
        "browser.tabs.closeTabByDblclick",
        Pref::Bool(config.dblclick_close),
    ));
    out.push((
        "browser.search.widget.inNavBar",
        Pref::Bool(config.search_bar),
    ));
    out.push((
        "ui.textScaleFactor",
        Pref::Int(i64::from(config.ui_text_scale)),
    ));
    if config.reduce_motion {
        out.push(("ui.prefersReducedMotion", Pref::Int(1)));
        out.push(("toolkit.cosmeticAnimations.enabled", Pref::Bool(false)));
    }
    out.push(("browser.urlbar.trimHttps", Pref::Bool(!config.full_urls)));

    // HTTPS-Only mode.
    out.push((
        "dom.security.https_only_mode",
        Pref::Bool(config.https_only),
    ));
    out.push((
        "dom.security.https_only_mode_ever_enabled",
        Pref::Bool(config.https_only),
    ));

    // Clear on exit (both the classic and the v2 sanitizer prefs).
    let cookies = matches!(config.clear_on_exit.as_str(), "cookies" | "all");
    let history = matches!(config.clear_on_exit.as_str(), "history" | "all");
    out.push((
        "privacy.sanitize.sanitizeOnShutdown",
        Pref::Bool(cookies || history),
    ));
    for name in [
        "privacy.clearOnShutdown.cookies",
        "privacy.clearOnShutdown.offlineApps",
        "privacy.clearOnShutdown.cache",
        "privacy.clearOnShutdown_v2.cookiesAndStorage",
        "privacy.clearOnShutdown_v2.cache",
    ] {
        out.push((name, Pref::Bool(cookies)));
    }
    for name in [
        "privacy.clearOnShutdown.history",
        "privacy.clearOnShutdown.formdata",
        "privacy.clearOnShutdown.downloads",
        "privacy.clearOnShutdown.sessions",
        "privacy.clearOnShutdown_v2.historyFormDataAndDownloads",
        "privacy.clearOnShutdown_v2.browsingHistoryAndDownloads",
        "privacy.clearOnShutdown_v2.formdata",
    ] {
        out.push((name, Pref::Bool(history)));
    }

    // DRM.
    out.push(("media.eme.enabled", Pref::Bool(config.drm)));
    out.push(("media.gmp-widevinecdm.enabled", Pref::Bool(config.drm)));
    out.push(("media.gmp-widevinecdm.visible", Pref::Bool(config.drm)));

    // DNS over HTTPS: mode 2 falls back to the system resolver (robust),
    // mode 3 never does (strict), mode 5 is "off by choice".
    match config::doh_url(config) {
        Some(url) => {
            out.push(("network.trr.mode", Pref::Int(if strict { 3 } else { 2 })));
            out.push(("network.trr.uri", Pref::Str(url.clone())));
            out.push(("network.trr.custom_uri", Pref::Str(url)));
        }
        None => out.push(("network.trr.mode", Pref::Int(5))),
    }
    out
}

/// The `user.js` section generated from `config`: implied prefs, then the
/// user's extra prefs (which win).
pub fn user_js_section(config: &Config) -> String {
    let mut out = String::from(
        "\n/* =============================================================================\n \
         * 10. PERSONALISATION — generated from config.json (`oxidefox config`)\n \
         * =========================================================================== */\n",
    );
    for (name, value) in prefs(config) {
        out.push_str(&format!("user_pref(\"{name}\", {});\n", value.literal()));
    }
    if !config.prefs.is_empty() {
        out.push_str("// config.json \"prefs\"\n");
        for (name, value) in &config.prefs {
            let literal = match value {
                Json::Bool(b) => b.to_string(),
                Json::Number(n) => format!("{}", *n as i64),
                other => other.to_string(),
            };
            out.push_str(&format!("user_pref(\"{name}\", {literal});\n"));
        }
    }
    out
}

/// Relative luminance of a `#rrggbb` colour (0 = black, 1 = white).
pub fn luminance(hex: &str) -> f64 {
    let channel = |i: usize| {
        let v =
            u8::from_str_radix(hex.get(i..i + 2).unwrap_or("00"), 16).unwrap_or(0) as f64 / 255.0;
        if v <= 0.03928 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

/// Readable text colour on top of `accent`.
pub fn on_accent(accent: &str) -> &'static str {
    if luminance(accent) > 0.22 {
        "#09090b"
    } else {
        "#ffffff"
    }
}

const DARK_PALETTE: &str = "--ox-obsidian: #09090b;\n    --ox-carbon: #121216;\n    --ox-hairline: #27272a;\n    --ox-titanium: #f4f4f6;\n    --ox-muted: #a1a1aa;";
const LIGHT_PALETTE: &str = "--ox-obsidian: #f6f6f7;\n    --ox-carbon: #ffffff;\n    --ox-hairline: #e4e4e7;\n    --ox-titanium: #18181b;\n    --ox-muted: #52525b;";

/// The palette block appended to `userChrome.css` / `userContent.css`.
pub fn palette_css(config: &Config) -> String {
    let accent = &config.accent;
    let on = on_accent(accent);
    let accent_vars = format!(
        "--ox-rust: {accent};\n    --ox-zen-accent: {accent};\n    --ox-accent: {accent};\n    --ox-on-accent: {on};"
    );
    let palette = match config.theme {
        Theme::Dark => format!(":root {{\n    {DARK_PALETTE}\n    {accent_vars}\n}}\n"),
        Theme::Light => format!(":root {{\n    {LIGHT_PALETTE}\n    {accent_vars}\n}}\n"),
        Theme::System => format!(
            ":root {{\n    {DARK_PALETTE}\n    {accent_vars}\n}}\n@media (prefers-color-scheme: light) {{\n  :root {{\n    {LIGHT_PALETTE}\n  }}\n}}\n"
        ),
    };
    format!(
        "\n/* ==== Personalisation — generated from config.json (theme: {}, accent: {accent}) ==== */\n{palette}\
         .tabbrowser-tab[selected=\"true\"],\n.tabbrowser-tab[selected=\"true\"] .tab-label {{\n  color: var(--ox-on-accent) !important;\n}}\n\
         :root {{\n  --focus-outline-color: var(--ox-accent) !important;\n  accent-color: var(--ox-accent);\n}}\n",
        config::theme_name(config.theme)
    )
}

/// The HUD's managed-storage block (`3rdparty.Extensions[EXTENSION_ID]`).
pub fn managed_storage(config: &Config, daemon_port: u16) -> Json {
    let engine = config::search_engine(config);
    let mut map = BTreeMap::new();
    map.insert("daemonPort".into(), Json::Number(daemon_port as f64));
    map.insert(
        "theme".into(),
        Json::String(config::theme_name(config.theme).into()),
    );
    map.insert("accent".into(), Json::String(config.accent.clone()));
    map.insert("homepage".into(), Json::String(config.homepage.clone()));
    map.insert("searchName".into(), Json::String(engine.name));
    map.insert("searchUrl".into(), Json::String(engine.url));
    map.insert("language".into(), Json::String(config.language.clone()));
    map.insert("checkUpdates".into(), Json::Bool(config.check_updates));
    map.insert("memory".into(), Json::String(config.memory.clone()));
    map.insert(
        "tabSleepMinutes".into(),
        Json::Number(f64::from(config::tab_sleep_minutes(config))),
    );
    map.insert("releasesApi".into(), Json::String(RELEASES_API.into()));
    map.insert(
        "sleepExceptions".into(),
        Json::Array(
            config::sleep_exception_hosts(config)
                .into_iter()
                .map(Json::String)
                .collect(),
        ),
    );
    map.insert(
        "updateChannel".into(),
        Json::String(config.update_channel.clone()),
    );
    map.insert("version".into(), Json::String(release_version().into()));
    Json::Object(map)
}

/// Rewrite the base policies document for `config`.
pub fn policies(base: &Json, config: &Config, daemon_port: u16) -> Json {
    let mut doc = base.clone();
    let policies = &mut doc["policies"];
    policies["EncryptedMediaExtensions"] = Json::obj(vec![
        ("Enabled", Json::Bool(config.drm)),
        ("Locked", Json::Bool(false)),
    ]);
    policies["DNSOverHTTPS"] = match config::doh_url(config) {
        Some(url) => Json::obj(vec![
            ("Enabled", Json::Bool(true)),
            ("ProviderURL", Json::String(url)),
            ("Fallback", Json::Bool(config.privacy != Privacy::Strict)),
            ("Locked", Json::Bool(false)),
        ]),
        None => Json::obj(vec![
            ("Enabled", Json::Bool(false)),
            ("Locked", Json::Bool(false)),
        ]),
    };
    policies["PasswordManagerEnabled"] = Json::Bool(config.passwords);
    let engine = config::search_engine(config);
    let mut search = vec![("Default", Json::String(engine.name.clone()))];
    if !engine.built_in {
        // Not shipped by Firefox in every region: add it. Where a regional
        // built-in engine has the same name (Qwant and Ecosia in France),
        // Gecko's un-awaited `#addPolicyEngine` rejects with
        // `duplicate-title` without affecting search start-up, and `Default`
        // then selects the built-in engine.
        let origin: String = engine
            .url
            .splitn(4, '/')
            .take(3)
            .collect::<Vec<_>>()
            .join("/");
        search.push((
            "Add",
            Json::Array(vec![Json::obj(vec![
                ("Name", Json::String(engine.name.clone())),
                (
                    "URLTemplate",
                    Json::String(engine.url.replace("{q}", "{searchTerms}")),
                ),
                ("Method", Json::String("GET".into())),
                ("IconURL", Json::String(format!("{origin}/favicon.ico"))),
                (
                    "Description",
                    Json::String(format!("{} (OxideFox)", engine.name)),
                ),
            ])]),
        ));
    }
    policies["SearchEngines"] = Json::obj(search);
    if config.language != "auto" {
        policies["RequestedLocales"] = Json::Array(vec![Json::String(config.language.clone())]);
    }
    if config.adblock {
        policies["ExtensionSettings"][UBLOCK_ID] = Json::obj(vec![
            ("installation_mode", Json::String("normal_installed".into())),
            ("install_url", Json::String(UBLOCK_URL.into())),
            ("private_browsing", Json::Bool(true)),
        ]);
    }
    policies["3rdparty"] = Json::obj(vec![(
        "Extensions",
        Json::obj(vec![(EXTENSION_ID, managed_storage(config, daemon_port))]),
    )]);
    doc
}

/// File next to `OxideFox.exe` where an administrator adds or overrides
/// enterprise policies (same format as Firefox's `policies.json`).
pub const ADMIN_POLICIES: &str = "admin-policies.json";

/// Merge `admin` into `base` in place: objects are merged key by key,
/// anything else from `admin` replaces what `base` had. So an administrator
/// can add `WebsiteFilter`, lock `Preferences`, or override one
/// `ExtensionSettings` entry without restating the OxideFox defaults.
pub fn merge_json(base: &mut Json, admin: &Json) {
    match (base, admin) {
        (Json::Object(into), Json::Object(from)) => {
            for (key, value) in from {
                match into.get_mut(key) {
                    Some(existing) => merge_json(existing, value),
                    None => {
                        into.insert(key.clone(), value.clone());
                    }
                }
            }
        }
        (slot, value) => *slot = value.clone(),
    }
}

/// The generated policies document with the administrator's
/// [`ADMIN_POLICIES`] text merged over it. The admin text must be an object
/// with a `"policies"` object, like Firefox's own file.
pub fn with_admin_policies(generated: &str, admin_text: &str) -> Result<String, String> {
    let admin = Json::parse(admin_text.trim_start_matches('\u{feff}').trim())
        .map_err(|e| format!("{ADMIN_POLICIES} is not valid JSON: {e}"))?;
    if !matches!(admin.get("policies"), Some(Json::Object(_))) {
        return Err(format!(
            "{ADMIN_POLICIES} must contain {{\"policies\": {{…}}}}"
        ));
    }
    let mut doc = Json::parse(generated).map_err(|e| e.to_string())?;
    merge_json(&mut doc, &admin);
    Ok(pretty(&doc))
}

/// Pretty-print JSON with two-space indentation (stable key order).
pub fn pretty(value: &Json) -> String {
    fn walk(value: &Json, indent: usize, out: &mut String) {
        let pad = " ".repeat(indent);
        match value {
            Json::Object(map) if !map.is_empty() => {
                out.push_str("{\n");
                for (i, (k, v)) in map.iter().enumerate() {
                    out.push_str(&format!("{pad}  {}: ", Json::String(k.clone())));
                    walk(v, indent + 2, out);
                    out.push_str(if i + 1 < map.len() { ",\n" } else { "\n" });
                }
                out.push_str(&format!("{pad}}}"));
            }
            Json::Array(items) if !items.is_empty() => {
                out.push_str("[\n");
                for (i, v) in items.iter().enumerate() {
                    out.push_str(&format!("{pad}  "));
                    walk(v, indent + 2, out);
                    out.push_str(if i + 1 < items.len() { ",\n" } else { "\n" });
                }
                out.push_str(&format!("{pad}]"));
            }
            other => out.push_str(&other.to_string()),
        }
    }
    let mut out = String::new();
    walk(value, 0, &mut out);
    out.push('\n');
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn admin_policies_merge_over_the_generated_ones() {
        let generated = r#"{"policies": {"DisableTelemetry": true,
            "ExtensionSettings": {"ublock@x": {"installation_mode": "normal_installed"}},
            "SearchEngines": {"Default": "DuckDuckGo"}}}"#;
        let admin = "\u{feff}{\"policies\": {\"DisableDeveloperTools\": true,
            \"ExtensionSettings\": {\"*\": {\"installation_mode\": \"blocked\"}},
            \"SearchEngines\": {\"Default\": \"Qwant\"},
            \"WebsiteFilter\": {\"Block\": [\"<all_urls>\"], \"Exceptions\": [\"https://intranet.example/*\"]}}}";
        let merged = Json::parse(&with_admin_policies(generated, admin).unwrap()).unwrap();
        let p = &merged["policies"];
        assert_eq!(
            p["DisableTelemetry"],
            Json::Bool(true),
            "OxideFox defaults stay"
        );
        assert_eq!(
            p["DisableDeveloperTools"],
            Json::Bool(true),
            "admin additions apply"
        );
        assert_eq!(
            p["SearchEngines"]["Default"],
            Json::String("Qwant".into()),
            "admin wins"
        );
        assert!(
            p["ExtensionSettings"].get("ublock@x").is_some(),
            "objects merge key by key"
        );
        assert!(p["ExtensionSettings"].get("*").is_some());
        assert!(with_admin_policies(generated, "{\"DisableTelemetry\": true}").is_err());
        assert!(with_admin_policies(generated, "not json").is_err());
    }

    fn pref<'a>(list: &'a [(&'static str, Pref)], name: &str) -> Option<&'a Pref> {
        list.iter().rev().find(|(n, _)| *n == name).map(|(_, v)| v)
    }

    #[test]
    fn memory_levels_trim_progressively() {
        let mut c = Config::default();
        let saver = prefs(&c);
        assert_eq!(
            pref(&saver, "dom.ipc.processPrelaunch.enabled"),
            Some(&Pref::Bool(false))
        );
        assert_eq!(pref(&saver, "layout.frame_rate"), Some(&Pref::Int(-1)));
        assert!(pref(&saver, "fission.webContentIsolationStrategy").is_none());
        c.memory = "extreme".into();
        let extreme = prefs(&c);
        assert_eq!(pref(&extreme, "dom.ipc.processCount"), Some(&Pref::Int(2)));
        assert_eq!(
            pref(&extreme, "browser.sessionhistory.max_total_viewers"),
            Some(&Pref::Int(0))
        );
        c.memory = "standard".into();
        assert!(memory_prefs(&c.memory).is_empty());
        assert!(pref(&prefs(&c), "browser.newtab.preload").is_none());
        let managed = managed_storage(&Config::default(), 9477);
        assert_eq!(managed["tabSleepMinutes"], Json::Number(30.0));
        assert_eq!(managed["memory"], Json::String("saver".into()));
    }

    #[test]
    fn defaults_are_everyday_friendly() {
        let p = prefs(&Config::default());
        assert_eq!(pref(&p, "browser.startup.page"), Some(&Pref::Int(3)));
        assert_eq!(pref(&p, "signon.rememberSignons"), Some(&Pref::Bool(true)));
        assert_eq!(
            pref(&p, "browser.cache.disk.enable"),
            Some(&Pref::Bool(true))
        );
        assert_eq!(
            pref(&p, "intl.locale.requested"),
            Some(&Pref::Str(String::new()))
        );
        assert_eq!(pref(&p, "network.trr.mode"), Some(&Pref::Int(5)));
        assert_eq!(pref(&p, "media.eme.enabled"), Some(&Pref::Bool(false)));
        assert!(pref(&p, "browser.startup.homepage").is_none());
    }

    #[test]
    fn tab_and_suggestion_switches() {
        let mut c = Config::default();
        let p = prefs(&c);
        assert_eq!(
            pref(&p, "browser.tabs.warnOnClose"),
            Some(&Pref::Bool(true))
        );
        assert_eq!(
            pref(&p, "browser.ctrlTab.sortByRecentlyUsed"),
            Some(&Pref::Bool(false))
        );
        c.warn_on_close = false;
        c.ctrl_tab_recent = true;
        c.search_suggestions = false;
        c.site_theme = "dark".into();
        c.autoplay = "block_all".into();
        c.downloads_ask = true;
        let p = prefs(&c);
        assert_eq!(pref(&p, "media.autoplay.default"), Some(&Pref::Int(5)));
        assert_eq!(
            pref(&p, "privacy.userContext.ui.enabled"),
            Some(&Pref::Bool(true))
        );
        assert_eq!(
            pref(&p, "browser.download.useDownloadDir"),
            Some(&Pref::Bool(false))
        );
        assert_eq!(
            pref(&p, "layout.css.prefers-color-scheme.content-override"),
            Some(&Pref::Int(0))
        );
        assert_eq!(
            pref(&p, "browser.warnOnQuitShortcut"),
            Some(&Pref::Bool(false))
        );
        assert_eq!(
            pref(&p, "browser.ctrlTab.sortByRecentlyUsed"),
            Some(&Pref::Bool(true))
        );
        assert_eq!(
            pref(&p, "browser.search.suggest.enabled"),
            Some(&Pref::Bool(false))
        );
    }

    #[test]
    fn strict_light_french_with_doh() {
        let mut c = Config::default();
        c.privacy = Privacy::Strict;
        c.theme = Theme::Light;
        c.language = "fr".into();
        c.doh = "mullvad".into();
        c.drm = true;
        c.homepage = "https://example.org/".into();
        let p = prefs(&c);
        assert_eq!(
            pref(&p, "privacy.resistFingerprinting"),
            Some(&Pref::Bool(true))
        );
        assert_eq!(
            pref(&p, "extensions.activeThemeID"),
            Some(&s("firefox-compact-light@mozilla.org"))
        );
        assert_eq!(pref(&p, "intl.locale.requested"), Some(&s("fr,en-US")));
        assert_eq!(pref(&p, "intl.accept_languages"), Some(&s("fr, en-US, en")));
        assert_eq!(pref(&p, "network.trr.mode"), Some(&Pref::Int(3)));
        assert_eq!(pref(&p, "media.eme.enabled"), Some(&Pref::Bool(true)));
        assert_eq!(
            pref(&p, "browser.startup.homepage"),
            Some(&s("https://example.org/"))
        );
    }

    #[test]
    fn user_js_section_is_well_formed_and_extra_prefs_come_last() {
        let mut c = Config::default();
        c.prefs
            .insert("browser.startup.page".into(), Json::Number(0.0));
        c.prefs.insert(
            "general.useragent.locale".into(),
            Json::String("fr \"x\"".into()),
        );
        let js = user_js_section(&c);
        for line in js.lines().filter(|l| l.starts_with("user_pref(")) {
            assert!(line.ends_with(");"), "{line}");
        }
        assert!(js.contains("user_pref(\"general.useragent.locale\", \"fr \\\"x\\\"\");"));
        let last = js.rfind("browser.startup.page").unwrap();
        assert!(js[last..].starts_with("browser.startup.page\", 0);"));
    }

    #[test]
    fn palette_follows_theme_and_contrast() {
        assert_eq!(on_accent("#ff4f00"), "#09090b");
        assert_eq!(on_accent("#1e3a8a"), "#ffffff");
        let mut c = Config::default();
        c.theme = Theme::System;
        c.accent = "#1e3a8a".into();
        let css = palette_css(&c);
        assert!(css.contains("@media (prefers-color-scheme: light)"));
        assert!(css.contains("--ox-on-accent: #ffffff;"));
        assert_eq!(css.matches('{').count(), css.matches('}').count());
    }

    #[test]
    fn policies_carry_the_configuration() {
        let base = Json::parse(r#"{"policies":{"DisableTelemetry":true,"ExtensionSettings":{"oxidefox@oxidefox.dev":{"installation_mode":"allowed"}}}}"#).unwrap();
        let mut c = Config::default();
        c.search = "qwant".into();
        c.doh = "https://doh.example/dns-query".into();
        let doc = policies(&base, &c, 9600);
        let p = &doc["policies"];
        assert_eq!(p["DisableTelemetry"], Json::Bool(true));
        assert_eq!(p["SearchEngines"]["Default"], Json::String("Qwant".into()));
        assert_eq!(
            p["DNSOverHTTPS"]["ProviderURL"],
            Json::String("https://doh.example/dns-query".into())
        );
        assert!(p["ExtensionSettings"].get(UBLOCK_ID).is_some());
        assert!(p["ExtensionSettings"].get(EXTENSION_ID).is_some());
        let managed = &p["3rdparty"]["Extensions"][EXTENSION_ID];
        assert_eq!(managed["daemonPort"], Json::Number(9600.0));
        assert_eq!(
            managed["searchUrl"],
            Json::String("https://www.qwant.com/?q={q}".into())
        );
        assert_eq!(Json::parse(&pretty(&doc)).unwrap(), doc);
        c.adblock = false;
        assert!(
            policies(&base, &c, 1).get("policies").unwrap()["ExtensionSettings"]
                .get(UBLOCK_ID)
                .is_none()
        );
    }
}
