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
use oxidefox_cli::resilience::{CrashGuard, SAFE_MODE_AFTER};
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
            match config::get(&config::load(&file).config, key) {
                Some(value) => {
                    println!("{value}");
                    ExitCode::SUCCESS
                }
                None => usage_error(&format!("unknown key '{key}' (see: oxidefox config keys)")),
            }
        }
        "set" => {
            let (Some(key), Some(raw)) = (positional.get(1), positional.get(2)) else {
                return usage_error("usage: oxidefox config set <key> <value>");
            };
            match config::set(&file, key, &config::value_from_cli(key, raw)) {
                Ok(c) => {
                    println!(
                        "{key} = {}  (saved to {}; restart OxideFox to apply)",
                        config::get(&c, key)
                            .map(|v| v.to_string())
                            .unwrap_or_default(),
                        file.display()
                    );
                    ExitCode::SUCCESS
                }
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
            "unknown config action '{other}' (show, path, keys, get, set, reset)"
        )),
    }
}

/// `oxidefox doctor` — check everything a launch depends on and explain
/// what to do about each problem.
pub fn cmd_doctor(rest: &[String]) -> ExitCode {
    let (flags, _) = match parse_flags(rest, &[]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let mut problems = 0;
    let mut report = |ok: bool, label: &str, detail: String| {
        if !ok {
            problems += 1;
        }
        println!("{} {label:<10} {detail}", if ok { "✓" } else { "✗" });
    };
    println!("OxideFox {} — doctor\n", personalize::release_version());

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
            report(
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
        Err(err) => report(false, "engine", err.clone()),
    }
    match profile::default_extension_dir() {
        Some(dir) => {
            // A HUD from another release may not speak this launcher's
            // methods: flag a half-updated folder.
            let version = hud_version(&dir);
            let current = env!("CARGO_PKG_VERSION");
            match version {
                Some(v) if v != current => report(
                    false,
                    "hud",
                    format!(
                        "{} is version {v} but the launcher is {current}: extract the whole release archive again",
                        dir.display()
                    ),
                ),
                _ => report(true, "hud", dir.display().to_string()),
            }
        }
        None => report(
            false,
            "hud",
            "browser-ui/ not found next to the executable".into(),
        ),
    }
    let file = config_file(&flags);
    let loaded = config::load(&file);
    report(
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
    report(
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
        None => report(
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
        Some(problem) => report(false, "data", format!("{}: {problem}", data.display())),
    }
    if let Some(install) = env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(Path::to_path_buf))
    {
        let warnings = install_path_warnings(&install.to_string_lossy());
        report(
            warnings.is_empty(),
            "install",
            if warnings.is_empty() {
                install.display().to_string()
            } else {
                format!("{}: {}", install.display(), warnings.join("; "))
            },
        );
    }
    let others = launch::list_users(&env_var);
    if !others.is_empty() {
        let clashes = users::port_clashes(&env_var);
        report(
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
    if launch::daemon_answers(port) {
        report(true, "daemon", format!("answering on 127.0.0.1:{port}"));
    } else {
        match std::net::TcpListener::bind(("127.0.0.1", port)) {
            Ok(_) => report(true, "daemon", format!("port {port} is free (started with the browser)")),
            Err(err) => report(
                false,
                "daemon",
                format!("port {port} is used by another program ({err}); run: oxidefox config set daemon_port {}", port + 10),
            ),
        }
    }
    let guard = CrashGuard::new(&launch::data_dir(&env_var));
    let failures = guard.failures();
    report(
        failures < SAFE_MODE_AFTER,
        "crashes",
        match failures {
            0 => "no recent start-up crash".to_string(),
            n if n < SAFE_MODE_AFTER => format!("{n} recent start-up crash"),
            n => format!("{n} start-up crashes in a row: the next start uses safe mode (no extra prefs, no user-overrides.js)"),
        },
    );
    let backups = backup::list(&backup::backups_dir(&launch::data_dir(&env_var)));
    report(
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
        report(
            true,
            "update",
            format!("{tag} downloaded; installed at the next start"),
        );
    }
    if let Some(is_default) = default_browser::is_default() {
        report(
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
            report(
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
    if let Some(path) = shortcuts::shortcut_path(Place::Menu, &env_var) {
        report(
            true,
            "shortcut",
            format!(
                "{} ({})",
                path.display(),
                if path.exists() {
                    "present"
                } else {
                    "created at next launch"
                }
            ),
        );
    }
    println!();
    if problems == 0 {
        println!("All good.");
        ExitCode::SUCCESS
    } else {
        println!("{problems} problem(s) found.");
        ExitCode::FAILURE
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

/// `oxidefox cache [size | clear]` — how much the rebuildable caches of the
/// profile weigh, or delete them (the browser must be closed). Bookmarks,
/// passwords, cookies and history are never touched.
pub fn cmd_cache(rest: &[String]) -> ExitCode {
    let (flags, positional) = match parse_flags(rest, &[]) {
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
    let (flags, positional) = match parse_flags(rest, &[]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let profile_dir = flag(&flags, "--profile")
        .map(PathBuf::from)
        .unwrap_or_else(|| launch::default_profile_dir(&env_var));
    let dir = backup::backups_dir(&launch::data_dir(&env_var));
    let action = positional.first().map(String::as_str).unwrap_or("list");
    match action {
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
        other => usage_error(&format!(
            "unknown backup action '{other}' (list, now, restore <name>)"
        )),
    }
}

/// `oxidefox update [--check]` — look for a newer release; download, verify
/// and stage it; install it now when OxideFox is closed (otherwise at the
/// next start).
pub fn cmd_update(rest: &[String]) -> ExitCode {
    let (flags, _) = match parse_flags(rest, &["--check"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let current = personalize::release_version();
    let data = launch::shared_dir(&launch::data_dir(&env_var));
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
            println!("OxideFox {current} is up to date");
            return ExitCode::SUCCESS;
        }
        Err(err) => {
            eprintln!("oxidefox update: {err}");
            return ExitCode::FAILURE;
        }
    };
    println!(
        "OxideFox {} is available (you have {current}): {}",
        release.tag, release.page
    );
    if flag(&flags, "--check").is_some() {
        return ExitCode::SUCCESS;
    }
    let engine = match launch::find_engine(None) {
        Ok(engine) if engine.bundled => engine,
        _ => {
            eprintln!("oxidefox update: run this from the extracted OxideFox release folder");
            return ExitCode::FAILURE;
        }
    };
    let Some(install_dir) = engine.dir().and_then(Path::parent).map(Path::to_path_buf) else {
        return usage_error("cannot locate the release folder");
    };
    let mut log = |line: &str| println!("{line}");
    if let Err(err) = update::stage(&release, &data, &mut log) {
        eprintln!("oxidefox update: {err}");
        return ExitCode::FAILURE;
    }
    if launch::profile_locked(&launch::default_profile_dir(&env_var)) {
        println!("OxideFox is running: the update is installed when you restart it");
        return ExitCode::SUCCESS;
    }
    match update::apply(&data, &install_dir) {
        Ok(Some(tag)) => {
            println!("OxideFox {tag} installed in {}", install_dir.display());
            ExitCode::SUCCESS
        }
        Ok(None) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("oxidefox update: {err}");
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
    let (flags, positional) = match parse_flags(rest, &["--desktop", "--delete-data"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let action = positional.first().map_or("list", String::as_str);
    let name = positional.get(1).map(String::as_str);
    let users = launch::list_users(&env_var);
    let current = launch::current_user(&env_var);
    match (action, name) {
        ("list", None) => {
            let mark = |me: bool| if me { "*" } else { " " };
            println!(
                "{} default    {}",
                mark(current.is_none()),
                launch::data_root(&env_var).display()
            );
            for user in &users {
                println!(
                    "{} {user:<10} {}",
                    mark(current.as_deref() == Some(user.as_str())),
                    launch::users_dir(&env_var).join(user).display()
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
        ("remove", Some(name)) => {
            let Some(name) = users.iter().find(|u| u.eq_ignore_ascii_case(name)) else {
                eprintln!("oxidefox users: no profile named {name}");
                return ExitCode::FAILURE;
            };
            for place in [Place::Menu, Place::Desktop] {
                if let Ok(true) = shortcuts::remove_for(place, Some(name)) {
                    println!("shortcut removed");
                }
            }
            let dir = launch::users_dir(&env_var).join(name);
            if flag(&flags, "--delete-data").is_none() {
                println!(
                    "the data stays in {} (add --delete-data to erase it)",
                    dir.display()
                );
                return ExitCode::SUCCESS;
            }
            if launch::profile_locked(&dir.join("profile")) {
                eprintln!("oxidefox users: close OxideFox ({name}) first");
                return ExitCode::FAILURE;
            }
            match fs::remove_dir_all(&dir) {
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
            "usage: oxidefox users [list | new <name> [--desktop] | remove <name> [--delete-data]]",
        ),
    }
}

/// The last `count` lines of `text`.
pub fn tail_lines(text: &str, count: usize) -> Vec<&str> {
    let lines: Vec<&str> = text.lines().collect();
    lines[lines.len().saturating_sub(count)..].to_vec()
}

/// `oxidefox logs [--lines <n>] [--path]`: print the end of the browser's
/// launch log (`launch.log` in the data folder), the first thing to read
/// when OxideFox does not start.
pub fn cmd_logs(rest: &[String]) -> ExitCode {
    let (flags, _) = match parse_flags(rest, &["--path"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let log = launch::data_dir(&env_var).join("launch.log");
    if flag(&flags, "--path").is_some() {
        println!("{}", log.display());
        return ExitCode::SUCCESS;
    }
    let count = match flag(&flags, "--lines").map(|n| n.parse::<usize>()) {
        None => 40,
        Some(Ok(n)) => n,
        Some(Err(_)) => return usage_error("--lines needs a number"),
    };
    match fs::read(&log) {
        Ok(bytes) => {
            let text = String::from_utf8_lossy(&bytes);
            println!("== {} ==", log.display());
            for line in tail_lines(&text, count) {
                println!("{line}");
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

#[cfg(test)]
mod tests {
    use super::{data_folder_problem, install_path_warnings, tail_lines};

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
pub fn cmd_version() -> ExitCode {
    println!("OxideFox {}", personalize::release_version());
    println!(
        "launcher  {} ({}-{})",
        env!("CARGO_PKG_VERSION"),
        env::consts::OS,
        env::consts::ARCH
    );
    match launch::find_engine(None) {
        Ok(engine) => {
            let version = engine
                .dir()
                .and_then(|d| fs::read_to_string(d.join("application.ini")).ok())
                .and_then(|ini| {
                    ini.lines()
                        .find_map(|l| l.strip_prefix("Version=").map(str::to_string))
                })
                .unwrap_or_else(|| "unknown".into());
            println!("engine    Gecko {version} — {}", engine.path.display());
        }
        Err(_) => println!("engine    not found (run `oxidefox doctor`)"),
    }
    match profile::default_extension_dir() {
        Some(dir) => println!(
            "hud       {} — {}",
            hud_version(&dir).unwrap_or_else(|| "unknown".into()),
            dir.display()
        ),
        None => println!("hud       not found"),
    }
    println!("data      {}", launch::data_dir(&env_var).display());
    ExitCode::SUCCESS
}
