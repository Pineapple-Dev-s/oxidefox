//! Memory levels: the prefs of each level (`memory_prefs`) and Firefox's
//! new-tab feeds the HUD makes useless.

#[allow(unused_imports)]
use super::*;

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
/// image cache cap, reduced motion (interface and sites), and at most 60
/// repaints a second on a faster screen.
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
        // -1 follows the display (Gecko's hardware vsync): 144 frames a
        // second on a 144 Hz screen. A positive rate switches Gecko to its
        // software vsync at that rate (gfxPlatform::ForceSoftwareVsync), so
        // extreme caps animations and scrolling at 60 whatever the screen
        // (E08); a `frame_rate` setting other than auto still wins.
        (
            "layout.frame_rate",
            Pref::Int(if extreme { 60 } else { -1 }),
        ),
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
