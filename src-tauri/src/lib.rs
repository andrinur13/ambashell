mod creds;
mod db;
mod session;
mod ssh_config;

use db::{Db, Group, Host};
use serde::Serialize;
use session::{Sessions, SshParams};
use tauri::{Manager, State};

/// Errors crossing IPC are plain strings; they never carry secrets.
type R<T> = Result<T, String>;

fn e<T>(r: anyhow::Result<T>) -> R<T> {
    r.map_err(|err| err.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EnvInfo {
    ssh_version: String,
    has_agent: bool,
    platform: String,
}

#[tauri::command]
fn env_info() -> EnvInfo {
    let ssh_version = std::process::Command::new("ssh")
        .arg("-V")
        .output()
        .map(|o| {
            let s = if o.stderr.is_empty() {
                o.stdout
            } else {
                o.stderr
            };
            String::from_utf8_lossy(&s).trim().to_string()
        })
        .unwrap_or_else(|_| "not found".into());
    EnvInfo {
        ssh_version,
        has_agent: std::env::var("SSH_AUTH_SOCK").is_ok(),
        platform: std::env::consts::OS.into(),
    }
}

// ---- sessions ----

#[tauri::command]
fn open_ssh(
    app: tauri::AppHandle,
    sessions: State<Sessions>,
    id: String,
    params: SshParams,
    cols: u16,
    rows: u16,
    host_id: Option<String>,
) -> R<()> {
    let cmd = e(session::ssh_command(&params))?;
    // Password auth pulls the secret straight from the keychain into the PTY;
    // it is never returned to the frontend.
    let secret = match (params.auth_method.as_str(), host_id.as_deref()) {
        ("password", Some(hid)) => creds::get(hid).ok().flatten(),
        _ => None,
    };
    e(sessions.spawn(&app, id, cmd, cols.max(2), rows.max(2), secret))
}

#[tauri::command]
fn open_local(
    app: tauri::AppHandle,
    sessions: State<Sessions>,
    id: String,
    cols: u16,
    rows: u16,
) -> R<()> {
    e(sessions.spawn(
        &app,
        id,
        session::local_shell_command(),
        cols.max(2),
        rows.max(2),
        None,
    ))
}

#[tauri::command]
fn write_session(sessions: State<Sessions>, id: String, data: String) -> R<()> {
    e(sessions.write(&id, &data))
}

#[tauri::command]
fn send_secret(sessions: State<Sessions>, id: String) -> R<bool> {
    e(sessions.send_secret(&id))
}

#[tauri::command]
fn resize_session(sessions: State<Sessions>, id: String, cols: u16, rows: u16) -> R<()> {
    e(sessions.resize(&id, cols.max(2), rows.max(2)))
}

#[tauri::command]
fn close_session(sessions: State<Sessions>, id: String) -> R<()> {
    e(sessions.close(&id))
}

#[tauri::command]
fn session_alive(sessions: State<Sessions>, id: String) -> bool {
    sessions.is_alive(&id)
}

// ---- hosts & groups ----

#[tauri::command]
fn list_hosts(dbs: State<Db>) -> R<Vec<Host>> {
    e(dbs.hosts())
}

#[tauri::command]
fn save_host(dbs: State<Db>, host: Host) -> R<()> {
    e(dbs.save_host(&host))
}

#[tauri::command]
fn delete_host(dbs: State<Db>, id: String) -> R<()> {
    let _ = creds::delete(&id);
    e(dbs.delete_host(&id))
}

#[tauri::command]
fn touch_host(dbs: State<Db>, id: String) -> R<()> {
    e(dbs.touch_host(&id))
}

#[tauri::command]
fn list_groups(dbs: State<Db>) -> R<Vec<Group>> {
    e(dbs.groups())
}

#[tauri::command]
fn save_group(dbs: State<Db>, group: Group) -> R<()> {
    e(dbs.save_group(&group))
}

#[tauri::command]
fn delete_group(dbs: State<Db>, id: String) -> R<()> {
    e(dbs.delete_group(&id))
}

// ---- credentials ----

#[tauri::command]
fn set_credential(host_id: String, secret: String) -> R<()> {
    e(creds::set(&host_id, &secret))
}

#[tauri::command]
fn has_credential(host_id: String) -> R<bool> {
    Ok(creds::get(&host_id).ok().flatten().is_some())
}

#[tauri::command]
fn delete_credential(host_id: String) -> R<()> {
    e(creds::delete(&host_id))
}

// ---- settings ----

#[tauri::command]
fn get_settings(dbs: State<Db>) -> R<serde_json::Map<String, serde_json::Value>> {
    e(dbs.settings())
}

#[tauri::command]
fn set_setting(dbs: State<Db>, key: String, value: serde_json::Value) -> R<()> {
    e(dbs.set_setting(&key, &value))
}

// ---- ssh config / data portability ----

#[tauri::command]
fn parse_ssh_config() -> R<Vec<ssh_config::ParsedHost>> {
    let path = dirs::home_dir()
        .ok_or("no home directory")?
        .join(".ssh/config");
    match std::fs::read_to_string(&path) {
        Ok(text) => Ok(ssh_config::parse(&text)),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(err) => Err(format!("could not read ~/.ssh/config: {err}")),
    }
}

#[tauri::command]
fn import_ssh_config(dbs: State<Db>, hosts: Vec<ssh_config::ParsedHost>) -> R<usize> {
    let existing = e(dbs.hosts())?;
    let mut added = 0;
    for p in hosts {
        if existing
            .iter()
            .any(|h| h.hostname == p.hostname && h.username == p.username && h.port == p.port)
        {
            continue;
        }
        e(dbs.save_host(&p.into_host(new_id())))?;
        added += 1;
    }
    Ok(added)
}

#[derive(Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Backup {
    version: u32,
    hosts: Vec<Host>,
    groups: Vec<Group>,
    settings: serde_json::Map<String, serde_json::Value>,
}

/// Export contains configuration only — no secrets, which stay in the keychain.
/// The path comes from the OS save dialog, so the user chose it explicitly.
#[tauri::command]
fn export_to_file(dbs: State<Db>, path: String) -> R<()> {
    let backup = Backup {
        version: 1,
        hosts: e(dbs.hosts())?,
        groups: e(dbs.groups())?,
        settings: e(dbs.settings())?,
    };
    let json = serde_json::to_string_pretty(&backup).map_err(|err| err.to_string())?;
    std::fs::write(&path, json).map_err(|err| format!("could not write {path}: {err}"))
}

#[tauri::command]
fn import_from_file(dbs: State<Db>, path: String) -> R<usize> {
    let json =
        std::fs::read_to_string(&path).map_err(|err| format!("could not read {path}: {err}"))?;
    let backup: Backup =
        serde_json::from_str(&json).map_err(|err| format!("invalid backup: {err}"))?;
    if backup.version != 1 {
        return Err(format!("unsupported backup version {}", backup.version));
    }
    for g in &backup.groups {
        e(dbs.save_group(g))?;
    }
    for h in &backup.hosts {
        e(dbs.save_host(h))?;
    }
    for (k, v) in &backup.settings {
        e(dbs.set_setting(k, v))?;
    }
    Ok(backup.hosts.len())
}

fn new_id() -> String {
    use std::hash::{BuildHasher, RandomState};
    format!("{:x}", RandomState::new().hash_one(db::now()))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.manage(Db::open()?);
            app.manage(Sessions::default());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                window.state::<Sessions>().close_all();
            }
        })
        .invoke_handler(tauri::generate_handler![
            env_info,
            open_ssh,
            open_local,
            write_session,
            send_secret,
            resize_session,
            close_session,
            session_alive,
            list_hosts,
            save_host,
            delete_host,
            touch_host,
            list_groups,
            save_group,
            delete_group,
            set_credential,
            has_credential,
            delete_credential,
            get_settings,
            set_setting,
            parse_ssh_config,
            import_ssh_config,
            export_to_file,
            import_from_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running AmbaShell");
}
