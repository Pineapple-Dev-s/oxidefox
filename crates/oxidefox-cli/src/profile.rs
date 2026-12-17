//! `oxidefox profile-build` — assemble a hardened Firefox profile.
//!
//! The payloads are the files under `engine/`, embedded at compile time so the
//! binary is self-contained and can never drift from the repository:
//!
//! | Profile path                             | Source                                         |
//! |------------------------------------------|------------------------------------------------|
//! | `user.js`                                | `engine/prefs/oxidefox-hardened.js` + ports    |
//! | `chrome/userChrome.css`                  | `engine/chrome/userChrome.css` + m15 slot CSS  |
//! | `chrome/userContent.css`                 | `engine/chrome/userContent.css`                |
//! | `distribution/policies.json`             | `engine/policies/policies.json` (see below)    |
//! | `extensions/oxidefox@oxidefox.dev`       | proxy file → the `browser-ui/` directory       |
//! | `oxidefox-profile.json`                  | machine-readable build manifest                |
//!
//! Firefox reads enterprise policies from `<install dir>/distribution/`, not
//! from the profile; the copy in the profile is what `scripts/launch-gecko.sh
//! --install-policies` (or a packager) installs next to the binary.
//!
//! The extension proxy file is honoured by builds that allow unsigned add-ons
//! (ESR, Developer Edition, Nightly, unbranded). Release Firefox gets the HUD
//! as a temporary add-on over the Remote Debugging Protocol instead (see
//! [`crate::rdp`]).

use std::fs;
use std::path::{Path, PathBuf};

use crate::config::{Config, Privacy};
use crate::personalize;

/// The HUD extension's Gecko ID (must match `browser-ui/manifest.json`).
pub const EXTENSION_ID: &str = "oxidefox@oxidefox.dev";

/// Default port of the OxideFox daemon.
pub const DEFAULT_DAEMON_PORT: u16 = 9477;

/// Default port of Firefox's Remote Debugging Protocol server.
pub const DEFAULT_RDP_PORT: u16 = 9478;

const HARDENED_PREFS: &str = include_str!("../../../engine/prefs/oxidefox-hardened.js");
const USER_CHROME: &str = include_str!("../../../engine/chrome/userChrome.css");
const M15_CHROME: &str = include_str!("../../../engine/chrome/slots/m15-vertical-zen-chrome.css");
const USER_CONTENT: &str = include_str!("../../../engine/chrome/userContent.css");
const POLICIES: &str = include_str!("../../../engine/policies/policies.json");

/// Options for one profile build.
#[derive(Debug, Clone, PartialEq)]
pub struct ProfileOptions {
    /// Target profile directory (created if missing).
    pub target: PathBuf,
    /// Port of the OxideFox daemon the HUD should talk to.
    pub daemon_port: u16,
    /// Port Firefox's debugger server listens on (`--start-debugger-server`).
    pub rdp_port: u16,
    /// The unpacked HUD extension to link via a proxy file, if any.
    pub extension: Option<PathBuf>,
    /// The user's settings (`config.json`).
    pub config: Config,
    /// Verbatim `user-overrides.js` content, appended last to `user.js`.
    pub overrides: Option<String>,
    /// Whether the launcher starts Gecko's debugger server itself (to
    /// install the HUD into an installed Firefox). When it does not, the
    /// Strict and Paranoid levels make any remote-debugging connection
    /// (the Browser Toolbox included) ask first.
    pub debugger_server: bool,
}

impl ProfileOptions {
    /// Defaults for `target`: standard ports and the repository's
    /// `browser-ui/` directory when it exists next to this crate.
    pub fn new(target: impl Into<PathBuf>) -> Self {
        ProfileOptions {
            target: target.into(),
            daemon_port: DEFAULT_DAEMON_PORT,
            rdp_port: DEFAULT_RDP_PORT,
            extension: default_extension_dir(),
            config: Config::default(),
            overrides: None,
            debugger_server: true,
        }
    }
}

/// The HUD's `browser-ui/` directory: next to the executable (the layout of
/// a release archive), else — for a development build only — in the
/// checkout this binary was built from. A release build (`OXIDEFOX_RELEASE`
/// set) carries no build path, so building the same tag in two folders gives
/// the same bytes (the reproducible-build check in CI).
pub fn default_extension_dir() -> Option<PathBuf> {
    let beside_exe = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.join("browser-ui")));
    let in_checkout = match option_env!("OXIDEFOX_RELEASE") {
        Some(_) => None,
        None => Some(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../browser-ui")),
    };
    beside_exe
        .into_iter()
        .chain(in_checkout)
        .find(|dir| dir.join("manifest.json").is_file())
        .map(|dir| absolute_path(&dir).unwrap_or(dir))
}

/// `fs::canonicalize` without Windows' verbatim prefix: `\\?\C:\x` becomes
/// `C:\x` and `\\?\UNC\host\share` becomes `\\host\share`, the forms
/// Firefox accepts in proxy files and over the debugger protocol.
pub fn absolute_path(path: &Path) -> std::io::Result<PathBuf> {
    let canonical = fs::canonicalize(path)?;
    Ok(PathBuf::from(strip_verbatim(
        &canonical.display().to_string(),
    )))
}

/// Strip a Windows verbatim (`\\?\`) prefix from a path string.
pub fn strip_verbatim(path: &str) -> String {
    if let Some(rest) = path.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = path.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        path.to_string()
    }
}

/// The disk cache pref the memory level sets (256 MB).
const CACHE_PREF: &str = "browser.cache.disk.capacity";

/// The disk cache for the free space of the profile's disk, in KB: 256 MB
/// (the memory level's value) normally, 128 MB under 10 GB free, 32 MB
/// under 2 GB, so a full disk is not filled further by cached pages.
pub fn disk_cache_kb(free_bytes: Option<u64>) -> i64 {
    const GB: u64 = 1 << 30;
    match free_bytes {
        Some(free) if free < 2 * GB => 32_768,
        Some(free) if free < 10 * GB => 131_072,
        _ => 262_144,
    }
}

/// The `user.js` line that shrinks the disk cache, when the disk is short
/// of space (none otherwise: the memory level's 256 MB stands).
pub fn disk_cache_line(free_bytes: Option<u64>) -> Option<String> {
    let kb = disk_cache_kb(free_bytes);
    // No free-space figure in the line: user.js must not change (and be
    // rewritten) at every launch.
    (kb < 262_144).then(|| {
        format!("// Little free disk space: a smaller disk cache.\nuser_pref(\"{CACHE_PREF}\", {kb});\n")
    })
}

/// The complete `user.js`: the hardened prefs, the generated ports block,
/// the personalisation block from `config.json`, then `user-overrides.js`.
pub fn user_js(options: &ProfileOptions) -> String {
    let mut js = base_user_js(options);
    js.push_str(&personalize::user_js_section(&options.config));
    // A smaller disk cache on a nearly full disk, unless the user set one.
    let own = options
        .config
        .prefs
        .iter()
        .any(|(name, _)| name == CACHE_PREF)
        || options
            .overrides
            .as_deref()
            .is_some_and(|o| o.contains(CACHE_PREF));
    if !own {
        let free = crate::resilience::free_space(&options.target);
        if let Some(line) = disk_cache_line(free) {
            js.push_str(&line);
        }
    }
    if let Some(overrides) = &options.overrides {
        js.push_str(
            "\n/* =============================================================================\n \
             * 11. user-overrides.js — your own prefs, applied last\n \
             * =========================================================================== */\n",
        );
        js.push_str(overrides);
        if !overrides.ends_with('\n') {
            js.push('\n');
        }
    }
    js
}

fn base_user_js(options: &ProfileOptions) -> String {
    // Nothing of OxideFox's own connects to the debugger server: a
    // connection is then someone else's, and Strict asks before accepting.
    let prompt = if !options.debugger_server && options.config.privacy != Privacy::Balanced {
        "// The launcher does not use the debugger server: connections ask first.\n\
         user_pref(\"devtools.debugger.prompt-connection\", true);\n"
    } else {
        ""
    };
    let mut js = format!(
        "{HARDENED_PREFS}\n\
         /* =============================================================================\n \
         * 9. GENERATED by `oxidefox profile-build` (v{version}) — do not edit\n \
         * =========================================================================== */\n\
         user_pref(\"devtools.debugger.remote-port\", {rdp});\n\
         user_pref(\"oxidefox.daemon.port\", {daemon});\n",
        version = env!("CARGO_PKG_VERSION"),
        rdp = options.rdp_port,
        daemon = options.daemon_port,
    );
    js.push_str(prompt);
    js
}

/// The complete `userChrome.css`: the Obsidian skin, the m15 slot
/// stylesheet (inlined, so there is no `@import` ordering to get wrong), and
/// the palette generated from `config.json` (last, so it wins).
pub fn user_chrome_css(config: &Config) -> String {
    format!(
        "{USER_CHROME}\n\n/* ==== engine/chrome/slots/m15-vertical-zen-chrome.css (inlined by profile-build) ==== */\n\n{M15_CHROME}{}",
        personalize::palette_css(config)
    )
}

/// The `userContent.css` payload: the HUD host rule, then the about: pages
/// in the chosen theme and accent.
pub fn user_content_css(config: &Config) -> String {
    format!("{USER_CONTENT}{}", personalize::content_palette_css(config))
}

/// The enterprise policies payload: `engine/policies/policies.json` adapted
/// to `config.json` (DRM, DNS over HTTPS, search engine, language, content
/// blocker), plus a generated `3rdparty` block that hands the daemon port and
/// the personalisation to the HUD through `browser.storage.managed` (a
/// WebExtension cannot read `user.js` prefs).
pub fn policies_json(options: &ProfileOptions) -> String {
    let base = oxidefox_protocol::Json::parse(POLICIES)
        .expect("engine/policies/policies.json is valid JSON");
    personalize::pretty(&personalize::policies(
        &base,
        &options.config,
        options.daemon_port,
    ))
}

/// Escape a string for a JSON string literal.
fn json_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

/// The machine-readable build manifest (`oxidefox-profile.json`).
pub fn manifest_json(options: &ProfileOptions) -> String {
    let extension = match &options.extension {
        Some(dir) => format!("\"{}\"", json_escape(&dir.display().to_string())),
        None => "null".to_string(),
    };
    format!(
        "{{\n  \"generator\": \"oxidefox profile-build\",\n  \"version\": \"{}\",\n  \"daemon_port\": {},\n  \"rdp_port\": {},\n  \"extension_id\": \"{EXTENSION_ID}\",\n  \"extension_dir\": {extension}\n}}\n",
        env!("CARGO_PKG_VERSION"),
        options.daemon_port,
        options.rdp_port,
    )
}

/// The copy of the HUD's `manifest.json` kept in the profile, to notice an
/// in-place update of the add-on (see [`build`]).
pub const HUD_MANIFEST_COPY: &str = "oxidefox-hud-manifest.json";

/// The profile folder holding this profile's copy of the HUD (X02).
pub const HUD_COPY_DIR: &str = "oxidefox-hud";

/// What the HUD is made of (`scripts/package-browser.py`'s `HUD_RUNTIME`):
/// only these are copied, not the repository's tests or node modules.
pub const HUD_RUNTIME: [&str; 9] = [
    "manifest.json",
    "_locales",
    "background",
    "sidebar",
    "devtools",
    "pages",
    "icons",
    "src",
    "wallpapers",
];

/// The daemon address in the shipped manifest's CSP (`connect-src`).
const CSP_DAEMON: [&str; 2] = ["ws://127.0.0.1:9477", "http://127.0.0.1:9477"];

/// The HUD's manifest with its CSP opened to `daemon_port` only: the
/// shipped one allows the default port, and each profile's daemon has its
/// own (X02: no extension page may reach the other local ports).
pub fn manifest_for_port(manifest: &str, daemon_port: u16) -> String {
    let mut out = manifest.to_string();
    for from in CSP_DAEMON {
        let to = from.replace(":9477", &format!(":{daemon_port}"));
        out = out.replace(from, &to);
    }
    out
}

/// A fingerprint of the HUD's files (names, sizes, dates) and of the port:
/// the copy is refreshed only when it changes.
fn hud_fingerprint(source: &Path, daemon_port: u16) -> std::io::Result<String> {
    fn walk(dir: &Path, rel: &str, out: &mut Vec<String>) -> std::io::Result<()> {
        let mut entries: Vec<_> = fs::read_dir(dir)?.collect::<Result<_, _>>()?;
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            let name = format!("{rel}/{}", entry.file_name().to_string_lossy());
            let meta = entry.metadata()?;
            if meta.is_dir() {
                walk(&entry.path(), &name, out)?;
            } else {
                let modified = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map_or(0, |d| d.as_nanos());
                out.push(format!("{name} {} {modified}", meta.len()));
            }
        }
        Ok(())
    }
    let mut lines = vec![format!("port {daemon_port}")];
    for name in HUD_RUNTIME {
        let path = source.join(name);
        if path.is_dir() {
            walk(&path, name, &mut lines)?;
        } else if let Ok(meta) = fs::metadata(&path) {
            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_nanos());
            lines.push(format!("{name} {} {modified}", meta.len()));
        }
    }
    // FNV-1a: a change detector, not a security check.
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in lines.join("\n").bytes() {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    Ok(format!("{hash:016x} {} files", lines.len() - 1))
}

/// Copy `dir` (recursively) to `to`.
fn copy_tree(dir: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.metadata()?.is_dir() {
            copy_tree(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

/// Make `copy` this profile's HUD: the files of `source` with the manifest
/// opened to `daemon_port` only. Rewritten only when the HUD or the port
/// changed; returns the fingerprint.
pub fn refresh_hud_copy(source: &Path, copy: &Path, daemon_port: u16) -> std::io::Result<String> {
    let fingerprint = hud_fingerprint(source, daemon_port)?;
    let stamp = copy.join(".oxidefox-copy");
    if matches!(fs::read_to_string(&stamp), Ok(old) if old == fingerprint)
        && copy.join("manifest.json").is_file()
    {
        return Ok(fingerprint);
    }
    let fresh = copy.with_extension("new");
    let _ = fs::remove_dir_all(&fresh);
    fs::create_dir_all(&fresh)?;
    for name in HUD_RUNTIME {
        let from = source.join(name);
        if name == "manifest.json" {
            let manifest = fs::read_to_string(&from)?;
            fs::write(fresh.join(name), manifest_for_port(&manifest, daemon_port))?;
        } else if from.is_dir() {
            copy_tree(&from, &fresh.join(name))?;
        } else if from.is_file() {
            fs::copy(&from, fresh.join(name))?;
        }
    }
    fs::write(fresh.join(".oxidefox-copy"), &fingerprint)?;
    if copy.exists() {
        fs::remove_dir_all(copy)?;
    }
    fs::rename(&fresh, copy)?;
    Ok(fingerprint)
}

/// The HUD folder a profile's proxy file points at (its own copy, or the
/// shared folder when the copy could not be made), else `fallback`.
pub fn hud_in_use(profile_root: &Path, fallback: &Path) -> PathBuf {
    fs::read_to_string(profile_root.join("extensions").join(EXTENSION_ID))
        .ok()
        .map(|p| PathBuf::from(p.trim()))
        .filter(|p| p.join("manifest.json").is_file())
        .unwrap_or_else(|| fallback.to_path_buf())
}

/// Write the profile; returns the written paths in order.
pub fn build(options: &ProfileOptions) -> Result<Vec<PathBuf>, String> {
    let root = &options.target;
    let mut files: Vec<(PathBuf, String)> = vec![
        (root.join("user.js"), user_js(options)),
        (
            root.join("chrome/userChrome.css"),
            format!(
                "{}{}",
                user_chrome_css(&options.config),
                personalize::profile_badge_css(
                    crate::launch::current_user(&|name| std::env::var(name).ok()).as_deref()
                )
            ),
        ),
        (
            root.join("chrome/userContent.css"),
            user_content_css(&options.config),
        ),
        (
            root.join("distribution/policies.json"),
            policies_json(options),
        ),
        (root.join("oxidefox-profile.json"), manifest_json(options)),
    ];
    let proxy = root.join("extensions").join(EXTENSION_ID);
    // Whether Firefox's cached add-on registry must be rebuilt (only when
    // the HUD's proxy file changes or goes away).
    let mut registry_stale = false;
    let hud_stamp = root.join(HUD_MANIFEST_COPY);
    match &options.extension {
        Some(dir) => {
            if !dir.join("manifest.json").is_file() {
                return Err(format!(
                    "{} is not an unpacked extension (no manifest.json)",
                    dir.display()
                ));
            }
            let absolute = absolute_path(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
            let manifest = fs::read_to_string(dir.join("manifest.json"))
                .map_err(|e| format!("{}: {e}", dir.join("manifest.json").display()))?;
            // X02: the profile's own copy of the HUD, its CSP opened to this
            // profile's daemon port only. Should the copy fail (a full disk),
            // the shared folder, whose CSP allows the default port only.
            fs::create_dir_all(root).map_err(|e| format!("{}: {e}", root.display()))?;
            let copy = root.join(HUD_COPY_DIR);
            let copied = refresh_hud_copy(&absolute, &copy, options.daemon_port)
                .and_then(|fingerprint| absolute_path(&copy).map(|dir| (dir, fingerprint)));
            let (hud, stamp) = match copied {
                Ok((copy, fingerprint)) => (
                    copy,
                    format!(
                        "{}\n{fingerprint}\n",
                        manifest_for_port(&manifest, options.daemon_port)
                    ),
                ),
                Err(_) => (absolute, manifest),
            };
            // A proxy file holds the absolute path of the unpacked add-on.
            files.push((proxy.clone(), format!("{}\n", hud.display())));
            // Firefox notices a proxied add-on changed only by its path or
            // its folder's date, not by an edited manifest.json (a HUD
            // updated in place): the manifest and the files' fingerprint
            // tell.
            files.push((hud_stamp.clone(), stamp));
        }
        None => {
            // A stale proxy from an earlier build would point at a moved tree.
            registry_stale = fs::remove_file(&proxy).is_ok();
            let _ = fs::remove_file(&hud_stamp);
            let _ = fs::remove_dir_all(root.join(HUD_COPY_DIR));
        }
    }

    let mut written = Vec::with_capacity(files.len());
    for (path, body) in files {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("failed to create {}: {e}", parent.display()))?;
        }
        // Every launch rebuilds the profile: an unchanged file is left alone
        // (no disk write, and its date still tells when it really changed).
        if !matches!(fs::read_to_string(&path), Ok(old) if old == body) {
            crate::atomic::write(&path, body)
                .map_err(|e| format!("failed to write {}: {e}", path.display()))?;
            registry_stale |= path == proxy || path == hud_stamp;
        }
        written.push(path);
    }
    // Firefox caches the add-on registry; drop it so a moved or re-pointed
    // proxy file is re-read on next start. Only then: rebuilding it at
    // every launch slowed each start and could lose add-on details.
    if registry_stale {
        let _ = fs::remove_file(root.join("extensions.json"));
    }
    Ok(written)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_disk_cache_shrinks_on_a_nearly_full_disk() {
        const GB: u64 = 1 << 30;
        assert_eq!(disk_cache_kb(None), 262_144, "unknown: the level's value");
        assert_eq!(disk_cache_kb(Some(50 * GB)), 262_144);
        assert_eq!(disk_cache_kb(Some(9 * GB)), 131_072);
        assert_eq!(disk_cache_kb(Some(GB)), 32_768);
        assert_eq!(disk_cache_line(Some(50 * GB)), None);
        let line = disk_cache_line(Some(GB)).unwrap();
        assert!(
            line.contains("user_pref(\"browser.cache.disk.capacity\", 32768);"),
            "{line}"
        );
        assert_eq!(
            disk_cache_line(Some(GB + 5)),
            Some(line.clone()),
            "stable from one launch to the next"
        );
        // The level sets 256 MB; a user-set capacity is never overridden.
        let dir = std::env::temp_dir().join(format!("oxidefox-cache-{}", std::process::id()));
        let mut options = ProfileOptions::new(&dir);
        options.overrides = Some("user_pref(\"browser.cache.disk.capacity\", 1000);\n".into());
        let js = user_js(&options);
        assert!(
            !js.contains("Little free disk space"),
            "the user's own value stands"
        );
        assert_eq!(js.matches("browser.cache.disk.capacity\", 1000").count(), 1);
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "oxidefox-profile-test-{tag}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn strict_asks_before_debugger_connections_when_the_launcher_does_not_use_them() {
        let mut options = ProfileOptions::new(temp_dir("prompt"));
        let pref = "user_pref(\"devtools.debugger.prompt-connection\", true);";
        assert!(
            !user_js(&options).contains(pref),
            "the launcher installs the HUD over RDP"
        );
        options.debugger_server = false;
        assert_eq!(options.config.privacy, Privacy::Strict);
        let js = user_js(&options);
        assert!(js.contains(pref));
        assert!(
            js.rfind(pref) > js.rfind("prompt-connection\", false"),
            "it wins over the hardened default"
        );
        options.config.privacy = Privacy::Balanced;
        assert!(!user_js(&options).contains(pref));
    }

    #[test]
    fn user_js_enables_userchrome_and_records_ports() {
        let mut options = ProfileOptions::new("/tmp/x");
        options.rdp_port = 6000;
        options.daemon_port = 7000;
        let js = user_js(&options);
        assert!(js
            .contains("user_pref(\"toolkit.legacyUserProfileCustomizations.stylesheets\", true);"));
        assert!(js.contains("user_pref(\"sidebar.verticalTabs\", true);"));
        assert!(js.contains("user_pref(\"extensions.autoDisableScopes\", 0);"));
        // The generated block comes last, so its port wins over the engine default.
        let last = js.rfind("devtools.debugger.remote-port").unwrap();
        assert!(js[last..].starts_with("devtools.debugger.remote-port\", 6000)"));
        assert!(js.contains("user_pref(\"oxidefox.daemon.port\", 7000);"));
    }

    #[test]
    fn profiles_build_in_folders_with_accents_and_spaces() {
        // Windows user names like "Zoé Martin" end up in every path.
        let root = temp_dir("Zoé Martin");
        let dir = root.join("AppData Local").join("OxideFox").join("profile");
        let mut options = ProfileOptions::new(&dir);
        options.extension = None;
        let written = build(&options).unwrap();
        assert!(!written.is_empty());
        for path in &written {
            assert!(
                path.starts_with(&dir) && path.exists(),
                "{}",
                path.display()
            );
        }
        let user_js = fs::read_to_string(dir.join("user.js")).unwrap();
        assert!(user_js.contains("oxidefox.daemon.port"));
        // A second build with the same settings writes nothing.
        let when = fs::metadata(dir.join("user.js"))
            .unwrap()
            .modified()
            .unwrap();
        std::thread::sleep(std::time::Duration::from_millis(30));
        build(&options).unwrap();
        assert_eq!(
            fs::metadata(dir.join("user.js"))
                .unwrap()
                .modified()
                .unwrap(),
            when
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn daemon_and_debugger_ports_never_collide_by_default() {
        assert_ne!(DEFAULT_DAEMON_PORT, DEFAULT_RDP_PORT);
        assert!(!HARDENED_PREFS.contains(&format!(
            "\"devtools.debugger.remote-port\", {DEFAULT_DAEMON_PORT}"
        )));
    }

    #[test]
    fn every_pref_line_is_well_formed() {
        for line in HARDENED_PREFS.lines() {
            let line = line.trim();
            if line.starts_with("user_pref(") {
                assert!(line.ends_with(");"), "{line}");
                assert_eq!(line.matches('"').count() % 2, 0, "{line}");
            }
        }
    }

    #[test]
    fn hardened_prefs_never_set_a_pref_twice() {
        let mut seen = std::collections::BTreeSet::new();
        for line in HARDENED_PREFS.lines() {
            if let Some(rest) = line.trim().strip_prefix("user_pref(\"") {
                let name = rest.split('"').next().unwrap();
                assert!(seen.insert(name.to_string()), "{name} is set twice");
            }
        }
        assert!(seen.len() > 100);
    }

    /// Policy names Firefox knows (Mozilla's policy-templates). A typo would
    /// be ignored by Firefox without any error, so the file is checked here.
    const KNOWN_POLICIES: &[&str] = &[
        "AIControls",
        "CaptivePortal",
        "DNSOverHTTPS",
        "DisableAppUpdate",
        "DisableDefaultBrowserAgent",
        "DisableFeedbackCommands",
        "DisableFirefoxAccounts",
        "DisableFirefoxStudies",
        "DisableRemoteImprovements",
        "DisableTelemetry",
        "DontCheckDefaultBrowser",
        "EncryptedMediaExtensions",
        "ExtensionSettings",
        "FirefoxHome",
        "FirefoxSuggest",
        "NetworkPrediction",
        "OverrideFirstRunPage",
        "OverridePostUpdatePage",
        "SkipTermsOfUse",
        "UserMessaging",
        "VisualSearchEnabled",
    ];

    #[test]
    fn policies_file_uses_only_known_policies_and_keeps_the_essentials() {
        let parsed = oxidefox_protocol::Json::parse(POLICIES).unwrap();
        let oxidefox_protocol::Json::Object(policies) = &parsed["policies"] else {
            panic!("policies must be an object");
        };
        for name in policies.keys() {
            assert!(
                KNOWN_POLICIES.contains(&name.as_str()),
                "unknown policy {name}"
            );
        }
        for name in [
            "DisableTelemetry",
            "DisableFirefoxStudies",
            "DisableRemoteImprovements",
            "DisableFeedbackCommands",
            "DisableDefaultBrowserAgent",
            "DisableAppUpdate",
            "DisableFirefoxAccounts",
        ] {
            assert_eq!(
                policies.get(name),
                Some(&oxidefox_protocol::Json::Bool(true)),
                "{name}"
            );
        }
        let sources = &policies["ExtensionSettings"]["*"]["install_sources"];
        assert_eq!(
            sources,
            &oxidefox_protocol::Json::Array(vec![oxidefox_protocol::Json::String(
                "https://addons.mozilla.org/*".into()
            )])
        );
        assert!(HARDENED_PREFS.contains("user_pref(\"extensions.enabledScopes\", 5);"));
    }

    /// The bundled language packs carry OxideFox's name; AMO's update of one
    /// (a new build for the same Firefox) would bring "Firefox" back on the
    /// error pages, as it did on 2026-12-17. They update with OxideFox.
    #[test]
    fn bundled_language_packs_never_update_from_amo() {
        let parsed = oxidefox_protocol::Json::parse(POLICIES).unwrap();
        let settings = &parsed["policies"]["ExtensionSettings"];
        let packaged = include_str!("../../../scripts/package-browser.py");
        let line = packaged
            .lines()
            .find(|l| l.starts_with("LANGPACKS = ["))
            .expect("LANGPACKS in package-browser.py");
        let locales: Vec<&str> = line.split('"').skip(1).step_by(2).collect();
        assert!(locales.contains(&"fr"));
        for locale in locales {
            let id = format!("langpack-{locale}@firefox.mozilla.org");
            assert_eq!(
                settings[id.as_str()]["updates_disabled"],
                oxidefox_protocol::Json::Bool(true),
                "{id}"
            );
        }
    }

    #[test]
    fn user_chrome_inlines_the_m15_slot() {
        let css = user_chrome_css(&Config::default());
        assert!(css.contains("--ox-obsidian"));
        assert!(css.contains("--ox-zen-rail-width"));
        assert!(!css.contains("@import"));
    }

    #[test]
    fn verbatim_prefixes_are_stripped() {
        assert_eq!(
            strip_verbatim(r"\\?\C:\OxideFox\browser-ui"),
            r"C:\OxideFox\browser-ui"
        );
        assert_eq!(strip_verbatim(r"\\?\UNC\nas\share\ui"), r"\\nas\share\ui");
        assert_eq!(strip_verbatim("/home/a/browser-ui"), "/home/a/browser-ui");
    }

    #[test]
    fn policies_are_valid_json_in_firefox_schema() {
        let mut options = ProfileOptions::new(PathBuf::from("/tmp/x"));
        options.daemon_port = 9555;
        let parsed = oxidefox_protocol::Json::parse(&policies_json(&options)).unwrap();
        let policies = &parsed["policies"];
        assert_eq!(
            policies["3rdparty"]["Extensions"][EXTENSION_ID]["daemonPort"],
            oxidefox_protocol::Json::Number(9555.0)
        );
        assert_eq!(
            policies["DisableTelemetry"],
            oxidefox_protocol::Json::Bool(true)
        );
        assert!(policies["ExtensionSettings"].get(EXTENSION_ID).is_some());
    }

    #[test]
    fn build_writes_the_full_profile_with_extension_proxy() {
        let dir = temp_dir("full");
        let ext = temp_dir("ext");
        fs::create_dir_all(&ext).unwrap();
        fs::write(ext.join("manifest.json"), "{}").unwrap();
        let options = ProfileOptions {
            target: dir.clone(),
            daemon_port: 9477,
            rdp_port: 9478,
            extension: Some(ext.clone()),
            config: Config::default(),
            overrides: Some("user_pref(\"mine\", 1);".into()),
            debugger_server: true,
        };
        let written = build(&options).unwrap();
        assert_eq!(written.len(), 7);
        let proxy = fs::read_to_string(dir.join("extensions").join(EXTENSION_ID)).unwrap();
        assert_eq!(
            proxy.trim(),
            absolute_path(&dir.join(HUD_COPY_DIR))
                .unwrap()
                .display()
                .to_string(),
            "the profile's own copy of the HUD"
        );
        assert_eq!(hud_in_use(&dir, &ext), PathBuf::from(proxy.trim()));
        assert!(dir.join("distribution/policies.json").is_file());
        let js = fs::read_to_string(dir.join("user.js")).unwrap();
        assert!(js.trim_end().ends_with("user_pref(\"mine\", 1);"));
        assert!(!dir.join("policies.json").exists());
        let manifest = oxidefox_protocol::Json::parse(
            &fs::read_to_string(dir.join("oxidefox-profile.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(
            manifest["rdp_port"],
            oxidefox_protocol::Json::Number(9478.0)
        );

        // Firefox's add-on registry survives a rebuild that changes nothing,
        // and is dropped when the proxy changes or goes away.
        let registry = dir.join("extensions.json");
        fs::write(&registry, "{}").unwrap();
        build(&options).unwrap();
        assert!(registry.exists(), "kept when the proxy is unchanged");
        // The HUD updated in place (same folder, new manifest): dropped.
        fs::write(ext.join("manifest.json"), "{\"version\": \"2\"}").unwrap();
        build(&options).unwrap();
        assert!(
            !registry.exists(),
            "dropped when the HUD's manifest changes"
        );
        fs::write(&registry, "{}").unwrap();
        build(&options).unwrap();
        assert!(registry.exists());

        // Rebuilding without an extension removes the stale proxy.
        let options = ProfileOptions {
            extension: None,
            ..options
        };
        build(&options).unwrap();
        assert!(!dir.join("extensions").join(EXTENSION_ID).exists());
        assert!(!dir.join(HUD_COPY_DIR).exists(), "the copy goes too");
        assert_eq!(hud_in_use(&dir, &ext), ext);
        assert!(!registry.exists(), "dropped with the proxy");
        fs::write(&registry, "{}").unwrap();
        build(&options).unwrap();
        assert!(registry.exists(), "kept when there was no proxy to remove");
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(&ext);
    }

    #[test]
    fn each_profile_gets_a_hud_whose_csp_reaches_its_own_daemon_only() {
        let source = default_extension_dir().expect("browser-ui/ next to the crate");
        let shipped = fs::read_to_string(source.join("manifest.json")).unwrap();
        for from in CSP_DAEMON {
            assert!(shipped.contains(from), "the shipped CSP names {from}");
        }
        assert!(!shipped.contains("127.0.0.1:*"), "no port wildcard (X02)");
        let rewritten = manifest_for_port(&shipped, 9487);
        assert!(rewritten.contains("ws://127.0.0.1:9487 http://127.0.0.1:9487"));
        assert!(!rewritten.contains(":9477"));
        assert_eq!(manifest_for_port(&shipped, 9477), shipped);
        oxidefox_protocol::Json::parse(&rewritten).expect("still JSON");

        let copy = temp_dir("hud-copy").join(HUD_COPY_DIR);
        let first = refresh_hud_copy(&source, &copy, 9487).unwrap();
        assert_eq!(
            fs::read_to_string(copy.join("manifest.json")).unwrap(),
            rewritten
        );
        assert!(copy.join("src/hud/background.mjs").is_file());
        assert!(!copy.join("tests").exists(), "the HUD only, not its tests");
        // Unchanged: nothing rewritten (the stamp keeps its date).
        let stamp = copy.join(".oxidefox-copy");
        let before = fs::metadata(&stamp).unwrap().modified().unwrap();
        assert_eq!(refresh_hud_copy(&source, &copy, 9487).unwrap(), first);
        assert_eq!(fs::metadata(&stamp).unwrap().modified().unwrap(), before);
        // Another port: rewritten.
        let other = refresh_hud_copy(&source, &copy, 9497).unwrap();
        assert_ne!(other, first);
        assert!(fs::read_to_string(copy.join("manifest.json"))
            .unwrap()
            .contains("ws://127.0.0.1:9497 "));
        assert!(!copy.with_extension("new").exists());
        let _ = fs::remove_dir_all(copy.parent().unwrap());
    }

    #[test]
    fn the_copied_hud_matches_the_packaged_one() {
        let script = include_str!("../../../scripts/package-browser.py");
        let line = script
            .lines()
            .find(|l| l.starts_with("HUD_RUNTIME = "))
            .expect("HUD_RUNTIME in package-browser.py");
        let listed: Vec<&str> = line
            .split('"')
            .enumerate()
            .filter(|(i, _)| i % 2 == 1)
            .map(|(_, s)| s)
            .collect();
        assert_eq!(listed, HUD_RUNTIME.to_vec());
    }

    #[test]
    fn build_refuses_a_directory_without_manifest() {
        let dir = temp_dir("bad");
        let options = ProfileOptions {
            target: dir.clone(),
            daemon_port: 9477,
            rdp_port: 9478,
            extension: Some(std::env::temp_dir()),
            config: Config::default(),
            overrides: None,
            debugger_server: true,
        };
        assert!(build(&options).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn repository_extension_is_found() {
        let dir = default_extension_dir().expect("browser-ui/ next to the crate");
        assert!(dir.join("manifest.json").is_file());
    }

    #[test]
    fn json_escape_handles_windows_paths() {
        assert_eq!(json_escape(r"C:\Users\ox"), r"C:\\Users\\ox");
    }
}
