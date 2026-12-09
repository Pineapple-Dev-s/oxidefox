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
