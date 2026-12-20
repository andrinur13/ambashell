//! Exercises the real PTY path end to end: spawns a process on a real pty,
//! writes to it, reads its output back, resizes it, and kills it.
//! No Tauri app and no network needed.
//!
//! Unix-only: these drive /bin/sh and stty. The PTY layer itself is
//! cross-platform, and the argument and prompt rules are covered by the unit
//! tests in session.rs, which do run everywhere.
#![cfg(unix)]

use portable_pty::{CommandBuilder, PtySize, native_pty_system};
use std::io::{Read, Write};
use std::time::{Duration, Instant};

fn read_until(reader: &mut Box<dyn Read + Send>, needle: &str, timeout: Duration) -> String {
    let start = Instant::now();
    let mut acc = String::new();
    let mut buf = [0u8; 4096];
    while start.elapsed() < timeout {
        match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                acc.push_str(&String::from_utf8_lossy(&buf[..n]));
                if acc.contains(needle) {
                    return acc;
                }
            }
            Err(_) => break,
        }
    }
    acc
}

#[test]
fn pty_round_trips_a_real_shell() {
    let pty = native_pty_system()
        .openpty(PtySize {
            rows: 24,
            cols: 80,
            pixel_width: 0,
            pixel_height: 0,
        })
        .expect("openpty");
    let mut cmd = CommandBuilder::new("/bin/sh");
    cmd.env("PS1", "");
    let mut child = pty.slave.spawn_command(cmd).expect("spawn shell");
    drop(pty.slave);

    let mut reader = pty.master.try_clone_reader().expect("reader");
    let mut writer = pty.master.take_writer().expect("writer");

    // Output flows back through the pty.
    writer.write_all(b"echo AMBASHELL_OK\n").unwrap();
    writer.flush().unwrap();
    let out = read_until(&mut reader, "AMBASHELL_OK", Duration::from_secs(10));
    assert!(
        out.contains("AMBASHELL_OK"),
        "pty output missing, got: {out:?}"
    );

    // UTF-8 survives the byte-oriented path.
    writer
        .write_all("echo 'héllo 日本 ✓'\n".as_bytes())
        .unwrap();
    writer.flush().unwrap();
    let utf8 = read_until(&mut reader, "日本", Duration::from_secs(10));
    assert!(utf8.contains("héllo") && utf8.contains("日本") && utf8.contains('✓'));

    // Resize reaches the child.
    pty.master
        .resize(PtySize {
            rows: 40,
            cols: 120,
            pixel_width: 0,
            pixel_height: 0,
        })
        .expect("resize");
    writer.write_all(b"stty size\n").unwrap();
    writer.flush().unwrap();
    let size = read_until(&mut reader, "40 120", Duration::from_secs(10));
    assert!(
        size.contains("40 120"),
        "resize not seen by child, got: {size:?}"
    );

    child.kill().expect("kill");
    child.wait().expect("wait");
}

#[test]
fn ssh_binary_runs_under_a_pty_and_reports_failure() {
    // A connection to a closed port must surface ssh's own error, proving the
    // real ssh binary is driven (not simulated) and failures reach the terminal.
    let pty = native_pty_system()
        .openpty(PtySize {
            rows: 24,
            cols: 80,
            pixel_width: 0,
            pixel_height: 0,
        })
        .expect("openpty");
    let mut cmd = CommandBuilder::new("ssh");
    for arg in [
        "-tt",
        "-p",
        "1",
        "-o",
        "ConnectTimeout=5",
        "-o",
        "BatchMode=yes",
        "--",
        "nobody@127.0.0.1",
    ] {
        cmd.arg(arg);
    }
    let mut child = pty.slave.spawn_command(cmd).expect("spawn ssh");
    drop(pty.slave);

    let mut reader = pty.master.try_clone_reader().expect("reader");
    let out = read_until(&mut reader, "onnect", Duration::from_secs(20));
    let _ = child.kill();
    let _ = child.wait();
    assert!(
        out.to_lowercase().contains("connect") || out.to_lowercase().contains("refused"),
        "expected ssh connection error on the pty, got: {out:?}"
    );
}

/// Mirrors the backend's prompt rule. Kept in step with `ends_with_prompt`
/// in session.rs by the unit tests there; this asserts the behaviour that
/// matters at the session level.
fn looks_like_prompt(tail: &str) -> bool {
    const PROMPTS: [&str; 3] = ["password:", "passphrase for key", "password for "];
    let end = tail.trim_end_matches([' ', '\r', '\n', '\t']);
    let last_line = end.rsplit(['\n', '\r']).next().unwrap_or(end);
    last_line.ends_with(':') && PROMPTS.iter().any(|p| last_line.contains(p))
}

#[test]
fn stored_secret_answers_a_real_prompt_but_not_a_spoofed_one() {
    // A program that prompts the way ssh does: no newline, then it reads.
    let pty = native_pty_system()
        .openpty(PtySize {
            rows: 24,
            cols: 80,
            pixel_width: 0,
            pixel_height: 0,
        })
        .expect("openpty");
    let mut cmd = CommandBuilder::new("/bin/sh");
    cmd.arg("-c");
    cmd.arg("printf \"me@host's password:\"; read -r got; echo \"GOT:[$got]\"");
    let mut child = pty.slave.spawn_command(cmd).expect("spawn");
    drop(pty.slave);

    let mut reader = pty.master.try_clone_reader().expect("reader");
    let mut writer = pty.master.take_writer().expect("writer");

    let seen = read_until(&mut reader, "password:", Duration::from_secs(10)).to_lowercase();
    assert!(
        looks_like_prompt(&seen),
        "a real ssh-style prompt must be recognised: {seen:?}"
    );

    writer.write_all(b"hunter2\n").unwrap();
    writer.flush().unwrap();
    let echoed = read_until(&mut reader, "GOT:[", Duration::from_secs(10));
    assert!(
        echoed.contains("GOT:[hunter2]"),
        "secret did not reach the child: {echoed:?}"
    );

    let _ = child.kill();
    let _ = child.wait();

    // Output a logged-in server fully controls must never qualify, or it could
    // harvest the stored password after authentication succeeded.
    for spoof in [
        "Last login: Tue\r\nPlease reset your password: see wiki\r\n$ ",
        "$ echo \"password:\"\r\npassword:\r\n$ ",
        "welcome! password: incorrect\r\nbash-5.2$ ",
    ] {
        assert!(
            !looks_like_prompt(&spoof.to_lowercase()),
            "remote output must not pass as a prompt: {spoof:?}"
        );
    }
}
