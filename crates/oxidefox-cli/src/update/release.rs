//! Releases: version numbers, which release to offer on each channel, and
//! what its notes say.

#[allow(unused_imports)]
use super::*;

/// A parsed `v1.2.3-pre.4` version.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Version {
    pub(crate) core: [u64; 3],
    pub(crate) pre: Vec<String>,
}

pub(crate) fn parse_version(text: &str) -> Option<Version> {
    let text = text.trim().trim_start_matches('v');
    let (core, pre) = match text.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (text, None),
    };
    let mut parts = core.split('.');
    let mut nums = [0u64; 3];
    for (i, slot) in nums.iter_mut().enumerate() {
        match parts.next() {
            Some(p) => *slot = p.parse().ok()?,
            None if i == 2 => *slot = 0,
            None => return None,
        }
    }
    if parts.next().is_some() {
        return None;
    }
    Some(Version {
        core: nums,
        pre: pre
            .map(|p| p.split('.').map(str::to_string).collect())
            .unwrap_or_default(),
    })
}

/// SemVer ordering of two tags (unparseable tags sort first).
pub fn compare_versions(a: &str, b: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    let (x, y) = match (parse_version(a), parse_version(b)) {
        (Some(x), Some(y)) => (x, y),
        (x, y) => return x.is_some().cmp(&y.is_some()),
    };
    match x.core.cmp(&y.core) {
        Ordering::Equal => {}
        other => return other,
    }
    match (x.pre.is_empty(), y.pre.is_empty()) {
        (true, true) => return Ordering::Equal,
        (true, false) => return Ordering::Greater,
        (false, true) => return Ordering::Less,
        _ => {}
    }
    for (p, q) in x.pre.iter().zip(&y.pre) {
        let ord = match (p.parse::<u64>(), q.parse::<u64>()) {
            (Ok(m), Ok(n)) => m.cmp(&n),
            (Ok(_), Err(_)) => Ordering::Less,
            (Err(_), Ok(_)) => Ordering::Greater,
            _ => p.cmp(q),
        };
        if ord != Ordering::Equal {
            return ord;
        }
    }
    x.pre.len().cmp(&y.pre.len())
}

/// A release that can be installed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Release {
    /// Tag, e.g. `v0.4.0-preview.1`.
    pub tag: String,
    /// Release page.
    pub page: String,
    /// Archive file name.
    pub asset: String,
    /// Archive download URL.
    pub url: String,
    /// Archive size in bytes.
    pub size: u64,
    /// `SHA256SUMS.txt` download URL, when published.
    pub sums_url: Option<String>,
    /// Release notes (Markdown), possibly empty.
    pub notes: String,
    /// The smaller archive from the installed release, when published.
    pub delta: Option<Delta>,
}

/// Whether release notes say the release fixes a security flaw (English or
/// French): "security fix/update/advisory", "correctif / mise à jour de
/// sécurité", "vulnerability", "faille", a Mozilla advisory (`MFSA`) or a CVE
/// id. A passing mention of "security" does not count.
pub fn fixes_security(notes: &str) -> bool {
    let lower = notes.to_lowercase();
    [
        "security fix",
        "security update",
        "security advisory",
        "correctif de sécurité",
        "mise à jour de sécurité",
        "vulnerab",
        "vulnérab",
        "faille",
        "mfsa",
    ]
    .iter()
    .any(|w| lower.contains(w))
        || lower.match_indices("cve-").any(|(i, _)| {
            let rest = &lower[i + 4..];
            rest.len() >= 9
                && rest.as_bytes()[..4].iter().all(u8::is_ascii_digit)
                && rest.as_bytes()[4] == b'-'
        })
}

/// The first `max` bullet points of release notes as plain text (emphasis,
/// code ticks and link targets removed, at most 140 characters each).
pub fn highlights(notes: &str, max: usize) -> Vec<String> {
    let mut out = Vec::new();
    for line in notes.lines() {
        let trimmed = line.trim_start();
        if line.len() - trimmed.len() > 3 {
            continue;
        }
        let Some(item) = trimmed
            .strip_prefix("- ")
            .or_else(|| trimmed.strip_prefix("* "))
        else {
            continue;
        };
        let text = strip_markdown(item);
        if text.is_empty() {
            continue;
        }
        let short = if text.chars().count() > 140 {
            format!("{}…", text.chars().take(139).collect::<String>())
        } else {
            text
        };
        out.push(short);
        if out.len() >= max {
            break;
        }
    }
    out
}

/// `[label](url)` → `label`; `*`, `_` and backticks dropped; spaces folded.
pub(crate) fn strip_markdown(text: &str) -> String {
    let mut out = String::new();
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '*' | '_' | '`' => {}
            ']' if chars.peek() == Some(&'(') => {
                for c in chars.by_ref() {
                    if c == ')' {
                        break;
                    }
                }
            }
            '[' => {}
            c => out.push(c),
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The newest release strictly newer than `current` that ships an archive
/// ending in `suffix`. Pre-releases count only when `current` is one.
pub fn pick_release(feed: &Json, current: &str, suffix: &str) -> Option<Release> {
    pick_release_on(feed, current, suffix, false)
}

/// [`pick_release`]; `stable_only` (the `"stable"` update channel) also
/// skips pre-releases when `current` is one.
pub fn pick_release_on(
    feed: &Json,
    current: &str,
    suffix: &str,
    stable_only: bool,
) -> Option<Release> {
    pick(
        feed,
        current,
        suffix,
        stable_only,
        std::cmp::Ordering::Greater,
    )
}

/// The release that is exactly `current` (to download it again and repair
/// a damaged folder).
pub fn pick_same_release(feed: &Json, current: &str, suffix: &str) -> Option<Release> {
    pick(feed, current, suffix, false, std::cmp::Ordering::Equal)
}

/// The newest release strictly older than `current` (pre-releases
/// included): what "go back to the previous version" installs.
pub fn pick_previous_release(feed: &Json, current: &str, suffix: &str) -> Option<Release> {
    let mut best: Option<Release> = None;
    let Json::Array(releases) = feed else {
        return None;
    };
    for r in releases {
        // One release at a time through `pick`, which keeps its rules
        // (drafts, assets, https) in one place.
        let Some(Json::String(tag)) = r.get("tag_name") else {
            continue;
        };
        if compare_versions(tag, current) != std::cmp::Ordering::Less {
            continue;
        }
        let one = Json::Array(vec![r.clone()]);
        if let Some(found) = pick(&one, tag, suffix, false, std::cmp::Ordering::Equal) {
            if best
                .as_ref()
                .is_none_or(|b| compare_versions(&found.tag, &b.tag) == std::cmp::Ordering::Greater)
            {
                best = Some(found);
            }
        }
    }
    best
}
