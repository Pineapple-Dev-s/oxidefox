//! `oxidefox doctor`: what is installed, where, and what is wrong with it.

#[allow(unused_imports)]
use super::*;

/// `oxidefox doctor` — check everything a launch depends on and explain
/// what to do about each problem.
pub fn cmd_doctor(rest: &[String]) -> ExitCode {
    let (flags, _) = match parse_flags(rest, &["--fix", "--json", "--security"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let fix = flag(&flags, "--fix").is_some();
    let mut doc = Doctor::new(flag(&flags, "--json").is_some());
    if flag(&flags, "--security").is_some() {
        return doctor_security(doc);
    }
    if !doc.json {
        println!("OxideFox {} — doctor\n", personalize::release_version());
    }

    let engine = launch::find_engine(flag(&flags, "--gecko").map(Path::new));
    match &engine {
        Ok(e) => {
            let version = e
                .dir()
                .and_then(|d| fs::read_to_string(d.join("application.ini")).ok())
                .and_then(|ini| {
                    ini.lines()
                        .find_map(|l| l.strip_prefix("Version=").map(str::to_string))
                })
                .unwrap_or_else(|| "unknown version".into());
            doc.report(
                true,
                "engine",
                format!(
                    "{} (Gecko {version}, {})",
                    e.path.display(),
                    if e.bundled {
                        "bundled"
                    } else {
                        "installed Firefox"
                    }
                ),
            );
        }
        Err(err) => doc.report(false, "engine", err.clone()),
    }
    if let Some(problems) = engine
        .as_ref()
        .ok()
        .and_then(|e| oxidefox_cli::engine_check::check(e.dir()?, true))
    {
        if problems.is_empty() {
            doc.report(
                true,
                "integrity",
                "every listed executable and library is intact (SHA-256)".into(),
            );
        } else {
            doc.report(
                false,
                "integrity",
                oxidefox_cli::engine_check::summary(&problems),
            );
        }
    }
    if let Some((days, bundled)) = engine
        .as_ref()
        .ok()
        .and_then(|e| Some((backup::engine_age(e.dir()?)?, e.bundled)))
    {
        if days > backup::ENGINE_STALE_DAYS {
            doc.warn(
                "engine",
                format!(
                    "built {days} days ago: it may miss security fixes ({})",
                    if bundled {
                        "oxidefox update"
                    } else {
                        "update Firefox"
                    }
                ),
            );
        }
    }
    match profile::default_extension_dir() {
        Some(dir) => {
            // A HUD from another release may not speak this launcher's
            // methods: flag a half-updated folder.
            let version = hud_version(&dir);
            let current = env!("CARGO_PKG_VERSION");
            match version {
                Some(v) if v != current => doc.report(
                    false,
                    "hud",
                    format!(
                        "{} is version {v} but the launcher is {current}: extract the whole release archive again",
                        dir.display()
                    ),
                ),
                _ => doc.report(true, "hud", dir.display().to_string()),
            }
        }
        None => doc.report(
            false,
            "hud",
            "browser-ui/ not found next to the executable".into(),
        ),
    }
    let file = config_file(&flags);
    let mut loaded = config::load(&file);
    if fix && !loaded.warnings.is_empty() {
        // Saving keeps every readable value, resets the rest to its default
        // and keeps an unreadable file aside as config.broken.json.
        match config::save(&file, &loaded.config) {
            Ok(()) => {
                doc.fixed(
                    "config",
                    format!("rewrote {} with the readable values", file.display()),
                );
                loaded.warnings.clear();
            }
            Err(err) => doc.report(false, "config", format!("could not rewrite it: {err}")),
        }
    }
    doc.report(
        loaded.warnings.is_empty(),
        "config",
        if loaded.warnings.is_empty() {
            format!(
                "{} ({})",
                file.display(),
                if file.exists() { "ok" } else { "defaults" }
            )
        } else {
            format!("{}: {}", file.display(), loaded.warnings.join("; "))
        },
    );
    let profile_dir = launch::default_profile_dir(&env_var);
    let running = launch::profile_locked(&profile_dir);
    doc.report(
        true,
        "profile",
        format!(
            "{}{}",
            profile_dir.display(),
            if running {
                " (in use: OxideFox is running)"
            } else {
                ""
            }
        ),
    );
    let data = launch::data_dir(&env_var);
    match data_folder_problem(&data) {
        None => doc.report(
            true,
            "data",
            format!(
                "{} (writable{})",
                data.display(),
                if launch::portable_root().is_some() {
                    ", portable mode"
                } else {
                    ""
                }
            ),
        ),
        Some(problem) => doc.report(false, "data", format!("{}: {problem}", data.display())),
    }
    if let Some(free) = resilience::free_space(&data) {
        let human = backup::human_size(free);
        if free < resilience::LOW_DISK_BYTES / 5 {
            doc.report(false, "disk", format!("only {human} free: the profile and backups need room (empty the cache: oxidefox cache clear)"));
        } else if free < resilience::LOW_DISK_BYTES {
            doc.warn("disk", format!("{human} free: getting low"));
        } else {
            doc.report(true, "disk", format!("{human} free"));
        }
    }
    if let Some(install) = env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(Path::to_path_buf))
    {
        let warnings = install_path_warnings(&install.to_string_lossy());
        doc.report(
            warnings.is_empty(),
            "install",
            if warnings.is_empty() {
                install.display().to_string()
            } else {
                format!("{}: {}", install.display(), warnings.join("; "))
            },
        );
    }
    let loaded = config::load(&config::config_path(&data));
    let lowered = config::weakened(&loaded.config);
    if lowered.is_empty() {
        doc.report(
            true,
            "protection",
            "every protection at its recommended level".into(),
        );
    }
    for (pref, what) in config::protection_prefs(&loaded.config) {
        doc.warn(
            "protection",
            format!("custom pref {pref} overrides {what} (oxidefox config get prefs)"),
        );
    }
    for (key, cost) in lowered {
        doc.warn(
            "protection",
            format!(
                "{key}: {cost} (oxidefox config diff; oxidefox config preset daily restores them)"
            ),
        );
    }
    if loaded.config.adblock && loaded.config.blocker == "max" {
        doc.report(
            true,
            "blocker",
            "uBlock Origin with the Maximum lists (re-applied at every start)".into(),
        );
    } else if loaded.config.adblock && loaded.config.blocker == "lite" {
        doc.report(
            true,
            "blocker",
            "uBlock Origin Lite: lighter, blocks less (oxidefox config set blocker max for uBlock Origin)"
                .into(),
        );
    }
    let net = oxidefox_cli::netcheck::run();
    let outcomes: Vec<_> = net.iter().map(|(_, _, o)| o.clone()).collect();
    let verdict = oxidefox_cli::netcheck::verdict(&outcomes);
    if outcomes
        .iter()
        .all(|o| matches!(o, oxidefox_cli::netcheck::Outcome::Reached(_)))
    {
        doc.report(true, "network", verdict);
    } else {
        let blocked: Vec<&str> = net
            .iter()
            .filter(|(_, _, o)| !matches!(o, oxidefox_cli::netcheck::Outcome::Reached(_)))
            .map(|(host, _, _)| *host)
            .collect();
        doc.warn("network", format!("{verdict} ({})", blocked.join(", ")));
    }
    doc.report(
        true,
        "docker",
        match docker_endpoint(&env_var) {
            Some(endpoint) => format!("Docker engine endpoint found: {endpoint}"),
            None => "no Docker engine found (optional; start Docker Desktop for containers)".into(),
        },
    );
    match oxidefox_cli::tor::find() {
        Some(path) => doc.report(true, "tor", format!("Tor Browser: {}", path.display())),
        None => doc.report(
            true,
            "tor",
            format!(
                "Tor Browser not installed (optional, for .onion sites: {})",
                oxidefox_cli::tor::INSTALL_HINTS
                    .first()
                    .copied()
                    .unwrap_or("")
            ),
        ),
    }
    let others = launch::list_users(&env_var);
    if !others.is_empty() {
        let clashes = users::port_clashes(&env_var);
        doc.report(
            clashes.is_empty(),
            "profiles",
            if clashes.is_empty() {
                format!(
                    "{} (+ the main one){}",
                    others.join(", "),
                    launch::current_user(&env_var)
                        .map(|u| format!("; checking {u}"))
                        .unwrap_or_default()
                )
            } else {
                format!(
                    "{}: give each profile its own ports (oxidefox --user <name> config set daemon_port …)",
                    clashes.join("; ")
                )
            },
        );
    }
    let port = loaded.config.daemon_port;
    let port_taken =
        !launch::daemon_answers(port) && std::net::TcpListener::bind(("127.0.0.1", port)).is_err();
    let moved = if fix && port_taken {
        launch::pick_free_port(port, loaded.config.rdp_port).map(|free| {
            let mut config = loaded.config.clone();
            config.daemon_port = free;
            match config::save(&file, &config) {
                Ok(()) => doc.fixed("daemon", format!("port {port} is taken: moved to {free}")),
                Err(err) => doc.report(
                    false,
                    "daemon",
                    format!("could not save the new port: {err}"),
                ),
            }
        })
    } else {
        None
    };
    if moved.is_some() {
        // Reported by the fix above.
    } else if launch::daemon_answers(port) {
        doc.report(true, "daemon", format!("answering on 127.0.0.1:{port}"));
    } else {
        match std::net::TcpListener::bind(("127.0.0.1", port)) {
            Ok(_) => doc.report(true, "daemon", format!("port {port} is free (started with the browser)")),
            Err(err) => doc.report(
                false,
                "daemon",
                format!("port {port} is used by another program ({err}); run: oxidefox config set daemon_port {}", port + 10),
            ),
        }
    }
    let guard = CrashGuard::new(&launch::data_dir(&env_var));
    if fix && guard.safe_mode() {
        guard.reset();
        doc.fixed(
            "crashes",
            "cleared the crash counter: the next start is a normal one".into(),
        );
    }
    let failures = guard.failures();
    doc.report(
        failures < SAFE_MODE_AFTER,
        "crashes",
        match failures {
            0 => "no recent start-up crash".to_string(),
            n if n < SAFE_MODE_AFTER => format!("{n} recent start-up crash"),
            n => format!("{n} start-up crashes in a row: the next start uses safe mode (no extra prefs, no user-overrides.js)"),
        },
    );
    let backups_dir = backup::backups_dir(&launch::data_dir(&env_var));
    if let Some(err) = backup::last_error(&backups_dir) {
        doc.warn("backups", format!("the last backup failed: {err}"));
    }
    let backups = backup::list(&backups_dir);
    doc.report(
        true,
        "backups",
        match backups.first() {
            Some(newest) => format!(
                "{} backup(s), newest {} ({})",
                backups.len(),
                newest.name,
                backup::human_size(newest.bytes)
            ),
            None => "none yet (taken automatically every week)".to_string(),
        },
    );
    if let Some(tag) = update::pending(&launch::shared_dir(&launch::data_dir(&env_var))) {
        doc.report(
            true,
            "update",
            format!("{tag} downloaded; installed at the next start"),
        );
    }
    if let Some(is_default) = default_browser::is_default() {
        doc.report(
            true,
            "default",
            if is_default {
                "OxideFox is the default browser".to_string()
            } else {
                "another browser is the default (oxidefox default-browser to change)".to_string()
            },
        );
    }
    if let Ok(e) = &engine {
        if e.bundled {
            let dist = e.dir().map(|d| d.join("distribution")).unwrap_or_default();
            let probe = dist.join(".oxidefox-write-test");
            let writable = fs::create_dir_all(&dist)
                .and_then(|_| fs::write(&probe, b"ok"))
                .is_ok();
            let _ = fs::remove_file(&probe);
            doc.report(
                writable,
                "policies",
                if writable {
                    format!("{} is writable", dist.display())
                } else {
                    format!("{} is read-only: move the OxideFox folder somewhere you own (e.g. Documents)", dist.display())
                },
            );
        }
    }
    // Shortcuts left by an older copy of OxideFox open that copy instead.
    let program = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .map(|dir| {
            dir.join(if cfg!(windows) {
                "OxideFox.exe"
            } else {
                "OxideFox"
            })
        })
        .filter(|p| p.is_file());
    for (place, label) in [
        (Place::Menu, "shortcut"),
        (Place::Desktop, "desktop shortcut"),
    ] {
        let Some(path) = shortcuts::shortcut_path(place, &shortcuts::system_env) else {
            continue;
        };
        let points = program
            .as_deref()
            .and_then(|exe| shortcuts::points_to(&path, exe));
        match (points, program.as_deref()) {
            (Some(false), Some(exe)) if fix => {
                let icon = exe.with_file_name("gecko/browser/chrome/icons/default/default128.png");
                let icon = (!cfg!(windows) && icon.is_file()).then_some(icon);
                match shortcuts::create(place, exe, icon.as_deref()) {
                    Ok(p) => doc.fixed(label, format!("{} now opens {}", p.display(), exe.display())),
                    Err(err) => doc.report(false, label, format!("{}: {err}", path.display())),
                }
            }
            (Some(false), Some(exe)) => doc.report(
                false,
                label,
                format!(
                    "{} opens another copy of OxideFox, not {}: run \"oxidefox doctor --fix\" or \"oxidefox shortcuts{}\"",
                    path.display(),
                    exe.display(),
                    if place == Place::Desktop { " --desktop" } else { "" }
                ),
            ),
            _ if place == Place::Menu => doc.report(
                true,
                label,
                format!(
                    "{} ({})",
                    path.display(),
                    if path.exists() {
                        "present"
                    } else {
                        "created at next launch"
                    }
                ),
            ),
            _ if path.exists() => doc.report(true, label, format!("{} (present)", path.display())),
            _ => {}
        }
    }
    // Two OxideFox data folders (a portable copy or OXIDEFOX_HOME next to
    // an earlier install): each has its own bookmarks and passwords, and
    // the other one is not used. Worth knowing, never touched.
    let active = launch::data_root(&env_var);
    let standard = launch::standard_data_root(&env_var);
    if let Some(note) = other_data_folder(&active, &standard) {
        doc.warn("data", note);
    }
    doc.finish(fix)
}

/// A note when `standard` (the installed OxideFox's folder) holds a profile
/// with data while OxideFox uses `active` instead.
pub(crate) fn other_data_folder(active: &Path, standard: &Path) -> Option<String> {
    if active == standard || !backup::has_user_data(&standard.join("profile")) {
        return None;
    }
    Some(format!(
        "this OxideFox uses {} (portable or OXIDEFOX_HOME), but {} also holds a profile with bookmarks or passwords (an earlier install?). They are separate; copy what you need with `oxidefox backup` or the bookmarks export, then delete the one you no longer use",
        active.display(),
        standard.display()
    ))
}

/// The checks of `oxidefox doctor`, printed as they run (or kept for
/// `--json`).
/// `oxidefox doctor --security`: a score out of 100 and, for each
/// protection the config lowers, what it costs and the command that puts it
/// back. A score under 100 is a problem (exit status 1), so a script can
/// gate on it.
pub(crate) fn doctor_security(mut doc: Doctor) -> ExitCode {
    let data = launch::data_dir(&env_var);
    let loaded = config::load(&config::config_path(&data));
    let (score, items) = config::security_report(&loaded.config);
    if !doc.json {
        println!(
            "OxideFox {} — security check\n",
            personalize::release_version()
        );
    }
    doc.report(
        score == 100,
        "score",
        format!(
            "{score}/100{}",
            if score == 100 {
                ": every protection at its recommended level"
            } else {
                ""
            }
        ),
    );
    for (key, cost, points, fix) in items {
        doc.warn(key, format!("-{points}: {cost} → {fix}"));
    }
    doc.info(
        "always on",
        "Total Cookie Protection (cookieBehavior 5), telemetry and studies off by policy; \
         Gecko's content sandbox and site isolation stay at Firefox's defaults \
         (oxidefox audit lists every pref and policy)"
            .into(),
    );
    doc.finish(false)
}

pub(crate) struct Doctor {
    json: bool,
    problems: usize,
    checks: Vec<Json>,
}

impl Doctor {
    fn new(json: bool) -> Self {
        Doctor {
            json,
            problems: 0,
            checks: Vec::new(),
        }
    }

    fn line(&mut self, mark: &str, state: &str, label: &str, detail: String) {
        if !self.json {
            use oxidefox_cli::term::{paint, Color};
            let color = match state {
                "ok" => Color::Green,
                "problem" => Color::Red,
                "warning" => Color::Yellow,
                _ => Color::Cyan,
            };
            println!("{} {label:<10} {detail}", paint(mark, color));
        }
        self.checks.push(Json::obj(vec![
            ("name", Json::String(label.into())),
            ("state", Json::String(state.into())),
            ("detail", Json::String(detail)),
        ]));
    }

    /// A passed (`ok`) or failed check.
    fn report(&mut self, ok: bool, label: &str, detail: String) {
        if !ok {
            self.problems += 1;
        }
        self.line(
            if ok { "✓" } else { "✗" },
            if ok { "ok" } else { "problem" },
            label,
            detail,
        );
    }

    /// Worth knowing, but not a failure.
    fn warn(&mut self, label: &str, detail: String) {
        self.line("!", "warning", label, detail);
    }

    /// A fact, neither passed nor failed.
    fn info(&mut self, label: &str, detail: String) {
        self.line("·", "info", label, detail);
    }

    /// Something `--fix` repaired.
    fn fixed(&mut self, label: &str, detail: String) {
        self.line("⚒", "fixed", label, detail);
    }

    fn finish(self, fix: bool) -> ExitCode {
        let ok = self.problems == 0;
        if self.json {
            println!(
                "{}",
                Json::obj(vec![
                    (
                        "version",
                        Json::String(personalize::release_version().into())
                    ),
                    ("ok", Json::Bool(ok)),
                    ("problems", Json::Number(self.problems as f64)),
                    ("checks", Json::Array(self.checks)),
                ])
            );
        } else {
            println!();
            if ok {
                println!("All good.");
            } else {
                println!("{} problem(s) found.", self.problems);
                if !fix {
                    println!("Try: oxidefox doctor --fix (repairs the config file, a taken port and the crash counter).");
                }
            }
        }
        if ok {
            ExitCode::SUCCESS
        } else {
            ExitCode::FAILURE
        }
    }
}

/// The `version` of the HUD's `manifest.json`, when readable.
pub(crate) fn hud_version(dir: &Path) -> Option<String> {
    let text = fs::read_to_string(dir.join("manifest.json")).ok()?;
    match Json::parse(&text).ok()?.get("version") {
        Some(Json::String(v)) => Some(v.clone()),
        _ => None,
    }
}

/// The version of an add-on installed in `profile` (Gecko's
/// `extensions.json`), e.g. uBlock Origin, which updates itself apart from
/// the engine.
pub(crate) fn addon_version(profile: &Path, id: &str) -> Option<String> {
    let text = fs::read_to_string(profile.join("extensions.json")).ok()?;
    let doc = Json::parse(&text).ok()?;
    let Some(Json::Array(addons)) = doc.get("addons") else {
        return None;
    };
    addons
        .iter()
        .find_map(|addon| match (addon.get("id"), addon.get("version")) {
            (Some(Json::String(found)), Some(Json::String(version))) if found == id => {
                Some(version.clone())
            }
            _ => None,
        })
}
