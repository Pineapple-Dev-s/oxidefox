//! # oxidefox-cli
//!
//! The OxideFox command-line interface:
//!
//! - `oxidefox status` — a system report plus the 15-slot capability table.
//! - `oxidefox capabilities` — a detailed listing of slots `m01`–`m15`.
//! - `oxidefox profile-build <dir> [--config f]` — generate a hardened Firefox
//!   profile, personalised by a config.json when given.
//! - `oxidefox serve` — start the local IPC daemon (line TCP, WebSocket, HTTP).
//! - `oxidefox call <method> [json]` — send one JSON-RPC request to a daemon.
//! - `oxidefox install-addon [dir]` — load the HUD into a running Firefox.
//! - `oxidefox exec <slot> [json]` — run one slot in-process and print JSON.
//! - `oxidefox launch` — run the whole browser (engine, profile, daemon, HUD).
//! - `oxidefox config` — read and change the user settings (`config.json`).
//! - `oxidefox doctor` — diagnose a launch problem.
//! - `oxidefox shortcuts` — Start-menu / desktop shortcuts.
//! - `oxidefox default-browser` — make OxideFox the default browser.
//! - `oxidefox backup` — list, take and restore profile backups.
//! - `oxidefox update` — self-update of the portable release.
//! - `oxidefox profile-reset` — start over with a fresh profile.
//! - `oxidefox users` — separate OxideFox profiles (`--user <name>` selects
//!   one for any command).

mod commands;

use oxidefox_cli::{profile, rdp};

use std::io::{BufRead, BufReader, Write};
use std::net::{IpAddr, TcpStream};
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;
use std::time::{Duration, Instant};

use oxidefox_daemon::server::{Server, ServerConfig};
use oxidefox_daemon::CapabilityRegistry;
use oxidefox_protocol::Json;

use profile::{ProfileOptions, DEFAULT_DAEMON_PORT, DEFAULT_RDP_PORT};

fn main() -> ExitCode {
    let mut args: Vec<String> = std::env::args().collect();
    // A global `--user <name>` selects an extra OxideFox profile for any
    // command (launch, config, backup, doctor, …).
    if let Err(err) = oxidefox_cli::launch::select_user(&mut args) {
        return usage_error(&err);
    }
    if args.len() < 2 {
        // Double-clicked in Explorer: Windows opened a console just for us,
        // which would print the help and vanish. Start the browser instead.
        if launched_from_explorer() {
            return double_click_launch();
        }
        print_usage();
        return ExitCode::from(1);
    }
    match args[1].as_str() {
        "status" => cmd_status(),
        "capabilities" => cmd_capabilities(),
        "profile-build" => cmd_profile_build(&args[2..]),
        "serve" => cmd_serve(&args[2..]),
        "call" => cmd_call(&args[2..]),
        "install-addon" => cmd_install_addon(&args[2..]),
        "exec" => cmd_exec(&args[2..]),
        "launch" => commands::cmd_launch(&args[2..]),
        "config" => commands::cmd_config(&args[2..]),
        "doctor" => commands::cmd_doctor(&args[2..]),
        "shortcuts" => commands::cmd_shortcuts(&args[2..]),
        "default-browser" => commands::cmd_default_browser(&args[2..]),
        "profile-reset" => commands::cmd_profile_reset(&args[2..]),
        "backup" => commands::cmd_backup(&args[2..]),
        "update" => commands::cmd_update(&args[2..]),
        "users" => commands::cmd_users(&args[2..]),
        "logs" => commands::cmd_logs(&args[2..]),
        "version" => commands::cmd_version(),
        "open" => commands::cmd_open(&args[2..]),
        "--help" | "-h" => {
            print_usage();
            ExitCode::SUCCESS
        }
        "--version" | "-V" => {
            println!("oxidefox {}", env!("CARGO_PKG_VERSION"));
            ExitCode::SUCCESS
        }
        other => {
            eprintln!("unknown command: {other}");
            print_usage();
            ExitCode::from(2)
        }
    }
}

/// Start the browser for a double-click on the CLI. On failure the window
/// stays open until Enter, so the error can be read.
fn double_click_launch() -> ExitCode {
    let options = oxidefox_cli::launch::LaunchOptions::default();
    match oxidefox_cli::launch::run(&options, &mut |line| eprintln!("==> {line}")) {
        Ok(code) => ExitCode::from(u8::try_from(code).unwrap_or(1)),
        Err(err) => {
            eprintln!("\nOxideFox n'a pas pu démarrer / could not start: {err}");
            eprintln!("Appuyez sur Entrée pour fermer / Press Enter to close.");
            let _ = std::io::stdin().read_line(&mut String::new());
            ExitCode::FAILURE
        }
    }
}

/// Whether this console program was started by a double-click (Windows
/// created a console for this process alone) rather than from a terminal.
#[cfg(windows)]
fn launched_from_explorer() -> bool {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetConsoleProcessList(list: *mut u32, count: u32) -> u32;
    }
    let mut ids = [0u32; 4];
    // SAFETY: the buffer holds `ids.len()` entries; the call writes at most
    // that many and returns the number of attached processes.
    let attached = unsafe { GetConsoleProcessList(ids.as_mut_ptr(), ids.len() as u32) };
    attached == 1
}

/// Whether this console program was started by a double-click (never
/// outside Windows: a terminal is always there).
#[cfg(not(windows))]
fn launched_from_explorer() -> bool {
    false
}

/// The program's name as the user invoked it (`oxidefox-cli` in the
/// release package, `oxidefox` in a source build).
fn prog() -> String {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.file_stem().map(|s| s.to_string_lossy().into_owned()))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "oxidefox".into())
}

fn print_usage() {
    let p = prog();
    for (i, line) in USAGE.iter().enumerate() {
        // The title keeps the product name; commands use the invoked name.
        if i == 0 {
            println!("{line}");
        } else {
            println!("{}", line.replace("oxidefox ", &format!("{p} ")));
        }
    }
}

/// The usage text, line by line (`oxidefox` is replaced by the invoked
/// program name).
const USAGE: &[&str] = &[
    "oxidefox — hardened, AI-native browser control plane",
    "",
    "Usage:",
    "  oxidefox status",
    "  oxidefox capabilities",
    "  oxidefox profile-build <target-dir> [--extension <dir> | --no-extension] [--config <config.json>]",
    "                         [--daemon-port <n>] [--rdp-port <n>]",
    "  oxidefox serve [--port <n>] [--bind <loopback-ip>] [--allow-origin <origin>]...",
    "  oxidefox call <method> [json-params] [--port <n>] [--wait <secs>]",
    "  oxidefox install-addon [extension-dir] [--rdp-port <n>] [--wait <secs>]",
    "  oxidefox exec <slot> [json-params]   run a slot in-process, print JSON",
    "  oxidefox launch [--gecko <firefox>] [--profile <dir>] [--extension <dir>] [--config <file>]",
    "                  [--daemon-port <n>] [--rdp-port <n>] [--addon auto|rdp|profile]",
    "                  [--no-daemon] [--dry-run] [-- <engine args, e.g. a URL or --headless>]",
    "  oxidefox config [show | path | keys | get <key> | set <key> <value> | export [file] | import <file> | reset]",
    "  oxidefox doctor                      check the engine, HUD, config, ports",
    "  oxidefox open <url>...               open pages (in the running window if any)",
    "  oxidefox logs [--lines <n>] [--path] show the end of the launch log",
    "  oxidefox shortcuts [--desktop] [--remove]",
    "  oxidefox default-browser [--status] [--remove]",
    "  oxidefox backup [list | now | restore <name>]   profile backups",
    "  oxidefox update [--check]            download and install the newest release",
    "  oxidefox profile-reset               move the profile aside, start fresh",
    "  oxidefox users [list | new <name> [--desktop] | remove <name> [--delete-data]]",
    "                                       separate OxideFox profiles (Perso, Travail…)",
    "  oxidefox version                     launcher, engine and HUD versions, folders",
    "",
    "Exit codes: 0 success, 1 failure, 2 wrong usage (launch returns the engine's code).",
];

/// Pull `--flag value` pairs out of `rest`; returns `(flags, positionals)`.
/// Flags listed in `switches` take no value.
pub(crate) fn parse_flags(
    rest: &[String],
    switches: &[&str],
) -> Result<(Vec<(String, String)>, Vec<String>), String> {
    let mut flags = Vec::new();
    let mut positional = Vec::new();
    let mut i = 0;
    while i < rest.len() {
        let arg = &rest[i];
        if arg.starts_with("--") {
            if switches.contains(&arg.as_str()) {
                flags.push((arg.clone(), String::new()));
                i += 1;
                continue;
            }
            match rest.get(i + 1) {
                Some(value) => flags.push((arg.clone(), value.clone())),
                None => return Err(format!("{arg} needs a value")),
            }
            i += 2;
        } else {
            positional.push(arg.clone());
            i += 1;
        }
    }
    Ok((flags, positional))
}

pub(crate) fn flag<'a>(flags: &'a [(String, String)], name: &str) -> Option<&'a str> {
    flags
        .iter()
        .rev()
        .find(|(k, _)| k == name)
        .map(|(_, v)| v.as_str())
}

pub(crate) fn port_flag(
    flags: &[(String, String)],
    name: &str,
    default: u16,
) -> Result<u16, String> {
    match flag(flags, name) {
        None => Ok(default),
        Some(v) => v
            .parse::<u16>()
            .map_err(|_| format!("invalid {name} value '{v}'")),
    }
}

fn secs_flag(flags: &[(String, String)], name: &str, default: f64) -> Result<Duration, String> {
    match flag(flags, name) {
        None => Ok(Duration::from_secs_f64(default)),
        Some(v) => v
            .parse::<f64>()
            .ok()
            .filter(|s| s.is_finite() && *s >= 0.0 && *s <= 3600.0)
            .map(Duration::from_secs_f64)
            .ok_or_else(|| format!("invalid {name} value '{v}'")),
    }
}

pub(crate) fn usage_error(message: &str) -> ExitCode {
    eprintln!("error: {message}");
    eprintln!("run `oxidefox --help` for usage");
    ExitCode::from(2)
}

/// `oxidefox exec <slot> [json]` — run one slot in-process and print its
/// result as a single JSON line. Params default to `{}`; `-` reads stdin.
fn cmd_exec(rest: &[String]) -> ExitCode {
    let Some(slot) = rest.first() else {
        eprintln!("usage: oxidefox exec <slot> [json-params | -]");
        return ExitCode::from(2);
    };
    let raw = match rest.get(1).map(String::as_str) {
        Some("-") => {
            let mut buf = String::new();
            if let Err(err) = std::io::Read::read_to_string(&mut std::io::stdin(), &mut buf) {
                eprintln!("failed to read stdin: {err}");
                return ExitCode::FAILURE;
            }
            buf
        }
        Some(text) => text.to_string(),
        None => "{}".to_string(),
    };
    let params = match Json::parse(raw.trim()) {
        Ok(p) => p,
        Err(err) => {
            eprintln!("invalid JSON params: {err}");
            return ExitCode::from(2);
        }
    };
    let registry = CapabilityRegistry::with_builtin_slots();
    match registry.get(slot) {
        Some(handler) => {
            println!("{}", handler.execute_sample(&params));
            ExitCode::SUCCESS
        }
        None => {
            eprintln!("unknown slot '{slot}' (expected m01..m15)");
            ExitCode::from(2)
        }
    }
}

fn cmd_status() -> ExitCode {
    let registry = CapabilityRegistry::with_builtin_slots();
    println!("OxideFox daemon status");
    println!("----------------------");
    println!("  runtime        : oxidefox {}", env!("CARGO_PKG_VERSION"));
    println!("  daemon_up      : yes (in-process)");
    println!("  ipc_port       : {DEFAULT_DAEMON_PORT} (gecko debugger: {DEFAULT_RDP_PORT})");
    println!("  capabilities   : {} slots", registry.len());
    println!();
    println!("Capability table (m01–m15):");
    println!(
        "  {:<5} {:<26} {:<16} {}",
        "ID", "NAME", "SHORTCUT", "SUMMARY"
    );
    println!("  {}", "-".repeat(96));
    for handler in registry
        .slot_ids()
        .iter()
        .map(|id| registry.get(id).unwrap())
    {
        println!(
            "  {:<5} {:<26} {:<16} {}",
            handler.id(),
            handler.name(),
            handler.keyboard_shortcut(),
            handler.summary()
        );
    }
    ExitCode::SUCCESS
}

fn cmd_capabilities() -> ExitCode {
    let registry = CapabilityRegistry::with_builtin_slots();
    for handler in registry
        .slot_ids()
        .iter()
        .map(|id| registry.get(id).unwrap())
    {
        println!("[{}] {}", handler.id(), handler.name());
        println!("    summary       : {}", handler.summary());
        println!("    keyboard      : {}", handler.keyboard_shortcut());
        println!("    target files  :");
        for file in handler.target_files() {
            println!("      - {}", file);
        }
        println!();
    }
    ExitCode::SUCCESS
}

fn cmd_profile_build(rest: &[String]) -> ExitCode {
    let (flags, positional) = match parse_flags(rest, &["--no-extension"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let Some(target) = positional.first().filter(|d| !d.is_empty()) else {
        return usage_error("usage: oxidefox profile-build <target-dir>");
    };
    let mut options = ProfileOptions::new(target);
    match (
        port_flag(&flags, "--daemon-port", DEFAULT_DAEMON_PORT),
        port_flag(&flags, "--rdp-port", DEFAULT_RDP_PORT),
    ) {
        (Ok(daemon), Ok(rdp)) => {
            options.daemon_port = daemon;
            options.rdp_port = rdp;
        }
        (Err(err), _) | (_, Err(err)) => return usage_error(&err),
    }
    if options.daemon_port == options.rdp_port {
        return usage_error("--daemon-port and --rdp-port must differ");
    }
    // `--config <file>` applies a config.json (theme, search, privacy,
    // extra prefs…) and its sibling user-overrides.js, like `launch` does.
    if let Some(file) = flag(&flags, "--config") {
        let path = PathBuf::from(file);
        if !path.is_file() {
            return usage_error(&format!("--config: {} does not exist", path.display()));
        }
        let loaded = oxidefox_cli::config::load(&path);
        for warning in &loaded.warnings {
            eprintln!("  warning: config.json: {warning}");
        }
        options.config = loaded.config;
        options.overrides = std::fs::read_to_string(path.with_file_name("user-overrides.js")).ok();
        println!("  settings: {}", path.display());
    }
    if flag(&flags, "--no-extension").is_some() {
        options.extension = None;
    } else if let Some(dir) = flag(&flags, "--extension") {
        options.extension = Some(PathBuf::from(dir));
    }
    match profile::build(&options) {
        Ok(written) => {
            for path in written {
                println!("  wrote {}", path.display());
            }
            match &options.extension {
                Some(dir) => println!("  HUD extension linked: {}", dir.display()),
                None => println!(
                    "  HUD extension not linked (install it with `oxidefox install-addon`)"
                ),
            }
            println!("profile-build complete: {}", options.target.display());
            ExitCode::SUCCESS
        }
        Err(err) => {
            eprintln!("profile-build failed: {err}");
            ExitCode::FAILURE
        }
    }
}

fn cmd_serve(rest: &[String]) -> ExitCode {
    let (flags, positional) = match parse_flags(rest, &[]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    if let Some(extra) = positional.first() {
        return usage_error(&format!("unexpected argument '{extra}'"));
    }
    let port = match port_flag(&flags, "--port", DEFAULT_DAEMON_PORT) {
        Ok(p) => p,
        Err(err) => return usage_error(&err),
    };
    let bind: IpAddr = match flag(&flags, "--bind").unwrap_or("127.0.0.1").parse() {
        Ok(ip) => ip,
        Err(_) => return usage_error("invalid --bind address"),
    };
    // The daemon executes capabilities for anyone who can connect; it is a
    // local control plane and never listens beyond loopback.
    if !bind.is_loopback() {
        return usage_error("--bind must be a loopback address (127.0.0.1 or ::1)");
    }
    let allowed_origins: Vec<String> = flags
        .iter()
        .filter(|(k, _)| k == "--allow-origin")
        .map(|(_, v)| v.clone())
        .collect();

    let registry = Arc::new(CapabilityRegistry::with_builtin_slots());
    let listener = match std::net::TcpListener::bind((bind, port)) {
        Ok(l) => l,
        Err(err) => {
            eprintln!("failed to bind {bind}:{port}: {err}");
            return ExitCode::FAILURE;
        }
    };
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(port);
    println!(
        "oxidefox daemon listening on {bind}:{port} ({} slots; line TCP, ws://, http://)",
        registry.len()
    );
    let _ = std::io::stdout().flush();
    let server = Server::with_config(
        registry,
        ServerConfig {
            port,
            allowed_origins,
        },
    );
    match server.serve(listener) {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("serve error: {err}");
            ExitCode::FAILURE
        }
    }
}

/// Send one line-protocol request to `127.0.0.1:port`, retrying the connect
/// until `wait` has elapsed.
fn call_daemon(port: u16, method: &str, params: Json, wait: Duration) -> Result<Json, String> {
    let start = Instant::now();
    let stream = loop {
        match TcpStream::connect(("127.0.0.1", port)) {
            Ok(s) => break s,
            Err(err) if start.elapsed() >= wait => {
                return Err(format!("no daemon on 127.0.0.1:{port}: {err}"))
            }
            Err(_) => std::thread::sleep(Duration::from_millis(100)),
        }
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));
    let request = Json::obj(vec![
        ("jsonrpc", Json::String("2.0".into())),
        ("id", Json::Number(1.0)),
        ("method", Json::String(method.into())),
        ("params", params),
    ]);
    let mut writer = stream.try_clone().map_err(|e| e.to_string())?;
    writer
        .write_all(format!("{}\n", request).as_bytes())
        .map_err(|e| e.to_string())?;
    let mut line = String::new();
    BufReader::new(stream)
        .read_line(&mut line)
        .map_err(|e| e.to_string())?;
    Json::parse(line.trim()).map_err(|e| format!("bad reply: {e}"))
}

/// `oxidefox call <method> [json]` — one JSON-RPC round trip; prints the
/// `result` (exit 0) or the `error` (exit 1).
fn cmd_call(rest: &[String]) -> ExitCode {
    let (flags, positional) = match parse_flags(rest, &[]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let Some(method) = positional.first() else {
        return usage_error("usage: oxidefox call <method> [json-params]");
    };
    let params = match positional.get(1).map(|p| Json::parse(p)) {
        None => Json::Null,
        Some(Ok(p)) => p,
        Some(Err(err)) => return usage_error(&format!("invalid JSON params: {err}")),
    };
    let (port, wait) = match (
        port_flag(&flags, "--port", DEFAULT_DAEMON_PORT),
        secs_flag(&flags, "--wait", 0.0),
    ) {
        (Ok(p), Ok(w)) => (p, w),
        (Err(err), _) | (_, Err(err)) => return usage_error(&err),
    };
    match call_daemon(port, method, params, wait) {
        Ok(reply) => {
            if let Some(error) = reply.get("error") {
                eprintln!("{error}");
                ExitCode::FAILURE
            } else {
                println!("{}", reply.get("result").cloned().unwrap_or(Json::Null));
                ExitCode::SUCCESS
            }
        }
        Err(err) => {
            eprintln!("{err}");
            ExitCode::FAILURE
        }
    }
}

/// `oxidefox install-addon [dir]` — install the HUD into a running Firefox
/// (started with `--start-debugger-server`) as a temporary add-on.
fn cmd_install_addon(rest: &[String]) -> ExitCode {
    let (flags, positional) = match parse_flags(rest, &[]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let dir = match positional.first() {
        Some(d) => PathBuf::from(d),
        None => match profile::default_extension_dir() {
            Some(d) => d,
            None => return usage_error("usage: oxidefox install-addon <extension-dir>"),
        },
    };
    let dir = match profile::absolute_path(&dir) {
        Ok(d) if d.join("manifest.json").is_file() => d,
        _ => {
            return usage_error(&format!(
                "{} is not an unpacked extension (no manifest.json)",
                dir.display()
            ))
        }
    };
    let (port, wait) = match (
        port_flag(&flags, "--rdp-port", DEFAULT_RDP_PORT),
        secs_flag(&flags, "--wait", 30.0),
    ) {
        (Ok(p), Ok(w)) => (p, w),
        (Err(err), _) | (_, Err(err)) => return usage_error(&err),
    };
    let addr = format!("127.0.0.1:{port}");
    let mut client = match rdp::connect_with_retry(&addr, wait) {
        Ok(c) => c,
        Err(err) => {
            eprintln!("could not reach the Firefox debugger on {addr}: {err}");
            eprintln!("start Firefox with --start-debugger-server {port}");
            return ExitCode::FAILURE;
        }
    };
    match client.install_temporary_addon(&dir) {
        Ok(id) => {
            println!("installed temporary add-on {id} from {}", dir.display());
            ExitCode::SUCCESS
        }
        Err(err) => {
            eprintln!("installTemporaryAddon failed: {err}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn flags_and_positionals_are_separated() {
        let (flags, positional) = parse_flags(
            &args(&[
                "dir",
                "--rdp-port",
                "6000",
                "--no-extension",
                "--rdp-port",
                "6001",
            ]),
            &["--no-extension"],
        )
        .unwrap();
        assert_eq!(positional, vec!["dir".to_string()]);
        assert_eq!(flag(&flags, "--rdp-port"), Some("6001"));
        assert!(flag(&flags, "--no-extension").is_some());
        assert!(parse_flags(&args(&["--port"]), &[]).is_err());
    }

    #[test]
    fn port_and_seconds_validation() {
        let flags = vec![("--port".to_string(), "99999".to_string())];
        assert!(port_flag(&flags, "--port", 1).is_err());
        assert_eq!(port_flag(&[], "--port", 9477), Ok(9477));
        let flags = vec![("--wait".to_string(), "-1".to_string())];
        assert!(secs_flag(&flags, "--wait", 0.0).is_err());
    }

    #[test]
    fn call_reaches_a_live_daemon() {
        let listener = oxidefox_daemon::server::bind_loopback(0).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = Server::new(Arc::new(CapabilityRegistry::with_builtin_slots()));
        std::thread::spawn(move || {
            let _ = server.serve(listener);
        });
        let reply = call_daemon(port, "ping", Json::Null, Duration::from_secs(2)).unwrap();
        assert_eq!(reply["result"], Json::String("pong".into()));
    }
}
