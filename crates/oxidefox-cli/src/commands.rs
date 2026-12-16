//! The browser-level subcommands of `oxidefox`: `launch`, `config`,
//! `doctor`, `shortcuts`, `default-browser`, `backup`, `update` and
//! `profile-reset`.

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::{SystemTime, UNIX_EPOCH};

use oxidefox_cli::backup;
use oxidefox_cli::config::{self, KEYS};
use oxidefox_cli::default_browser::{self, Registered};
use oxidefox_cli::launch::{self, AddonMode, LaunchOptions};
use oxidefox_cli::resilience::{self, CrashGuard, SAFE_MODE_AFTER};
use oxidefox_cli::shortcuts::{self, Place};
use oxidefox_cli::update;
use oxidefox_cli::users;
use oxidefox_cli::{personalize, profile};
use oxidefox_protocol::Json;

use crate::{flag, parse_flags, port_flag, usage_error};

fn env_var(name: &str) -> Option<String> {
    env::var(name).ok()
}

fn config_file(flags: &[(String, String)]) -> PathBuf {
    flag(flags, "--config")
        .map(PathBuf::from)
        .unwrap_or_else(|| config::config_path(&launch::data_dir(&env_var)))
}

/// `oxidefox launch` — run the whole browser: engine, profile, in-process
/// daemon, and HUD. Everything after `--` is passed to the engine.
pub fn cmd_launch(rest: &[String]) -> ExitCode {
    let split = rest.iter().position(|a| a == "--").unwrap_or(rest.len());
    let (own, engine_args) = (&rest[..split], rest.get(split + 1..).unwrap_or(&[]));
    let (flags, positional) = match parse_flags(own, &["--no-daemon", "--dry-run"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    if let Some(extra) = positional.first() {
        return usage_error(&format!(
            "unexpected argument '{extra}' (engine arguments go after --)"
        ));
    }
    let addon = match flag(&flags, "--addon").unwrap_or("auto") {
        "auto" => AddonMode::Auto,
        "rdp" => AddonMode::Rdp,
        "profile" => AddonMode::Profile,
        other => {
            return usage_error(&format!(
                "invalid --addon value '{other}' (auto, rdp, profile)"
            ))
        }
    };
    let optional_port = |name: &str| -> Result<Option<u16>, String> {
        match flag(&flags, name) {
            None => Ok(None),
            Some(_) => match port_flag(&flags, name, 0)? {
                0 => Err(format!("{name} must be non-zero")),
                port => Ok(Some(port)),
            },
        }
    };
    let (daemon_port, rdp_port) =
        match (optional_port("--daemon-port"), optional_port("--rdp-port")) {
            (Ok(Some(d)), Ok(Some(r))) if d == r => {
                return usage_error("the daemon and RDP ports must be distinct")
            }
            (Ok(d), Ok(r)) => (d, r),
            (Err(err), _) | (_, Err(err)) => return usage_error(&err),
        };
    let options = LaunchOptions {
        gecko: flag(&flags, "--gecko").map(PathBuf::from),
        profile: flag(&flags, "--profile").map(PathBuf::from),
        extension: flag(&flags, "--extension").map(PathBuf::from),
        config: flag(&flags, "--config").map(PathBuf::from),
        daemon_port,
        rdp_port,
        addon,
        daemon: flag(&flags, "--no-daemon").is_none(),
        gecko_args: engine_args.to_vec(),
        dry_run: flag(&flags, "--dry-run").is_some(),
    };
    match launch::run(&options, &mut |line| eprintln!("==> {line}")) {
        Ok(code) => ExitCode::from(u8::try_from(code).unwrap_or(1)),
        Err(err) => {
            eprintln!("oxidefox launch: {err}");
            ExitCode::FAILURE
        }
    }
}

/// "unknown key" with the closest key when there is one.
fn unknown_key(key: &str) -> String {
    match config::closest_key(key) {
        Some(guess) => {
            format!("unknown key '{key}', did you mean '{guess}'? (see: oxidefox config keys)")
        }
        None => format!("unknown key '{key}' (see: oxidefox config keys)"),
    }
}

/// `oxidefox config [show|path|keys|get <key>|set <key> <value>|export [file]|import <file>|reset] [--config <file>]`
pub fn cmd_config(rest: &[String]) -> ExitCode {
    let (flags, positional) = match parse_flags(rest, &[]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let file = config_file(&flags);
    let action = positional.first().map(String::as_str).unwrap_or("show");
    match action {
        "show" => {
            let loaded = config::load(&file);
            print!("{}", config::to_document(&loaded.config));
            for warning in &loaded.warnings {
                eprintln!("warning: {warning}");
            }
            if !file.exists() {
                eprintln!("(defaults: {} does not exist yet)", file.display());
            }
            ExitCode::SUCCESS
        }
        "path" => {
            println!("{}", file.display());
            ExitCode::SUCCESS
        }
        "keys" => {
            for doc in KEYS {
                println!("{:<16} {}\n{:<16} {}\n", doc.key, doc.help, "", doc.values);
            }
            ExitCode::SUCCESS
        }
        "get" => {
            let Some(key) = positional.get(1) else {
                return usage_error("usage: oxidefox config get <key>");
            };
            // The value the browser runs with: an administrator's policy wins.
            match config::get(&config::load_effective(&file).config, key) {
                Some(value) => {
                    println!("{value}");
                    ExitCode::SUCCESS
                }
                None => usage_error(&unknown_key(key)),
            }
        }
        "set" => {
            let (Some(key), Some(raw)) = (positional.get(1), positional.get(2)) else {
                return usage_error("usage: oxidefox config set <key> <value>");
            };
            let before = config::load(&file).config;
            match config::set(&file, key, &config::value_from_cli(key, raw)) {
                Ok(c) => {
                    println!(
                        "{key} = {}  (saved to {}; restart OxideFox to apply)",
                        config::get(&c, key)
                            .map(|v| v.to_string())
                            .unwrap_or_default(),
                        file.display()
                    );
                    for (lowered, cost) in config::newly_weakened(&before, &c) {
                        eprintln!("warning: less protection ({lowered}): {cost}");
                    }
                    let had: Vec<String> = config::protection_prefs(&before)
                        .into_iter()
                        .map(|(k, _)| k)
                        .collect();
                    for (pref, what) in config::protection_prefs(&c) {
                        if !had.contains(&pref) {
                            eprintln!(
                                "warning: the custom pref {pref} overrides {what}; OxideFox no longer vouches for it"
                            );
                        }
                    }
                    ExitCode::SUCCESS
                }
                Err(err) if err == "unknown key" => usage_error(&unknown_key(key)),
                Err(err) => {
                    eprintln!("oxidefox config: {key}: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        "export" => {
            let text = config::export_document(&config::load(&file).config);
            match positional.get(1) {
                Some(out) => match fs::write(out, text) {
                    Ok(()) => {
                        println!("settings exported to {out} (ports and shortcuts left out)");
                        ExitCode::SUCCESS
                    }
                    Err(err) => {
                        eprintln!("oxidefox config: {out}: {err}");
                        ExitCode::FAILURE
                    }
                },
                None => {
                    print!("{text}");
                    ExitCode::SUCCESS
                }
            }
        }
        "import" => {
            let Some(input) = positional.get(1) else {
                return usage_error("usage: oxidefox config import <file>");
            };
            let text = match fs::read_to_string(input) {
                Ok(text) => text,
                Err(err) => {
                    eprintln!("oxidefox config: {input}: {err}");
                    return ExitCode::FAILURE;
                }
            };
            let current = config::load(&file).config;
            let result = config::import_document(&current, &text)
                .and_then(|(merged, warnings)| config::save(&file, &merged).map(|()| warnings));
            match result {
                Ok(warnings) => {
                    for warning in &warnings {
                        eprintln!("warning: {warning}");
                    }
                    println!(
                        "settings imported into {} (restart OxideFox to apply)",
                        file.display()
                    );
                    ExitCode::SUCCESS
                }
                Err(err) => {
                    eprintln!("oxidefox config: {input}: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        "diff" => {
            let current = config::load(&file).config;
            let lines = config::changes(&config::Config::default(), &current);
            if lines.is_empty() {
                println!("every setting has its default value");
            }
            for line in lines {
                println!("{line}");
            }
            ExitCode::SUCCESS
        }
        "preset" => {
            let Some(name) = positional.get(1) else {
                println!("usage: oxidefox config preset <name>\n");
                for (name, about, _) in config::PRESETS {
                    println!("  {name:<9} {about}");
                }
                return ExitCode::SUCCESS;
            };
            let before = config::load(&file).config;
            let after = match config::apply_preset(&before, name) {
                Ok(after) => after,
                Err(err) => return usage_error(&format!("oxidefox config: {err}")),
            };
            // The previous settings are kept beside config.json.
            let saved = file.with_extension("before-preset.json");
            if file.exists() {
                if let Err(err) = fs::copy(&file, &saved) {
                    eprintln!("oxidefox config: {}: {err}", saved.display());
                    return ExitCode::FAILURE;
                }
            }
            match config::save(&file, &after) {
                Ok(()) => {
                    for line in config::changes(&before, &after) {
                        println!("  {line}");
                    }
                    println!(
                        "preset '{name}' applied to {} (restart OxideFox to apply){}",
                        file.display(),
                        if file.exists() && saved.exists() {
                            format!("; previous settings: {}", saved.display())
                        } else {
                            String::new()
                        }
                    );
                    ExitCode::SUCCESS
                }
                Err(err) => {
                    eprintln!("oxidefox config: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        "reset" => match config::save(&file, &config::Config::default()) {
            Ok(()) => {
                println!("defaults written to {}", file.display());
                ExitCode::SUCCESS
            }
            Err(err) => {
                eprintln!("oxidefox config: {err}");
                ExitCode::FAILURE
            }
        },
        other => usage_error(&format!(
            "unknown config action '{other}' (show, path, keys, get, set, diff, preset, export, import, reset)"
        )),
    }
}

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
fn other_data_folder(active: &Path, standard: &Path) -> Option<String> {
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
fn doctor_security(mut doc: Doctor) -> ExitCode {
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

struct Doctor {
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
fn hud_version(dir: &Path) -> Option<String> {
    let text = fs::read_to_string(dir.join("manifest.json")).ok()?;
    match Json::parse(&text).ok()?.get("version") {
        Some(Json::String(v)) => Some(v.clone()),
        _ => None,
    }
}

/// The version of an add-on installed in `profile` (Gecko's
/// `extensions.json`), e.g. uBlock Origin, which updates itself apart from
/// the engine.
fn addon_version(profile: &Path, id: &str) -> Option<String> {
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

/// Ask a yes/no question on the terminal (default: no).
fn ask_yes(question: &str) -> bool {
    use std::io::Write;
    print!("{question} [o/N / y/N] ");
    let _ = std::io::stdout().flush();
    let mut answer = String::new();
    if std::io::stdin().read_line(&mut answer).is_err() {
        return false;
    }
    matches!(
        answer.trim().to_lowercase().as_str(),
        "o" | "oui" | "y" | "yes"
    )
}

/// `oxidefox install [--desktop]`: copy this extracted release to the
/// per-user programs folder, with a Start-menu shortcut and an "Installed
/// apps" entry.
pub fn cmd_install(rest: &[String]) -> ExitCode {
    let (flags, _) = match parse_flags(rest, &["--desktop"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let Some(from) = env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(Path::to_path_buf))
    else {
        eprintln!("oxidefox install: cannot locate the executable");
        return ExitCode::FAILURE;
    };
    let to = flag(&flags, "--to")
        .map(PathBuf::from)
        .unwrap_or_else(|| oxidefox_cli::install::install_dir(&env_var));
    println!("installing OxideFox in {} …", to.display());
    let bytes = match oxidefox_cli::install::copy_release(&from, &to) {
        Ok(bytes) => bytes,
        Err(err) => {
            eprintln!("oxidefox install: {err}");
            return ExitCode::FAILURE;
        }
    };
    let exe = to.join(if cfg!(windows) {
        "OxideFox.exe"
    } else {
        "OxideFox"
    });
    let icon = to.join("gecko/browser/chrome/icons/default/default128.png");
    let icon = (!cfg!(windows) && icon.is_file()).then_some(icon);
    let mut places = vec![Place::Menu];
    if flag(&flags, "--desktop").is_some() {
        places.push(Place::Desktop);
    }
    for place in places {
        match shortcuts::create_for(place, &exe, icon.as_deref(), None) {
            Ok(path) => println!("  shortcut: {}", path.display()),
            Err(err) => eprintln!("  no shortcut: {err}"),
        }
    }
    if let Err(err) =
        oxidefox_cli::install::register(&to, oxidefox_cli::personalize::release_version())
    {
        eprintln!("  warning: {err}");
    }
    println!(
        "OxideFox is installed ({}). Your profile and settings stay where they were; you can delete the extracted folder.",
        backup::human_size(bytes)
    );
    if cfg!(windows) {
        println!(
            "Remove it from Settings > Apps > Installed apps, or with: oxidefox-cli uninstall"
        );
    }
    ExitCode::SUCCESS
}

/// `oxidefox uninstall [--delete-data] [--yes]`: remove the shortcuts, the
/// default-browser registration, the "Installed apps" entry and the program
/// folder (this one); the profiles are kept unless `--delete-data`.
pub fn cmd_uninstall(rest: &[String]) -> ExitCode {
    let (flags, positional) = match parse_flags(rest, &["--delete-data", "--yes"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    // `/S`: the silent switch deployment tools pass to uninstallers.
    let yes =
        flag(&flags, "--yes").is_some() || positional.iter().any(|a| a.eq_ignore_ascii_case("/S"));
    let Some(dir) = env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(Path::to_path_buf))
    else {
        eprintln!("oxidefox uninstall: cannot locate the executable");
        return ExitCode::FAILURE;
    };
    let data = launch::data_root(&env_var);
    if launch::profile_locked(&data.join("profile")) {
        eprintln!("oxidefox uninstall: close OxideFox first");
        return ExitCode::FAILURE;
    }
    if !yes
        && !ask_yes(&format!(
            "Désinstaller OxideFox de {} ? / Uninstall OxideFox from {}?",
            dir.display(),
            dir.display()
        ))
    {
        println!("nothing removed");
        return ExitCode::SUCCESS;
    }
    let delete_data = flag(&flags, "--delete-data").is_some()
        || (!yes
            && ask_yes(&format!(
                "Supprimer aussi vos profils, favoris et mots de passe ({}) ? / Also delete your profiles, bookmarks and passwords?",
                data.display()
            )));
    let users = launch::list_users(&env_var);
    for place in [Place::Menu, Place::Desktop] {
        let _ = shortcuts::remove_for(place, None);
        for user in &users {
            let _ = shortcuts::remove_for(place, Some(user));
        }
    }
    let _ = default_browser::unregister();
    oxidefox_cli::install::unregister();
    if delete_data {
        match fs::remove_dir_all(&data) {
            Ok(()) => println!("data deleted: {}", data.display()),
            Err(err) => eprintln!("  could not delete {}: {err}", data.display()),
        }
    } else {
        println!("your profiles are kept in {}", data.display());
    }
    if oxidefox_cli::install::is_release_folder(&dir) && !dir.starts_with(&data) {
        match oxidefox_cli::install::remove_program_folder(&dir) {
            Ok(()) => println!("OxideFox is uninstalled."),
            Err(err) => eprintln!("  remove {} by hand: {err}", dir.display()),
        }
    } else {
        println!(
            "shortcuts and registrations removed; delete {} by hand",
            dir.display()
        );
    }
    if !yes && cfg!(windows) {
        println!("Appuyez sur Entrée pour fermer / Press Enter to close.");
        let _ = std::io::stdin().read_line(&mut String::new());
    }
    ExitCode::SUCCESS
}

/// `oxidefox shortcuts [--desktop] [--remove]`
pub fn cmd_shortcuts(rest: &[String]) -> ExitCode {
    let (flags, _) = match parse_flags(rest, &["--desktop", "--remove"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let place = if flag(&flags, "--desktop").is_some() {
        Place::Desktop
    } else {
        Place::Menu
    };
    if flag(&flags, "--remove").is_some() {
        return match shortcuts::remove(place) {
            Ok(true) => {
                println!("shortcut removed");
                ExitCode::SUCCESS
            }
            Ok(false) => {
                println!("no shortcut to remove");
                ExitCode::SUCCESS
            }
            Err(err) => {
                eprintln!("oxidefox shortcuts: {err}");
                ExitCode::FAILURE
            }
        };
    }
    let Some(dir) = env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(Path::to_path_buf))
    else {
        return usage_error("cannot locate the executable");
    };
    let exe = dir.join(if cfg!(windows) {
        "OxideFox.exe"
    } else {
        "OxideFox"
    });
    if !exe.is_file() {
        eprintln!(
            "oxidefox shortcuts: {} not found (run this from the extracted OxideFox folder)",
            exe.display()
        );
        return ExitCode::FAILURE;
    }
    let icon = dir.join("gecko/browser/chrome/icons/default/default128.png");
    let icon = (!cfg!(windows) && icon.is_file()).then_some(icon);
    match shortcuts::create(place, &exe, icon.as_deref()) {
        Ok(path) => {
            println!("shortcut: {}", path.display());
            ExitCode::SUCCESS
        }
        Err(err) => {
            eprintln!("oxidefox shortcuts: {err}");
            ExitCode::FAILURE
        }
    }
}

/// `oxidefox import-firefox [--list] [--from <dir>]` — copy bookmarks,
/// history, passwords, cookies… from a Firefox profile. Both browsers must
/// be closed; the current OxideFox profile is backed up first.
pub fn cmd_import_firefox(rest: &[String]) -> ExitCode {
    use oxidefox_cli::firefox_import;
    let (flags, _) = match parse_flags(rest, &["--list"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let found = firefox_import::find_profiles(&env_var);
    if flag(&flags, "--list").is_some() {
        if found.is_empty() {
            println!("no Firefox profile found (use --from <profile folder>)");
        }
        for p in &found {
            let mark = if p.default { " (default)" } else { "" };
            println!("{}{mark}\n    {}", p.name, p.path.display());
        }
        return ExitCode::SUCCESS;
    }
    let from = match flag(&flags, "--from") {
        Some(dir) => PathBuf::from(dir),
        None => match found.first() {
            Some(p) => p.path.clone(),
            None => {
                eprintln!("oxidefox import-firefox: no Firefox profile found; pass --from <profile folder> (about:profiles in Firefox shows it)");
                return ExitCode::FAILURE;
            }
        },
    };
    let to = flag(&flags, "--profile")
        .map(PathBuf::from)
        .unwrap_or_else(|| launch::default_profile_dir(&env_var));
    if launch::profile_locked(&from) {
        eprintln!("oxidefox import-firefox: Firefox is running; close it first");
        return ExitCode::FAILURE;
    }
    if launch::profile_locked(&to) {
        eprintln!("oxidefox import-firefox: OxideFox is running; close it first");
        return ExitCode::FAILURE;
    }
    if backup::has_user_data(&to) {
        let dir = backup::backups_dir(&launch::data_dir(&env_var));
        match backup::create(&to, &dir, "before-import") {
            Ok(b) => println!("current profile saved: {}", b.name),
            Err(err) => {
                eprintln!(
                    "oxidefox import-firefox: could not back up the current profile first ({err})"
                );
                return ExitCode::FAILURE;
            }
        }
    }
    match firefox_import::import(&from, &to) {
        Ok(done) => {
            for (file, what) in &done.files {
                println!("  {file:<22} {what}");
            }
            println!(
                "imported {} file(s), {} from {}",
                done.files.len(),
                backup::human_size(done.bytes),
                from.display()
            );
            ExitCode::SUCCESS
        }
        Err(err) => {
            eprintln!("oxidefox import-firefox: {err}");
            ExitCode::FAILURE
        }
    }
}

/// Profile folders that only hold caches the engine rebuilds by itself.
pub const CACHE_DIRS: &[&str] = &[
    "cache2",
    "startupCache",
    "thumbnails",
    "jumpListCache",
    "shader-cache",
    "safebrowsing-updating",
    "OfflineCache",
];

/// Size in bytes of everything under `path` (0 when missing).
fn tree_size(path: &Path) -> u64 {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return 0;
    };
    if !meta.is_dir() {
        return meta.len();
    }
    fs::read_dir(path)
        .map(|entries| entries.flatten().map(|e| tree_size(&e.path())).sum())
        .unwrap_or(0)
}

/// `oxidefox memory [--json] [--watch]`: the memory of the running browser;
/// `--watch` measures again every two seconds until Ctrl+C.
pub fn cmd_memory(rest: &[String]) -> ExitCode {
    let (flags, _) = match parse_flags(rest, &["--json", "--watch"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let profile_dir = flag(&flags, "--profile")
        .map(PathBuf::from)
        .unwrap_or_else(|| launch::default_profile_dir(&env_var));
    let engine = launch::find_engine(flag(&flags, "--gecko").map(Path::new)).ok();
    let json = flag(&flags, "--json").is_some();
    let measure = || {
        oxidefox_cli::memory::browser_usage(&profile_dir, engine.as_ref().map(|e| e.path.as_path()))
    };
    if flag(&flags, "--watch").is_some() {
        loop {
            let usage = measure();
            let stamp = resilience::now_stamp();
            if json {
                let mut body = memory_json(usage.as_ref());
                body["time"] = Json::String(stamp);
                println!("{body}");
            } else {
                match &usage {
                    Some(u) => println!("{stamp}  {}", memory_text(u)),
                    None => println!("{stamp}  not running"),
                }
            }
            std::thread::sleep(std::time::Duration::from_secs(2));
        }
    }
    let usage = measure();
    if json {
        println!("{}", memory_json(usage.as_ref()));
        return ExitCode::SUCCESS;
    }
    match usage {
        Some(u) => {
            println!("{}", memory_text(&u));
            if u.measure == "working set" {
                println!("  (every process of this engine binary is counted, including another browser using it)");
            }
            ExitCode::SUCCESS
        }
        None => {
            println!("OxideFox is not running on {}", profile_dir.display());
            ExitCode::FAILURE
        }
    }
}

/// `oxidefox memory --json`: `{ running, processes, bytes, mb, measure }`
/// (`mb` rounded, for status bars such as yasb).
fn memory_json(usage: Option<&oxidefox_cli::memory::Usage>) -> Json {
    match usage {
        Some(u) => {
            let (tabs, largest) = u.content();
            Json::obj(vec![
                ("running", Json::Bool(true)),
                ("processes", Json::Number(u.processes as f64)),
                ("bytes", Json::Number(u.bytes as f64)),
                ("mb", Json::Number((u.bytes as f64 / 1_048_576.0).round())),
                ("measure", Json::String(u.measure.into())),
                ("contentProcesses", Json::Number(tabs as f64)),
                (
                    "largestContent",
                    largest.map_or(Json::Null, |p| Json::Number(p.bytes as f64)),
                ),
                (
                    "details",
                    Json::Array(
                        u.details
                            .iter()
                            .map(|p| {
                                Json::obj(vec![
                                    ("pid", Json::Number(f64::from(p.pid))),
                                    ("kind", Json::String(p.kind.clone())),
                                    ("bytes", Json::Number(p.bytes as f64)),
                                ])
                            })
                            .collect(),
                    ),
                ),
            ])
        }
        None => Json::obj(vec![("running", Json::Bool(false))]),
    }
}

fn memory_text(u: &oxidefox_cli::memory::Usage) -> String {
    let (tabs, largest) = u.content();
    let content = match largest {
        Some(p) if tabs > 0 => format!(
            "; {tabs} page process{}, the largest {}",
            if tabs == 1 { "" } else { "es" },
            backup::human_size(p.bytes)
        ),
        _ => String::new(),
    };
    format!(
        "{} in {} process{} ({}){content}",
        backup::human_size(u.bytes),
        u.processes,
        if u.processes == 1 { "" } else { "es" },
        u.measure
    )
}

/// `oxidefox cache [size | clear]` — how much the rebuildable caches of the
/// profile weigh, or delete them (the browser must be closed). Bookmarks,
/// passwords, cookies and history are never touched.
pub fn cmd_cache(rest: &[String]) -> ExitCode {
    let (flags, positional) = match parse_flags(rest, &["--json"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let profile_dir = flag(&flags, "--profile")
        .map(PathBuf::from)
        .unwrap_or_else(|| launch::default_profile_dir(&env_var));
    // Firefox keeps `cache2` under the local profile root on Windows only
    // for split profiles; OxideFox profiles are self-contained.
    let dirs: Vec<PathBuf> = CACHE_DIRS.iter().map(|d| profile_dir.join(d)).collect();
    let total: u64 = dirs.iter().map(|d| tree_size(d)).sum();
    match positional.first().map(String::as_str).unwrap_or("size") {
        "size" if flag(&flags, "--json").is_some() => {
            println!(
                "{}",
                Json::obj(vec![
                    ("profile", Json::String(profile_dir.display().to_string())),
                    ("bytes", Json::Number(total as f64)),
                ])
            );
            ExitCode::SUCCESS
        }
        "size" => {
            println!(
                "caches of {}: {}",
                profile_dir.display(),
                backup::human_size(total)
            );
            ExitCode::SUCCESS
        }
        "clear" => {
            if launch::profile_locked(&profile_dir) {
                eprintln!("oxidefox cache: OxideFox is running; close it first");
                return ExitCode::FAILURE;
            }
            let mut failed = Vec::new();
            for d in dirs.iter().filter(|d| d.exists()) {
                if let Err(err) = fs::remove_dir_all(d) {
                    failed.push(format!("{} ({err})", d.display()));
                }
            }
            if failed.is_empty() {
                println!("freed {}", backup::human_size(total));
                ExitCode::SUCCESS
            } else {
                eprintln!("oxidefox cache: could not delete {}", failed.join(", "));
                ExitCode::FAILURE
            }
        }
        other => usage_error(&format!(
            "unknown cache action '{other}' (expected size or clear)"
        )),
    }
}

/// `oxidefox profile-reset` — move the profile aside (kept as a backup) so
/// the next launch starts fresh. Refuses while the browser runs.
pub fn cmd_profile_reset(rest: &[String]) -> ExitCode {
    let (flags, _) = match parse_flags(rest, &[]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let dir = flag(&flags, "--profile")
        .map(PathBuf::from)
        .unwrap_or_else(|| launch::default_profile_dir(&env_var));
    if !dir.exists() {
        println!("nothing to reset: {} does not exist", dir.display());
        return ExitCode::SUCCESS;
    }
    if launch::profile_locked(&dir) {
        eprintln!("oxidefox profile-reset: OxideFox is running; close it first");
        return ExitCode::FAILURE;
    }
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let backup = dir.with_file_name(format!(
        "{}-backup-{stamp}",
        dir.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("profile")
    ));
    match fs::rename(&dir, &backup) {
        Ok(()) => {
            println!(
                "profile moved to {}\nthe next launch starts with a fresh profile",
                backup.display()
            );
            ExitCode::SUCCESS
        }
        Err(err) => {
            eprintln!("oxidefox profile-reset: {err}");
            ExitCode::FAILURE
        }
    }
}

/// `oxidefox default-browser [--status] [--remove]` — register OxideFox as a
/// browser for the current user and make it the default (on Windows the
/// user confirms in the Settings page that opens).
pub fn cmd_default_browser(rest: &[String]) -> ExitCode {
    let (flags, _) = match parse_flags(rest, &["--status", "--remove"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    if flag(&flags, "--status").is_some() {
        match default_browser::is_default() {
            Some(true) => println!("OxideFox is the default browser"),
            Some(false) => println!("another browser is the default"),
            None => println!("unknown on this system"),
        }
        return ExitCode::SUCCESS;
    }
    if flag(&flags, "--remove").is_some() {
        return match default_browser::unregister() {
            Ok(()) => {
                println!("OxideFox is no longer registered as a browser");
                ExitCode::SUCCESS
            }
            Err(err) => {
                eprintln!("oxidefox default-browser: {err}");
                ExitCode::FAILURE
            }
        };
    }
    let Some(dir) = env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(Path::to_path_buf))
    else {
        return usage_error("cannot locate the executable");
    };
    let exe = dir.join(if cfg!(windows) {
        "OxideFox.exe"
    } else {
        "OxideFox"
    });
    if !exe.is_file() {
        eprintln!(
            "oxidefox default-browser: {} not found (run this from the extracted OxideFox folder)",
            exe.display()
        );
        return ExitCode::FAILURE;
    }
    let icon = dir.join("gecko/browser/chrome/icons/default/default128.png");
    let icon = (!cfg!(windows) && icon.is_file()).then_some(icon);
    match default_browser::register(&exe, icon.as_deref()) {
        Ok(Registered::Default) => {
            println!("OxideFox is now the default browser");
            ExitCode::SUCCESS
        }
        Ok(Registered::ConfirmInSettings) => {
            println!("OxideFox is registered. In the Settings page that just opened, choose OxideFox for HTTP, HTTPS and .html.");
            ExitCode::SUCCESS
        }
        Err(err) => {
            eprintln!("oxidefox default-browser: {err}");
            ExitCode::FAILURE
        }
    }
}

/// `oxidefox backup [list | now | restore <name>] [--profile <dir>]` —
/// profile backups (bookmarks, history, passwords, cookies, session).
pub fn cmd_backup(rest: &[String]) -> ExitCode {
    let (flags, positional) = match parse_flags(rest, &["--json", "--full"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let profile_dir = flag(&flags, "--profile")
        .map(PathBuf::from)
        .unwrap_or_else(|| launch::default_profile_dir(&env_var));
    let dir = backup::backups_dir(&launch::data_dir(&env_var));
    let action = positional.first().map(String::as_str).unwrap_or("list");
    match action {
        "list" if flag(&flags, "--json").is_some() => {
            let all = backup::list(&dir);
            let items = all
                .iter()
                .map(|b| {
                    Json::obj(vec![
                        ("name", Json::String(b.name.clone())),
                        ("path", Json::String(b.path.display().to_string())),
                        ("taken", Json::Number(b.taken as f64)),
                        ("bytes", Json::Number(b.bytes as f64)),
                    ])
                })
                .collect();
            println!(
                "{}",
                Json::obj(vec![
                    ("folder", Json::String(dir.display().to_string())),
                    ("backups", Json::Array(items)),
                ])
            );
            ExitCode::SUCCESS
        }
        "list" => {
            let all = backup::list(&dir);
            if all.is_empty() {
                println!("no backup yet in {}", dir.display());
            }
            for b in &all {
                println!("{:<40} {:>9}", b.name, backup::human_size(b.bytes));
            }
            if !all.is_empty() {
                println!(
                    "{} backup(s), {} in {}",
                    all.len(),
                    backup::human_size(backup::total_size(&dir)),
                    dir.display()
                );
            }
            ExitCode::SUCCESS
        }
        "verify" => {
            let all = backup::list(&dir);
            let chosen: Vec<_> = match positional.get(1) {
                Some(name) => all.into_iter().filter(|b| &b.name == name).collect(),
                None => all,
            };
            if chosen.is_empty() {
                eprintln!("oxidefox backup: no such backup (see oxidefox backup list)");
                return ExitCode::FAILURE;
            }
            let mut damaged = 0;
            for b in chosen {
                match backup::verify(&b.path) {
                    Ok(0) => println!("{:<40} no checksums (made before 0.7)", b.name),
                    Ok(n) => println!("{:<40} ok ({n} files)", b.name),
                    Err(bad) => {
                        damaged += 1;
                        println!("{:<40} DAMAGED: {}", b.name, bad.join(", "));
                    }
                }
            }
            if damaged == 0 {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            }
        }
        "now" | "create" => {
            if launch::profile_locked(&profile_dir) {
                eprintln!("oxidefox backup: OxideFox is running; close it first so the databases are consistent");
                return ExitCode::FAILURE;
            }
            if !backup::has_user_data(&profile_dir) {
                println!("nothing to back up in {}", profile_dir.display());
                return ExitCode::SUCCESS;
            }
            match backup::create(&profile_dir, &dir, "manual") {
                Ok(b) => {
                    println!(
                        "backup: {} ({})",
                        b.path.display(),
                        backup::human_size(b.bytes)
                    );
                    ExitCode::SUCCESS
                }
                Err(err) => {
                    eprintln!("oxidefox backup: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        "restore" => {
            let Some(name) = positional.get(1) else {
                return usage_error("oxidefox backup restore <name> (see oxidefox backup list)");
            };
            let source = if Path::new(name).is_absolute() {
                PathBuf::from(name)
            } else {
                dir.join(name)
            };
            if launch::profile_locked(&profile_dir) {
                eprintln!("oxidefox backup: OxideFox is running; close it first");
                return ExitCode::FAILURE;
            }
            if let Err(bad) = backup::verify(&source) {
                eprintln!(
                    "oxidefox backup: {name} is damaged ({}); choose another one",
                    bad.join(", ")
                );
                return ExitCode::FAILURE;
            }
            // A safety copy of the current state first, so a restore can be undone.
            if backup::has_user_data(&profile_dir) {
                if let Err(err) = backup::create(&profile_dir, &dir, "before-restore") {
                    eprintln!("oxidefox backup: could not save the current profile first ({err})");
                    return ExitCode::FAILURE;
                }
            }
            match backup::restore(&source, &profile_dir) {
                Ok(bytes) => {
                    println!(
                        "restored {} into {} ({})",
                        source.display(),
                        profile_dir.display(),
                        backup::human_size(bytes)
                    );
                    ExitCode::SUCCESS
                }
                Err(err) => {
                    eprintln!("oxidefox backup: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        "bookmarks" => {
            let Some(name) = positional.get(1) else {
                return usage_error("oxidefox backup bookmarks <name> (see oxidefox backup list)");
            };
            let source = if Path::new(name).is_absolute() {
                PathBuf::from(name)
            } else {
                dir.join(name)
            };
            match backup::stage_bookmarks(&source, &profile_dir) {
                Ok(names) => {
                    println!(
                        "{} bookmark snapshot(s) of {name} added to the profile (newest: {}).",
                        names.len(),
                        names[0]
                    );
                    println!("In OxideFox: Bookmarks > Manage bookmarks (Ctrl+Shift+O) > Import and Backup > Restore, then pick that date. Only the bookmarks are replaced.");
                    ExitCode::SUCCESS
                }
                Err(err) => {
                    eprintln!("oxidefox backup: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        "export" if flag(&flags, "--full").is_some() => {
            if launch::profile_locked(&profile_dir) {
                eprintln!("oxidefox backup: OxideFox is running; close it first so the databases are consistent");
                return ExitCode::FAILURE;
            }
            let file = positional
                .get(1)
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("oxidefox-profile.tar.gz"));
            let settings = config::export_document(&config::load(&config_file(&flags)).config);
            match backup::export_full(&profile_dir, &file, Some(&settings)) {
                Ok(bytes) => {
                    println!(
                        "exported the whole profile to {} ({}, compressed, with the settings; caches left out)",
                        file.display(),
                        backup::human_size(bytes)
                    );
                    println!("On the other PC (OxideFox closed): oxidefox backup import {}", file.display());
                    ExitCode::SUCCESS
                }
                Err(err) => {
                    eprintln!("oxidefox backup: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        "export" => {
            let Some(name) = positional.get(1) else {
                return usage_error("oxidefox backup export <name|latest> [file] (see oxidefox backup list)");
            };
            let source = if name == "latest" {
                match backup::list(&dir).into_iter().next() {
                    Some(b) => b.path,
                    None => {
                        eprintln!("oxidefox backup: no backup yet; take one with `oxidefox backup now`");
                        return ExitCode::FAILURE;
                    }
                }
            } else if Path::new(name).is_absolute() {
                PathBuf::from(name)
            } else {
                dir.join(name)
            };
            let label = source
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            let file = positional
                .get(2)
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from(format!("{label}.oxidefox-backup.tar.gz")));
            // The settings travel too (without ports and shortcuts, which
            // belong to this PC); `config import` applies them on the other.
            let settings = config::export_document(&config::load(&config_file(&flags)).config);
            match backup::export(&source, &file, Some(&settings)) {
                Ok(bytes) => {
                    println!(
                        "exported {label} to {} ({}, compressed, with the settings)",
                        file.display(),
                        backup::human_size(bytes)
                    );
                    println!("On the other PC: oxidefox backup import {}", file.display());
                    ExitCode::SUCCESS
                }
                Err(err) => {
                    eprintln!("oxidefox backup: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        "import" => {
            let Some(file) = positional.get(1) else {
                return usage_error("oxidefox backup import <file>");
            };
            if matches!(backup::is_full_export(Path::new(file)), Ok(true)) {
                if launch::profile_locked(&profile_dir) {
                    eprintln!("oxidefox backup: OxideFox is running; close it first");
                    return ExitCode::FAILURE;
                }
                return match backup::import_full(Path::new(file), &profile_dir) {
                    Ok(aside) => {
                        println!("the profile of {file} is now in {}", profile_dir.display());
                        if let Some(aside) = aside {
                            println!("the previous profile is kept in {}", aside.display());
                        }
                        let settings = profile_dir
                            .parent()
                            .map(|p| p.join("oxidefox-settings.imported.json"))
                            .filter(|p| p.is_file());
                        if let Some(settings) = settings {
                            println!(
                                "Settings of the other PC, to apply if you want them: oxidefox config import {}",
                                settings.display()
                            );
                        }
                        ExitCode::SUCCESS
                    }
                    Err(err) => {
                        eprintln!("oxidefox backup: {err}");
                        ExitCode::FAILURE
                    }
                };
            }
            match backup::import(Path::new(file), &dir) {
                Ok(b) => {
                    println!(
                        "imported {} ({}), checksums verified",
                        b.name,
                        backup::human_size(b.bytes)
                    );
                    println!("Nothing was changed yet. Close OxideFox, then: oxidefox backup restore {}", b.name);
                    let settings = b.path.join(backup::EXPORT_SETTINGS);
                    if settings.is_file() {
                        println!(
                            "Settings of the other PC, to apply if you want them: oxidefox config import {}",
                            settings.display()
                        );
                    }
                    ExitCode::SUCCESS
                }
                Err(err) => {
                    eprintln!("oxidefox backup: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        other => usage_error(&format!(
            "unknown backup action '{other}' (list, now, verify, restore <name>, bookmarks <name>, export <name> [file], export --full [file], import <file>)"
        )),
    }
}

/// `oxidefox update [--check|--previous]` — look for a newer release; download, verify
/// and stage it; install it now when OxideFox is closed (otherwise at the
/// next start).
pub fn cmd_update(rest: &[String]) -> ExitCode {
    let (flags, _) = match parse_flags(rest, &["--check", "--previous"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let current = personalize::release_version();
    let data = launch::shared_dir(&launch::data_dir(&env_var));
    let managed = env::current_exe()
        .ok()
        .and_then(|exe| update::managed_by(&exe, env_var("FLATPAK_ID").is_some()));
    if let (Some(how), None) = (managed, flag(&flags, "--check")) {
        eprintln!("oxidefox update: this copy is updated by {how}");
        return ExitCode::FAILURE;
    }
    if flag(&flags, "--previous").is_some() {
        let release = match update::previous_release(current) {
            Ok(Some(release)) => release,
            Ok(None) => {
                eprintln!("oxidefox update: no release before {current} for this platform");
                return ExitCode::FAILURE;
            }
            Err(err) => {
                eprintln!("oxidefox update: {err}");
                return ExitCode::FAILURE;
            }
        };
        println!(
            "Going back to OxideFox {} (you have {current}); automatic updates skip {current} from now on",
            release.tag
        );
        update::skip(&data, current);
        update::record(&data, &format!("going back to {}", release.tag));
        return install_release("update", &release, &data);
    }
    if let Some(tag) = update::pending(&data) {
        println!("{tag} is already downloaded; it is installed at the next start");
    }
    let stable_only = config::load(&config::config_path(&launch::data_dir(&env_var)))
        .config
        .update_channel
        == "stable";
    let release = match update::check(current, stable_only) {
        Ok(Some(release)) => release,
        Ok(None) => {
            update::record(&data, "checked: up to date");
            println!("OxideFox {current} is up to date");
            return ExitCode::SUCCESS;
        }
        Err(err) => {
            update::record(&data, &format!("check failed: {err}"));
            eprintln!("oxidefox update: {err}");
            return ExitCode::FAILURE;
        }
    };
    println!(
        "OxideFox {} is available (you have {current}): {}",
        release.tag, release.page
    );
    if update::fixes_security(&release.notes) {
        println!("  This release fixes a security flaw: install it soon.");
    }
    let highlights = update::highlights(&release.notes, 6);
    if !highlights.is_empty() {
        println!("What's new:");
        for line in &highlights {
            println!("  • {line}");
        }
        println!("Release notes: {}", release.page);
    }
    if flag(&flags, "--check").is_some() {
        return ExitCode::SUCCESS;
    }
    install_release("update", &release, &data)
}

/// `oxidefox repair` — download this very version again, verify it and
/// install it over the release folder (a damaged or half-deleted folder,
/// a file an antivirus removed). Profiles and settings are not touched.
pub fn cmd_repair(rest: &[String]) -> ExitCode {
    if let Err(err) = parse_flags(rest, &[]) {
        return usage_error(&err);
    }
    let current = personalize::release_version();
    let data = launch::shared_dir(&launch::data_dir(&env_var));
    let release = match update::same_release(current) {
        Ok(Some(release)) => release,
        Ok(None) => {
            eprintln!("oxidefox repair: OxideFox {current} is not published as a release for this platform; download the newest one from https://github.com/Pineapple-Dev-s/oxidefox/releases");
            return ExitCode::FAILURE;
        }
        Err(err) => {
            eprintln!("oxidefox repair: {err}");
            return ExitCode::FAILURE;
        }
    };
    println!("Repairing OxideFox {current} from {}", release.page);
    install_release("repair", &release, &data)
}

/// Stage `release` (download and checksum) and install it over the release
/// folder this command runs from, or at the next start if OxideFox runs.
fn install_release(command: &str, release: &update::Release, data: &Path) -> ExitCode {
    let engine = match launch::find_engine(None) {
        Ok(engine) if engine.bundled => engine,
        _ => {
            eprintln!("oxidefox {command}: run this from the extracted OxideFox release folder");
            return ExitCode::FAILURE;
        }
    };
    let Some(install_dir) = engine.dir().and_then(Path::parent).map(Path::to_path_buf) else {
        return usage_error("cannot locate the release folder");
    };
    let mut log = |line: &str| println!("{line}");
    if let Err(err) = update::stage(release, data, Some(&install_dir), &mut log) {
        eprintln!("oxidefox {command}: {err}");
        return ExitCode::FAILURE;
    }
    if launch::profile_locked(&launch::default_profile_dir(&env_var)) {
        println!("OxideFox is running: the new files are installed when you restart it");
        return ExitCode::SUCCESS;
    }
    match update::apply(data, &install_dir) {
        Ok(Some(tag)) => {
            println!("OxideFox {tag} installed in {}", install_dir.display());
            ExitCode::SUCCESS
        }
        Ok(None) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("oxidefox {command}: {err}");
            ExitCode::FAILURE
        }
    }
}

/// The `OxideFox(.exe)` next to this executable, for shortcuts.
fn desktop_launcher() -> Result<(PathBuf, Option<PathBuf>), String> {
    let dir = env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(Path::to_path_buf))
        .ok_or("cannot locate the executable")?;
    let exe = dir.join(if cfg!(windows) {
        "OxideFox.exe"
    } else {
        "OxideFox"
    });
    if !exe.is_file() {
        return Err(format!(
            "{} not found (run this from the extracted OxideFox folder)",
            exe.display()
        ));
    }
    let icon = dir.join("gecko/browser/chrome/icons/default/default128.png");
    Ok((exe, (!cfg!(windows) && icon.is_file()).then_some(icon)))
}

/// `oxidefox users [list | new <name> [--desktop] | remove <name>
/// [--delete-data]]` — separate OxideFox profiles (Perso, Travail…), each
/// with its own settings, bookmarks, passwords, backups and shortcut.
pub fn cmd_users(rest: &[String]) -> ExitCode {
    let (flags, positional) = match parse_flags(rest, &["--desktop", "--delete-data", "--json"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let action = positional.first().map_or("list", String::as_str);
    let name = positional.get(1).map(String::as_str);
    let users = launch::list_users(&env_var);
    let current = launch::current_user(&env_var);
    match (action, name) {
        ("list", None) => {
            // The main profile's folder holds the others: count it without them.
            let root = launch::data_root(&env_var);
            let users_dir = launch::users_dir(&env_var);
            let mut rows = vec![(
                "default".to_string(),
                root.clone(),
                tree_size(&root)
                    .saturating_sub(tree_size(&users_dir))
                    .saturating_sub(tree_size(&root.join("removed-profiles"))),
                current.is_none(),
            )];
            for user in &users {
                let dir = users_dir.join(user);
                let size = tree_size(&dir);
                rows.push((
                    user.clone(),
                    dir,
                    size,
                    current.as_deref() == Some(user.as_str()),
                ));
            }
            if flag(&flags, "--json").is_some() {
                let items = rows
                    .iter()
                    .map(|(name, dir, bytes, me)| {
                        Json::obj(vec![
                            ("name", Json::String(name.clone())),
                            ("folder", Json::String(dir.display().to_string())),
                            ("bytes", Json::Number(*bytes as f64)),
                            ("current", Json::Bool(*me)),
                        ])
                    })
                    .collect();
                println!("{}", Json::Array(items));
                return ExitCode::SUCCESS;
            }
            for (name, dir, bytes, me) in &rows {
                println!(
                    "{} {name:<10} {:>9}  {}",
                    if *me { "*" } else { " " },
                    backup::human_size(*bytes),
                    dir.display()
                );
            }
            if users.is_empty() {
                println!("\nno other profile yet: oxidefox users new Travail");
            }
            ExitCode::SUCCESS
        }
        ("new", Some(name)) => {
            let launcher = desktop_launcher();
            let created = match users::create(
                &env_var,
                name,
                launcher
                    .as_ref()
                    .ok()
                    .map(|(exe, icon)| (exe.as_path(), icon.as_deref())),
                flag(&flags, "--desktop").is_some(),
            ) {
                Ok(created) => created,
                Err(err) => {
                    eprintln!("oxidefox users: {err}");
                    return ExitCode::FAILURE;
                }
            };
            println!("profile {name}: {}", created.dir.display());
            if let Some(preset) = flag(&flags, "--preset") {
                let file = config::config_path(&created.dir);
                let applied = config::apply_preset(&config::load(&file).config, preset)
                    .and_then(|c| config::save(&file, &c));
                match applied {
                    Ok(()) => println!("  preset: {preset}"),
                    Err(err) => eprintln!("  preset not applied: {err}"),
                }
            }
            println!(
                "  ports {} / {} (it can run next to the others)",
                created.daemon_port, created.rdp_port
            );
            for path in &created.shortcuts {
                println!("  shortcut: {}", path.display());
            }
            for err in &created.shortcut_errors {
                eprintln!("  no shortcut ({err})");
            }
            if let Err(err) = launcher {
                eprintln!("  no shortcut: {err}");
            }
            println!("  start it with: OxideFox --user {name}");
            ExitCode::SUCCESS
        }
        ("guest", None) => match desktop_launcher() {
            Ok((exe, _)) => match users::open_guest(&exe) {
                Ok(_) => {
                    println!("guest session started: it leaves nothing behind when its window closes");
                    ExitCode::SUCCESS
                }
                Err(err) => {
                    eprintln!("oxidefox users: {err}");
                    ExitCode::FAILURE
                }
            },
            Err(err) => {
                eprintln!("oxidefox users: {err}");
                ExitCode::FAILURE
            }
        },
        ("copy", Some(from)) => {
            let Some(to) = positional.get(2) else {
                return usage_error("usage: oxidefox users copy <from|default> <new name>");
            };
            let source = (!from.eq_ignore_ascii_case("default")).then_some(from);
            let launcher = desktop_launcher();
            match users::duplicate(
                &env_var,
                source,
                to,
                launcher
                    .as_ref()
                    .ok()
                    .map(|(exe, icon)| (exe.as_path(), icon.as_deref())),
            ) {
                Ok(created) => {
                    println!(
                        "profile {to}: a copy of {from} in {} (ports {} / {})",
                        created.dir.display(),
                        created.daemon_port,
                        created.rdp_port
                    );
                    ExitCode::SUCCESS
                }
                Err(err) => {
                    eprintln!("oxidefox users: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        ("remove", Some(name)) => {
            let Some(name) = users.iter().find(|u| u.eq_ignore_ascii_case(name)) else {
                eprintln!("oxidefox users: no profile named {name}");
                return ExitCode::FAILURE;
            };
            let kept = match users::remove(&env_var, name, current.as_deref()) {
                Ok(kept) => kept,
                Err(err) => {
                    eprintln!("oxidefox users: {err}");
                    return ExitCode::FAILURE;
                }
            };
            if flag(&flags, "--delete-data").is_none() {
                println!(
                    "profile {name} removed; its data is kept in {} (add --delete-data to erase it)",
                    kept.display()
                );
                return ExitCode::SUCCESS;
            }
            match fs::remove_dir_all(&kept) {
                Ok(()) => {
                    println!("profile {name} erased");
                    ExitCode::SUCCESS
                }
                Err(err) => {
                    eprintln!("oxidefox users: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        _ => usage_error(
            "usage: oxidefox users [list | new <name> [--desktop] [--preset <daily|dev|paranoid>] | copy <from> <name> | guest | remove <name> [--delete-data]]",
        ),
    }
}

/// The last `count` lines of `text`.
pub fn tail_lines(text: &str, count: usize) -> Vec<&str> {
    let lines: Vec<&str> = text.lines().collect();
    lines[lines.len().saturating_sub(count)..].to_vec()
}

/// `oxidefox logs [--lines <n>] [--path] [--audit] [--report] [--follow]`: print the
/// end of the browser's launch log (`launch.log` in the data folder), the
/// first thing to read when OxideFox does not start.
pub fn cmd_logs(rest: &[String]) -> ExitCode {
    let (flags, _) = match parse_flags(rest, &["--path", "--audit", "--report", "--follow"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    if flag(&flags, "--report").is_some() {
        print!("{}", crash_report());
        return ExitCode::SUCCESS;
    }
    let audit = flag(&flags, "--audit").is_some();
    let log = launch::data_dir(&env_var).join(if audit {
        oxidefox_cli::audit::FILE
    } else {
        "launch.log"
    });
    if flag(&flags, "--path").is_some() {
        println!("{}", log.display());
        return ExitCode::SUCCESS;
    }
    let count = match flag(&flags, "--lines").map(|n| n.parse::<usize>()) {
        None => 40,
        Some(Ok(n)) => n,
        Some(Err(_)) => return usage_error("--lines needs a number"),
    };
    if audit {
        let lines = oxidefox_cli::audit::read(&launch::data_dir(&env_var), count);
        println!("== {} ==", log.display());
        if lines.is_empty() {
            println!("no sensitive call recorded yet");
        }
        for line in lines {
            println!("{line}");
        }
        return ExitCode::SUCCESS;
    }
    let follow = flag(&flags, "--follow").is_some();
    match fs::read(&log) {
        Ok(bytes) => {
            let text = String::from_utf8_lossy(&bytes);
            println!("== {} ==", log.display());
            for line in tail_lines(&text, count) {
                println!("{line}");
            }
            if follow {
                // Until Ctrl+C: what the launcher adds, twice a second.
                let mut offset = bytes.len() as u64;
                loop {
                    std::thread::sleep(std::time::Duration::from_millis(500));
                    match follow_step(&log, offset) {
                        Ok((text, next)) => {
                            print!("{text}");
                            let _ = std::io::Write::flush(&mut std::io::stdout());
                            offset = next;
                        }
                        // Gone for a moment (rotated, being rewritten).
                        Err(_) => offset = 0,
                    }
                }
            }
            ExitCode::SUCCESS
        }
        Err(_) => {
            println!(
                "no launch log yet at {} (OxideFox has not been started by OxideFox.exe on this account)",
                log.display()
            );
            ExitCode::SUCCESS
        }
    }
}

/// One step of `logs --follow`: the text added to `path` since `offset`
/// and the new offset. A file shorter than `offset` was rotated or
/// rewritten: it is read again from the start.
pub fn follow_step(path: &Path, offset: u64) -> std::io::Result<(String, u64)> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = fs::File::open(path)?;
    let len = file.metadata()?.len();
    let from = if len < offset { 0 } else { offset };
    if len == from {
        return Ok((String::new(), from));
    }
    file.seek(SeekFrom::Start(from))?;
    let mut bytes = Vec::new();
    file.take(len - from).read_to_end(&mut bytes)?;
    Ok((String::from_utf8_lossy(&bytes).into_owned(), len))
}

/// A report to paste in a bug report after a crash: versions, the start-up
/// crash counter and the end of the launch log, with the home folder,
/// account name, e-mail addresses, URL paths and secrets taken out
/// ([`resilience::redact_line`]). Nothing is sent anywhere.
fn crash_report() -> String {
    let data = launch::data_dir(&env_var);
    let home = env_var("USERPROFILE")
        .or_else(|| env_var("HOME"))
        .unwrap_or_default();
    let user = env_var("USERNAME")
        .or_else(|| env_var("USER"))
        .unwrap_or_default();
    let engine = launch::find_engine(None)
        .ok()
        .and_then(|engine| {
            engine
                .dir()
                .and_then(|d| fs::read_to_string(d.join("application.ini")).ok())
        })
        .and_then(|ini| {
            ini.lines()
                .find_map(|l| l.strip_prefix("Version=").map(str::to_string))
        })
        .unwrap_or_else(|| "not found".into());
    let hud = profile::default_extension_dir()
        .and_then(|dir| hud_version(&dir))
        .unwrap_or_else(|| "not found".into());
    let guard = CrashGuard::new(&data);
    let mut out = String::new();
    out.push_str("### OxideFox report\n\n");
    out.push_str(&format!(
        "- OxideFox {} (launcher {}, {}-{})\n",
        personalize::release_version(),
        env!("CARGO_PKG_VERSION"),
        env::consts::OS,
        env::consts::ARCH
    ));
    out.push_str(&format!("- engine: Gecko {engine}; HUD: {hud}\n"));
    out.push_str(&format!(
        "- start-up crashes in a row: {}{}\n",
        guard.failures(),
        if guard.safe_mode() {
            " (the next start uses safe mode)"
        } else {
            ""
        }
    ));
    out.push_str("\nEnd of launch.log (home folder, account name, e-mail addresses, page addresses and secrets removed):\n\n```\n");
    match fs::read(data.join("launch.log")) {
        Ok(bytes) => {
            let text = String::from_utf8_lossy(&bytes);
            for line in tail_lines(&text, 60) {
                out.push_str(&resilience::redact_line(line, &home, &user));
                out.push('\n');
            }
        }
        Err(_) => out.push_str("(no launch log yet)\n"),
    }
    out.push_str("```\n\nRead it before you paste it: https://github.com/Pineapple-Dev-s/oxidefox/issues/new?template=bug_report.yml\n");
    out
}

/// `oxidefox open <url>...`: open pages in OxideFox, in the running window
/// when it is already open (same as `launch -- <url>`).
pub fn cmd_open(rest: &[String]) -> ExitCode {
    if rest.is_empty() || rest.iter().any(|a| a.starts_with('-')) {
        return usage_error("open needs one or more URLs (or file paths)");
    }
    let mut args = vec!["--".to_string()];
    args.extend(rest.iter().cloned());
    cmd_launch(&args)
}

/// `oxidefox search <words…> [@alias]`: open a search in OxideFox from a
/// terminal, with the configured engine or an `@` keyword engine.
pub fn cmd_search(rest: &[String]) -> ExitCode {
    let (flags, words) = match parse_flags(rest, &["--print", "--tabs"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    if words.is_empty() {
        return usage_error("usage: oxidefox search <words…> [@alias | !all [--tabs]] [--print]");
    }
    let loaded = config::load(&config_file(&flags));
    let engine = config::search_engine(&loaded.config);
    // `!all`: the OxideFox Search page (one merged list); with `--tabs`,
    // the engine and the `federated_search` shortcuts in separate tabs.
    let shortcuts = config::federated_shortcuts(&loaded.config);
    let page = if flag(&flags, "--tabs").is_some() {
        None
    } else {
        personalize::search_page_address(&words, &engine.url).map(|a| vec![a])
    };
    let addresses = page
        .or_else(|| personalize::federated_addresses(&words, &engine.url, &shortcuts))
        .unwrap_or_else(|| vec![personalize::search_address(&words, &engine.url)]);
    if flag(&flags, "--print").is_some() {
        for address in &addresses {
            println!("{address}");
        }
        return ExitCode::SUCCESS;
    }
    cmd_open(&addresses)
}

/// Where the Docker engine listens, when it does: `DOCKER_HOST`, or the
/// default named pipe (Windows) or socket (elsewhere). Only checks that the
/// endpoint exists; nothing is sent to it.
fn docker_endpoint(env_var: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    if let Some(host) = env_var("DOCKER_HOST").filter(|h| !h.trim().is_empty()) {
        return Some(host);
    }
    let candidates: &[&str] = if cfg!(windows) {
        &[
            r"\\.\pipe\docker_engine",
            r"\\.\pipe\dockerDesktopLinuxEngine",
        ]
    } else {
        &["/var/run/docker.sock", "/run/docker.sock"]
    };
    candidates
        .iter()
        .find(|p| Path::new(p).exists())
        .map(|p| (*p).to_string())
        .or_else(|| {
            let home = env_var("HOME")?;
            let user = Path::new(&home).join(".docker/run/docker.sock");
            user.exists().then(|| user.display().to_string())
        })
}

/// `oxidefox agent-log [--limit N] [--json] [--clear]` — what AI agents did
/// through OxideFox (the local `agent-log.jsonl`), newest first.
pub fn cmd_agent_log(rest: &[String]) -> ExitCode {
    use oxidefox_cli::agent_log;
    let (flags, positional) = match parse_flags(rest, &["--json", "--clear"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    if !positional.is_empty() {
        return usage_error("usage: oxidefox agent-log [--limit N] [--json] [--clear]");
    }
    let file = config_file(&flags);
    let dir = file.parent().map(Path::to_path_buf).unwrap_or_default();
    if flag(&flags, "--clear").is_some() {
        let removed = agent_log::clear(&dir);
        println!("Agent log cleared ({removed} entries removed).");
        return ExitCode::SUCCESS;
    }
    let limit = match flag(&flags, "--limit").map(|v| v.parse::<usize>()) {
        None => agent_log::DEFAULT_LIMIT,
        Some(Ok(n)) if n > 0 => n,
        Some(_) => return usage_error("--limit takes a positive number"),
    };
    let entries = agent_log::read(&dir, limit);
    if flag(&flags, "--json").is_some() {
        println!("{}", Json::Array(entries));
        return ExitCode::SUCCESS;
    }
    if entries.is_empty() {
        println!(
            "No agent action recorded ({}).",
            dir.join(agent_log::FILE).display()
        );
        return ExitCode::SUCCESS;
    }
    for entry in &entries {
        println!("{}", agent_log::line(entry));
    }
    ExitCode::SUCCESS
}

/// `oxidefox tor --install`: the official Tor Browser through winget on
/// Windows (the user sees winget's own output and prompts); elsewhere, the
/// usual ways to install it.
fn tor_install() -> ExitCode {
    use oxidefox_cli::tor;
    if let Some(path) = tor::find() {
        println!("Tor Browser is already installed: {}", path.display());
        return ExitCode::SUCCESS;
    }
    if !cfg!(windows) {
        println!("Install the official Tor Browser with one of:");
        for hint in tor::INSTALL_HINTS {
            println!("  {hint}");
        }
        println!("  or download it from {}", tor::TOR_DOWNLOAD);
        return ExitCode::from(1);
    }
    println!("Installing the official Tor Browser with winget (TorProject.TorBrowser)…");
    let status = std::process::Command::new("winget")
        .args([
            "install",
            "--id",
            "TorProject.TorBrowser",
            "--exact",
            "--source",
            "winget",
        ])
        .status();
    match status {
        Ok(s) if s.success() => {
            match tor::find() {
                Some(path) => println!("Tor Browser installed: {}", path.display()),
                None => println!(
                    "winget finished, but Tor Browser was not found in the usual places; set {} to its executable",
                    tor::TOR_ENV
                ),
            }
            ExitCode::SUCCESS
        }
        Ok(s) => {
            eprintln!(
                "winget failed ({s}); download it from {}",
                tor::TOR_DOWNLOAD
            );
            ExitCode::from(1)
        }
        Err(err) => {
            eprintln!(
                "winget is not available ({err}); download Tor Browser from {}",
                tor::TOR_DOWNLOAD
            );
            ExitCode::from(1)
        }
    }
}

/// `oxidefox tor [<url>] [--status [--json]] [--install]`: hand a page (a
/// `.onion` site, or any page to visit anonymously) to the official Tor
/// Browser, say where it is, or install it.
pub fn cmd_tor(rest: &[String]) -> ExitCode {
    use oxidefox_cli::tor;
    const USAGE: &str = "usage: oxidefox tor [<url>] [--status [--json]] [--install]";
    let has = |name: &str| rest.iter().any(|a| a == name);
    let status = has("--status");
    let urls: Vec<&String> = rest.iter().filter(|a| !a.starts_with("--")).collect();
    let known = ["--status", "--json", "--install"];
    if urls.len() > 1
        || rest
            .iter()
            .any(|a| a.starts_with("--") && !known.contains(&a.as_str()))
    {
        return usage_error(USAGE);
    }
    if has("--json") && !status {
        return usage_error(USAGE);
    }
    if has("--install") {
        return tor_install();
    }
    if status && has("--json") {
        let found = tor::find();
        println!(
            "{}",
            Json::obj(vec![
                ("found", Json::Bool(found.is_some())),
                (
                    "path",
                    found.map_or(Json::Null, |p| Json::String(p.display().to_string())),
                ),
                ("download", Json::String(tor::TOR_DOWNLOAD.into())),
                (
                    "install",
                    Json::Array(
                        tor::INSTALL_HINTS
                            .iter()
                            .map(|h| Json::String((*h).into()))
                            .collect()
                    ),
                ),
            ])
        );
        return ExitCode::SUCCESS;
    }
    if status {
        return match tor::find() {
            Some(path) => {
                println!("Tor Browser: {}", path.display());
                ExitCode::SUCCESS
            }
            None => {
                println!("Tor Browser: not found");
                println!("  official download: {}", tor::TOR_DOWNLOAD);
                for hint in tor::INSTALL_HINTS {
                    println!("  or: {hint}");
                }
                println!("  elsewhere: set {} to its executable", tor::TOR_ENV);
                ExitCode::from(1)
            }
        };
    }
    match tor::launch(urls.first().map(|u| u.as_str())) {
        Ok(path) => {
            println!("Tor Browser started: {}", path.display());
            ExitCode::SUCCESS
        }
        Err(err) => {
            eprintln!("{err}");
            if tor::find().is_none() {
                for hint in &tor::INSTALL_HINTS[1..] {
                    eprintln!("  or: {hint}");
                }
            }
            ExitCode::from(1)
        }
    }
}

/// Why the data folder cannot hold OxideFox's profile, if it cannot: it
/// must exist (or be creatable) and accept a new file.
pub fn data_folder_problem(dir: &Path) -> Option<String> {
    if let Err(err) = fs::create_dir_all(dir) {
        return Some(format!("cannot create it ({err})"));
    }
    let probe = dir.join(format!(".oxidefox-write-test-{}", std::process::id()));
    match fs::write(&probe, b"ok") {
        Ok(()) => {
            let _ = fs::remove_file(&probe);
            None
        }
        Err(err) => Some(format!(
            "not writable ({err}); check its permissions or your antivirus"
        )),
    }
}

/// Install-folder pitfalls on Windows: very long paths (the engine nests
/// folders several levels deep, and some Windows tools still stop at 260
/// characters), OneDrive-synchronised folders (files on demand break the
/// engine), and the temporary folder Explorer uses for zip contents.
pub fn install_path_warnings(path: &str) -> Vec<String> {
    let mut out = Vec::new();
    let lower = path.to_ascii_lowercase();
    if path.chars().count() > 150 {
        out.push(format!(
            "the folder path is {} characters long; move OxideFox to a shorter one (for example C:\\OxideFox)",
            path.chars().count()
        ));
    }
    if lower.contains("onedrive") {
        out.push("the folder is synchronised by OneDrive; move OxideFox out of it".into());
    }
    if lower.contains("\\temp\\") && lower.contains(".zip") {
        out.push("OxideFox runs from inside a .zip; extract the whole archive first".into());
    }
    out
}

/// `oxidefox version`: the launcher, engine and HUD versions and the
/// folders in use (what a bug report needs).
pub fn cmd_version(rest: &[String]) -> ExitCode {
    let (flags, _) = match parse_flags(rest, &["--json"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let engine = launch::find_engine(None).ok().map(|engine| {
        let version = engine
            .dir()
            .and_then(|d| fs::read_to_string(d.join("application.ini")).ok())
            .and_then(|ini| {
                ini.lines()
                    .find_map(|l| l.strip_prefix("Version=").map(str::to_string))
            })
            .unwrap_or_else(|| "unknown".into());
        (version, engine.path)
    });
    let hud = profile::default_extension_dir()
        .map(|dir| (hud_version(&dir).unwrap_or_else(|| "unknown".into()), dir));
    let data = launch::data_dir(&env_var);
    let ublock = addon_version(
        &launch::default_profile_dir(&env_var),
        personalize::UBLOCK_ID,
    );
    let lite = addon_version(&launch::default_profile_dir(&env_var), personalize::UBOL_ID);
    if flag(&flags, "--json").is_some() {
        let pair = |p: &Option<(String, PathBuf)>| match p {
            Some((version, path)) => Json::obj(vec![
                ("version", Json::String(version.clone())),
                ("path", Json::String(path.display().to_string())),
            ]),
            None => Json::Null,
        };
        println!(
            "{}",
            Json::obj(vec![
                (
                    "release",
                    Json::String(personalize::release_version().into())
                ),
                ("launcher", Json::String(env!("CARGO_PKG_VERSION").into())),
                (
                    "platform",
                    Json::String(format!("{}-{}", env::consts::OS, env::consts::ARCH))
                ),
                ("engine", pair(&engine)),
                ("hud", pair(&hud)),
                ("ublock", ublock.clone().map_or(Json::Null, Json::String)),
                ("ublock_lite", lite.clone().map_or(Json::Null, Json::String)),
                ("data", Json::String(data.display().to_string())),
            ])
        );
        return ExitCode::SUCCESS;
    }
    println!("OxideFox {}", personalize::release_version());
    println!(
        "launcher  {} ({}-{})",
        env!("CARGO_PKG_VERSION"),
        env::consts::OS,
        env::consts::ARCH
    );
    match engine {
        Some((version, path)) => println!("engine    Gecko {version} — {}", path.display()),
        None => println!("engine    not found (run `oxidefox doctor`)"),
    }
    match hud {
        Some((version, dir)) => println!("hud       {version} — {}", dir.display()),
        None => println!("hud       not found"),
    }
    match (ublock, lite) {
        (Some(version), _) => println!("ublock    uBlock Origin {version} (updates itself)"),
        (None, Some(version)) => {
            println!("ublock    uBlock Origin Lite {version} (updates itself)")
        }
        (None, None) => println!("ublock    not installed in this profile yet"),
    }
    println!("data      {}", data.display());
    ExitCode::SUCCESS
}

/// `oxidefox dev [<folder>] [--json]`: the developer context in one look —
/// local development servers answering on the usual ports, running Docker
/// containers with their published ports, and the Git state of `<folder>`
/// (the current folder by default). Read-only; each tool is bounded to 3 s.
pub fn cmd_dev(rest: &[String]) -> ExitCode {
    use oxidefox_cli::dev;
    const USAGE: &str = "usage: oxidefox dev [<folder>] [--json]";
    let json = rest.iter().any(|a| a == "--json");
    let folders: Vec<&String> = rest.iter().filter(|a| !a.starts_with("--")).collect();
    if folders.len() > 1 || rest.iter().any(|a| a.starts_with("--") && a != "--json") {
        return usage_error(USAGE);
    }
    let folder = match folders.first() {
        Some(f) => PathBuf::from(f.as_str()),
        None => std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")),
    };
    let folder = std::fs::canonicalize(&folder).unwrap_or(folder);
    let folder = PathBuf::from(
        folder
            .display()
            .to_string()
            .trim_start_matches(r"\\?\")
            .to_string(),
    );
    let docker = dev::docker_containers();
    let published: Vec<u16> = docker
        .as_ref()
        .map(|list| {
            list.iter()
                .flat_map(|c| c.ports.iter().map(|p| p.host))
                .collect()
        })
        .unwrap_or_default();
    let servers = dev::local_servers(&published, std::time::Duration::from_millis(300));
    let git = dev::git_status(&folder);
    if json {
        println!(
            "{}",
            Json::obj(vec![
                (
                    "servers",
                    Json::Array(
                        servers
                            .iter()
                            .map(|p| Json::Number(f64::from(*p)))
                            .collect()
                    ),
                ),
                ("docker", dev::containers_json(&docker)),
                ("git", dev::git_json(&folder, &git)),
            ])
        );
        return ExitCode::SUCCESS;
    }
    println!("Local servers (127.0.0.1)");
    if servers.is_empty() {
        println!("  none on the usual ports");
    }
    for port in &servers {
        let owner = docker.as_ref().ok().and_then(|list| {
            list.iter()
                .find(|c| c.ports.iter().any(|p| p.host == *port))
                .map(|c| c.name.clone())
        });
        match owner {
            Some(name) => println!("  http://localhost:{port}  (Docker: {name})"),
            None => println!("  http://localhost:{port}"),
        }
    }
    println!("Docker");
    match &docker {
        Err(message) => println!("  {message}"),
        Ok(list) if list.is_empty() => println!("  no running container"),
        Ok(list) => {
            for c in list {
                let ports: Vec<String> = c
                    .ports
                    .iter()
                    .map(|p| format!("{}→{}/{}", p.host, p.container, p.proto))
                    .collect();
                println!(
                    "  {}  {}  {}{}",
                    c.name,
                    c.image,
                    c.status,
                    if ports.is_empty() {
                        String::new()
                    } else {
                        format!("  [{}]", ports.join(", "))
                    }
                );
            }
        }
    }
    println!("Git ({})", folder.display());
    match &git {
        Err(message) => println!("  {message}"),
        Ok(s) => {
            let sync = match (&s.upstream, s.ahead, s.behind) {
                (None, _, _) => "no upstream".to_string(),
                (Some(up), 0, 0) => format!("up to date with {up}"),
                (Some(up), a, b) => format!("{a} ahead, {b} behind {up}"),
            };
            println!("  branch {} ({sync})", s.branch);
            println!(
                "  {} changed, {} untracked, {} in conflict",
                s.changed, s.untracked, s.conflicts
            );
            for (xy, path) in s.files.iter().take(10) {
                println!("    {xy} {path}");
            }
            if s.files.len() > 10 {
                println!(
                    "    … and more (oxidefox dev --json lists {} files)",
                    s.files.len()
                );
            }
        }
    }
    ExitCode::SUCCESS
}

/// `oxidefox ai [status | key | forget | ask <words…>] [--json]` — the AI
/// assistant from a terminal: show the provider, store the API key (read
/// from standard input, encrypted), delete it, or ask a question. Typing
/// `ai ask` is the user's go-ahead to use the key for that one request.
pub fn cmd_ai(rest: &[String]) -> ExitCode {
    use oxidefox_cli::{agent_log, ai};
    use std::io::{BufRead, IsTerminal};
    let (flags, positional) = match parse_flags(rest, &["--json"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let file = config_file(&flags);
    let dir = file.parent().map(Path::to_path_buf).unwrap_or_default();
    let c = config::load(&file).config;
    let sub = positional.first().map(String::as_str).unwrap_or("status");
    match sub {
        "status" if positional.len() <= 1 => {
            let stored = ai::has_key(&dir);
            if flag(&flags, "--json").is_some() {
                println!(
                    "{}",
                    Json::obj(vec![
                        ("endpoint", Json::String(c.ai_endpoint.clone())),
                        ("model", Json::String(c.ai_model.clone())),
                        ("local", Json::Bool(ai::is_local(&c.ai_endpoint))),
                        ("keyStored", Json::Bool(stored)),
                        ("protection", Json::String(ai::protection().into())),
                    ])
                );
                return ExitCode::SUCCESS;
            }
            if c.ai_endpoint.is_empty() {
                println!(
                    "AI assistant: no provider yet. Pick one in the HUD sidebar (Assistant), or:"
                );
                println!("  oxidefox config set ai_endpoint https://openrouter.ai/api/v1");
                println!("  oxidefox config set ai_model <model name>");
            } else {
                println!(
                    "AI assistant: {} · model {}",
                    c.ai_endpoint,
                    if c.ai_model.is_empty() {
                        "(not set)"
                    } else {
                        &c.ai_model
                    }
                );
            }
            let how = if cfg!(windows) {
                "encrypted for this Windows account (DPAPI)"
            } else {
                "readable by your user only"
            };
            if stored {
                println!(
                    "API key: stored, {how} ({}).",
                    dir.join(ai::KEY_FILE).display()
                );
            } else if ai::is_local(&c.ai_endpoint) {
                println!("API key: none (a local model needs none).");
            } else {
                println!("API key: none. Save one with: oxidefox ai key   (it is read from standard input)");
            }
            ExitCode::SUCCESS
        }
        "key" if positional.len() == 1 => {
            let stdin = std::io::stdin();
            if stdin.is_terminal() {
                eprintln!(
                    "Paste the API key, then press Enter (it is not shown in any command line):"
                );
            }
            let mut line = String::new();
            if stdin.lock().read_line(&mut line).is_err() {
                eprintln!("error: could not read the key");
                return ExitCode::FAILURE;
            }
            match ai::save_key(&dir, &line) {
                Ok(()) => {
                    println!(
                        "API key saved ({}). OxideFox asks before it is used in a browser session.",
                        if cfg!(windows) {
                            "encrypted with DPAPI"
                        } else {
                            "readable by your user only"
                        }
                    );
                    ExitCode::SUCCESS
                }
                Err(err) => {
                    eprintln!("error: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        "forget" if positional.len() == 1 => {
            if ai::forget_key(&dir) {
                println!("API key deleted.");
            } else {
                println!("No API key was stored.");
            }
            ExitCode::SUCCESS
        }
        "ask" if positional.len() > 1 => {
            let question = positional[1..].join(" ");
            let key = ai::load_key(&dir);
            if ai::has_key(&dir) && key.is_none() {
                eprintln!("error: the stored API key cannot be read on this PC or account; run `oxidefox ai key` again");
                return ExitCode::FAILURE;
            }
            let messages = vec![
                (
                    "system".to_string(),
                    "You are the OxideFox assistant in a terminal. Answer briefly, in the user's language.".to_string(),
                ),
                ("user".to_string(), question.clone()),
            ];
            let result = ai::chat(&c.ai_endpoint, &c.ai_model, key.as_deref(), &messages);
            let entry = Json::obj(vec![
                ("action", Json::String("ai.chat".into())),
                ("target", Json::String(ai::host(&c.ai_endpoint))),
                (
                    "status",
                    Json::String(if result.is_ok() { "sent" } else { "failed" }.into()),
                ),
                (
                    "reason",
                    Json::String(format!(
                        "{} characters, model {} (CLI)",
                        question.chars().count(),
                        c.ai_model
                    )),
                ),
                ("agent", Json::String("assistant".into())),
            ]);
            let _ = agent_log::append(&dir, &entry, agent_log::now_ms());
            match result {
                Ok(reply) if flag(&flags, "--json").is_some() => {
                    println!("{}", reply.to_json());
                    ExitCode::SUCCESS
                }
                Ok(reply) => {
                    println!("{}", reply.text.trim());
                    ExitCode::SUCCESS
                }
                Err(err) => {
                    eprintln!("error: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        _ => usage_error("usage: oxidefox ai [status | key | forget | ask <words…>] [--json]"),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_ublock_version_is_read_from_the_profile() {
        use super::addon_version;
        use std::fs;
        let dir = std::env::temp_dir().join(format!("oxidefox-addons-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        assert_eq!(
            addon_version(&dir, "uBlock0@raymondhill.net"),
            None,
            "no profile yet"
        );
        fs::write(
            dir.join("extensions.json"),
            r#"{"schemaVersion":36,"addons":[{"id":"oxidefox@oxidefox.dev","version":"0.11.0"},{"id":"uBlock0@raymondhill.net","version":"1.77.4"}]}"#,
        )
        .unwrap();
        assert_eq!(
            addon_version(&dir, "uBlock0@raymondhill.net").as_deref(),
            Some("1.77.4")
        );
        assert_eq!(addon_version(&dir, "other@x"), None);
        fs::write(dir.join("extensions.json"), "not json").unwrap();
        assert_eq!(addon_version(&dir, "uBlock0@raymondhill.net"), None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn logs_follow_prints_only_what_was_added_and_survives_a_rotation() {
        use super::follow_step;
        use std::fs;
        let dir = std::env::temp_dir().join(format!("oxidefox-follow-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let log = dir.join("launch.log");
        fs::write(&log, "one\n").unwrap();
        let (text, at) = follow_step(&log, 4).unwrap();
        assert_eq!((text.as_str(), at), ("", 4), "nothing new");
        fs::write(&log, "one\ntwo\n").unwrap();
        let (text, at) = follow_step(&log, at).unwrap();
        assert_eq!((text.as_str(), at), ("two\n", 8));
        // Rotated: a shorter file is read from its start.
        fs::write(&log, "new\n").unwrap();
        let (text, at) = follow_step(&log, at).unwrap();
        assert_eq!((text.as_str(), at), ("new\n", 4));
        fs::remove_file(&log).unwrap();
        assert!(
            follow_step(&log, at).is_err(),
            "gone: the caller starts again at 0"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_second_data_folder_is_pointed_out() {
        use std::fs;
        let root = std::env::temp_dir().join(format!("oxf-two-homes-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let (active, standard) = (root.join("usb/data"), root.join("local/OxideFox"));
        assert_eq!(super::other_data_folder(&standard, &standard), None);
        assert_eq!(
            super::other_data_folder(&active, &standard),
            None,
            "no data there"
        );
        fs::create_dir_all(standard.join("profile")).unwrap();
        fs::write(standard.join("profile/places.sqlite"), "x").unwrap();
        let note = super::other_data_folder(&active, &standard).unwrap();
        assert!(note.contains("earlier install"));
        let _ = fs::remove_dir_all(&root);
    }

    use super::{data_folder_problem, install_path_warnings, tail_lines};

    #[test]
    fn free_space_is_read_from_df_and_dir_in_any_language() {
        use oxidefox_cli::resilience::{parse_df_free, parse_dir_free};
        let df = "Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 1000 400 600 40% /\n";
        assert_eq!(parse_df_free(df), Some(600 * 1024));
        let en = " Volume in drive C has no label.\r\n               3 File(s)          1234 bytes\r\n               2 Dir(s)  52428800000 bytes free\r\n";
        assert_eq!(parse_dir_free(en), Some(52_428_800_000));
        let fr = "               2 Rép(s)  1073741824 octets libres\r\n\r\n";
        assert_eq!(parse_dir_free(fr), Some(1_073_741_824));
        assert_eq!(parse_df_free("garbage"), None);
    }

    #[test]
    fn install_path_pitfalls_are_named() {
        assert!(install_path_warnings("C:\\OxideFox").is_empty());
        let onedrive = install_path_warnings("C:\\Users\\Zoé\\OneDrive\\Bureau\\OxideFox");
        assert_eq!(onedrive.len(), 1);
        let zip = install_path_warnings(
            "C:\\Users\\a\\AppData\\Local\\Temp\\Temp1_OxideFox.zip\\OxideFox",
        );
        assert!(zip.iter().any(|w| w.contains(".zip")));
        assert!(install_path_warnings(&"x".repeat(200))[0].contains("200 characters"));
    }

    #[test]
    fn data_folder_must_be_writable() {
        let dir = std::env::temp_dir().join(format!("ox-data-{}", std::process::id()));
        assert_eq!(data_folder_problem(&dir), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn tail_keeps_the_last_lines() {
        assert_eq!(tail_lines("a\nb\nc\n", 2), vec!["b", "c"]);
        assert_eq!(tail_lines("a", 10), vec!["a"]);
        assert!(tail_lines("", 3).is_empty());
    }
}
