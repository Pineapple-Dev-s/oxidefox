//! `oxidefox <command> --help` prints that command's usage instead of an
//! option error, and a mistyped settings key gets a suggestion.

use std::process::Command;

fn run(args: &[&str]) -> (bool, String, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_oxidefox"))
        .args(args)
        // A throw-away data folder: nothing touches the real settings.
        .env(
            "OXIDEFOX_HOME",
            std::env::temp_dir().join(format!("oxidefox-help-{}", std::process::id())),
        )
        .output()
        .expect("run oxidefox");
    (
        out.status.success(),
        String::from_utf8_lossy(&out.stdout).into_owned(),
        String::from_utf8_lossy(&out.stderr).into_owned(),
    )
}

#[test]
fn help_after_a_command_shows_its_usage() {
    for command in ["backup", "logs", "memory", "config", "users", "search"] {
        for flag in ["--help", "-h"] {
            let (ok, stdout, stderr) = run(&[command, flag]);
            assert!(ok, "{command} {flag}: {stderr}");
            assert!(stdout.starts_with("Usage:"), "{command} {flag}: {stdout}");
            assert!(
                stdout.contains(&format!(" {command}")),
                "{command} {flag}: {stdout}"
            );
        }
    }
}

#[test]
fn a_mistyped_settings_key_is_corrected() {
    let (ok, _, stderr) = run(&["config", "get", "memmory"]);
    assert!(!ok);
    assert!(stderr.contains("did you mean 'memory'"), "{stderr}");
}

#[test]
fn the_crash_report_takes_secrets_out_of_the_launch_log() {
    let home = std::env::temp_dir().join(format!("oxidefox-report-{}", std::process::id()));
    std::fs::create_dir_all(&home).expect("data folder");
    std::fs::write(
        home.join("launch.log"),
        "10:00:01 opened https://bank.example/account?id=9\n10:00:02 ai key=sk-12345 for jean@mail.fr\n",
    )
    .expect("log");
    let out = Command::new(env!("CARGO_BIN_EXE_oxidefox"))
        .args(["logs", "--report"])
        .env("OXIDEFOX_HOME", &home)
        .output()
        .expect("run oxidefox");
    let _ = std::fs::remove_dir_all(&home);
    let text = String::from_utf8_lossy(&out.stdout);
    assert!(out.status.success(), "{text}");
    assert!(text.starts_with("### OxideFox report"), "{text}");
    assert!(text.contains("start-up crashes in a row: 0"), "{text}");
    assert!(text.contains("opened https://bank.example/…"), "{text}");
    assert!(text.contains("ai key=<hidden> for <email>"), "{text}");
    for secret in ["account?id=9", "sk-12345", "jean@mail.fr"] {
        assert!(!text.contains(secret), "{secret} leaked: {text}");
    }
}

/// The exit statuses documented in USAGE.md › Exit status: 2 for a usage
/// error — every command refuses an option it does not know.
#[test]
fn every_command_answers_an_unknown_option_with_status_2() {
    let commands = [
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
        "shortcuts",
        "default-browser",
        "profile-reset",
        "backup",
        "update",
        "repair",
        "users",
        "logs",
        "version",
        "open",
        "tor",
        "agent-log",
        "ai",
        "search",
        "dev",
        "cache",
        "memory",
        "install",
        "uninstall",
        "import-firefox",
        "completions",
        "policies",
    ];
    let help = run(&["--help"]).1;
    for command in commands {
        assert!(help.contains(command), "{command} is in the help");
        let out = Command::new(env!("CARGO_BIN_EXE_oxidefox"))
            .args([command, "--no-such-option"])
            .env(
                "OXIDEFOX_HOME",
                std::env::temp_dir().join(format!("oxidefox-exit-{}", std::process::id())),
            )
            .output()
            .expect("run oxidefox");
        assert_eq!(out.status.code(), Some(2), "{command} --no-such-option");
    }
    let status = |args: &[&str]| {
        Command::new(env!("CARGO_BIN_EXE_oxidefox"))
            .args(args)
            .env(
                "OXIDEFOX_HOME",
                std::env::temp_dir().join(format!("oxidefox-exit-{}", std::process::id())),
            )
            .output()
            .expect("run oxidefox")
            .status
            .code()
    };
    assert_eq!(status(&["no-such-command"]), Some(2), "unknown command");
    assert_eq!(
        status(&["config", "get", "memmory"]),
        Some(2),
        "unknown settings key"
    );
    assert_eq!(status(&[]), Some(1), "no command: the help, status 1");
    assert_eq!(status(&["--version"]), Some(0));
    assert_eq!(status(&["capabilities"]), Some(0));
}
