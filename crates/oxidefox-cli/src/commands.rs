//! The browser-level subcommands of `oxidefox`. `launch` and `config` are
//! here; the others are grouped by what they deal with: [`doctor`],
//! [`install`] (install, repair, shortcuts, default browser, version),
//! [`storage`] (memory, cache, profile reset, backup, update), [`logs`] and
//! [`tools`] (users, open, search, agent log, Tor, dev, AI).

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

mod doctor;
mod install;
mod logs;
mod storage;
mod tools;

pub use doctor::*;
pub use install::*;
pub use logs::*;
pub use storage::*;
pub use tools::*;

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
