//! The content blocker: uBlock Origin or uBlock Origin Lite, their lists and
//! their managed settings.

#[allow(unused_imports)]
use super::*;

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
