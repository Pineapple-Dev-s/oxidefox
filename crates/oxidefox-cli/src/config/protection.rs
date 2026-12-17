//! Presets and protections: what each preset sets, which settings lower a
//! protection, and the security report.

#[allow(unused_imports)]
use super::*;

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
