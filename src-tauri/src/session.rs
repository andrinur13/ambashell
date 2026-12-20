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
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter};

/// Prompt fragments OpenSSH writes to the TTY when it wants a secret.
const SECRET_PROMPTS: [&str; 3] = ["password:", "passphrase for key", "password for "];

/// How much recent output the prompt scanner keeps, in bytes.
const TAIL_BYTES: usize = 512;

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

pub struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
    /// Pending secret, injected once when the child asks for it.
    pending_secret: Option<String>,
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

/// A value is unusable as an `ssh` argument if it is empty, carries whitespace
/// or a NUL, or could be read as an option. Every user-supplied argument goes
/// through this, so none of them can smuggle in `-oProxyCommand=...`.
fn bad(s: &str) -> bool {
    s.is_empty() || s.starts_with('-') || s.contains(|c: char| c.is_whitespace() || c == '\0')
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
        && bad(k)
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
        let writer = pty.master.take_writer().map_err(|e| anyhow!("{e}"))?;
        // Scanning runs regardless of whether a secret is stored: the prompt
        // event is what tells the UI to ask, and a stored secret only changes
        // who answers it.
        let scanning = Arc::new(AtomicBool::new(true));

        self.0.lock().insert(
            id.clone(),
            Session {
                master: pty.master,
                writer,
                child,
                pending_secret: secret,
            },
        );

        let app = app.clone();
        let scanning = scanning.clone();
        std::thread::spawn(move || {
            use std::io::Read;
            let mut buf = [0u8; 8192];
            let mut tail = String::new();
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let chunk = &buf[..n];
                        if scanning.load(Ordering::Relaxed) {
                            tail.push_str(&String::from_utf8_lossy(chunk).to_lowercase());
                            trim_tail(&mut tail);
                            if SECRET_PROMPTS.iter().any(|p| tail.contains(p)) {
                                // One prompt per session: stop scanning so later
                                // terminal output cannot fake an auth request.
                                scanning.store(false, Ordering::Relaxed);
                                let _ = app.emit("pty://secret-wanted", id.clone());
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
        let mut map = self.0.lock();
        let s = map.get_mut(id).context("no such session")?;
        s.writer.write_all(data.as_bytes())?;
        s.writer.flush()?;
        Ok(())
    }

    /// Writes the session's stored secret into the PTY, exactly once.
    pub fn send_secret(&self, id: &str) -> Result<bool> {
        let mut map = self.0.lock();
        let s = map.get_mut(id).context("no such session")?;
        let Some(secret) = s.pending_secret.take() else {
            return Ok(false);
        };
        s.writer.write_all(secret.as_bytes())?;
        s.writer.write_all(b"\n")?;
        s.writer.flush()?;
        Ok(true)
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
