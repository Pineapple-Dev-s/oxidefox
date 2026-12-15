//! Self-update for the portable release.
//!
//! 1. **Check**: the GitHub releases feed is read with the system's `curl`
//!    (built into Windows 10 1803+ and every Linux desktop); OxideFox itself
//!    has no TLS stack, by the zero-dependency rule.
//! 2. **Download and stage** (allowed while OxideFox runs): the archive for
//!    this platform is fetched into `<data dir>/update/`, checked against the
//!    release's `SHA256SUMS.txt` with the std-only [`sha256`] below, and
//!    extracted with the system `tar` (bsdtar on Windows reads `.zip`).
//! 3. **Apply** (only while the engine is stopped, so at the next launch or
//!    from `oxidefox update` when OxideFox is closed): every top-level entry
//!    of the install folder is renamed to `<name>.old-update` and replaced by
//!    the staged one; any failure renames everything back. Windows allows
//!    renaming a running executable, so the launcher can update itself. The
//!    `.old-update` copies stay until the new version has run one session
//!    without a start-up crash ([`on_probation`], [`prove`]); if it crashes
//!    at every start, safe mode included, [`revert`] puts them back.
//!    Each step is noted in `applying.txt` before it happens, the launchers
//!    last: if the process is killed midway (power cut, antivirus), the next
//!    start puts the previous version back ([`recover_interrupted`]) before
//!    anything else.
//!
//! Profiles and settings live in the data folder and are never touched.

use std::env;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use oxidefox_protocol::json::Json;

use crate::personalize::RELEASES_API;

/// Top-level entries of a release folder that an update replaces.
pub const ENTRIES: &[&str] = &[
    "OxideFox.exe",
    "oxidefox-cli.exe",
    "OxideFox",
    "oxidefox-cli",
    // The CLI's name before 0.6.1 (Linux; on Windows it collided with
    // OxideFox.exe, which is listed above).
    "oxidefox",
    "gecko",
    "browser-ui",
    "branding",
    "LICENSE.txt",
    "LISEZ-MOI.txt",
];

/// Suffix of the entries a [`revert`] took out (removed at the next launch).
pub const BAD_SUFFIX: &str = ".bad-update";

/// Suffix of the entries an update replaced.
pub const OLD_SUFFIX: &str = ".old-update";

/// The archive name suffix for this platform.
pub fn asset_suffix() -> Option<&'static str> {
    if cfg!(all(windows, target_arch = "x86_64")) {
        Some("-windows-x64.zip")
    } else if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
        Some("-linux-x64.tar.gz")
    } else {
        None
    }
}

/// A parsed `v1.2.3-pre.4` version.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Version {
    core: [u64; 3],
    pre: Vec<String>,
}

fn parse_version(text: &str) -> Option<Version> {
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

/// A smaller update: only the files changed since the installed release
/// (`OxideFox-<tag>-<target>-from-<installed tag>.tar.gz`, built by
/// `scripts/delta-release.mjs`), with the new release's file manifest
/// (`OxideFox-<tag>-<target>-files.txt`) that the folder rebuilt from it
/// and the installed one is checked against, file by file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Delta {
    /// Archive file name.
    pub asset: String,
    /// Archive download URL.
    pub url: String,
    /// Archive size in bytes.
    pub size: u64,
    /// Manifest file name.
    pub files_asset: String,
    /// Manifest download URL.
    pub files_url: String,
}

/// The delta archive and manifest of release `tag` for an installed
/// `current`, among its `assets`; both must be there, over HTTPS.
fn delta_assets(assets: &[Json], tag: &str, suffix: &str, current: &str) -> Option<Delta> {
    let target = suffix.trim_end_matches(".zip").trim_end_matches(".tar.gz");
    let from = format!("v{}", current.trim().trim_start_matches('v'));
    let asset = format!("OxideFox-{tag}{target}-from-{from}.tar.gz");
    let files_asset = format!("OxideFox-{tag}{target}-files.txt");
    let field = |a: &Json, key: &str| match a.get(key) {
        Some(Json::String(s)) => Some(s.clone()),
        _ => None,
    };
    let find = |name: &str| {
        assets
            .iter()
            .find(|a| field(a, "name").as_deref() == Some(name))
    };
    let archive = find(&asset)?;
    let url = field(archive, "browser_download_url")?;
    let files_url = field(find(&files_asset)?, "browser_download_url")?;
    if !url.starts_with("https://") || !files_url.starts_with("https://") {
        return None;
    }
    let size = match archive.get("size") {
        Some(Json::Number(n)) => *n as u64,
        _ => 0,
    };
    Some(Delta {
        asset,
        url,
        size,
        files_asset,
        files_url,
    })
}

/// The `sha256  path` lines of a release manifest, or `None` when a line is
/// malformed or a path could leave the release folder.
pub fn parse_manifest(text: &str) -> Option<Vec<(String, String)>> {
    let safe = |path: &str| {
        !path.is_empty()
            && !path.starts_with('/')
            && !path.contains('\\')
            && !path.contains(':')
            && path
                .split('/')
                .all(|part| !part.is_empty() && part != "." && part != "..")
    };
    let mut out = Vec::new();
    for line in text.lines().filter(|l| !l.trim().is_empty()) {
        let (hash, path) = line.split_once("  ")?;
        if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) || !safe(path) {
            return None;
        }
        out.push((hash.to_ascii_lowercase(), path.to_string()));
    }
    (!out.is_empty()).then_some(out)
}

/// Rebuild the new release in `out`: each file of the `manifest` from the
/// delta folder `patch` when it is there, else from the installed folder
/// `install`, and checked against its SHA-256. Returns how many files came
/// from each. Any missing or different file is an error (the caller then
/// downloads the whole release).
pub fn rebuild_from_delta(
    manifest: &[(String, String)],
    patch: &Path,
    install: &Path,
    out: &Path,
) -> Result<(usize, usize), String> {
    let (mut from_patch, mut from_install) = (0, 0);
    for (hash, rel) in manifest {
        let parts: PathBuf = rel.split('/').collect();
        let changed = patch.join(&parts);
        let source = if changed.is_file() {
            from_patch += 1;
            changed
        } else {
            from_install += 1;
            install.join(&parts)
        };
        let dest = out.join(&parts);
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("{rel}: {e}"))?;
        }
        fs::copy(&source, &dest).map_err(|e| format!("{rel}: {e}"))?;
        if sha256_file(&dest).map_err(|e| format!("{rel}: {e}"))? != *hash {
            return Err(format!("{rel} differs from the release"));
        }
    }
    Ok((from_patch, from_install))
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
fn strip_markdown(text: &str) -> String {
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
            if best.as_ref().map_or(true, |b| {
                compare_versions(&found.tag, &b.tag) == std::cmp::Ordering::Greater
            }) {
                best = Some(found);
            }
        }
    }
    best
}

/// Ask GitHub for the release just before `current`.
pub fn previous_release(current: &str) -> Result<Option<Release>, String> {
    let suffix = asset_suffix().ok_or("going back is available on Windows and Linux x64")?;
    let body = fetch(RELEASES_API, None).map_err(|e| e.to_string())?;
    let feed =
        Json::parse(body.trim()).map_err(|e| format!("unexpected answer from GitHub: {e}"))?;
    Ok(pick_previous_release(&feed, current, suffix))
}

/// The release the user went back from: automatic updates skip it (a
/// manual update still offers it). Stored in `<update dir>/skip.txt`.
pub fn skipped(data_dir: &Path) -> Option<String> {
    let text = fs::read_to_string(update_dir(data_dir).join("skip.txt")).ok()?;
    let tag = text.trim();
    (!tag.is_empty()).then(|| tag.to_string())
}

/// Remember `tag` as the release automatic updates skip.
pub fn skip(data_dir: &Path, tag: &str) {
    let dir = update_dir(data_dir);
    let _ = fs::create_dir_all(&dir);
    let _ = fs::write(dir.join("skip.txt"), format!("{tag}\n"));
}

fn pick(
    feed: &Json,
    current: &str,
    suffix: &str,
    stable_only: bool,
    wanted: std::cmp::Ordering,
) -> Option<Release> {
    let allow_pre = wanted == std::cmp::Ordering::Equal
        || (!stable_only && parse_version(current).map_or(true, |v| !v.pre.is_empty()));
    let Json::Array(releases) = feed else {
        return None;
    };
    let mut best: Option<Release> = None;
    for r in releases {
        let text = |key: &str| match r.get(key) {
            Some(Json::String(s)) => Some(s.clone()),
            _ => None,
        };
        let flag = |key: &str| matches!(r.get(key), Some(Json::Bool(true)));
        let Some(tag) = text("tag_name") else {
            continue;
        };
        if flag("draft") || (flag("prerelease") && !allow_pre) || parse_version(&tag).is_none() {
            continue;
        }
        if compare_versions(&tag, current) != wanted {
            continue;
        }
        if let Some(b) = &best {
            if compare_versions(&tag, &b.tag) != std::cmp::Ordering::Greater {
                continue;
            }
        }
        let Some(Json::Array(assets)) = r.get("assets") else {
            continue;
        };
        let asset_field = |a: &Json, key: &str| match a.get(key) {
            Some(Json::String(s)) => Some(s.clone()),
            _ => None,
        };
        let archive = assets.iter().find(|a| {
            asset_field(a, "name")
                .is_some_and(|n| n.starts_with("OxideFox-") && n.ends_with(suffix))
        });
        let Some(archive) = archive else {
            continue;
        };
        let sums_url = assets
            .iter()
            .find(|a| asset_field(a, "name").as_deref() == Some("SHA256SUMS.txt"))
            .and_then(|a| asset_field(a, "browser_download_url"));
        // Only for an update: a repair or a step back takes the whole release.
        let delta = (wanted == std::cmp::Ordering::Greater)
            .then(|| delta_assets(assets, &tag, suffix, current))
            .flatten();
        best = Some(Release {
            tag,
            page: text("html_url").unwrap_or_default(),
            asset: asset_field(archive, "name").unwrap_or_default(),
            url: asset_field(archive, "browser_download_url").unwrap_or_default(),
            size: match archive.get("size") {
                Some(Json::Number(n)) => *n as u64,
                _ => 0,
            },
            sums_url,
            notes: text("body").unwrap_or_default(),
            delta,
        });
    }
    best.filter(|r| r.url.starts_with("https://"))
}

/// The expected hash of `file` in a `SHA256SUMS.txt` document.
pub fn expected_sum(sums: &str, file: &str) -> Option<String> {
    sums.lines().find_map(|line| {
        let mut parts = line.split_whitespace();
        let hash = parts.next()?;
        let name = parts.next()?.trim_start_matches('*');
        (name == file && hash.len() == 64).then(|| hash.to_ascii_lowercase())
    })
}

/// SHA-256 of `data`, lowercase hex (FIPS 180-4).
pub fn sha256(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hasher.hex()
}

/// SHA-256 of a file, streamed.
pub fn sha256_file(path: &Path) -> io::Result<String> {
    use std::io::Read;
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 16];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher.hex())
}

const K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

struct Sha256 {
    state: [u32; 8],
    buffer: Vec<u8>,
    length: u64,
}

impl Sha256 {
    fn new() -> Self {
        Sha256 {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
                0x5be0cd19,
            ],
            buffer: Vec::with_capacity(64),
            length: 0,
        }
    }

    fn update(&mut self, mut data: &[u8]) {
        self.length = self.length.wrapping_add(data.len() as u64);
        if !self.buffer.is_empty() {
            let take = (64 - self.buffer.len()).min(data.len());
            self.buffer.extend_from_slice(&data[..take]);
            data = &data[take..];
            if self.buffer.len() == 64 {
                let block: [u8; 64] = self.buffer[..].try_into().expect("64 bytes");
                self.compress(&block);
                self.buffer.clear();
            }
        }
        let mut chunks = data.chunks_exact(64);
        for chunk in &mut chunks {
            self.compress(chunk.try_into().expect("64 bytes"));
        }
        self.buffer.extend_from_slice(chunks.remainder());
    }

    fn compress(&mut self, block: &[u8; 64]) {
        let mut w = [0u32; 64];
        for (i, word) in block.chunks_exact(4).enumerate() {
            w[i] = u32::from_be_bytes([word[0], word[1], word[2], word[3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = self.state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ (!e & g);
            let t1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        for (slot, v) in self.state.iter_mut().zip([a, b, c, d, e, f, g, h]) {
            *slot = slot.wrapping_add(v);
        }
    }

    fn hex(mut self) -> String {
        let bits = self.length.wrapping_mul(8);
        let mut tail = vec![0x80u8];
        while (self.buffer.len() + tail.len()) % 64 != 56 {
            tail.push(0);
        }
        tail.extend_from_slice(&bits.to_be_bytes());
        let length = self.length;
        self.update(&tail);
        self.length = length;
        self.state.iter().map(|v| format!("{v:08x}")).collect()
    }
}

/// `<data dir>/update`.
pub fn update_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("update")
}

/// A system tool: on Windows the copy in `%SystemRoot%\System32` (Git for
/// Windows ships a GNU `tar` that cannot read `.zip`), started without a
/// console window since the launcher is a GUI program.
pub(crate) fn system_tool(name: &str) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
        let exe = PathBuf::from(root)
            .join("System32")
            .join(format!("{name}.exe"));
        let mut command = Command::new(if exe.is_file() {
            exe
        } else {
            PathBuf::from(format!("{name}.exe"))
        });
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        command
    }
    #[cfg(not(windows))]
    {
        Command::new(name)
    }
}

/// Set to stop the archive download in progress (see [`cancel`]).
static CANCEL: AtomicBool = AtomicBool::new(false);

/// Message of the error returned by a cancelled download.
pub const CANCELLED: &str = "update cancelled";

/// Stop the archive download in progress, if any. The partial file is kept
/// so the next attempt resumes where this one stopped.
pub fn cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

/// Whether [`cancel`] was called since the last check (and forget it).
pub fn take_cancel() -> bool {
    CANCEL.swap(false, Ordering::SeqCst)
}

/// Forget an earlier [`cancel`]; called before a new update attempt.
pub fn clear_cancel() {
    CANCEL.store(false, Ordering::SeqCst);
}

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
fn system_proxy() -> Option<String> {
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

/// curl's `--limit-rate` value for `update_speed_limit` (KB/s; 0: none).
pub fn rate_limit_arg(kilobytes_per_second: u16) -> Option<String> {
    (kilobytes_per_second > 0).then(|| format!("{kilobytes_per_second}k"))
}

/// Download `url` into `dest`, resuming a partial file (`curl -C -`); a
/// call to [`cancel`] stops it within a quarter of a second.
pub fn download(url: &str, dest: &Path) -> io::Result<()> {
    download_limited(url, dest, 0)
}

/// [`download`] at most `limit_kbs` KB/s (0: as fast as the network goes),
/// so a background update leaves the bandwidth to the pages.
pub fn download_limited(url: &str, dest: &Path, limit_kbs: u16) -> io::Result<()> {
    let mut command = system_tool("curl");
    with_proxy(&mut command);
    if let Some(rate) = rate_limit_arg(limit_kbs) {
        command.arg("--limit-rate").arg(rate);
    }
    let mut child = command
        .args([
            "-fsSL",
            "--retry",
            "2",
            "--connect-timeout",
            "20",
            "-C",
            "-",
            "-A",
            "OxideFox-updater",
            "-o",
        ])
        .arg(dest)
        .arg(url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|err| {
            io::Error::new(
                err.kind(),
                format!("curl is needed to download updates ({err})"),
            )
        })?;
    loop {
        if let Some(status) = child.try_wait()? {
            return if status.success() {
                Ok(())
            } else {
                Err(io::Error::new(
                    io::ErrorKind::Other,
                    format!("download failed ({url}, curl exit {status}); try again to resume"),
                ))
            };
        }
        if CANCEL.swap(false, Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(io::Error::new(io::ErrorKind::Interrupted, CANCELLED));
        }
        std::thread::sleep(Duration::from_millis(250));
    }
}

/// The archive of `release` being downloaded (or partially downloaded) in
/// `data_dir`, and the bytes already on disk.
pub fn downloaded(release_asset: &str, data_dir: &Path) -> (PathBuf, u64) {
    let path = update_dir(data_dir).join(release_asset);
    let bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    (path, bytes)
}

/// The first release whose archives carry a Sigstore build provenance
/// (`actions/attest-build-provenance` in `release.yml`). From it on, an
/// archive GitHub holds no provenance for is refused.
pub const FIRST_ATTESTED: &str = "v0.12.0-preview.1";

/// GitHub's attestation list for one archive digest in OxideFox's own
/// repository, build provenance only.
pub fn attestation_url(sha256_hex: &str) -> String {
    let repo = RELEASES_API
        .split("/releases")
        .next()
        .unwrap_or(RELEASES_API);
    format!("{repo}/attestations/sha256:{sha256_hex}?predicate_type=provenance")
}

/// What GitHub says about an archive's build provenance.
#[derive(Debug, PartialEq, Eq)]
pub enum Provenance {
    /// `n` provenance attestations for exactly this digest, in this repository.
    Found(usize),
    /// None (GitHub answered 404, or an empty list).
    Missing,
    /// GitHub could not be asked (offline, rate limit): the reason.
    Unknown(String),
}

/// Whether an archive without `SHA256SUMS.txt` may be installed: only a
/// release older than [`FIRST_ATTESTED`] (a rollback to one published
/// before checksums and provenance were). Any newer one without them is
/// not OxideFox's release workflow's output: refused, nothing installed.
pub fn unverified_verdict(tag: &str) -> Result<(), String> {
    if compare_versions(tag, FIRST_ATTESTED) == std::cmp::Ordering::Less {
        Ok(())
    } else {
        Err(format!(
            "{tag} has no SHA256SUMS.txt, so it cannot be verified; nothing was installed"
        ))
    }
}

/// Read the answer of [`attestation_url`] (a `curl -f` failure for 404).
pub fn provenance_of(answer: Result<String, String>) -> Provenance {
    match answer {
        Ok(body) => match Json::parse(&body) {
            Ok(json) => match json.get("attestations") {
                Some(Json::Array(list)) if !list.is_empty() => Provenance::Found(list.len()),
                Some(Json::Array(_)) => Provenance::Missing,
                _ => Provenance::Unknown("unexpected answer from GitHub".into()),
            },
            Err(err) => Provenance::Unknown(err),
        },
        Err(err) if err.contains("error: 404") => Provenance::Missing,
        Err(err) => Provenance::Unknown(err),
    }
}

/// What the update does with a release's provenance: `Ok(log line)` to go
/// on, `Err(reason)` to refuse. A missing provenance is refused from
/// [`FIRST_ATTESTED`] on (older releases never had one); GitHub out of reach
/// is a warning, since the SHA-256 already matched.
pub fn provenance_verdict(tag: &str, provenance: &Provenance) -> Result<String, String> {
    match provenance {
        Provenance::Found(_) => Ok(
            "build provenance found on GitHub for this exact archive (Sigstore, release.yml)"
                .into(),
        ),
        Provenance::Missing if compare_versions(tag, FIRST_ATTESTED) != std::cmp::Ordering::Less => Err(format!(
            "GitHub holds no build provenance for this {tag} archive, though every release since {FIRST_ATTESTED} has one; nothing was installed"
        )),
        Provenance::Missing => Ok(format!(
            "{tag} predates build provenance ({FIRST_ATTESTED}); only the SHA-256 is checked"
        )),
        Provenance::Unknown(why) => Ok(format!(
            "warning: could not ask GitHub for the build provenance ({why}); the SHA-256 matched"
        )),
    }
}

/// Download `url` with the system `curl` into `dest` (or return the body
/// when `dest` is `None`).
pub fn fetch(url: &str, dest: Option<&Path>) -> io::Result<String> {
    let mut command = system_tool("curl");
    with_proxy(&mut command);
    command.args([
        "-fsSL",
        "--retry",
        "2",
        "--connect-timeout",
        "20",
        "-A",
        "OxideFox-updater",
    ]);
    if let Some(path) = dest {
        command.arg("-o").arg(path);
    }
    command.arg(url).stdin(Stdio::null());
    let output = command.output().map_err(|err| {
        io::Error::new(
            err.kind(),
            format!("curl is needed to download updates ({err})"),
        )
    })?;
    if !output.status.success() {
        return Err(io::Error::new(
            io::ErrorKind::Other,
            format!(
                "download failed ({}): {}",
                url,
                String::from_utf8_lossy(&output.stderr).trim()
            ),
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Ask GitHub for the newest release newer than `current`; `stable_only`
/// ignores pre-releases (the `"stable"` update channel).
pub fn check(current: &str, stable_only: bool) -> Result<Option<Release>, String> {
    let suffix = asset_suffix().ok_or("self-update is available on Windows and Linux x64")?;
    let body = fetch(RELEASES_API, None).map_err(|e| e.to_string())?;
    let feed =
        Json::parse(body.trim()).map_err(|e| format!("unexpected answer from GitHub: {e}"))?;
    Ok(pick_release_on(&feed, current, suffix, stable_only))
}

/// Ask GitHub for the release that is exactly `current`.
pub fn same_release(current: &str) -> Result<Option<Release>, String> {
    let suffix = asset_suffix().ok_or("repair is available on Windows and Linux x64")?;
    let body = fetch(RELEASES_API, None).map_err(|e| e.to_string())?;
    let feed =
        Json::parse(body.trim()).map_err(|e| format!("unexpected answer from GitHub: {e}"))?;
    Ok(pick_same_release(&feed, current, suffix))
}

/// Disk space an update needs in the data folder: the rest of the archive,
/// the extracted release (about three times the archive) and a margin.
pub fn space_needed(archive_size: u64, already_downloaded: u64) -> u64 {
    archive_size.saturating_sub(already_downloaded) + archive_size * 3 + (100 << 20)
}

/// The error for a disk with `free` bytes when `needed` are required, or
/// `None` when there is room (or the free space is unknown).
pub fn disk_full_error(free: Option<u64>, needed: u64) -> Option<String> {
    let free = free?;
    (free < needed).then(|| {
        format!(
            "not enough disk space for the update: {} MB free, about {} MB needed; make room (or empty the cache: oxidefox cache clear) and try again",
            free >> 20,
            needed >> 20
        )
    })
}

/// Lines kept in the update history (`<update dir>/history.txt`).
const HISTORY_LINES: usize = 40;

/// Append `event` to the update history, with the time; the oldest lines
/// go beyond [`HISTORY_LINES`]. Best effort.
pub fn record(data_dir: &Path, event: &str) {
    let dir = update_dir(data_dir);
    let path = dir.join("history.txt");
    let mut lines: Vec<String> = fs::read_to_string(&path)
        .unwrap_or_default()
        .lines()
        .map(str::to_string)
        .collect();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    let event = event.replace(['\r', '\n'], " ");
    lines.push(format!("{} {event}", crate::resilience::timestamp(now)));
    let skip = lines.len().saturating_sub(HISTORY_LINES);
    let _ = fs::create_dir_all(&dir);
    let _ = fs::write(&path, lines[skip..].join("\n") + "\n");
}

/// The update history, newest first.
pub fn history(data_dir: &Path) -> Vec<String> {
    let text = fs::read_to_string(update_dir(data_dir).join("history.txt")).unwrap_or_default();
    text.lines().rev().map(str::to_string).collect()
}

/// Download, verify and extract `release` into the staging folder; returns
/// the staged release folder. The outcome goes to the [`history`].
pub fn stage(
    release: &Release,
    data_dir: &Path,
    install_dir: Option<&Path>,
    log: &mut dyn FnMut(&str),
) -> Result<PathBuf, String> {
    stage_limited(release, data_dir, install_dir, log, 0)
}

/// [`stage`] with the download held to `limit_kbs` KB/s (the background
/// update and `update_speed_limit`; 0: no limit).
pub fn stage_limited(
    release: &Release,
    data_dir: &Path,
    install_dir: Option<&Path>,
    log: &mut dyn FnMut(&str),
    limit_kbs: u16,
) -> Result<PathBuf, String> {
    let out = stage_inner(release, data_dir, install_dir, log, limit_kbs);
    match &out {
        Ok(_) => record(
            data_dir,
            &format!("{} downloaded and verified", release.tag),
        ),
        Err(err) if err == CANCELLED => {
            record(data_dir, &format!("{} download paused", release.tag))
        }
        Err(err) => record(data_dir, &format!("{} download failed: {err}", release.tag)),
    }
    out
}

/// The smaller update: download the delta, check it like a full archive
/// (SHA256SUMS.txt and provenance) and the manifest against SHA256SUMS.txt,
/// then rebuild the release from it and the installed folder.
fn stage_delta(
    release: &Release,
    delta: &Delta,
    sums_url: &str,
    dir: &Path,
    install: &Path,
    log: &mut dyn FnMut(&str),
    limit_kbs: u16,
) -> Result<PathBuf, String> {
    if let Some(err) = disk_full_error(
        crate::resilience::free_space(dir),
        space_needed(release.size, release.size.saturating_sub(delta.size)),
    ) {
        return Err(err);
    }
    log(&format!(
        "downloading {} ({} MB, only what changed since your version; the whole release is {} MB)",
        delta.asset,
        delta.size / (1 << 20),
        release.size / (1 << 20)
    ));
    let archive = dir.join(&delta.asset);
    download_limited(&delta.url, &archive, limit_kbs).map_err(|e| e.to_string())?;
    let sums = fetch(sums_url, None).map_err(|e| e.to_string())?;
    let expected = expected_sum(&sums, &delta.asset)
        .ok_or_else(|| format!("{} is missing from SHA256SUMS.txt", delta.asset))?;
    let actual = sha256_file(&archive).map_err(|e| e.to_string())?;
    if actual != expected {
        let _ = fs::remove_file(&archive);
        return Err(format!("checksum mismatch for {}", delta.asset));
    }
    let answer = fetch(&attestation_url(&actual), None).map_err(|e| e.to_string());
    if let Err(reason) = provenance_verdict(&release.tag, &provenance_of(answer)) {
        let _ = fs::remove_file(&archive);
        return Err(reason);
    }
    let manifest_text = fetch(&delta.files_url, None).map_err(|e| e.to_string())?;
    if expected_sum(&sums, &delta.files_asset).as_deref()
        != Some(sha256(manifest_text.as_bytes()).as_str())
    {
        return Err(format!(
            "{} does not match SHA256SUMS.txt",
            delta.files_asset
        ));
    }
    let manifest = parse_manifest(&manifest_text).ok_or("the file manifest is malformed")?;
    let unpacked = dir.join("delta");
    let _ = fs::remove_dir_all(&unpacked);
    fs::create_dir_all(&unpacked).map_err(|e| e.to_string())?;
    let status = system_tool("tar")
        .stdin(Stdio::null())
        .arg("-xf")
        .arg(&archive)
        .arg("-C")
        .arg(&unpacked)
        .status()
        .map_err(|e| format!("tar is needed to extract updates ({e})"))?;
    let _ = fs::remove_file(&archive);
    if !status.success() {
        return Err(format!("could not extract {}", delta.asset));
    }
    let patch = unpacked.join(delta.asset.trim_end_matches(".tar.gz"));
    let root = dir.join("staged").join("OxideFox");
    let rebuilt = rebuild_from_delta(&manifest, &patch, install, &root);
    let _ = fs::remove_dir_all(&unpacked);
    let (changed, kept) = rebuilt?;
    if !root.join("gecko").is_dir() {
        return Err("the rebuilt release has no engine folder".into());
    }
    log(&format!(
        "rebuilt from {changed} new files and {kept} unchanged ones, each checked (SHA-256)"
    ));
    Ok(root)
}

fn stage_inner(
    release: &Release,
    data_dir: &Path,
    install_dir: Option<&Path>,
    log: &mut dyn FnMut(&str),
    limit_kbs: u16,
) -> Result<PathBuf, String> {
    let dir = update_dir(data_dir);
    let _ = fs::remove_dir_all(dir.join("staged"));
    fs::create_dir_all(dir.join("staged")).map_err(|e| e.to_string())?;
    if let (Some(delta), Some(install), Some(sums_url)) =
        (&release.delta, install_dir, &release.sums_url)
    {
        match stage_delta(release, delta, sums_url, &dir, install, log, limit_kbs) {
            Ok(root) => {
                crate::atomic::write(
                    &dir.join("ready.txt"),
                    format!("{}\n{}\n", release.tag, root.display()),
                )
                .map_err(|e| e.to_string())?;
                log(&format!(
                    "{} is ready; it is installed at the next start",
                    release.tag
                ));
                return Ok(root);
            }
            Err(err) if err == CANCELLED => return Err(err),
            Err(err) => {
                log(&format!(
                    "the smaller update could not be used ({err}); downloading the whole release"
                ));
                let _ = fs::remove_dir_all(dir.join("staged"));
                fs::create_dir_all(dir.join("staged")).map_err(|e| e.to_string())?;
            }
        }
    }
    let archive = dir.join(&release.asset);
    log(&format!(
        "downloading {} ({} MB)",
        release.asset,
        release.size / (1 << 20)
    ));
    // A complete archive from an interrupted earlier attempt is reused;
    // a partial one is resumed.
    let have = fs::metadata(&archive).map(|m| m.len()).unwrap_or(0);
    // Refuse up front rather than fail half-way with a truncated archive.
    if let Some(err) = disk_full_error(
        crate::resilience::free_space(&dir),
        space_needed(release.size, have),
    ) {
        return Err(err);
    }
    if release.size == 0 || have != release.size {
        if have > release.size && release.size > 0 {
            let _ = fs::remove_file(&archive);
        } else if have > 0 {
            log(&format!("resuming at {} MB", have / (1 << 20)));
        }
        if limit_kbs > 0 {
            log(&format!("limited to {limit_kbs} KB/s (update_speed_limit)"));
        }
        download_limited(&release.url, &archive, limit_kbs).map_err(|e| e.to_string())?;
    }
    if let Some(sums_url) = &release.sums_url {
        let sums = fetch(sums_url, None).map_err(|e| e.to_string())?;
        let expected = expected_sum(&sums, &release.asset)
            .ok_or_else(|| format!("{} is missing from SHA256SUMS.txt", release.asset))?;
        let actual = sha256_file(&archive).map_err(|e| e.to_string())?;
        if actual != expected {
            let _ = fs::remove_file(&archive);
            return Err(format!(
                "checksum mismatch for {} (expected {expected}, got {actual}); nothing was installed",
                release.asset
            ));
        }
        log("checksum verified (SHA-256)");
        let answer = fetch(&attestation_url(&actual), None).map_err(|e| e.to_string());
        match provenance_verdict(&release.tag, &provenance_of(answer)) {
            Ok(line) => log(&line),
            Err(reason) => {
                let _ = fs::remove_file(&archive);
                return Err(reason);
            }
        }
    } else if let Err(reason) = unverified_verdict(&release.tag) {
        let _ = fs::remove_file(&archive);
        return Err(reason);
    } else {
        log("warning: the release has no SHA256SUMS.txt; the archive is not verified");
    }
    let status = system_tool("tar")
        .stdin(Stdio::null())
        .arg("-xf")
        .arg(&archive)
        .arg("-C")
        .arg(dir.join("staged"))
        .status()
        .map_err(|e| format!("tar is needed to extract updates ({e})"))?;
    let _ = fs::remove_file(&archive);
    if !status.success() {
        return Err(format!("could not extract {}", release.asset));
    }
    let root = staged_root(&dir).ok_or("the archive does not contain an OxideFox folder")?;
    crate::atomic::write(
        &dir.join("ready.txt"),
        format!("{}\n{}\n", release.tag, root.display()),
    )
    .map_err(|e| e.to_string())?;
    log(&format!(
        "{} is ready; it is installed at the next start",
        release.tag
    ));
    Ok(root)
}

/// The staged release folder (the one holding `gecko/`), if any.
fn staged_root(dir: &Path) -> Option<PathBuf> {
    let staged = dir.join("staged");
    if staged.join("gecko").is_dir() {
        return Some(staged);
    }
    fs::read_dir(&staged)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .find(|p| p.join("gecko").is_dir())
}

/// The tag of a staged update waiting to be installed.
pub fn pending(data_dir: &Path) -> Option<String> {
    let dir = update_dir(data_dir);
    let ready = fs::read_to_string(dir.join("ready.txt")).ok()?;
    staged_root(&dir)?;
    ready.lines().next().map(str::to_string)
}

fn move_entry(from: &Path, to: &Path) -> io::Result<()> {
    match fs::rename(from, to) {
        Ok(()) => Ok(()),
        // Another volume: copy, then remove.
        Err(_) if from.is_dir() => {
            copy_dir(from, to)?;
            fs::remove_dir_all(from)
        }
        Err(_) => {
            fs::copy(from, to)?;
            fs::remove_file(from)
        }
    }
}

fn copy_dir(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

/// Install a staged update into `install_dir` (the folder holding `gecko/`).
/// The engine must be stopped. Returns the installed tag. The outcome goes
/// to the [`history`].
pub fn apply(data_dir: &Path, install_dir: &Path) -> Result<Option<String>, String> {
    // An install cut short last time is undone first (its copies of the
    // previous version would otherwise be taken for leftovers).
    recover_interrupted(data_dir, install_dir);
    let stop_after = env::var(KILL_AFTER_ENV)
        .ok()
        .and_then(|n| n.trim().parse().ok());
    let out = apply_inner(data_dir, install_dir, stop_after.map(Cut::Kill));
    match &out {
        Ok(Some(tag)) => record(data_dir, &format!("{tag} installed")),
        Ok(None) => {}
        Err(err) => {
            // Rolled back in-process: nothing for the next start to undo.
            let _ = fs::remove_file(update_dir(data_dir).join(JOURNAL_FILE));
            record(
                data_dir,
                &format!("install failed, previous version kept: {err}"),
            );
        }
    }
    out
}

/// Test hook (CI): the process is killed (`abort`) once this many entries
/// are installed, as a power cut or an antivirus would, to check that the
/// next start puts the previous version back.
const KILL_AFTER_ENV: &str = "OXIDEFOX_TEST_KILL_UPDATE_AFTER";

/// The install in progress: its tag, then one line per entry, written
/// before the entry is touched (`replaced <name>`: the previous one is moved
/// to `<name>.old-update`; `added <name>`: there was none).
const JOURNAL_FILE: &str = "applying.txt";

/// The order an update installs entries in: the launchers last, so a cut in
/// the middle leaves the previous launcher in place (it undoes the rest at
/// its next start).
fn install_order() -> Vec<&'static str> {
    let launcher = |name: &&str| {
        [
            "OxideFox.exe",
            "oxidefox-cli.exe",
            "OxideFox",
            "oxidefox-cli",
            "oxidefox",
        ]
        .contains(name)
    };
    let mut order: Vec<&str> = ENTRIES.iter().copied().filter(|n| !launcher(n)).collect();
    order.extend(ENTRIES.iter().copied().filter(launcher));
    order
}

/// Undo an install that was cut short (the process killed, the PC switched
/// off): every entry the journal names gets its previous version back, the
/// half-used staged update is dropped and the event goes to the
/// [`history`]. Returns the tag that was being installed. Runs before any
/// cleanup at each start.
pub fn recover_interrupted(data_dir: &Path, install_dir: &Path) -> Option<String> {
    let dir = update_dir(data_dir);
    let text = fs::read_to_string(dir.join(JOURNAL_FILE)).ok()?;
    let mut lines = text.lines();
    let tag = lines.next().unwrap_or("").trim().to_string();
    let steps: Vec<(&str, &str)> = lines.filter_map(|l| l.split_once(' ')).collect();
    let remove = |path: &Path| {
        let _ = if path.is_dir() {
            fs::remove_dir_all(path)
        } else {
            fs::remove_file(path)
        };
    };
    let mut failed = Vec::new();
    for (kind, name) in steps.iter().rev() {
        if !ENTRIES.contains(name) {
            continue;
        }
        let target = install_dir.join(name);
        let old = install_dir.join(format!("{name}{OLD_SUFFIX}"));
        match *kind {
            // No copy: the cut came before the previous one was moved.
            "replaced" if old.exists() => {
                remove(&target);
                if fs::rename(&old, &target).is_err() {
                    failed.push(*name);
                }
            }
            "added" => remove(&target),
            _ => {}
        }
    }
    let _ = fs::remove_dir_all(dir.join("staged"));
    let _ = fs::remove_file(dir.join("ready.txt"));
    let _ = fs::remove_file(dir.join(PROBATION_FILE));
    if failed.is_empty() {
        let _ = fs::remove_file(dir.join(JOURNAL_FILE));
        record(
            data_dir,
            &format!("install of {tag} was interrupted: previous version put back"),
        );
    } else {
        // Kept: the next start tries again (a file may have been in use).
        record(
            data_dir,
            &format!(
                "install of {tag} was interrupted: could not put back {}",
                failed.join(", ")
            ),
        );
    }
    Some(tag)
}

/// Where a test cuts an install short: the process is killed, or (in unit
/// tests) the install just stops there with no rollback.
#[derive(Clone, Copy)]
enum Cut {
    Kill(usize),
    #[cfg(test)]
    Stop(usize),
}

fn apply_inner(
    data_dir: &Path,
    install_dir: &Path,
    cut: Option<Cut>,
) -> Result<Option<String>, String> {
    let Some(tag) = pending(data_dir) else {
        return Ok(None);
    };
    let dir = update_dir(data_dir);
    let root = staged_root(&dir).ok_or("no staged update")?;
    let mut journal = format!("{tag}\n");
    let journal_path = dir.join(JOURNAL_FILE);
    let mut done: Vec<(PathBuf, Option<PathBuf>)> = Vec::new();
    let rollback = |done: &[(PathBuf, Option<PathBuf>)]| {
        for (target, old) in done.iter().rev() {
            if target.is_dir() {
                let _ = fs::remove_dir_all(target);
            } else {
                let _ = fs::remove_file(target);
            }
            if let Some(old) = old {
                let _ = fs::rename(old, target);
            }
        }
    };
    for (index, name) in install_order().into_iter().enumerate() {
        match cut {
            Some(Cut::Kill(at)) if at == index => std::process::abort(),
            #[cfg(test)]
            Some(Cut::Stop(at)) if at == index => return Ok(None),
            _ => {}
        }
        let new = root.join(name);
        if !new.exists() {
            continue;
        }
        let target = install_dir.join(name);
        let old = install_dir.join(format!("{name}{OLD_SUFFIX}"));
        let _ = if old.is_dir() {
            fs::remove_dir_all(&old)
        } else {
            fs::remove_file(&old)
        };
        let kind = if target.exists() { "replaced" } else { "added" };
        journal.push_str(&format!("{kind} {name}\n"));
        if let Err(err) = crate::atomic::write(&journal_path, &journal) {
            rollback(&done);
            return Err(format!("could not note the install's progress ({err})"));
        }
        let saved = if target.exists() {
            if let Err(err) = fs::rename(&target, &old) {
                rollback(&done);
                return Err(format!("could not replace {} ({err})", target.display()));
            }
            Some(old)
        } else {
            None
        };
        if let Err(err) = move_entry(&new, &target) {
            done.push((target.clone(), saved));
            rollback(&done);
            return Err(format!("could not install {} ({err})", target.display()));
        }
        done.push((target, saved));
    }
    let _ = fs::remove_dir_all(dir.join("staged"));
    let _ = fs::remove_file(dir.join("ready.txt"));
    migrate_legacy_cli(install_dir);
    // The previous version stays until this one has started once.
    let _ = crate::atomic::write(&dir.join(PROBATION_FILE), format!("{tag}\n"));
    // Last: until here, a cut puts the previous version back.
    let _ = fs::remove_file(&journal_path);
    Ok(Some(tag))
}

/// File holding the tag of an update that has not yet run a session
/// without a start-up crash.
const PROBATION_FILE: &str = "probation.txt";

/// The tag of the update just installed, until it has run one session
/// without a start-up crash: its previous version (`.old-update`) is kept
/// meanwhile, so [`revert`] can put it back.
pub fn on_probation(data_dir: &Path) -> Option<String> {
    let text = fs::read_to_string(update_dir(data_dir).join(PROBATION_FILE)).ok()?;
    let tag = text.trim();
    (!tag.is_empty()).then(|| tag.to_string())
}

/// The new version ran a session without a start-up crash: its previous
/// version can go (at the next launch). Returns whether it was on probation.
pub fn prove(data_dir: &Path) -> bool {
    fs::remove_file(update_dir(data_dir).join(PROBATION_FILE)).is_ok()
}

/// Put back the version an update replaced, after the new one crashed at
/// every start: each entry that has an `.old-update` copy is swapped with it
/// (the new one becomes `.bad-update`, removed at the next launch); any
/// failure swaps everything back. The release is then skipped by automatic
/// updates, and the event goes to the [`history`]. Returns the tag that was
/// taken out.
pub fn revert(data_dir: &Path, install_dir: &Path) -> Result<String, String> {
    let tag = on_probation(data_dir).ok_or("no recent update to undo")?;
    let swaps: Vec<&str> = ENTRIES
        .iter()
        .copied()
        .filter(|name| install_dir.join(format!("{name}{OLD_SUFFIX}")).exists())
        .collect();
    if swaps.is_empty() {
        return Err(
            "the previous version is no longer there: run `oxidefox update --previous`".into(),
        );
    }
    let mut done: Vec<&str> = Vec::new();
    let undo = |done: &[&str]| {
        for name in done.iter().rev() {
            let target = install_dir.join(name);
            let _ = fs::rename(&target, install_dir.join(format!("{name}{OLD_SUFFIX}")));
            let _ = fs::rename(install_dir.join(format!("{name}{BAD_SUFFIX}")), &target);
        }
    };
    for name in &swaps {
        let target = install_dir.join(name);
        let bad = install_dir.join(format!("{name}{BAD_SUFFIX}"));
        let _ = if bad.is_dir() {
            fs::remove_dir_all(&bad)
        } else {
            fs::remove_file(&bad)
        };
        if target.exists() {
            if let Err(err) = fs::rename(&target, &bad) {
                undo(&done);
                return Err(format!("could not move {} aside ({err})", target.display()));
            }
        }
        if let Err(err) = fs::rename(install_dir.join(format!("{name}{OLD_SUFFIX}")), &target) {
            let _ = fs::rename(&bad, &target);
            undo(&done);
            return Err(format!("could not put back {} ({err})", target.display()));
        }
        done.push(name);
    }
    let _ = fs::remove_file(update_dir(data_dir).join(PROBATION_FILE));
    skip(data_dir, &tag);
    record(
        data_dir,
        &format!("{tag} crashed at every start: previous version put back, {tag} skipped by automatic updates"),
    );
    Ok(tag)
}

/// Linux releases before 0.6.1 named the CLI `oxidefox`; newer ones ship
/// `oxidefox-cli`. After an update the old binary would linger, stale: it
/// becomes a link to `oxidefox-cli`, so scripts and shortcuts calling
/// `oxidefox` keep working with the new version. Returns whether it did.
pub fn migrate_legacy_cli(install_dir: &Path) -> bool {
    // Windows and macOS file names ignore case: `oxidefox` is `OxideFox`.
    if !cfg!(target_os = "linux") {
        return false;
    }
    let legacy = install_dir.join("oxidefox");
    let cli = install_dir.join("oxidefox-cli");
    let stale = fs::symlink_metadata(&legacy).is_ok_and(|m| m.is_file());
    if !stale || !cli.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        let _ = fs::remove_file(&legacy);
        std::os::unix::fs::symlink("oxidefox-cli", &legacy).is_ok()
    }
    #[cfg(not(unix))]
    false
}

/// Remove the `.old-update` leftovers of a previous update, and what a
/// [`revert`] took out (best effort: an executable that is still running
/// stays until next time). Not while the update is [`on_probation`].
pub fn cleanup(install_dir: &Path) {
    for name in ENTRIES {
        for suffix in [OLD_SUFFIX, BAD_SUFFIX] {
            let old = install_dir.join(format!("{name}{suffix}"));
            let _ = if old.is_dir() {
                fs::remove_dir_all(&old)
            } else {
                fs::remove_file(&old)
            };
        }
    }
}

/// The package manager that installed OxideFox at `exe`, with the command
/// that updates it, or `None` for a release unpacked by the user. A managed
/// copy must not update itself: the in-browser updater would write into the
/// manager's folder (Scoop, winget, Chocolatey) or cannot write at all
/// (`/opt` belongs to root, a Flatpak's `/app` is read-only).
/// `flatpak` is whether `FLATPAK_ID` is set.
pub fn managed_by(exe: &Path, flatpak: bool) -> Option<&'static str> {
    if flatpak {
        return Some("Flatpak: run `flatpak update`");
    }
    let path = exe
        .to_string_lossy()
        .replace('\\', "/")
        .to_ascii_lowercase();
    let managers: [(&str, &str); 6] = [
        ("/scoop/apps/", "Scoop: run `scoop update oxidefox`"),
        (
            "/chocolatey/lib/",
            "Chocolatey: run `choco upgrade oxidefox`",
        ),
        (
            "/winget/packages/",
            "winget: run `winget upgrade PineappleDevs.OxideFox`",
        ),
        (
            "/opt/oxidefox/",
            "your Linux package manager (AUR: `oxidefox-bin`)",
        ),
        ("/usr/lib/oxidefox/", "your Linux package manager"),
        ("/app/", "Flatpak: run `flatpak update`"),
    ];
    managers
        .iter()
        .find(|(marker, _)| {
            path.contains(marker) && (*marker != "/app/" || path.starts_with("/app/"))
        })
        .map(|(_, how)| *how)
}

#[cfg(test)]
mod tests {

    #[test]
    fn a_copy_installed_by_a_package_manager_is_left_to_it() {
        let scoop = Path::new(r"C:\Users\me\scoop\apps\oxidefox\current\OxideFox.exe");
        assert_eq!(
            managed_by(scoop, false),
            Some("Scoop: run `scoop update oxidefox`")
        );
        let winget = Path::new(
            r"C:\Users\me\AppData\Local\Microsoft\WinGet\Packages\PineappleDevs.OxideFox_x\OxideFox.exe",
        );
        assert!(managed_by(winget, false).unwrap().starts_with("winget"));
        let choco = Path::new(r"C:\ProgramData\chocolatey\lib\oxidefox\tools\OxideFox.exe");
        assert!(managed_by(choco, false).unwrap().starts_with("Chocolatey"));
        assert!(managed_by(Path::new("/opt/oxidefox/OxideFox"), false)
            .unwrap()
            .contains("AUR"));
        assert!(managed_by(Path::new("/app/lib/oxidefox/OxideFox"), false)
            .unwrap()
            .starts_with("Flatpak"));
        assert!(
            managed_by(Path::new("/home/me/Downloads/OxideFox/OxideFox"), true)
                .unwrap()
                .starts_with("Flatpak")
        );
        // Unpacked by the user: it updates itself.
        assert_eq!(
            managed_by(Path::new(r"D:\Apps\OxideFox\OxideFox.exe"), false),
            None
        );
        assert_eq!(
            managed_by(Path::new("/home/me/apps/OxideFox/OxideFox"), false),
            None
        );
        assert_eq!(
            managed_by(Path::new("/home/me/app/OxideFox"), false),
            None,
            "a folder named app is not Flatpak"
        );
    }
    use super::*;

    #[test]
    fn provenance_is_asked_for_this_digest_and_required_from_0_12() {
        let hex = "ab".repeat(32);
        assert_eq!(
            attestation_url(&hex),
            format!("https://api.github.com/repos/Pineapple-Dev-s/oxidefox/attestations/sha256:{hex}?predicate_type=provenance")
        );
        let found = provenance_of(Ok(
            r#"{"attestations":[{"repository_id":1,"bundle":null}]}"#.into(),
        ));
        assert_eq!(found, Provenance::Found(1));
        assert_eq!(
            provenance_of(Ok(r#"{"attestations":[]}"#.into())),
            Provenance::Missing
        );
        let not_found = Err(
            "download failed (x): curl: (22) The requested URL returned error: 404".to_string(),
        );
        assert_eq!(provenance_of(not_found), Provenance::Missing);
        assert!(matches!(
            provenance_of(Err("curl: (6) Could not resolve host".into())),
            Provenance::Unknown(_)
        ));
        assert!(matches!(
            provenance_of(Ok("<html>".into())),
            Provenance::Unknown(_)
        ));
        assert!(matches!(
            provenance_of(Ok(r#"{"message":"x"}"#.into())),
            Provenance::Unknown(_)
        ));

        assert!(provenance_verdict("v0.12.0", &found).is_ok());
        let refused = provenance_verdict("v0.12.0-preview.1", &Provenance::Missing).unwrap_err();
        assert!(refused.contains("nothing was installed"));
        assert!(provenance_verdict("v0.13.0", &Provenance::Missing).is_err());
        assert!(
            provenance_verdict("v0.11.0-preview.1", &Provenance::Missing)
                .unwrap()
                .contains("predates")
        );
        assert!(
            provenance_verdict("v0.12.0", &Provenance::Unknown("offline".into()))
                .unwrap()
                .starts_with("warning:")
        );
    }
    use std::cmp::Ordering;

    #[test]
    fn going_back_picks_the_release_just_before() {
        let release = |tag: &str, pre: bool| {
            format!(
                r#"{{"tag_name":"{tag}","prerelease":{pre},"html_url":"https://g/{tag}","assets":[{{"name":"OxideFox-{tag}-windows-x64.zip","browser_download_url":"https://g/{tag}.zip","size":10}},{{"name":"SHA256SUMS.txt","browser_download_url":"https://g/{tag}.sums"}}]}}"#
            )
        };
        let feed = Json::parse(&format!(
            "[{},{},{},{}]",
            release("v0.9.0-preview.1", true),
            release("v0.8.0-preview.1", true),
            release("v0.7.0", false),
            release("v1.0.0", false)
        ))
        .unwrap();
        let back = pick_previous_release(&feed, "v0.9.0-preview.1", "-windows-x64.zip").unwrap();
        assert_eq!(back.tag, "v0.8.0-preview.1");
        assert_eq!(back.url, "https://g/v0.8.0-preview.1.zip");
        assert!(back.sums_url.is_some());
        assert!(pick_previous_release(&feed, "v0.7.0", "-windows-x64.zip").is_none());
        let dir = std::env::temp_dir().join(format!("oxidefox-skip-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        assert_eq!(skipped(&dir), None);
        skip(&dir, "v0.9.0-preview.1");
        assert_eq!(skipped(&dir).as_deref(), Some("v0.9.0-preview.1"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn release_notes_give_highlights_and_the_security_mark() {
        let notes = "## New\n\n- **Engine**: Firefox 140.0.2 ([MFSA](https://m/x))\n* `oxidefox dev`\n        - too deep\ntext\n- \n- third";
        assert_eq!(
            highlights(notes, 5),
            vec!["Engine: Firefox 140.0.2 (MFSA)", "oxidefox dev", "third"]
        );
        assert_eq!(
            highlights(&format!("- {}", "x".repeat(200)), 1)[0]
                .chars()
                .count(),
            140
        );
        assert!(fixes_security("Fixes CVE-2026-1234 in the engine"));
        assert!(fixes_security("Correctif de sécurité du moteur"));
        assert!(fixes_security("Engine 140.0.2 (MFSA 2026-41)"));
        assert!(!fixes_security(
            "See SECURITY.md; security levels are faster"
        ));
        assert!(!fixes_security("cve-12 and a faster start page"));
        assert!(!fixes_security(""));
    }

    #[test]
    fn the_windows_system_proxy_is_read_from_internet_settings() {
        let on = "HKEY_CURRENT_USER\\Software\\...\\Internet Settings\r\n    ProxyEnable    REG_DWORD    0x1\r\n    ProxyServer    REG_SZ    proxy.corp:8080\r\n";
        assert_eq!(
            proxy_from_reg(on).as_deref(),
            Some("http://proxy.corp:8080")
        );
        let off = on.replace("0x1", "0x0");
        assert_eq!(proxy_from_reg(&off), None);
        let per_scheme = "    ProxyEnable    REG_DWORD    0x1\n    ProxyServer    REG_SZ    http=a:80;https=b:443;ftp=c:21\n";
        assert_eq!(proxy_from_reg(per_scheme).as_deref(), Some("http://b:443"));
        let http_only =
            "    ProxyEnable    REG_DWORD    0x1\n    ProxyServer    REG_SZ    http=a:80\n";
        assert_eq!(proxy_from_reg(http_only).as_deref(), Some("http://a:80"));
        assert_eq!(
            proxy_from_reg("    ProxyEnable    REG_DWORD    0x1\n"),
            None
        );
        assert_eq!(proxy_from_reg(""), None);
    }

    #[test]
    fn the_background_download_can_be_held_to_a_speed() {
        assert_eq!(rate_limit_arg(0), None);
        assert_eq!(rate_limit_arg(500).as_deref(), Some("500k"));
        let source = include_str!("update.rs");
        let code = &source[..source.find("#[cfg(test)]").unwrap()];
        assert!(code.contains("\"--limit-rate\""));
        assert!(include_str!("browser_host.rs").contains("update::stage_limited("));
    }

    #[test]
    fn a_recent_release_without_checksums_is_refused() {
        assert!(unverified_verdict("v0.13.0").is_err());
        assert!(unverified_verdict(FIRST_ATTESTED).is_err());
        assert!(unverified_verdict("v0.1.0").is_ok());
    }

    #[test]
    fn sha256_matches_the_standard_vectors() {
        assert_eq!(
            sha256(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            sha256(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
        let million = vec![b'a'; 1_000_000];
        assert_eq!(
            sha256(&million),
            "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0"
        );
        // Streaming in odd chunk sizes gives the same digest.
        let mut h = Sha256::new();
        for chunk in million.chunks(997) {
            h.update(chunk);
        }
        assert_eq!(h.hex(), sha256(&million));
    }

    #[test]
    fn versions_order_like_semver() {
        assert_eq!(
            compare_versions("v0.4.0", "v0.4.0-preview.1"),
            Ordering::Greater
        );
        assert_eq!(
            compare_versions("v0.4.0-preview.2", "v0.4.0-preview.10"),
            Ordering::Less
        );
        assert_eq!(compare_versions("0.10.0", "v0.9.9"), Ordering::Greater);
        assert_eq!(compare_versions("v1.0", "1.0.0"), Ordering::Equal);
        assert_eq!(compare_versions("nightly", "v0.1.0"), Ordering::Less);
    }

    fn feed() -> Json {
        Json::parse(
            r#"[
              {"tag_name": "v0.5.0-preview.1", "prerelease": true, "draft": false, "html_url": "https://h/5",
               "assets": [{"name": "OxideFox-v0.5.0-preview.1-windows-x64.zip", "size": 150000000, "browser_download_url": "https://d/5.zip"},
                          {"name": "OxideFox-v0.5.0-preview.1-linux-x64.tar.gz", "size": 130000000, "browser_download_url": "https://d/5.tgz"},
                          {"name": "SHA256SUMS.txt", "size": 400, "browser_download_url": "https://d/5.sums"}]},
              {"tag_name": "v0.6.0", "draft": true, "assets": []},
              {"tag_name": "v0.4.1", "prerelease": false, "assets": [{"name": "oxidefox-hud-v0.4.1.xpi", "browser_download_url": "https://d/x"}]},
              {"tag_name": "v0.3.0-preview.1", "prerelease": true, "assets": [{"name": "OxideFox-v0.3.0-preview.1-windows-x64.zip", "browser_download_url": "https://d/3.zip"}]}
            ]"#,
        )
        .unwrap()
    }

    #[test]
    fn the_stable_channel_skips_pre_releases() {
        let feed = Json::parse(
            r#"[{"tag_name": "v0.9.0-preview.1", "prerelease": true,
                 "assets": [{"name": "OxideFox-v0.9.0-preview.1-windows-x64.zip", "browser_download_url": "https://d/9"}]},
                {"tag_name": "v0.8.0", "prerelease": false,
                 "assets": [{"name": "OxideFox-v0.8.0-windows-x64.zip", "browser_download_url": "https://d/8"}]}]"#,
        )
        .unwrap();
        let suffix = "-windows-x64.zip";
        let preview = pick_release_on(&feed, "0.7.0-preview.1", suffix, false).unwrap();
        assert_eq!(preview.tag, "v0.9.0-preview.1");
        let stable = pick_release_on(&feed, "0.7.0-preview.1", suffix, true).unwrap();
        assert_eq!(stable.tag, "v0.8.0");
    }

    #[test]
    fn a_smaller_update_is_picked_only_from_the_installed_release() {
        let feed = Json::parse(
            r#"[{"tag_name": "v0.12.0", "assets": [
                 {"name": "OxideFox-v0.12.0-linux-x64.tar.gz", "size": 130000000, "browser_download_url": "https://d/full"},
                 {"name": "OxideFox-v0.12.0-linux-x64-from-v0.11.0.tar.gz", "size": 4000000, "browser_download_url": "https://d/delta"},
                 {"name": "OxideFox-v0.12.0-linux-x64-files.txt", "browser_download_url": "https://d/files"},
                 {"name": "OxideFox-v0.12.0-windows-x64.zip", "browser_download_url": "https://d/win"},
                 {"name": "SHA256SUMS.txt", "browser_download_url": "https://d/sums"}]}]"#,
        )
        .unwrap();
        let r = pick_release(&feed, "0.11.0", "-linux-x64.tar.gz").unwrap();
        let delta = r.delta.unwrap();
        assert_eq!(
            delta.asset,
            "OxideFox-v0.12.0-linux-x64-from-v0.11.0.tar.gz"
        );
        assert_eq!(delta.url, "https://d/delta");
        assert_eq!(delta.size, 4_000_000);
        assert_eq!(delta.files_asset, "OxideFox-v0.12.0-linux-x64-files.txt");
        assert_eq!(delta.files_url, "https://d/files");
        // The archive itself stays the whole release.
        assert_eq!(r.url, "https://d/full");
        // From another version, or on Windows (no delta published): none.
        assert_eq!(
            pick_release(&feed, "0.10.0", "-linux-x64.tar.gz")
                .unwrap()
                .delta,
            None
        );
        assert_eq!(
            pick_release(&feed, "v0.11.0", "-windows-x64.zip")
                .unwrap()
                .delta,
            None
        );
        // A repair takes the whole release.
        assert_eq!(
            pick_same_release(&feed, "0.12.0", "-linux-x64.tar.gz")
                .unwrap()
                .delta,
            None
        );
        // Without the manifest there is nothing to check the result against.
        let partial = Json::parse(
            r#"[{"tag_name": "v0.12.0", "assets": [
                 {"name": "OxideFox-v0.12.0-linux-x64.tar.gz", "browser_download_url": "https://d/full"},
                 {"name": "OxideFox-v0.12.0-linux-x64-from-v0.11.0.tar.gz", "browser_download_url": "https://d/delta"}]}]"#,
        )
        .unwrap();
        assert_eq!(
            pick_release(&partial, "0.11.0", "-linux-x64.tar.gz")
                .unwrap()
                .delta,
            None
        );
        let plain = Json::parse(
            r#"[{"tag_name": "v0.12.0", "assets": [
                 {"name": "OxideFox-v0.12.0-linux-x64.tar.gz", "browser_download_url": "https://d/full"},
                 {"name": "OxideFox-v0.12.0-linux-x64-from-v0.11.0.tar.gz", "browser_download_url": "http://d/delta"},
                 {"name": "OxideFox-v0.12.0-linux-x64-files.txt", "browser_download_url": "https://d/files"}]}]"#,
        )
        .unwrap();
        assert_eq!(
            pick_release(&plain, "0.11.0", "-linux-x64.tar.gz")
                .unwrap()
                .delta,
            None
        );
    }

    #[test]
    fn a_manifest_path_never_leaves_the_release_folder() {
        let hash = "a".repeat(64);
        let ok = parse_manifest(&format!("{hash}  gecko/libxul.so\n{hash}  OxideFox\n")).unwrap();
        assert_eq!(ok.len(), 2);
        assert_eq!(ok[0], (hash.clone(), "gecko/libxul.so".to_string()));
        assert_eq!(
            parse_manifest(&format!("{}  A\n", "B".repeat(64))).unwrap()[0].0,
            "b".repeat(64)
        );
        for bad in [
            "../evil",
            "/etc/passwd",
            "gecko/../../evil",
            "C:/evil",
            "a\\b",
            "a//b",
            "./a",
            "",
        ] {
            assert_eq!(parse_manifest(&format!("{hash}  {bad}\n")), None, "{bad}");
        }
        assert_eq!(parse_manifest(&format!("{}  a\n", "a".repeat(63))), None);
        assert_eq!(parse_manifest(&format!("{}  a\n", "g".repeat(64))), None);
        assert_eq!(parse_manifest(&format!("{hash} a\n")), None);
        assert_eq!(parse_manifest("\n"), None);
    }

    #[test]
    fn a_release_is_rebuilt_from_the_changed_files_and_checked() {
        let root = std::env::temp_dir().join(format!("oxidefox-delta-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let (install, patch, out) = (root.join("install"), root.join("patch"), root.join("out"));
        fs::create_dir_all(install.join("gecko")).unwrap();
        fs::create_dir_all(patch.join("browser-ui")).unwrap();
        fs::write(install.join("gecko/libxul.so"), "engine").unwrap();
        fs::write(install.join("OxideFox"), "old launcher").unwrap();
        fs::write(install.join("dropped.txt"), "gone in the new release").unwrap();
        fs::write(patch.join("OxideFox"), "new launcher").unwrap();
        fs::write(patch.join("browser-ui/manifest.json"), "{}").unwrap();
        let manifest = vec![
            (sha256(b"engine"), "gecko/libxul.so".to_string()),
            (sha256(b"new launcher"), "OxideFox".to_string()),
            (sha256(b"{}"), "browser-ui/manifest.json".to_string()),
        ];
        assert_eq!(
            rebuild_from_delta(&manifest, &patch, &install, &out),
            Ok((2, 1))
        );
        assert_eq!(
            fs::read_to_string(out.join("OxideFox")).unwrap(),
            "new launcher"
        );
        assert_eq!(
            fs::read_to_string(out.join("gecko/libxul.so")).unwrap(),
            "engine"
        );
        assert!(!out.join("dropped.txt").exists());
        // An installed file that changed since (damaged, edited) is refused.
        fs::write(install.join("gecko/libxul.so"), "tampered").unwrap();
        let err = rebuild_from_delta(&manifest, &patch, &install, &root.join("out2")).unwrap_err();
        assert!(err.contains("gecko/libxul.so differs"), "{err}");
        // So is a file missing from both.
        let missing = vec![(sha256(b"x"), "gecko/omni.ja".to_string())];
        let err = rebuild_from_delta(&missing, &patch, &install, &root.join("out3")).unwrap_err();
        assert!(err.starts_with("gecko/omni.ja"), "{err}");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn picks_the_newest_installable_release() {
        let r = pick_release(&feed(), "v0.4.0-preview.1", "-windows-x64.zip").unwrap();
        assert_eq!(r.tag, "v0.5.0-preview.1");
        assert_eq!(r.url, "https://d/5.zip");
        assert_eq!(r.sums_url.as_deref(), Some("https://d/5.sums"));
        assert_eq!(r.size, 150_000_000);
        // A stable build ignores pre-releases; v0.4.1 has no archive.
        assert_eq!(pick_release(&feed(), "v0.4.0", "-windows-x64.zip"), None);
        // Up to date.
        assert_eq!(
            pick_release(&feed(), "v0.5.0-preview.1", "-linux-x64.tar.gz"),
            None
        );
        assert_eq!(pick_release(&Json::Null, "v0.1.0", ".zip"), None);
        // Never back: from a version newer than the whole feed, nothing is
        // offered (going back is only the explicit `update --previous`).
        assert_eq!(
            pick_release(&feed(), "v9.0.0-preview.1", "-windows-x64.zip"),
            None
        );
        assert_eq!(pick_release(&feed(), "v9.0.0", "-linux-x64.tar.gz"), None);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_pre_0_6_1_cli_name_becomes_a_link_to_the_new_one() {
        let dir = std::env::temp_dir().join(format!("oxidefox-legacy-cli-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("oxidefox"), "old").unwrap();
        // Without the new CLI nothing changes.
        assert!(!migrate_legacy_cli(&dir));
        fs::write(dir.join("oxidefox-cli"), "new").unwrap();
        assert!(migrate_legacy_cli(&dir));
        assert_eq!(fs::read_to_string(dir.join("oxidefox")).unwrap(), "new");
        assert!(fs::symlink_metadata(dir.join("oxidefox"))
            .unwrap()
            .file_type()
            .is_symlink());
        // Already a link: left alone.
        assert!(!migrate_legacy_cli(&dir));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_update_history_keeps_the_newest_lines_first() {
        let data =
            std::env::temp_dir().join(format!("oxidefox-update-history-{}", std::process::id()));
        let _ = fs::remove_dir_all(&data);
        assert!(history(&data).is_empty());
        for i in 0..(HISTORY_LINES + 5) {
            record(&data, &format!("event {i}\nsecond line"));
        }
        let lines = history(&data);
        assert_eq!(lines.len(), HISTORY_LINES);
        assert!(
            lines[0].ends_with(&format!(" event {} second line", HISTORY_LINES + 4)),
            "{}",
            lines[0]
        );
        assert!(lines.last().unwrap().ends_with(" event 5 second line"));
        let _ = fs::remove_dir_all(&data);
    }

    #[test]
    fn a_full_disk_stops_the_update_before_the_download() {
        let mb = 1u64 << 20;
        assert_eq!(space_needed(150 * mb, 0), 700 * mb);
        // Resuming needs only the rest of the archive.
        assert_eq!(space_needed(150 * mb, 150 * mb), 550 * mb);
        assert_eq!(disk_full_error(Some(10_000 * mb), 700 * mb), None);
        assert_eq!(disk_full_error(None, 700 * mb), None);
        let err = disk_full_error(Some(300 * mb), 700 * mb).unwrap();
        assert!(err.contains("300 MB free, about 700 MB needed"), "{err}");
    }

    #[test]
    fn repair_picks_the_very_same_release() {
        let r = pick_same_release(&feed(), "0.5.0-preview.1", "-linux-x64.tar.gz").unwrap();
        assert_eq!(r.url, "https://d/5.tgz");
        // Only the exact version, and only with an archive.
        assert_eq!(
            pick_same_release(&feed(), "0.4.1", "-windows-x64.zip"),
            None
        );
        assert_eq!(
            pick_same_release(&feed(), "0.5.0", "-windows-x64.zip"),
            None
        );
    }

    #[test]
    fn checksum_lines_are_found_by_file_name() {
        let sums = "aa  other.zip\nABCDEF0123456789abcdef0123456789abcdef0123456789abcdef0123456789 *OxideFox-v1-windows-x64.zip\n";
        assert_eq!(
            expected_sum(sums, "OxideFox-v1-windows-x64.zip").unwrap(),
            "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"
        );
        assert_eq!(
            expected_sum(sums, "other.zip"),
            None,
            "short hashes are rejected"
        );
    }

    #[test]
    fn apply_replaces_entries_and_keeps_the_old_ones_until_cleanup() {
        let root = std::env::temp_dir().join(format!("oxidefox-update-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let data = root.join("data");
        let install = root.join("install");
        let staged = update_dir(&data)
            .join("staged")
            .join("OxideFox-v9-linux-x64");
        for (dir, version) in [(&install, "old"), (&staged, "new")] {
            fs::create_dir_all(dir.join("gecko")).unwrap();
            fs::write(dir.join("gecko/application.ini"), version).unwrap();
            fs::write(dir.join("oxidefox"), version).unwrap();
        }
        fs::write(staged.join("LISEZ-MOI.txt"), "new readme").unwrap();
        fs::write(install.join("notes.txt"), "user file").unwrap();
        assert_eq!(apply(&data, &install).unwrap(), None, "nothing staged yet");
        fs::write(update_dir(&data).join("ready.txt"), "v9\n").unwrap();
        assert_eq!(pending(&data).as_deref(), Some("v9"));

        assert_eq!(apply(&data, &install).unwrap().as_deref(), Some("v9"));
        assert_eq!(
            fs::read_to_string(install.join("gecko/application.ini")).unwrap(),
            "new"
        );
        assert_eq!(fs::read_to_string(install.join("oxidefox")).unwrap(), "new");
        assert_eq!(
            fs::read_to_string(install.join("LISEZ-MOI.txt")).unwrap(),
            "new readme"
        );
        assert_eq!(
            fs::read_to_string(install.join("notes.txt")).unwrap(),
            "user file"
        );
        assert!(install.join("gecko.old-update").is_dir());
        assert_eq!(pending(&data), None);
        assert_eq!(on_probation(&data).as_deref(), Some("v9"));
        assert!(prove(&data));
        assert_eq!(on_probation(&data), None);
        assert!(!prove(&data));
        cleanup(&install);
        assert!(!install.join("gecko.old-update").exists());
        assert!(!install.join("oxidefox.old-update").exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn an_install_cut_short_at_any_step_puts_the_previous_version_back() {
        let order = install_order();
        assert_eq!(order.len(), ENTRIES.len());
        assert_eq!(order[0], "gecko", "the engine first");
        assert_eq!(&order[5..], &ENTRIES[..5], "the launchers last");
        for cut in 0..=order.len() {
            let root =
                std::env::temp_dir().join(format!("oxidefox-cut-{}-{cut}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            let data = root.join("data");
            let install = root.join("install");
            let staged = update_dir(&data)
                .join("staged")
                .join("OxideFox-v9-windows-x64");
            for (dir, version) in [(&install, "old"), (&staged, "new")] {
                fs::create_dir_all(dir.join("gecko")).unwrap();
                fs::write(dir.join("gecko/xul.dll"), version).unwrap();
                fs::write(dir.join("LISEZ-MOI.txt"), version).unwrap();
                fs::write(dir.join("oxidefox-cli.exe"), version).unwrap();
            }
            // Only in the new version, and a leftover of an older update.
            fs::create_dir_all(staged.join("browser-ui")).unwrap();
            fs::write(install.join("oxidefox-cli.exe.old-update"), "ancient").unwrap();
            fs::write(update_dir(&data).join("ready.txt"), "v9\n").unwrap();

            let out = apply_inner(&data, &install, Some(Cut::Stop(cut))).unwrap();
            if cut == order.len() {
                assert_eq!(out.as_deref(), Some("v9"), "not cut: installed");
                assert_eq!(recover_interrupted(&data, &install), None);
                assert_eq!(
                    fs::read_to_string(install.join("gecko/xul.dll")).unwrap(),
                    "new"
                );
                let _ = fs::remove_dir_all(root);
                continue;
            }
            assert_eq!(out, None, "cut at {cut}");
            if cut == 0 {
                // Nothing touched yet: the update simply stays pending.
                assert_eq!(recover_interrupted(&data, &install), None);
                assert_eq!(pending(&data).as_deref(), Some("v9"));
                let _ = fs::remove_dir_all(root);
                continue;
            }
            assert_eq!(recover_interrupted(&data, &install).as_deref(), Some("v9"));
            for file in ["gecko/xul.dll", "LISEZ-MOI.txt", "oxidefox-cli.exe"] {
                assert_eq!(
                    fs::read_to_string(install.join(file)).unwrap(),
                    "old",
                    "{file}, cut at {cut}"
                );
            }
            assert!(!install.join("browser-ui").exists(), "cut at {cut}");
            assert!(!install.join("gecko.old-update").exists(), "cut at {cut}");
            assert_eq!(pending(&data), None, "the half-used update is dropped");
            assert_eq!(on_probation(&data), None);
            assert!(history(&data)[0].contains("v9 was interrupted: previous version put back"));
            assert_eq!(recover_interrupted(&data, &install), None, "only once");
            let _ = fs::remove_dir_all(root);
        }
    }

    /// The folders of the real-kill test, for the parent and the child.
    fn kill_test_dirs(id: &str) -> (PathBuf, PathBuf, PathBuf) {
        let root = std::env::temp_dir().join(format!("oxidefox-kill-{id}"));
        (root.clone(), root.join("data"), root.join("install"))
    }

    /// Child half of the next test: installs for real and is killed midway.
    #[test]
    #[ignore = "run by a_killed_install_is_undone_at_the_next_start"]
    fn kill_test_child() {
        let Ok(id) = std::env::var("OXIDEFOX_KILL_TEST_ID") else {
            return;
        };
        let (_, data, install) = kill_test_dirs(&id);
        let _ = apply(&data, &install);
    }

    #[test]
    fn a_killed_install_is_undone_at_the_next_start() {
        let id = format!("{}", std::process::id());
        let (root, data, install) = kill_test_dirs(&id);
        let _ = fs::remove_dir_all(&root);
        let staged = update_dir(&data)
            .join("staged")
            .join("OxideFox-v9-windows-x64");
        for (dir, version) in [(&install, "old"), (&staged, "new")] {
            fs::create_dir_all(dir.join("gecko")).unwrap();
            fs::create_dir_all(dir.join("browser-ui")).unwrap();
            fs::write(dir.join("gecko/xul.dll"), version).unwrap();
            fs::write(dir.join("browser-ui/manifest.json"), version).unwrap();
            fs::write(dir.join("OxideFox.exe"), version).unwrap();
        }
        fs::write(update_dir(&data).join("ready.txt"), "v9\n").unwrap();
        // Killed after the engine and the HUD, before the launcher.
        let status = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "update::tests::kill_test_child",
                "--ignored",
                "--nocapture",
            ])
            .env("OXIDEFOX_KILL_TEST_ID", &id)
            .env(KILL_AFTER_ENV, "2")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap();
        assert!(!status.success(), "the child was killed: {status:?}");
        assert_eq!(
            fs::read_to_string(install.join("gecko/xul.dll")).unwrap(),
            "new",
            "the cut left a half-installed folder"
        );
        assert!(install.join("gecko.old-update").exists());
        // The next start: the previous version is back, whole.
        assert_eq!(recover_interrupted(&data, &install).as_deref(), Some("v9"));
        for file in ["gecko/xul.dll", "browser-ui/manifest.json", "OxideFox.exe"] {
            assert_eq!(
                fs::read_to_string(install.join(file)).unwrap(),
                "old",
                "{file}"
            );
        }
        assert!(!install.join("gecko.old-update").exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_cut_before_the_previous_entry_moved_leaves_it_alone() {
        let root = std::env::temp_dir().join(format!("oxidefox-cut-early-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let data = root.join("data");
        let install = root.join("install");
        fs::create_dir_all(install.join("gecko")).unwrap();
        fs::create_dir_all(update_dir(&data)).unwrap();
        fs::write(install.join("gecko/xul.dll"), "old").unwrap();
        fs::write(install.join("branding"), "new").unwrap();
        fs::write(
            update_dir(&data).join(JOURNAL_FILE),
            "v9\nreplaced gecko\nadded branding\nreplaced ../outside\n",
        )
        .unwrap();
        assert_eq!(recover_interrupted(&data, &install).as_deref(), Some("v9"));
        assert_eq!(
            fs::read_to_string(install.join("gecko/xul.dll")).unwrap(),
            "old"
        );
        assert!(!install.join("branding").exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn an_update_that_crashes_at_every_start_is_undone() {
        let root = std::env::temp_dir().join(format!("oxidefox-revert-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let data = root.join("data");
        let install = root.join("install");
        assert_eq!(
            revert(&data, &install).unwrap_err(),
            "no recent update to undo"
        );
        let staged = update_dir(&data)
            .join("staged")
            .join("OxideFox-v9-linux-x64");
        for (dir, version) in [(&install, "old"), (&staged, "new")] {
            fs::create_dir_all(dir.join("gecko")).unwrap();
            fs::write(dir.join("gecko/application.ini"), version).unwrap();
            fs::write(dir.join("oxidefox-cli"), version).unwrap();
        }
        // Only in the new version: nothing to put back, it stays (a text file).
        fs::write(staged.join("LISEZ-MOI.txt"), "new readme").unwrap();
        fs::write(install.join("notes.txt"), "user file").unwrap();
        fs::write(update_dir(&data).join("ready.txt"), "v9\n").unwrap();
        assert_eq!(apply(&data, &install).unwrap().as_deref(), Some("v9"));

        assert_eq!(revert(&data, &install).unwrap(), "v9");
        assert_eq!(
            fs::read_to_string(install.join("gecko/application.ini")).unwrap(),
            "old"
        );
        assert_eq!(
            fs::read_to_string(install.join("oxidefox-cli")).unwrap(),
            "old"
        );
        assert_eq!(
            fs::read_to_string(install.join("notes.txt")).unwrap(),
            "user file"
        );
        assert!(install.join("gecko.bad-update").is_dir());
        assert!(!install.join("gecko.old-update").exists());
        assert_eq!(on_probation(&data), None);
        assert_eq!(
            skipped(&data).as_deref(),
            Some("v9"),
            "automatic updates skip it"
        );
        assert!(
            history(&data)[0].contains("v9 crashed at every start"),
            "{:?}",
            history(&data)
        );
        cleanup(&install);
        assert!(!install.join("gecko.bad-update").exists());
        assert!(!install.join("oxidefox-cli.bad-update").exists());
        assert!(install.join("gecko").is_dir());

        // On probation but the old copies are gone (removed by hand).
        fs::write(update_dir(&data).join(PROBATION_FILE), "v10\n").unwrap();
        let err = revert(&data, &install).unwrap_err();
        assert!(err.contains("update --previous"), "{err}");
        assert_eq!(on_probation(&data).as_deref(), Some("v10"));
        let _ = fs::remove_dir_all(root);
    }
}

#[cfg(test)]
mod live_tests {
    use super::*;

    /// Manual check of a delta built by `scripts/delta-release.mjs`
    /// (`OXIDEFOX_DELTA_TEST_DIR` holding `old/`, `new/`, `delta/` and
    /// `files.txt`): the release rebuilt from it equals `new/`.
    #[test]
    fn rebuild_from_a_delta_built_by_the_release_script() {
        let Ok(base) = std::env::var("OXIDEFOX_DELTA_TEST_DIR") else {
            return;
        };
        let base = PathBuf::from(base);
        let manifest =
            parse_manifest(&fs::read_to_string(base.join("files.txt")).unwrap()).unwrap();
        let out = base.join("rebuilt");
        let _ = fs::remove_dir_all(&out);
        let (changed, kept) =
            rebuild_from_delta(&manifest, &base.join("delta"), &base.join("old"), &out).unwrap();
        eprintln!("{changed} from the delta, {kept} kept");
        for (_, rel) in &manifest {
            let parts: PathBuf = rel.split('/').collect();
            assert_eq!(
                fs::read(out.join(&parts)).unwrap(),
                fs::read(base.join("new").join(&parts)).unwrap(),
                "{rel}"
            );
        }
    }

    /// Manual check against a local server (`OXIDEFOX_UPDATE_TEST_URL`).
    #[test]
    fn stage_and_apply_from_a_local_server() {
        let Ok(base) = std::env::var("OXIDEFOX_UPDATE_TEST_URL") else {
            return;
        };
        let root = std::env::temp_dir().join("oxidefox-update-live");
        let _ = fs::remove_dir_all(&root);
        let data = root.join("data");
        let install = root.join("install");
        fs::create_dir_all(install.join("gecko")).unwrap();
        fs::write(install.join("oxidefox"), "old").unwrap();
        let release = Release {
            tag: "v9.9.9".into(),
            page: String::new(),
            asset: "OxideFox-v9.9.9-linux-x64.tar.gz".into(),
            url: format!("{base}/OxideFox-v9.9.9-linux-x64.tar.gz"),
            size: 0,
            sums_url: Some(format!("{base}/SHA256SUMS.txt")),
            notes: String::new(),
            delta: None,
        };
        let mut log = |line: &str| eprintln!("{line}");
        stage(&release, &data, None, &mut log).unwrap();
        assert_eq!(apply(&data, &install).unwrap().as_deref(), Some("v9.9.9"));
        assert_eq!(
            fs::read_to_string(install.join("oxidefox")).unwrap(),
            "new\n"
        );
        // A tampered checksum is refused before anything is extracted.
        let bad = Release {
            sums_url: Some(format!("{base}/BAD-SUMS.txt")),
            ..release
        };
        let err = stage(&bad, &data, None, &mut log).unwrap_err();
        assert!(err.contains("checksum mismatch"), "{err}");
        assert_eq!(pending(&data), None);
        let _ = fs::remove_dir_all(root);
    }
}
