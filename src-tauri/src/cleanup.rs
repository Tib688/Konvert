// At launch, moves old versions of Konvert to the trash:
//  - Mac: older copies of Konvert.app (e.g. « Konvert 2.app » kept next to it)
//  - Windows: old Konvert-Portable-x.y.z.exe, and Konvert 1.x if it is still installed
//  - everywhere: old installers (Konvert-x.y.z-mac-*.dmg, Konvert-Setup-x.y.z.exe)
// Everything goes to the trash (recoverable), never deleted for good.
use crate::admin::is_newer;
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use tokio::sync::OnceCell;

static RESULT: OnceCell<Value> = OnceCell::const_new();
static INSTALLER: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^Konvert-(?:Setup-|Portable-)?(\d+\.\d+\.\d+)(?:-mac-(?:arm64|x64|universal|aarch64))?\.(dmg|exe)$").unwrap());

fn older(v: &str, than: &str) -> bool {
    is_newer(than, v)
}

#[cfg(target_os = "macos")]
fn plist(app: &Path) -> Option<(String, String)> {
    let xml = std::fs::read_to_string(app.join("Contents/Info.plist")).ok()?;
    let get = |key: &str| Regex::new(&format!(r"<key>{key}</key>\s*<string>([^<]*)</string>")).ok()?.captures(&xml).map(|c| c[1].to_string());
    Some((get("CFBundleIdentifier")?, get("CFBundleShortVersionString")?))
}

/// List of paths to move to the trash
pub fn find_old_versions(version: &str, current: &Path, dirs: &[PathBuf]) -> Vec<PathBuf> {
    let mut old = BTreeSet::new();
    for dir in dirs {
        for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let p = e.path();
            if p == current {
                continue;
            }
            let name = e.file_name().to_string_lossy().to_string();
            // Installers and portable versions, by their name
            if let Some(m) = INSTALLER.captures(&name) {
                if older(&m[1], version) {
                    old.insert(p);
                    continue;
                }
            }
            // Copies of the app on Mac, by their Info.plist
            #[cfg(target_os = "macos")]
            if name.starts_with("Konvert") && name.to_lowercase().ends_with(".app") {
                if let Some((id, v)) = plist(&p) {
                    if id == "app.konvert.desktop" && older(&v, version) {
                        old.insert(p);
                    }
                }
            }
        }
    }
    old.into_iter().collect()
}

async fn run() -> Value {
    // Only for the installed app: never while developing, never from the portable version
    if cfg!(debug_assertions) || cfg!(feature = "portable") {
        return json!([]);
    }
    let exe = std::env::current_exe().unwrap_or_default();
    let mut dirs: Vec<PathBuf> = [dirs::download_dir(), dirs::desktop_dir()].into_iter().flatten().collect();
    let current: PathBuf;
    if cfg!(target_os = "macos") {
        current = exe.ancestors().nth(3).map(Path::to_path_buf).unwrap_or_default(); // …/Konvert.app
        // Opened from the .dmg: nothing is touched, the app is not installed yet
        if current.starts_with("/Volumes/") {
            return json!([]);
        }
        dirs.push("/Applications".into());
        if let Some(h) = dirs::home_dir() {
            dirs.push(h.join("Applications"));
        }
    } else {
        current = exe.clone();
        #[cfg(windows)]
        uninstall_electron(&exe);
    }
    let found = find_old_versions(&crate::core::version(), &current, &dirs);
    let mut done = vec![];
    for p in found {
        // Locked file or no rights: dropped without bothering the start
        #[cfg(desktop)]
        if trash::delete(&p).is_ok() {
            done.push(json!(p.file_name().map(|n| n.to_string_lossy().to_string())));
        }
    }
    Value::Array(done)
}

/// Konvert 1.x was installed elsewhere: its own uninstaller removes it (the data stays)
#[cfg(windows)]
fn uninstall_electron(exe: &Path) {
    let mut places = vec![];
    if let Some(l) = dirs::data_local_dir() {
        places.push(l.join("Programs").join("Konvert"));
    }
    for v in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Ok(p) = std::env::var(v) {
            places.push(PathBuf::from(p).join("Konvert"));
        }
    }
    for dir in places {
        let un = dir.join("Uninstall Konvert.exe");
        if un.exists() && !exe.starts_with(&dir) {
            use std::os::windows::process::CommandExt;
            let _ = std::process::Command::new(un).arg("/S").creation_flags(0x0800_0000).spawn();
        }
    }
}

pub fn start() {
    tauri::async_runtime::spawn(async {
        RESULT.get_or_init(run).await;
    });
}
pub async fn result() -> Value {
    RESULT.get_or_init(run).await.clone()
}
