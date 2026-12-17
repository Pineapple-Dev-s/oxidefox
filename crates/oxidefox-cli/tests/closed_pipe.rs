//! `oxidefox help | head -1` must not print a panic when `head` closes the
//! pipe early.

use std::process::{Command, Stdio};

#[test]
fn a_closed_stdout_is_not_a_crash() {
    let mut child = Command::new(env!("CARGO_BIN_EXE_oxidefox"))
        .arg("help")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("start oxidefox");
    // Close the reading end before the help is written.
    drop(child.stdout.take());
    let output = child.wait_with_output().expect("wait for oxidefox");
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(!stderr.contains("panicked"), "{stderr}");
    assert!(output.status.success(), "{:?}", output.status);
}
