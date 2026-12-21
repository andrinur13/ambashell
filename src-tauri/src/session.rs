//! PTY-backed session management: local shells and SSH connections.
//!
//! Every session owns one PTY pair and one child process. Output is streamed to
//! the frontend as base64 chunks so that multi-byte UTF-8 sequences split across
//! reads stay intact (xterm.js reassembles byte writes correctly).

use anyhow::{Context, Result, anyhow};
use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use parking_lot::Mutex;
use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::Serialize;
use std::collections::HashMap;
use std::io::Write;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// Prompt fragments OpenSSH writes to the TTY when it wants a secret.
const SECRET_PROMPTS: [&str; 3] = ["password:", "passphrase for key", "password for "];

/// How long after spawn a stored secret may still be injected.
///
/// OpenSSH asks within moments of connecting. Later than this, the remote side
/// owns the terminal and anything resembling a prompt is its own output, so
/// the secret is dropped and the user types into the terminal instead.
const AUTH_WINDOW: Duration = Duration::from_secs(60);

/// How much recent output the prompt scanner keeps, in bytes.
const TAIL_BYTES: usize = 512;

/// True when `tail` ends in a password or passphrase prompt ssh is waiting on.
///
/// A real prompt is the last thing written and ends in a colon, because ssh
/// emits it and blocks with no newline after:
///
/// ```text
/// deploy@example.com's password:
/// Enter passphrase for key '/home/me/.ssh/id_ed25519':
/// ```
///
/// Only the final line is considered. Matching anywhere in the window would
/// let a login banner or a MOTD pass itself off as a prompt. This narrows who
/// can trigger an injection but cannot by itself prove the local ssh client
/// wrote the line, which is why `AUTH_WINDOW` bounds it in time as well.
fn ends_with_prompt(tail: &str) -> bool {
    let end = tail.trim_end_matches([' ', '\r', '\n', '\t']);
    let last_line = end.rsplit(['\n', '\r']).next().unwrap_or(end);
    last_line.ends_with(':') && SECRET_PROMPTS.iter().any(|p| last_line.contains(p))
}

/// Keeps the last `TAIL_BYTES` of output, cutting on a char boundary.
/// Cutting at a raw byte offset panics on multi-byte output such as a
/// localized login banner.
fn trim_tail(tail: &mut String) {
    if tail.len() <= TAIL_BYTES {
        return;
    }
    let target = tail.len() - TAIL_BYTES;
    let cut = (target..=tail.len())
        .find(|i| tail.is_char_boundary(*i))
        .unwrap_or(tail.len());
    *tail = tail.split_off(cut);
}

/// Shared so the reader thread can answer an authentication prompt without
/// racing the user's own keystrokes.
type SharedWriter = Arc<Mutex<Box<dyn Write + Send>>>;

pub struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: SharedWriter,
    child: Box<dyn Child + Send + Sync>,
}

#[derive(Default)]
pub struct Sessions(pub Mutex<HashMap<String, Session>>);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OutputEvent {
    id: String,
    /// base64-encoded raw PTY bytes
    data: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExitEvent {
    id: String,
    code: Option<u32>,
}

/// Parameters for an SSH session. Every field is passed to `ssh` as a distinct
/// argv entry; nothing is ever interpolated into a shell command line.
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshParams {
    pub hostname: String,
    pub username: String,
    pub port: u16,
    #[serde(default)]
    pub key_path: Option<String>,
    #[serde(default)]
    pub jump_host: Option<String>,
    /// "agent" | "key" | "password"
    pub auth_method: String,
}

/// A hostname, username or jump spec is unusable if it is empty, carries
/// whitespace or a NUL, or could be read as an option. None of these ever
/// legitimately contain a space, so the strict rule costs nothing.
fn bad(s: &str) -> bool {
    s.is_empty() || s.starts_with('-') || s.contains(|c: char| c.is_whitespace() || c == '\0')
}

/// A file path is different: it is passed as its own argv entry, never through
/// a shell, so a space in it is harmless and common — "Application Support"
/// alone makes every macOS app-managed key contain one. Only an
/// option-lookalike or an embedded NUL is rejected.
fn bad_path(s: &str) -> bool {
    s.is_empty() || s.starts_with('-') || s.contains('\0')
}

fn validate(params: &SshParams) -> Result<()> {
    if bad(&params.hostname) {
        return Err(anyhow!("invalid hostname"));
    }
    if bad(&params.username) {
        return Err(anyhow!("invalid username"));
    }
    if params.port == 0 {
        return Err(anyhow!("invalid port"));
    }
    if let Some(j) = &params.jump_host
        && bad(j)
    {
        return Err(anyhow!("invalid jump host"));
    }
    if let Some(k) = &params.key_path
        && bad_path(k)
    {
        return Err(anyhow!("invalid key path"));
    }
    Ok(())
}

pub fn ssh_command(params: &SshParams) -> Result<CommandBuilder> {
    validate(params)?;
    let mut cmd = CommandBuilder::new("ssh");
    cmd.arg("-tt");
    cmd.arg("-p");
    cmd.arg(params.port.to_string());
    cmd.arg("-o");
    cmd.arg("ServerAliveInterval=30");
    // Host key verification stays on OpenSSH defaults; never disabled.
    if let Some(j) = &params.jump_host {
        cmd.arg("-J");
        cmd.arg(j);
    }
    match params.auth_method.as_str() {
        "key" => {
            let key = params
                .key_path
                .as_deref()
                .context("key auth requires a key path")?;
            cmd.arg("-i");
            cmd.arg(key);
            cmd.arg("-o");
            cmd.arg("IdentitiesOnly=yes");
        }
        "password" => {
            cmd.arg("-o");
            cmd.arg("PreferredAuthentications=password,keyboard-interactive");
            cmd.arg("-o");
            cmd.arg("PubkeyAuthentication=no");
        }
        _ => {}
    }
    cmd.arg("--");
    cmd.arg(format!("{}@{}", params.username, params.hostname));
    Ok(cmd)
}

fn shell_command() -> CommandBuilder {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".into());
    let mut cmd = CommandBuilder::new(shell);
    cmd.arg("-l");
    if let Some(home) = dirs::home_dir() {
        cmd.cwd(home);
    }
    cmd
}

impl Sessions {
    pub fn spawn(
        &self,
        app: &AppHandle,
        id: String,
        cmd: CommandBuilder,
        cols: u16,
        rows: u16,
        secret: Option<String>,
    ) -> Result<()> {
        let pty = native_pty_system()
            .openpty(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| anyhow!("openpty failed: {e}"))?;
        let child = pty
            .slave
            .spawn_command(cmd)
            .map_err(|e| anyhow!("spawn failed: {e}"))?;
        drop(pty.slave);

        let mut reader = pty.master.try_clone_reader().map_err(|e| anyhow!("{e}"))?;
        let writer: SharedWriter = Arc::new(Mutex::new(
            pty.master.take_writer().map_err(|e| anyhow!("{e}"))?,
        ));

        self.0.lock().insert(
            id.clone(),
            Session {
                master: pty.master,
                writer: writer.clone(),
                child,
            },
        );

        let app = app.clone();
        std::thread::spawn(move || {
            use std::io::Read;
            let mut buf = [0u8; 8192];
            let mut tail = String::new();
            // Held only until it is typed or the window closes; without a
            // stored password there is nothing to scan for at all.
            let mut pending = secret;
            let started = Instant::now();
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let chunk = &buf[..n];
                        if pending.is_some() {
                            if started.elapsed() > AUTH_WINDOW {
                                pending = None;
                                tail.clear();
                            } else {
                                tail.push_str(&String::from_utf8_lossy(chunk).to_lowercase());
                                trim_tail(&mut tail);
                                if ends_with_prompt(&tail)
                                    && let Some(s) = pending.take()
                                {
                                    let mut w = writer.lock();
                                    let _ = w.write_all(s.as_bytes());
                                    let _ = w.write_all(b"\n");
                                    let _ = w.flush();
                                    tail.clear();
                                }
                            }
                        }
                        let _ = app.emit(
                            "pty://output",
                            OutputEvent {
                                id: id.clone(),
                                data: B64.encode(chunk),
                            },
                        );
                    }
                    Err(_) => break,
                }
            }
            let _ = app.emit(
                "pty://exit",
                ExitEvent {
                    id: id.clone(),
                    code: None,
                },
            );
        });
        Ok(())
    }

    pub fn write(&self, id: &str, data: &str) -> Result<()> {
        let map = self.0.lock();
        let s = map.get(id).context("no such session")?;
        let mut w = s.writer.lock();
        w.write_all(data.as_bytes())?;
        w.flush()?;
        Ok(())
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<()> {
        let map = self.0.lock();
        let s = map.get(id).context("no such session")?;
        s.master
            .resize(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| anyhow!("resize failed: {e}"))
    }

    pub fn close(&self, id: &str) -> Result<()> {
        if let Some(mut s) = self.0.lock().remove(id) {
            let _ = s.child.kill();
            let _ = s.child.wait();
        }
        Ok(())
    }

    pub fn close_all(&self) {
        let ids: Vec<String> = self.0.lock().keys().cloned().collect();
        for id in ids {
            let _ = self.close(&id);
        }
    }

    pub fn is_alive(&self, id: &str) -> bool {
        self.0
            .lock()
            .get_mut(id)
            .map(|s| matches!(s.child.try_wait(), Ok(None)))
            .unwrap_or(false)
    }
}

pub fn local_shell_command() -> CommandBuilder {
    shell_command()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(host: &str, user: &str) -> SshParams {
        SshParams {
            hostname: host.into(),
            username: user.into(),
            port: 22,
            key_path: None,
            jump_host: None,
            auth_method: "agent".into(),
        }
    }

    #[test]
    fn rejects_injection_and_flag_lookalikes() {
        assert!(ssh_command(&p("host; rm -rf /", "me")).is_err());
        assert!(ssh_command(&p("host", "me evil")).is_err());
        assert!(ssh_command(&p("-oProxyCommand=evil", "me")).is_err());
        assert!(ssh_command(&p("host", "-oProxyCommand=evil")).is_err());
        assert!(ssh_command(&p("", "me")).is_err());
        let mut bad_port = p("host", "me");
        bad_port.port = 0;
        assert!(ssh_command(&bad_port).is_err());
    }

    #[test]
    fn rejects_option_lookalikes_in_jump_host_and_key_path() {
        // -J and -i take their value as a separate argv entry, so a value that
        // starts with '-' would be parsed by ssh as another option.
        let mut jump = p("host", "me");
        jump.jump_host = Some("-oProxyCommand=touch /tmp/pwned".into());
        assert!(
            ssh_command(&jump).is_err(),
            "jump host option smuggling must be rejected"
        );

        let mut jump_ws = p("host", "me");
        jump_ws.jump_host = Some("bastion -oProxyCommand=evil".into());
        assert!(ssh_command(&jump_ws).is_err());

        let mut key = p("host", "me");
        key.auth_method = "key".into();
        key.key_path = Some("-oProxyCommand=touch /tmp/pwned".into());
        assert!(
            ssh_command(&key).is_err(),
            "key path option smuggling must be rejected"
        );

        // A legitimate jump host still works.
        let mut ok = p("host", "me");
        ok.jump_host = Some("me@bastion:22".into());
        assert!(ssh_command(&ok).is_ok());
    }

    #[test]
    fn only_a_trailing_prompt_counts() {
        // What ssh actually writes while waiting.
        assert!(ends_with_prompt("deploy@example.com's password:"));
        assert!(ends_with_prompt(
            "enter passphrase for key '/home/me/.ssh/id_ed25519':"
        ));
        assert!(ends_with_prompt("password: "));
        assert!(ends_with_prompt("password:\r\n"));
        assert!(ends_with_prompt("connecting...\r\nme@host's password:"));

        // Remote output that merely mentions a prompt must not qualify: the
        // server controls every byte after login, so a banner, a MOTD or a
        // crafted command could otherwise harvest the stored password.
        assert!(!ends_with_prompt(
            "last login: tue; reset your password: see wiki"
        ));
        assert!(!ends_with_prompt(
            "password: incorrect, try again\nbash-5.2$ "
        ));
        assert!(!ends_with_prompt("echo password: | tee /tmp/x\n$ "));
        assert!(!ends_with_prompt(""));
        assert!(!ends_with_prompt("$ "));
    }

    #[test]
    fn accepts_key_paths_containing_spaces() {
        // A key AmbaShell manages lives under "Application Support", so every
        // managed key has a space in its path. The path is its own argv entry
        // and never reaches a shell, so a space is harmless.
        let mut params = p("example.com", "deploy");
        params.auth_method = "key".into();
        params.key_path =
            Some("/Users/me/Library/Application Support/com.ambashell.app/keys/My_Key".into());
        let cmd = ssh_command(&params).expect("a path with spaces must be accepted");
        let argv: Vec<String> = cmd
            .get_argv()
            .iter()
            .map(|s| s.to_string_lossy().into_owned())
            .collect();
        let i = argv.iter().position(|a| a == "-i").expect("-i present");
        assert_eq!(
            argv[i + 1],
            params.key_path.clone().unwrap(),
            "path passed intact"
        );

        // An option lookalike is still refused, space or no space.
        let mut evil = p("example.com", "deploy");
        evil.auth_method = "key".into();
        evil.key_path = Some("-oProxyCommand=touch /tmp/pwned".into());
        assert!(ssh_command(&evil).is_err());

        // Hostnames and usernames keep the strict rule: a space there is
        // never legitimate and would be a second argument to ssh.
        assert!(ssh_command(&p("exa mple.com", "me")).is_err());
        assert!(ssh_command(&p("example.com", "de ploy")).is_err());
    }

    #[test]
    fn trim_tail_survives_multibyte_output() {
        // A localized banner is multi-byte; cutting at a raw byte offset
        // would land mid-character and panic the reader thread.
        for chars in [200usize, 201, 202, 300] {
            let mut tail = "日".repeat(chars);
            trim_tail(&mut tail);
            assert!(tail.len() <= TAIL_BYTES + 3);
        }
        let mut mixed = format!("{}{}", "✓".repeat(300), "password:");
        trim_tail(&mut mixed);
        assert!(
            mixed.ends_with("password:"),
            "the prompt must survive trimming"
        );

        // Short input is left alone.
        let mut short = String::from("password:");
        trim_tail(&mut short);
        assert_eq!(short, "password:");
    }

    #[test]
    fn builds_expected_argv() {
        let mut params = p("example.com", "deploy");
        params.port = 2222;
        params.auth_method = "key".into();
        params.key_path = Some("/home/me/.ssh/id_ed25519".into());
        params.jump_host = Some("me@bastion:22".into());
        let cmd = ssh_command(&params).unwrap();
        let argv: Vec<String> = cmd
            .get_argv()
            .iter()
            .map(|s| s.to_string_lossy().into_owned())
            .collect();
        assert_eq!(argv[0], "ssh");
        assert!(argv.contains(&"-p".into()) && argv.contains(&"2222".into()));
        assert!(argv.contains(&"-J".into()) && argv.contains(&"me@bastion:22".into()));
        assert!(argv.contains(&"-i".into()));
        assert!(argv.contains(&"IdentitiesOnly=yes".into()));
        // target is last and separated from options by `--`
        assert_eq!(argv.last().unwrap(), "deploy@example.com");
        assert_eq!(argv[argv.len() - 2], "--");
        // host key checking is never disabled
        assert!(!argv.iter().any(|a| a.contains("StrictHostKeyChecking")));
    }

    #[test]
    fn password_auth_disables_pubkey_only() {
        let mut params = p("example.com", "deploy");
        params.auth_method = "password".into();
        let argv: Vec<String> = ssh_command(&params)
            .unwrap()
            .get_argv()
            .iter()
            .map(|s| s.to_string_lossy().into_owned())
            .collect();
        assert!(argv.contains(&"PubkeyAuthentication=no".into()));
        assert!(!argv.iter().any(|a| a.contains("UserKnownHostsFile")));
    }
}
