//! `oxidefox logs` and crash reports.

#[allow(unused_imports)]
use super::*;

/// The last `count` lines of `text`.
pub fn tail_lines(text: &str, count: usize) -> Vec<&str> {
    let lines: Vec<&str> = text.lines().collect();
    lines[lines.len().saturating_sub(count)..].to_vec()
}

/// `oxidefox logs [--lines <n>] [--path] [--audit] [--report] [--follow]`: print the
/// end of the browser's launch log (`launch.log` in the data folder), the
/// first thing to read when OxideFox does not start.
pub fn cmd_logs(rest: &[String]) -> ExitCode {
    let (flags, _) = match parse_flags(rest, &["--path", "--audit", "--report", "--follow"]) {
        Ok(parsed) => parsed,
        Err(err) => return usage_error(&err),
    };
    if flag(&flags, "--report").is_some() {
        print!("{}", crash_report());
        return ExitCode::SUCCESS;
    }
    let audit = flag(&flags, "--audit").is_some();
    let log = launch::data_dir(&env_var).join(if audit {
        oxidefox_cli::audit::FILE
    } else {
        "launch.log"
    });
    if flag(&flags, "--path").is_some() {
        println!("{}", log.display());
        return ExitCode::SUCCESS;
    }
    let count = match flag(&flags, "--lines").map(|n| n.parse::<usize>()) {
        None => 40,
        Some(Ok(n)) => n,
        Some(Err(_)) => return usage_error("--lines needs a number"),
    };
    if audit {
        let lines = oxidefox_cli::audit::read(&launch::data_dir(&env_var), count);
        println!("== {} ==", log.display());
        if lines.is_empty() {
            println!("no sensitive call recorded yet");
        }
        for line in lines {
            println!("{line}");
        }
        return ExitCode::SUCCESS;
    }
    let follow = flag(&flags, "--follow").is_some();
    match fs::read(&log) {
        Ok(bytes) => {
            let text = String::from_utf8_lossy(&bytes);
            println!("== {} ==", log.display());
            for line in tail_lines(&text, count) {
                println!("{line}");
            }
            if follow {
                // Until Ctrl+C: what the launcher adds, twice a second.
                let mut offset = bytes.len() as u64;
                loop {
                    std::thread::sleep(std::time::Duration::from_millis(500));
                    match follow_step(&log, offset) {
                        Ok((text, next)) => {
                            print!("{text}");
                            let _ = std::io::Write::flush(&mut std::io::stdout());
                            offset = next;
                        }
                        // Gone for a moment (rotated, being rewritten).
                        Err(_) => offset = 0,
                    }
                }
            }
            ExitCode::SUCCESS
        }
        Err(_) => {
            println!(
                "no launch log yet at {} (OxideFox has not been started by OxideFox.exe on this account)",
                log.display()
            );
            ExitCode::SUCCESS
        }
    }
}

/// One step of `logs --follow`: the text added to `path` since `offset`
/// and the new offset. A file shorter than `offset` was rotated or
/// rewritten: it is read again from the start.
pub fn follow_step(path: &Path, offset: u64) -> std::io::Result<(String, u64)> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = fs::File::open(path)?;
    let len = file.metadata()?.len();
    let from = if len < offset { 0 } else { offset };
    if len == from {
        return Ok((String::new(), from));
    }
    file.seek(SeekFrom::Start(from))?;
    let mut bytes = Vec::new();
    file.take(len - from).read_to_end(&mut bytes)?;
    Ok((String::from_utf8_lossy(&bytes).into_owned(), len))
}

/// A report to paste in a bug report after a crash: versions, the start-up
/// crash counter and the end of the launch log, with the home folder,
/// account name, e-mail addresses, URL paths and secrets taken out
/// ([`resilience::redact_line`]). Nothing is sent anywhere.
pub(crate) fn crash_report() -> String {
    let data = launch::data_dir(&env_var);
    let home = env_var("USERPROFILE")
        .or_else(|| env_var("HOME"))
        .unwrap_or_default();
    let user = env_var("USERNAME")
        .or_else(|| env_var("USER"))
        .unwrap_or_default();
    let engine = launch::find_engine(None)
        .ok()
        .and_then(|engine| {
            engine
                .dir()
                .and_then(|d| fs::read_to_string(d.join("application.ini")).ok())
        })
        .and_then(|ini| {
            ini.lines()
                .find_map(|l| l.strip_prefix("Version=").map(str::to_string))
        })
        .unwrap_or_else(|| "not found".into());
    let hud = profile::default_extension_dir()
        .and_then(|dir| hud_version(&dir))
        .unwrap_or_else(|| "not found".into());
    let guard = CrashGuard::new(&data);
    let mut out = String::new();
    out.push_str("### OxideFox report\n\n");
    out.push_str(&format!(
        "- OxideFox {} (launcher {}, {}-{})\n",
        personalize::release_version(),
        env!("CARGO_PKG_VERSION"),
        env::consts::OS,
        env::consts::ARCH
    ));
    out.push_str(&format!("- engine: Gecko {engine}; HUD: {hud}\n"));
    out.push_str(&format!(
        "- start-up crashes in a row: {}{}\n",
        guard.failures(),
        if guard.safe_mode() {
            " (the next start uses safe mode)"
        } else {
            ""
        }
    ));
    out.push_str("\nEnd of launch.log (home folder, account name, e-mail addresses, page addresses and secrets removed):\n\n```\n");
    match fs::read(data.join("launch.log")) {
        Ok(bytes) => {
            let text = String::from_utf8_lossy(&bytes);
            for line in tail_lines(&text, 60) {
                out.push_str(&resilience::redact_line(line, &home, &user));
                out.push('\n');
            }
        }
        Err(_) => out.push_str("(no launch log yet)\n"),
    }
    out.push_str("```\n\nRead it before you paste it: https://github.com/Pineapple-Dev-s/oxidefox/issues/new?template=bug_report.yml\n");
    out
}
