// External tools: ffmpeg (shipped with the app), yt-dlp and Deno (downloaded on first use,
// then kept up to date: sites change often, a binary frozen in the app would soon stop working)
use crate::core::{data, emit, save_settings, set_setting, setting};
use crate::util::{now_ms, IS_MAC, IS_WIN};
use futures_util::StreamExt;
use once_cell::sync::Lazy;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use tokio::sync::Mutex;

/* ---------- Android: Python, yt-dlp's helpers and ffmpeg come inside the app ----------
   The Android side unpacks them at start and gives their places through the environment:
   KONVERT_ANDROID_NATIVE (the app's native libraries) and KONVERT_ANDROID_TOOLS (unpacked files). */
const IS_ANDROID: bool = cfg!(target_os = "android");
fn android_dir(key: &str) -> PathBuf {
    PathBuf::from(std::env::var(key).unwrap_or_default())
}
fn android_native(name: &str) -> PathBuf {
    android_dir("KONVERT_ANDROID_NATIVE").join(name)
}
pub fn android_ready() -> bool {
    !IS_ANDROID || android_native("libpython.so").exists()
}

pub fn ffmpeg() -> PathBuf {
    if let Ok(p) = std::env::var("KONVERT_FFMPEG") {
        return PathBuf::from(p);
    }
    if IS_ANDROID {
        return android_native("libffmpeg.so");
    }
    let name = if IS_WIN { "ffmpeg.exe" } else { "ffmpeg" };
    let exe = std::env::current_exe().unwrap_or_default();
    let next_to_app = exe.parent().map(Path::to_path_buf).unwrap_or_default().join(name);
    if next_to_app.exists() {
        return next_to_app;
    }
    // Portable version: ffmpeg is inside the program, put in the data folder at first use
    bin_dir().join(name)
}

#[cfg(feature = "portable")]
static EMBEDDED_FFMPEG: &[u8] = include_bytes!(env!("KONVERT_FFMPEG_EMBED"));

/// Portable version: writes the ffmpeg it carries if missing or from another version
pub fn unpack_ffmpeg() {
    #[cfg(feature = "portable")]
    {
        let out = bin_dir().join(if IS_WIN { "ffmpeg.exe" } else { "ffmpeg" });
        let same = std::fs::metadata(&out).map(|m| m.len() == EMBEDDED_FFMPEG.len() as u64).unwrap_or(false);
        if !same {
            let _ = std::fs::create_dir_all(bin_dir());
            let tmp = out.with_extension("part");
            if std::fs::write(&tmp, EMBEDDED_FFMPEG).is_ok() {
                let _ = std::fs::rename(&tmp, &out);
                make_executable(&out);
            }
        }
    }
}
pub fn bin_dir() -> PathBuf {
    data("bin")
}
pub fn ytdlp() -> PathBuf {
    // Android: the copy shipped inside the app, kept up to date with « yt-dlp -U »
    if IS_ANDROID {
        return android_dir("KONVERT_ANDROID_TOOLS").join("yt-dlp/yt-dlp");
    }
    bin_dir().join(if IS_WIN { "yt-dlp.exe" } else { "yt-dlp" })
}
pub fn deno() -> PathBuf {
    bin_dir().join(if IS_WIN { "deno.exe" } else { "deno" })
}
fn ytdlp_url() -> &'static str {
    if IS_ANDROID {
        // The Python version, run by the Python the app carries
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp"
    } else if IS_WIN {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe"
    } else if IS_MAC {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos"
    } else {
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux"
    }
}
fn deno_url() -> String {
    let target = if IS_WIN {
        "x86_64-pc-windows-msvc"
    } else if IS_MAC && cfg!(target_arch = "aarch64") {
        "aarch64-apple-darwin"
    } else if IS_MAC {
        "x86_64-apple-darwin"
    } else {
        "x86_64-unknown-linux-gnu"
    };
    format!("https://github.com/denoland/deno/releases/latest/download/deno-{target}.zip")
}

/// Hides the console window that Windows would open for each tool
pub fn command(program: &Path) -> Command {
    let mut c = Command::new(program);
    c.stdin(Stdio::null()).kill_on_drop(false);
    if IS_ANDROID {
        let tools = android_dir("KONVERT_ANDROID_TOOLS");
        let python = tools.join("packages/python/usr");
        let libs = ["python", "ffmpeg", "aria2c"].map(|d| tools.join(format!("packages/{d}/usr/lib")).display().to_string()).join(":");
        c.env("LD_LIBRARY_PATH", libs)
            .env("SSL_CERT_FILE", python.join("etc/tls/cert.pem"))
            .env("PYTHONHOME", &python)
            .env("HOME", &python)
            .env("TMPDIR", std::env::var("KONVERT_ANDROID_CACHE").unwrap_or_default())
            .env("PATH", format!("{}:{}", std::env::var("PATH").unwrap_or_default(), android_dir("KONVERT_ANDROID_NATIVE").display()));
    }
    #[cfg(windows)]
    {
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    c
}
pub fn ytdlp_command() -> Command {
    let mut c = if IS_ANDROID {
        let mut c = command(&android_native("libpython.so"));
        c.arg(ytdlp());
        c
    } else {
        command(&ytdlp())
    };
    c.env("PYTHONUTF8", "1").env("PYTHONIOENCODING", "utf-8");
    c
}
/// JavaScript engine yt-dlp needs for YouTube
pub fn js_runtime_args() -> Vec<String> {
    if IS_ANDROID {
        vec!["--js-runtimes".into(), format!("quickjs:{}", android_native("libqjs.so").display())]
    } else if deno().exists() {
        vec!["--js-runtimes".into(), format!("deno:{}", deno().display())]
    } else {
        vec![]
    }
}

pub fn kill_tree(pid: u32) {
    if IS_WIN {
        let mut c = std::process::Command::new("taskkill");
        c.args(["/pid", &pid.to_string(), "/T", "/F"]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            c.creation_flags(0x0800_0000);
        }
        let _ = c.spawn();
    } else {
        let _ = std::process::Command::new("kill").args(["-TERM", &pid.to_string()]).spawn();
    }
}

static READY: Lazy<Mutex<bool>> = Lazy::new(|| Mutex::new(false));

/// Installs yt-dlp (and Deno) the first time, then checks for updates once a day
pub async fn ensure_ytdlp() -> Result<(), String> {
    let mut ready = READY.lock().await;
    if *ready {
        return Ok(());
    }
    if !android_ready() {
        return Err("Konvert se prépare encore. Réessaie dans quelques secondes.".into());
    }
    if !ytdlp().exists() {
        download_ytdlp().await?;
    } else if now_ms() - setting("lastYtdlpUpdate").as_i64().unwrap_or(0) > 24 * 3600 * 1000 {
        tokio::spawn(async { let _ = update_ytdlp().await; });
    }
    if !IS_ANDROID && !deno().exists() {
        // Without it, some YouTube videos come in lower quality: never blocks a download
        let _ = download_deno().await;
    }
    *ready = true;
    Ok(())
}

async fn fetch_to(url: &str, out: &Path, progress: impl Fn(f64)) -> Result<(), String> {
    let res = reqwest::Client::new().get(url).header("User-Agent", "Konvert").send().await.map_err(|_| "Préparation impossible. Vérifie ta connexion internet.".to_string())?;
    if !res.status().is_success() {
        return Err(format!("Préparation impossible (HTTP {}). Vérifie ta connexion internet.", res.status().as_u16()));
    }
    let total = res.content_length().unwrap_or(0);
    let tmp = PathBuf::from(format!("{}.part", out.display()));
    let mut f = tokio::fs::File::create(&tmp).await.map_err(|e| e.to_string())?;
    let mut received = 0u64;
    let mut stream = res.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| "Préparation interrompue. Vérifie ta connexion internet.".to_string())?;
        received += chunk.len() as u64;
        f.write_all(&chunk).await.map_err(|e| e.to_string())?;
        if total > 0 {
            progress(received as f64 / total as f64 * 100.0);
        }
    }
    f.flush().await.map_err(|e| e.to_string())?;
    drop(f);
    tokio::fs::rename(&tmp, out).await.map_err(|e| e.to_string())
}

#[cfg(unix)]
fn make_executable(p: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(p, std::fs::Permissions::from_mode(0o755));
}
#[cfg(not(unix))]
fn make_executable(_p: &Path) {}

pub async fn download_ytdlp() -> Result<(), String> {
    emit("setup", json!({ "state": "downloading", "percent": 0 }));
    std::fs::create_dir_all(bin_dir()).map_err(|e| e.to_string())?;
    fetch_to(ytdlp_url(), &ytdlp(), |p| emit("setup", json!({ "state": "downloading", "percent": p }))).await?;
    make_executable(&ytdlp());
    set_setting("lastYtdlpUpdate", json!(now_ms()));
    save_settings();
    emit("setup", json!({ "state": "ready" }));
    Ok(())
}

async fn download_deno() -> Result<(), String> {
    let zip_path = bin_dir().join("deno.zip");
    fetch_to(&deno_url(), &zip_path, |_| {}).await?;
    let out = deno();
    let zp = zip_path.clone();
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        let file = std::fs::File::open(&zp).map_err(|e| e.to_string())?;
        let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
        let name = if IS_WIN { "deno.exe" } else { "deno" };
        let mut entry = archive.by_name(name).map_err(|e| e.to_string())?;
        let tmp = PathBuf::from(format!("{}.part", out.display()));
        let mut f = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut f).map_err(|e| e.to_string())?;
        drop(f);
        std::fs::rename(&tmp, &out).map_err(|e| e.to_string())?;
        make_executable(&out);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = std::fs::remove_file(&zip_path);
    Ok(())
}

pub async fn update_ytdlp() -> Result<String, String> {
    let out = ytdlp_command().arg("-U").output().await.map_err(|e| e.to_string())?;
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    if out.status.success() {
        set_setting("lastYtdlpUpdate", json!(now_ms()));
        save_settings();
        Ok(text.trim().lines().last().unwrap_or("").to_string())
    } else {
        Err(if text.trim().is_empty() { format!("code {:?}", out.status.code()) } else { text.trim().to_string() })
    }
}

pub async fn ytdlp_version() -> Option<String> {
    let out = ytdlp_command().arg("--version").output().await.ok()?;
    let v = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!v.is_empty()).then_some(v)
}

pub async fn status() -> Value {
    match ensure_ytdlp().await {
        Ok(()) => json!({ "ok": true, "version": ytdlp_version().await }),
        Err(e) => json!({ "ok": false, "error": e }),
    }
}
pub async fn update() -> Value {
    let r = if !ytdlp().exists() { download_ytdlp().await.map(|_| String::new()) } else { update_ytdlp().await };
    match r {
        Ok(_) => json!({ "ok": true, "version": ytdlp_version().await }),
        Err(e) => json!({ "ok": false, "error": e }),
    }
}

/* ---------- ffmpeg helpers ---------- */

pub async fn ffmpeg_text(args: &[&str]) -> String {
    match command(&ffmpeg()).args(args).stdout(Stdio::piped()).stderr(Stdio::piped()).output().await {
        Ok(o) => format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)),
        Err(_) => String::new(),
    }
}
pub async fn probe(file: &Path) -> crate::convert_args::Probe {
    let f = file.to_string_lossy().to_string();
    crate::convert_args::parse_probe(&ffmpeg_text(&["-hide_banner", "-i", &f]).await)
}
static SVTAV1: tokio::sync::OnceCell<bool> = tokio::sync::OnceCell::const_new();
pub async fn has_svtav1() -> bool {
    *SVTAV1.get_or_init(|| async { ffmpeg_text(&["-hide_banner", "-encoders"]).await.contains("libsvtav1") }).await
}
/// Runs ffmpeg and returns what it writes, stopped after 20 s
pub async fn ffmpeg_buffer(args: Vec<String>) -> Option<Vec<u8>> {
    let child = command(&ffmpeg()).args(&args).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true).spawn().ok()?;
    let out = tokio::time::timeout(std::time::Duration::from_secs(20), child.wait_with_output()).await.ok()?.ok()?;
    (out.status.success() && !out.stdout.is_empty()).then_some(out.stdout)
}
/// Square 400×400 picture for the profile
pub async fn crop_avatar(src: &Path, out: &Path) -> bool {
    let ok = command(&ffmpeg())
        .args(["-y", "-hide_banner", "-loglevel", "error", "-i"])
        .arg(src)
        .args(["-frames:v", "1", "-vf", "crop='min(iw,ih)':'min(iw,ih)',scale=400:400", "-q:v", "3"])
        .arg(out)
        .status()
        .await
        .map(|s| s.success())
        .unwrap_or(false);
    ok && out.exists()
}
