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
//! - `oxidefox repair` — download this version again and reinstall it.
//! - `oxidefox profile-reset` — start over with a fresh profile.
//! - `oxidefox users` — separate OxideFox profiles (`--user <name>` selects
//!   one for any command).

#![deny(unsafe_code)]

mod commands;

use oxidefox_cli::{config, launch, profile, rdp};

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

/// `oxidefox help | head` closes stdout early; `println!` then panics. A
/// closed pipe is not an error for a command-line tool: leave quietly.
fn quiet_on_closed_pipe() {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let message = info
            .payload()
            .downcast_ref::<String>()
            .map(String::as_str)
            .or_else(|| info.payload().downcast_ref::<&str>().copied())
            .unwrap_or("");
        // EPIPE on Unix, ERROR_NO_DATA ("the pipe is being closed") on Windows.
        let closed = message.contains("(os error 32)") || message.contains("(os error 232)");
        if message.starts_with("failed printing to std") && closed {
            std::process::exit(0);
        }
        default(info);
    }));
}

fn main() -> ExitCode {
    quiet_on_closed_pipe();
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
    // `oxidefox backup --help`: the command's usage, whatever its options
    // (each command's own parser would otherwise take `--help` for a flag
    // missing its value).
    if args.len() > 2
        && args[2..].iter().any(|a| a == "--help" || a == "-h")
        && !command_help(&args[1]).is_empty()
    {
        return print_command_help(&args[1]);
    }
    // `oxidefox-cli /S`: the silent-install switch of deployment tools.
    if args[1].eq_ignore_ascii_case("/S") {
        args[1] = "install".into();
    }
    match args[1].as_str() {
        "status" => cmd_status(&args[2..]),
        "capabilities" => match args.get(2) {
            // Takes no option: an unknown one is a usage error, as elsewhere.
            Some(extra) => usage_error(&format!("capabilities takes no option (got `{extra}`)")),
            None => cmd_capabilities(),
        },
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
        "repair" => commands::cmd_repair(&args[2..]),
        "users" => commands::cmd_users(&args[2..]),
        "logs" => commands::cmd_logs(&args[2..]),
        "version" => commands::cmd_version(&args[2..]),
        "open" => commands::cmd_open(&args[2..]),
        "tor" => commands::cmd_tor(&args[2..]),
        "agent-log" => commands::cmd_agent_log(&args[2..]),
        "ai" => commands::cmd_ai(&args[2..]),
        "search" => commands::cmd_search(&args[2..]),
        "dev" => commands::cmd_dev(&args[2..]),
        "cache" => commands::cmd_cache(&args[2..]),
        "memory" => commands::cmd_memory(&args[2..]),
        "install" => commands::cmd_install(&args[2..]),
        "uninstall" => commands::cmd_uninstall(&args[2..]),
        "import-firefox" => commands::cmd_import_firefox(&args[2..]),
        "completions" => cmd_completions(&args[2..]),
        "policies" => cmd_policies(&args[2..]),
        "help" => match args.get(2) {
            Some(command) => print_command_help(command),
            None => {
                print_usage();
                ExitCode::SUCCESS
            }
        },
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
            match closest_command(other) {
                Some(guess) => eprintln!("did you mean: {} {guess}", prog()),
                None => print_usage(),
            }
            ExitCode::from(2)
        }
    }
}

/// Every command name, for `help`, suggestions and shell completion.
const COMMANDS: &[&str] = &[
    "status",
    "capabilities",
    "profile-build",
    "serve",
    "call",
    "install-addon",
    "exec",
    "launch",
    "config",
    "doctor",
    "open",
    "tor",
    "agent-log",
    "ai",
    "search",
    "dev",
    "logs",
    "cache",
    "memory",
    "install",
    "uninstall",
    "import-firefox",
    "shortcuts",
    "default-browser",
    "backup",
    "update",
    "repair",
    "profile-reset",
    "users",
    "version",
    "help",
    "completions",
    "policies",
];

/// Levenshtein distance between two short ASCII-ish strings.
fn edit_distance(a: &str, b: &str) -> usize {
    let b: Vec<char> = b.chars().collect();
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.chars().enumerate() {
        let mut prev = row[0];
        row[0] = i + 1;
        for (j, cb) in b.iter().enumerate() {
            let cur = row[j + 1];
            row[j + 1] = (prev + usize::from(ca != *cb)).min(row[j] + 1).min(cur + 1);
            prev = cur;
        }
    }
    row[b.len()]
}

/// The command closest to a mistyped one (at most 2 edits away, or a
/// command it is a prefix of).
fn closest_command(typed: &str) -> Option<&'static str> {
    let typed = typed.to_ascii_lowercase();
    COMMANDS
        .iter()
        .map(|c| {
            let d = if c.starts_with(typed.as_str()) && typed.len() >= 3 {
                0
            } else {
                edit_distance(&typed, c)
            };
            (d, *c)
        })
        .filter(|(d, _)| *d <= 2)
        .min_by_key(|(d, _)| *d)
        .map(|(_, c)| c)
}

/// The usage lines of one command (its line and continuation lines).
fn command_help(command: &str) -> Vec<&'static str> {
    let head = format!("  oxidefox {command}");
    let mut out = Vec::new();
    let mut inside = false;
    for line in USAGE {
        if line.starts_with(&head)
            && line[head.len()..]
                .chars()
                .next()
                .map_or(true, char::is_whitespace)
        {
            inside = true;
            out.push(*line);
        } else if inside && line.starts_with("    ") && !line.trim().is_empty() {
            out.push(*line);
        } else {
            inside = false;
        }
    }
    out
}

/// `oxidefox help <command>`.
fn print_command_help(command: &str) -> ExitCode {
    let lines = command_help(command);
    if lines.is_empty() {
        eprintln!("unknown command: {command}");
        if let Some(guess) = closest_command(command) {
            eprintln!("did you mean: {} help {guess}", prog());
        }
        return ExitCode::from(2);
    }
    let p = prog();
    println!("Usage:");
    for line in lines {
        println!("{}", line.replace("oxidefox ", &format!("{p} ")));
    }
    ExitCode::SUCCESS
}

/// A completion script for `shell` (`bash` or `powershell`).
fn completion_script(shell: &str, program: &str) -> Option<String> {
    let words = COMMANDS.join(" ");
    match shell {
        "bash" => Some(format!(
            "# {program} completion: source this file, or save it as\n\
             # ~/.local/share/bash-completion/completions/{program}\n\
             _{fname}() {{\n  \
               if [ \"$COMP_CWORD\" -eq 1 ]; then\n    \
                 COMPREPLY=($(compgen -W \"{words}\" -- \"${{COMP_WORDS[1]}}\"))\n  \
               fi\n\
             }}\n\
             complete -F _{fname} {program}\n",
            fname = program.replace('-', "_"),
        )),
        "powershell" | "pwsh" => Some(format!(
            "# {program} completion: add this to your PowerShell profile ($PROFILE)\n\
             Register-ArgumentCompleter -Native -CommandName '{program}', '{program}.exe' -ScriptBlock {{\n    \
                 param($wordToComplete, $commandAst, $cursorPosition)\n    \
                 if ($commandAst.CommandElements.Count -gt 2) {{ return }}\n    \
                 '{quoted}' -split ' ' | Where-Object {{ $_ -like \"$wordToComplete*\" }} |\n        \
                     ForEach-Object {{ [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }}\n\
             }}\n",
            quoted = words,
        )),
        _ => None,
    }
}

/// `oxidefox completions <bash | powershell>`.
fn cmd_completions(rest: &[String]) -> ExitCode {
    let shell = rest.first().map(String::as_str).unwrap_or("");
    match completion_script(shell, &prog()) {
        Some(script) => {
            print!("{script}");
            ExitCode::SUCCESS
        }
        None => usage_error("oxidefox completions <bash | powershell>"),
    }
}

/// `oxidefox policies [admx <folder>]` — list the imposed settings, or
/// write the Group Policy template.
fn cmd_policies(rest: &[String]) -> ExitCode {
    match rest.first().map(String::as_str) {
        None | Some("list") => {
            let policies = oxidefox_cli::policies::read();
            if policies.is_empty() {
                println!("no policy: every setting is the user's");
            }
            for (key, value) in &policies {
                println!("{key} = {value} (locked)");
            }
            let mut config = config::Config::default();
            for warning in oxidefox_cli::policies::impose(&mut config, &policies) {
                eprintln!("warning: {warning}");
            }
            ExitCode::SUCCESS
        }
        Some("admx") => {
            let Some(dir) = rest.get(1).map(PathBuf::from) else {
                return usage_error("usage: oxidefox policies admx <folder>");
            };
            let (admx, adml) = oxidefox_cli::policies::admx();
            let written = std::fs::create_dir_all(dir.join("en-US"))
                .and_then(|_| std::fs::write(dir.join("OxideFox.admx"), admx))
                .and_then(|_| std::fs::write(dir.join("en-US").join("OxideFox.adml"), adml));
            match written {
                Ok(()) => {
                    println!(
                        "wrote {} and en-US\\OxideFox.adml: copy them to C:\\Windows\\PolicyDefinitions (or the central store)",
                        dir.join("OxideFox.admx").display()
                    );
                    ExitCode::SUCCESS
                }
                Err(err) => {
                    eprintln!("could not write the template: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        Some(other) => usage_error(&format!("unknown policies command '{other}' (list, admx)")),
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
#[allow(unsafe_code)] // Win32 FFI, documented at each `unsafe` block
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
    "  oxidefox serve [--port <n>] [--bind <loopback-ip>] [--allow-origin <origin>]... [--token <t>]",
    "  oxidefox call <method> [json-params] [--port <n>] [--wait <secs>] [--token <t>]",
    "  oxidefox install-addon [extension-dir] [--rdp-port <n>] [--wait <secs>]",
    "  oxidefox exec <slot> [json-params]   run a slot in-process, print JSON",
    "  oxidefox launch [--gecko <firefox>] [--profile <dir>] [--extension <dir>] [--config <file>]",
    "                  [--daemon-port <n>] [--rdp-port <n>] [--addon auto|rdp|profile]",
    "                  [--no-daemon] [--dry-run] [-- <engine args, e.g. a URL or --headless>]",
    "  oxidefox config [show | path | keys | get <key> | set <key> <value> | diff | preset [daily|dev|paranoid]",
    "                  | export [file] | import <file> | reset]   diff: what differs from the defaults",
    "  oxidefox doctor [--fix] [--json]     check the engine, HUD, config, ports (--fix repairs what it can)",
    "  oxidefox doctor --security           security score out of 100, each lowered protection and its fix",
    "  oxidefox open <url>...               open pages (in the running window if any)",
    "  oxidefox tor [<url>] [--status [--json]] [--install]  open the official Tor Browser (installed separately), e.g. for .onion sites; --install uses winget",
    "  oxidefox agent-log [--limit N] [--json] [--clear]  what AI agents did through OxideFox (local log), newest first",
    "  oxidefox ai [status | key | forget | ask <words…>] [--json]  the AI assistant: provider, API key (stdin, encrypted), a question",
    "  oxidefox search <words…> [@alias | !all [--tabs]] [--print]  search in OxideFox from a terminal (@gh, @mdn, @crates…; !all: OxideFox Search, one merged list; --tabs: one tab per engine)",
    "  oxidefox dev [<folder>] [--json]  local dev servers, Docker containers and their ports, Git state of a folder",
    "  oxidefox logs [--lines <n>] [--path] [--audit] [--report] [--follow] show the end of the launch log",
    "                         (--audit: the sensitive calls instead: keys, protection, agents, updates;",
    "                          --report: versions, crash counter and log end, redacted, for a bug report;",
    "                          --follow: then print what is added, until Ctrl+C)",
    "  oxidefox shortcuts [--desktop] [--remove]",
    "  oxidefox default-browser [--status] [--remove]",
    "  oxidefox backup [list | now | verify [name] | restore <name> | bookmarks <name>]   profile backups",
    "    export <name|latest> [file] packs a backup and the settings into one .tar.gz for another PC;",
    "    export --full [file] packs the whole profile (extensions, site data; no caches);",
    "    import <file> adds a backup (checked, nothing restored until backup restore)",
    "    or puts a full profile in place, the previous one kept aside",
    "  oxidefox cache [size | clear]        weight of the rebuildable caches, or delete them",
    "  oxidefox memory [--json] [--watch]   memory used by the running browser (--watch: every 2 s until Ctrl+C)",
    "  oxidefox install [--desktop]         install this folder for the current user (no admin rights; /S also works)",
    "  oxidefox uninstall [--delete-data] [--yes]  remove OxideFox (profiles kept unless --delete-data)",
    "  (status, version, doctor, users list, backup list and cache size take --json)",
    "  oxidefox import-firefox [--list] [--from <profile dir>]",
    "                                       bookmarks, history, passwords, cookies from Firefox",
    "  oxidefox update [--check|--previous] download and install the newest (or previous) release",
    "  oxidefox repair                      download this version again and reinstall it",
    "  oxidefox profile-reset               move the profile aside, start fresh",
    "  oxidefox users [list | new <name> [--desktop] [--preset <name>] | copy <from> <name> | guest | remove <name> [--delete-data]]",
    "                                       separate OxideFox profiles (Perso, Travail…) and their sizes",
    "  oxidefox version                     launcher, engine and HUD versions, folders",
    "  oxidefox help [command]              this text, or the usage of one command",
    "  oxidefox completions <bash | powershell>   tab completion for your shell",
    "  oxidefox policies [admx <folder>]    settings an administrator imposes (Group Policy, /etc/oxidefox/policies.json),",
    "                                       or write the OxideFox.admx / .adml Group Policy template",
    "",
    "Exit codes: 0 success, 1 failure, 2 wrong usage (launch returns the engine's code).",
];

/// Parsed command-line arguments: `(--flag value pairs, positionals)`.
pub(crate) type ParsedArgs = (Vec<(String, String)>, Vec<String>);

/// Pull `--flag value` pairs out of `rest`; returns `(flags, positionals)`.
/// Flags listed in `switches` take no value.
pub(crate) fn parse_flags(rest: &[String], switches: &[&str]) -> Result<ParsedArgs, String> {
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

fn cmd_status(rest: &[String]) -> ExitCode {
    let (flags, _) = match parse_flags(rest, &["--json"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    let registry = CapabilityRegistry::with_builtin_slots();
    if flag(&flags, "--json").is_some() {
        let slots = registry
            .slot_ids()
            .iter()
            .filter_map(|id| registry.get(id))
            .map(|h| {
                Json::obj(vec![
                    ("id", Json::String(h.id().to_string())),
                    ("name", Json::String(h.name().to_string())),
                    ("shortcut", Json::String(h.keyboard_shortcut().to_string())),
                    ("summary", Json::String(h.summary().to_string())),
                ])
            })
            .collect();
        println!(
            "{}",
            Json::obj(vec![
                ("runtime", Json::String(env!("CARGO_PKG_VERSION").into())),
                ("daemon_port", Json::Number(f64::from(DEFAULT_DAEMON_PORT))),
                ("rdp_port", Json::Number(f64::from(DEFAULT_RDP_PORT))),
                ("capabilities", Json::Array(slots)),
            ])
        );
        return ExitCode::SUCCESS;
    }
    println!("OxideFox daemon status");
    println!("----------------------");
    println!("  runtime        : oxidefox {}", env!("CARGO_PKG_VERSION"));
    println!("  daemon_up      : yes (in-process)");
    println!("  ipc_port       : {DEFAULT_DAEMON_PORT} (gecko debugger: {DEFAULT_RDP_PORT})");
    println!("  capabilities   : {} slots", registry.len());
    println!();
    println!("Capability table (m01–m15):");
    println!("  {:<5} {:<26} {:<16} SUMMARY", "ID", "NAME", "SHORTCUT");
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
    let mut server = Server::with_config(
        registry,
        ServerConfig {
            port,
            allowed_origins,
        },
    );
    if let Some(token) = flag(&flags, "--token") {
        server = server.with_client_token(token.to_string());
    }
    match server.serve(listener) {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("serve error: {err}");
            ExitCode::FAILURE
        }
    }
}

/// Delay between two connection attempts to a daemon that is starting.
const CONNECT_RETRY: Duration = Duration::from_millis(100);
/// How long a single JSON-RPC call may take (a capability can be slow).
const CALL_TIMEOUT: Duration = Duration::from_secs(30);

/// How long to wait for `method`'s answer: an agent's request waits for the
/// user (`timeoutMs`, 120 s by default) plus a margin.
fn call_timeout(method: &str, params: &Json) -> Duration {
    if method != "browser.agent.act" {
        return CALL_TIMEOUT;
    }
    let ms = match params.get("timeoutMs") {
        Some(Json::Number(ms)) if *ms > 0.0 => ms.min(600_000.0) as u64,
        _ => 120_000,
    };
    Duration::from_millis(ms) + Duration::from_secs(10)
}

/// The client token the running browser wrote (`daemon_token` on), if any.
fn daemon_token(flags: &[(String, String)]) -> Option<String> {
    if let Some(token) = flag(flags, "--token") {
        return Some(token.to_string());
    }
    let env = |name: &str| std::env::var(name).ok();
    let file = flag(flags, "--config")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| config::config_path(&launch::data_dir(&env)))
        .with_file_name(launch::DAEMON_TOKEN_FILE);
    std::fs::read_to_string(file)
        .ok()
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
}

/// Send one line-protocol request to `127.0.0.1:port`, retrying the connect
/// until `wait` has elapsed; with `token`, authenticate first.
fn call_daemon(
    port: u16,
    method: &str,
    params: Json,
    wait: Duration,
    token: Option<&str>,
) -> Result<Json, String> {
    let start = Instant::now();
    let stream = loop {
        match TcpStream::connect(("127.0.0.1", port)) {
            Ok(s) => break s,
            Err(err) if start.elapsed() >= wait => {
                return Err(format!("no daemon on 127.0.0.1:{port}: {err}"))
            }
            Err(_) => std::thread::sleep(CONNECT_RETRY),
        }
    };
    let _ = stream.set_read_timeout(Some(call_timeout(method, &params)));
    let request = Json::obj(vec![
        ("jsonrpc", Json::String("2.0".into())),
        ("id", Json::Number(1.0)),
        ("method", Json::String(method.into())),
        ("params", params),
    ]);
    let mut writer = stream.try_clone().map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    if let Some(token) = token {
        let auth = Json::obj(vec![
            ("jsonrpc", Json::String("2.0".into())),
            ("id", Json::Number(0.0)),
            ("method", Json::String("auth".into())),
            (
                "params",
                Json::obj(vec![("token", Json::String(token.into()))]),
            ),
        ]);
        writer
            .write_all(format!("{}\n", auth).as_bytes())
            .map_err(|e| e.to_string())?;
        reader.read_line(&mut line).map_err(|e| e.to_string())?;
        if !line.contains("authorized") {
            return Json::parse(line.trim()).map_err(|e| format!("bad reply: {e}"));
        }
        line.clear();
    }
    writer
        .write_all(format!("{}\n", request).as_bytes())
        .map_err(|e| e.to_string())?;
    reader.read_line(&mut line).map_err(|e| e.to_string())?;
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
    let token = daemon_token(&flags);
    match call_daemon(port, method, params, wait, token.as_deref()) {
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
// Tests change one setting at a time on top of the defaults, for readability.
#[allow(clippy::field_reassign_with_default)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn an_agent_request_waits_for_the_user() {
        assert_eq!(call_timeout("ping", &Json::Null), CALL_TIMEOUT);
        assert_eq!(
            call_timeout("browser.agent.act", &Json::Null),
            Duration::from_secs(130)
        );
        let params = Json::parse(r#"{"timeoutMs": 5000}"#).unwrap();
        assert_eq!(
            call_timeout("browser.agent.act", &params),
            Duration::from_secs(15)
        );
    }

    #[test]
    fn every_command_has_usage_and_typos_get_a_suggestion() {
        for command in COMMANDS {
            assert!(
                !command_help(command).is_empty(),
                "{command} is missing from USAGE"
            );
        }
        assert_eq!(
            command_help("launch").len(),
            3,
            "continuation lines are included"
        );
        assert!(command_help("profile").is_empty(), "no partial-word match");
        assert_eq!(closest_command("lauch"), Some("launch"));
        assert_eq!(closest_command("DOCTOR"), Some("doctor"));
        assert_eq!(closest_command("back"), Some("backup"));
        assert_eq!(closest_command("xyzzy"), None);
        assert_eq!(edit_distance("kitten", "sitting"), 3);
    }

    #[test]
    fn every_dispatched_command_is_listed_for_help_and_completion() {
        let source = include_str!("main.rs");
        let mut count = 0;
        for line in source.lines() {
            let line = line.trim_start();
            let Some(rest) = line.strip_prefix('"') else {
                continue;
            };
            let Some((name, tail)) = rest.split_once('"') else {
                continue;
            };
            let tail = tail.trim_start();
            if tail.starts_with("=> commands::cmd_") || tail.starts_with("=> cmd_") {
                count += 1;
                assert!(COMMANDS.contains(&name), "{name} is not in COMMANDS");
            }
        }
        assert!(count >= 25, "{count}");
    }

    #[test]
    fn completion_scripts_list_every_command() {
        for shell in ["bash", "powershell"] {
            let script = completion_script(shell, "oxidefox-cli").unwrap();
            for command in COMMANDS {
                assert!(script.contains(command), "{shell} misses {command}");
            }
        }
        assert!(completion_script("bash", "oxidefox-cli")
            .unwrap()
            .contains("complete -F _oxidefox_cli oxidefox-cli"));
        assert!(completion_script("fish", "x").is_none());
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
        let reply = call_daemon(port, "ping", Json::Null, Duration::from_secs(2), None).unwrap();
        assert_eq!(reply["result"], Json::String("pong".into()));
    }
}
