// Records the screen. Mac: the system's own recorder (screencapture). Windows: the interface
// records and sends the video here piece by piece. The recording is written in the Konvert folder
// from the start, so nothing is lost if Konvert closes, then becomes a normal video at the end.
use crate::core::{allow_file, output_dir};
use crate::util::{unique_path, IS_MAC};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

struct Rec {
    raw: PathBuf,
    since: Instant,
    child: Option<tokio::process::Child>,
    file: Option<std::fs::File>,
}
static NOW: Mutex<Option<Rec>> = Mutex::new(None);

pub fn running() -> bool {
    NOW.lock().unwrap().is_some()
}

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightScreenCaptureAccess() -> bool;
    fn CGRequestScreenCaptureAccess() -> bool;
}
/// Did the person allow Konvert to record the screen? Otherwise the Mac asks now.
fn allowed() -> bool {
    #[cfg(target_os = "macos")]
    return unsafe { CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess() };
    #[cfg(not(target_os = "macos"))]
    true
}

const TOOL: &str = "/usr/sbin/screencapture";
/// Recent Macs can also record the sound of the computer: the tool lists it in its help
async fn records_sound() -> bool {
    let out = tokio::process::Command::new(TOOL).arg("-h").stdin(std::process::Stdio::null()).output().await;
    out.map(|o| [o.stdout, o.stderr].iter().any(|t| String::from_utf8_lossy(t).contains("captures system audio"))).unwrap_or(false)
}

/// What this computer can record, or null on a phone
pub async fn options() -> Value {
    if cfg!(mobile) {
        return Value::Null;
    }
    let screens = crate::shell::window().and_then(|w| w.available_monitors().ok()).map(|m| m.len()).unwrap_or(1);
    json!({ "native": IS_MAC, "screens": screens, "sound": if IS_MAC { records_sound().await } else { true } })
}

fn new_file(ext: &str) -> PathBuf {
    let _ = std::fs::create_dir_all(output_dir());
    let name = format!("{} {}", crate::i18n::t("Enregistrement"), chrono::Local::now().format("%Y-%m-%d %H.%M"));
    unique_path(&output_dir(), &name, &format!("rec.{ext}"), &HashSet::new())
}

fn mac_args(o: &Value, raw: &Path) -> Vec<String> {
    let mut args = vec!["-v".to_string(), "-x".into(), format!("-D{}", o["screen"].as_u64().unwrap_or(1).clamp(1, 16))];
    if o["mic"] == true {
        args.push("-g".into());
    }
    if o["sound"] == true {
        args.push("-A".into());
    }
    args.push(raw.to_string_lossy().to_string());
    args
}

/// Mac: starts recording
pub async fn start(o: Value) -> Result<Value, String> {
    if running() {
        return Err("Un enregistrement est déjà en cours".into());
    }
    if !allowed() {
        return Err("Autorise Konvert à enregistrer l’écran dans les réglages du Mac, puis rouvre Konvert".into());
    }
    let raw = new_file("mov");
    let mut child = tokio::process::Command::new(TOOL)
        .args(mac_args(&o, &raw))
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|_| "L’enregistrement n’a pas pu commencer".to_string())?;
    // It stops at once when something is refused
    if tokio::time::timeout(Duration::from_millis(900), child.wait()).await.is_ok() {
        let _ = std::fs::remove_file(&raw);
        return Err("L’enregistrement n’a pas pu commencer".into());
    }
    *NOW.lock().unwrap() = Some(Rec { raw, since: Instant::now(), child: Some(child), file: None });
    crate::shell::update_tray();
    Ok(json!({ "ok": true }))
}

/// Windows: the interface is about to send the video
pub fn open(ext: &str) -> Result<Value, String> {
    if running() {
        return Err("Un enregistrement est déjà en cours".into());
    }
    let raw = new_file(if ext == "mp4" { "mp4" } else { "webm" });
    let file = std::fs::File::create(&raw).map_err(|_| "Konvert ne peut pas écrire dans son dossier".to_string())?;
    *NOW.lock().unwrap() = Some(Rec { raw, since: Instant::now(), child: None, file: Some(file) });
    crate::shell::update_tray();
    Ok(json!({ "ok": true }))
}
#[tauri::command]
pub fn record_chunk(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Données illisibles".into());
    };
    let mut now = NOW.lock().unwrap();
    let file = now.as_mut().and_then(|r| r.file.as_mut()).ok_or("Aucun enregistrement en cours")?;
    file.write_all(bytes).map_err(|_| "Il n’y a plus de place sur le disque".into())
}

/// Asks the Mac's recorder to finish its file properly
fn finish(child: &tokio::process::Child) {
    if let Some(pid) = child.id() {
        let _ = std::process::Command::new("/bin/kill").args(["-INT", &pid.to_string()]).status();
    }
}

/// Stops, and gives the path of the finished video
pub async fn stop() -> Result<Value, String> {
    let rec = NOW.lock().unwrap().take();
    crate::shell::update_tray();
    let Some(mut rec) = rec else { return Err("Aucun enregistrement en cours".into()) };
    if let Some(mut child) = rec.child.take() {
        finish(&child);
        let _ = tokio::time::timeout(Duration::from_secs(30), child.wait()).await;
    }
    drop(rec.file.take());
    let done = tidy(&rec.raw).await.ok_or("L’enregistrement est vide")?;
    allow_file(&done);
    Ok(json!({ "path": done.to_string_lossy(), "seconds": rec.since.elapsed().as_secs() }))
}

/// The raw recording becomes an ordinary video: same picture, duration written in the file, sound readable everywhere
async fn tidy(raw: &Path) -> Option<PathBuf> {
    if std::fs::metadata(raw).map(|m| m.len()).unwrap_or(0) == 0 {
        let _ = std::fs::remove_file(raw);
        return None;
    }
    let webm = raw.extension().is_some_and(|e| e == "webm");
    let base = raw.file_stem()?.to_string_lossy().trim_end_matches(".rec").to_string();
    let out = unique_path(raw.parent()?, &base, if webm { "webm" } else { "mp4" }, &HashSet::new());
    let mut c = crate::tools::command(&crate::tools::ffmpeg());
    c.args(["-y", "-hide_banner", "-loglevel", "error", "-i"]).arg(raw).args(["-map", "0:v:0", "-map", "0:a?", "-c:v", "copy"]);
    // A Mac writes the microphone and the computer as two tracks: only one would be heard
    let tracks = audio_tracks(raw).await;
    if tracks > 1 {
        c.args(["-filter_complex", &format!("amix=inputs={tracks}:normalize=0[a]"), "-map", "-0:a", "-map", "[a]"]);
    }
    c.args(if webm { ["-c:a", "copy"] } else { ["-c:a", "aac"] });
    if !webm {
        c.args(["-b:a", "192k", "-movflags", "+faststart"]);
    }
    let ok = c.arg(&out).status().await.map(|s| s.success()).unwrap_or(false);
    if ok && std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0) > 0 {
        let _ = std::fs::remove_file(raw);
        return Some(out);
    }
    let _ = std::fs::remove_file(&out);
    Some(raw.to_path_buf())
}
async fn audio_tracks(f: &Path) -> usize {
    let text = crate::tools::ffmpeg_text(&["-hide_banner", "-i", &f.to_string_lossy()]).await;
    text.lines().filter(|l| l.contains("Stream #") && l.contains("Audio:")).count()
}

/// Konvert is closing: the file is finished, it stays in the folder
pub fn leave() {
    if let Some(rec) = NOW.lock().unwrap().take() {
        if let Some(c) = &rec.child {
            finish(c);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asks_the_mac_only_for_what_was_chosen() {
        let f = Path::new("/x/a.mov");
        assert_eq!(mac_args(&json!({ "screen": 2 }), f), ["-v", "-x", "-D2", "/x/a.mov"]);
        assert_eq!(mac_args(&json!({ "mic": true, "sound": true }), f), ["-v", "-x", "-D1", "-g", "-A", "/x/a.mov"]);
    }

    /// Records the real screen of this Mac for two seconds: cargo test --lib real_screen -- --ignored
    #[cfg(target_os = "macos")]
    #[tokio::test]
    #[ignore]
    async fn real_screen() {
        for sound in [false, true] {
            if sound && !records_sound().await {
                continue;
            }
            let raw = std::env::temp_dir().join(format!("konvert-screen-{}.rec.mov", std::process::id()));
            let mut child = tokio::process::Command::new(TOOL).args(mac_args(&json!({ "sound": sound }), &raw)).stdin(std::process::Stdio::null()).spawn().unwrap();
            assert!(tokio::time::timeout(Duration::from_millis(2500), child.wait()).await.is_err());
            finish(&child);
            assert!(tokio::time::timeout(Duration::from_secs(20), child.wait()).await.is_ok());
            let tracks = audio_tracks(&raw).await;
            let out = tidy(&raw).await.unwrap();
            println!("sound {sound} tracks {tracks}\n{}", crate::tools::ffmpeg_text(&["-hide_banner", "-i", &out.to_string_lossy()]).await);
            assert_eq!(out.extension().unwrap(), "mp4");
            std::fs::remove_file(out).unwrap();
        }
    }

    fn make(f: &Path, tracks: usize, args: &[&str]) {
        let mut c = std::process::Command::new(crate::tools::ffmpeg());
        c.args(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=s=64x64:d=1"]);
        for _ in 0..tracks {
            c.args(["-f", "lavfi", "-i", "sine=d=1"]);
        }
        c.args(["-map", "0:v"]);
        for i in 0..tracks {
            c.args(["-map".to_string(), format!("{}:a", i + 1)]);
        }
        assert!(c.args(args).arg(f).status().unwrap().success());
    }

    #[tokio::test]
    async fn turns_the_raw_file_into_one_clean_video() {
        if !crate::tools::ffmpeg().exists() {
            return; // needs KONVERT_FFMPEG
        }
        let dir = std::env::temp_dir().join(format!("konvert-rec-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for (tracks, want) in [(0, 0), (1, 1), (2, 1)] {
            let raw = dir.join("Essai.rec.mov");
            make(&raw, tracks, &["-c:v", "libx264", "-pix_fmt", "yuv420p"]);
            let out = tidy(&raw).await.unwrap();
            assert_eq!(out.extension().unwrap(), "mp4");
            assert!(!raw.exists());
            assert_eq!(audio_tracks(&out).await, want);
        }
        let raw = dir.join("Web.rec.webm");
        make(&raw, 1, &["-c:v", "libvpx-vp9", "-c:a", "libopus"]);
        assert_eq!(tidy(&raw).await.unwrap(), dir.join("Web.webm"));
        // Unreadable: kept as it is. Empty: nothing is left behind
        let bad = dir.join("Bad.rec.mp4");
        std::fs::write(&bad, b"not a video").unwrap();
        assert_eq!(tidy(&bad).await.unwrap(), bad);
        std::fs::write(&bad, b"").unwrap();
        assert!(tidy(&bad).await.is_none() && !bad.exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
