//! Minimal `~/.ssh/config` reader: extracts concrete Host entries for import.
//!
//! ponytail: handles Host/HostName/User/Port/IdentityFile/ProxyJump only, no
//! Include or Match. Add a full parser when users report configs it misses.

use crate::db::{Host, now};
use serde::Serialize;

#[derive(Debug, Clone, Serialize, serde::Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ParsedHost {
    pub name: String,
    pub hostname: String,
    pub username: String,
    pub port: u16,
    pub key_path: Option<String>,
    pub jump_host: Option<String>,
}

impl ParsedHost {
    pub fn into_host(self, id: String) -> Host {
        Host {
            id,
            name: self.name,
            hostname: self.hostname,
            username: self.username,
            port: self.port,
            group_id: None,
            favorite: false,
            auth_method: if self.key_path.is_some() {
                "key".into()
            } else {
                "agent".into()
            },
            key_path: self.key_path,
            key_id: None,
            jump_host: self.jump_host,
            last_connected: None,
            created_at: now(),
        }
    }
}

pub fn parse(text: &str) -> Vec<ParsedHost> {
    let mut out: Vec<ParsedHost> = Vec::new();
    let mut current: Option<ParsedHost> = None;

    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let (key, value) = match line.split_once([' ', '\t', '=']) {
            Some((k, v)) => (
                k.trim().to_lowercase(),
                v.trim_start_matches(['=', ' ', '\t']).trim(),
            ),
            None => continue,
        };
        if value.is_empty() {
            continue;
        }
        if key == "host" {
            if let Some(h) = current.take() {
                out.push(h);
            }
            // Patterns and multi-alias entries aren't concrete hosts.
            let alias = value.split_whitespace().next().unwrap_or("");
            if value.split_whitespace().count() > 1
                || alias.contains(['*', '?', '!'])
                || alias.is_empty()
            {
                continue;
            }
            current = Some(ParsedHost {
                name: alias.to_string(),
                hostname: alias.to_string(),
                username: String::new(),
                port: 22,
                key_path: None,
                jump_host: None,
            });
            continue;
        }
        let Some(h) = current.as_mut() else { continue };
        match key.as_str() {
            "hostname" => h.hostname = value.to_string(),
            "user" => h.username = value.to_string(),
            "port" => h.port = value.parse().unwrap_or(22),
            "identityfile" => h.key_path = Some(expand_tilde(value)),
            "proxyjump" => h.jump_host = Some(value.to_string()),
            _ => {}
        }
    }
    if let Some(h) = current.take() {
        out.push(h);
    }
    for h in out.iter_mut() {
        if h.username.is_empty() {
            h.username = std::env::var("USER").unwrap_or_else(|_| "root".into());
        }
    }
    out
}

fn expand_tilde(p: &str) -> String {
    match p.strip_prefix("~/") {
        Some(rest) => dirs::home_dir()
            .map(|h| h.join(rest).to_string_lossy().into_owned())
            .unwrap_or_else(|| p.to_string()),
        None => p.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_entries_and_skips_patterns() {
        let cfg = "
# comment
Host *
  ServerAliveInterval 30

Host prod
  HostName 10.0.0.5
  User deploy
  Port 2222
  IdentityFile ~/.ssh/id_prod
  ProxyJump me@bastion

Host web1 web2
  HostName shared

Host staging
  HostName staging.example.com
";
        let hosts = parse(cfg);
        assert_eq!(
            hosts.len(),
            2,
            "patterns and multi-alias entries are skipped"
        );
        let prod = &hosts[0];
        assert_eq!(prod.name, "prod");
        assert_eq!(prod.hostname, "10.0.0.5");
        assert_eq!(prod.username, "deploy");
        assert_eq!(prod.port, 2222);
        assert_eq!(prod.jump_host.as_deref(), Some("me@bastion"));
        // The separator is platform-specific once the tilde is expanded.
        let key = prod.key_path.as_deref().unwrap();
        assert!(key.ends_with("id_prod"), "unexpected key path: {key}");
        assert!(key.contains(".ssh"), "unexpected key path: {key}");
        assert!(!key.starts_with('~'), "tilde was not expanded: {key}");
        // Defaults fill in for a bare entry.
        assert_eq!(hosts[1].hostname, "staging.example.com");
        assert_eq!(hosts[1].port, 22);
        assert!(!hosts[1].username.is_empty());
    }

    #[test]
    fn accepts_equals_separator() {
        let hosts = parse("Host=box\n  HostName=1.2.3.4\n  Port=99\n");
        assert_eq!(hosts.len(), 1);
        assert_eq!(hosts[0].hostname, "1.2.3.4");
        assert_eq!(hosts[0].port, 99);
    }
}
