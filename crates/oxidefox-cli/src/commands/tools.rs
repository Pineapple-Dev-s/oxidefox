//! The everyday tools: `users`, `open`, `search`, `agent-log`, `tor`, `dev`
//! and `ai`.

#[allow(unused_imports)]
use super::*;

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
pub(crate) fn docker_endpoint(env_var: &dyn Fn(&str) -> Option<String>) -> Option<String> {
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
pub(crate) fn tor_install() -> ExitCode {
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
