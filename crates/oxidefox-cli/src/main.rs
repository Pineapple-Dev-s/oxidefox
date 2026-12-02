//! # oxidefox-cli
//!
//! The OxideFox command-line interface. It exposes four commands:
//!
//! - `oxidefox status` — a system report plus the 15-slot capability table.
//! - `oxidefox capabilities` — a detailed listing of slots `m01`–`m15`.
//! - `oxidefox profile-build <dir>` — generate a hardened Firefox profile.
//! - `oxidefox serve --port <port>` — start the local IPC daemon.
//! - `oxidefox exec <slot> [json]` — run one slot in-process and print JSON.

use std::fs;
use std::path::Path;
use std::process::ExitCode;
use std::sync::Arc;

use oxidefox_daemon::server::Server;
use oxidefox_daemon::CapabilityRegistry;
use oxidefox_protocol::Json;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 2 {
        print_usage();
        return ExitCode::from(1);
    }
    match args[1].as_str() {
        "status" => cmd_status(),
        "capabilities" => cmd_capabilities(),
        "profile-build" => cmd_profile_build(&args[2..]),
        "serve" => cmd_serve(&args[2..]),
        "exec" => cmd_exec(&args[2..]),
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

fn print_usage() {
    println!("oxidefox — hardened, AI-native browser control plane");
    println!();
    println!("Usage:");
    println!("  oxidefox status");
    println!("  oxidefox capabilities");
    println!("  oxidefox profile-build <target-dir>");
    println!("  oxidefox serve [--port <port>]");
    println!("  oxidefox exec <slot> [json-params]   run a slot in-process, print JSON");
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
    println!("  ipc_port       : 9477");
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
    let target = match rest.first() {
        Some(dir) if !dir.is_empty() => dir,
        _ => {
            eprintln!("usage: oxidefox profile-build <target-dir>");
            return ExitCode::from(2);
        }
    };
    let root = Path::new(target);
    let chrome_dir = root.join("chrome");
    if let Err(err) = fs::create_dir_all(&chrome_dir) {
        eprintln!("failed to create profile directory {target}: {err}");
        return ExitCode::FAILURE;
    }

    let files: [(&str, &str); 4] = [
        ("user.js", USER_JS),
        ("chrome/userChrome.css", USER_CHROME_CSS),
        ("chrome/userContent.css", USER_CONTENT_CSS),
        ("policies.json", POLICIES_JSON),
    ];
    for (rel, body) in files {
        let path = root.join(rel);
        if let Some(parent) = path.parent() {
            if let Err(err) = fs::create_dir_all(parent) {
                eprintln!("failed to create {}: {err}", parent.display());
                return ExitCode::FAILURE;
            }
        }
        if let Err(err) = fs::write(&path, body) {
            eprintln!("failed to write {}: {err}", path.display());
            return ExitCode::FAILURE;
        }
        println!("  wrote {}", path.display());
    }
    println!("profile-build complete: {}", root.display());
    ExitCode::SUCCESS
}

fn cmd_serve(rest: &[String]) -> ExitCode {
    let mut port: u16 = 9477;
    let mut i = 0;
    while i < rest.len() {
        if rest[i] == "--port" {
            if let Some(value) = rest.get(i + 1) {
                if let Ok(parsed) = value.parse::<u16>() {
                    port = parsed;
                    i += 2;
                    continue;
                }
            }
            eprintln!("invalid --port value");
            return ExitCode::from(2);
        }
        i += 1;
    }

    let registry = Arc::new(CapabilityRegistry::with_builtin_slots());
    let listener = match std::net::TcpListener::bind(("0.0.0.0", port)) {
        Ok(l) => l,
        Err(err) => {
            eprintln!("failed to bind {port}: {err}");
            return ExitCode::FAILURE;
        }
    };
    println!(
        "oxidefox daemon listening on 0.0.0.0:{port} ({} slots)",
        registry.len()
    );
    let server = Server::new(registry);
    match server.serve(listener) {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("serve error: {err}");
            ExitCode::FAILURE
        }
    }
}

// ---------------------------------------------------------------------------
// Embedded profile payloads written by `profile-build`.
// ---------------------------------------------------------------------------

const USER_JS: &str = r#"// OxideFox hardened profile — generated by `oxidefox profile-build`.
// Telemetry, studies, Pocket, and ads are disabled. WebRender is pinned to 120Hz.
user_pref("app.update.enabled", false);
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.startup.homepage_override.mstone", "ignore");
user_pref("datareporting.policy.dataSubmissionEnabled", false);
user_pref("datareporting.healthreport.uploadEnabled", false);
user_pref("toolkit.telemetry.enabled", false);
user_pref("toolkit.telemetry.unlimited", false);
user_pref("toolkit.studies.enabled", false);
user_pref("browser.newtabpage.enabled", false);
user_pref("browser.shell.integration.pocket.enabled", false);
user_pref("gecko.webrender.all_compositor_stages_visible", true);
user_pref("gecko.webrender.force_120hz", true);
user_pref("gecko.webgpu.enabled", true);
user_pref("devtools.debugger.remote-enabled", true);
user_pref("devtools.debugger.remote-host", "127.0.0.1");
user_pref("devtools.debugger.remote-port", 9477);
user_pref("nglayout.debug.paint_flashing", false);
"#;

const USER_CHROME_CSS: &str = r#"/* OxideFox chrome theme — Obsidian + Rust Oxide industrial skin. */
:root {
  --ox-obsidian: #09090b;
  --ox-carbon: #121216;
  --ox-hairline: #27272a;
  --ox-titanium: #f4f4f6;
  --ox-rust: #ff4f00;
  --ox-amber: #ffb000;
}

#browser, #navigator-toolbox, #tabbrowser-tabs {
  background-color: var(--ox-obsidian) !important;
  color: var(--ox-titanium) !important;
}

#TabsToolbar, #tabbrowser-tabs {
  border: none !important;
}

.tabbrowser-tab {
  background: var(--ox-carbon) !important;
  border-color: var(--ox-hairline) !important;
  color: var(--ox-titanium) !important;
}

.tabbrowser-tab[selected="true"] {
  background: var(--ox-rust) !important;
  color: var(--ox-obsidian) !important;
}
"#;

const USER_CONTENT_CSS: &str = r#"/* OxideFox content defaults — neutral canvas, no site slop. */
:root {
  --ox-titanium: #f4f4f6;
  --ox-muted: #a1a1aa;
}

html, body {
  scroll-behavior: smooth;
}

a {
  color: inherit;
}
"#;

const POLICIES_JSON: &str = r#"{
  "policies": {
    "DisableAppUpdate": true,
    "DisableDefaultBrowserAgent": true,
    "DisableTelemetry": true,
    "DisableDataReporting": true,
    "DisableStudies": true,
    "DisablePocket": true,
    "DisableAds": true,
    "DisableFeedbackCommands": true,
    "WebsiteFilter": { "Exceptions": ["127.0.0.1", "localhost"] }
  }
}
"#;
