// Thumbnails, strips, file names and the library (Profile)
use crate::core::{allow_file, data, file_url, forget, is_known, know, save_library, CORE};
use crate::tools::{self, ffmpeg_buffer};
use crate::util::{clean_name, ext_of, js_str, media_kind, now_ms};
use base64::Engine;
use once_cell::sync::Lazy;
use serde_json::{json, Value};
use sha1::{Digest, Sha1};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;
const MISSING: &str = "Fichier introuvable : il a peut-être été déplacé ou supprimé.";

fn mtime_ms(p: &Path) -> i64 {
    std::fs::metadata(p).ok().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0)
}

pub async fn thumb(p: &str) -> Value {
    let p = PathBuf::from(p);
    let Some(kind) = media_kind(&p) else { return Value::Null };
    if !p.exists() {
        return Value::Null;
    }
    allow_file(&p);
    if kind == "image" {
        return json!(file_url(&p)); // a GIF stays animated
    }
    if crate::guard::is_playlist(&p) {
        return Value::Null;
    }
    let size = std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
    let key = hex::encode(Sha1::digest(format!("{}|{}|{}", p.display(), size, mtime_ms(&p)).as_bytes()));
    let out = data("thumbs").join(format!("{}.jpg", &key[..16]));
    if !out.exists() {
        let _ = std::fs::create_dir_all(data("thumbs"));
        // Video: a picture taken at 1 s (or at the start). Sound: the embedded cover, if any.
        let attempt = |seek: Option<&str>| {
            let mut args: Vec<String> = ["-hide_banner", "-loglevel", "error", "-y"].map(String::from).to_vec();
            if let Some(s) = seek {
                args.extend(["-ss".into(), s.into()]);
            }
            args.extend(["-i".into(), p.to_string_lossy().to_string(), "-map".into(), "0:v:0".into(), "-frames:v".into(), "1".into(), "-vf".into(), "scale=480:-2".into(), out.to_string_lossy().to_string()]);
            args
        };
        let run = |args: Vec<String>| async move {
            let mut c = tools::command(&tools::ffmpeg());
            c.args(args).kill_on_drop(true);
            tokio::time::timeout(std::time::Duration::from_secs(60), c.status()).await.ok()?.ok()
        };
        if kind == "video" {
            run(attempt(Some("1"))).await;
            if !out.exists() {
                run(attempt(None)).await;
            }
        } else {
            run(attempt(None)).await;
        }
    }
    if out.exists() {
        know(&out);
        json!(file_url(&out))
    } else {
        Value::Null
    }
}

pub fn media_url(p: &str) -> Value {
    let path = Path::new(p);
    if p.is_empty() || !is_known(path) || !path.exists() {
        return Value::Null;
    }
    json!({ "url": file_url(path), "kind": media_kind(path) })
}

static STRIPS: Lazy<Mutex<HashMap<String, Value>>> = Lazy::new(Default::default);

/// One picture of a video, at full size, saved with the downloads
pub async fn frame(p: &str, at: f64) -> Value {
    let abs = crate::core::absolute(Path::new(p));
    if !is_known(&abs) || !abs.exists() || crate::guard::is_playlist(&abs) {
        return json!({ "error": "Fichier introuvable : il a peut-être été déplacé ou supprimé." });
    }
    let at = if at.is_finite() { at.max(0.0) } else { 0.0 };
    let stem = abs.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "video".into());
    let secs = at.floor() as u64;
    let dir = crate::core::output_dir();
    let out = crate::util::unique_path(&dir, &format!("{stem} {}m{:02}s", secs / 60, secs % 60), "png", &Default::default());
    let args: Vec<String> = ["-hide_banner", "-loglevel", "error", "-ss", &format!("{at:.3}"), "-i", &abs.to_string_lossy(), "-map", "0:v:0", "-frames:v", "1", "-update", "1", &out.to_string_lossy()].map(String::from).to_vec();
    let ok = tools::command(&tools::ffmpeg()).args(&args).status().await.is_ok_and(|s| s.success());
    if !ok || !out.exists() {
        return json!({ "error": "Cette image n’a pas pu être extraite" });
    }
    know(&out);
    json!({ "file": out.to_string_lossy() })
}

/// Strip of the passage: 10 pictures of the video, or the sound wave
pub async fn strip(p: &str) -> Value {
    let abs = crate::core::absolute(Path::new(p));
    if !is_known(&abs) || !abs.exists() {
        return Value::Null;
    }
    let key = format!("{}|{}", abs.display(), mtime_ms(&abs));
    if let Some(v) = STRIPS.lock().unwrap().get(&key) {
        return v.clone();
    }
    let info = tools::probe(&abs).await;
    if info.duration == 0.0 || info.still {
        return Value::Null;
    }
    let f = abs.to_string_lossy().to_string();
    let kind = if info.vcodec.is_some() { "video" } else { "audio" };
    let img = if kind == "video" {
        const N: usize = 10;
        let mut args: Vec<String> = ["-hide_banner", "-loglevel", "error"].map(String::from).to_vec();
        for i in 0..N {
            let at = ((i as f64 + 0.5) / N as f64 * info.duration - 0.05).max(0.0);
            args.extend(["-ss".into(), format!("{at}"), "-i".into(), f.clone()]);
        }
        let parts: Vec<String> = (0..N).map(|i| format!("[{i}:v:0]scale=120:68:force_original_aspect_ratio=increase,crop=120:68,setsar=1,trim=end_frame=1[v{i}]")).collect();
        let inputs: String = (0..N).map(|i| format!("[v{i}]")).collect();
        args.extend([
            "-filter_complex".into(),
            format!("{};{inputs}hstack=inputs={N}", parts.join(";")),
            "-frames:v".into(), "1".into(), "-q:v".into(), "4".into(), "-f".into(), "image2pipe".into(), "-c:v".into(), "mjpeg".into(), "pipe:1".into(),
        ]);
        ffmpeg_buffer(args).await.map(|b| format!("data:image/jpeg;base64,{}", B64.encode(b)))
    } else {
        let args = ["-hide_banner", "-loglevel", "error", "-i", &f, "-filter_complex", "aformat=channel_layouts=mono,showwavespic=s=1200x120:colors=white:scale=sqrt", "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "pipe:1"];
        ffmpeg_buffer(args.map(String::from).to_vec()).await.map(|b| format!("data:image/png;base64,{}", B64.encode(b)))
    };
    let r = json!({ "duration": info.duration, "kind": kind, "img": img });
    STRIPS.lock().unwrap().insert(key, r.clone());
    r
}

/// Renames a file made by the app, in its folder, keeping the extension
pub fn rename(p: &str, new_name: &str) -> Value {
    let abs = crate::core::absolute(Path::new(p));
    if !is_known(&abs) {
        return json!({ "error": "Ce fichier ne peut pas être renommé ici" });
    }
    if !abs.exists() {
        return json!({ "error": MISSING });
    }
    let base = clean_name(new_name);
    if base.is_empty() {
        return json!({ "error": "Le nom est vide" });
    }
    let name = abs.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    if base == name {
        return json!({ "path": abs.to_string_lossy() });
    }
    let ext = abs.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    let target = abs.with_file_name(format!("{base}{ext}"));
    if target.exists() {
        return json!({ "error": "Un fichier porte déjà ce nom" });
    }
    if let Err(e) = std::fs::rename(&abs, &target) {
        return json!({ "error": format!("Renommage impossible : {e}") });
    }
    forget(&abs);
    know(&target);
    let (old, new) = (abs.to_string_lossy().to_string(), target.to_string_lossy().to_string());
    for it in CORE.library.lock().unwrap().iter_mut() {
        if it["file"] == old.as_str() {
            it["file"] = json!(new);
            it["title"] = json!(base);
        }
    }
    save_library();
    seen_moved(&old, &new);
    json!({ "path": new })
}

/* ---------- Library ---------- */

pub fn library_view() -> Value {
    let lib = CORE.library.lock().unwrap().clone();
    Value::Array(
        lib.into_iter()
            .map(|mut it| {
                let f = PathBuf::from(js_str(it.get("file")));
                let exists = f.exists();
                it["exists"] = json!(exists);
                it["url"] = if exists { json!(file_url(&f)) } else { Value::Null };
                it["kind"] = json!(media_kind(&f));
                it
            })
            .collect(),
    )
}

pub fn library_add(item: &Value) -> Value {
    let abs = crate::core::absolute(Path::new(&js_str(item.get("file"))));
    if !is_known(&abs) {
        return library_view();
    }
    let file = abs.to_string_lossy().to_string();
    {
        let mut lib = CORE.library.lock().unwrap();
        if !lib.iter().any(|it| it["file"] == file.as_str()) {
            let title = {
                let t = js_str(item.get("title"));
                if t.is_empty() { abs.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default() } else { t }
            };
            let thumb = item["thumbnail"].as_str().filter(|t| t.starts_with("https:"));
            let src = item["sourceUrl"].as_str().filter(|t| t.starts_with("https:") || t.starts_with("http:"));
            lib.insert(
                0,
                json!({ "id": uuid::Uuid::new_v4().to_string(), "file": file, "title": title.chars().take(300).collect::<String>(), "format": ext_of(&abs), "thumbnail": thumb, "sourceUrl": src, "savedAt": now_ms() }),
            );
            drop(lib);
            save_library();
        }
    }
    library_view()
}

pub fn library_fav(id: &str) -> Value {
    {
        let mut lib = CORE.library.lock().unwrap();
        if let Some(it) = lib.iter_mut().find(|x| x["id"] == id) {
            let fav = it["fav"].as_bool().unwrap_or(false);
            it["fav"] = json!(!fav);
        }
    }
    save_library();
    library_view()
}

/// Puts files in a folder: `ids` are now the files of `name`. The others of `old` go out of it.
/// An empty name takes the files out, or removes the folder, never its files.
pub fn library_folder(name: &str, ids: &Value, old: &str) -> Value {
    let name: String = name.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(40).collect();
    let ids: Vec<&str> = ids.as_array().map(|l| l.iter().filter_map(|x| x.as_str()).collect()).unwrap_or_default();
    for it in CORE.library.lock().unwrap().iter_mut() {
        if !name.is_empty() && ids.contains(&it["id"].as_str().unwrap_or_default()) {
            it["folder"] = json!(name);
        } else if (!old.is_empty() && it["folder"] == old) || (name.is_empty() && ids.contains(&it["id"].as_str().unwrap_or_default())) {
            it["folder"] = Value::Null;
        }
    }
    save_library();
    library_view()
}

pub fn library_remove(id: &str) -> Value {
    CORE.library.lock().unwrap().retain(|it| it["id"] != id);
    save_library();
    library_view()
}

/* ---------- Already downloaded? ---------- */
// The last downloads and where they went, on this device only. A deleted file is forgotten.

const SEEN_MAX: usize = 1000;
static SEEN: Lazy<Mutex<Vec<Value>>> = Lazy::new(|| {
    Mutex::new(std::fs::read(data("seen.json")).ok().and_then(|b| serde_json::from_slice::<Vec<Value>>(&b).ok()).unwrap_or_default())
});

/// The same video behind its different addresses (youtu.be, m., trackers…)
fn link_key(link: &str) -> String {
    let Ok(u) = reqwest::Url::parse(link.trim()) else { return link.trim().to_string() };
    let host = u.host_str().unwrap_or("").trim_start_matches("www.").trim_start_matches("m.").trim_start_matches("music.").to_string();
    let path = u.path().trim_end_matches('/').to_string();
    if host == "youtu.be" {
        return format!("youtube.com/{}", path.trim_start_matches('/'));
    }
    if host == "youtube.com" {
        if let Some(id) = ["/shorts/", "/live/", "/embed/"].iter().find_map(|p| path.strip_prefix(p)) {
            return format!("youtube.com/{id}");
        }
        if let Some((_, id)) = u.query_pairs().find(|(k, _)| k == "v").filter(|_| path == "/watch") {
            return format!("youtube.com/{id}");
        }
    }
    let noise = ["si", "feature", "igsh", "igshid", "fbclid", "gclid", "t", "s", "ref", "ref_src", "is_from_webapp", "sender_device", "web_id", "_r", "_t"];
    let mut q: Vec<String> = u.query_pairs().filter(|(k, _)| !noise.contains(&k.as_ref()) && !k.starts_with("utm_")).map(|(k, v)| format!("{k}={v}")).collect();
    q.sort();
    format!("{host}{path}{}{}", if q.is_empty() { "" } else { "?" }, q.join("&"))
}
/// A finished download. A part of a video or a playlist is not « this video ».
pub fn remember(j: &serde_json::Map<String, Value>) {
    let o = j.get("source").cloned().unwrap_or_default();
    let part = !js_str(o.get("clipStart")).is_empty() || !js_str(o.get("clipEnd")).is_empty();
    let list = crate::util::truthy(o.get("playlist"));
    let (link, file) = (js_str(o.get("url")), js_str(j.get("file")));
    if j.get("kind").and_then(|k| k.as_str()) != Some("download") || part || list || link.is_empty() || file.is_empty() {
        return;
    }
    let mut l = SEEN.lock().unwrap();
    l.retain(|x| x["file"] != file.as_str());
    let thumb = j.get("thumbnail").and_then(|t| t.as_str()).filter(|t| t.starts_with("https:"));
    l.insert(0, json!({ "link": link_key(&link), "file": file, "title": js_str(j.get("title")).chars().take(300).collect::<String>(), "thumbnail": thumb }));
    l.truncate(SEEN_MAX);
    let _ = crate::util::write_safe(&data("seen.json"), &serde_json::to_vec(&*l).unwrap_or_default());
}
/// For each link, the file already here in this format (or null)
pub fn already(links: &Value, format: &str) -> Value {
    let lib: Vec<Value> = CORE.library.lock().unwrap().clone();
    let seen = SEEN.lock().unwrap().clone();
    let find = |link: &str| {
        let key = link_key(link);
        let kept = lib.iter().filter(|it| it["sourceUrl"].as_str().map(link_key).as_deref() == Some(key.as_str()));
        seen.iter()
            .filter(|x| x["link"] == key.as_str())
            .chain(kept)
            .find(|x| {
                let f = PathBuf::from(js_str(x.get("file")));
                ext_of(&f) == format && f.exists()
            })
            .map(|x| {
                allow_file(Path::new(&js_str(x.get("file"))));
                json!({ "file": x["file"], "title": x["title"], "thumbnail": x["thumbnail"], "format": format })
            })
            .unwrap_or(Value::Null)
    };
    Value::Array(links.as_array().into_iter().flatten().take(200).map(|l| find(l.as_str().unwrap_or(""))).collect())
}
/// The same file here, to watch it with a friend: same size, in the library or the last downloads
pub fn same_file(name: &str, size: u64) -> Value {
    let lib = CORE.library.lock().unwrap().clone();
    let seen = SEEN.lock().unwrap().clone();
    let mut l: Vec<PathBuf> = lib.iter().chain(seen.iter()).map(|x| PathBuf::from(js_str(x.get("file")))).filter(|f| size > 0 && std::fs::metadata(f).map(|m| m.len() == size).unwrap_or(false)).collect();
    // The one with the same name first
    l.sort_by_key(|f| f.file_name().map(|n| n.to_string_lossy() != name).unwrap_or(true));
    match l.first() {
        Some(f) => {
            allow_file(f);
            json!(f.to_string_lossy())
        }
        None => Value::Null,
    }
}
fn seen_moved(old: &str, new: &str) {
    let mut l = SEEN.lock().unwrap();
    for x in l.iter_mut().filter(|x| x["file"] == old) {
        x["file"] = json!(new);
    }
    let _ = crate::util::write_safe(&data("seen.json"), &serde_json::to_vec(&*l).unwrap_or_default());
}

/* ---------- Files opened with Konvert (dropped on the icon) ---------- */

pub static PENDING_OPEN: Lazy<Mutex<Vec<String>>> = Lazy::new(Default::default);
pub static RENDERER_READY: Lazy<Mutex<bool>> = Lazy::new(|| Mutex::new(false));

pub fn valid_paths(paths: &[String]) -> Vec<String> {
    paths
        .iter()
        .filter(|p| !p.is_empty() && !p.starts_with('-') && media_kind(Path::new(p)).is_some() && Path::new(p).exists())
        .map(|p| crate::core::absolute(Path::new(p)).to_string_lossy().to_string())
        .collect()
}

pub fn open_files(paths: Vec<String>) {
    let ok = valid_paths(&paths);
    if ok.is_empty() {
        return;
    }
    for p in &ok {
        allow_file(Path::new(p));
    }
    if *RENDERER_READY.lock().unwrap() {
        crate::core::emit("open-files", json!(ok));
        crate::shell::show_window();
    } else {
        PENDING_OPEN.lock().unwrap().extend(ok);
    }
}

pub fn open_files_ready() -> Value {
    *RENDERER_READY.lock().unwrap() = true;
    let mut list: Vec<String> = PENDING_OPEN.lock().unwrap().drain(..).collect();
    if !cfg!(target_os = "macos") {
        list.extend(valid_paths(&std::env::args().skip(1).collect::<Vec<_>>()));
    }
    let mut seen = std::collections::HashSet::new();
    list.retain(|p| seen.insert(p.clone()));
    for p in &list {
        allow_file(Path::new(p));
    }
    json!(list)
}

#[cfg(test)]
mod seen_tests {
    use super::link_key;

    #[test]
    fn one_video_one_key() {
        for l in ["https://www.youtube.com/watch?v=abc123&t=4s", "https://youtu.be/abc123?si=xyz", "https://m.youtube.com/shorts/abc123", "https://music.youtube.com/watch?v=abc123&list=RD"] {
            assert_eq!(link_key(l), "youtube.com/abc123");
        }
        assert_eq!(link_key("https://www.tiktok.com/@a/video/1?is_from_webapp=1&utm_source=x"), link_key("https://tiktok.com/@a/video/1/"));
        assert_ne!(link_key("https://example.com/v?id=1"), link_key("https://example.com/v?id=2"));
    }
}
