//! SQLite persistence for hosts, groups and settings.

use anyhow::{Context, Result};
use parking_lot::Mutex;
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Host {
    pub id: String,
    pub name: String,
    pub hostname: String,
    pub username: String,
    pub port: u16,
    #[serde(default)]
    pub group_id: Option<String>,
    #[serde(default)]
    pub favorite: bool,
    /// "agent" | "key" | "password"
    pub auth_method: String,
    #[serde(default)]
    pub key_path: Option<String>,
    /// A saved key from the key store; takes precedence over `key_path`.
    #[serde(default)]
    pub key_id: Option<String>,
    /// OpenSSH `-J` jump specification, e.g. `user@bastion:22`.
    #[serde(default)]
    pub jump_host: Option<String>,
    #[serde(default)]
    pub last_connected: Option<i64>,
    #[serde(default)]
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub created_at: i64,
}

pub struct Db(pub Mutex<Connection>);

pub fn data_dir() -> Result<PathBuf> {
    let dir = dirs::data_dir()
        .context("no platform data directory")?
        .join("com.ambashell.app");
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

impl Db {
    pub fn open() -> Result<Self> {
        let conn = Connection::open(data_dir()?.join("ambashell.db"))?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS groups (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                parent_id TEXT REFERENCES groups(id) ON DELETE SET NULL,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS hosts (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                hostname TEXT NOT NULL,
                username TEXT NOT NULL,
                port INTEGER NOT NULL DEFAULT 22,
                group_id TEXT REFERENCES groups(id) ON DELETE SET NULL,
                favorite INTEGER NOT NULL DEFAULT 0,
                auth_method TEXT NOT NULL DEFAULT 'agent',
                key_path TEXT,
                jump_host TEXT,
                last_connected INTEGER,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS ssh_keys (
                id TEXT PRIMARY KEY,
                label TEXT NOT NULL,
                path TEXT NOT NULL,
                fingerprint TEXT NOT NULL DEFAULT '',
                key_type TEXT NOT NULL DEFAULT '',
                encrypted INTEGER NOT NULL DEFAULT 0,
                managed INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS hosts_group ON hosts(group_id);
            CREATE INDEX IF NOT EXISTS hosts_recent ON hosts(last_connected DESC);
            "#,
        )?;
        // Older databases have hosts but no key column.
        if !column_exists(&conn, "hosts", "key_id")? {
            conn.execute(
                "ALTER TABLE hosts ADD COLUMN key_id TEXT REFERENCES ssh_keys(id) ON DELETE SET NULL",
                [],
            )?;
        }
        Ok(Db(Mutex::new(conn)))
    }

    pub fn hosts(&self) -> Result<Vec<Host>> {
        let conn = self.0.lock();
        let mut stmt = conn.prepare(
            "SELECT id, name, hostname, username, port, group_id, favorite, auth_method, \
             key_path, jump_host, last_connected, created_at, key_id \
             FROM hosts ORDER BY name COLLATE NOCASE",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(Host {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    hostname: r.get(2)?,
                    username: r.get(3)?,
                    port: r.get::<_, i64>(4)? as u16,
                    group_id: r.get(5)?,
                    favorite: r.get::<_, i64>(6)? != 0,
                    auth_method: r.get(7)?,
                    key_path: r.get(8)?,
                    jump_host: r.get(9)?,
                    last_connected: r.get(10)?,
                    created_at: r.get(11)?,
                    key_id: r.get(12)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn save_host(&self, h: &Host) -> Result<()> {
        let conn = self.0.lock();
        conn.execute(
            "INSERT INTO hosts (id, name, hostname, username, port, group_id, favorite, \
             auth_method, key_path, jump_host, last_connected, created_at, key_id) \
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13) \
             ON CONFLICT(id) DO UPDATE SET name=?2, hostname=?3, username=?4, port=?5, \
             group_id=?6, favorite=?7, auth_method=?8, key_path=?9, jump_host=?10, key_id=?13",
            params![
                h.id,
                h.name,
                h.hostname,
                h.username,
                h.port as i64,
                h.group_id,
                h.favorite as i64,
                h.auth_method,
                h.key_path,
                h.jump_host,
                h.last_connected,
                if h.created_at == 0 {
                    now()
                } else {
                    h.created_at
                },
                h.key_id,
            ],
        )?;
        Ok(())
    }

    pub fn delete_host(&self, id: &str) -> Result<()> {
        self.0
            .lock()
            .execute("DELETE FROM hosts WHERE id=?1", [id])?;
        Ok(())
    }

    pub fn touch_host(&self, id: &str) -> Result<()> {
        self.0.lock().execute(
            "UPDATE hosts SET last_connected=?2 WHERE id=?1",
            params![id, now()],
        )?;
        Ok(())
    }

    pub fn groups(&self) -> Result<Vec<Group>> {
        let conn = self.0.lock();
        let mut stmt = conn.prepare(
            "SELECT id, name, parent_id, created_at FROM groups ORDER BY name COLLATE NOCASE",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(Group {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    parent_id: r.get(2)?,
                    created_at: r.get(3)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn save_group(&self, g: &Group) -> Result<()> {
        self.0.lock().execute(
            "INSERT INTO groups (id, name, parent_id, created_at) VALUES (?1,?2,?3,?4) \
             ON CONFLICT(id) DO UPDATE SET name=?2, parent_id=?3",
            params![
                g.id,
                g.name,
                g.parent_id,
                if g.created_at == 0 {
                    now()
                } else {
                    g.created_at
                }
            ],
        )?;
        Ok(())
    }

    pub fn delete_group(&self, id: &str) -> Result<()> {
        self.0
            .lock()
            .execute("DELETE FROM groups WHERE id=?1", [id])?;
        Ok(())
    }

    pub fn settings(&self) -> Result<serde_json::Map<String, serde_json::Value>> {
        let conn = self.0.lock();
        let mut stmt = conn.prepare("SELECT key, value FROM settings")?;
        let mut map = serde_json::Map::new();
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        for row in rows {
            let (k, v) = row?;
            map.insert(
                k,
                serde_json::from_str(&v).unwrap_or(serde_json::Value::String(v)),
            );
        }
        Ok(map)
    }

    pub fn set_setting(&self, key: &str, value: &serde_json::Value) -> Result<()> {
        self.0.lock().execute(
            "INSERT INTO settings (key, value) VALUES (?1,?2) ON CONFLICT(key) DO UPDATE SET value=?2",
            params![key, serde_json::to_string(value)?],
        )?;
        Ok(())
    }
}

fn column_exists(conn: &Connection, table: &str, column: &str) -> Result<bool> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        if row.get::<_, String>(1)? == column {
            return Ok(true);
        }
    }
    Ok(false)
}

pub fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Exercises the real statements against a real database. A unit test on
    /// the structs alone cannot catch a placeholder count that no longer
    /// matches its parameter list.
    fn memory_db() -> Db {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE groups (id TEXT PRIMARY KEY, name TEXT NOT NULL,
                parent_id TEXT, created_at INTEGER NOT NULL);
             CREATE TABLE ssh_keys (id TEXT PRIMARY KEY, label TEXT NOT NULL, path TEXT NOT NULL,
                fingerprint TEXT NOT NULL DEFAULT '', key_type TEXT NOT NULL DEFAULT '',
                encrypted INTEGER NOT NULL DEFAULT 0, managed INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL);
             CREATE TABLE hosts (id TEXT PRIMARY KEY, name TEXT NOT NULL, hostname TEXT NOT NULL,
                username TEXT NOT NULL, port INTEGER NOT NULL DEFAULT 22, group_id TEXT,
                favorite INTEGER NOT NULL DEFAULT 0, auth_method TEXT NOT NULL DEFAULT 'agent',
                key_path TEXT, jump_host TEXT, last_connected INTEGER,
                created_at INTEGER NOT NULL, key_id TEXT);
             CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
        )
        .unwrap();
        Db(Mutex::new(conn))
    }

    fn host(id: &str) -> Host {
        Host {
            id: id.into(),
            name: "Prod".into(),
            hostname: "10.0.0.5".into(),
            username: "deploy".into(),
            port: 2222,
            group_id: None,
            favorite: true,
            auth_method: "key".into(),
            key_path: None,
            key_id: Some("key-1".into()),
            jump_host: Some("me@bastion".into()),
            last_connected: None,
            created_at: 0,
        }
    }

    #[test]
    fn saves_and_reads_back_every_host_field() {
        let db = memory_db();
        db.save_host(&host("h1")).expect("insert");

        let stored = db.hosts().unwrap();
        assert_eq!(stored.len(), 1);
        let h = &stored[0];
        assert_eq!(h.port, 2222);
        assert!(h.favorite);
        assert_eq!(h.key_id.as_deref(), Some("key-1"));
        assert_eq!(h.jump_host.as_deref(), Some("me@bastion"));
        assert!(h.created_at > 0, "created_at should be filled in");

        // Updating an existing host must not duplicate it or lose the key.
        let mut edited = host("h1");
        edited.name = "Renamed".into();
        edited.key_id = Some("key-2".into());
        db.save_host(&edited).expect("update");
        let stored = db.hosts().unwrap();
        assert_eq!(stored.len(), 1, "conflict should update, not insert");
        assert_eq!(stored[0].name, "Renamed");
        assert_eq!(stored[0].key_id.as_deref(), Some("key-2"));

        db.delete_host("h1").unwrap();
        assert!(db.hosts().unwrap().is_empty());
    }

    #[test]
    fn saves_and_reads_back_keys() {
        let db = memory_db();
        let key = crate::keys::SshKey {
            id: "k1".into(),
            label: "Deploy key".into(),
            path: "/home/me/.ssh/id_ed25519".into(),
            fingerprint: "SHA256:abc".into(),
            key_type: "ED25519".into(),
            encrypted: true,
            managed: false,
            created_at: 0,
        };
        db.save_key(&key).unwrap();

        let found = db.key("k1").unwrap().expect("key is stored");
        assert_eq!(found.label, "Deploy key");
        assert!(found.encrypted);
        assert!(!found.managed);
        assert!(found.created_at > 0);

        db.delete_key("k1").unwrap();
        assert!(db.key("k1").unwrap().is_none());
    }

    #[test]
    fn settings_round_trip_as_json() {
        let db = memory_db();
        db.set_setting("fontSize", &serde_json::json!(14)).unwrap();
        db.set_setting("theme", &serde_json::json!("dark")).unwrap();
        db.set_setting("fontSize", &serde_json::json!(16)).unwrap();

        let s = db.settings().unwrap();
        assert_eq!(s.get("fontSize").unwrap(), &serde_json::json!(16));
        assert_eq!(s.get("theme").unwrap(), &serde_json::json!("dark"));
    }
}
