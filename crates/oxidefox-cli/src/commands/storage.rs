//! What OxideFox keeps on disk: `memory`, `cache`, `profile-reset`, `backup`
//! and `update`.

#[allow(unused_imports)]
use super::*;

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
pub(crate) fn tree_size(path: &Path) -> u64 {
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
pub(crate) fn memory_json(usage: Option<&oxidefox_cli::memory::Usage>) -> Json {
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

pub(crate) fn memory_text(u: &oxidefox_cli::memory::Usage) -> String {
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
