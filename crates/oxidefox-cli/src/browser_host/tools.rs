//! The launcher's stateless methods: presets, development tools (Docker,
//! `git status`, clones, the local-port radar), download hashes, Tor,
//! bookmarks export, opening with the system.

#[allow(unused_imports)]
use super::*;

/// `browser.presets.get`: the settings presets (`config::PRESETS`, the one
/// source), each `{ name, about, values }` with typed values, so the
/// settings page fills its form and saves through `browser.config.set`.
pub(crate) fn presets_json() -> Json {
    let presets = config::PRESETS
        .iter()
        .map(|(name, about, values)| {
            let values = values
                .iter()
                .map(|(key, raw)| (*key, config::value_from_cli(key, raw)))
                .collect();
            Json::obj(vec![
                ("name", Json::String((*name).into())),
                ("about", Json::String((*about).into())),
                ("values", Json::obj(values)),
            ])
        })
        .collect();
    Json::obj(vec![("presets", Json::Array(presets))])
}

/// `browser.dev.probe` `{ports: [1..65535], timeout_ms?}` (at most
/// [`crate::dev::MAX_PROBE_PORTS`] ports, 50 to 2,000 ms each, 400 by
/// default): what answers on each `127.0.0.1` port, read by the launcher so
/// the HUD needs no access to every local port (X02).
pub(crate) fn dev_probe(params: &Json) -> Result<Json, (i64, String)> {
    let bad = |m: &str| (ERR_INVALID_PARAMS, m.to_string());
    let Some(Json::Array(items)) = params.get("ports") else {
        return Err(bad("ports must be a list of port numbers"));
    };
    if items.len() > crate::dev::MAX_PROBE_PORTS {
        return Err(bad("at most 1024 ports at once"));
    }
    let mut ports = Vec::with_capacity(items.len());
    for item in items {
        match item {
            Json::Number(n) if n.fract() == 0.0 && *n >= 1.0 && *n <= 65535.0 => {
                let port = *n as u16;
                if !ports.contains(&port) {
                    ports.push(port);
                }
            }
            _ => return Err(bad("each port is a whole number from 1 to 65535")),
        }
    }
    let timeout = match params.get("timeout_ms") {
        None | Some(Json::Null) => 400.0,
        Some(Json::Number(n)) if (50.0..=2000.0).contains(n) => *n,
        _ => return Err(bad("timeout_ms is 50 to 2000")),
    };
    let probes = crate::dev::probe_ports(&ports, std::time::Duration::from_millis(timeout as u64));
    Ok(crate::dev::probes_json(&probes))
}

/// `browser.dev.git {path}`: the read-only Git state of an absolute folder
/// (branch, ahead/behind, changed files). Not a repository, or Git missing,
/// is `{repo: false, message}`, not an error.
pub(crate) fn dev_git(params: &Json) -> Result<Json, (i64, String)> {
    let Some(Json::String(raw)) = params.get("path") else {
        return Err((ERR_INVALID_PARAMS, "path must be a string".into()));
    };
    let path = Path::new(raw.trim());
    if !path.is_absolute() {
        return Err((ERR_INVALID_PARAMS, "path must be absolute".into()));
    }
    Ok(crate::dev::git_json(path, &crate::dev::git_status(path)))
}

/// `browser.dev.clone {host, owner, repo}`: the folder of the local clone
/// of a GitHub, GitLab or Codeberg repository, searched in the usual places
/// under the home folder (read-only, bounded: see `dev::find_clone`).
pub(crate) fn dev_clone(params: &Json) -> Result<Json, (i64, String)> {
    let text = |key: &str| match params.get(key) {
        Some(Json::String(s)) => Ok(s.trim().to_string()),
        _ => Err((ERR_INVALID_PARAMS, format!("{key} must be a string"))),
    };
    let (host, owner, repo) = (
        text("host")?.to_ascii_lowercase(),
        text("owner")?,
        text("repo")?,
    );
    if !crate::dev::CLONE_HOSTS.contains(&host.as_str()) {
        return Err((
            ERR_INVALID_PARAMS,
            "host must be github.com, gitlab.com or codeberg.org".into(),
        ));
    }
    if !crate::dev::valid_repo_part(&owner) || !crate::dev::valid_repo_part(&repo) {
        return Err((ERR_INVALID_PARAMS, "not a repository name".into()));
    }
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" });
    let roots = home.map_or_else(Vec::new, |h| crate::dev::clone_roots(Path::new(&h)));
    let found = crate::dev::find_clone(&roots, &host, &owner, &repo);
    Ok(Json::obj(vec![
        ("found", Json::Bool(found.is_some())),
        (
            "path",
            found.map_or(Json::Null, |p| Json::String(p.display().to_string())),
        ),
        ("searched", Json::Number(roots.len() as f64)),
    ]))
}

/// `browser.download.hash {path}`: the SHA-256 and size of a downloaded
/// file, read in full here (an extension cannot read files). Only an
/// absolute path to a regular file: no folder, device or pipe.
pub(crate) fn download_hash(params: &Json) -> Result<Json, (i64, String)> {
    let Some(Json::String(raw)) = params.get("path") else {
        return Err((ERR_INVALID_PARAMS, "path must be a string".into()));
    };
    let path = Path::new(raw.as_str());
    if !path.is_absolute() {
        return Err((ERR_INVALID_PARAMS, "path must be absolute".into()));
    }
    if crate::dev::is_network_path(raw) {
        return Err((ERR_INVALID_PARAMS, crate::dev::NETWORK_PATH_REFUSED.into()));
    }
    let meta = std::fs::metadata(path)
        .map_err(|err| (ERR_INVALID_PARAMS, format!("cannot read the file: {err}")))?;
    if !meta.is_file() {
        return Err((ERR_INVALID_PARAMS, "not a regular file".into()));
    }
    let sha256 = crate::update::sha256_file(path)
        .map_err(|err| (ERR_INVALID_PARAMS, format!("cannot read the file: {err}")))?;
    Ok(Json::obj(vec![
        ("sha256", Json::String(sha256)),
        ("bytes", Json::Number(meta.len() as f64)),
    ]))
}

/// `browser.tor.get`: whether the official Tor Browser is installed.
pub(crate) fn tor_state() -> Json {
    let found = crate::tor::find();
    Json::obj(vec![
        ("found", Json::Bool(found.is_some())),
        (
            "path",
            found.map_or(Json::Null, |p| Json::String(p.display().to_string())),
        ),
        ("download", Json::String(crate::tor::TOR_DOWNLOAD.into())),
    ])
}

/// `browser.tor.open {url?}`: start Tor Browser with an `http(s)` address.
pub(crate) fn tor_open(params: &Json) -> Result<Json, (i64, String)> {
    let url = match params.get("url") {
        None | Some(Json::Null) => None,
        Some(Json::String(s)) => Some(s.as_str()),
        Some(_) => return Err((ERR_INVALID_PARAMS, "url must be a string".into())),
    };
    if let Some(url) = url {
        crate::tor::check_url(url).map_err(|e| (ERR_INVALID_PARAMS, e))?;
    }
    // At most one start per second: a page or an agent cannot open a burst
    // of Tor Browser windows.
    static LAST_START: Mutex<Option<std::time::Instant>> = Mutex::new(None);
    {
        let mut last = LAST_START.lock().unwrap_or_else(|e| e.into_inner());
        if last.is_some_and(|t| t.elapsed() < std::time::Duration::from_secs(1)) {
            return Err((
                ERR_TOR_MISSING,
                "Tor Browser was just opened; wait a second".into(),
            ));
        }
        *last = Some(std::time::Instant::now());
    }
    let path = crate::tor::launch(url).map_err(|e| (ERR_TOR_MISSING, e))?;
    Ok(Json::obj(vec![
        ("opened", Json::Bool(true)),
        ("path", Json::String(path.display().to_string())),
    ]))
}

/// The user's Downloads folder, when it exists.
pub(crate) fn downloads_dir() -> Option<PathBuf> {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })?;
    let dir = PathBuf::from(home).join("Downloads");
    dir.is_dir().then_some(dir)
}

/// Copy the profile's `bookmarks.html` (written by Gecko at every exit,
/// `browser.bookmarks.autoExportHTML`) to `into` as
/// `OxideFox-bookmarks-<day>.html`, without replacing an existing file.
pub fn export_bookmarks(profile: &Path, into: &Path, day: &str) -> Result<PathBuf, String> {
    let source = profile.join("bookmarks.html");
    if !source.is_file() {
        return Err(format!(
            "no bookmarks.html in {} yet: it is written when OxideFox closes",
            profile.display()
        ));
    }
    let mut target = into.join(format!("OxideFox-bookmarks-{day}.html"));
    let mut n = 2;
    while target.exists() {
        target = into.join(format!("OxideFox-bookmarks-{day} ({n}).html"));
        n += 1;
    }
    std::fs::copy(&source, &target).map_err(|e| format!("{}: {e}", target.display()))?;
    Ok(target)
}

/// Open `path` with the desktop's default handler (Explorer, Finder,
/// xdg-open), without waiting for it.
pub(crate) fn open_with_system(path: &Path) -> std::io::Result<()> {
    let mut command = if cfg!(windows) {
        Command::new("explorer.exe")
    } else if cfg!(target_os = "macos") {
        Command::new("open")
    } else {
        Command::new("xdg-open")
    };
    command
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
}
