//! Installing, repairing and removing OxideFox: `install`, `uninstall`,
//! `shortcuts`, `import-firefox`, `default-browser`, `repair`, `version`.

#[allow(unused_imports)]
use super::*;

/// Ask a yes/no question on the terminal (default: no).
pub(crate) fn ask_yes(question: &str) -> bool {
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
pub(crate) fn install_release(command: &str, release: &update::Release, data: &Path) -> ExitCode {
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
pub(crate) fn desktop_launcher() -> Result<(PathBuf, Option<PathBuf>), String> {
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
