// Backups of Konvert's data: settings, profile (picture included) and library.
// A backup is a single readable JSON file. Videos and sounds, heavier, are copied
// separately into a folder chosen by the user.
use crate::util::{js_str, now_ms, write_safe};
use base64::Engine;
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Map, Value};
use sha1::{Digest, Sha1};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

const KEEP: usize = 12;
const KEEP_PROFILE: usize = 5;
const REASONS: &[&str] = &["update", "daily", "manual", "restore", "export", "profile"];
const BROWSERS: &[&str] = &["", "chrome", "firefox", "safari", "edge", "brave", "opera", "vivaldi"];
static MEDIA: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)\.(jpe?g|png|webp|gif|bmp|avif|mp4|mov|mkv|webm|avi|m4v|flv|wmv|mpe?g|3gp|ts|mp3|wav|m4a|aac|flac|ogg|opus)$").unwrap());
static ID: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[\w-]{1,64}$").unwrap());
static NAME: Lazy<Regex> = Lazy::new(|| Regex::new(r"^konvert-[\w.-]+\.json$").unwrap());
const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;

#[derive(Clone)]
pub struct BackupData {
    pub settings: Map<String, Value>,
    pub library: Vec<Value>,
    pub avatar: Option<Vec<u8>>,
    pub media_backup_dir: String,
    pub version: String,
    pub created_at: i64,
    pub reason: String,
}

fn st(v: Option<&Value>, n: usize) -> String {
    match v {
        Some(Value::String(s)) => s.chars().filter(|c| (*c as u32) >= 0x20).take(n).collect(),
        _ => String::new(),
    }
}
fn is_abs(v: Option<&Value>) -> Option<String> {
    let s = v?.as_str()?;
    (s.len() < 4000 && !s.contains('\0') && Path::new(s).is_absolute()).then(|| s.to_string())
}

/// A backup file may come from anywhere: nothing is taken without being checked
pub fn clean_data(raw: &Value) -> Result<BackupData, String> {
    let bad = || "Ce fichier n’est pas une sauvegarde Konvert".to_string();
    if raw["app"] != "konvert" || !raw["settings"].is_object() || !raw["library"].is_array() {
        return Err(bad());
    }
    let s = &raw["settings"];
    let mut settings = Map::new();
    settings.insert("convertNextToSource".into(), json!(s["convertNextToSource"] != false));
    settings.insert("notify".into(), json!(s["notify"] != false));
    let cb = s["cookiesBrowser"].as_str().unwrap_or("");
    settings.insert("cookiesBrowser".into(), json!(if BROWSERS.contains(&cb) { cb } else { "" }));
    settings.insert("profileName".into(), json!(st(s.get("profileName"), 30)));
    let handle: String = st(s.get("profileHandle"), 24).to_lowercase().chars().filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == '.' || *c == '_').collect();
    settings.insert("profileHandle".into(), json!(handle));
    settings.insert("profileBio".into(), json!(st(s.get("profileBio"), 80)));
    settings.insert("formatOptions".into(), if s["formatOptions"].is_object() { s["formatOptions"].clone() } else { json!({}) });
    if let Some(d) = is_abs(s.get("outputDir")) {
        settings.insert("outputDir".into(), json!(d));
    }
    let mut seen = HashSet::new();
    let library: Vec<Value> = raw["library"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|it| {
            let file = is_abs(it.get("file"))?;
            if !MEDIA.is_match(&file) {
                return None;
            }
            let mut id = it["id"].as_str().filter(|i| ID.is_match(i)).map(String::from).unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
            if seen.contains(&id) {
                id = uuid::Uuid::new_v4().to_string();
            }
            seen.insert(id.clone());
            let fp = crate::core::absolute(Path::new(&file));
            Some(json!({
                "id": id,
                "file": fp.to_string_lossy(),
                "title": st(it.get("title"), 300),
                "format": crate::util::ext_of(&fp),
                "thumbnail": it["thumbnail"].as_str().filter(|t| t.starts_with("https:")),
                "sourceUrl": it["sourceUrl"].as_str().filter(|t| t.starts_with("http:") || t.starts_with("https:")),
                "fav": it["fav"].as_bool().unwrap_or(false),
                "folder": it["folder"].as_str().map(|f| f.trim().chars().take(40).collect::<String>()).filter(|f| !f.is_empty()),
                "savedAt": it["savedAt"].as_f64().unwrap_or(0.0) as i64,
            }))
        })
        .take(20000)
        .collect();
    let mut avatar = None;
    if let Some(a) = raw["avatar"].as_str() {
        if a.len() < 8_000_000 {
            if let Ok(buf) = B64.decode(a) {
                if buf.len() > 1 && buf[0] == 0xff && buf[1] == 0xd8 {
                    avatar = Some(buf); // the app only saves JPEG
                }
            }
        }
    }
    let reason = raw["reason"].as_str().filter(|r| REASONS.contains(r)).unwrap_or("manual").to_string();
    Ok(BackupData {
        settings,
        library,
        avatar,
        media_backup_dir: is_abs(s.get("mediaBackupDir")).unwrap_or_default(),
        version: st(raw.get("version"), 20),
        created_at: raw["createdAt"].as_f64().unwrap_or(0.0) as i64,
        reason,
    })
}

pub fn read_backup(file: &Path) -> Result<BackupData, String> {
    let meta = std::fs::metadata(file).map_err(|_| "Ce fichier n’est pas une sauvegarde Konvert".to_string())?;
    if meta.len() > 60_000_000 {
        return Err("Ce fichier n’est pas une sauvegarde Konvert".into());
    }
    let raw: Value = std::fs::read_to_string(file)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .ok_or_else(|| "Cette sauvegarde est abîmée ou illisible".to_string())?;
    clean_data(&raw)
}

pub fn pack(settings: &Map<String, Value>, library: &[Value], version: &str, reason: &str) -> String {
    let avatar = settings
        .get("profileAvatar")
        .and_then(|p| p.as_str())
        .filter(|p| !p.is_empty())
        .and_then(|p| std::fs::read(p).ok())
        .map(|b| B64.encode(b));
    let mut rest = settings.clone();
    rest.remove("profileAvatar");
    let v = json!({ "app": "konvert", "schema": 1, "version": version, "reason": reason, "createdAt": now_ms(), "settings": rest, "library": library, "avatar": avatar });
    serde_json::to_string_pretty(&v).unwrap_or_default()
}

/// Fingerprint of the useful data, to avoid making an identical backup
fn fingerprint(json: &str) -> Option<String> {
    let mut v: Value = serde_json::from_str(json).ok()?;
    let s = v["settings"].as_object_mut()?;
    for k in ["lastYtdlpUpdate", "lastVersion", "lastNotified", "mediaBackupAt"] {
        s.remove(k);
    }
    let key = json!([v["settings"], v["library"], v["avatar"]]);
    Some(hex::encode(Sha1::digest(key.to_string().as_bytes())))
}

pub fn list_backups(dir: &Path) -> Vec<Value> {
    let Ok(rd) = std::fs::read_dir(dir) else { return vec![] };
    let mut out: Vec<Value> = rd
        .flatten()
        .filter_map(|e| {
            let id = e.file_name().to_string_lossy().to_string();
            if !NAME.is_match(&id) {
                return None;
            }
            let b = read_backup(&dir.join(&id)).ok()?;
            Some(json!({ "id": id, "createdAt": b.created_at, "version": b.version, "reason": b.reason, "items": b.library.len(), "name": b.settings.get("profileName"), "handle": b.settings.get("profileHandle") }))
        })
        .collect();
    out.sort_by(|a, b| b["createdAt"].as_i64().cmp(&a["createdAt"].as_i64()));
    out
}

pub fn create_backup(dir: &Path, settings: &Map<String, Value>, library: &[Value], version: &str, reason: &str) -> Result<Option<String>, String> {
    let json = pack(settings, library, version, reason);
    let list = list_backups(dir);
    if reason == "daily" {
        if let Some(first) = list.first() {
            if let Ok(old) = std::fs::read_to_string(dir.join(first["id"].as_str().unwrap_or(""))) {
                if fingerprint(&old).is_some() && fingerprint(&old) == fingerprint(&json) {
                    return Ok(None);
                }
            }
        }
    }
    let d = chrono::Local::now();
    let id = format!("konvert-{}-{reason}.json", d.format("%Y%m%d-%H%M%S%3f"));
    write_safe(&dir.join(&id), json.as_bytes()).map_err(|e| e.to_string())?;
    if reason == "profile" {
        // Several edits in a row count as one, and don't push out the other backups
        let same: Vec<Value> = list_backups(dir).into_iter().filter(|b| b["reason"] == "profile" && b["id"] != id.as_str()).collect();
        for (i, b) in same.iter().enumerate() {
            if i >= KEEP_PROFILE - 1 || now_ms() - b["createdAt"].as_i64().unwrap_or(0) < 5 * 60 * 1000 {
                let _ = std::fs::remove_file(dir.join(b["id"].as_str().unwrap_or("")));
            }
        }
    }
    // Backups made before an update are kept longer than the daily ones
    let all = list_backups(dir);
    if all.len() > KEEP {
        let extra = all.len() - KEEP;
        let mut order: Vec<Value> = all.into_iter().rev().collect();
        order.sort_by_key(|b| b["reason"] == "update");
        for b in order.iter().filter(|x| x["id"] != id.as_str()).take(extra) {
            let _ = std::fs::remove_file(dir.join(b["id"].as_str().unwrap_or("")));
        }
    }
    Ok(Some(id))
}

/* ---------- Copying videos and sounds ---------- */

const MANIFEST: &str = "konvert-fichiers.json";
fn read_manifest(dir: &Path) -> Map<String, Value> {
    crate::util::read_json(&dir.join(MANIFEST)).and_then(|m| m["files"].as_object().cloned()).unwrap_or_default()
}
fn mtime_ms(m: &std::fs::Metadata) -> i64 {
    m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Copies what is missing or has changed. Never deletes anything in the backup folder.
pub fn copy_media(dir: &Path, library: &[Value], json: &str, on_progress: impl Fn(Value)) -> Result<Value, String> {
    let media_dir = dir.join("Fichiers");
    std::fs::create_dir_all(&media_dir).map_err(|e| e.to_string())?;
    let mut files = read_manifest(dir);
    let mut taken: HashSet<String> = files.values().map(|n| js_str(Some(n)).to_lowercase()).collect();
    let (mut copied, mut kept, mut missing, mut failed) = (0, 0, 0, 0);
    for (i, it) in library.iter().enumerate() {
        let file = it["file"].as_str().unwrap_or("").to_string();
        let fpath = PathBuf::from(&file);
        on_progress(json!({ "done": i, "total": library.len(), "name": fpath.file_name().map(|n| n.to_string_lossy().to_string()) }));
        let Ok(meta) = std::fs::metadata(&fpath) else {
            missing += 1;
            continue;
        };
        let mut name = files.get(&file).and_then(|n| n.as_str()).and_then(|n| Path::new(n).file_name().map(|x| x.to_string_lossy().to_string()));
        if name.is_none() {
            let base = fpath.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
            let ext = fpath.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
            let mut n = format!("{base}{ext}");
            let mut k = 1;
            while taken.contains(&n.to_lowercase()) || media_dir.join(&n).exists() {
                n = format!("{base} ({k}){ext}");
                k += 1;
            }
            name = Some(n);
        }
        let name = name.unwrap();
        let target = media_dir.join(&name);
        let same = std::fs::metadata(&target).ok().map(|o| o.len() == meta.len() && (mtime_ms(&o) - mtime_ms(&meta)).abs() < 2500).unwrap_or(false);
        if same {
            kept += 1;
        } else {
            let tmp = PathBuf::from(format!("{}.partiel", target.display()));
            let r = std::fs::copy(&fpath, &tmp).and_then(|_| {
                if let Ok(m) = meta.modified() {
                    let f = std::fs::File::options().write(true).open(&tmp)?;
                    let _ = f.set_modified(m);
                }
                std::fs::rename(&tmp, &target)
            });
            if let Err(e) = r {
                let _ = std::fs::remove_file(&tmp);
                if e.raw_os_error() == Some(28) || e.raw_os_error() == Some(112) {
                    return Err("Il n’y a plus de place dans le dossier de sauvegarde".into());
                }
                failed += 1;
                continue;
            }
            copied += 1;
        }
        files.insert(file, Value::String(name.clone()));
        taken.insert(name.to_lowercase());
    }
    write_safe(&dir.join(MANIFEST), serde_json::to_string_pretty(&json!({ "files": files })).unwrap().as_bytes()).map_err(|e| e.to_string())?;
    write_safe(&dir.join("Sauvegarde Konvert.json"), json.as_bytes()).map_err(|e| e.to_string())?;
    on_progress(json!({ "done": library.len(), "total": library.len() }));
    Ok(json!({ "copied": copied, "kept": kept, "missing": missing, "failed": failed }))
}

/// Finds in a backup folder the files that have disappeared from the computer
pub fn recover_media(dir: &Path, library: &[Value], output_dir: &Path) -> (Vec<Value>, i64, i64) {
    let files = read_manifest(dir);
    let (mut recovered, mut missing) = (0, 0);
    let mut next = vec![];
    for it in library {
        let file = it["file"].as_str().unwrap_or("");
        if Path::new(file).exists() {
            next.push(it.clone());
            continue;
        }
        let name = files.get(file).and_then(|n| n.as_str()).and_then(|n| Path::new(n).file_name().map(|x| x.to_string_lossy().to_string()));
        let from = name.as_ref().map(|n| dir.join("Fichiers").join(n));
        match (name, from) {
            (Some(name), Some(from)) if from.exists() && MEDIA.is_match(&name) => {
                let p = Path::new(&name);
                let base = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
                let ext = p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
                let mut to = output_dir.join(&name);
                let mut n = 1;
                while to.exists() {
                    to = output_dir.join(format!("{base} ({n}){ext}"));
                    n += 1;
                }
                if std::fs::create_dir_all(output_dir).and_then(|_| std::fs::copy(&from, &to)).is_ok() {
                    recovered += 1;
                    let mut x = it.clone();
                    x["file"] = Value::String(to.to_string_lossy().into());
                    next.push(x);
                } else {
                    missing += 1;
                    next.push(it.clone());
                }
            }
            _ => {
                missing += 1;
                next.push(it.clone());
            }
        }
    }
    (next, recovered, missing)
}
