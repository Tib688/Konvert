// Files between friends: the bytes go straight from one computer to the other
// (the interface carries them over a direct connection). Here: reading the file to
// send, and writing the file received into the downloads folder.
use crate::core::{allow_file, is_known, output_dir};
use once_cell::sync::Lazy;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const MAX_CHUNK: u64 = 1 << 20;

struct Incoming {
    file: File,
    part: PathBuf,
    target: PathBuf,
    size: u64,
    got: u64,
    pass: bool,
}
static INCOMING: Lazy<Mutex<HashMap<String, Incoming>>> = Lazy::new(|| Mutex::new(HashMap::new()));
// Any file the person picked to send (not only videos and sounds)
static PICKED: Lazy<Mutex<HashSet<PathBuf>>> = Lazy::new(|| Mutex::new(HashSet::new()));

pub fn picked(p: &Path) {
    PICKED.lock().unwrap().insert(crate::core::absolute(p));
}
pub fn sendable(p: &Path) -> bool {
    is_known(p) || PICKED.lock().unwrap().contains(&crate::core::absolute(p))
}

/// Name and size of a file the person chose or already has in Konvert
pub fn info(path: &str) -> Value {
    let p = Path::new(path);
    if !sendable(p) {
        return json!({ "error": "Choisis le fichier à envoyer" });
    }
    match std::fs::metadata(p) {
        Ok(m) if m.is_file() => json!({ "path": path, "name": p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(), "size": m.len() }),
        _ => json!({ "error": "Fichier introuvable" }),
    }
}

#[tauri::command]
pub fn send_chunk(path: String, offset: u64, len: u64) -> Result<tauri::ipc::Response, String> {
    let p = Path::new(&path);
    if !sendable(p) {
        return Err("Fichier refusé".into());
    }
    let mut f = File::open(p).map_err(|_| "Fichier introuvable".to_string())?;
    f.seek(SeekFrom::Start(offset)).map_err(|e| e.to_string())?;
    let mut buf = Vec::with_capacity(len.min(MAX_CHUNK) as usize);
    f.take(len.min(MAX_CHUNK)).read_to_end(&mut buf).map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(buf))
}

/// A friend's file starts arriving: it is written next to the downloads, then renamed at the end
/// `pass`: only passing through (a file my phone wants converted), kept out of my downloads
pub fn begin(id: &str, name: &str, size: u64, pass: bool) -> Value {
    if id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return json!({ "error": "Envoi inconnu" });
    }
    let dir = if pass { passing().join(id) } else { output_dir() };
    let _ = std::fs::create_dir_all(&dir);
    // A plain name, never a path
    let clean: String = name.chars().filter(|c| !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') && !c.is_control()).collect();
    let clean = clean.trim().trim_start_matches('.').to_string();
    let p = Path::new(&clean);
    let stem = p.file_stem().map(|s| s.to_string_lossy().to_string()).filter(|s| !s.is_empty()).unwrap_or_else(|| "Fichier".into());
    let ext = p.extension().map(|s| s.to_string_lossy().to_string()).filter(|e| e.len() <= 8).unwrap_or_else(|| "bin".into());
    let target = crate::util::unique_path(&dir, &stem.chars().take(120).collect::<String>(), &ext, &Default::default());
    let part = target.with_extension(format!("{ext}.part"));
    match File::create(&part) {
        Ok(file) => {
            INCOMING.lock().unwrap().insert(id.to_string(), Incoming { file, part, target, size, got: 0, pass });
            json!({ "ok": true })
        }
        Err(e) => json!({ "error": format!("Le dossier des téléchargements est inaccessible : {e}") }),
    }
}

#[tauri::command]
pub fn recv_chunk(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let id = request.headers().get("x-id").and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Données illisibles".into());
    };
    let mut map = INCOMING.lock().unwrap();
    let inc = map.get_mut(&id).ok_or("Envoi inconnu")?;
    if inc.got + bytes.len() as u64 > inc.size {
        return Err("Le fichier reçu est plus gros que prévu".into());
    }
    inc.file.write_all(bytes).map_err(|e| e.to_string())?;
    inc.got += bytes.len() as u64;
    Ok(())
}

/// A program or a document sent by someone: the system warns before opening it, as for a file
/// downloaded with a browser
fn from_outside(p: &Path) {
    #[cfg(target_os = "macos")]
    {
        let mark = format!("0083;{:x};Konvert;", crate::util::now_ms() / 1000);
        let _ = std::process::Command::new("/usr/bin/xattr").args(["-w", "com.apple.quarantine", &mark]).arg(p).status();
    }
    #[cfg(windows)]
    {
        let mut stream = p.as_os_str().to_owned();
        stream.push(":Zone.Identifier");
        let _ = std::fs::write(stream, "[ZoneTransfer]\r\nZoneId=3\r\n");
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    let _ = p;
}

fn passing() -> PathBuf {
    std::env::temp_dir().join("konvert-phone")
}
/// Removes a file that was only passing through. Anything else is left alone.
pub fn passed(p: &Path) {
    if let Some(dir) = p.parent().filter(|d| d.parent() == Some(passing().as_path())) {
        let _ = std::fs::remove_dir_all(dir);
    }
}

/// Same as recv_chunk, for bytes the engine fetched itself
pub fn push(id: &str, bytes: &[u8]) -> Result<(), String> {
    let mut map = INCOMING.lock().unwrap();
    let inc = map.get_mut(id).ok_or("Envoi inconnu")?;
    if inc.got + bytes.len() as u64 > inc.size {
        return Err("Le fichier reçu est plus gros que prévu".into());
    }
    inc.file.write_all(bytes).map_err(|e| e.to_string())?;
    inc.got += bytes.len() as u64;
    Ok(())
}

/// End of the file: kept if complete, removed otherwise
pub fn end(id: &str, ok: bool) -> Value {
    let Some(inc) = INCOMING.lock().unwrap().remove(id) else { return json!({ "error": "Envoi inconnu" }) };
    let Incoming { file, part, target, size, got, pass } = inc;
    drop(file);
    if !ok || got != size {
        let _ = std::fs::remove_file(&part);
        return json!({ "error": if ok { "Le fichier est arrivé incomplet" } else { "Envoi annulé" } });
    }
    if std::fs::rename(&part, &target).is_err() {
        let _ = std::fs::remove_file(&part);
        return json!({ "error": "Le fichier n’a pas pu être enregistré" });
    }
    if crate::util::media_kind(&target).is_none() {
        from_outside(&target);
    }
    allow_file(&target);
    if pass {
        return json!({ "file": target.to_string_lossy() });
    }
    crate::media::library_add(&json!({ "file": target.to_string_lossy() }));
    json!({ "file": target.to_string_lossy(), "url": crate::core::file_url(&target) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_received_file_stays_in_its_place() {
        let id = format!("essai{}", std::process::id());
        // A path in the name, and more bytes than announced
        let b = begin(&id, "../../.ssh/authorized_keys", 4, true);
        assert_eq!(b["ok"], true);
        push(&id, b"abcd").unwrap();
        assert!(push(&id, b"e").is_err());
        let f = PathBuf::from(end(&id, true)["file"].as_str().unwrap());
        assert_eq!(f.parent().unwrap(), passing().join(&id));
        #[cfg(target_os = "macos")]
        {
            let o = std::process::Command::new("/usr/bin/xattr").arg(&f).output().unwrap();
            assert!(String::from_utf8_lossy(&o.stdout).contains("com.apple.quarantine"));
        }
        passed(&f);
        assert!(!f.exists());
        assert!(begin("../x", "a.mp4", 1, true).get("error").is_some());
        // Cut short: nothing stays
        begin(&id, "clip.mp4", 10, true);
        push(&id, b"abc").unwrap();
        assert!(end(&id, true).get("error").is_some());
        assert_eq!(std::fs::read_dir(passing().join(&id)).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(passing().join(&id));
    }
}
