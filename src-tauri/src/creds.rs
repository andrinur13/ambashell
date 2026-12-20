//! Secrets live in the OS keychain only — never in SQLite, logs, or the frontend.

use anyhow::{Context, Result};
use keyring::Entry;

const SERVICE: &str = "com.ambashell.app";

/// Keychain account for a key's passphrase. Namespaced so it cannot collide
/// with a host's password, and keyed by the key rather than by the host, so
/// one entry serves every host that uses that key.
pub fn key_entry(key_id: &str) -> String {
    format!("key:{key_id}")
}

fn entry(host_id: &str) -> Result<Entry> {
    Entry::new(SERVICE, host_id).context("keychain unavailable")
}

pub fn set(host_id: &str, secret: &str) -> Result<()> {
    entry(host_id)?
        .set_password(secret)
        .context("could not store credential")
}

pub fn get(host_id: &str) -> Result<Option<String>> {
    match entry(host_id)?.get_password() {
        Ok(s) => Ok(Some(s)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e).context("could not read credential"),
    }
}

pub fn delete(host_id: &str) -> Result<()> {
    match entry(host_id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e).context("could not delete credential"),
    }
}
