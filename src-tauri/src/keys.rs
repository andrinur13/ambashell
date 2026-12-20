//! Saved SSH private keys.
//!
//! A key is stored once and reused by any number of hosts, so a passphrase is
//! entered once rather than per host. Keys already on disk are referenced where
//! they are; pasted keys are written into the app's own directory with 0600
//! permissions. Passphrases never touch this table: they live in the keychain.

use crate::db::{Db, now};
use anyhow::{Context, Result, anyhow};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshKey {
    pub id: String,
    pub label: String,
    /// Absolute path to the private key.
    pub path: String,
    /// `SHA256:...`, or empty when the key could not be read.
    pub fingerprint: String,
    /// Key type as OpenSSH reports it, e.g. "ED25519".
    pub key_type: String,
    /// True when the key file itself is passphrase-protected.
    pub encrypted: bool,
    /// True when AmbaShell wrote this file and owns its lifetime.
    pub managed: bool,
    #[serde(default)]
    pub created_at: i64,
}

/// What `ssh-keygen -l` reports about a key file.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyInfo {
    pub fingerprint: String,
    pub key_type: String,
    pub encrypted: bool,
}

fn keys_dir() -> Result<PathBuf> {
    let dir = crate::db::data_dir()?.join("keys");
    std::fs::create_dir_all(&dir)?;
    restrict(&dir, 0o700)?;
    Ok(dir)
}

/// Private key material must not be readable by other users on the machine.
#[cfg(unix)]
fn restrict(path: &Path, mode: u32) -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))?;
    Ok(())
}

#[cfg(not(unix))]
fn restrict(_path: &Path, _mode: u32) -> Result<()> {
    // On Windows the file inherits the user profile's ACL, which already
    // excludes other users.
    Ok(())
}

pub fn expand_tilde(p: &str) -> String {
    match p.strip_prefix("~/") {
        Some(rest) => dirs::home_dir()
            .map(|h| h.join(rest).to_string_lossy().into_owned())
            .unwrap_or_else(|| p.to_string()),
        None => p.to_string(),
    }
}

/// Reads a key's fingerprint and whether it is passphrase-protected.
///
/// `ssh-keygen -l` reads the public half, so it answers even for an encrypted
/// key; `-y -P ""` then fails only when a passphrase is required.
pub fn inspect(path: &str) -> Result<KeyInfo> {
    let path = expand_tilde(path);
    if !Path::new(&path).is_file() {
        return Err(anyhow!("no key file at {path}"));
    }
    let listed = std::process::Command::new("ssh-keygen")
        .args(["-l", "-f", &path])
        .output()
        .context("could not run ssh-keygen")?;
    if !listed.status.success() {
        let err = String::from_utf8_lossy(&listed.stderr);
        return Err(anyhow!("not a usable private key: {}", err.trim()));
    }
    let line = String::from_utf8_lossy(&listed.stdout).trim().to_string();
    let mut parts = line.split_whitespace();
    let fingerprint = parts.nth(1).unwrap_or_default().to_string();
    let key_type = line
        .rsplit_once('(')
        .and_then(|(_, t)| t.strip_suffix(')'))
        .unwrap_or("")
        .to_string();

    let encrypted = !std::process::Command::new("ssh-keygen")
        .args(["-y", "-P", "", "-f", &path])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);

    Ok(KeyInfo {
        fingerprint,
        key_type,
        encrypted,
    })
}

/// True when `passphrase` unlocks the key. Used to reject a wrong passphrase
/// while the user can still correct it, instead of at connection time.
pub fn passphrase_works(path: &str, passphrase: &str) -> bool {
    let path = expand_tilde(path);
    std::process::Command::new("ssh-keygen")
        .args(["-y", "-P", passphrase, "-f", &path])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

/// Writes pasted key material into the app's key directory.
pub fn import_text(label: &str, pem: &str) -> Result<PathBuf> {
    let body = pem.trim();
    if !body.starts_with("-----BEGIN") {
        return Err(anyhow!("that does not look like a private key"));
    }
    let slug: String = label
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    let path = keys_dir()?.join(format!("{}_{}", slug.trim_matches('_'), now()));
    // Create with restrictive permissions before any content is written.
    write_private(&path, body)?;
    Ok(path)
}

#[cfg(unix)]
fn write_private(path: &Path, body: &str) -> Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    f.write_all(body.as_bytes())?;
    // OpenSSH rejects a key file that does not end in a newline.
    f.write_all(b"\n")?;
    Ok(())
}

#[cfg(not(unix))]
fn write_private(path: &Path, body: &str) -> Result<()> {
    std::fs::write(path, format!("{body}\n"))?;
    Ok(())
}

impl Db {
    pub fn keys(&self) -> Result<Vec<SshKey>> {
        let conn = self.0.lock();
        let mut stmt = conn.prepare(
            "SELECT id, label, path, fingerprint, key_type, encrypted, managed, created_at \
             FROM ssh_keys ORDER BY label COLLATE NOCASE",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(SshKey {
                    id: r.get(0)?,
                    label: r.get(1)?,
                    path: r.get(2)?,
                    fingerprint: r.get(3)?,
                    key_type: r.get(4)?,
                    encrypted: r.get::<_, i64>(5)? != 0,
                    managed: r.get::<_, i64>(6)? != 0,
                    created_at: r.get(7)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn key(&self, id: &str) -> Result<Option<SshKey>> {
        Ok(self.keys()?.into_iter().find(|k| k.id == id))
    }

    pub fn save_key(&self, k: &SshKey) -> Result<()> {
        self.0.lock().execute(
            "INSERT INTO ssh_keys (id, label, path, fingerprint, key_type, encrypted, managed, created_at) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8) \
             ON CONFLICT(id) DO UPDATE SET label=?2, path=?3, fingerprint=?4, key_type=?5, encrypted=?6",
            params![
                k.id,
                k.label,
                k.path,
                k.fingerprint,
                k.key_type,
                k.encrypted as i64,
                k.managed as i64,
                if k.created_at == 0 { now() } else { k.created_at },
            ],
        )?;
        Ok(())
    }

    pub fn delete_key(&self, id: &str) -> Result<()> {
        self.0
            .lock()
            .execute("DELETE FROM ssh_keys WHERE id=?1", [id])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keygen(dir: &Path, name: &str, pass: &str) -> String {
        let path = dir.join(name);
        let status = std::process::Command::new("ssh-keygen")
            .args(["-t", "ed25519", "-N", pass, "-q", "-f"])
            .arg(&path)
            .status()
            .expect("ssh-keygen");
        assert!(status.success());
        path.to_string_lossy().into_owned()
    }

    #[test]
    fn inspects_plain_and_encrypted_keys() {
        let dir = std::env::temp_dir().join(format!("amba-keys-{}", now()));
        std::fs::create_dir_all(&dir).unwrap();

        let plain = keygen(&dir, "plain", "");
        let info = inspect(&plain).expect("plain key");
        assert!(info.fingerprint.starts_with("SHA256:"), "got {info:?}");
        assert_eq!(info.key_type, "ED25519");
        assert!(!info.encrypted);

        let enc = keygen(&dir, "enc", "s3cret");
        let info = inspect(&enc).expect("encrypted key");
        assert!(info.fingerprint.starts_with("SHA256:"));
        assert!(
            info.encrypted,
            "a passphrase-protected key must be detected"
        );

        // The passphrase is checked while the user can still fix it.
        assert!(passphrase_works(&enc, "s3cret"));
        assert!(!passphrase_works(&enc, "wrong"));

        assert!(inspect(&dir.join("absent").to_string_lossy()).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn rejects_text_that_is_not_a_key() {
        assert!(import_text("x", "hello").is_err());
        assert!(import_text("x", "").is_err());
    }

    #[test]
    #[cfg(unix)]
    fn imported_keys_are_private_and_usable() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("amba-imp-{}", now()));
        std::fs::create_dir_all(&dir).unwrap();
        let src = keygen(&dir, "src", "");
        let pem = std::fs::read_to_string(&src).unwrap();

        let path = import_text("My Key", &pem).expect("import");
        let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "an imported key must not be world-readable");

        // Round-trips: OpenSSH can still read what was written.
        let info = inspect(&path.to_string_lossy()).expect("imported key is usable");
        assert!(info.fingerprint.starts_with("SHA256:"));

        std::fs::remove_file(&path).ok();
        std::fs::remove_dir_all(&dir).ok();
    }
}
