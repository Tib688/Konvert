// Shared state: data folder, settings, library, files the interface may preview
use crate::backup;
use crate::util::{media_kind, now_ms, write_safe};
use once_cell::sync::{Lazy, OnceCell};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

pub static APP: OnceCell<AppHandle> = OnceCell::new();

/// Same folder as the Electron versions, so nobody loses anything when updating.
/// KONVERT_DATA_DIR points elsewhere for tests.
pub static DATA_DIR: Lazy<PathBuf> = Lazy::new(|| {
    if let Ok(d) = std::env::var("KONVERT_DATA_DIR") {
        return PathBuf::from(d);
    }
    dirs::config_dir().unwrap_or_else(std::env::temp_dir).join("Konvert")
});
pub fn data(name: &str) -> PathBuf {
    DATA_DIR.join(name)
}
pub fn settings_file() -> PathBuf {
    data("settings.json")
}
pub fn library_file() -> PathBuf {
    data("library.json")
}
pub fn backup_dir() -> PathBuf {
    data("backups")
}
pub fn downloads_dir() -> PathBuf {
    if let Ok(d) = std::env::var("KONVERT_DOWNLOADS") {
        return PathBuf::from(d);
    }
    dirs::download_dir().or_else(|| dirs::home_dir().map(|h| h.join("Downloads"))).unwrap_or_else(std::env::temp_dir)
}

pub fn version() -> String {
    APP.get().map(|a| a.package_info().version.to_string()).unwrap_or_else(|| env!("CARGO_PKG_VERSION").to_string())
}

pub fn default_settings() -> Value {
    json!({
        "outputDir": downloads_dir().join("Konvert").to_string_lossy(),
        "convertNextToSource": true,
        "cookiesBrowser": "",
        "lastYtdlpUpdate": 0,
        "profileName": "",
        "profileHandle": "",
        "profileBio": "",
        "profileAvatar": "",
        "notify": true,
        "accent": "lime",
        "lang": "en",
        "tray": true,
        "tips": true,
        "seenVersion": "",
        "formatOptions": {},
        "lastVersion": "",
        "lastNotified": "",
        "mediaBackupDir": "",
        "mediaBackupAt": 0
    })
}

pub struct Core {
    pub settings: Mutex<Map<String, Value>>,
    pub library: Mutex<Vec<Value>>,
    pub known: Mutex<HashSet<PathBuf>>,
    pub first_run: bool,
}

pub static CORE: Lazy<Core> = Lazy::new(|| {
    let first_run = !settings_file().exists();
    let core = Core {
        settings: Mutex::new(load_settings()),
        library: Mutex::new(load_library()),
        known: Mutex::new(HashSet::new()),
        first_run,
    };
    for it in core.library.lock().unwrap().iter() {
        allow_file_into(&mut core.known.lock().unwrap(), Path::new(it["file"].as_str().unwrap_or("")));
    }
    core
});

/// Reads a data file. If it is damaged, starts again from the last backup instead of losing everything.
fn read_data(file: &Path, from_backup: impl Fn(backup::BackupData) -> Value) -> Option<Value> {
    let text = std::fs::read_to_string(file).ok()?;
    if let Ok(v) = serde_json::from_str::<Value>(&text) {
        return Some(v);
    }
    let _ = std::fs::copy(file, format!("{}.abime", file.display()));
    let last = backup::list_backups(&backup_dir()).into_iter().next()?;
    let b = backup::read_backup(&backup_dir().join(last["id"].as_str()?)).ok()?;
    let data = from_backup(b);
    let _ = write_safe(file, serde_json::to_string_pretty(&data).ok()?.as_bytes());
    Some(data)
}

fn load_settings() -> Map<String, Value> {
    let mut s = default_settings().as_object().cloned().unwrap();
    let data = read_data(&settings_file(), |b| {
        let mut st = b.settings.clone();
        st.insert("mediaBackupDir".into(), Value::String(b.media_backup_dir.clone()));
        if let Some(av) = &b.avatar {
            st.insert("profileAvatar".into(), Value::String(write_avatar(av).to_string_lossy().into()));
        }
        Value::Object(st)
    });
    if let Some(Value::Object(d)) = data {
        for (k, v) in d {
            s.insert(k, v);
        }
    }
    s
}

fn load_library() -> Vec<Value> {
    match read_data(&library_file(), |b| Value::Array(b.library.clone())) {
        Some(Value::Array(a)) => a,
        _ => vec![],
    }
}

pub fn write_avatar(buf: &[u8]) -> PathBuf {
    let out = data(&format!("avatar-{}.jpg", now_ms()));
    let _ = write_safe(&out, buf);
    out
}

pub fn save_settings() {
    let s = CORE.settings.lock().unwrap().clone();
    let _ = write_safe(&settings_file(), serde_json::to_string_pretty(&Value::Object(s)).unwrap_or_default().as_bytes());
}
pub fn save_library() {
    let l = CORE.library.lock().unwrap().clone();
    let _ = write_safe(&library_file(), serde_json::to_string_pretty(&Value::Array(l)).unwrap_or_default().as_bytes());
}

pub fn setting(key: &str) -> Value {
    CORE.settings.lock().unwrap().get(key).cloned().unwrap_or(Value::Null)
}
pub fn setting_str(key: &str) -> String {
    crate::util::js_str(Some(&setting(key)))
}
pub fn set_setting(key: &str, v: Value) {
    CORE.settings.lock().unwrap().insert(key.to_string(), v);
}
pub fn output_dir() -> PathBuf {
    PathBuf::from(setting_str("outputDir"))
}

/* ---------- Files the interface may preview ---------- */

fn allow_file_into(known: &mut HashSet<PathBuf>, p: &Path) {
    if media_kind(p).is_some() && p.exists() {
        known.insert(absolute(p));
    }
}
pub fn allow_file(p: &Path) {
    allow_file_into(&mut CORE.known.lock().unwrap(), p);
}
pub fn know(p: &Path) {
    CORE.known.lock().unwrap().insert(absolute(p));
}
pub fn forget(p: &Path) {
    CORE.known.lock().unwrap().remove(&absolute(p));
}
pub fn is_known(p: &Path) -> bool {
    CORE.known.lock().unwrap().contains(&absolute(p))
}
pub fn absolute(p: &Path) -> PathBuf {
    if p.is_absolute() {
        normalize(p)
    } else {
        normalize(&std::env::current_dir().unwrap_or_default().join(p))
    }
}
fn normalize(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            std::path::Component::ParentDir => {
                out.pop();
            }
            std::path::Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// Address of a known file for the interface (kfile protocol)
pub fn file_url(p: &Path) -> String {
    use base64::Engine;
    let b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(absolute(p).to_string_lossy().as_bytes());
    if cfg!(any(windows, target_os = "android")) {
        format!("http://kfile.localhost/{b64}")
    } else {
        format!("kfile://localhost/{b64}")
    }
}

/* ---------- Events to the interface ---------- */

pub fn emit(channel: &str, payload: Value) {
    if channel == "job" {
        crate::jobs::track_job(&payload);
    }
    if let Some(app) = APP.get() {
        let _ = app.emit(channel, payload);
    }
}
