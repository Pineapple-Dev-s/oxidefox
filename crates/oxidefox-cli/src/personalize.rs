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
/// The uBlock Origin Lite add-on id (`blocker = "lite"`).
pub const UBOL_ID: &str = "uBOLiteRedux@raymondhill.net";
/// uBlock Origin Lite's latest signed release on addons.mozilla.org.
pub const UBOL_URL: &str =
    "https://addons.mozilla.org/firefox/downloads/latest/uBOLiteRedux@raymondhill.net/latest.xpi";

/// The add-on id of the content blocker `config` installs: uBlock Origin
/// Lite for `blocker = "lite"`, uBlock Origin otherwise.
pub fn blocker_id(config: &Config) -> &'static str {
    if config.blocker == "lite" {
        UBOL_ID
    } else {
        UBLOCK_ID
    }
}

/// uBlock Origin Lite's managed settings (`blocker = "lite"`): optimal
/// filtering everywhere, no first-run tab, and on top of its default
/// rulesets the cookie-notice, overlay and local-network-attack ones,
/// the nearest it has to the Maximum lists (it picks the regional ruleset
/// of the browser's language by itself).
pub fn ubol_managed() -> Json {
    Json::obj(vec![
        ("defaultFiltering", Json::String("optimal".into())),
        ("disableFirstRunPage", Json::Bool(true)),
        (
            "rulesets",
            Json::Array(
                ["+annoyances-cookies", "+annoyances-overlays", "+block-lan"]
                    .iter()
                    .map(|r| Json::String((*r).into()))
                    .collect(),
            ),
        ),
    ])
}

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
/// process, the idle process kept for Firefox's own about: pages, the
/// preloaded new tab, tab warming, page thumbnails, the local
/// AI (ML) engine, Firefox Suggest's data, a deep back/forward cache, long
/// undo lists, link prefetching and
/// speculative connections, and the refresh driver follows the display
/// instead of a fixed 120 Hz, decoded images are capped at 512 MB, the
/// JavaScript heap grows 1.1x to 1.5x between collections with balanced
/// limits, and its nursery stops at 8 MB, and animated images play once.
/// Activity Stream's feeds that serve only Firefox's own new tab page
/// ([`NEWTAB_ONLY_FEEDS`]) are not started.
/// With `unload_tabs` (`tab_sleep` is not
/// `off`), tabs also unload early when the system runs low; without it,
/// no tab is ever unloaded.
///
/// `extreme` adds: two shared content processes,
/// site isolation only for
/// high-value sites (those with logins), no back/forward page cache, no
/// background reader-mode parsing, no tab hover thumbnails and a 256 MB
/// image cache cap, and reduced motion (interface and sites).
pub fn memory_prefs(level: &str, unload_tabs: bool) -> Vec<(&'static str, Pref)> {
    if level == "standard" {
        if unload_tabs {
            return Vec::new();
        }
        return vec![("browser.tabs.unloadOnLowMemory", Pref::Bool(false))];
    }
    let extreme = level == "extreme";
    let mut out: Vec<(&'static str, Pref)> = vec![
        ("dom.ipc.processPrelaunch.enabled", Pref::Bool(false)),
        // Firefox keeps one process for its own about: pages (about:home,
        // about:newtab) running even when none is open; OxideFox's start
        // page lives in its extension, so that process mostly idles (one
        // process fewer on Windows, memory lab round 21).
        ("dom.ipc.keepProcessesAlive.privilegedabout", Pref::Int(0)),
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
        ("browser.tabs.unloadOnLowMemory", Pref::Bool(unload_tabs)),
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
        // Tabs restored at start-up load only when shown (pinned ones too):
        // nothing is unloaded, but nothing is loaded before it is needed.
        ("browser.sessionstore.restore_on_demand", Pref::Bool(true)),
        (
            "browser.sessionstore.restore_pinned_tabs_on_demand",
            Pref::Bool(true),
        ),
        ("browser.sessionstore.restore_tabs_lazily", Pref::Bool(true)),
        // Shorter per-tab history, and a session file without the forward
        // pages and with a short back list.
        ("browser.sessionhistory.max_entries", Pref::Int(25)),
        ("browser.sessionstore.max_serialize_back", Pref::Int(5)),
        ("browser.sessionstore.max_serialize_forward", Pref::Int(0)),
        // Media kept in memory capped at 16 MB (default 64 MB); a smaller
        // history database.
        ("media.memory_cache_max_size", Pref::Int(16_384)),
        ("places.history.expiration.max_pages", Pref::Int(50_000)),
        // Decoded images: at most 512 MB (Gecko allows a quarter of the RAM,
        // up to 2 GB); images scrolled away are decoded again when needed.
        (
            "image.mem.surfacecache.max_size_kb",
            Pref::Int(if extreme { 262_144 } else { 524_288 }),
        ),
        // The JavaScript heap may grow 1.1x to 1.5x (not 1.5x to 3x) between
        // collections: a little more CPU for garbage collection, less
        // memory held by every busy page. Nothing is unloaded.
        (
            "javascript.options.mem.gc_low_frequency_heap_growth",
            Pref::Int(110),
        ),
        (
            "javascript.options.mem.gc_high_frequency_large_heap_growth",
            Pref::Int(120),
        ),
        (
            "javascript.options.mem.gc_high_frequency_small_heap_growth",
            Pref::Int(150),
        ),
        // Every process's young-object area (the nursery) stops at 8 MB
        // instead of 64 MB, heap limits follow the measured allocation rate
        // (SpiderMonkey's balanced limits, growth factor 20), and no empty
        // 1 MB chunk is kept in reserve. The CI memory lab measured about
        // 100 MB less with six sites, twice (December 2026).
        ("javascript.options.mem.nursery.max_kb", Pref::Int(8_192)),
        (
            "javascript.options.mem.gc_balanced_heap_limits",
            Pref::Bool(true),
        ),
        (
            "javascript.options.mem.gc_heap_growth_factor",
            Pref::Int(20),
        ),
        (
            "javascript.options.mem.gc_min_empty_chunk_count",
            Pref::Int(0),
        ),
        // Battery: timers of a background tab are budget-throttled after
        // 10 s instead of 30 s (tabs playing sound or in a call are exempt),
        // and the video of a hidden tab stops being decoded after 5 s (its
        // sound keeps playing; it resumes at once when shown). A background
        // tab already paints at most once a second in Gecko.
        ("dom.timeout.throttling_delay", Pref::Int(10_000)),
        ("media.suspend-background-video.enabled", Pref::Bool(true)),
        ("media.suspend-background-video.delay-ms", Pref::Int(5_000)),
        // Animated images (GIF, APNG, animated WebP) play once and stop on
        // their last frame instead of looping for as long as the page is
        // open: Gecko keeps every decoded frame of an animation under 20 MB
        // and draws a new one many times a second. The CI memory lab on
        // Windows, six sites: up to about 100 MB less (half of six runs,
        // about even in the others) and the idle CPU around 2 % of a core
        // instead of 4-5 % in most (rounds 22-25).
        // `prefs = {"image.animation_mode": "normal"}` brings the loops back.
        ("image.animation_mode", Pref::Str("once".into())),
        // The hidden Firefox new-tab machinery OxideFox never shows (its
        // start page replaces it): no about:home cache written at exit, no
        // story, discovery or weather feeds loaded in the main process.
        (
            "browser.startup.homepage.abouthome_cache.enabled",
            Pref::Bool(false),
        ),
        (
            "browser.newtabpage.activity-stream.feeds.system.topstories",
            Pref::Bool(false),
        ),
        (
            "browser.newtabpage.activity-stream.feeds.discoverystreamfeed",
            Pref::Bool(false),
        ),
        (
            "browser.newtabpage.activity-stream.feeds.weatherfeed",
            Pref::Bool(false),
        ),
        (
            "browser.newtabpage.activity-stream.showWeather",
            Pref::Bool(false),
        ),
    ];
    // R04: Activity Stream starts one feed per `feeds.<name>` pref that is
    // true (Store.sys.mjs), each with its modules, timers and sometimes
    // its network requests; the lab saw 60 of its modules loaded. These
    // serve only Firefox's new tab, which the HUD replaces. Kept: the ones
    // about:preferences, the places actions and the top sites read.
    out.extend(
        NEWTAB_ONLY_FEEDS
            .iter()
            .map(|&name| (name, Pref::Bool(false))),
    );
    if extreme {
        out.extend([
            ("dom.ipc.processCount", Pref::Int(2)),
            ("fission.webContentIsolationStrategy", Pref::Int(2)),
            ("reader.parse-on-load.enabled", Pref::Bool(false)),
            (
                "browser.tabs.hoverPreview.showThumbnails",
                Pref::Bool(false),
            ),
            // Reduced motion: the interface and the sites that honour
            // `prefers-reduced-motion` skip their animations (less work for
            // every frame; sites can read this one setting).
            ("ui.prefersReducedMotion", Pref::Int(1)),
        ]);
        // Gecko's accessibility engine stays off even when a Windows tool
        // asks for it (it can cost hundreds of MB), unless a screen reader
        // is running: then the browser must stay usable with it.
        if !screen_reader_active() {
            out.push(("accessibility.force_disabled", Pref::Int(1)));
        }
    } else {
        out.push(("browser.tabs.hoverPreview.showThumbnails", Pref::Bool(true)));
    }
    out
}

/// Domains never sent to the DNS-over-HTTPS resolver: development and
/// local-network names that only the system resolver knows.
pub const TRR_EXCLUDED: &str = "test,internal,lan,home.arpa,localhost,local";

/// Protection and comfort at every level: leaks closed, Mozilla telemetry
/// and promotions off, developer tools tuned.
pub fn base_prefs() -> Vec<(&'static str, Pref)> {
    vec![
        // No connectivity checks (captive portals are already off by
        // policy): Gecko's service otherwise looks up example.org,
        // cloudflare-dns.com and ipv4only.arpa and fetches
        // firefox-portal-detection.com at every start and network change
        // (the CI network inventory saw it).
        ("network.connectivity-service.enabled", Pref::Bool(false)),
        // Saved passwords: about:logins flags sites with a known breach and
        // passwords already exposed in a breach, by comparing them on the
        // computer with a downloaded list (nothing about them is sent).
        (
            "signon.management.page.breach-alerts.enabled",
            Pref::Bool(true),
        ),
        (
            "signon.management.page.vulnerable-passwords.enabled",
            Pref::Bool(true),
        ),
        // Windows: the taskbar identity (AppUserModelID) is derived from the
        // profile, so OxideFox windows never group with an installed
        // Firefox, and each OxideFox profile gets its own taskbar button.
        ("taskbar.grouping.useprofile", Pref::Bool(true)),
        // Address bar quick actions: type "screenshot", "downloads",
        // "settings"… (or ">" for the list) to run them.
        ("browser.urlbar.quickactions.enabled", Pref::Bool(true)),
        ("browser.urlbar.suggest.quickactions", Pref::Bool(true)),
        // Windows: `\\server\share` links would send the Windows (NTLM)
        // credentials to that server.
        ("network.file.disable_unc_paths", Pref::Bool(true)),
        // Downloads: written to a temporary folder until complete, files
        // opened from the panel deleted at exit, nothing added to Windows'
        // recent documents, PDF attachments opened in the built-in reader.
        (
            "browser.download.start_downloads_in_tmp_dir",
            Pref::Bool(true),
        ),
        ("browser.helperApps.deleteTempFileOnExit", Pref::Bool(true)),
        (
            "browser.download.manager.addToRecentDocs",
            Pref::Bool(false),
        ),
        (
            "browser.download.open_pdf_attachments_inline",
            Pref::Bool(true),
        ),
        // A file type seen for the first time (a program, a script…) asks
        // whether to open or save it instead of being handled silently.
        (
            "browser.download.always_ask_before_handling_new_types",
            Pref::Bool(true),
        ),
        // A page that starts a second download without a click is stopped
        // (Firefox's own spam protection, off in release builds): the
        // Downloads panel shows the blocked file with an Allow button.
        ("browser.download.enable_spam_prevention", Pref::Bool(true)),
        // A third-party subresource may not show a login prompt (phishing).
        ("network.auth.subresource-http-auth-allow", Pref::Int(1)),
        // Pages may not move or resize the window.
        ("dom.disable_window_move_resize", Pref::Bool(true)),
        // Windows protocols abused by phishing pages to run tools or open
        // a remote search folder (Follina `ms-msdt:`, `search-ms:`,
        // `ms-officecmd:`): a link to them does nothing.
        (
            "network.protocol-handler.external.ms-msdt",
            Pref::Bool(false),
        ),
        (
            "network.protocol-handler.external.search-ms",
            Pref::Bool(false),
        ),
        (
            "network.protocol-handler.external.search",
            Pref::Bool(false),
        ),
        (
            "network.protocol-handler.external.ms-officecmd",
            Pref::Bool(false),
        ),
        // No site is pre-approved by Mozilla's built-in permission list
        // (add-on installs from addons.mozilla.org ask like any other).
        ("permissions.manager.defaultsUrl", Pref::Str(String::new())),
        // A site that still allows insecure TLS renegotiation shows a broken
        // padlock.
        (
            "security.ssl.treat_unsafe_negotiation_as_broken",
            Pref::Bool(true),
        ),
        // A single word typed in the address bar is searched, not resolved.
        (
            "browser.urlbar.dnsResolveSingleWordsAfterSearch",
            Pref::Int(0),
        ),
        // DNS over HTTPS skips development and local-network names.
        (
            "network.trr.excluded-domains",
            Pref::Str(TRR_EXCLUDED.into()),
        ),
        // HTTPS-Only sends no plain-HTTP probe; without it, HTTPS-First.
        (
            "dom.security.https_only_mode_send_http_background_request",
            Pref::Bool(false),
        ),
        ("dom.security.https_first", Pref::Bool(true)),
        // Revocation through CRLite filters, without OCSP requests that tell
        // the certificate authority which sites you visit.
        ("security.pki.crlite_mode", Pref::Int(2)),
        // HTTP/3 (QUIC) kept on, with post-quantum key exchange (ML-KEM) in
        // TLS and HTTP/3; Encrypted Client Hello over HTTP/3 too.
        ("security.tls.enable_kyber", Pref::Bool(true)),
        ("network.http.http3.enable", Pref::Bool(true)),
        ("network.http.http3.enable_kyber", Pref::Bool(true)),
        ("network.dns.http3_echconfig.enabled", Pref::Bool(true)),
        // Bounce trackers, email trackers, partitioned cookies on request
        // (CHIPS), Global Privacy Control in private windows too.
        ("privacy.bounceTrackingProtection.mode", Pref::Int(1)),
        (
            "privacy.trackingprotection.emailtracking.enabled",
            Pref::Bool(true),
        ),
        (
            "network.cookie.cookieBehavior.optInPartitioning",
            Pref::Bool(true),
        ),
        (
            "privacy.globalprivacycontrol.pbmode.enabled",
            Pref::Bool(true),
        ),
        // A SOCKS proxy (a VPN client, Tor's proxy) resolves names itself.
        ("network.proxy.socks_remote_dns", Pref::Bool(true)),
        // Location from Windows rather than Google's service; the region is
        // not looked up at Mozilla.
        ("geo.provider.ms-windows-location", Pref::Bool(true)),
        ("browser.region.update.enabled", Pref::Bool(false)),
        ("browser.region.network.url", Pref::Str(String::new())),
        // No sounds of its own: find-in-page stays silent when nothing
        // matches (Firefox beeps by default on Windows).
        ("accessibility.typeaheadfind.enablesound", Pref::Bool(false)),
        // Telemetry and experiments that `oxidefox-hardened.js` predates.
        ("datareporting.usage.uploadEnabled", Pref::Bool(false)),
        // No remote changes from Mozilla: "rollouts" (features and settings
        // switched on remotely) are separate from studies since Firefox 13x
        // and stay on when studies are off; the DisableRemoteImprovements
        // policy blocks them too.
        ("nimbus.rollouts.enabled", Pref::Bool(false)),
        ("ui.new-webcompat-reporter.enabled", Pref::Bool(false)),
        (
            "browser.search.serpEventTelemetryCategorization.enabled",
            Pref::Bool(false),
        ),
        (
            "browser.crashReports.unsubmittedCheck.enabled",
            Pref::Bool(false),
        ),
        (
            "browser.urlbar.quicksuggest.dataCollection.enabled",
            Pref::Bool(false),
        ),
        ("browser.places.interactions.enabled", Pref::Bool(false)),
        (
            "browser.safebrowsing.provider.google4.dataSharing.enabled",
            Pref::Bool(false),
        ),
        // Firefox Suggest, its weather and Yelp results, sponsored tiles.
        ("browser.urlbar.quicksuggest.enabled", Pref::Bool(false)),
        ("browser.urlbar.weather.featureGate", Pref::Bool(false)),
        ("browser.urlbar.yelp.featureGate", Pref::Bool(false)),
        ("browser.topsites.contile.enabled", Pref::Bool(false)),
        // Visual search ("Search image with Google Lens" in the context
        // menu) sends the picture to a third party; the policy locks it.
        ("browser.search.visualSearch.featureGate", Pref::Bool(false)),
        // No daily upload of the installed add-on list to
        // addons.mozilla.org for their screenshots and ratings.
        ("extensions.getAddons.cache.enabled", Pref::Bool(false)),
        // Firefox's own profile manager makes profiles OxideFox does not
        // know about; `oxidefox users` and the profile picker do that.
        ("browser.profiles.enabled", Pref::Bool(false)),
        // Promotions, restart by Windows after a reboot. (Firefox View's
        // button is taken off the tab strip once by the engine script.)
        ("browser.vpn_promo.enabled", Pref::Bool(false)),
        ("browser.promo.pin.enabled", Pref::Bool(false)),
        ("browser.preferences.moreFromMozilla", Pref::Bool(false)),
        ("toolkit.winRegisterApplicationRestart", Pref::Bool(false)),
        // Developer comfort: logs kept across navigations, timestamps,
        // page messages in the browser console, rulers, measure and
        // screenshot buttons, wrapped and highlighted view-source, readable
        // copied URLs, every find match highlighted, no middle-click
        // clipboard search.
        ("devtools.webconsole.persistlog", Pref::Bool(true)),
        ("devtools.netmonitor.persistlog", Pref::Bool(true)),
        ("devtools.webconsole.timestampMessages", Pref::Bool(true)),
        (
            "devtools.browsertoolbox.scope",
            Pref::Str("everything".into()),
        ),
        ("devtools.command-button-rulers.enabled", Pref::Bool(true)),
        ("devtools.command-button-measure.enabled", Pref::Bool(true)),
        (
            "devtools.command-button-screenshot.enabled",
            Pref::Bool(true),
        ),
        (
            "devtools.responsive.reloadNotification.enabled",
            Pref::Bool(false),
        ),
        ("view_source.wrap_long_lines", Pref::Bool(true)),
        ("view_source.syntax_highlight", Pref::Bool(true)),
        ("browser.urlbar.decodeURLsOnCopy", Pref::Bool(true)),
        ("findbar.highlightAll", Pref::Bool(true)),
        (
            "browser.tabs.searchclipboardfor.middleclick",
            Pref::Bool(false),
        ),
    ]
}

/// The paranoid level on top of strict: what Tor Browser's "Safest" and
/// arkenfox do, at the cost of broken sites and sign-ins.
pub fn paranoid_prefs() -> Vec<(&'static str, Pref)> {
    vec![
        // No referrer at all from one site to another.
        ("network.http.referer.XOriginPolicy", Pref::Int(2)),
        // No insecure TLS renegotiation.
        ("security.ssl.require_safe_negotiation", Pref::Bool(true)),
        // WebRTC off: no address can leak (video calls stop working).
        ("media.peerconnection.enabled", Pref::Bool(false)),
        // Passwords filled only when you pick them.
        ("signon.autofillForms", Pref::Bool(false)),
        // No optimising JavaScript compilers (smaller attack surface, less
        // memory, slower scripts).
        ("javascript.options.ion", Pref::Bool(false)),
        ("javascript.options.baselinejit", Pref::Bool(false)),
        // Sites cannot ask for notifications or location.
        ("permissions.default.desktop-notification", Pref::Int(2)),
        ("permissions.default.geo", Pref::Int(2)),
        // An HTTP page cannot reach the local network or this PC at all
        // (Gecko otherwise asks first; HTTPS pages still ask).
        ("network.lna.block_insecure_contexts", Pref::Bool(true)),
        // No XSLT (an old XML transformation engine, rarely used, a
        // recurring source of vulnerabilities; Chrome is removing it).
        ("dom.xslt.enabled", Pref::Bool(false)),
        // No WebGPU: pages cannot drive the graphics card directly (a large,
        // young attack surface in the GPU process). The m07 shader radar then
        // sees WebGL only.
        ("dom.webgpu.enabled", Pref::Bool(false)),
    ]
}

/// Hardening for the strict and paranoid levels that keeps signed-in sites
/// (Google, GitHub…) working.
/// The fingerprinting targets strict adds to Firefox's default set:
/// processor count (reported as 2), the graphics card behind WebGL, system
/// fonts limited to the base set, gamepads, motion sensors, network type,
/// audio sample rate and screen colour depth.
pub const STRICT_FPP_OVERRIDES: &str = "+NavigatorHWConcurrency,+WebGLRenderInfo,+FontVisibilityBaseSystem,+FontVisibilityLangPack,+Gamepad,+DeviceSensors,+NetworkConnection,+AudioSampleRate,+ScreenPixelDepth";

fn strict_prefs() -> Vec<(&'static str, Pref)> {
    vec![
        // PDF files run no embedded JavaScript.
        ("pdfjs.enableScripting", Pref::Bool(false)),
        // HTTP images and media in HTTPS pages are blocked.
        (
            "security.mixed_content.block_display_content",
            Pref::Bool(true),
        ),
        // Card numbers are not stored by the browser.
        (
            "extensions.formautofill.creditCards.enabled",
            Pref::Bool(false),
        ),
        // Cross-site requests send only the origin as referrer.
        ("network.http.referer.XOriginTrimmingPolicy", Pref::Int(2)),
        // Look-alike internationalised domains show as punycode.
        ("network.IDN_show_punycode", Pref::Bool(true)),
        // No TLS 1.3 early data (replayable requests).
        ("security.tls.enable_0rtt_data", Pref::Bool(false)),
        // Certificate pinning also applies to user-added roots (MITM tools).
        ("security.cert_pinning.enforcement_level", Pref::Int(2)),
        // Certificate errors show their technical details at once.
        ("browser.xul.error_pages.expert_bad_cert", Pref::Bool(true)),
        // WebRTC behind a proxy or VPN never reveals the real address.
        (
            "media.peerconnection.ice.proxy_only_if_behind_proxy",
            Pref::Bool(true),
        ),
        // No DNS or TCP preconnection to links the page merely shows.
        ("network.dns.disablePrefetch", Pref::Bool(true)),
        (
            "browser.urlbar.speculativeConnect.enabled",
            Pref::Bool(false),
        ),
        (
            "browser.places.speculativeConnect.enabled",
            Pref::Bool(false),
        ),
        // Insecure downloads on HTTPS pages are blocked.
        ("dom.block_download_insecure", Pref::Bool(true)),
        // Pages get no motion or orientation sensor readings (a tablet's
        // accelerometer can identify the device and leak typing). The
        // battery API is already reserved to the browser itself in Gecko.
        ("device.sensors.motion.enabled", Pref::Bool(false)),
        ("device.sensors.orientation.enabled", Pref::Bool(false)),
        // Scripts known as trackers cannot reach the local network or this
        // PC (routers, printers, dev servers): blocked without asking.
        ("network.lna.block_trackers", Pref::Bool(true)),
        // No silent exceptions: Firefox's tracking-protection allow-list
        // (trackers unblocked to fix breakage) stays off; a broken site is
        // fixed only when the user turns its shield off.
        (
            "privacy.trackingprotection.allow_list.baseline.enabled",
            Pref::Bool(false),
        ),
        (
            "privacy.trackingprotection.allow_list.convenience.enabled",
            Pref::Bool(false),
        ),
    ]
}

/// Keyword search engines added next to the default one: type the alias, a
/// space and the query in the address bar (`@gh tokio spawn`). They reach
/// code, package registries, documentation, archives, independent indexes of
/// the small web, and Ahmia's index of `.onion` sites (which open in Tor
/// Browser, see `oxidefox tor`). `(name, alias, URL with {searchTerms})`.
pub const SEARCH_SHORTCUTS: &[(&str, &str, &str)] = &[
    (
        "GitHub code",
        "@gh",
        "https://github.com/search?type=code&q={searchTerms}",
    ),
    (
        "grep.app",
        "@grep",
        "https://grep.app/search?q={searchTerms}",
    ),
    (
        "Sourcegraph",
        "@sg",
        "https://sourcegraph.com/search?q={searchTerms}",
    ),
    (
        "MDN Web Docs",
        "@mdn",
        "https://developer.mozilla.org/search?q={searchTerms}",
    ),
    ("DevDocs", "@dd", "https://devdocs.io/#q={searchTerms}"),
    (
        "Stack Overflow",
        "@so",
        "https://stackoverflow.com/search?q={searchTerms}",
    ),
    (
        "crates.io",
        "@crates",
        "https://crates.io/search?q={searchTerms}",
    ),
    (
        "docs.rs",
        "@docs",
        "https://docs.rs/releases/search?query={searchTerms}",
    ),
    (
        "npm",
        "@npm",
        "https://www.npmjs.com/search?q={searchTerms}",
    ),
    ("PyPI", "@pypi", "https://pypi.org/search/?q={searchTerms}"),
    (
        "Go packages",
        "@go",
        "https://pkg.go.dev/search?q={searchTerms}",
    ),
    (
        "Docker Hub",
        "@docker",
        "https://hub.docker.com/search?q={searchTerms}",
    ),
    (
        "Hacker News",
        "@hn",
        "https://hn.algolia.com/?q={searchTerms}",
    ),
    (
        "arXiv",
        "@arxiv",
        "https://arxiv.org/search/?searchtype=all&query={searchTerms}",
    ),
    (
        "Wayback Machine",
        "@wb",
        "https://web.archive.org/web/*/{searchTerms}",
    ),
    (
        "Internet Archive",
        "@ia",
        "https://archive.org/search?query={searchTerms}",
    ),
    (
        "Marginalia",
        "@marg",
        "https://marginalia-search.com/search?query={searchTerms}",
    ),
    (
        "Mojeek",
        "@mojeek",
        "https://www.mojeek.com/search?q={searchTerms}",
    ),
    (
        "Ahmia (.onion)",
        "@onion",
        "https://ahmia.fi/search/?q={searchTerms}",
    ),
    (
        "Can I use",
        "@caniuse",
        "https://caniuse.com/?search={searchTerms}",
    ),
    (
        "RFC Editor",
        "@rfc",
        "https://www.rfc-editor.org/search/rfc_search_detail.php?title={searchTerms}",
    ),
    (
        "OSV (package vulnerabilities)",
        "@osv",
        "https://osv.dev/list?q={searchTerms}",
    ),
    (
        "CVE",
        "@cve",
        "https://www.cve.org/CVERecord/SearchResults?query={searchTerms}",
    ),
    (
        "Microsoft Learn",
        "@learn",
        "https://learn.microsoft.com/search/?terms={searchTerms}",
    ),
    (
        "winget (winstall)",
        "@winget",
        "https://winstall.app/search?q={searchTerms}",
    ),
    ("Scoop", "@scoop", "https://scoop.sh/#/apps?q={searchTerms}"),
    (
        "Chocolatey",
        "@choco",
        "https://community.chocolatey.org/packages?q={searchTerms}",
    ),
    (
        "Reddit",
        "@reddit",
        "https://www.reddit.com/search/?q={searchTerms}",
    ),
    (
        "Hugging Face",
        "@hf",
        "https://huggingface.co/models?search={searchTerms}",
    ),
    (
        "Codeberg",
        "@codeberg",
        "https://codeberg.org/explore/repos?q={searchTerms}",
    ),
    (
        "GitLab",
        "@gitlab",
        "https://gitlab.com/search?search={searchTerms}",
    ),
    (
        "Manual pages",
        "@man",
        "https://man.archlinux.org/search?q={searchTerms}",
    ),
    (
        "GitHub issues",
        "@ghi",
        "https://github.com/search?type=issues&q={searchTerms}",
    ),
    (
        "Rust std",
        "@std",
        "https://doc.rust-lang.org/std/?search={searchTerms}",
    ),
    (
        "Python docs",
        "@py",
        "https://docs.python.org/3/search.html?q={searchTerms}",
    ),
    (
        "Docker docs",
        "@dockerdocs",
        "https://docs.docker.com/search/?q={searchTerms}",
    ),
];

/// A `SearchEngines.Add` policy entry.
/// Percent-encode a search query for a URL (UTF-8; letters, digits and
/// `-._~` kept as they are, a space as `%20`).
pub fn encode_query(query: &str) -> String {
    let mut out = String::with_capacity(query.len());
    for byte in query.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                out.push(byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

/// The address to open for `words` typed after `oxidefox search`: an
/// `@alias` among them ([`SEARCH_SHORTCUTS`]) picks that engine, otherwise
/// `default_template` (a URL with `{q}` or `{searchTerms}`) is used.
pub fn search_address(words: &[String], default_template: &str) -> String {
    let alias = words.iter().find_map(|w| {
        SEARCH_SHORTCUTS
            .iter()
            .find(|(_, a, _)| a.eq_ignore_ascii_case(w))
    });
    let query: Vec<&str> = words
        .iter()
        .map(String::as_str)
        .filter(|w| alias.map_or(true, |(_, a, _)| !a.eq_ignore_ascii_case(w)))
        .collect();
    let encoded = encode_query(&query.join(" "));
    let template = alias.map_or(default_template, |(_, _, url)| url);
    template
        .replace("{searchTerms}", &encoded)
        .replace("{q}", &encoded)
}

/// The start page's bangs (`BANGS` in `start-model.mjs`, compared by a
/// test), for `!all` from the CLI: a bang wins over an `@` engine of the
/// same name, as on the start page.
const BANG_URLS: &[(&str, &str)] = &[
    ("w", "https://fr.wikipedia.org/w/index.php?search={q}"),
    ("we", "https://en.wikipedia.org/w/index.php?search={q}"),
    ("yt", "https://www.youtube.com/results?search_query={q}"),
    ("gh", "https://github.com/search?q={q}"),
    ("m", "https://www.openstreetmap.org/search?query={q}"),
    ("mdn", "https://developer.mozilla.org/search?q={q}"),
    ("rs", "https://docs.rs/releases/search?query={q}"),
    ("g", "https://www.google.com/search?q={q}"),
    ("ddg", "https://duckduckgo.com/?q={q}"),
    ("so", "https://stackoverflow.com/search?q={q}"),
    ("code", "https://grep.app/search?q={q}"),
    ("crates", "https://crates.io/search?q={q}"),
    ("npm", "https://www.npmjs.com/search?q={q}"),
    ("pypi", "https://pypi.org/search/?q={q}"),
    ("hn", "https://hn.algolia.com/?q={q}"),
    ("wb", "https://web.archive.org/web/*/{q}"),
    ("ia", "https://archive.org/search?query={q}"),
    ("marg", "https://marginalia-search.com/search?query={q}"),
    ("onion", "https://ahmia.fi/search/?q={q}"),
    ("caniuse", "https://caniuse.com/?search={q}"),
    ("osv", "https://osv.dev/list?q={q}"),
    ("learn", "https://learn.microsoft.com/search/?terms={q}"),
    ("winget", "https://winstall.app/search?q={q}"),
    ("b", "https://www.bing.com/search?q={q}"),
    ("br", "https://search.brave.com/search?q={q}"),
    ("sp", "https://www.startpage.com/do/search?query={q}"),
    ("q", "https://www.qwant.com/?q={q}"),
    ("eco", "https://www.ecosia.org/search?q={q}"),
    ("moj", "https://www.mojeek.com/search?q={q}"),
    ("img", "https://duckduckgo.com/?ia=images&iax=images&q={q}"),
    ("news", "https://duckduckgo.com/?ia=news&iar=news&q={q}"),
    ("maps", "https://www.google.com/maps/search/{q}"),
    ("wikt", "https://fr.wiktionary.org/w/index.php?search={q}"),
    ("tr", "https://www.deepl.com/translator#auto/fr/{q}"),
    ("r", "https://www.reddit.com/search/?q={q}"),
    ("imdb", "https://www.imdb.com/find/?q={q}"),
];

/// At most this many addresses for one `!all` search.
pub const FEDERATED_TABS: usize = 6;

/// `!all` among `words`: the default engine's address, then one per
/// `shortcuts` entry (a start-page bang, else an `@` engine name), without
/// duplicates, at most [`FEDERATED_TABS`]. `None` without `!all`.
/// `oxidefox search <words> !all`: the engine's address for `<words> !all`,
/// which the HUD turns into its OxideFox Search page (several sources, one
/// merged list) before anything is sent, exactly as when `!all` is typed in
/// the address bar. `None` without `!all`.
pub fn search_page_address(words: &[String], default_template: &str) -> Option<String> {
    if !words.iter().any(|w| w.eq_ignore_ascii_case("!all")) {
        return None;
    }
    let mut query: Vec<&str> = words
        .iter()
        .map(String::as_str)
        .filter(|w| !w.eq_ignore_ascii_case("!all"))
        .collect();
    if query.is_empty() {
        return None;
    }
    query.push("!all");
    let encoded = encode_query(&query.join(" "));
    Some(
        default_template
            .replace("{searchTerms}", &encoded)
            .replace("{q}", &encoded),
    )
}

pub fn federated_addresses(
    words: &[String],
    default_template: &str,
    shortcuts: &[String],
) -> Option<Vec<String>> {
    if !words.iter().any(|w| w.eq_ignore_ascii_case("!all")) {
        return None;
    }
    let query: Vec<&str> = words
        .iter()
        .map(String::as_str)
        .filter(|w| !w.eq_ignore_ascii_case("!all"))
        .collect();
    let encoded = encode_query(&query.join(" "));
    let fill = |t: &str| {
        t.replace("{searchTerms}", &encoded)
            .replace("{q}", &encoded)
    };
    let mut out = vec![fill(default_template)];
    for key in shortcuts {
        let key = key.trim_start_matches(['@', '!']).to_ascii_lowercase();
        let template = BANG_URLS
            .iter()
            .find(|(k, _)| *k == key)
            .map(|(_, u)| *u)
            .or_else(|| {
                SEARCH_SHORTCUTS
                    .iter()
                    .find(|(_, alias, _)| alias.trim_start_matches('@') == key)
                    .map(|(_, _, url)| *url)
            });
        if let Some(t) = template {
            let url = fill(t);
            if !out.contains(&url) && out.len() < FEDERATED_TABS {
                out.push(url);
            }
        }
    }
    Some(out)
}

/// No `IconURL`: Gecko would download every engine's icon from its site at
/// the first start, contacting some 35 sites nobody asked for (the CI
/// network inventory caught it); Firefox shows its generic icon instead.
fn search_engine_entry(name: &str, url: &str, alias: Option<&str>) -> Json {
    let mut pairs = vec![
        ("Name", Json::String(name.into())),
        ("URLTemplate", Json::String(url.into())),
        ("Method", Json::String("GET".into())),
        ("Description", Json::String(format!("{name} (OxideFox)"))),
    ];
    if let Some(alias) = alias {
        pairs.push(("Alias", Json::String(alias.into())));
    }
    Json::obj(pairs)
}

/// uBlock Origin lists for `blocker = "max"`, on top of its defaults.
/// AdGuard's general, cookie, social, widget, mobile-banner and "other
/// annoyances" lists are left out: they mostly repeat EasyList's (kept),
/// and uBlock Origin held them all in memory twice over. The CI memory
/// lab measured about 125 MB less with six sites on Windows (round 22);
/// AdGuard's URL-tracking and pop-up overlay lists, which EasyList does
/// not cover, stay.
pub const MAX_BLOCKER_LISTS: &[&str] = &[
    "user-filters",
    "ublock-filters",
    "ublock-badware",
    "ublock-privacy",
    "ublock-unbreak",
    "ublock-quick-fixes",
    "easylist",
    "easyprivacy",
    "urlhaus-1",
    "plowe-0",
    "adguard-spyware-url",
    "block-lan",
    "curben-phishing",
    "fanboy-cookiemonster",
    "ublock-cookies-easylist",
    "fanboy-social",
    "adguard-popup-overlays",
    "easylist-annoyances",
    "easylist-chat",
    "fanboy-ai-suggestions",
    "easylist-newsletters",
    "easylist-notifications",
    "ublock-annoyances",
];

/// uBlock Origin's regional list for a language (`fr`, `de-CH`…).
pub fn regional_blocker_lists(language: &str) -> &'static [&'static str] {
    match language.split(['-', '_']).next().unwrap_or("") {
        "fr" => &["FRA-0"],
        "de" => &["DEU-0"],
        "it" => &["ITA-0"],
        "es" => &["spa-0", "spa-1"],
        "pt" => &["spa-1"],
        "nl" => &["NLD-0"],
        "pl" => &["POL-0", "POL-3"],
        "ru" => &["RUS-0"],
        "uk" => &["UKR-0"],
        "tr" => &["TUR-0"],
        "ja" => &["JPN-1"],
        "zh" => &["CHN-0"],
        "sv" => &["SWE-1"],
        "cs" | "sk" => &["CZE-0"],
        "el" => &["GRC-0"],
        "hu" => &["HUN-0"],
        "ko" => &["KOR-1"],
        "ro" => &["ROU-1"],
        "fi" => &["FIN-0"],
        "nb" | "nn" | "no" => &["NOR-0"],
        "he" => &["ISR-0"],
        "vi" => &["VIE-1"],
        "id" => &["IDN-0"],
        "bg" => &["BGR-0"],
        "hr" => &["HRV-0"],
        "ar" => &["ara-0"],
        _ => &[],
    }
}

// Tests pin the answer per thread (an environment variable would leak into
// the tests running in parallel, and a screen reader on the developer's PC
// would change the results).
#[cfg(test)]
thread_local! {
    static SCREEN_READER_FOR_TEST: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// Whether Windows reports a running screen reader (Narrator, NVDA, JAWS…
/// set `SPI_GETSCREENREADER`). `OXIDEFOX_SCREEN_READER=1` says so too, for
/// a reader Windows does not know about.
pub fn screen_reader_active() -> bool {
    #[cfg(test)]
    {
        SCREEN_READER_FOR_TEST.with(|c| c.get())
    }
    #[cfg(not(test))]
    {
        screen_reader_reported()
    }
}

#[cfg_attr(windows, allow(unsafe_code))] // one Win32 call, see SAFETY below
#[cfg_attr(test, allow(dead_code))]
fn screen_reader_reported() -> bool {
    if std::env::var_os("OXIDEFOX_SCREEN_READER").is_some_and(|v| v == "1") {
        return true;
    }
    #[cfg(windows)]
    {
        #[link(name = "user32")]
        extern "system" {
            fn SystemParametersInfoW(action: u32, param: u32, value: *mut i32, ini: u32) -> i32;
        }
        const SPI_GETSCREENREADER: u32 = 0x0046;
        let mut on: i32 = 0;
        // SAFETY: SPI_GETSCREENREADER writes one BOOL (i32) to `value`,
        // which points to a live local.
        let ok = unsafe { SystemParametersInfoW(SPI_GETSCREENREADER, 0, &mut on, 0) };
        ok != 0 && on != 0
    }
    #[cfg(not(windows))]
    {
        false
    }
}

/// The operating system's UI language (`fr-FR`…), when known.
#[cfg_attr(windows, allow(unsafe_code))] // one Win32 call, see SAFETY below
pub fn system_language() -> Option<String> {
    #[cfg(windows)]
    {
        extern "system" {
            fn GetUserDefaultLocaleName(name: *mut u16, len: i32) -> i32;
        }
        let mut buf = [0u16; 85];
        // SAFETY: the buffer is LOCALE_NAME_MAX_LENGTH (85) wide characters.
        let n = unsafe { GetUserDefaultLocaleName(buf.as_mut_ptr(), buf.len() as i32) };
        if n > 1 {
            return Some(String::from_utf16_lossy(&buf[..(n - 1) as usize]));
        }
        None
    }
    #[cfg(not(windows))]
    {
        ["LC_ALL", "LC_MESSAGES", "LANG"]
            .iter()
            .filter_map(|k| std::env::var(k).ok())
            .find(|v| !v.is_empty() && v != "C" && v != "POSIX")
    }
}

/// Activity Stream feeds that serve only Firefox's new tab page (Gecko
/// 162's `FEEDS_DATA`, still present upstream), turned off at `saver` and
/// `extreme`: the HUD provides the new tab page.
pub const NEWTAB_ONLY_FEEDS: &[&str] = &[
    "browser.newtabpage.activity-stream.feeds.systemtick",
    "browser.newtabpage.activity-stream.feeds.sectionslayoutfeed",
    "browser.newtabpage.activity-stream.feeds.wallpaperfeed",
    "browser.newtabpage.activity-stream.feeds.webnotificationsfeed",
    "browser.newtabpage.activity-stream.feeds.adsfeed",
    "browser.newtabpage.activity-stream.feeds.inferredpersonalizationfeed",
    "browser.newtabpage.activity-stream.feeds.smartshortcutsfeed",
    "browser.newtabpage.activity-stream.feeds.newtabattributionfeed",
    "browser.newtabpage.activity-stream.feeds.newtabmessaging",
    "browser.newtabpage.activity-stream.feeds.listsfeed",
    "browser.newtabpage.activity-stream.feeds.privacyfeed",
    "browser.newtabpage.activity-stream.feeds.recentsearchesfeed",
    "browser.newtabpage.activity-stream.feeds.pictureofthedayfeed",
    "browser.newtabpage.activity-stream.feeds.framedwidgetsfeed",
    "browser.newtabpage.activity-stream.feeds.timerfeed",
    "browser.newtabpage.activity-stream.feeds.travelfeed",
    "browser.newtabpage.activity-stream.feeds.externalcomponentsfeed",
    "browser.newtabpage.activity-stream.feeds.extensionwidgetsfeed",
];

/// uBlock Origin's managed settings. Always: privacy settings (no
/// prefetching, no hyperlink auditing, no CSP reports, local IP address
/// hidden from WebRTC, network held until the lists are loaded so no ad
/// slips through at start-up, no cloud storage). With `blocker = "max"`,
/// also every list of [`MAX_BLOCKER_LISTS`] plus the regional ones,
/// re-applied at each start; with `"standard"`, uBlock keeps its default
/// lists and the user's choices.
///
/// With `memory` at `"saver"` or `"extreme"`, uBlock's list updates are
/// spaced out (U06): it looks for due lists every 4 hours instead of every
/// hour and waits 3 minutes after launch instead of 37 s. Each list it
/// updates makes it rebuild its whole engine (CPU and a memory peak) and
/// rewrite its snapshot a minute later; lists are only fetched once past
/// their own expiry, so this costs at most a few hours of freshness. A
/// list more than twice past its expiry is still fetched 2 s after
/// launch, as uBlock does by itself (uBO 1.77.4, `start.js`).
pub fn ublock_managed(config: &Config) -> Option<Json> {
    let setting = |name: &str, value: &str| {
        Json::Array(vec![Json::String(name.into()), Json::String(value.into())])
    };
    let settings = Json::Array(vec![
        setting("prefetchingDisabled", "true"),
        setting("hyperlinkAuditingDisabled", "true"),
        setting("noCSPReports", "true"),
        setting("webrtcIPAddressHidden", "true"),
        setting("suspendUntilListsAreLoaded", "true"),
        setting("cloudStorageEnabled", "false"),
    ]);
    let mut tail = vec![("userSettings", settings)];
    if config.memory != "standard" {
        tail.push((
            "advancedSettings",
            Json::Array(vec![
                setting("autoUpdatePeriod", "4"),
                setting("autoUpdateDelayAfterLaunch", "180"),
            ]),
        ));
    }
    if config.blocker != "max" {
        return Some(Json::obj(tail));
    }
    let language = if config.language == "auto" {
        system_language().unwrap_or_default()
    } else {
        config.language.clone()
    };
    let lists = MAX_BLOCKER_LISTS
        .iter()
        .chain(regional_blocker_lists(&language))
        .map(|l| Json::String((*l).into()))
        .collect();
    let mut doc = vec![(
        "toOverwrite",
        Json::obj(vec![("filterLists", Json::Array(lists))]),
    )];
    doc.extend(tail);
    Some(Json::obj(doc))
}

/// The prefs implied by `config`, in write order.
pub fn prefs(config: &Config) -> Vec<(&'static str, Pref)> {
    let mut out: Vec<(&'static str, Pref)> = Vec::new();
    let paranoid = config.privacy == Privacy::Paranoid;
    let strict = config.privacy == Privacy::Strict || paranoid;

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
    out.extend(memory_prefs(
        &config.memory,
        config::tab_sleep_minutes(config) > 0,
    ));
    // A fixed repaint rate (after the memory level, which may set its own).
    if config.frame_rate != "auto" {
        if let Ok(rate) = config.frame_rate.parse::<i64>() {
            out.push(("layout.frame_rate", Pref::Int(rate)));
        }
    }
    // Pages are offered in this language first by on-device translation.
    if config.translate_to != "auto" {
        out.push((
            "browser.translations.mostRecentTargetLanguages",
            s(&config.translate_to),
        ));
    }
    // Windows 11 Mica backdrop behind the tab strip (ignored elsewhere).
    out.push(("widget.windows.mica", Pref::Bool(config.mica)));
    // Bookmarks kept in step through a file (see bookmark_sync).
    if !config.bookmarks_file.is_empty() {
        out.push(("browser.bookmarks.autoExportHTML", Pref::Bool(true)));
        out.push(("browser.bookmarks.file", s(&config.bookmarks_file)));
    }
    // Firefox Sync, end-to-end encrypted; off unless chosen.
    let sync = config.sync != "off";
    out.push(("identity.fxaccounts.enabled", Pref::Bool(sync)));
    if config.sync.starts_with("https://") {
        out.push(("identity.sync.tokenserver.uri", s(&config.sync)));
    }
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
    // The colour scheme sites see follows `site_theme` below.
    out.push(("devtools.theme", s(devtools)));

    // Tabs, toolbars, reading comfort.
    out.push(("sidebar.revamp", Pref::Bool(true)));
    out.push(("sidebar.verticalTabs", Pref::Bool(config.vertical_tabs)));
    // Hovering a tab (vertical ones too) shows Gecko's preview: title,
    // address and, except at Ultra-light (memory_prefs), a thumbnail drawn
    // only then. Written here so it never depends on Mozilla's default.
    out.push(("browser.tabs.hoverPreview.enabled", Pref::Bool(true)));
    out.push(("browser.tabs.groups.hoverPreview.enabled", Pref::Bool(true)));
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
    // A disk cache keeps memory low; only paranoid keeps it in memory.
    out.push(("browser.cache.disk.enable", Pref::Bool(!paranoid)));
    // With a disk cache, the memory cache only needs to hold decoded hot
    // entries: 16 MB instead of Gecko's automatic size (up to 32 MB on a
    // machine with plenty of RAM). Paranoid caches in RAM only and keeps the automatic size.
    if !paranoid {
        out.push(("browser.cache.memory.capacity", Pref::Int(16_384)));
    }
    out.push(("privacy.resistFingerprinting", Pref::Bool(paranoid)));
    out.push(("privacy.fingerprintingProtection", Pref::Bool(true)));
    if strict && !paranoid {
        // Strict: more fingerprinting targets than Firefox's defaults, all
        // compatible with Google sign-in, Docs and Meet (no time zone,
        // locale, screen-size or media-device spoofing).
        out.push((
            "privacy.fingerprintingProtection.overrides",
            s(STRICT_FPP_OVERRIDES),
        ));
    }
    out.push((
        "browser.contentblocking.category",
        s(if strict { "strict" } else { "standard" }),
    ));
    out.push(("network.cookie.cookieBehavior", Pref::Int(5)));
    // Sites are told not to sell or share data (Global Privacy Control).
    out.push(("privacy.globalprivacycontrol.enabled", Pref::Bool(true)));
    out.extend(base_prefs());
    if strict {
        out.extend(strict_prefs());
    }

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
    // Read by the engine script, which places Firefox's search box with
    // the toolbar API (no pref of Firefox's own shows it any more).
    out.push(("oxidefox.search_bar", Pref::Bool(config.search_bar)));
    out.push((
        "ui.textScaleFactor",
        Pref::Int(i64::from(config.ui_text_scale)),
    ));
    if config.reduce_motion {
        out.push(("ui.prefersReducedMotion", Pref::Int(1)));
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
    // Gecko asks Google's update service about Widevine before it checks
    // whether DRM is on (GMPInstallManager): without DRM, never.
    out.push((
        "media.gmp-widevinecdm.allow-chromium-update",
        Pref::Bool(config.drm),
    ));
    out.push((
        "media.gmp-widevinecdm-l1.allow-chromium-update",
        Pref::Bool(config.drm),
    ));
    out.push(("media.gmp-widevinecdm-l1.enabled", Pref::Bool(config.drm)));

    // DNS over HTTPS: mode 2 falls back to the system resolver (robust),
    // mode 3 never does (strict), mode 5 is "off by choice".
    match config::doh_url(config) {
        Some(url) => {
            out.push(("network.trr.mode", Pref::Int(if paranoid { 3 } else { 2 })));
            out.push(("network.trr.uri", Pref::Str(url.clone())));
            out.push(("network.trr.custom_uri", Pref::Str(url)));
        }
        None => out.push(("network.trr.mode", Pref::Int(5))),
    }
    // Last, so it wins over the per-setting values above.
    if paranoid {
        out.extend(paranoid_prefs());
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

/// The "Spaces" palettes, Nocturne (dark) and Paper (light): base, surface,
/// raised surface, stroke, text, secondary text, hover fill and the
/// strength of the accent's gradient glow — the same values as
/// `browser-ui/src/design/tokens.css`.
const DARK_PALETTE: &str = "--ox-obsidian: #141318;\n    --ox-carbon: #1e1d24;\n    --ox-raised: #26252e;\n    --ox-hairline: #2f2d38;\n    --ox-titanium: #f5f4f8;\n    --ox-muted: #bcb9c8;\n    --ox-hover: rgb(255 255 255 / 0.06);\n    --ox-glow-alpha: 34%;";
const LIGHT_PALETTE: &str = "--ox-obsidian: #f6f4f0;\n    --ox-carbon: #ffffff;\n    --ox-raised: #ffffff;\n    --ox-hairline: #e6e1d9;\n    --ox-titanium: #1c1a21;\n    --ox-muted: #55515c;\n    --ox-hover: rgb(28 26 33 / 0.05);\n    --ox-glow-alpha: 26%;";

/// Firefox's own about: pages (crashed tab, network and certificate
/// errors, preferences, add-ons, passwords…) in OxideFox's theme and accent,
/// appended to `userContent.css`. Both the current design tokens and the
/// older `--in-content-*` names are set; web pages are never touched.
pub fn content_palette_css(config: &Config) -> String {
    let accent = &config.accent;
    let on = on_accent(accent);
    let vars = |canvas: &str, box_bg: &str, border: &str, text: &str, muted: &str| {
        format!(
            "    --background-color-canvas: {canvas} !important;\n    --in-content-page-background: {canvas} !important;\n    \
             --background-color-box: {box_bg} !important;\n    --in-content-box-background: {box_bg} !important;\n    \
             --border-color: {border} !important;\n    --in-content-border-color: {border} !important;\n    \
             --text-color: {text} !important;\n    --in-content-page-color: {text} !important;\n    \
             --text-color-deemphasized: {muted} !important;\n    --in-content-deemphasized-text: {muted} !important;\n"
        )
    };
    let accents = format!(
        "    --color-accent-primary: {accent} !important;\n    --in-content-accent-color: {accent} !important;\n    \
         --button-background-color-primary: {accent} !important;\n    --in-content-primary-button-background: {accent} !important;\n    \
         --button-text-color-primary: {on} !important;\n    --in-content-primary-button-text-color: {on} !important;\n    \
         --link-color: {accent} !important;\n    --focus-outline-color: {accent} !important;\n"
    );
    let dark = vars("#141318", "#1e1d24", "#2f2d38", "#f5f4f8", "#bcb9c8");
    let light = vars("#f6f4f0", "#ffffff", "#e6e1d9", "#1c1a21", "#55515c");
    let body = match config.theme {
        Theme::Dark => format!("  :root {{\n{dark}{accents}  }}\n"),
        Theme::Light => format!("  :root {{\n{light}{accents}  }}\n"),
        Theme::System => format!(
            "  :root {{\n{dark}{accents}  }}\n  @media (prefers-color-scheme: light) {{\n    :root {{\n{light}    }}\n  }}\n"
        ),
    };
    format!(
        "\n/* ==== Firefox's own pages — generated from config.json (theme: {}, accent: {accent}) ==== */\n@-moz-document url-prefix(\"about:\") {{\n{body}}}\n",
        config::theme_name(config.theme)
    )
}

/// The name of an extra OxideFox profile (Perso, Travail…) as a badge in
/// the accent colour at the start of the navigation bar, so two profile
/// windows side by side are never confused. The main profile has none.
/// Profile names are letters, digits, `-` and `_` only (see
/// `launch::valid_user_name`), so they are safe inside a CSS string.
pub fn profile_badge_css(user: Option<&str>) -> String {
    let Some(name) = user.filter(|n| {
        !n.is_empty()
            && n.chars()
                .all(|c| c.is_alphanumeric() || c == '-' || c == '_')
    }) else {
        return String::new();
    };
    format!(
        "\n/* ==== Profile badge — generated at launch (profile: {name}) ==== */\n\
         #nav-bar::before {{\n  content: \"{name}\";\n  align-self: center;\n  margin-inline: 6px 2px;\n  padding: 2px 8px;\n  \
         border-radius: 6px;\n  background: var(--ox-accent, var(--ox-rust));\n  color: var(--ox-on-accent, #09090b);\n  \
         font: 600 11px ui-monospace, \"SF Mono\", Menlo, Consolas, monospace;\n  letter-spacing: 0.02em;\n}}\n"
    )
}

/// The palette block appended to `userChrome.css`.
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
    map.insert(
        "awakeTabs".into(),
        Json::Number(f64::from(config::awake_tabs_limit(config))),
    );
    map.insert("releasesApi".into(), Json::String(RELEASES_API.into()));
    map.insert(
        "federatedEngines".into(),
        Json::Array(
            config::federated_shortcuts(config)
                .into_iter()
                .map(Json::String)
                .collect(),
        ),
    );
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
    map.insert(
        "historyDays".into(),
        Json::Number(f64::from(config.history_days)),
    );
    map.insert(
        "maxDownloads".into(),
        Json::Number(f64::from(config.max_downloads)),
    );
    map.insert(
        "uaCompat".into(),
        Json::Array(
            config::ua_compat_hosts(config)
                .into_iter()
                .map(Json::String)
                .collect(),
        ),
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
            ("Fallback", Json::Bool(config.privacy != Privacy::Paranoid)),
            ("Locked", Json::Bool(false)),
        ]),
        None => Json::obj(vec![
            ("Enabled", Json::Bool(false)),
            ("Locked", Json::Bool(false)),
        ]),
    };
    policies["PasswordManagerEnabled"] = Json::Bool(config.passwords);
    // `PrimaryPassword: false` would forbid one, so only `true` is written.
    if config.primary_password {
        policies["PrimaryPassword"] = Json::Bool(true);
    }
    // Firefox accounts stay off (base policies) unless Sync is chosen.
    if config.sync != "off" {
        policies["DisableFirefoxAccounts"] = Json::Bool(false);
    }
    // Sites allowed to keep their cookies: Firefox spares them when it
    // erases cookies on exit, so you stay signed in there.
    let keep = config::keep_cookie_hosts(config);
    if !keep.is_empty() {
        let origins = keep
            .iter()
            .map(|host| Json::String(format!("https://{host}")))
            .collect();
        policies["Cookies"] = Json::obj(vec![
            ("Allow", Json::Array(origins)),
            ("Locked", Json::Bool(false)),
        ]);
    }
    let engine = config::search_engine(config);
    let mut added = Vec::new();
    if !engine.built_in {
        // Not shipped by Firefox in every region: add it. Where a regional
        // built-in engine has the same name (Qwant and Ecosia in France),
        // Gecko's un-awaited `#addPolicyEngine` rejects with
        // `duplicate-title` without affecting search start-up, and `Default`
        // then selects the built-in engine.
        added.push(search_engine_entry(
            &engine.name,
            &engine.url.replace("{q}", "{searchTerms}"),
            None,
        ));
    }
    added.extend(
        SEARCH_SHORTCUTS
            .iter()
            .filter(|(name, _, _)| *name != engine.name)
            .map(|(name, alias, url)| search_engine_entry(name, url, Some(alias))),
    );
    policies["SearchEngines"] = Json::obj(vec![
        ("Default", Json::String(engine.name.clone())),
        ("Add", Json::Array(added)),
    ]);
    if config.language != "auto" {
        policies["RequestedLocales"] = Json::Array(vec![Json::String(config.language.clone())]);
    }
    if config.adblock {
        // One blocker at a time: the other one is removed (two would filter
        // every request twice, and keep two pages running).
        let (wanted, url, other) = if config.blocker == "lite" {
            (UBOL_ID, UBOL_URL, UBLOCK_ID)
        } else {
            (UBLOCK_ID, UBLOCK_URL, UBOL_ID)
        };
        policies["ExtensionSettings"][wanted] = Json::obj(vec![
            ("installation_mode", Json::String("normal_installed".into())),
            ("install_url", Json::String(url.into())),
            ("private_browsing", Json::Bool(true)),
        ]);
        policies["ExtensionSettings"][other] =
            Json::obj(vec![("installation_mode", Json::String("blocked".into()))]);
    } else {
        // Off means off: without an entry, the copy already in the profile
        // (bundled, installed on the first start) kept running; "blocked"
        // removes it. Turning the blocker back on installs it again.
        for id in [UBLOCK_ID, UBOL_ID] {
            policies["ExtensionSettings"][id] =
                Json::obj(vec![("installation_mode", Json::String("blocked".into()))]);
        }
    }
    let mut extensions = vec![(EXTENSION_ID, managed_storage(config, daemon_port))];
    if config.adblock {
        if config.blocker == "lite" {
            extensions.push((UBOL_ID, ubol_managed()));
        } else if let Some(ublock) = ublock_managed(config) {
            extensions.push((UBLOCK_ID, ublock));
        }
    }
    policies["3rdparty"] = Json::obj(vec![("Extensions", Json::obj(extensions))]);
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

/// `generated` policies with the per-launch agent secret handed to the HUD
/// (`browser.storage.managed`, `agentSecret`; see `agent_bridge`).
pub fn with_agent_secret(generated: &str, secret: &str) -> String {
    let Ok(mut doc) = Json::parse(generated) else {
        return generated.to_string();
    };
    let extension = Json::obj(vec![("agentSecret", Json::String(secret.into()))]);
    let mut extensions = std::collections::BTreeMap::new();
    extensions.insert(crate::profile::EXTENSION_ID.to_string(), extension);
    let patch = Json::obj(vec![(
        "policies",
        Json::obj(vec![(
            "3rdparty",
            Json::obj(vec![("Extensions", Json::Object(extensions))]),
        )]),
    )]);
    merge_json(&mut doc, &patch);
    pretty(&doc)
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
// Tests change one setting at a time on top of the defaults, for readability.
#[allow(clippy::field_reassign_with_default)]
mod tests {

    #[test]
    fn the_new_tab_only_feeds_stay_off_below_standard() {
        let prefs = super::memory_prefs("saver", true);
        for name in super::NEWTAB_ONLY_FEEDS {
            assert!(name.starts_with("browser.newtabpage.activity-stream.feeds."));
            assert!(
                prefs
                    .iter()
                    .any(|(n, v)| n == name && matches!(v, super::Pref::Bool(false))),
                "{name}"
            );
        }
        // What about:preferences, the places actions and the top sites read.
        for kept in [
            "aboutpreferences",
            "places",
            "prefs",
            "system.topsites",
            "newtabinit",
        ] {
            let name = format!("browser.newtabpage.activity-stream.feeds.{kept}");
            assert!(!prefs.iter().any(|(n, _)| *n == name), "{kept}");
        }
        assert!(super::memory_prefs("extreme", true)
            .iter()
            .any(|(n, _)| *n == super::NEWTAB_ONLY_FEEDS[0]));
        assert!(super::memory_prefs("standard", true).is_empty());
    }
    use super::*;

    #[cfg(windows)]
    #[test]
    fn windows_reports_its_language_through_the_api() {
        // GetUserDefaultLocaleName on the CI runner: a tag such as en-US.
        let language = system_language().expect("the Windows API answers");
        let primary = language.split(['-', '_']).next().unwrap_or("");
        assert!(
            (2..=3).contains(&primary.len()) && primary.chars().all(|c| c.is_ascii_alphabetic()),
            "{language}"
        );
    }

    #[test]
    fn the_new_settings_reach_the_engine() {
        let mut c = Config::default();
        let find = |c: &Config, name: &str| {
            prefs(c)
                .into_iter()
                .rev()
                .find(|(n, _)| *n == name)
                .map(|(_, v)| v)
        };
        // Defaults: no Mica, screen rate, no Sync, the strict extras.
        assert_eq!(find(&c, "widget.windows.mica"), Some(Pref::Bool(false)));
        assert_eq!(
            find(&c, "identity.fxaccounts.enabled"),
            Some(Pref::Bool(false))
        );
        assert_eq!(find(&c, "layout.frame_rate"), Some(Pref::Int(-1)));
        assert_eq!(
            find(&c, "privacy.fingerprintingProtection.overrides"),
            Some(s(STRICT_FPP_OVERRIDES))
        );
        assert_eq!(
            find(&c, "taskbar.grouping.useprofile"),
            Some(Pref::Bool(true))
        );
        assert_eq!(
            find(&c, "signon.management.page.breach-alerts.enabled"),
            Some(Pref::Bool(true))
        );
        for target in [
            "JSDateTimeUTC",
            "JSLocale",
            "MediaDevices",
            "ScreenRect",
            "AllTargets",
        ] {
            assert!(
                !STRICT_FPP_OVERRIDES.contains(target),
                "{target} would break Google"
            );
        }
        let base = Json::parse(r#"{"policies":{"DisableFirefoxAccounts":true}}"#).unwrap();
        let p = policies(&base, &c, 9477);
        assert_eq!(
            p["policies"].get("PrimaryPassword"),
            None,
            "false would forbid one"
        );
        assert_eq!(p["policies"]["DisableFirefoxAccounts"], Json::Bool(true));

        c.mica = true;
        c.frame_rate = "30".into();
        c.translate_to = "fr".into();
        c.sync = "https://sync.example/token/1.0/sync/1.5".into();
        c.primary_password = true;
        assert_eq!(find(&c, "widget.windows.mica"), Some(Pref::Bool(true)));
        assert_eq!(find(&c, "layout.frame_rate"), Some(Pref::Int(30)));
        assert_eq!(
            find(&c, "browser.translations.mostRecentTargetLanguages"),
            Some(s("fr"))
        );
        assert_eq!(
            find(&c, "identity.fxaccounts.enabled"),
            Some(Pref::Bool(true))
        );
        assert_eq!(
            find(&c, "identity.sync.tokenserver.uri"),
            Some(s("https://sync.example/token/1.0/sync/1.5"))
        );
        let p = policies(&base, &c, 9477);
        assert_eq!(p["policies"]["PrimaryPassword"], Json::Bool(true));
        assert_eq!(p["policies"]["DisableFirefoxAccounts"], Json::Bool(false));
        c.privacy = Privacy::Paranoid;
        assert_eq!(
            find(&c, "privacy.fingerprintingProtection.overrides"),
            None,
            "RFP covers it"
        );
        c.history_days = 30;
        c.ua_compat = "bank.example".into();
        let m = managed_storage(&c, 9477);
        assert_eq!(m["historyDays"], Json::Number(30.0));
        assert_eq!(
            m["uaCompat"],
            Json::Array(vec![Json::String("bank.example".into())])
        );
    }

    #[test]
    fn the_settings_page_lists_the_same_blocker_lists() {
        let js = include_str!("../../../browser-ui/src/hud/settings-model.mjs");
        let block = &js[js.find("export const BLOCKER_LIST_GROUPS").unwrap()..];
        let block = &block[..block.find("]);").unwrap()];
        let mut ids: Vec<&str> = block
            .split("[\"")
            .skip(1)
            .filter_map(|s| s.split('"').next())
            .collect();
        let mut want: Vec<&str> = MAX_BLOCKER_LISTS.to_vec();
        ids.sort_unstable();
        want.sort_unstable();
        assert_eq!(ids, want);
        let regional = &js[js.find("export const REGIONAL_BLOCKER_LISTS").unwrap()..];
        let regional = &regional[..regional.find("});").unwrap()];
        for lang in [
            "fr", "de", "it", "es", "pt", "nl", "pl", "ru", "uk", "tr", "ja", "zh", "sv", "cs",
            "sk", "el", "hu", "ko", "ro", "fi", "nb", "nn", "no", "he", "vi", "id", "bg", "hr",
            "ar",
        ] {
            let lists: Vec<String> = regional_blocker_lists(lang)
                .iter()
                .map(|l| format!("\"{l}\""))
                .collect();
            assert!(!lists.is_empty(), "{lang}");
            assert!(
                regional.contains(&format!(" {lang}: [{}]", lists.join(", "))),
                "{lang}"
            );
        }
        assert_eq!(regional.matches(": [").count(), 29);
    }

    #[test]
    fn federated_search_from_the_cli_matches_the_start_page() {
        let js = include_str!("../../../browser-ui/src/hud/start-model.mjs");
        let block = &js[js.find("export const BANGS").unwrap()..];
        let block = &block[..block.find("});").unwrap()];
        let count = block.matches(", url: \"").count();
        assert_eq!(count, BANG_URLS.len(), "every start-page bang is mirrored");
        for (key, url) in BANG_URLS {
            assert!(block.contains(&format!("  {key}: {{")), "{key}");
            assert!(block.contains(&format!("url: \"{url}\"")), "{key}");
        }
        let words: Vec<String> = ["rust", "!all", "async"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        let shortcuts: Vec<String> = ["w", "@crates", "w", "nope", "gh", "so", "mdn", "yt"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        let urls =
            federated_addresses(&words, "https://duckduckgo.com/?q={q}", &shortcuts).unwrap();
        assert_eq!(urls.len(), FEDERATED_TABS);
        assert_eq!(urls[0], "https://duckduckgo.com/?q=rust%20async");
        assert_eq!(
            urls[1],
            "https://fr.wikipedia.org/w/index.php?search=rust%20async"
        );
        assert_eq!(urls[2], "https://crates.io/search?q=rust%20async");
        assert_eq!(urls[3], "https://github.com/search?q=rust%20async");
        assert!(federated_addresses(&words[..1], "https://x/?q={q}", &shortcuts).is_none());
        // Without --tabs, `!all` opens the OxideFox Search page through the
        // HUD's redirect of `<words> !all` (browser-ui/tests/search.test.mjs
        // checks the same address on the extension side).
        let words: Vec<String> = ["rust", "async", "!all"].map(String::from).to_vec();
        assert_eq!(
            search_page_address(&words, "https://duckduckgo.com/?q={q}").as_deref(),
            Some("https://duckduckgo.com/?q=rust%20async%20%21all")
        );
        assert!(search_page_address(&words[..2], "https://x/?q={q}").is_none());
        assert!(search_page_address(&words[2..], "https://x/?q={q}").is_none());
    }

    #[test]
    fn kept_sites_keep_their_cookies_when_cookies_are_erased_on_exit() {
        let base = Json::parse(r#"{"policies":{}}"#).unwrap();
        let mut c = Config::default();
        assert!(policies(&base, &c, 9477)["policies"]
            .get("Cookies")
            .is_none());
        c.clear_on_exit = "all".into();
        crate::config::apply(
            &mut c,
            "keep_cookies",
            &Json::String("https://Google.com/, accounts.google.com".into()),
        )
        .unwrap();
        assert_eq!(c.keep_cookies, "google.com, accounts.google.com");
        let out = policies(&base, &c, 9477);
        assert_eq!(
            out["policies"]["Cookies"]["Allow"],
            Json::Array(vec![
                Json::String("https://google.com".into()),
                Json::String("https://accounts.google.com".into()),
            ])
        );
        assert!(
            crate::config::apply(&mut c, "keep_cookies", &Json::String("a b/c".into())).is_err()
        );
    }

    #[test]
    fn the_agent_secret_joins_the_hud_managed_storage() {
        let base = r#"{"policies":{"3rdparty":{"Extensions":{"oxidefox@oxidefox.dev":{"daemonPort":9477}}}}}"#;
        let out = Json::parse(&with_agent_secret(base, "abc123")).unwrap();
        let hud = &out["policies"]["3rdparty"]["Extensions"]["oxidefox@oxidefox.dev"];
        assert_eq!(hud["agentSecret"], Json::String("abc123".into()));
        assert_eq!(hud["daemonPort"], Json::Number(9477.0), "the rest is kept");
        assert_eq!(with_agent_secret("not json", "x"), "not json");
    }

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
        assert_eq!(
            pref(&saver, "dom.ipc.keepProcessesAlive.privilegedabout"),
            Some(&Pref::Int(0))
        );
        assert_eq!(
            pref(&saver, "image.animation_mode"),
            Some(&Pref::Str("once".into()))
        );
        assert!(pref(&saver, "fission.webContentIsolationStrategy").is_none());
        assert_eq!(
            pref(&saver, "image.mem.surfacecache.max_size_kb"),
            Some(&Pref::Int(524_288))
        );
        let large = pref(
            &saver,
            "javascript.options.mem.gc_high_frequency_large_heap_growth",
        );
        let small = pref(
            &saver,
            "javascript.options.mem.gc_high_frequency_small_heap_growth",
        );
        match (large, small) {
            (Some(Pref::Int(l)), Some(Pref::Int(s))) => {
                assert!(
                    100 < *l && l <= s,
                    "growth factors are percentages over 100"
                )
            }
            other => panic!("heap growth prefs missing: {other:?}"),
        }
        c.memory = "extreme".into();
        let extreme = prefs(&c);
        assert_eq!(
            pref(&extreme, "image.mem.surfacecache.max_size_kb"),
            Some(&Pref::Int(262_144))
        );
        assert_eq!(pref(&extreme, "dom.ipc.processCount"), Some(&Pref::Int(2)));
        assert_eq!(
            pref(&extreme, "image.animation_mode"),
            Some(&Pref::Str("once".into()))
        );
        assert_eq!(
            pref(&extreme, "browser.tabs.hoverPreview.showThumbnails"),
            Some(&Pref::Bool(false))
        );
        assert_eq!(
            extreme
                .iter()
                .filter(|(k, _)| *k == "browser.tabs.hoverPreview.showThumbnails")
                .count(),
            1,
            "one value, no contradiction"
        );
        assert_eq!(
            pref(&extreme, "dom.timeout.throttling_delay"),
            Some(&Pref::Int(10_000))
        );
        assert_eq!(
            pref(&extreme, "media.suspend-background-video.enabled"),
            Some(&Pref::Bool(true))
        );
        assert_eq!(
            pref(&extreme, "browser.sessionhistory.max_total_viewers"),
            Some(&Pref::Int(0))
        );
        c.memory = "standard".into();
        assert!(memory_prefs(&c.memory, true).is_empty());
        assert_eq!(
            memory_prefs("saver", false)
                .into_iter()
                .find(|(k, _)| *k == "browser.tabs.unloadOnLowMemory"),
            Some(("browser.tabs.unloadOnLowMemory", Pref::Bool(false)))
        );
        assert!(pref(&prefs(&c), "browser.newtab.preload").is_none());
        let managed = managed_storage(&Config::default(), 9477);
        assert_eq!(managed["tabSleepMinutes"], Json::Number(0.0));
        assert_eq!(managed["awakeTabs"], Json::Number(0.0));
        assert_eq!(managed["memory"], Json::String("saver".into()));
    }

    #[test]
    fn defaults_are_everyday_friendly() {
        let p = prefs(&Config::default());
        assert_eq!(
            pref(&p, "browser.download.always_ask_before_handling_new_types"),
            Some(&Pref::Bool(true)),
            "a new file type asks before it is opened"
        );
        assert_eq!(
            pref(&p, "browser.download.enable_spam_prevention"),
            Some(&Pref::Bool(true)),
            "a burst of downloads without a click is stopped"
        );
        assert_eq!(
            pref(&p, "browser.cache.memory.capacity"),
            Some(&Pref::Int(16_384))
        );
        for scheme in ["ms-msdt", "search-ms", "ms-officecmd"] {
            let key = format!("network.protocol-handler.external.{scheme}");
            assert!(
                p.iter().any(|(k, v)| *k == key && *v == Pref::Bool(false)),
                "{scheme}: links cannot start Windows tools"
            );
        }
        assert_eq!(
            pref(&p, "browser.startup.homepage.abouthome_cache.enabled"),
            Some(&Pref::Bool(false))
        );
        let mut ram_only = Config::default();
        ram_only.privacy = Privacy::Paranoid;
        assert!(pref(&prefs(&ram_only), "browser.cache.memory.capacity").is_none());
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
        // Quad9 (malware-blocking DNS) with a plain-DNS fallback.
        assert_eq!(pref(&p, "network.trr.mode"), Some(&Pref::Int(2)));
        assert_eq!(pref(&p, "media.eme.enabled"), Some(&Pref::Bool(false)));
        // Without DRM, Gecko never asks Google about Widevine.
        assert_eq!(
            pref(&p, "media.gmp-widevinecdm.allow-chromium-update"),
            Some(&Pref::Bool(false))
        );
        assert_eq!(
            pref(&p, "media.gmp-widevinecdm-l1.allow-chromium-update"),
            Some(&Pref::Bool(false))
        );
        assert_eq!(
            pref(&p, "network.connectivity-service.enabled"),
            Some(&Pref::Bool(false)),
            "no connectivity checks at any level"
        );
        assert!(pref(&p, "browser.startup.homepage").is_none());
        assert_eq!(
            pref(&p, "privacy.globalprivacycontrol.enabled"),
            Some(&Pref::Bool(true))
        );
        assert_eq!(
            pref(&p, "browser.contentblocking.category"),
            Some(&Pref::Str("strict".into()))
        );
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
        // Strict keeps sign-ins working: no fingerprinting resistance.
        assert_eq!(
            pref(&p, "privacy.resistFingerprinting"),
            Some(&Pref::Bool(false))
        );
        assert_eq!(
            pref(&p, "network.http.referer.XOriginTrimmingPolicy"),
            Some(&Pref::Int(2))
        );
        assert_eq!(
            pref(&p, "device.sensors.motion.enabled"),
            Some(&Pref::Bool(false)),
            "no sensor readings for pages in strict"
        );
        assert_eq!(
            pref(&p, "browser.cache.disk.enable"),
            Some(&Pref::Bool(true))
        );
        assert_eq!(
            pref(&p, "extensions.activeThemeID"),
            Some(&s("firefox-compact-light@mozilla.org"))
        );
        assert_eq!(pref(&p, "intl.locale.requested"), Some(&s("fr,en-US")));
        assert_eq!(pref(&p, "intl.accept_languages"), Some(&s("fr, en-US, en")));
        assert_eq!(pref(&p, "network.trr.mode"), Some(&Pref::Int(2)));
        assert_eq!(pref(&p, "media.eme.enabled"), Some(&Pref::Bool(true)));
        assert_eq!(
            pref(&p, "media.gmp-widevinecdm.allow-chromium-update"),
            Some(&Pref::Bool(true))
        );
        c.privacy = Privacy::Paranoid;
        let p = prefs(&c);
        assert_eq!(
            pref(&p, "privacy.resistFingerprinting"),
            Some(&Pref::Bool(true))
        );
        assert_eq!(
            pref(&p, "browser.cache.disk.enable"),
            Some(&Pref::Bool(false))
        );
        assert_eq!(pref(&p, "network.trr.mode"), Some(&Pref::Int(3)));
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
    fn extra_profiles_get_a_badge() {
        assert_eq!(profile_badge_css(None), "");
        assert_eq!(profile_badge_css(Some("bad\"name")), "");
        let css = profile_badge_css(Some("Travail"));
        assert!(css.contains("#nav-bar::before"));
        assert!(css.contains("content: \"Travail\""));
        assert_eq!(css.matches('{').count(), css.matches('}').count());
    }

    #[test]
    fn about_pages_follow_the_theme_and_accent() {
        let mut c = Config::default();
        c.theme = Theme::Light;
        c.accent = "#1e3a8a".into();
        let css = content_palette_css(&c);
        assert!(css.contains("@-moz-document url-prefix(\"about:\")"));
        assert!(css.contains("--background-color-canvas: #f6f4f0"));
        assert!(css.contains("--in-content-page-background: #f6f4f0"));
        assert!(css.contains("--color-accent-primary: #1e3a8a"));
        assert!(css.contains("--button-text-color-primary: #ffffff"));
        assert_eq!(css.matches('{').count(), css.matches('}').count());
        c.theme = Theme::System;
        let css = content_palette_css(&c);
        assert!(css.contains("prefers-color-scheme: light") && css.contains("#141318"));
        assert_eq!(css.matches('{').count(), css.matches('}').count());
    }

    #[test]
    fn chrome_and_pages_share_the_spaces_palette() {
        let tokens = include_str!("../../../browser-ui/src/design/tokens.css");
        for palette in [DARK_PALETTE, LIGHT_PALETTE] {
            for decl in palette.split(';').map(str::trim).filter(|d| !d.is_empty()) {
                assert!(
                    tokens.contains(&format!("{decl};")),
                    "tokens.css lacks {decl}"
                );
            }
        }
        let css = palette_css(&Config::default());
        assert!(
            !css.contains("selected"),
            "the current tab is a quiet layer, not filled with the accent"
        );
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

    /// Every pref set twice in one generated list gets the same value both
    /// times, so no section silently undoes another.
    fn assert_consistent(list: &[(&'static str, Pref)]) {
        let mut seen: BTreeMap<&str, &Pref> = BTreeMap::new();
        for (name, value) in list {
            if let Some(before) = seen.insert(name, value) {
                assert_eq!(before, value, "{name} is set to two different values");
            }
        }
    }

    #[test]
    fn levels_never_contradict_themselves() {
        let mut c = Config::default();
        assert_consistent(&prefs(&c));
        c.memory = "extreme".into();
        c.privacy = Privacy::Balanced;
        assert_consistent(&prefs(&c));
        c.memory = "standard".into();
        c.doh = "off".into();
        assert_consistent(&prefs(&c));
        // Paranoid is applied last on purpose: its values are the final ones.
        c.privacy = Privacy::Paranoid;
        let p = prefs(&c);
        for (name, value) in paranoid_prefs() {
            assert_eq!(pref(&p, name), Some(&value), "{name}");
        }
        let cut = p.len() - paranoid_prefs().len();
        assert_consistent(&p[..cut]);
    }

    #[test]
    fn every_level_closes_the_known_leaks() {
        for privacy in [Privacy::Balanced, Privacy::Strict, Privacy::Paranoid] {
            let mut c = Config::default();
            c.privacy = privacy;
            let p = prefs(&c);
            for (name, want) in [
                ("network.file.disable_unc_paths", Pref::Bool(true)),
                (
                    "browser.urlbar.dnsResolveSingleWordsAfterSearch",
                    Pref::Int(0),
                ),
                ("privacy.bounceTrackingProtection.mode", Pref::Int(1)),
                ("nimbus.rollouts.enabled", Pref::Bool(false)),
                ("datareporting.usage.uploadEnabled", Pref::Bool(false)),
                ("network.proxy.socks_remote_dns", Pref::Bool(true)),
                ("devtools.netmonitor.persistlog", Pref::Bool(true)),
                ("security.tls.enable_kyber", Pref::Bool(true)),
                ("browser.search.visualSearch.featureGate", Pref::Bool(false)),
                ("extensions.getAddons.cache.enabled", Pref::Bool(false)),
                ("browser.profiles.enabled", Pref::Bool(false)),
            ] {
                assert_eq!(pref(&p, name), Some(&want), "{name} at {privacy:?}");
            }
            assert_eq!(
                pref(&p, "network.trr.excluded-domains"),
                Some(&Pref::Str(TRR_EXCLUDED.into()))
            );
            let strict = privacy != Privacy::Balanced;
            assert_eq!(
                pref(&p, "pdfjs.enableScripting").is_some(),
                strict,
                "PDF scripts off from strict up"
            );
        }
        assert!(TRR_EXCLUDED.split(',').any(|d| d == "test"));
    }

    #[test]
    fn saver_restores_lazily_and_extreme_drops_accessibility() {
        let mut c = Config::default();
        let p = prefs(&c);
        assert_eq!(
            pref(&p, "browser.sessionstore.restore_pinned_tabs_on_demand"),
            Some(&Pref::Bool(true))
        );
        assert_eq!(
            pref(&p, "browser.sessionstore.max_serialize_forward"),
            Some(&Pref::Int(0))
        );
        assert!(pref(&p, "accessibility.force_disabled").is_none());
        assert_eq!(
            pref(&p, "image.animation_mode"),
            Some(&Pref::Str("once".into())),
            "saver plays animated images once (memory lab rounds 22-24)"
        );
        // Tab previews on hover: on everywhere, thumbnails except Ultra-light.
        assert_eq!(
            pref(&p, "browser.tabs.hoverPreview.enabled"),
            Some(&Pref::Bool(true))
        );
        assert_eq!(
            pref(&p, "browser.tabs.hoverPreview.showThumbnails"),
            Some(&Pref::Bool(true))
        );
        c.memory = "extreme".into();
        assert_eq!(
            pref(&prefs(&c), "accessibility.force_disabled"),
            Some(&Pref::Int(1))
        );
        // A running screen reader keeps the accessibility engine on.
        SCREEN_READER_FOR_TEST.with(|r| r.set(true));
        let with_reader = prefs(&c);
        SCREEN_READER_FOR_TEST.with(|r| r.set(false));
        assert!(pref(&with_reader, "accessibility.force_disabled").is_none());
    }

    #[test]
    fn regional_lists_follow_the_language() {
        assert_eq!(regional_blocker_lists("fr-FR"), &["FRA-0"]);
        assert_eq!(regional_blocker_lists("de_CH"), &["DEU-0"]);
        assert!(regional_blocker_lists("en").is_empty());
        let mut c = Config::default();
        c.language = "fr".into();
        let m = ublock_managed(&c).unwrap();
        let text = pretty(&m);
        assert!(text.contains("FRA-0") && text.contains("prefetchingDisabled"));
        assert_eq!(regional_blocker_lists("sv-SE"), &["SWE-1"]);
        assert_eq!(regional_blocker_lists("cs"), &["CZE-0"]);
    }

    /// uBlock Origin's filter-list ids (a frozen copy of its `assets.json`):
    /// a misspelt id would be silently ignored by uBlock.
    const UBLOCK_CATALOG: &str = "ALB-0 BGR-0 CHN-0 CZE-0 DEU-0 EST-0 FIN-0 FRA-0 GRC-0 HRV-0 \
        HUN-0 IDN-0 IND-0 IRN-0 ISL-0 ISR-0 ITA-0 JPN-1 KOR-1 LTU-0 LVA-0 MKD-0 NLD-0 NOR-0 \
        POL-0 POL-3 ROU-1 RUS-0 RUS-1 SVN-0 SWE-1 THA-0 TUR-0 UKR-0 VIE-1 adguard-cookies \
        adguard-generic adguard-mobile adguard-mobile-app-banners adguard-other-annoyances \
        adguard-popup-overlays adguard-social adguard-spyware-url adguard-widgets ara-0 \
        block-lan curben-phishing dpollock-0 easylist easylist-annoyances easylist-chat \
        easylist-newsletters easylist-notifications easyprivacy fanboy-ai-suggestions \
        fanboy-cookiemonster fanboy-social fanboy-thirdparty_social plowe-0 spa-0 spa-1 \
        ublock-annoyances ublock-badware ublock-cookies-adguard ublock-cookies-easylist \
        ublock-experimental ublock-filters ublock-privacy ublock-quick-fixes ublock-unbreak \
        urlhaus-1";

    #[test]
    fn search_shortcuts_are_unique_https_templates() {
        let mut aliases = std::collections::BTreeSet::new();
        for (name, alias, url) in SEARCH_SHORTCUTS {
            assert!(alias.starts_with('@') && alias.len() > 1, "{alias}");
            assert!(
                alias[1..].chars().all(|c| c.is_ascii_lowercase()),
                "{alias}"
            );
            assert!(aliases.insert(*alias), "{alias} is used twice");
            assert!(url.starts_with("https://"), "{name}: {url}");
            assert!(url.contains("{searchTerms}"), "{name}: {url}");
            assert!(!name.is_empty());
        }
        assert!(SEARCH_SHORTCUTS.len() >= 36);
    }

    #[test]
    fn start_page_knows_every_keyword_engine() {
        let js = include_str!("../../../browser-ui/src/hud/start-model.mjs");
        let keywords = &js[js.find("export const KEYWORDS").unwrap()..];
        let keywords = &keywords[..keywords.find("});").unwrap()];
        for (name, alias, url) in SEARCH_SHORTCUTS {
            let line = format!(
                "  {}: {{ name: \"{name}\", url: \"{}\" }},",
                &alias[1..],
                url.replace("{searchTerms}", "{q}")
            );
            assert!(keywords.contains(&line), "missing in KEYWORDS: {line}");
        }
        assert_eq!(keywords.matches(" name: ").count(), SEARCH_SHORTCUTS.len());
    }

    #[test]
    fn every_blocker_list_exists_in_the_ublock_catalog() {
        let catalog: Vec<&str> = UBLOCK_CATALOG.split_whitespace().collect();
        for id in MAX_BLOCKER_LISTS {
            assert!(*id == "user-filters" || catalog.contains(id), "{id}");
        }
        for lang in [
            "fr", "de", "it", "es", "pt", "nl", "pl", "ru", "uk", "tr", "ja", "zh", "sv", "cs",
            "sk", "el", "hu", "ko", "ro", "fi", "nb", "he", "vi", "id", "bg", "hr", "ar",
        ] {
            let lists = regional_blocker_lists(lang);
            assert!(!lists.is_empty(), "{lang}");
            for id in lists {
                assert!(catalog.contains(id), "{lang}: {id}");
            }
        }
    }

    #[test]
    fn ublock_privacy_settings_apply_with_the_standard_lists_too() {
        let mut c = Config::default();
        c.blocker = "standard".into();
        let text = pretty(&ublock_managed(&c).unwrap());
        assert!(
            !text.contains("toOverwrite"),
            "standard keeps uBlock's lists"
        );
        for name in [
            "webrtcIPAddressHidden",
            "suspendUntilListsAreLoaded",
            "cloudStorageEnabled",
            "noCSPReports",
        ] {
            assert!(text.contains(name), "{name}");
        }
    }

    #[test]
    fn terminal_searches_pick_an_alias_anywhere_and_encode_the_query() {
        let words = |list: &[&str]| list.iter().map(|w| w.to_string()).collect::<Vec<_>>();
        let ddg = "https://duckduckgo.com/?q={q}";
        assert_eq!(
            search_address(&words(&["café", "&", "crème"]), ddg),
            "https://duckduckgo.com/?q=caf%C3%A9%20%26%20cr%C3%A8me"
        );
        assert_eq!(
            search_address(&words(&["tokio", "spawn", "@GH"]), ddg),
            "https://github.com/search?type=code&q=tokio%20spawn"
        );
        assert_eq!(encode_query("a-b_c.d~e/f"), "a-b_c.d~e%2Ff");
    }

    #[test]
    fn the_lite_blocker_swaps_ublock_origin_for_ublock_origin_lite() {
        let base = Json::parse(r#"{"policies":{}}"#).unwrap();
        let mut c = Config::default();
        assert_eq!(blocker_id(&c), UBLOCK_ID);
        let doc = policies(&base, &c, 1);
        let settings = &doc["policies"]["ExtensionSettings"];
        assert_eq!(
            settings[UBOL_ID]["installation_mode"],
            Json::String("blocked".into()),
            "with uBlock Origin, Lite is removed"
        );
        c.blocker = "lite".into();
        assert_eq!(blocker_id(&c), UBOL_ID);
        let doc = policies(&base, &c, 1);
        let p = &doc["policies"];
        let lite = &p["ExtensionSettings"][UBOL_ID];
        assert_eq!(
            lite["installation_mode"],
            Json::String("normal_installed".into())
        );
        assert_eq!(lite["install_url"], Json::String(UBOL_URL.into()));
        assert_eq!(lite["private_browsing"], Json::Bool(true));
        assert_eq!(
            p["ExtensionSettings"][UBLOCK_ID]["installation_mode"],
            Json::String("blocked".into()),
            "never two blockers"
        );
        let managed = &p["3rdparty"]["Extensions"];
        assert!(managed.get(UBLOCK_ID).is_none());
        assert_eq!(
            managed[UBOL_ID]["defaultFiltering"],
            Json::String("optimal".into())
        );
        assert_eq!(managed[UBOL_ID]["disableFirstRunPage"], Json::Bool(true));
        let Json::Array(rulesets) = &managed[UBOL_ID]["rulesets"] else {
            panic!("rulesets must be a list");
        };
        // Ruleset ids from uBlock Origin Lite's platform/mv3/rulesets.json.
        for r in rulesets {
            let Json::String(r) = r else { panic!() };
            assert!(
                ["+annoyances-cookies", "+annoyances-overlays", "+block-lan"].contains(&r.as_str()),
                "{r}"
            );
        }
        c.adblock = false;
        let doc = policies(&base, &c, 1);
        let settings = doc["policies"].get("ExtensionSettings");
        // Both blockers removed, the one already in the profile included.
        for id in [UBOL_ID, UBLOCK_ID] {
            let mode = settings
                .and_then(|s| s.get(id))
                .and_then(|e| e.get("installation_mode"));
            assert_eq!(mode, Some(&Json::String("blocked".into())), "{id}");
        }
        let managed = doc["policies"]["3rdparty"]["Extensions"].get(UBLOCK_ID);
        assert!(managed.is_none());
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
        let added = pretty(&p["SearchEngines"]["Add"]);
        assert!(added.contains("\"Alias\": \"@gh\"") && added.contains("ahmia.fi"));
        assert!(
            !added.contains("IconURL") && !added.contains("favicon"),
            "an icon address makes Gecko contact every engine's site at the first start"
        );
        assert!(
            added.contains("https://www.qwant.com/?q={searchTerms}") || added.contains("Qwant")
        );
        let lists = &p["3rdparty"]["Extensions"][UBLOCK_ID]["toOverwrite"]["filterLists"];
        let lists = match lists {
            Json::Array(a) => a.clone(),
            other => panic!("filterLists is {other:?}"),
        };
        for want in ["easylist", "ublock-annoyances", "block-lan", "user-filters"] {
            assert!(lists.contains(&Json::String(want.into())), "{want}");
        }
        // U09: uBlock keeps its compiled engine (the "selfie") across starts
        // as long as the list selection holds; re-applying the same
        // `filterLists` at each start does not touch it, but managed user
        // filters (`toOverwrite.filters`, `adminSettings.userFilters`) throw
        // it away whenever they differ from the stored ones (uBO 1.77.4,
        // storage.js `restoreAdminSettings`). Neither is sent.
        let ublock = &p["3rdparty"]["Extensions"][UBLOCK_ID];
        assert!(ublock["toOverwrite"].get("filters").is_none());
        assert!(ublock.get("adminSettings").is_none());
        // U06: list updates spaced out in the default memory level only.
        assert_eq!(c.memory, "saver");
        let advanced = pretty(&ublock["advancedSettings"]);
        assert!(advanced.contains("autoUpdatePeriod") && advanced.contains("\"4\""));
        assert!(advanced.contains("autoUpdateDelayAfterLaunch"));
        let mut standard = c.clone();
        standard.memory = "standard".into();
        let doc = policies(&base, &standard, 1);
        let ublock = &doc["policies"]["3rdparty"]["Extensions"][UBLOCK_ID];
        assert!(ublock.get("advancedSettings").is_none());
        assert!(ublock["toOverwrite"].get("filterLists").is_some());
        let managed = &p["3rdparty"]["Extensions"][EXTENSION_ID];
        assert_eq!(managed["daemonPort"], Json::Number(9600.0));
        assert_eq!(
            managed["searchUrl"],
            Json::String("https://www.qwant.com/?q={q}".into())
        );
        assert_eq!(Json::parse(&pretty(&doc)).unwrap(), doc);
        c.blocker = "standard".into();
        let doc = policies(&base, &c, 1);
        let ublock = &doc["policies"]["3rdparty"]["Extensions"][UBLOCK_ID];
        assert!(ublock.get("toOverwrite").is_none());
        assert!(ublock.get("userSettings").is_some());
        c.adblock = false;
        let off = policies(&base, &c, 1);
        assert_eq!(
            off["policies"]["ExtensionSettings"][UBLOCK_ID]["installation_mode"],
            Json::String("blocked".into())
        );
        assert!(off["policies"]["3rdparty"]["Extensions"]
            .get(UBLOCK_ID)
            .is_none());
    }
}
