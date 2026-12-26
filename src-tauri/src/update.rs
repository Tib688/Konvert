// One-click update: downloads this device's file from the GitHub release, checks that it is
// exactly the published one (SHA-256 given by GitHub), puts it in place and restarts Konvert.
//  - Windows, installed: runs the new installer, which reopens Konvert
//  - Windows, portable: the new .exe takes its place next to the old one
//  - Mac: Konvert.app is replaced by the one in the .dmg
//  - Android: hands the .apk to the system, which asks for confirmation
use crate::account::client;
use crate::core::{data, emit};
use crate::util::{js_str, IS_MAC, IS_WIN};
use futures_util::StreamExt;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tokio::io::AsyncWriteExt;

const REPO: &str = "Tib688/Konvert";
const NO_NET: &str = "Mise à jour impossible. Vérifie ta connexion internet.";
const DAMAGED: &str = "Le fichier de mise à jour est abîmé. Réessaie.";
const NO_ROOM: &str = "Konvert n’a pas pu se remplacer tout seul. Télécharge la nouvelle version sur GitHub.";
/// Given to the new portable version: the old file to remove once it has closed
const REPLACES: &str = "--replaces";

/// The file of the release made for this device
pub fn asset_name(v: &str) -> String {
    if cfg!(target_os = "android") {
        format!("Konvert-{v}-android{}.apk", if cfg!(target_arch = "aarch64") { "" } else { "-32bit" })
    } else if IS_MAC {
        format!("Konvert-{v}-mac-{}.dmg", if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" })
    } else if cfg!(feature = "portable") {
        format!("Konvert-Portable-{v}.exe")
    } else {
        format!("Konvert-Setup-{v}.exe")
    }
}
pub fn asset_url(v: &str) -> String {
    format!("https://github.com/{REPO}/releases/download/v{v}/{}", asset_name(v))
}

fn folder() -> PathBuf {
    // Android only lets the system read shared places: the cache is declared for that
    match std::env::var("KONVERT_ANDROID_CACHE") {
        Ok(c) if cfg!(target_os = "android") => PathBuf::from(c).join("update"),
        _ => data("update"),
    }
}

/// Removes what the last update left behind
pub fn clean() {
    let _ = std::fs::remove_dir_all(folder());
}

/// Portable version, just updated: waits for the old one to close, then removes its file.
/// Must run before anything else: two Konvert cannot be open together.
pub fn finish_replace() {
    let mut args = std::env::args_os().skip(1);
    if args.next().map(|a| a != REPLACES).unwrap_or(true) {
        return;
    }
    let Some(old) = args.next().map(PathBuf::from) else { return };
    let ours = old.file_name().map(|n| n.to_string_lossy().starts_with("Konvert")).unwrap_or(false);
    if !ours || Some(&old) == std::env::current_exe().ok().as_ref() {
        return;
    }
    for _ in 0..60 {
        if !old.exists() || std::fs::remove_file(&old).is_ok() {
            return;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
}

/// Size and SHA-256 announced by GitHub for a file of the release
async fn published(v: &str, name: &str) -> Result<(u64, String), String> {
    let res = client()
        .get(format!("https://api.github.com/repos/{REPO}/releases/tags/v{v}"))
        .timeout(Duration::from_secs(12))
        .send()
        .await
        .map_err(|_| NO_NET.to_string())?;
    if !res.status().is_success() {
        return Err("GitHub ne répond pas pour le moment. Réessaie dans quelques minutes.".into());
    }
    let j: Value = res.json().await.map_err(|_| NO_NET.to_string())?;
    let list = j["assets"].as_array().cloned().unwrap_or_default();
    let a = list.iter().find(|a| js_str(a.get("name")) == name).ok_or("La mise à jour n’est pas encore prête. Réessaie dans quelques minutes.")?;
    let sum = js_str(a.get("digest")).strip_prefix("sha256:").unwrap_or_default().to_lowercase();
    if sum.len() != 64 {
        return Err(NO_ROOM.into());
    }
    Ok((a["size"].as_u64().unwrap_or(0), sum))
}

async fn fetch(v: &str, dir: &Path) -> Result<PathBuf, String> {
    let name = asset_name(v);
    let (size, sum) = published(v, &name).await?;
    let _ = tokio::fs::remove_dir_all(dir).await;
    tokio::fs::create_dir_all(dir).await.map_err(|e| e.to_string())?;
    let out = dir.join(&name);
    let res = client().get(asset_url(v)).send().await.map_err(|_| NO_NET.to_string())?;
    if !res.status().is_success() {
        return Err(NO_NET.into());
    }
    let mut f = tokio::fs::File::create(&out).await.map_err(|e| e.to_string())?;
    let (mut hash, mut got, mut shown) = (Sha256::new(), 0u64, 101u64);
    let mut stream = res.bytes_stream();
    loop {
        // A connection that stops answering must not leave the button spinning forever
        let chunk = match tokio::time::timeout(Duration::from_secs(45), stream.next()).await {
            Ok(Some(c)) => c.map_err(|_| NO_NET.to_string())?,
            Ok(None) => break,
            Err(_) => return Err(NO_NET.into()),
        };
        got += chunk.len() as u64;
        hash.update(&chunk);
        f.write_all(&chunk).await.map_err(|e| e.to_string())?;
        let p = (got * 100 / size.max(1)).min(100);
        if p != shown {
            shown = p;
            emit("update", json!({ "state": "downloading", "percent": p }));
        }
    }
    f.flush().await.map_err(|e| e.to_string())?;
    drop(f);
    if got != size || hex::encode(hash.finalize()) != sum {
        let _ = tokio::fs::remove_file(&out).await;
        return Err(DAMAGED.into());
    }
    Ok(out)
}

/* ---------- Mac ---------- */

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use std::process::Command;

    fn run(cmd: &str, args: &[&std::ffi::OsStr]) -> bool {
        Command::new(cmd).args(args).output().map(|o| o.status.success()).unwrap_or(false)
    }

    /// Puts the app of the .dmg in the place of `app`. If anything fails, the old one stays.
    pub fn replace(dmg: &Path, app: &Path) -> Result<(), String> {
        let place = app.parent().ok_or(NO_ROOM)?;
        let mount = dmg.with_extension("mount");
        let _ = std::fs::create_dir_all(&mount);
        let ok = run("/usr/bin/hdiutil", &["attach".as_ref(), dmg.as_os_str(), "-nobrowse".as_ref(), "-readonly".as_ref(), "-noautoopen".as_ref(), "-mountpoint".as_ref(), mount.as_os_str()]);
        if !ok {
            return Err(DAMAGED.into());
        }
        // Copied next to the app first, so the swap itself is instant
        let (fresh, old) = (place.join(".Konvert-new.app"), place.join(".Konvert-old.app"));
        let _ = std::fs::remove_dir_all(&fresh);
        let _ = std::fs::remove_dir_all(&old);
        let copied = run("/usr/bin/ditto", &[mount.join("Konvert.app").as_os_str(), fresh.as_os_str()]);
        run("/usr/bin/hdiutil", &["detach".as_ref(), mount.as_os_str(), "-force".as_ref()]);
        if !copied || !fresh.join("Contents/MacOS").is_dir() {
            let _ = std::fs::remove_dir_all(&fresh);
            return Err(NO_ROOM.into());
        }
        if std::fs::rename(app, &old).is_err() {
            let _ = std::fs::remove_dir_all(&fresh);
            return Err(NO_ROOM.into());
        }
        if std::fs::rename(&fresh, app).is_err() {
            let _ = std::fs::rename(&old, app);
            let _ = std::fs::remove_dir_all(&fresh);
            return Err(NO_ROOM.into());
        }
        let _ = std::fs::remove_dir_all(&old);
        Ok(())
    }

    /// Konvert.app, if it is installed somewhere it can be replaced
    pub fn installed() -> Option<PathBuf> {
        let app = std::env::current_exe().ok()?.ancestors().nth(3)?.to_path_buf();
        let good = app.extension().map(|e| e == "app").unwrap_or(false) && !app.starts_with("/Volumes") && !app.to_string_lossy().contains("/AppTranslocation/");
        good.then_some(app)
    }

    /// Reopens Konvert once this one has closed
    pub fn reopen(app: &Path) -> Result<(), String> {
        Command::new("/bin/sh")
            .args(["-c", "while kill -0 \"$1\" 2>/dev/null; do sleep 0.2; done; exec /usr/bin/open \"$2\"", "konvert", &std::process::id().to_string()])
            .arg(app)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
}

/* ---------- Putting it in place ---------- */

/// true: Konvert must now close
async fn install(file: PathBuf) -> Result<bool, String> {
    #[cfg(target_os = "android")]
    {
        crate::shell::install_apk(&file)?;
        return Ok(false);
    }
    #[cfg(target_os = "macos")]
    {
        let app = mac::installed().ok_or(NO_ROOM)?;
        let target = app.clone();
        tokio::task::spawn_blocking(move || mac::replace(&file, &target)).await.map_err(|e| e.to_string())??;
        mac::reopen(&app)?;
        return Ok(true);
    }
    #[cfg(windows)]
    {
        if cfg!(feature = "portable") {
            let old = std::env::current_exe().map_err(|e| e.to_string())?;
            let new = old.with_file_name(file.file_name().ok_or(NO_ROOM)?);
            if new == old {
                return Err(NO_ROOM.into());
            }
            tokio::fs::copy(&file, &new).await.map_err(|_| NO_ROOM.to_string())?;
            std::process::Command::new(&new).arg(REPLACES).arg(&old).spawn().map_err(|_| NO_ROOM.to_string())?;
        } else {
            // Small progress window only, no question asked, Konvert reopened at the end
            std::process::Command::new(&file).args(["/P", "/R", "/UPDATE"]).spawn().map_err(|_| NO_ROOM.to_string())?;
        }
        return Ok(true);
    }
    #[allow(unreachable_code)]
    {
        let _ = (file, IS_WIN);
        Err(NO_ROOM.into())
    }
}

static BUSY: AtomicBool = AtomicBool::new(false);

pub async fn start() -> Result<Value, String> {
    if !crate::jobs::active_jobs().is_empty() {
        return Err("Attends la fin de tes téléchargements et conversions, puis relance la mise à jour.".into());
    }
    if BUSY.swap(true, Ordering::SeqCst) {
        return Err("La mise à jour est déjà en cours".into());
    }
    let r = run().await;
    BUSY.store(false, Ordering::SeqCst);
    r
}
async fn run() -> Result<Value, String> {
    let v = crate::commands::latest_version().await.ok_or(NO_NET)?;
    if !crate::admin::is_newer(&v, &crate::core::version()) {
        return Err("Tu as la dernière version".into());
    }
    if cfg!(debug_assertions) && !cfg!(target_os = "android") {
        return Err("Version de développement : pas de mise à jour".into());
    }
    let file = fetch(&v, &folder()).await?;
    // A download may have been started meanwhile: never cut
    if !crate::jobs::active_jobs().is_empty() {
        return Err("Attends la fin de tes téléchargements et conversions, puis relance la mise à jour.".into());
    }
    emit("update", json!({ "state": "installing" }));
    let close = install(file).await?;
    if close {
        tokio::spawn(async {
            tokio::time::sleep(Duration::from_millis(600)).await;
            crate::shell::app().exit(0);
        });
    }
    Ok(json!({ "ok": true, "restart": close }))
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    fn fake_app(dir: &Path, text: &str) -> PathBuf {
        let app = dir.join("Konvert.app");
        std::fs::create_dir_all(app.join("Contents/MacOS")).unwrap();
        std::fs::write(app.join("Contents/MacOS/konvert"), text).unwrap();
        app
    }

    #[test]
    fn replaces_the_app_and_keeps_it_when_damaged() {
        let t = std::env::temp_dir().join(format!("konvert-update-{}", std::process::id()));
        let (src, place) = (t.join("src"), t.join("Applications"));
        fake_app(&src, "new");
        let app = fake_app(&place, "old");
        let dmg = t.join("k.dmg");
        let made = std::process::Command::new("hdiutil").args(["create", "-quiet", "-srcfolder"]).arg(&src).arg(&dmg).status().unwrap();
        assert!(made.success());
        let read = || std::fs::read_to_string(app.join("Contents/MacOS/konvert")).unwrap();

        let bad = t.join("bad.dmg");
        std::fs::write(&bad, "nothing").unwrap();
        assert!(mac::replace(&bad, &app).is_err());
        assert_eq!(read(), "old");

        mac::replace(&dmg, &app).unwrap();
        assert_eq!(read(), "new");
        assert_eq!(std::fs::read_dir(&place).unwrap().count(), 1);
        let _ = std::fs::remove_dir_all(&t);
    }

    /// Real file of a published release (needs the internet): cargo test --lib -- --ignored
    #[tokio::test]
    #[ignore]
    async fn downloads_and_checks_a_release() {
        let t = std::env::temp_dir().join(format!("konvert-fetch-{}", std::process::id()));
        let f = fetch("2.0.0", &t).await.unwrap();
        assert!(std::fs::metadata(&f).unwrap().len() > 10_000_000);
        let app = fake_app(&t.join("Applications"), "old");
        mac::replace(&f, &app).unwrap();
        assert!(app.join("Contents/Info.plist").exists());
        let _ = std::fs::remove_dir_all(&t);
    }
}
