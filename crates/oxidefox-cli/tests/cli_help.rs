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
